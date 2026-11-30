/**
 * Ticket 13, second repair round: the `✗ ` mark of an upstream record line, the tail of an open line, `go → open` as exactly
 * that line, the words that say nothing is decided, a second decision on the same item, and the original line's indentation.
 */
import { isNonDecision, isOpenGoText, type ProposalRound } from "@argelanderspace/contracts";
import { describe, expect, it } from "vitest";
import { parseProgressRecord } from "../src/research/record.js";
import {
  planRecordWrite,
  type RecordWritePlan,
  type RecordWriteRefusal,
  type RecordWriteRequest,
} from "../src/research/record-write.js";
import { correspondsTo, waitingItems } from "../src/research/waiting.js";

const DATE = "2026-11-30";
const round = (cost: "costly" | "cheap" = "costly"): ProposalRound =>
  ({
    goal: { question: "q" },
    edges: [],
    cards: [
      {
        id: "V1",
        kind: "verification",
        cost,
        for_user: ["the number of seeds k"],
        // upstream's Need text has no ✗: the record line carries it as a mark
        needs: [{ text: "storage allocation", met: false }],
      },
      { id: "C1", kind: "conjecture" },
    ],
  }) as unknown as ProposalRound;

const record = (decided: string[]): string =>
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
    "### C1 · open",
    "",
    "## Log",
    "",
    "- 2026-10-15 · Record created.",
    "",
  ].join("\n");

const decide = (
  field: string,
  item: string,
  decision: string,
  words: string | null = null
): RecordWriteRequest => ({
  kind: "decide",
  verification: "V1",
  field,
  item,
  decision,
  words,
  date: DATE,
});
const go = (): RecordWriteRequest => ({ kind: "go", verification: "V1", words: null, date: DATE });

const plan = (
  text: string,
  req: RecordWriteRequest,
  r: ProposalRound = round()
): RecordWritePlan | RecordWriteRefusal => planRecordWrite(text, req, r);
const ok = (text: string, req: RecordWriteRequest, r?: ProposalRound): RecordWritePlan => {
  const p = plan(text, req, r);
  if (!p.ok) throw new Error(`refused: ${p.status}: ${p.reason}: ${p.detail}`);
  return p;
};
const refused = (text: string, req: RecordWriteRequest, r?: ProposalRound): RecordWriteRefusal => {
  const p = plan(text, req, r);
  if (p.ok) throw new Error("expected a refusal");
  return p;
};
const waits = (text: string, r: ProposalRound = round()): string[] => {
  const p = parseProgressRecord(text);
  if (!p.ok) throw new Error(p.messages.join(";"));
  return waitingItems(r, p.record).map((i) =>
    i.type === "judgement" ? `J ${i.conjecture}` : `${i.type}:${"text" in i ? i.text : ""}`
  );
};

