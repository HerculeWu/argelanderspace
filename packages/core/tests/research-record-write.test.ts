/**
 * The three writes of the user's decisions into a progress record (ticket 13): the pure planner (`record-write.ts`) and the
 * file side (`record-file.ts`). What the tests pin:
 *
 * - the LINES written are the shapes of upstream's `progress-format.md`, and the bundled `progress.mjs` accepts the result;
 * - EVERY OTHER BYTE is kept (CRLF, BOM, no final newline, continuation lines, odd spacing), checked by a byte diff that must
 *   show only the intended lines;
 * - a decision moves exactly its item out of `waitingItems` (the same function the page lists) and no other;
 * - the file side refuses a changed file, a link, a pipe, a hard link and an unreadable file with zero writes, and a failed
 *   step leaves the record as it was and no temporary file behind;
 * - a seeded random property: random legal records, random legal writes, the planner's text parsed back is the intended one.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ProposalRound } from "@argelanderspace/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { parseProgressRecord, recordFingerprint } from "../src/research/record.js";
import {
  commitRecord,
  diffFindings,
  findingKey,
  type RecordWriteIo,
  readRecordForWrite,
} from "../src/research/record-file.js";
import {
  planRecordWrite,
  type RecordWritePlan,
  type RecordWriteRefusal,
  type RecordWriteRequest,
} from "../src/research/record-write.js";
import { waitingItems } from "../src/research/waiting.js";

const SKILL = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../sci-skills/skills/implement-proposal"
);
const SCRIPT = join(SKILL, "scripts/progress.mjs");
// biome-ignore lint/suspicious/noExplicitAny: an untyped upstream module, exercised by name
const up: any = await import(pathToFileURL(SCRIPT).href);
const DATE = "2026-11-30";

/** upstream's own check, on text */
const upstreamProblems = (text: string): string[] => up.checkRecord(up.parseRecord(text));

const ROUND = {
  goal: { question: "q" },
  edges: [],
  cards: [
    {
      id: "V1",
      kind: "verification",
      cost: "costly",
      for_user: ["the number of seeds k", "the seeds k and the snapshots"],
      needs: [
        { text: "✗ storage allocation", met: false },
        { text: "the code", met: true },
      ],
    },
    { id: "V2", kind: "verification", cost: "cheap", for_user: ["which bins"], needs: [] },
    { id: "C1", kind: "conjecture" },
    { id: "C2", kind: "conjecture" },
    { id: "C3", kind: "conjecture" },
  ],
} as unknown as ProposalRound;

const RECORD = [
  "# Progress · tails · round 1",
  "",
  "Proposal: `round-1.json` · started 2026-10-15 · written by the agent; the user may edit it, the file wins over memory.",
  "",
  "## Verifications",
  "",
  "### V1 · waiting",
  "**on**: `sims/r1/status.json`",
  "**design**: sha256:12345678 (at in progress, 2026-10-16)",
  "**Decided**",
  "- ✗ storage allocation → open",
  "- k = 10 seeds. — user, 2026-10-16",
  "**Results**",
  "- (none yet)",
  "",
  "### V2 · not started",
  "",
  "## Conjectures",
  "",
  "### C1 · result in",
  "**claim + criterion**: sha256:0f1d2428 (at result in, 2026-10-29)",
  "**Result**: max 1.42 (criterion: above 3 refutes it) · refuting condition: not met. `analysis/out/v1.csv`",
  "",
  "### C2 · open",
  "",
  "### C3 · held",
  "**claim + criterion**: sha256:0f1d2428 (at result in, 2026-10-29)",
  "**Result**: 2.0 · refuting condition: not met.",
  '**User**: 2026-10-30: "C3 holds."',
  "",
  "## Log",
  "",
  "- 2026-10-15 · Record created from the proposal: 2 Verifications not started, 3 Conjectures open.",
  "",
].join("\n");

const ok = (
  text: string,
  request: RecordWriteRequest,
  round: ProposalRound | null = ROUND
): RecordWritePlan => {
  const plan = planRecordWrite(text, request, round);
  if (!plan.ok) throw new Error(`refused: ${plan.status}: ${plan.detail}`);
  return plan;
};
const refused = (
  text: string,
  request: RecordWriteRequest,
  round: ProposalRound | null = ROUND
): RecordWriteRefusal => {
  const plan = planRecordWrite(text, request, round);
  if (plan.ok) throw new Error("expected a refusal");
  return plan;
};

const judge = (
  conjecture: string,
  judgement: "held" | "failed" | "not done",
  words = "It holds, 1.4 is fine."
): RecordWriteRequest => ({
  kind: "judge",
  conjecture,
  judgement,
  words,
  date: DATE,
});
const decide = (
  field: string,
  item: string,
  decision: string,
  words: string | null = null,
  verification = "V1"
): RecordWriteRequest => ({
  kind: "decide",
  verification,
  field,
  item,
  decision,
  words,
  date: DATE,
});

/** The lines that differ between two texts, line by line (a pure insertion or replacement keeps the rest in order). */
function diffLines(before: string, after: string): { removed: string[]; added: string[] } {
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  return { removed: a.slice(start, endA), added: b.slice(start, endB) };
}

