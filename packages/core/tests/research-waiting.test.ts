/**
 * `waitingItems` group 1 after the third review of ticket 12: NOTHING IS HIDDEN BY A GUESS. An item of the card's
 * `for_user` or an unmet Need leaves the list only when a **Decided** line repeats it letter for letter (whitespace folded,
 * NFC), then a separator, a decision and `— user, <date>`. Every other way a line may mention an item leaves it listed
 * (a line that may have decided it is shown as a note on it). The cases below are the reviews' attack rows (rounds 1-3)
 * and a seeded random property.
 */
import { describe, expect, it } from "vitest";
import { parseProgressRecord } from "../src/research/record.js";
import {
  correspondsTo,
  goLooksRefused,
  waitingCounts,
  waitingItems,
} from "../src/research/waiting.js";

const N = (text: string, met = false) => ({ text, met });
const GO = 'go — user, 2026-11-22: "go"';
const STORAGE = "a storage allocation for 30 runs";

function items(
  decided: string[],
  forUser: string[],
  needs: { text: string; met: boolean }[],
  status = "not started",
  cost = "costly"
) {
  const record = parseProgressRecord(
    [
      "# Progress · p · round 1",
      "## Verifications",
      `### V1 · ${status}`,
      ...(status === "waiting" ? ["**on**: `user — x`"] : []),
      ...(decided.length ? ["**Decided**", ...decided.map((d) => `- ${d}`)] : []),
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
      { id: "V1", kind: "verification", cost, for_user: forUser, needs },
      { id: "V2", kind: "verification", cost: "cheap" },
      { id: "C1", kind: "conjecture" },
    ],
  } as never;
  return waitingItems(round, record.record);
}

const shown = (decided: string[], forUser: string[], needs: { text: string; met: boolean }[]) =>
  items(decided, forUser, needs).map((w) =>
    w.type === "go" ? "GO" : w.type === "decision" ? w.text : w.type
  );

describe("an item leaves the list only on a letter-for-letter line", () => {
  it.each([
    ["plain", `${STORAGE} → use scratch — user, 2026-11-21`],
    [
      "equals sign and the upstream tail",
      `${STORAGE} = scratch — user, 2026-11-21: "ok" See notes/s.md.`,
    ],
    ["a colon", `${STORAGE}: scratch — user, 2026-11-21`],
    ["en dash", `${STORAGE} → scratch – user, 2026-11-21`],
    ["many spaces, tabs", `  ${STORAGE.replace(/ /g, "   ")}\t→   scratch   — user, 2026-11-21`],
    [
      "NFC against NFD",
      `${STORAGE.replace("allocation", "allocatión".normalize("NFD"))} → x — user, 2026-11-21`,
    ],
  ])("%s: moved out", (_l, line) => {
    const nfd = _l.startsWith("NFC");
    const item = nfd ? STORAGE.replace("allocation", "allocatión") : STORAGE;
    const out = shown([line, GO], [], [N(item.normalize("NFC"))]);
    expect(out).toEqual([]);
  });

  it("the upstream example shapes", () => {
    expect(shown(["k = 10 seeds. — user, 2026-10-16", GO], ["k"], [])).toEqual([]);
    expect(
      shown(
        ['✗ PHIDBL shift after REMOVE → keep as a limitation. — user, 2026-10-16: "ok"', GO],
        [],
        [N("✗ PHIDBL shift after REMOVE")]
      )
    ).toEqual([]);
  });

  it("Chinese items decided verbatim", () => {
    expect(shown(["存储配额 → 用 scratch — user, 2026-11-21", GO], ["存储配额"], [])).toEqual([]);
  });

  it("a decision whose item is the whole shorter text of another leaves the other listed", () => {
    const longer = "the bin width for the outer tail";
    const out = shown(
      [`the bin width = 0.5 — user, 2026-11-21`, GO],
      ["the bin width", longer],
      []
    );
    expect(out).toEqual([longer]);
    // the longer one decided: the shorter stays
    expect(
      shown([`${longer} = 0.5 — user, 2026-11-21`, GO], ["the bin width", longer], [])
    ).toEqual(["the bin width"]);
  });
});

