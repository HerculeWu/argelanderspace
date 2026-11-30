/**
 * Ticket 13, second repair round: the `✗ ` mark of an upstream record line, the tail of an open line, `go → open` as exactly
 * that line, the words that say nothing is decided, a second decision on the same item, and the original line's indentation.
 */
import {
  isNonDecision,
  isOpenGoLike,
  isOpenGoText,
  type ProposalRound,
} from "@argelanderspace/contracts";
import { describe, expect, it } from "vitest";
import { parseProgressRecord } from "../src/research/record.js";
import {
  planRecordWrite,
  type RecordWritePlan,
  type RecordWriteRefusal,
  type RecordWriteRequest,
  undecidedOf,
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

  it("already_decided only when the reader's list really lacks the item", () => {
    const decided = record(["- ✗ storage allocation → scratch — user, 2026-11-01"]);
    const a = refused(decided, decide("needs.0.text", "storage allocation", "tape"));
    expect(a).toMatchObject({ status: "not_allowed", reason: "already_decided" });
    expect(a.detail).toMatch(/line 11/);
    expect(a.detail).toMatch(/edit the record by hand/);
    // the record's own `✗ … → open` line is itself listed: deciding it is written (the page lists both lines), not refused
    const two = record([
      "- ✗ storage allocation → open",
      "- storage allocation → scratch — user, 2026-11-01",
    ]);
    ok(two, decide("progress.decided.0", "✗ storage allocation → open", "tape"));
    const c = refused(two, decide("needs.0.text", "storage allocation", "tape"));
    expect(c.reason).toBe("already_decided");
    // a line that is not an open item is not something to decide (and is not "already decided": it is not listed)
    const d = refused(
      two,
      decide("progress.decided.1", "storage allocation → scratch — user, 2026-11-01", "tape")
    );
    expect(d.status).toBe("not_allowed");
    expect(d.reason).toBeUndefined();
  });

  it("a signed line with a continuation does not move the item out, so it is not 'already decided' and the write goes on", () => {
    const cont = record([
      "- the number of seeds k → 8 — user, 2026-11-01",
      "    and then a second line",
    ]);
    expect(waits(cont)).toContain("decision:the number of seeds k");
    ok(cont, decide("for_user.0", "the number of seeds k", "10"));
  });

  it("a card item without a user's signed line is never hidden by a `✗` line", () => {
    const unsigned = record([
      "- ✗ storage allocation → scratch",
      "- ✗ storage allocation → tape — somebody, 2026-11-01",
    ]);
    expect(waits(unsigned)).toContain("decision:storage allocation");
  });
});

