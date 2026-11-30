/**
 * Third review of ticket 12, items 2 and 3: the guidance for reading on (`note`, `more`, `next`, `listed`, `field.to`) comes
 * from one place and is computed from what an answer finally holds, so a reader that follows ONLY the note's words, or ONLY
 * the structured fields, reads everything back, whatever room the model's window has left.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readRound } from "@argelanderspace/core";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { proposalList, proposalRead } from "../src/research-operations.js";
import { proposalValidator } from "../src/research-proposal-validator.js";
import { makeDataDir } from "./helpers.js";
import { SAMPLE, writeSampleProject } from "./research-fixture.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

let root: string;
let dataDir: string;
let deps: { projectRoot: string; dataDir: string; researchSkillsDir: string };
beforeEach(() => {
  dataDir = makeDataDir();
  root = dirname(dataDir);
  writeSampleProject(root, { dataDirName: "data" });
  deps = { projectRoot: root, dataDir, researchSkillsDir: REPO_SCI_SKILLS };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// biome-ignore lint/suspicious/noExplicitAny: answers are read field by field
type Json = any;
const ROOMS = [1500, 2500, 4000, 8000];

/** A proposal with many cards, edges and things waiting, and a goal with every field long. */
function writeBig(opts: { question?: string; extraClaim?: string } = {}) {
  const round = JSON.parse(JSON.stringify(SAMPLE.ROUND_2));
  round.name = "big";
  round.round = 1;
  round.goal.question = opts.question ?? "Q ".repeat(1200);
  round.goal.levers = "- lever ".repeat(900);
  round.cards = round.cards.filter((c: Json) => c.kind === "library" || c.id === "M1");
  const lines: string[] = [];
  const conj: string[] = [];
  for (let i = 1; i <= 60; i++) {
    round.cards.push({
      id: `V${i}`,
      kind: "verification",
      cost: i % 3 === 0 ? "costly" : "cheap",
      design: `Design number ${i}. ${"step ".repeat(30)}`,
      needs: [{ met: false, text: `need ${i} ${"resource ".repeat(12)}` }],
      yields: "a number",
      for_user: [`choice ${i} ${"x".repeat(i % 7 === 0 ? 700 : 20)}`],
    });
    lines.push(`### V${i} · not started`);
    round.cards.push({
      id: `C${i}`,
      kind: "conjecture",
      claim: opts.extraClaim && i === 1 ? opts.extraClaim : `Claim ${i}`,
      warrant: "w",
      criterion: "c",
    });
    conj.push(`### C${i} · ${i % 2 ? "result in" : "open"}`);
    round.edges.push({ from: `V${i}`, to: `C${i}`, role: "grounds" });
    round.edges.push({ from: `C${i}`, to: "M1", role: "backing", outcome: "holds" });
  }
  mkdirSync(join(root, "proposals/big"), { recursive: true });
  writeFileSync(join(root, "proposals/big/round-1.json"), JSON.stringify(round));
  writeFileSync(
    join(root, "proposals/big/round-1.progress.md"),
    `# Progress · big · round 1\n\n## Verifications\n\n${lines.join("\n\n")}\n\n## Conjectures\n\n${conj
      .map(
        (c) =>
          `${c}\n${c.endsWith("result in") ? `**claim + criterion**: sha256:00000000 (at result in, 2026-11-25)\n**Result**: x (criterion: c) · refuting condition: not met.\n` : ""}`
      )
      .join("\n")}\n## Log\n\n- 2026-11-20 · made\n`
  );
  return round;
}

const truth = () => {
  const read = readRound(root, "big", 1, { validate: proposalValidator(REPO_SCI_SKILLS) });
  if (!read.ok || read.proposal.state !== "ok") throw new Error("big proposal not read");
  return {
    cards: read.proposal.value.cards,
    edges: read.proposal.value.edges,
    waiting: read.waiting,
  };
};

const wKey = (w: Json) =>
  JSON.stringify([w.type, w.verification ?? w.conjecture, w.field ?? w.text ?? ""]);