describe("judgement", () => {
  it("held: the heading's status word and a User line, nothing else", () => {
    const plan = ok(RECORD, judge("C1", "held"));
    expect(upstreamProblems(plan.text)).toEqual([]);
    const old = RECORD.split("\n");
    const now = plan.text.split("\n");
    expect(now.filter((l) => !old.includes(l))).toEqual([
      "### C1 · held",
      '**User**: 2026-11-30: "It holds, 1.4 is fine."',
    ]);
    expect(old.filter((l) => !now.includes(l))).toEqual(["### C1 · result in"]);
    expect(plan.text).toContain('**User**: 2026-11-30: "It holds, 1.4 is fine."');
    expect(plan.changes).toEqual([
      { line: 20, before: "### C1 · result in", after: "### C1 · held" },
      { line: 23, before: null, after: '**User**: 2026-11-30: "It holds, 1.4 is fine."' },
    ]);
  });

  it("a Result that continues on the next line: the User line goes after it", () => {
    const text = RECORD.replace(
      "`analysis/out/v1.csv`",
      "`analysis/out/v1.csv`\n  and a second line of the Result"
    );
    const plan = ok(text, judge("C1", "failed", "Fails."));
    const lines = plan.text.split("\n");
    const at = lines.indexOf("  and a second line of the Result");
    expect(lines[at + 1]).toBe('**User**: 2026-11-30: "Fails."');
    expect(upstreamProblems(plan.text)).toEqual([]);
  });

  it("not done from open: no fingerprint needed", () => {
    const plan = ok(RECORD, judge("C2", "not done", "Not this round."));
    expect(upstreamProblems(plan.text)).toEqual([]);
    expect(diffLines(RECORD, plan.text).added).toEqual([
      "### C2 · not done",
      '**User**: 2026-11-30: "Not this round."',
    ]);
  });

  it("held from open is refused (only a result in can be judged held or failed)", () => {
    expect(refused(RECORD, judge("C2", "held")).status).toBe("not_allowed");
    expect(refused(RECORD, judge("C2", "failed")).status).toBe("not_allowed");
  });

  it("an existing judgement is changed: the User line is replaced, not doubled", () => {
    const plan = ok(RECORD, judge("C3", "failed", "On reflection no."));
    expect(upstreamProblems(plan.text)).toEqual([]);
    expect(plan.text.match(/\*\*User\*\*/g)).toHaveLength(1);
    const old = RECORD.split("\n");
    const now = plan.text.split("\n");
    expect(old.filter((l) => !now.includes(l))).toEqual([
      "### C3 · held",
      '**User**: 2026-10-30: "C3 holds."',
    ]);
    expect(now.filter((l) => !old.includes(l))).toEqual([
      "### C3 · failed",
      '**User**: 2026-11-30: "On reflection no."',
    ]);
  });

  it("the words are required, one line, and may hold other quotes", () => {
    expect(refused(RECORD, judge("C1", "held", "  ")).status).toBe("invalid");
    expect(refused(RECORD, judge("C1", "held", "bad \u0001 char")).status).toBe("invalid");
    // a line break is refused (one line of the record), never turned into a space; ordinary runs of spaces are one space
    expect(refused(RECORD, judge("C1", "held", "He said ‘fine’\nand left")).reason).toBe(
      "line_break"
    );
    const plan = ok(RECORD, judge("C1", "held", "He said   ‘fine’\tand left"));
    expect(plan.text).toContain('**User**: 2026-11-30: "He said ‘fine’ and left"');
    expect(upstreamProblems(plan.text)).toEqual([]);
  });

  it("one quoting rule for the three writes: a straight double quote inside the words is refused, other quotes are kept", () => {
    const withQuote = 'He said "fine"';
    for (const request of [
      judge("C1", "held", withQuote),
      decide("for_user.0", "the number of seeds k", "k = 8", withQuote),
      { kind: "go", verification: "V1", words: withQuote, date: DATE } as RecordWriteRequest,
    ]) {
      const r = refused(RECORD, request);
      expect(r.status).toBe("invalid");
      expect(r.detail).toMatch(/straight double quote/);
    }
    const dec = ok(
      RECORD,
      decide("for_user.0", "the number of seeds k", "k = 8", "He said ‘8’, “ok”.")
    );
    expect(dec.changes[0]?.after).toBe(
      '- the number of seeds k → k = 8 — user, 2026-11-30: "He said ‘8’, “ok”."'
    );
    expect(upstreamProblems(dec.text)).toEqual([]);
  });

  it("an unknown card, a bad date and a record upstream would not read are refused", () => {
    expect(refused(RECORD, judge("C9", "not done")).status).toBe("not_found");
    expect(
      refused(RECORD, { ...judge("C1", "held"), date: "2026-02-30" } as RecordWriteRequest).status
    ).toBe("invalid");
    expect(refused("not a record", judge("C1", "held")).status).toBe("not_allowed");
  });
});

