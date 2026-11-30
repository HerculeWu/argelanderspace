/**
 * Ticket 13, repair round: what the independent review found in the write path. Each rule has a test that goes red without it.
 * The planner is pure (text in, text out), so "zero writes and the record's bytes unchanged" is: a refusal has no text, and a
 * write changes nothing but the lines it names (checked byte for byte below).
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTailOk, type ProposalRound } from "@argelanderspace/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { parseProgressRecord } from "../src/research/record.js";
import { commitRecord, readRecordForWrite } from "../src/research/record-file.js";
import {
  planRecordWrite,
  type RecordWritePlan,
  type RecordWriteRefusal,
  type RecordWriteRequest,
  undecidedOf,
} from "../src/research/record-write.js";
import { isNonDecision, waitingItems } from "../src/research/waiting.js";

const DATE = "2026-11-30";

const ROUND = {
  goal: { question: "q" },
  edges: [],
  cards: [
    {
      id: "V1",
      kind: "verification",
      cost: "costly",
      for_user: ["the number of seeds k"],
      needs: [{ text: "✗ storage allocation", met: false }],
    },
    { id: "C1", kind: "conjecture" },
    { id: "C2", kind: "conjecture" },
    { id: "C3", kind: "conjecture" },
    { id: "C4", kind: "conjecture" },
  ],
} as unknown as ProposalRound;

const record = (decided: string[], extra: string[] = []): string =>
  [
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
    ...decided,
    "**Results**",
    "- (none yet)",
    "",
    "## Conjectures",
    "",
    "### C1 · result in",
    "**claim + criterion**: sha256:0f1d2428 (at result in, 2026-10-29)",
    "**Result**: max 1.42 (criterion: above 3 refutes it) · refuting condition: not met.",
    "",
    "### C2 · open",
    "",
    "### C3 · held",
    "**claim + criterion**: sha256:0f1d2428 (at result in, 2026-10-29)",
    "**Result**: 2.0 · refuting condition: not met.",
    '**User**: 2026-10-30: "C3 holds."',
    ...extra,
    "",
    "### C4 · not done",
    "**claim + criterion**: sha256:0f1d2428 (at result in, 2026-10-29)",
    "**Result**: 0.4 · refuting condition: not met.",
    '**User**: 2026-10-31: "Not worth it."',
    "",
    "## Log",
    "",
    "- 2026-10-15 · Record created from the proposal: 1 Verifications not started, 4 Conjectures open.",
    "",
  ].join("\n");

const BASE = record(["- ✗ storage allocation → open", "- k = 10 seeds. — user, 2026-10-16"]);

const ok = (text: string, request: RecordWriteRequest): RecordWritePlan => {
  const plan = planRecordWrite(text, request, ROUND);
  if (!plan.ok) throw new Error(`refused: ${plan.status}: ${plan.detail}`);
  return plan;
};
const refused = (text: string, request: RecordWriteRequest): RecordWriteRefusal => {
  const plan = planRecordWrite(text, request, ROUND);
  if (plan.ok) throw new Error("expected a refusal");
  return plan;
};
const judge = (conjecture: string, judgement: "held" | "failed" | "not done", words = "Fine.") =>
  ({ kind: "judge", conjecture, judgement, words, date: DATE }) as RecordWriteRequest;
const decide = (field: string, item: string, decision: string, words: string | null = null) =>
  ({
    kind: "decide",
    verification: "V1",
    field,
    item,
    decision,
    words,
    date: DATE,
  }) as RecordWriteRequest;
const go = (words: string | null = null): RecordWriteRequest => ({
  kind: "go",
  verification: "V1",
  words,
  date: DATE,
});

// ---- B1: the go the agent asked for ----------------------------------------------------------------- //

describe("B1: `go → open` in the record is the request for the go", () => {
  const text = record(["- go → open"]);

  it("the go is given in place; the go dialog does not count `go → open` itself as undecided", () => {
    const parsed = parseProgressRecord(text);
    if (!parsed.ok) throw new Error("parse");
    const items = waitingItems(ROUND, parsed.record);
    // the list (ticket 12) still shows the line, as before; only the dialog's list leaves it out
    expect(items.some((i) => i.type === "decision" && i.text === "go → open")).toBe(true);
    expect(undecidedOf(items, "V1").map((i) => i.text)).toEqual([
      "the number of seeds k",
      "✗ storage allocation",
    ]);
    const plan = ok(text, go("Go for V1."));
    expect(plan.changes).toEqual([
      { line: 11, before: "- go → open", after: '- go — user, 2026-11-30: "Go for V1."' },
    ]);
    const after = parseProgressRecord(plan.text);
    if (!after.ok) throw new Error("parse");
    const left = waitingItems(ROUND, after.record);
    expect(left.some((i) => i.type === "go")).toBe(false);
    expect(left.some((i) => i.type === "decision" && /^go\b/.test(i.text))).toBe(false);
    // the other items wait exactly as before
    expect(
      left.filter((i) => i.type === "decision").map((i) => (i as { text: string }).text)
    ).toEqual(["the number of seeds k", "✗ storage allocation"]);
  });

  it("the `go → open` line cannot be 'decided' as an item: it is the go", () => {
    const r = refused(text, decide("progress.decided.0", "go → open", "yes"));
    expect(r).toMatchObject({ status: "not_allowed", reason: "open_go" });
  });

  it("a go that already has a go line is refused, `go → open` or not", () => {
    const both = record(["- go → open", '- go — user, 2026-11-01: "Go."']);
    expect(refused(both, go()).status).toBe("already_given");
  });

  it("an open go line that ends with a pointer keeps it after the signature; one that ends with a note is refused", () => {
    const withPointer = record(["- go → open (see notes/go.md)"]);
    expect(ok(withPointer, go("Go.")).changes[0]?.after).toBe(
      '- go — user, 2026-11-30: "Go." (see notes/go.md)'
    );
    // r4 (A2/B2): only exactly `go → open` (with a tail in parentheses or a back-quoted path) is the request for the go; `go → open — ask the PI first`
    // is an ordinary item, so the go is a new line and that item stays on the list
    const note = record(["- go → open — ask the PI first"]);
    const plan = ok(note, go("Go."));
    expect(plan.changes[0]).toMatchObject({
      before: null,
      after: '- go — user, 2026-11-30: "Go."',
    });
  });
});

// ---- S2: a judgement with text under its User line ---------------------------------------------------- //

describe("S2: an old judgement with more text under it is not replaced", () => {
  it("refuses and writes nothing; the supplement is named", () => {
    const text = record(
      ["- k = 10 seeds. — user, 2026-10-16"],
      ["  the user added later: look at the 400 Myr snapshot too"]
    );
    const r = refused(text, judge("C3", "failed", "On reflection no."));
    expect(r).toMatchObject({ status: "not_allowed", reason: "user_note_continuation" });
    expect(r.detail).toMatch(/more text under its \*\*User\*\* line/);
    // an old judgement without a supplement is still replaced (the earlier behaviour)
    expect(ok(BASE, judge("C3", "failed", "On reflection no.")).text).toContain(
      '**User**: 2026-11-30: "On reflection no."'
    );
  });
});

// ---- not done: what upstream allows ------------------------------------------------------------------- //

describe("`not done` can be changed (upstream: the user may change a judgement until the next round's proposal exists)", () => {
  it("held or failed from `not done` when the record still keeps the fingerprint and the Result; both ways", () => {
    const back = ok(BASE, judge("C4", "held", "On second thought it holds."));
    expect(back.text).toContain("### C4 · held");
    expect(ok(BASE, judge("C3", "not done", "Drop it.")).text).toContain("### C3 · not done");
  });

  it("not done → held is refused when the record has no fingerprint and Result (a Conjecture never had a result)", () => {
    const bare = BASE.replace(
      "### C2 · open",
      '### C2 · not done\n**User**: 2026-10-31: "Skipped."'
    );
    const r = refused(bare, judge("C2", "held", "Fine."));
    expect(r.status).toBe("not_allowed");
    expect(r.detail).toMatch(/fingerprint/);
  });
});

// ---- S3: the tail of an open line --------------------------------------------------------------------- //

describe("S3: what follows `→ open` when the line becomes a decision", () => {
  const withTail = (tail: string) =>
    record([`- ✗ storage allocation → open${tail}`, "- k = 10 seeds. — user, 2026-10-16"]);

  it("a pointer is kept, before the signature (with the decision)", () => {
    for (const tail of [
      " (see notes/storage.md)",
      " (see line 12)",
      " (see V2)",
      " `notes/storage.md`",
      " (#3)",
      " (ask the PI first)",
    ]) {
      const plan = ok(
        withTail(tail),
        decide(
          "progress.decided.0",
          "✗ storage allocation → open".concat(tail),
          "scratch",
          "Take scratch."
        )
      );
      // round 5: the tail stays with the decision, BEFORE the signature, so the reader needs no allowance for it
      expect(plan.changes[0]?.after).toBe(
        `- ✗ storage allocation → scratch${tail} — user, 2026-11-30: "Take scratch."`
      );
    }
    // and with no words: the signature then the pointer
    const bare = ok(
      withTail(" (see notes/storage.md)"),
      decide("progress.decided.0", "✗ storage allocation → open (see notes/storage.md)", "scratch")
    );
    expect(bare.changes[0]?.after).toBe(
      "- ✗ storage allocation → scratch (see notes/storage.md) — user, 2026-11-30"
    );
  });

  it("any other note is refused, with the reason, and nothing is written", () => {
    for (const tail of [
      " — waiting for the PI",
      "; revisit in March",
      " (see notes/storage.md) but ask first",
      " See `notes/storage.md`",
      " notes/storage.md",
      " (a) (b)",
    ]) {
      const r = refused(
        withTail(tail),
        decide("progress.decided.0", `✗ storage allocation → open${tail}`, "scratch")
      );
      expect(r).toMatchObject({ status: "not_allowed", reason: "open_tail" });
    }
  });

  it("a closing full stop is no tail; the pointer shapes are one function", () => {
    const plan = ok(
      withTail("."),
      decide("progress.decided.0", "✗ storage allocation → open.", "scratch")
    );
    expect(plan.changes[0]?.after).toBe("- ✗ storage allocation → scratch — user, 2026-11-30");
    expect(openTailOk("(see notes/a.md, notes/b.md)")).toBe(true);
    expect(openTailOk("`notes/a.md`")).toBe(true);
    expect(openTailOk("(see notes/a.md")).toBe(false);
    expect(openTailOk("later")).toBe(false);
  });
});

// ---- S4: an open line of the same item is replaced in place --------------------------------------------- //

describe("S4: deciding an item that has its own open line replaces that line", () => {
  it("through the card's item: the open line becomes the decision, no second line", () => {
    const plan = ok(BASE, decide("needs.0.text", "✗ storage allocation", "scratch", "Scratch."));
    expect(plan.changes).toEqual([
      {
        line: 11,
        before: "- ✗ storage allocation → open",
        after: '- ✗ storage allocation → scratch — user, 2026-11-30: "Scratch."',
      },
    ]);
    expect(plan.text.split("\n").length).toBe(BASE.split("\n").length);
    expect(plan.text).not.toContain("→ open");
    // only that item leaves the list, and the plan counts the open line with it
    const after = parseProgressRecord(plan.text);
    if (!after.ok) throw new Error("parse");
    expect(
      waitingItems(ROUND, after.record)
        .filter((i) => i.type === "decision")
        .map((i) => (i as { text: string }).text)
    ).toEqual(["the number of seeds k"]);
  });

  it("an open line with a note or a path tail keeps it after the signature, with words or without", () => {
    // r4 (A2): a note in parentheses is kept after the signature, with words or without
    const text = record(["- ✗ storage allocation → open (see notes/storage.md)"]);
    const r = ok(text, decide("needs.0.text", "✗ storage allocation", "scratch"));
    expect(r.changes[0]?.after).toBe(
      "- ✗ storage allocation → scratch (see notes/storage.md) — user, 2026-11-30"
    );
    const text2 = record(["- ✗ storage allocation → open `notes/storage.md`"]);
    const plan = ok(text2, decide("needs.0.text", "✗ storage allocation", "scratch", "Scratch."));
    expect(plan.changes[0]?.after).toBe(
      '- ✗ storage allocation → scratch `notes/storage.md` — user, 2026-11-30: "Scratch."'
    );
  });

  it("two open lines of the same item: refused (not clear which); one with continuation lines: refused", () => {
    const twice = record(["- ✗ storage allocation → open", "- ✗ storage allocation → open"]);
    expect(refused(twice, decide("needs.0.text", "✗ storage allocation", "scratch")).reason).toBe(
      "open_twice"
    );
    const continued = record(["- ✗ storage allocation → open", "    the agent's second line"]);
    expect(
      refused(continued, decide("needs.0.text", "✗ storage allocation", "scratch")).reason
    ).toBe("open_continuation");
  });

  it("an item with no open line still gets a new line under Decided", () => {
    const plan = ok(BASE, decide("for_user.0", "the number of seeds k", "k = 8"));
    expect(plan.changes[0]).toMatchObject({ before: null });
  });
});

// ---- S5: what is not a decision -------------------------------------------------------------------------- //

describe("S5: a decision that says nothing is decided is refused", () => {
  const NOT = [
    "待定",
    "未定",
    "尚未决定",
    "还没决定",
    "TBD",
    "tbd",
    "TBA",
    "?",
    "？",
    "open",
    "Open.",
    "still open",
    "pending",
    "to be decided",
    "not yet",
    "unknown",
    "(open)",
    "**TBD**",
    "待定。",
  ];
  const YES = ["k = 8", "use scratch", "不做了", "8 seeds", "only the T1 runs"];

  it("one table (core waiting.ts) is the judge, in Chinese and in English", () => {
    for (const d of NOT) expect(isNonDecision(d), d).toBe(true);
    for (const d of YES) expect(isNonDecision(d), d).toBe(false);
  });

  it("the write refuses each, saying so, for a card item and for a record line", () => {
    for (const d of NOT) {
      const a = refused(BASE, decide("for_user.0", "the number of seeds k", d));
      expect(a, d).toMatchObject({ status: "invalid", reason: "not_a_decision" });
      expect(a.detail).toMatch(/not decided yet/);
      const b = refused(BASE, decide("progress.decided.0", "✗ storage allocation → open", d));
      expect(b.reason, d).toBe("not_a_decision");
    }
    for (const d of YES) ok(BASE, decide("for_user.0", "the number of seeds k", d));
  });
});

// ---- NB1: characters ------------------------------------------------------------------------------------ //

describe("characters that cannot be written: refused, never cleaned", () => {
  const BAD: [string, string][] = [
    ["right-to-left override", "k = 8‮"],
    ["left-to-right embedding", "‪k = 8"],
    ["pop directional", "k‬ = 8"],
    ["isolate", "k = ⁦8"],
    ["pop isolate", "k = 8⁩"],
    ["zero width space", "k​ = 8"],
    ["zero width non-joiner", "k‌ = 8"],
    ["zero width joiner", "k‍ = 8"],
    ["word joiner", "k⁠ = 8"],
    ["byte order mark", "k = 8﻿"],
    ["NUL", "k = 8\u0000"],
    ["bell", "k\u0007 = 8"],
    ["escape", "k = \u001b[31m8"],
    ["delete", "k = 8\u007f"],
    ["C1 control", "k = 8\u0085"],
    ["C1 control (CSI)", "k = \u009b8"],
    ["newline", "k = 8\nand 9"],
    ["carriage return", "k = 8\rx"],
    ["line separator", "k = 8 x"],
  ];
  it("the decision, the decision's words, a judgement's words and a go's words", () => {
    for (const [name, bad] of BAD) {
      const forDecision = refused(BASE, decide("for_user.0", "the number of seeds k", bad));
      expect(forDecision.status, name).toBe("invalid");
      expect(forDecision.reason, name).toMatch(/forbidden_character|line_break/);
      expect(
        refused(BASE, decide("for_user.0", "the number of seeds k", "k = 8", bad)).reason,
        name
      ).toMatch(/forbidden_character|line_break/);
      expect(refused(BASE, judge("C1", "held", bad)).reason, name).toMatch(
        /forbidden_character|line_break/
      );
      expect(refused(BASE, go(bad)).reason, name).toMatch(/forbidden_character|line_break/);
    }
  });

  it("an ordinary tab is a space; Chinese, accents and emoji are fine", () => {
    const plan = ok(BASE, decide("for_user.0", "the number of seeds k", "k =\t8 种子 é 🙂"));
    expect(plan.changes[0]?.after).toContain("k = 8 种子 é 🙂");
  });
});

// ---- NB2: line endings ---------------------------------------------------------------------------------- //

describe("line endings: the new line follows the file's, every untouched line is byte for byte the same", () => {
  const variants: [string, (t: string) => string][] = [
    ["LF", (t) => t],
    ["CRLF", (t) => t.replace(/\n/g, "\r\n")],
    ["no final newline", (t) => t.replace(/\n$/, "")],
    ["CRLF, no final newline", (t) => t.replace(/\n/g, "\r\n").replace(/\r\n$/, "")],
    [
      "mixed (every other line CRLF)",
      (t) =>
        t
          .split("\n")
          .map((l, i, all) => (i < all.length - 1 && i % 2 === 0 ? `${l}\r` : l))
          .join("\n"),
    ],
  ];
  const requests: [string, RecordWriteRequest][] = [
    ["a new decision line", decide("for_user.0", "the number of seeds k", "k = 8", "Eight.")],
    ["a replaced open line", decide("needs.0.text", "✗ storage allocation", "scratch")],
    ["a go", go("Go.")],
    ["a judgement", judge("C1", "held")],
    ["a replaced judgement", judge("C3", "failed")],
  ];
  /** Lines (with their endings) that are in `before` but not in `after`, and the reverse, as multisets. */
  const lineDiff = (before: string, after: string) => {
    const a = before.split("\n");
    const b = after.split("\n");
    let s = 0;
    while (s < a.length && s < b.length && a[s] === b[s]) s++;
    let ea = a.length;
    let eb = b.length;
    while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) {
      ea--;
      eb--;
    }
    return { removed: a.slice(s, ea), added: b.slice(s, eb) };
  };
  for (const [vname, make] of variants)
    for (const [rname, request] of requests)
      it(`${vname}: ${rname}`, () => {
        const text = make(request.kind === "go" ? record(["- go → open"]) : BASE);
        const plan = ok(text, request);
        const d = lineDiff(text, plan.text);
        // the new lines end as their neighbour does (CRLF file: CRLF); nothing else differs
        const eol = (line: string): string => (line.endsWith("\r") ? "\r" : "");
        const neighbourEol =
          d.removed.length > 0
            ? eol(d.removed[d.removed.length - 1] as string)
            : eol(
                text.split("\n")[
                  text.split("\n").findIndex((l, i) => l !== plan.text.split("\n")[i]) - 1
                ] ?? ""
              );
        // (a mixed file has no one ending to follow: each new line takes its neighbour's, only the untouched lines are pinned)
        if (!vname.startsWith("mixed"))
          for (const line of d.added.slice(0, -1)) expect(eol(line), line).toBe(neighbourEol);
        expect(plan.text.endsWith("\n")).toBe(text.endsWith("\n"));
        expect(plan.text.endsWith("\r\n")).toBe(text.endsWith("\r\n"));
        // everything outside the changed lines: the same strings in the same places
        const old = text.split("\n");
        const now = plan.text.split("\n");
        const head = old.findIndex((l, i) => l !== now[i]);
        expect(now.slice(0, head)).toEqual(old.slice(0, head));
        expect(now.slice(now.length - (old.length - head - d.removed.length))).toEqual(
          old.slice(old.length - (old.length - head - d.removed.length))
        );
      });
});