describe("A2: the tail of an open line sits with the decision, before the signature", () => {
  const tails = ["(see notes/shift.md)", "(asked 2026-11-21)", "(V2)", "`notes/shift.md`"];
  for (const tail of tails) {
    it(`${tail} is kept after the decision, before the signature, and the written line decides the item`, () => {
      const text = record([`- ✗ storage allocation → open ${tail}`]);
      const withWords = ok(
        text,
        decide("progress.decided.0", `✗ storage allocation → open ${tail}`, "scratch", "Scratch.")
      );
      expect(withWords.changes[0]?.after).toBe(
        `- ✗ storage allocation → scratch ${tail} — user, 2026-11-30: "Scratch."`
      );
      expect(waits(withWords.text)).not.toContain("decision:storage allocation");
      const bare = ok(text, decide("needs.0.text", "storage allocation", "scratch"));
      expect(bare.changes[0]?.after).toBe(
        `- ✗ storage allocation → scratch ${tail} — user, 2026-11-30`
      );
      expect(waits(bare.text)).not.toContain("decision:storage allocation");
    });
  }

  it("text after the marker that is not ONE note or ONE path is refused with an honest reason, from both routes", () => {
    for (const tail of [
      "see notes/shift.md",
      "— waiting for C1",
      "(a) (b)",
      "(a (nested))",
      "`a` `b`",
      "(see notes/a.md) and then",
      "(a\tb)",
      "(a\u200bb)",
      "(a\u202eb)",
    ]) {
      const text = record([`- ✗ storage allocation → open ${tail}`]);
      for (const req of [
        decide("progress.decided.0", `✗ storage allocation → open ${tail}`, "scratch"),
        decide("needs.0.text", "storage allocation", "scratch"),
      ]) {
        const r = refused(text, req);
        expect(r.reason, tail).toBe("open_tail");
        expect(r.detail).toMatch(/ONE note|control/);
        expect(r.detail).not.toMatch(/not in parentheses/);
      }
    }
  });

  it("a note that the reader would take for 'not decided' or for an open marker is refused as that, saying which word", () => {
    for (const [tail, trigger] of [
      ["(still open)", "still open"],
      ["(pending review)", "pending"],
      ["(TBD)", "tbd"],
      ["(why?)", "?"],
    ] as const) {
      const text = record([`- ✗ storage allocation → open ${tail}`]);
      const r = refused(text, decide("needs.0.text", "storage allocation", "scratch"));
      expect(r.reason, tail).toBe("note_not_a_decision");
      expect(r.trigger).toBe(trigger);
      expect(r.detail).toMatch(/hand/);
    }
    const marker = record(["- ✗ storage allocation → open (: open)"]);
    expect(refused(marker, decide("needs.0.text", "storage allocation", "scratch")).reason).toBe(
      "note_reads_as_open"
    );
  });

  it("the reader takes after a signature what it took in ticket 12, and nothing more", () => {
    const item = "storage allocation";
    const line = (after: string) => `${item} → scratch — user, 2026-11-30${after}`;
    for (const after of [
      "",
      ': "x"',
      ': "x" `notes/a.md`',
      ': "x" See `notes/a.md`',
      ': "x" notes/a.md',
    ])
      expect(correspondsTo(line(after), item), after).toBe(true);
    for (const after of [
      ': "x" (V2)',
      " (V2)",
      " `notes/a.md`",
      ': "x" (a) (b)',
      "; not decided yet",
      " — revoked",
      " (a (b))",
      " (revoked, ask again)",
      ': "ok" (withdrawn later)',
    ])
      expect(correspondsTo(line(after), item), after).toBe(false);
  });
});