describe("every way of mentioning an item that is not letter for letter leaves it listed (the review rows)", () => {
  const rows: [string, string[], { text: string; met: boolean }[], string[], string[]][] = [
    // label, forUser, needs, decided, expected still listed (substrings)
    [
      "dash-user in an agent narrative",
      [],
      [N(STORAGE)],
      [`${STORAGE}: asked, waiting - user: has not answered yet`, GO],
      [STORAGE],
    ],
    [
      "user quoted, not a decision",
      [],
      [N(STORAGE)],
      [`${STORAGE} — user, 2026-11-21: "still open, I will ask"`, GO],
      [],
    ],
    [
      "other person signs",
      [],
      [N(STORAGE)],
      [`${STORAGE} → scratch — alice, 2026-11-21`, GO],
      [STORAGE],
    ],
    ["'users'", [], [N(STORAGE)], [`${STORAGE} — users, 2026-11-21`, GO], [STORAGE]],
    ["no date", [], [N(STORAGE)], [`${STORAGE} → scratch — user.`, GO], [STORAGE]],
    [
      "signature inside a quotation",
      [],
      [N(STORAGE)],
      [`${STORAGE}: the card says "ask — user, 2026-11-21: who pays" → pending`, GO],
      [STORAGE],
    ],
    [
      "signed line for another item mentions it",
      [],
      [N(STORAGE)],
      [`k = 10 seeds (${STORAGE} is still to come) — user, 2026-11-21`, GO],
      [STORAGE],
    ],
    [
      "N vs n-body",
      ["N", "dt"],
      [],
      ["use the n-body code from the library — user, 2026-11-21", GO],
      ["N", "dt"],
    ],
    [
      "dt as a unit word",
      ["N", "dt"],
      [],
      ["output every dt of 1 Myr? → keep — user, 2026-11-21", GO],
      ["dt"],
    ],
    [
      "rephrased real decision",
      [],
      [N(STORAGE)],
      ["✗ storage → use scratch — user, 2026-11-21", GO],
      [STORAGE],
    ],
    ["→ opened", [], [N(STORAGE)], [`${STORAGE} → opened a ticket with HPC`, GO], [STORAGE]],
    [
      "→ open question resolved",
      [],
      [N(STORAGE)],
      [`${STORAGE} → open question resolved: scratch — user, 2026-11-21`, GO],
      [STORAGE],
    ],
    [
      "'leave it open' without arrow",
      [],
      [N(STORAGE)],
      [`${STORAGE} — user, 2026-11-21: "leave it open for now"`, GO],
      [],
    ],
    [
      "re-opened after a decision",
      [],
      [N(STORAGE)],
      [`${STORAGE} → scratch — user, 2026-11-20`, `${STORAGE} → open (scratch was wiped)`, GO],
      [STORAGE],
    ],
    [
      "go → open does not hide an item with the word go",
      ["whether to go with T1 or T2"],
      [],
      ["go → open"],
      ["whether to go", "go → open"],
    ],
    [
      "k → open does not hide 'the seeds k'",
      ["the seeds k"],
      [N(STORAGE)],
      ["k → open"],
      ["the seeds k", STORAGE, "k → open"],
    ],
    [
      "open line for a met Need does not hide an unmet one",
      [],
      [N("storage on /scratch", true), N("storage allocation for 30 runs")],
      ["✗ storage on /scratch → open"],
      ["storage allocation", "✗ storage on /scratch"],
    ],
    [
      "open line for a gap",
      [],
      [N("snapshot output every 1 Myr")],
      ["✗ snapshot → open (Design silent on cadence)"],
      ["snapshot output", "✗ snapshot"],
    ],
    [
      "a longer nested item does not decide the shorter",
      ["the bin width", "the bin width for the outer tail"],
      [],
      ["the bin width for the outer tail = 0.5 kpc — user, 2026-11-21", GO],
      ["the bin width"],
    ],
    [
      "case variant",
      ["Which treatment is the control"],
      [],
      ["which treatment is the control → T1 — user, 2026-11-21", GO],
      ["Which treatment"],
    ],
    [
      "a prefix of the item",
      [STORAGE],
      [],
      [`a storage allocation → x — user, 2026-11-21`, GO],
      [STORAGE],
    ],
    [
      "the item embedded in a longer line",
      [STORAGE],
      [],
      [`so ${STORAGE} → x — user, 2026-11-21`, GO],
      [STORAGE],
    ],
    ["item then suffix word", [STORAGE], [], [`${STORAGE}s → x — user, 2026-11-21`, GO], [STORAGE]],
    ["no separator", [STORAGE], [], [`${STORAGE} scratch — user, 2026-11-21`, GO], [STORAGE]],
    ["unsigned decision", [STORAGE], [], [`${STORAGE} → scratch`, GO], [STORAGE]],
    [
      "ascii hyphen signature",
      [STORAGE],
      [],
      [`${STORAGE} → scratch - user, 2026-11-21`, GO],
      [STORAGE],
    ],
    [
      "a signed line that also has an open marker",
      [STORAGE],
      [],
      [`${STORAGE} → open, then scratch — user, 2026-11-21`, GO],
      [STORAGE],
    ],
    [
      "the agent's own decision",
      [],
      [N(STORAGE)],
      [`${STORAGE} — agent: used scratch space`, GO],
      [STORAGE],
    ],
    [
      "a narrative that waits on the user",
      [],
      [N(STORAGE)],
      [`✗ ${STORAGE}: laid out the routes, waiting for the user`, GO],
      [STORAGE],
    ],
  ];
  it.each(rows)("%s", (_label, forUser, needs, decided, expected) => {
    const out = shown(decided, forUser, needs);
    for (const e of expected) expect(out.some((s) => s.includes(e))).toBe(true);
  });

  it("the open lines are listed on their own, next to a card item that looks the same", () => {
    expect(shown(["✗ storage → open", GO], [], [N("storage")])).toEqual([
      "✗ storage → open",
      "storage",
    ]);
  });

  it("an item with a line that may have decided it is listed with the line as a note, and counted apart", () => {
    const list = items(
      [`${STORAGE} is on scratch now — user, 2026-11-21: "ok"`, GO],
      [],
      [N(STORAGE), N("something unrelated entirely")]
    );
    const first = list[0];
    expect(first).toMatchObject({ type: "decision", text: STORAGE });
    expect(first?.type === "decision" ? first.maybeDecided : null).toContain("on scratch now");
    expect(waitingCounts(list)).toEqual({ open: 1, maybeDecided: 1 });
  });
});

