/**
 * Ticket 12, fourth review round: (1) one line moves out AT MOST ONE item, the longest of the items it corresponds to
 * letter for letter (ties: all of equal text); (2) a signed line that says "undecided", has a tail after the signature,
 * an impossible date, an empty decision or a continuation line is no letter-for-letter decision; the open marker reads
 * the same separators as the card shape; (3) the waiting state of a round with no record or an unreadable one; a record
 * without a card entry lists what the card asks.
 */
import { describe, expect, it } from "vitest";
import { parseProgressRecord } from "../src/research/record.js";
import { correspondsTo, waitingItems } from "../src/research/waiting.js";

const D = "— user, 2026-11-21";
const GO = 'go — user, 2026-11-22: "go"';

function run(
  decidedBlock: string,
  forUser: string[],
  needs: { text: string; met: boolean }[] = []
) {
  const record = parseProgressRecord(
    [
      "# Progress · p · round 1",
      "## Verifications",
      "### V1 · not started",
      "**Decided**",
      decidedBlock,
      "### V2 · not started",
      "## Conjectures",
      "### C1 · open",
      "## Log",
    ].join("\n")
  );
  if (!record.ok) throw new Error(record.messages.join("; "));
  const round = {
    goal: {},
    edges: [],
    cards: [
      { id: "V1", kind: "verification", cost: "costly", for_user: forUser, needs },
      { id: "V2", kind: "verification", cost: "cheap" },
      { id: "C1", kind: "conjecture" },
    ],
  } as never;
  return waitingItems(round, record.record);
}
const lines = (...ls: string[]) => ls.map((l) => `- ${l}`).join("\n");
const fields = (out: ReturnType<typeof run>) =>
  out.flatMap((w) =>
    w.type === "decision" && w.field && !w.field.startsWith("progress") ? [w.field] : []
  );

describe("one line moves out at most one item: the longest it corresponds to", () => {
  it("item A and item B = A + ': …' (three.mjs c01)", () => {
    const out = run(lines(`the bin width: inner = 0.5 ${D}`, GO), [
      "the bin width",
      "the bin width: inner",
    ]);
    expect(fields(out)).toEqual(["for_user.0"]);
  });
  it("arrow form", () => {
    expect(
      fields(
        run(lines(`storage → which disk = scratch ${D}`, GO), ["storage", "storage → which disk"])
      )
    ).toEqual(["for_user.0"]);
  });
  it("a Need and a for_user item", () => {
    const out = run(
      lines(`allocation: 2 TB on scratch = yes ${D}`, GO),
      ["allocation"],
      [{ text: "allocation: 2 TB on scratch", met: false }]
    );
    expect(fields(out)).toEqual(["for_user.0"]);
  });
  it("equal texts are all moved out", () => {
    const out = run(lines(`k = 5 ${D}`, GO), ["k", "k"], [{ text: "k", met: false }]);
    expect(fields(out)).toEqual([]);
  });
  it("the shorter one stays and carries the line as a note", () => {
    const out = run(lines(`the bin width: inner = 0.5 ${D}`, GO), [
      "the bin width",
      "the bin width: inner",
    ]);
    const first = out[0];
    expect(first?.type === "decision" ? first.maybeDecided : null).toContain("inner = 0.5");
  });
});

describe("a signed line that is not plainly a decision moves nothing out", () => {
  it.each([
    ["→ opened", `k → opened ${D}`],
    ["leave it open", `k → leave it open ${D}`],
    ["still open", `k → still open ${D}`],
    ["undecided", `k → undecided ${D}`],
    ["TBD", `k → TBD ${D}`],
    ["not yet", `k → not yet ${D}`],
    ["?", `k → ? ${D}`],
    ["(open)", `k → (open) ${D}`],
    ["**open**", `k → **open** ${D}`],
    ["= open", `k = open ${D}`],
    [": open", `k: open ${D}`],
    ["⇒ open", `k ⇒ open ${D}`],
    ["pending", `k → pending ${D}`],
    ["待定", `k → 待定 ${D}`],
    ["empty decision", `k = ${D}`],
    ["revoked tail", `k = 5 ${D} — revoked, ask again`],
    ["not decided tail", `k = 5 ${D}; not decided yet`],
    ["ask the PI tail", `k = 5 ${D} but ask the PI first`],
    ["tail after quote", `k = 5 ${D}: "ok" but not really`],
    ["month 13", `k = 5 — user, 2026-13-45`],
    ["zero date", `k = 5 — user, 0000-00-00`],
    ["30 February", `k = 5 — user, 2026-02-30`],
  ])("%s: the item stays listed", (_l, line) => {
    expect(fields(run(lines(line, GO), ["k"]))).toContain("for_user.0");
  });
  it("the same decision, plainly stated, moves it out", () => {
    expect(fields(run(lines(`k = 5 ${D}`, GO), ["k"]))).toEqual([]);
    expect(fields(run(lines(`k = 5 ${D}: "ok" See \`notes/a.md\`.`, GO), ["k"]))).toEqual([]);
    expect(
      fields(run(lines(`k = open the dataset ${D}`.replace("open the", "use the"), GO), ["k"]))
    ).toEqual([]);
  });
  it.each(["= open", ": open", "⇒ open", "-> open", "→ open"])(
    "'%s' is an open line, listed on its own",
    (m) => {
      const out = run(lines(`k ${m}`, GO), ["k"]);
      expect(out.some((w) => w.type === "decision" && w.field === "progress.decided.0")).toBe(true);
    }
  );
  it("the go needs a date", () => {
    const out = run(lines("go — user", `k = 5 ${D}`), ["k"]);
    expect(out.some((w) => w.type === "go")).toBe(true);
    expect(run(lines(GO), []).some((w) => w.type === "go")).toBe(false);
  });
  it("correspondsTo knows the same", () => {
    expect(correspondsTo(`k → still open ${D}`, "k")).toBe(false);
    expect(correspondsTo(`k → 5 — user, 2026-02-30`, "k")).toBe(false);
    expect(correspondsTo(`k → 5 ${D}`, "k")).toBe(true);
  });
});