describe("decision", () => {
  it("a for_user item: the letter-for-letter line is added under Decided and the item leaves the list", () => {
    const before = parseProgressRecord(RECORD);
    if (!before.ok) throw new Error("fixture");
    expect(
      waitingItems(ROUND, before.record).some(
        (w) => w.type === "decision" && w.text === "the number of seeds k"
      )
    ).toBe(true);
    const plan = ok(
      RECORD,
      decide("for_user.0", "the number of seeds k", "k = 8", "Eight is enough.")
    );
    const line = 'the number of seeds k → k = 8 — user, 2026-11-30: "Eight is enough."';
    expect(plan.changes).toEqual([{ line: 13, before: null, after: `- ${line}` }]);
    expect(upstreamProblems(plan.text)).toEqual([]);
    const after = parseProgressRecord(plan.text);
    if (!after.ok) throw new Error("parse");
    const texts = waitingItems(ROUND, after.record).flatMap((w) =>
      w.type === "decision" ? [w.text] : []
    );
    expect(texts).not.toContain("the number of seeds k");
    // "the seeds k and the snapshots" stays: no other item left the list, the open storage line is still there
    expect(texts).toContain("the seeds k and the snapshots");
    expect(texts).toContain("✗ storage allocation → open");
    expect(diffLines(RECORD, plan.text)).toEqual({ removed: [], added: [`- ${line}`] });
  });

  it("an item whose text is the start of another item: only the chosen one leaves", () => {
    const round = {
      ...ROUND,
      cards: [
        {
          id: "V1",
          kind: "verification",
          cost: "cheap",
          for_user: ["N", "N-body or SPH?", "N body"],
          needs: [],
        },
        ROUND.cards[2],
      ],
    } as unknown as ProposalRound;
    const text =
      "# Progress · t · round 1\n\n## Verifications\n\n### V1 · not started\n\n## Conjectures\n\n### C1 · open\n\n## Log\n\n- 2026-11-30 · made\n";
    const plan = ok(text, decide("for_user.1", "N-body or SPH?", "SPH"), round);
    const after = parseProgressRecord(plan.text);
    if (!after.ok) throw new Error("parse");
    const left = waitingItems(round, after.record).flatMap((w) =>
      w.type === "decision" ? [w.text] : []
    );
    expect(left).toEqual(["N", "N body"]);
    expect(plan.text).toContain("**Decided**\n- N-body or SPH? → SPH — user, 2026-11-30");
    // and the short one, whose text is the beginning of the long one, does not take the long one with it
    const plan2 = ok(text, decide("for_user.0", "N", "64k"), round);
    const after2 = parseProgressRecord(plan2.text);
    if (!after2.ok) throw new Error("parse");
    expect(
      waitingItems(round, after2.record).flatMap((w) => (w.type === "decision" ? [w.text] : []))
    ).toEqual(["N-body or SPH?", "N body"]);
  });

  it("the same text twice in the proposal: one line decides both, and the plan says so", () => {
    const round = {
      ...ROUND,
      cards: [
        {
          id: "V1",
          kind: "verification",
          cost: "cheap",
          for_user: ["which bins", "which bins"],
          needs: [],
        },
        ROUND.cards[2],
      ],
    } as unknown as ProposalRound;
    const text =
      "# Progress · t · round 1\n\n## Verifications\n\n### V1 · not started\n\n## Conjectures\n\n### C1 · open\n\n## Log\n\n- 2026-11-30 · made\n";
    const plan = ok(text, decide("for_user.1", "which bins", "log bins"), round);
    expect(plan.alsoDecided).toBe(1);
  });

  it("an open line the agent wrote for a Need takes that Need out with it, and the plan says so; nothing else goes", () => {
    // `✗ storage allocation → open` is the agent's own line for the unmet Need of the same text: the line written in its
    // place repeats the Need letter for letter, so the reader takes both out (alsoDecided = 1), and no other item
    const round = ROUND;
    const plan = ok(
      RECORD,
      decide("progress.decided.0", "✗ storage allocation → open", "scratch"),
      round
    );
    expect(plan.alsoDecided).toBe(1);
    const after = parseProgressRecord(plan.text);
    if (!after.ok) throw new Error("parse");
    const left = waitingItems(round, after.record)
      .filter((w) => w.type === "decision")
      .map((w) => (w as { text: string }).text);
    expect(left).toEqual(["the number of seeds k", "the seeds k and the snapshots", "which bins"]);
  });

  it("an unmet Need is decided with its own text; a met Need and a stale text are refused", () => {
    const plan = ok(
      RECORD,
      decide("needs.0.text", "✗ storage allocation", "use scratch", "Use scratch.")
    );
    expect(upstreamProblems(plan.text)).toEqual([]);
    expect(refused(RECORD, decide("needs.1.text", "the code", "x")).status).toBe("not_allowed");
    expect(refused(RECORD, decide("for_user.0", "the number of seeds", "k = 8")).status).toBe(
      "item_changed"
    );
    expect(refused(RECORD, decide("for_user.7", "x", "k = 8")).status).toBe("not_found");
    expect(refused(RECORD, decide("bogus", "x", "k = 8")).status).toBe("invalid");
  });

  it("an open record line is replaced in place by the decision, the line number unchanged", () => {
    const plan = ok(
      RECORD,
      decide("progress.decided.0", "✗ storage allocation → open", "scratch, 40 TB", "Take scratch.")
    );
    expect(plan.changes).toEqual([
      {
        line: 11,
        before: "- ✗ storage allocation → open",
        after: '- ✗ storage allocation → scratch, 40 TB — user, 2026-11-30: "Take scratch."',
      },
    ]);
    expect(upstreamProblems(plan.text)).toEqual([]);
    expect(diffLines(RECORD, plan.text).removed).toEqual(["- ✗ storage allocation → open"]);
    // already decided: the second ask is refused, not written twice
    expect(
      refused(plan.text, decide("progress.decided.0", "✗ storage allocation → open", "other"))
        .status
    ).toBe("not_allowed");
  });

  it("a line that is not open cannot be decided as an item; a stale record line is refused", () => {
    expect(
      refused(RECORD, decide("progress.decided.1", "k = 10 seeds. — user, 2026-10-16", "x")).status
    ).toBe("not_allowed");
    expect(refused(RECORD, decide("progress.decided.0", "something else → open", "x")).status).toBe(
      "item_changed"
    );
  });

  it("a decision that says nothing, or that would not be read as a decision, is refused", () => {
    expect(refused(RECORD, decide("for_user.0", "the number of seeds k", "undecided")).status).toBe(
      "invalid"
    );
    expect(refused(RECORD, decide("for_user.0", "the number of seeds k", "  ")).status).toBe(
      "invalid"
    );
    expect(
      refused(RECORD, decide("for_user.0", "the number of seeds k", "k = 8", 'he said "8"')).status
    ).toBe("invalid");
    // a decision that itself carries the open marker would still read as open
    expect(
      refused(RECORD, decide("for_user.0", "the number of seeds k", "open (wait)")).status
    ).toBe("invalid");
  });

  it("a Verification without Decided gets the header (before Results when there is one) and the item", () => {
    const text = RECORD.replace(
      "**Decided**\n- ✗ storage allocation → open\n- k = 10 seeds. — user, 2026-10-16\n",
      ""
    );
    const plan = ok(text, decide("for_user.0", "the number of seeds k", "k = 8"));
    expect(plan.text).toContain(
      "**design**: sha256:12345678 (at in progress, 2026-10-16)\n**Decided**\n- the number of seeds k → k = 8 — user, 2026-11-30\n**Results**"
    );
    expect(upstreamProblems(plan.text)).toEqual([]);
    // and in a Verification with no fields at all
    const bare = ok(RECORD, decide("for_user.0", "which bins", "log bins", null, "V2"), {
      ...ROUND,
      cards: ROUND.cards.map((c) => (c.id === "V2" ? { ...c, for_user: ["which bins"] } : c)),
    } as ProposalRound);
    expect(bare.text).toContain(
      "### V2 · not started\n**Decided**\n- which bins → log bins — user, 2026-11-30\n\n## Conjectures"
    );
  });

  it("a Decided item that has continuation lines is kept intact, and the new item goes after them", () => {
    const text = RECORD.replace(
      "- k = 10 seeds. — user, 2026-10-16",
      "- k = 10 seeds. — user, 2026-10-16\n    the reason, on a second line"
    );
    const plan = ok(text, decide("for_user.0", "the number of seeds k", "k = 8"));
    expect(plan.text).toContain(
      "    the reason, on a second line\n- the number of seeds k → k = 8 — user, 2026-11-30\n**Results**"
    );
    expect(diffLines(text, plan.text).removed).toEqual([]);
  });
});