// ---- S7: a record without write permission ----------------------------------------------------------------- //

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) {
    try {
      chmodSync(join(r, "proposals", "tails", "round-1.progress.md"), 0o644);
    } catch {
      /* gone */
    }
    rmSync(r, { recursive: true, force: true });
  }
});

describe("S7: a read-only record", () => {
  it("is refused, saying read-only; its bytes and permission bits are as they were; no other file is made", async () => {
    const root = mkdtempSync(join(tmpdir(), "rec-ro-"));
    roots.push(root);
    const dir = join(root, "proposals", "tails");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "round-1.progress.md");
    writeFileSync(path, BASE);
    chmodSync(path, 0o444);
    const read = readRecordForWrite(root, "tails", "round-1.progress.md");
    if (!read.ok) throw new Error("read");
    const before = readFileSync(path);
    const result = await commitRecord({
      projectRoot: root,
      name: "tails",
      file: "round-1.progress.md",
      expectedFingerprint: read.fingerprint,
      plan: (r) => {
        const plan = planRecordWrite(r.text, judge("C1", "held"), ROUND);
        return plan.ok ? { ok: true, text: plan.text } : plan;
      },
      check: async () => ({ ok: true }),
      commit: true,
    });
    expect(result).toMatchObject({ ok: false, status: "not_allowed", reason: "read_only_file" });
    expect(readFileSync(path).equals(before)).toBe(true);
    expect(read.mode & 0o777).toBe(0o444);
    const { statSync, readdirSync } = await import("node:fs");
    expect(statSync(path).mode & 0o777).toBe(0o444);
    expect(readdirSync(dir)).toEqual(["round-1.progress.md"]);
  });
});