const LISTS = ["cards", "edges", "waiting", "rounds"] as const;
type Got = Record<(typeof LISTS)[number], Json[]>;
const empty = (): Got => ({ cards: [], edges: [], waiting: [], rounds: [] });

/** Read every list back using ONLY the words of `note` (`list = X with from = N`): per list, ask for what it names. */
function readByNote(room: number): Got {
  const got = empty();
  const first = proposalRead(deps, { name: "big", round: 1 }, room) as Json;
  for (const list of LISTS) got[list].push(...first[list]);
  for (const list of LISTS) {
    let answer = first;
    for (let guard = 0; guard < 2000; guard++) {
      const step = [...answer.note.matchAll(/list = (\w+) with from = (\d+)/g)].find(
        (m) => m[1] === list
      );
      if (!step) break;
      answer = proposalRead(
        deps,
        { name: "big", round: 1, list, from: Number(step[2]) },
        room
      ) as Json;
      expect(answer.ok).toBe(true);
      expect(answer[`${list}From`]).toBe(Number(step[2]));
      got[list].push(...answer[list]);
    }
  }
  return got;
}

/** The same with ONLY the structured `next`. */
function readByNext(room: number): Got {
  const got = empty();
  const first = proposalRead(deps, { name: "big", round: 1 }, room) as Json;
  for (const list of LISTS) got[list].push(...first[list]);
  for (const list of LISTS) {
    let answer = first;
    for (let guard = 0; guard < 2000; guard++) {
      const step = answer.next.find((n: Json) => n.list === list);
      if (!step) break;
      answer = proposalRead(deps, { name: "big", round: 1, list, from: step.from }, room) as Json;
      got[list].push(...answer[list]);
    }
  }
  return got;
}