describe("A1: the `✗ ` of a record line is a mark, not a word of the item", () => {
  const open = record(["- ✗ storage allocation → open", "- k = 8. → open"]);

  it("deciding the Need from the card replaces the `✗` open line in place and keeps its mark", () => {
    const p = ok(open, decide("needs.0.text", "storage allocation", "scratch", "Scratch."));
    expect(p.changes).toEqual([
      {
        line: 11,
        before: "- ✗ storage allocation → open",
        after: '- ✗ storage allocation → scratch — user, 2026-11-30: "Scratch."',
      },
    ]);
    expect(p.text).not.toContain("storage allocation → open");
    expect(waits(p.text)).not.toContain("decision:storage allocation");
    expect(waits(p.text)).not.toContain("decision:✗ storage allocation → scratch");
  });

  it("deciding the open record line takes the card's Need out of the list, one line, one item", () => {
    const text = record(["- ✗ storage allocation → open"]);
    const item = "✗ storage allocation → open";
    const p = ok(text, decide("progress.decided.0", item, "scratch"));
    expect(p.changes[0]?.after).toBe("- ✗ storage allocation → scratch — user, 2026-11-30");
    expect(p.alsoDecided).toBe(1);
    expect(waits(p.text).filter((w) => w.startsWith("decision:"))).toEqual([
      "decision:the number of seeds k",
    ]);
  });

  it("the reader: a signed `✗` line decides the item without the mark, and nothing without a signature does", () => {
    expect(
      correspondsTo("✗ storage allocation → scratch — user, 2026-11-30", "storage allocation")
    ).toBe(true);
    expect(
      correspondsTo("✗  storage allocation → scratch — user, 2026-11-30", "storage allocation")
    ).toBe(true);
    expect(correspondsTo("✗ storage allocation → scratch", "storage allocation")).toBe(false);
    expect(
      correspondsTo("✗ storage allocation → scratch — somebody, 2026-11-30", "storage allocation")
    ).toBe(false);
    expect(
      correspondsTo("✗✗ storage allocation → scratch — user, 2026-11-30", "storage allocation")
    ).toBe(false);
  });

  it("a second decision on the same item is refused from the card and from the record line, and writes nothing", () => {
    const decided = record(["- ✗ storage allocation → scratch — user, 2026-11-01"]);
    const a = refused(decided, decide("needs.0.text", "storage allocation", "tape"));
    expect(a).toMatchObject({ status: "not_allowed", reason: "already_decided" });
    expect(a.detail).toMatch(/line 11/);
    expect(a.detail).toMatch(/edit the record by hand/);
    const two = record([
      "- ✗ storage allocation → open",
      "- storage allocation → scratch — user, 2026-11-01",
    ]);
    const b = refused(two, decide("progress.decided.0", "✗ storage allocation → open", "tape"));
    expect(b.reason).toBe("already_decided");
    expect(b.detail).toMatch(/line 12/);
    const c = refused(two, decide("needs.0.text", "storage allocation", "tape"));
    expect(c.reason).toBe("already_decided");
    // the record route on a line that is already the user's decision (the page asking twice from the same list)
    const d = refused(
      two,
      decide("progress.decided.1", "storage allocation → scratch — user, 2026-11-01", "tape")
    );
    expect(d).toMatchObject({ status: "not_allowed", reason: "already_decided", line: 12 });
  });

  it("a card item without a user's signed line is never hidden by a `✗` line", () => {
    const unsigned = record([
      "- ✗ storage allocation → scratch",
      "- ✗ storage allocation → tape — somebody, 2026-11-01",
    ]);
    expect(waits(unsigned)).toContain("decision:storage allocation");
  });
});

describe("A2: the tail of an open line, and the reader that takes the same shape", () => {
  const tails = ["(see notes/shift.md)", "(asked 2026-11-21)", "(V2)", "`notes/shift.md`"];
  for (const tail of tails) {
    it(`${tail} is kept after the signature (and the words) and the written line decides the item`, () => {
      const text = record([`- ✗ storage allocation → open ${tail}`]);
      const withWords = ok(
        text,
        decide("progress.decided.0", `✗ storage allocation → open ${tail}`, "scratch", "Scratch.")
      );
      expect(withWords.changes[0]?.after).toBe(
        `- ✗ storage allocation → scratch — user, 2026-11-30: "Scratch." ${tail}`
      );
      expect(waits(withWords.text)).not.toContain("decision:storage allocation");
      const bare = ok(text, decide("needs.0.text", "storage allocation", "scratch"));
      expect(bare.changes[0]?.after).toBe(
        `- ✗ storage allocation → scratch — user, 2026-11-30 ${tail}`
      );
      expect(waits(bare.text)).not.toContain("decision:storage allocation");
    });
  }

  it("text after the marker that is not one note or one path is refused with an honest reason, from both routes", () => {
    for (const tail of [
      "see notes/shift.md",
      "— waiting for C1",
      "(a) (b)",
      "(a (nested))",
      "`a` `b`",
    ]) {
      const text = record([`- ✗ storage allocation → open ${tail}`]);
      for (const req of [
        decide("progress.decided.0", `✗ storage allocation → open ${tail}`, "scratch"),
        decide("needs.0.text", "storage allocation", "scratch"),
      ]) {
        const r = refused(text, req);
        expect(r.reason, tail).toBe("open_tail");
        expect(r.detail).toMatch(/not in parentheses/);
        expect(r.detail).not.toMatch(/not a pointer/);
      }
    }
  });

  it("the reader takes exactly that shape after a signature", () => {
    const item = "storage allocation";
    const line = (after: string) => `${item} → scratch — user, 2026-11-30${after}`;
    for (const after of [
      "",
      ': "x"',
      ': "x" (V2)',
      " (V2)",
      ': "x" `notes/a.md`',
      ': "x" See `notes/a.md`',
      " `notes/a.md`",
    ])
      expect(correspondsTo(line(after), item), after).toBe(true);
    for (const after of [': "x" (a) (b)', "; not decided yet", " — revoked", " (a (b))"])
      expect(correspondsTo(line(after), item), after).toBe(false);
  });
});