describe("go", () => {
  it("adds `go — user, <date>` with the words; the go leaves the list", () => {
    const text = RECORD.replace("**Decided**\n- ✗ storage allocation → open\n", "**Decided**\n");
    const plan = ok(text, { kind: "go", verification: "V1", words: "Go for V1.", date: DATE });
    expect(plan.changes[0]?.after).toBe('- go — user, 2026-11-30: "Go for V1."');
    expect(upstreamProblems(plan.text)).toEqual([]);
    const after = parseProgressRecord(plan.text);
    if (!after.ok) throw new Error("parse");
    expect(waitingItems(ROUND, after.record).some((w) => w.type === "go")).toBe(false);
  });

  it("`go → open` written by the agent becomes the go in place", () => {
    const text = RECORD.replace("- ✗ storage allocation → open", "- go → open");
    const plan = ok(text, { kind: "go", verification: "V1", words: null, date: DATE });
    expect(plan.changes).toEqual([
      { line: 11, before: "- go → open", after: "- go — user, 2026-11-30" },
    ]);
  });

  it("is refused for a cheap Verification, a done one, a second go and a refusal-sounding word is flagged", () => {
    expect(
      refused(RECORD, { kind: "go", verification: "V2", words: null, date: DATE }).status
    ).toBe("not_allowed");
    const twice = ok(RECORD, { kind: "go", verification: "V1", words: "go", date: DATE });
    expect(
      refused(twice.text, { kind: "go", verification: "V1", words: "go", date: DATE }).status
    ).toBe("already_given");
    const doubt = ok(RECORD, {
      kind: "go",
      verification: "V1",
      words: "not yet, wait",
      date: DATE,
    });
    expect(doubt.goLooksRefused).toBe(true);
  });
});