describe("the guidance follows what the answer finally holds", () => {
  test.each(ROOMS)(
    "room %i: following only the note reads every list back",
    { timeout: 180_000 },
    (room) => {
      writeBig();
      const want = truth();
      const got = readByNote(room);
      expect(got.cards.map((c) => c.id)).toEqual(want.cards.map((c) => c.id));
      expect(got.edges.map((e) => `${e.from}>${e.to}`)).toEqual(
        want.edges.map((e) => `${e.from}>${e.to}`)
      );
      expect(got.waiting.map(wKey)).toEqual(
        want.waiting.map((w: Json) => wKey({ ...w, field: w.field }))
      );
    }
  );
  test.each(ROOMS)(
    "room %i: following only the structured fields reads every list back",
    { timeout: 180_000 },
    (room) => {
      writeBig();
      const want = truth();
      const got = readByNext(room);
      expect(got.cards.map((c) => c.id)).toEqual(want.cards.map((c) => c.id));
      expect(got.edges.map((e) => `${e.from}>${e.to}`)).toEqual(
        want.edges.map((e) => `${e.from}>${e.to}`)
      );
      expect(got.waiting.map(wKey)).toEqual(want.waiting.map((w: Json) => wKey(w)));
    }
  );

  test("a page that fitted before and is cut now says there is more (cards 10 of 10, cut to 5)", () => {
    writeBig();
    const small = proposalRead(deps, { name: "big", round: 1 }, 1500) as Json;
    expect(small.cards.length).toBeLessThan(80);
    expect(small.note).toContain(
      `list = cards with from = ${small.cardsFrom + small.cards.length}`
    );
    expect(small.next.find((n: Json) => n.list === "cards").from).toBe(small.cards.length);
    // the old behaviour pointed at from = 80 (the unshortened page)
    expect(small.note).not.toContain("from = 80");
    expect(small.listed.cards).toBe(small.cards.length);
  });

  test("the card's texts: the note's from is the one after the texts that are left", () => {
    writeBig();
    for (const room of ROOMS) {
      const names: string[] = [];
      let from = 0;
      for (let guard = 0; guard < 100; guard++) {
        const a = proposalRead(deps, { name: "big", round: 1, card: "V7", from }, room) as Json;
        names.push(...a.fields.map((f: Json) => f.name));
        const m = /same card and from = (\d+)/.exec(a.note);
        if (!m) break;
        expect(Number(m[1])).toBe(a.fieldsFrom + a.fields.length);
        from = Number(m[1]);
      }
      const all: string[] = [];
      const whole = proposalRead(deps, { name: "big", round: 1, card: "V7" }) as Json;
      all.push(...whole.fields.map((f: Json) => f.name));
      expect(names).toEqual(all);
    }
  });

  test.each(ROOMS)("room %i: a long text read by offset = field.to comes back whole", (room) => {
    const long = "word é😀 ".repeat(3000);
    writeBig({ extraClaim: long });
    let text = "";
    let offset = 0;
    for (let guard = 0; guard < 500; guard++) {
      const a = proposalRead(
        deps,
        { name: "big", round: 1, card: "C1", field: "claim", offset },
        room
      ) as Json;
      text += a.field.text;
      const m = /offset = (\d+)/.exec(a.note);
      if (a.field.status === "complete") break;
      expect(Number(m?.[1])).toBe(a.field.to);
      offset = a.field.to;
    }
    expect(text).toBe(long);
  });

  test.each(ROOMS)(
    "room %i: the proposal list is read to its end by the note and by `more`",
    (room) => {
      for (let i = 0; i < 230; i++)
        mkdirSync(join(root, `proposals/p${String(i).padStart(3, "0")}`), { recursive: true });
      const names: string[] = [];
      let from = 0;
      let answer: Json;
      for (let guard = 0; guard < 500; guard++) {
        answer = proposalList(deps, { from }, room) as Json;
        names.push(...answer.proposals.map((p: Json) => p.name));
        expect(answer.more).toBe(
          Math.max(0, answer.total - (answer.unlisted ?? 0) - answer.from - answer.proposals.length)
        );
        const m = /call list again with from = (\d+)/.exec(answer.note);
        if (answer.more === 0) {
          expect(m).toBeNull();
          break;
        }
        expect(Number(m?.[1])).toBe(answer.from + answer.proposals.length);
        from = Number(m?.[1]);
      }
      // every folder is named, the ones past the 200 read are only names
      expect(names).toHaveLength(answer?.total);
      expect(new Set(names).size).toBe(names.length);
      const unread = proposalList(deps, { from: 200 }) as Json;
      expect(unread.proposals.every((p: Json) => p.unread === true)).toBe(true);
      expect(unread.proposals.length).toBeGreaterThan(0);
      expect(unread.unread).toBeGreaterThan(0);
    }
  );
});

describe("a very long character does not take the bound away", () => {
  test("a claim of 400000 combining marks reads in bounded pieces, flagged, and joins whole", {
    timeout: 180_000,
  }, () => {
    const zalgo = `a${"́".repeat(400_000)}b`;
    writeBig({ extraClaim: zalgo });
    const card = proposalRead(deps, { name: "big", round: 1, card: "C1" }, 4000) as Json;
    expect(JSON.stringify(card).length).toBeLessThan(20_000);
    const claim = card.fields.find((f: Json) => f.name === "claim");
    expect(claim.splitInCharacter).toBe(true);
    let text = "";
    let offset = 0;
    let flagged = false;
    for (let guard = 0; guard < 2000 && offset < zalgo.length; guard++) {
      const a = proposalRead(
        deps,
        { name: "big", round: 1, card: "C1", field: "claim", offset },
        40_000
      ) as Json;
      expect(a.field.text.length).toBeLessThanOrEqual(4000);
      expect(JSON.stringify(a).length).toBeLessThan(20_000);
      flagged ||= a.field.splitInCharacter === true;
      text += a.field.text;
      offset = a.field.to;
    }
    expect(text).toBe(zalgo);
    expect(flagged).toBe(true);
  });
});