describe("the go and the go check", () => {
  it("only the upstream shape is the go; a costly Verification without it lists it", () => {
    expect(shown([], [], [])).toEqual(["GO"]);
    expect(shown(['go - user, 2026-11-22: "go"'], [], [])).toEqual(["GO"]);
    expect(shown(["go → open"], [], [])).toEqual(["go → open"]);
    expect(shown([GO], [], [])).toEqual([]);
  });
  it("a go line whose words read like a refusal still counts as the go, with a check prompt", () => {
    const list = items(['go — user, 2026-11-22: "not yet, wait for storage"'], [], []);
    expect(list.map((w) => w.type)).toEqual(["go_check"]);
    expect(items(['go — user, 2026-11-22: "先别开始"'], [], []).map((w) => w.type)).toEqual([
      "go_check",
    ]);
    expect(items([GO], [], [])).toEqual([]);
  });
  it("goLooksRefused", () => {
    expect(goLooksRefused('go — user, 2026-11-22: "don\'t start"')).toBe(true);
    expect(goLooksRefused('go — user, 2026-11-22: "Go for V1."')).toBe(false);
  });
  it("a cheap or finished Verification has no go and no check", () => {
    expect(items(['go — user, 2026-11-22: "not yet"'], [], [], "done")).toEqual([]);
  });
});

describe("a Need that names another Verification", () => {
  it("is listed and says what it waits on", () => {
    const list = items([GO], [], [N("GPU hours on the queue V2 also uses")]);
    expect(list).toMatchObject([
      { text: "GPU hours on the queue V2 also uses", waitingOn: ["V2"] },
    ]);
    expect(items([GO], [], [N("the V1 profile (own) and V9 (not a card)")])[0]).not.toHaveProperty(
      "waitingOn"
    );
    expect(items([GO], [], [N("the IRAS V2 catalogue licence")])).toHaveLength(1);
  });
});