describe("a Decided line with a continuation is not parsed, and says so", () => {
  const block = (...ls: string[]) => ls.join("\n");
  it("multiline.mjs: the continuation may withdraw the decision", () => {
    const out = run(block(`- k = 5 ${D}`, "  → open (user withdrew)", `- ${GO}`), ["k"]);
    expect(fields(out)).toEqual(["for_user.0"]);
    const first = out[0];
    expect(first?.type === "decision" ? first.maybeDecidedContinued : null).toBe(true);
    expect(first?.type === "decision" ? first.maybeDecided : null).toContain("k = 5");
  });
  it("a continuation after a blank line", () => {
    const out = run(block(`- k = 5 ${D}`, "", "  Actually not decided yet.", `- ${GO}`), ["k"]);
    expect(fields(out)).toEqual(["for_user.0"]);
  });
  it("the continuation of another line does not matter", () => {
    const out = run(block("- j = 1 — user, 2026-11-21", "  more", `- k = 5 ${D}`, `- ${GO}`), [
      "k",
    ]);
    expect(fields(out)).toEqual([]);
  });
  it("the record keeps the continuation text, and the other fields are as upstream's", () => {
    const rec = parseProgressRecord(
      [
        "# Progress · p · round 1",
        "## Verifications",
        "### V1 · not started",
        "**Decided**",
        `- k = 5 ${D}`,
        "  → open",
        "- j = 2",
        "## Conjectures",
        "### C1 · open",
        "## Log",
      ].join("\n")
    );
    if (!rec.ok) throw new Error("parse");
    const d = rec.record.verifications[0]?.decided ?? [];
    expect(d.map((x) => x.text)).toEqual([`k = 5 ${D}`, "j = 2"]);
    expect(d[0]?.continuation).toEqual(["→ open"]);
    expect(d[1]?.continuation).toBeUndefined();
  });
  it("a go line with a continuation is not read to its end: the go stays listed and a check is added", () => {
    const out = run(block(`- go — user, 2026-11-22`, "  (revoked)"), []);
    expect(out.some((w) => w.type === "go")).toBe(true);
    expect(out.some((w) => w.type === "go_check")).toBe(true);
  });
});

describe("short items get no note by name", () => {
  it("N is not noted by 'N-body code chosen — user'", () => {
    const out = run(lines(`N-body code chosen ${D}`, GO), ["N"]);
    const first = out[0];
    expect(first?.type === "decision" ? first.maybeDecided : "x").toBeUndefined();
  });
  it("a single word is not noted either, a phrase is", () => {
    const single = run(lines(`storage was discussed ${D}`, GO), ["storage"]);
    expect(single[0]?.type === "decision" ? single[0].maybeDecided : "x").toBeUndefined();
    const phrase = run(lines(`the bin width was discussed ${D}`, GO), ["the bin width"]);
    expect(phrase[0]?.type === "decision" ? phrase[0].maybeDecided : "x").toBeDefined();
  });
});

describe("a card the record has no entry for lists what the card asks", () => {
  it("no V1 entry: for_user, unmet Needs and the costly go", () => {
    const rec = parseProgressRecord(
      ["# Progress · p · round 1", "## Verifications", "## Conjectures", "## Log"].join("\n")
    );
    if (!rec.ok) throw new Error("parse");
    const round = {
      goal: {},
      edges: [],
      cards: [
        {
          id: "V1",
          kind: "verification",
          cost: "costly",
          for_user: ["a"],
          needs: [
            { text: "n", met: false },
            { text: "m", met: true },
          ],
        },
      ],
    } as never;
    const out = waitingItems(round, rec.record);
    expect(out.map((w) => (w.type === "decision" ? w.field : w.type))).toEqual([
      "for_user.0",
      "needs.0.text",
      "go",
    ]);
  });
});

describe("property: with items that begin with one another, a line moves out only the longest it corresponds to", () => {
  it("chains of items, one line for a random link", () => {
    let a = 7;
    const rnd = () => {
      a = (a * 1103515245 + 12345) & 0x7fffffff;
      return a / 0x7fffffff;
    };
    const seps = [": ", " → ", " = ", " ⇒ ", " -> "];
    for (let n = 0; n < 300; n++) {
      const len = 2 + Math.floor(rnd() * 3);
      const items = ["the bin width"];
      for (let i = 1; i < len; i++)
        items.push(
          (items[i - 1] as string) +
            seps[Math.floor(rnd() * seps.length)] +
            ["inner", "outer", "tail", "k"][Math.floor(rnd() * 4)]
        );
      const pick = Math.floor(rnd() * len);
      const need = rnd() < 0.5;
      const forUser = need ? [] : items;
      const needs = need ? items.map((t) => ({ text: t, met: false })) : [];
      const out = run(lines(`${items[pick]} = 7 ${D}`, GO), forUser, needs);
      const listed = fields(out).map((f) => Number(f.split(".")[need ? 1 : 1]));
      expect(listed, JSON.stringify({ items, pick })).toEqual(
        items.map((_, i) => i).filter((i) => i !== pick)
      );
    }
  });
});