describe("what changed while reading", () => {
  test("library.json changing between two pages is `changed` (the cards' library state would differ across pages)", () => {
    writeBig();
    const first = proposalRead(deps, { name: "big", round: 1 }) as Json;
    const file = join(dataDir, "argument-library/library.json");
    const library = JSON.parse(readFileSync(file, "utf8"));
    library.arguments = library.arguments.filter((c: Json) => c.id !== "Alpha2020:A_setup");
    writeFileSync(file, JSON.stringify(library));
    const after = proposalRead(deps, {
      name: "big",
      round: 1,
      list: "cards",
      from: 1,
      fingerprint: first.fingerprint,
    }) as Json;
    expect(after).toMatchObject({ ok: false, status: "changed" });
  });

  test("a page that carries the previous fingerprint is refused when the files changed", () => {
    writeBig();
    const first = proposalRead(deps, { name: "big", round: 1 }) as Json;
    expect(first.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    const same = proposalRead(deps, {
      name: "big",
      round: 1,
      list: "cards",
      from: 80,
      fingerprint: first.fingerprint,
    }) as Json;
    expect(same.ok).toBe(true);
    expect(same.fingerprint).toBe(first.fingerprint);
    writeBig({ extraClaim: "a different claim" });
    const after = proposalRead(deps, {
      name: "big",
      round: 1,
      list: "cards",
      from: 80,
      fingerprint: first.fingerprint,
    }) as Json;
    expect(after).toMatchObject({ ok: false, status: "changed" });
    expect(after.detail).toContain("read again from the start");
    // without it nothing is refused
    expect(
      (proposalRead(deps, { name: "big", round: 1, list: "cards", from: 80 }) as Json).ok
    ).toBe(true);
    const list = proposalList(deps) as Json;
    writeFileSync(join(root, "proposals/zz-new.txt"), "x");
    mkdirSync(join(root, "proposals/zz-new"), { recursive: true });
    expect(proposalList(deps, { fingerprint: list.fingerprint })).toMatchObject({
      ok: false,
      status: "changed",
    });
  });
});

describe("the goal is readable whole", () => {
  test("a cut question is read on with card = goal, and the other goal fields are listed", () => {
    const question = `${"why? ".repeat(900)}END`;
    writeBig({ question });
    const a = proposalRead(deps, { name: "big", round: 1 }) as Json;
    expect(a.goalChars).toBe(question.length);
    expect(a.note).toContain(`card = "goal", field = "question", offset = ${a.goalShown}`);
    expect(a.goalFields.map((f: Json) => f.name)).toEqual(
      expect.arrayContaining(["question", "object", "levers", "quantities", "notes"])
    );
    let text = a.goal.slice(0, a.goalShown);
    let offset = a.goalShown;
    for (let guard = 0; guard < 50; guard++) {
      const b = proposalRead(deps, {
        name: "big",
        round: 1,
        card: "goal",
        field: "question",
        offset,
      }) as Json;
      text += b.field.text;
      if (b.field.status === "complete") break;
      offset = b.field.to;
    }
    expect(text).toBe(question);
    const levers = proposalRead(deps, {
      name: "big",
      round: 1,
      card: "goal",
      field: "levers",
    }) as Json;
    expect(levers.field.text.startsWith("- lever")).toBe(true);
  });
});

describe("a cut waiting item says which field reads it whole", () => {
  test("for_user, needs and record lines carry their field name", () => {
    writeBig();
    const a = proposalRead(deps, { name: "big", round: 1, list: "waiting", from: 0 }) as Json;
    const cut = a.waiting.filter((w: Json) => w.chars !== undefined);
    expect(
      a.waiting.every(
        (w: Json) => w.type === "judgement" || w.type === "go" || typeof w.field === "string"
      )
    ).toBe(true);
    for (const w of cut) {
      const full = proposalRead(deps, {
        name: "big",
        round: 1,
        card: w.verification,
        field: w.field,
      }) as Json;
      expect(full.field.chars).toBe(w.chars);
    }
    const names = a.waiting.filter((w: Json) => w.type === "decision").map((w: Json) => w.field);
    expect(names).toEqual(
      expect.arrayContaining([expect.stringMatching(/^(for_user\.\d+|needs\.\d+\.text)$/)])
    );
  });
});