// ---- the property ------------------------------------------------------------------------------------------- //

/** A small deterministic generator (mulberry32), so a failing case is reproducible. */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const WORDS = [
  "seeds",
  "k",
  "N",
  "dt",
  "bin",
  "width",
  "go",
  "open",
  "storage",
  "tail",
  "存储",
  "偏移",
  "T1",
  "control",
  "user",
  "a",
  "of",
];

describe("property: an item with no letter-for-letter line is always listed", () => {
  it("random items and random lines", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const r = rng(seed);
      const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
      const count = 1 + Math.floor(r() * 5);
      const texts: string[] = [];
      while (texts.length < count) {
        const t = Array.from({ length: 1 + Math.floor(r() * 4) }, () => pick(WORDS)).join(" ");
        // no item is the start of another, so a mutation of one can never be the exact line of another
        if (!texts.some((o) => o.startsWith(t) || t.startsWith(o))) texts.push(t);
      }
      const kinds = texts.map((t) =>
        r() < 0.5 ? { text: t, need: false } : { text: t, need: true }
      );
      const done = new Set<number>(); // the items that get a letter-for-letter line
      const lines: string[] = [];
      const exactFor = (t: string) =>
        `${t} ${pick(["=", "→", ":"])} ${pick(["scratch", "T1", "10"])} ${pick(["—", "–"])} user, 2026-11-2${Math.floor(r() * 9)}${r() < 0.3 ? ': "ok"' : ""}`;
      kinds.forEach((k, i) => {
        if (r() < 0.35) {
          done.add(i);
          lines.push(exactFor(k.text));
        }
      });
      const mutations = (t: string): string[] => [
        `${t.slice(0, Math.max(1, t.length - 1 - Math.floor(r() * 3)))} → x — user, 2026-11-21`,
        `so ${t} → x — user, 2026-11-21`,
        `${t}s → x — user, 2026-11-21`,
        `${t} → x — user, 2026-11-21 → open`,
        `${t} → x`,
        `${t} → x - user, 2026-11-21`,
        `${t} — x, 2026-11-21`,
        `${t.toUpperCase()} → x — user, 2026-11-21`,
        `"${t} → x — user, 2026-11-21"`,
        `${t}: the card says "ask — user, 2026-11-21: who" → pending`,
        `x = 10 (${t} later) — user, 2026-11-21`,
        `${t} users, 2026-11-21`,
      ];
      for (let m = 0; m < 6; m++) {
        const line = pick(mutations(pick(texts)));
        // a mutation that happens to be the exact line of an item that has none would not be a mutation
        const exactOfOther = texts.some(
          (o, i) =>
            !done.has(i) &&
            line.startsWith(o) &&
            /^\s*(=|→|->|⇒|:)/.test(line.slice(o.length)) &&
            !/→\s*open/i.test(line) &&
            /\s[—–]\s*user,\s*\d{4}-\d{2}-\d{2}/.test(line) &&
            (line.match(/"/g)?.length ?? 0) % 2 === 0
        );
        if (!exactOfOther) lines.push(line);
      }
      if (r() < 0.3) lines.push("go → open");
      lines.push(GO);
      const forUser = kinds.filter((k) => !k.need).map((k) => k.text);
      const needs = kinds.filter((k) => k.need).map((k) => N(k.text));
      const out = shown(lines, forUser, needs);
      kinds.forEach((k, i) => {
        expect(
          out.includes(k.text),
          `seed ${seed}, item ${JSON.stringify(k.text)}, lines ${JSON.stringify(lines)}`
        ).toBe(!done.has(i));
      });
      for (const l of lines) if (/→\s*open/i.test(l)) expect(out).toContain(l);
    }
  });
});

describe("correspondsTo", () => {
  it("is exact about the item and the signature", () => {
    expect(correspondsTo("a → b — user, 2026-11-21", "a")).toBe(true);
    expect(correspondsTo("a → b — user, 2026-11-21", "A")).toBe(false);
    expect(correspondsTo("a-b → b — user, 2026-11-21", "a")).toBe(false);
    expect(correspondsTo("a → b — user, 2026-11-21", "")).toBe(false);
  });
});