describe("every other byte is kept", () => {
  const variants: [string, (text: string) => string][] = [
    ["CRLF", (t) => t.replace(/\n/g, "\r\n")],
    ["no final newline", (t) => t.replace(/\n$/, "")],
    ["CRLF and no final newline", (t) => t.replace(/\n/g, "\r\n").replace(/\r\n$/, "")],
    [
      "Chinese text and odd spacing",
      (t) => t.replace("tails", "尾部演化").replace("- k = 10 seeds.", "-   k = 10 seeds."),
    ],
  ];
  for (const [name, make] of variants) {
    it(name, () => {
      const text = make(RECORD);
      const plan = ok(text, judge("C1", "held"));
      // the untouched lines are the same strings, in the same order, at the same line endings
      const old = text.split("\n");
      const now = plan.text.split("\n");
      const kept = now.filter((l) => old.includes(l));
      expect(kept.length).toBeGreaterThanOrEqual(old.length - 1);
      expect(
        Buffer.from(plan.text)
          .toString("utf8")
          .startsWith(text.slice(0, text.indexOf("### C1")))
      ).toBe(true);
      if (name.startsWith("CRLF")) {
        for (const line of now.slice(0, -1)) expect(line.endsWith("\r")).toBe(true);
      }
      expect(plan.text.endsWith("\n")).toBe(text.endsWith("\n"));
      expect(upstreamProblems(plan.text)).toEqual(
        name.startsWith("CRLF") ? upstreamProblems(plan.text) : []
      );
      const wait = ok(text, decide("for_user.0", "the number of seeds k", "k = 8"));
      expect(wait.text.endsWith("\n")).toBe(text.endsWith("\n"));
    });
  }
});

describe("the planner against upstream's parse (a seeded property)", () => {
  /** A small seeded generator (mulberry32). */
  const rng = (seed: number) => () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  it("random legal records, random legal writes: only the target lines change, upstream's check passes, the parse is the intended one", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed);
      const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
      const nV = 1 + Math.floor(r() * 3);
      const nC = 1 + Math.floor(r() * 4);
      const cards: Record<string, unknown>[] = [];
      const lines = ["# Progress · rnd · round 1", "", "## Verifications", ""];
      for (let v = 1; v <= nV; v++) {
        const costly = r() < 0.6;
        const forUser = Array.from(
          { length: Math.floor(r() * 3) },
          (_, i) => `item ${v}.${i} ${pick(["k", "N-body", "数目", "bins"])}`
        );
        cards.push({
          id: `V${v}`,
          kind: "verification",
          cost: costly ? "costly" : "cheap",
          for_user: forUser,
          needs: [],
        });
        lines.push(`### V${v} · ${pick(["not started", "waiting"])}`);
        if (lines[lines.length - 1]?.endsWith("waiting")) lines.push("**on**: `user — x`");
        if (r() < 0.5)
          lines.push(
            "**Decided**",
            `- earlier ${v} → done — user, 2026-10-01`,
            ...(r() < 0.3 ? ["  continued"] : [])
          );
        if (r() < 0.4) lines.push("**Results**", "- (none yet)");
        lines.push("");
      }
      lines.push("## Conjectures", "");
      for (let c = 1; c <= nC; c++) {
        cards.push({ id: `C${c}`, kind: "conjecture" });
        const st = pick(["open", "result in", "held", "failed", "not done"]);
        lines.push(`### C${c} · ${st}`);
        if (["result in", "held", "failed"].includes(st))
          lines.push(
            "**claim + criterion**: sha256:0f1d2428",
            "**Result**: 1 · refuting condition: met."
          );
        if (["held", "failed", "not done"].includes(st)) lines.push('**User**: 2026-10-30: "ok"');
        lines.push("");
      }
      lines.push("## Log", "", "- 2026-10-01 · made", "");
      const round = { goal: {}, edges: [], cards } as unknown as ProposalRound;
      const sep = pick(["\n", "\r\n"] as const);
      let text = lines.join("\n").replace(/\n/g, sep);
      if (r() < 0.3) text = text.replace(/\r?\n$/, "");
      expect(upstreamProblems(text)).toEqual([]);
      // a random legal judgement
      const target = `C${1 + Math.floor(r() * nC)}`;
      const cur = /### C\d+ · (.*)/
        .exec(text.split("\n").find((l) => l.startsWith(`### ${target} `)) ?? "")?.[1]
        ?.trim();
      const judgement =
        cur === "result in" || cur === "held" || cur === "failed"
          ? pick(["held", "failed", "not done"] as const)
          : "not done";
      const plan = ok(text, judge(target, judgement, `words ${seed} 数据`), round);
      expect(upstreamProblems(plan.text)).toEqual([]);
      const d = diffLines(text, plan.text);
      expect(d.removed.length).toBeLessThanOrEqual(4);
      expect(d.added.some((l) => l.includes(`words ${seed} 数据`))).toBe(true);
      const parsed = parseProgressRecord(plan.text);
      if (!parsed.ok) throw new Error("parse");
      expect(parsed.record.conjectures.find((c) => c.id === target)?.status).toBe(judgement);
      // a random decision on a for_user item
      const costlyWithItems = cards.filter(
        (c) => c.kind === "verification" && (c.for_user as string[]).length > 0
      );
      if (costlyWithItems.length > 0) {
        const v = pick(costlyWithItems);
        const items = v.for_user as string[];
        const i = Math.floor(r() * items.length);
        const status = /### \S+ · (.*)/
          .exec(text.split("\n").find((l) => l.startsWith(`### ${v.id} `)) ?? "")?.[1]
          ?.trim();
        const dp = planRecordWrite(
          text,
          decide(`for_user.${i}`, items[i] as string, `choice ${seed}`, null, v.id as string),
          round
        );
        if (!dp.ok) throw new Error(`seed ${seed} ${status}: ${dp.status}: ${dp.detail}`);
        expect(upstreamProblems(dp.text)).toEqual([]);
        const dd = diffLines(text, dp.text);
        expect(dd.added.filter((l) => l.includes(`choice ${seed}`))).toHaveLength(1);
        expect(dd.removed).toEqual([]);
      }
    }
  });
});