describe("B2/B3: only exactly `go → open` is the request for the go", () => {
  it("one discriminator", () => {
    for (const t of [
      "go → open",
      "GO -> open",
      "go: open",
      "go → open (asked 2026-11-21)",
      "go → open `notes/go.md`",
      "✗ go → open",
    ])
      expect(isOpenGoText(t), t).toBe(true);
    for (const t of [
      "go: which cluster, A or B → open",
      "go → wait for C1 → open",
      "go → open the second run",
      "go → open — ask the PI",
      "going → open",
    ])
      expect(isOpenGoText(t), t).toBe(false);
  });

  it("a longer `go …` item is an ordinary item: decided on its own, the go line does not replace it", () => {
    const text = record(["- go: which cluster, A or B → open"]);
    const items = waits(text);
    expect(items).toContain("decision:go: which cluster, A or B → open");
    const p = ok(
      text,
      decide("progress.decided.0", "go: which cluster, A or B → open", "cluster A")
    );
    expect(p.changes[0]?.after).toBe("- go: which cluster, A or B → cluster A — user, 2026-11-30");
    const g = ok(text, go());
    expect(g.changes[0]).toMatchObject({ before: null });
    expect(g.text).toContain("- go: which cluster, A or B → open");
  });

  it("a cheap Verification's `go → open` is an ordinary item and can be decided", () => {
    const text = record(["- go → open"]);
    const p = ok(text, decide("progress.decided.0", "go → open", "yes, run it"), round("cheap"));
    expect(p.changes[0]?.after).toBe("- go → yes, run it — user, 2026-11-30");
    // for a costly one it is still the go
    expect(
      refused(text, decide("progress.decided.0", "go → open", "yes"), round("costly")).reason
    ).toBe("open_go");
  });
});

describe("B4: only the WHOLE decision being one of the words says nothing is decided", () => {
  const SENTENCES = [
    "Open-source the code first",
    "unknown-rate model B",
    "k=10, right?",
    "待定系数法",
    "未定义的边界用周期条件",
    "pending the C1 run, use 8",
    "not yet 8",
  ];
  const NOTHING = ["open", " Open. ", "(TBD)", "待定。", "？", "...", "still open!", "未决"];
  it("sentences are decisions; the bare words are not", () => {
    for (const d of SENTENCES) expect(isNonDecision(d), d).toBe(false);
    for (const d of NOTHING) expect(isNonDecision(d), d).toBe(true);
  });
  it("such a sentence is written; one that would read as an open marker is refused as that, not as undecided", () => {
    const text = record(["- k = 8. → open"]);
    for (const d of [
      "Open-source the code first",
      "unknown-rate model B",
      "k=10, right?",
      "待定系数法",
    ])
      expect(
        ok(text, decide("for_user.0", "the number of seeds k", d)).changes[0]?.after
      ).toContain(`→ ${d} — user`);
    const r = refused(text, decide("for_user.0", "the number of seeds k", "open the second run"));
    expect(r.reason).toBe("reads_as_open");
    expect(r.detail).not.toMatch(/not a decision/);
  });
  it("what the reader newly counts as decided always has the user's signature", () => {
    const unsigned = record([
      "- the number of seeds k → open the second run",
      "- the number of seeds k → unknown-rate model B",
      "- the number of seeds k → unknown-rate model B — somebody, 2026-11-01",
    ]);
    expect(waits(unsigned)).toContain("decision:the number of seeds k");
    const signed = record(["- the number of seeds k → unknown-rate model B — user, 2026-11-01"]);
    expect(waits(signed)).not.toContain("decision:the number of seeds k");
  });
});

describe("B7: a replaced line keeps the original indentation and list marker", () => {
  it("an indented `- ` line stays indented, for the card route and the record route", () => {
    const text = record(["  - ✗ storage allocation → open", "-   k = 8. → open"]);
    const a = ok(text, decide("needs.0.text", "storage allocation", "scratch"));
    expect(a.changes[0]?.after).toBe("  - ✗ storage allocation → scratch — user, 2026-11-30");
    const b = ok(text, decide("progress.decided.1", "k = 8. → open", "8"));
    expect(b.changes[0]?.after).toBe("-   k = 8. → 8 — user, 2026-11-30");
    expect(waits(a.text)).not.toContain("decision:storage allocation");
  });
  it("the go line keeps it too", () => {
    const g = ok(record(["  - go → open"]), go());
    expect(g.changes[0]?.after).toBe("  - go — user, 2026-11-30");
  });
});