describe("B2/B3: only exactly `go → open` is replaced by the go; another open line that begins with `go` is left to a hand edit", () => {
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

  it("an open line that begins with `go:` is the reader's go request that the write does not touch: decide refuses it (open_go, truthfully worded), the go is appended and the line stays, the dialog lists it as undecided", () => {
    const text = record(["- go: which cluster, A or B → open"]);
    expect(waits(text)).toContain("decision:go: which cluster, A or B → open");
    expect(waits(text)).not.toContain("go:undefined");
    const r = refused(
      text,
      decide("progress.decided.0", "go: which cluster, A or B → open", "cluster A")
    );
    expect(r).toMatchObject({ status: "not_allowed", reason: "open_go" });
    // the reason is the true one: not "read as the go given" (it is not: only `go — user, <date>` is)
    expect(r.detail).toMatch(/hand/);
    expect(r.detail).toMatch(/stop being that line/);
    expect(r.detail).not.toMatch(/give the go instead/);
    const g = ok(text, go());
    expect(g.changes[0]).toMatchObject({ before: null });
    expect(g.text).toContain("- go: which cluster, A or B → open");
    expect(g.goLikeLeft).toBe(1);
    // the line is still listed afterwards and is undecided for the dialog; the go is given
    const after = parseProgressRecord(g.text);
    if (!after.ok) throw new Error("parse");
    expect(waits(g.text)).toContain("decision:go: which cluster, A or B → open");
    expect(waits(g.text).some((w) => w.startsWith("go:"))).toBe(false);
    expect(undecidedOf(waitingItems(round(), after.record), "V1").map((i) => i.text)).toContain(
      "go: which cluster, A or B → open"
    );
    // a second go is already given, and the decision is still refused, with the same reason
    expect(refused(g.text, go()).status).toBe("already_given");
    expect(
      refused(g.text, decide("progress.decided.0", "go: which cluster, A or B → open", "A")).reason
    ).toBe("open_go");
  });

  it("the other go-like shapes behave the same, and the exact `go → open` is not one of the undecided items", () => {
    for (const line of ["go → wait for C1 → open", "go → open, after C1", "GO = which → open"]) {
      const text = record([`- ${line}`]);
      expect(isOpenGoLike(line), line).toBe(true);
      expect(refused(text, decide("progress.decided.0", line, "x")).reason, line).toBe("open_go");
      expect(ok(text, go()).text, line).toContain(`- ${line}`);
      const parsed = parseProgressRecord(text);
      if (!parsed.ok) throw new Error("parse");
      expect(
        undecidedOf(waitingItems(round(), parsed.record), "V1").map((i) => i.text),
        line
      ).toContain(line);
    }
    const exact = parseProgressRecord(record(["- go → open"]));
    if (!exact.ok) throw new Error("parse");
    expect(
      undecidedOf(waitingItems(round(), exact.record), "V1")
        .map((i) => i.text)
        .sort()
    ).toEqual(["storage allocation", "the number of seeds k"]);
  });

  it("`go → open` and a go-like line in one card: the go replaces the first in place, the second stays", () => {
    const text = record(["- go → open", "- go: which cluster → open"]);
    const g = ok(text, go());
    expect(g.changes[0]).toMatchObject({ before: "- go → open", after: "- go — user, 2026-11-30" });
    expect(g.text).toContain("- go: which cluster → open");
    expect(g.goLikeLeft).toBe(1);
  });

  it("`✗ go → open` is replaced in place by the go, which does not keep the mark (the reader's go begins with `go`)", () => {
    const text = record(["- ✗ go → open"]);
    const g = ok(text, go());
    expect(g.changes[0]?.after).toBe("- go — user, 2026-11-30");
    // were the mark kept, the reader would not take the line for a go
    const kept = record(["- ✗ go — user, 2026-11-30"]);
    const p = parseProgressRecord(kept);
    if (!p.ok) throw new Error("parse");
    expect(p.record.verifications[0]?.decided[0]?.go).toBe(false);
  });

  it("two `go → open` lines: the go is refused (not clear which one it replaces), saying so", () => {
    const text = record(["- go → open", "- go → open"]);
    const r = refused(text, go());
    expect(r).toMatchObject({ status: "not_allowed", reason: "open_twice" });
    expect(r.detail).toMatch(/go/);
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

describe("B4: the write refuses what the reader would take for 'not decided'", () => {
  // ticket 12's reading: a decision that BEGINS with one of the words (as a whole word), or begins or ends with a question mark
  const READ_AS_UNDECIDED = [
    "leave it open for now",
    "TBD, ask the PI",
    "not yet, waiting for data",
    "k=10?",
    "pending review",
    "待定，下周再说",
    "open-ended, ask",
    "Open-source the code first",
    "unknown-rate model B",
    "待定系数法",
    "pending the C1 run, use 8",
    "not yet 8",
    "k=10, right?",
  ];
  const READ_AS_DECIDED = [
    "k = 8",
    "use scratch",
    "only the T1 runs",
    "openly 8 seeds",
    "unknowns are fine",
    "8, not yet 10",
    "不做了",
  ];
  it("the reader's own test: the first list is 'not decided', the second is a decision", () => {
    for (const d of READ_AS_UNDECIDED) expect(isNonDecision(d), d).toBe(true);
    for (const d of READ_AS_DECIDED) expect(isNonDecision(d), d).toBe(false);
  });
  it("the write refuses the first list (one reason, naming the trigger) and writes the second", () => {
    const text = record(["- k = 8. → open"]);
    for (const d of READ_AS_UNDECIDED) {
      const r = refused(text, decide("for_user.0", "the number of seeds k", d));
      expect(r.reason, d).toBe("not_a_decision");
      expect(r.detail).toMatch(/not decided yet/);
      expect(r.trigger, d).toBeTruthy();
    }
    for (const d of READ_AS_DECIDED)
      expect(
        ok(text, decide("for_user.0", "the number of seeds k", d)).changes[0]?.after
      ).toContain(`→ ${d} — user`);
    const r = refused(text, decide("for_user.0", "the number of seeds k", "k = 8: open the run"));
    expect(r.reason).toBe("reads_as_open");
    expect(r.detail).not.toMatch(/not decided yet/);
  });
  it("words of the user that hold `: open` are refused as that, not as a generic self-check failure", () => {
    const text = record(["- k = 8. → open"]);
    const r = refused(
      text,
      decide("for_user.0", "the number of seeds k", "k = 8", "he said: open the run")
    );
    expect(r.reason).toBe("reads_as_open");
    expect(r.status).toBe("invalid");
    const g = refused(record(["- go → open"]), { ...go(), words: "ok: open" });
    expect(g.reason).toBe("reads_as_open");
  });
  it("what the reader counts as decided always has the user's signature; a signed 'unknown…' stays listed", () => {
    const unsigned = record([
      "- the number of seeds k → use model B",
      "- the number of seeds k → use model B — somebody, 2026-11-01",
    ]);
    expect(waits(unsigned)).toContain("decision:the number of seeds k");
    const signed = record(["- the number of seeds k → use model B — user, 2026-11-01"]);
    expect(waits(signed)).not.toContain("decision:the number of seeds k");
    const unknown = record(["- the number of seeds k → unknown-rate model B — user, 2026-11-01"]);
    expect(waits(unknown)).toContain("decision:the number of seeds k");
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

describe("round 5: the write refuses, with a specific reason, what the reader would not take", () => {
  const nested = (): ProposalRound =>
    ({
      goal: { question: "q" },
      edges: [],
      cards: [
        {
          id: "V1",
          kind: "verification",
          cost: "costly",
          for_user: ["a", "a → b", "bin: open or closed"],
          needs: [],
        },
      ],
    }) as unknown as ProposalRound;

  it("quotation marks that do not pair up in the decision", () => {
    const r = refused(record([]), decide("for_user.0", "the number of seeds k", '5" slit'));
    expect(r).toMatchObject({ status: "invalid", reason: "unbalanced_quotes" });
  });

  it("a signature inside the note of an open line", () => {
    const text = record(["- ✗ storage allocation → open (— user, 2026-11-01)"]);
    const r = refused(text, decide("needs.0.text", "storage allocation", "scratch"));
    expect(r.reason).toBe("open_tail");
    expect(r.detail).toMatch(/signature/);
  });

  it("an item whose own text holds `: open` cannot be decided from the card: reads_as_open, not a generic self-check failure", () => {
    const r = refused(record([]), decide("for_user.2", "bin: open or closed", "closed"), nested());
    expect(r.reason).toBe("reads_as_open");
  });

  it("a nested item `a` is still listed behind `a → b → c`: it is not 'already decided', and the write goes on or says why", () => {
    const text = record(["- a → b → c — user, 2026-11-01"]);
    expect(waits(text, nested())).toContain("decision:a");
    const r = plan(text, decide("for_user.0", "a", "d"), nested());
    expect(r.ok === false ? r.reason : undefined).not.toBe("already_decided");
  });
});

describe("round 6: the notes an agent wrote on an open line", () => {
  it("an empty note ( ) or () is refused as empty_note, not rendered as an empty trigger", () => {
    for (const tail of ["()", "( )"]) {
      const text = record([`- ✗ storage allocation → open ${tail}`]);
      for (const req of [
        decide("needs.0.text", "storage allocation", "scratch"),
        decide("progress.decided.0", `✗ storage allocation → open ${tail}`, "scratch"),
      ]) {
        const r = refused(text, req);
        expect(r.reason, tail).toBe("empty_note");
        expect(r.trigger).toBeUndefined();
        expect(r.detail).toMatch(/nothing between the parentheses/);
      }
    }
  });

  it("a note with only punctuation names itself as the trigger (never an empty one)", () => {
    const text = record(["- ✗ storage allocation → open (…)"]);
    const r = refused(text, decide("needs.0.text", "storage allocation", "scratch"));
    expect(r.reason).toBe("note_not_a_decision");
    expect(r.trigger).toBe("…");
  });

  it("a user's own text with such a trigger keeps the old codes", () => {
    const text = record(["- ✗ storage allocation → open"]);
    expect(refused(text, decide("needs.0.text", "storage allocation", "TBD")).reason).toBe(
      "not_a_decision"
    );
    expect(
      refused(text, decide("needs.0.text", "storage allocation", "wait: open until C1")).reason
    ).toBe("reads_as_open");
  });

  it("an unbalanced quote in the record line's note gets one code from both routes", () => {
    const text = record(['- ✗ storage allocation → open (the "A cluster)']);
    for (const req of [
      decide("needs.0.text", "storage allocation", "scratch"),
      decide("progress.decided.0", '✗ storage allocation → open (the "A cluster)', "scratch"),
    ])
      expect(refused(text, req).reason).toBe("unbalanced_quotes");
  });
});