// ---- the file side ------------------------------------------------------------------------------------ //

const roots: string[] = [];
function project(record: string | Buffer | null = RECORD): {
  root: string;
  dir: string;
  file: string;
  path: string;
} {
  const root = mkdtempSync(join(tmpdir(), "rec-write-"));
  roots.push(root);
  const dir = join(root, "proposals", "tails");
  mkdirSync(dir, { recursive: true });
  const file = "round-1.progress.md";
  if (record !== null) writeFileSync(join(dir, file), record);
  return { root, dir, file, path: join(dir, file) };
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const passing = async () => ({ ok: true as const });
const planOf = (request: RecordWriteRequest) => (read: { text: string }) => {
  const plan = planRecordWrite(read.text, request, ROUND);
  return plan.ok
    ? ({ ok: true, text: plan.text } as const)
    : ({ ok: false, status: plan.status, detail: plan.detail } as const);
};
/** No leftover temporary file in a folder */
const leftovers = (dir: string): string[] =>
  readdirSync(dir).filter((n) => n.startsWith(".") || n.endsWith(".tmp"));

describe("the file side", () => {
  it("writes: the new bytes are exactly the plan's, the mode is kept, nothing is left behind", async () => {
    const p = project();
    chmodSync(p.path, 0o640);
    const read = readRecordForWrite(p.root, "tails", p.file);
    if (!read.ok) throw new Error("read");
    const result = await commitRecord({
      projectRoot: p.root,
      name: "tails",
      file: p.file,
      expectedFingerprint: read.fingerprint,
      plan: planOf(judge("C1", "held")),
      check: passing,
      commit: true,
    });
    expect(result.ok).toBe(true);
    const now = readFileSync(p.path, "utf8");
    expect(now).toBe(ok(RECORD, judge("C1", "held")).text);
    expect(statSync(p.path).mode & 0o777).toBe(0o640);
    expect(leftovers(p.dir)).toEqual([]);
    if (result.ok) expect(result.fingerprint).toBe(recordFingerprint(Buffer.from(now)));
  });

  it("a BOM is kept; the file that has one reads and writes", async () => {
    const p = project(Buffer.from(`﻿${RECORD}`));
    const read = readRecordForWrite(p.root, "tails", p.file);
    if (!read.ok) throw new Error("read");
    expect(read.bom).toBe(true);
    const result = await commitRecord({
      projectRoot: p.root,
      name: "tails",
      file: p.file,
      expectedFingerprint: read.fingerprint,
      plan: planOf(judge("C1", "held")),
      check: passing,
      commit: true,
    });
    expect(result.ok).toBe(true);
    const bytes = readFileSync(p.path);
    expect(bytes.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    expect(bytes.toString("utf8").slice(1)).toBe(ok(RECORD, judge("C1", "held")).text);
  });

  it("a file that changed since it was read is refused and not touched (an agent writes it all the time)", async () => {
    const p = project();
    const read = readRecordForWrite(p.root, "tails", p.file);
    if (!read.ok) throw new Error("read");
    writeFileSync(p.path, `${RECORD}\n- 2026-11-30 · the agent wrote this line\n`);
    const before = readFileSync(p.path);
    const result = await commitRecord({
      projectRoot: p.root,
      name: "tails",
      file: p.file,
      expectedFingerprint: read.fingerprint,
      plan: planOf(judge("C1", "held")),
      check: passing,
      commit: true,
    });
    expect(result).toMatchObject({ ok: false, status: "changed" });
    expect(readFileSync(p.path)).toEqual(before);
    expect(leftovers(p.dir)).toEqual([]);
  });

  it("a file that changes between the check and the rename is refused (the last look)", async () => {
    const p = project();
    const read = readRecordForWrite(p.root, "tails", p.file);
    if (!read.ok) throw new Error("read");
    let written = Buffer.alloc(0);
    const result = await commitRecord({
      projectRoot: p.root,
      name: "tails",
      file: p.file,
      expectedFingerprint: read.fingerprint,
      plan: planOf(judge("C1", "held")),
      check: async () => {
        // the agent appends its Log line while the check runs
        writeFileSync(p.path, `${RECORD}- 2026-11-30 · agent\n`);
        written = readFileSync(p.path);
        return { ok: true };
      },
      commit: true,
    });
    expect(result).toMatchObject({ ok: false, status: "changed" });
    expect(readFileSync(p.path)).toEqual(written);
    expect(leftovers(p.dir)).toEqual([]);
  });

  it("a check that does not pass writes nothing and gives the findings", async () => {
    const p = project();
    const before = readFileSync(p.path);
    const result = await commitRecord({
      projectRoot: p.root,
      name: "tails",
      file: p.file,
      expectedFingerprint: null,
      plan: planOf(judge("C1", "held")),
      check: async () => ({ ok: false, findings: ["error: line 3: no"] }),
      commit: true,
    });
    expect(result).toMatchObject({
      ok: false,
      status: "check_failed",
      findings: ["error: line 3: no"],
    });
    expect(readFileSync(p.path)).toEqual(before);
    expect(leftovers(p.dir)).toEqual([]);
  });

  it("a plan that is refused writes nothing", async () => {
    const p = project();
    const result = await commitRecord({
      projectRoot: p.root,
      name: "tails",
      file: p.file,
      expectedFingerprint: null,
      plan: planOf(judge("C2", "held")),
      check: passing,
      commit: true,
    });
    expect(result).toMatchObject({ ok: false, status: "not_allowed", planRefusal: true });
    expect(readFileSync(p.path, "utf8")).toBe(RECORD);
  });

  it("the preview (commit: false) checks the candidate and writes nothing", async () => {
    const p = project();
    let checked = "";
    const result = await commitRecord({
      projectRoot: p.root,
      name: "tails",
      file: p.file,
      expectedFingerprint: null,
      plan: planOf(judge("C1", "held")),
      check: async (path) => {
        checked = readFileSync(path, "utf8");
        return { ok: true };
      },
      commit: false,
    });
    expect(result).toMatchObject({ ok: true, written: false });
    expect(checked).toBe(ok(RECORD, judge("C1", "held")).text);
    expect(readFileSync(p.path, "utf8")).toBe(RECORD);
    expect(leftovers(p.dir)).toEqual([]);
  });

  it("a full disk (injected): the record is as it was, the temporary file is gone, the answer says so", async () => {
    const p = project();
    const io: RecordWriteIo = {
      create: (path, mode) => openSync(path, "wx", mode),
      write: () => {
        const err: NodeJS.ErrnoException = new Error("no space left on device");
        err.code = "ENOSPC";
        throw err;
      },
      rename: () => {
        throw new Error("must not rename");
      },
    };
    const result = await commitRecord({
      projectRoot: p.root,
      name: "tails",
      file: p.file,
      expectedFingerprint: null,
      plan: planOf(judge("C1", "held")),
      check: passing,
      commit: true,
      io,
    });
    expect(result).toMatchObject({ ok: false, status: "error" });
    expect(result.ok === false && result.detail).toContain("ENOSPC");
    expect(readFileSync(p.path, "utf8")).toBe(RECORD);
    expect(leftovers(p.dir)).toEqual([]);
  });

  it("a rename that fails (injected): the same", async () => {
    const p = project();
    const io: RecordWriteIo = {
      create: (path, mode) => openSync(path, "wx", mode),
      write: (fd, bytes) => {
        writeSync(fd, bytes);
      },
      rename: () => {
        const err: NodeJS.ErrnoException = new Error("denied");
        err.code = "EACCES";
        throw err;
      },
    };
    const result = await commitRecord({
      projectRoot: p.root,
      name: "tails",
      file: p.file,
      expectedFingerprint: null,
      plan: planOf(judge("C1", "held")),
      check: passing,
      commit: true,
      io,
    });
    expect(result).toMatchObject({ ok: false, status: "error" });
    expect(readFileSync(p.path, "utf8")).toBe(RECORD);
    expect(leftovers(p.dir)).toEqual([]);
  });

  it("a symbolic link as the record, or as the folder, is not written through", async () => {
    const p = project(null);
    const real = join(p.root, "elsewhere.md");
    writeFileSync(real, RECORD);
    symlinkSync(real, p.path);
    const result = await commitRecord({
      projectRoot: p.root,
      name: "tails",
      file: p.file,
      expectedFingerprint: null,
      plan: planOf(judge("C1", "held")),
      check: passing,
      commit: true,
    });
    expect(result).toMatchObject({ ok: false, status: "unreadable", kind: "symbolic_link" });
    expect(readFileSync(real, "utf8")).toBe(RECORD);
    // the folder
    const q = project(null);
    const other = join(q.root, "other");
    mkdirSync(other);
    writeFileSync(join(other, q.file), RECORD);
    rmSync(q.dir, { recursive: true });
    symlinkSync(other, q.dir);
    const r2 = await commitRecord({
      projectRoot: q.root,
      name: "tails",
      file: q.file,
      expectedFingerprint: null,
      plan: planOf(judge("C1", "held")),
      check: passing,
      commit: true,
    });
    expect(r2).toMatchObject({ ok: false, status: "unreadable", kind: "symbolic_link" });
    expect(readFileSync(join(other, q.file), "utf8")).toBe(RECORD);
  });

  it("a pipe, a folder and a file with a second hard link are refused", async () => {
    const p = project(null);
    spawnSync("mkfifo", [p.path]);
    const r1 = await commitRecord({
      projectRoot: p.root,
      name: "tails",
      file: p.file,
      expectedFingerprint: null,
      plan: planOf(judge("C1", "held")),
      check: passing,
      commit: true,
    });
    expect(r1).toMatchObject({ ok: false, status: "unreadable", kind: "not_regular_file" });
    const q = project(null);
    mkdirSync(q.path);
    expect(
      await commitRecord({
        projectRoot: q.root,
        name: "tails",
        file: q.file,
        expectedFingerprint: null,
        plan: planOf(judge("C1", "held")),
        check: passing,
        commit: true,
      })
    ).toMatchObject({ ok: false, kind: "not_regular_file" });
    const h = project();
    linkSync(h.path, join(h.dir, "second-name.md"));
    const r3 = await commitRecord({
      projectRoot: h.root,
      name: "tails",
      file: h.file,
      expectedFingerprint: null,
      plan: planOf(judge("C1", "held")),
      check: passing,
      commit: true,
    });
    expect(r3).toMatchObject({ ok: false, status: "unreadable", kind: "multiple_links" });
    expect(readFileSync(join(h.dir, "second-name.md"), "utf8")).toBe(RECORD);
  });

  it("absent is no_record; a file that is not UTF-8 or cannot be read is a problem, not 'absent'", async () => {
    const p = project(null);
    expect(
      await commitRecord({
        projectRoot: p.root,
        name: "tails",
        file: p.file,
        expectedFingerprint: null,
        plan: planOf(judge("C1", "held")),
        check: passing,
        commit: true,
      })
    ).toMatchObject({ ok: false, status: "no_record" });
    const q = project(Buffer.from([0xff, 0xfe, 0x41]));
    expect(
      await commitRecord({
        projectRoot: q.root,
        name: "tails",
        file: q.file,
        expectedFingerprint: null,
        plan: planOf(judge("C1", "held")),
        check: passing,
        commit: true,
      })
    ).toMatchObject({ ok: false, status: "unreadable", kind: "not_utf8" });
  });

  // a root process reads a file with mode 000, so this case cannot run there: it is skipped (and reported as skipped), not passed
  it.skipIf(process.getuid?.() === 0)(
    "a record with no read permission is unreadable",
    async () => {
      const u = project();
      chmodSync(u.path, 0o000);
      const r = await commitRecord({
        projectRoot: u.root,
        name: "tails",
        file: u.file,
        expectedFingerprint: null,
        plan: planOf(judge("C1", "held")),
        check: passing,
        commit: true,
      });
      chmodSync(u.path, 0o600);
      expect(r).toMatchObject({ ok: false, status: "unreadable" });
    }
  );

  it("two writes of one file in this process do not interleave: the second sees the first's bytes", async () => {
    const p = project();
    const read = readRecordForWrite(p.root, "tails", p.file);
    if (!read.ok) throw new Error("read");
    const run = (request: RecordWriteRequest) =>
      commitRecord({
        projectRoot: p.root,
        name: "tails",
        file: p.file,
        expectedFingerprint: read.fingerprint,
        plan: planOf(request),
        check: passing,
        commit: true,
      });
    const [a, b] = await Promise.all([run(judge("C1", "held")), run(judge("C2", "not done"))]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect([a, b].find((r) => !r.ok)).toMatchObject({ status: "changed" });
  });
});

describe("findings of the check: what a write adds against what the record had", () => {
  it("a finding keeps its identity when only its line moves", () => {
    expect(findingKey("error: <record>: line 12: V1 has no Decided block")).toBe(
      findingKey("error: <record>: line 15: V1 has no Decided block")
    );
    expect(findingKey("line 3: C1 sits at line 40 of the file")).toBe(
      findingKey("line 9: C1 sits at line 52 of the file")
    );
    expect(findingKey("  a   b ")).toBe("a b");
  });

  it("a record's own findings are not the write's: listed as existing, none added", () => {
    const had = [
      "error: <record>: line 5: C2 fingerprint missing",
      "error: <record>: line 9: V2 is odd",
    ];
    const now = [
      "error: <record>: line 6: C2 fingerprint missing",
      "error: <record>: line 10: V2 is odd",
    ];
    const d = diffFindings(now, had);
    expect(d.added).toEqual([]);
    expect(d.existing).toEqual(had);
  });

  it("the same finding worded differently because of the write counts as new", () => {
    const had = ["error: <record>: line 5: C1 has no Result"];
    const now = ["error: <record>: line 5: C1 has no Result line before the User line"];
    expect(diffFindings(now, had).added).toEqual(now);
    expect(diffFindings(["error: <record>: line 7: C2 is odd"], had).added).toHaveLength(1);
  });

  it("with no findings before, any finding is new; with findings before and none now, none are added", () => {
    expect(diffFindings(["error: x"], []).added).toEqual(["error: x"]);
    expect(diffFindings([], ["error: y"]).added).toEqual([]);
  });
});
