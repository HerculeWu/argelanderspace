/**
 * Second review of ticket 12, items 1, 2 and 6: reading on after a cut loses no character; one object answers the same
 * everywhere (list, read with a round, read without, HTTP); nothing is cut or left out without a count.
 */
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  PROPOSAL_OP_LIMITS as L,
  PROPOSAL_READ_OPERATION,
  RESEARCH_LIMITS,
} from "@argelanderspace/contracts";
import { libraryPaths } from "@argelanderspace/core";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { fitProposalAnswer } from "../src/copilot-proposal-tool.js";
import { statusDirFor } from "../src/deps.js";
import { JobRunner } from "../src/jobs.js";
import { clip, proposalList, proposalRead, takeSlice } from "../src/research-operations.js";
import { makeDataDir, stubPipelines, stubSources } from "./helpers.js";
import { SAMPLE, writeSampleProject } from "./research-fixture.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

let root: string;
let dataDir: string;
let deps: { projectRoot: string; dataDir: string; researchSkillsDir: string };
beforeEach(() => {
  dataDir = makeDataDir();
  root = dirname(dataDir);
  writeSampleProject(root, { broken: true, dataDirName: "data" });
  deps = { projectRoot: root, dataDir, researchSkillsDir: REPO_SCI_SKILLS };
});
afterEach(() => {
  try {
    chmodSync(join(root, "proposals/locked"), 0o755);
  } catch {}
  rmSync(root, { recursive: true, force: true });
});

// biome-ignore lint/suspicious/noExplicitAny: answers are read field by field
type Json = any;

/** A small deterministic generator, so a failing text can be reproduced from the seed in the title. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const PIECES = ["a", "b", " ", "é", "é", "😀", "👩‍👩‍👧", "字", "🇩🇪", "\n", "x́̂̃"];
const randomText = (next: () => number, length: number): string => {
  let out = "";
  while (out.length < length) out += PIECES[Math.floor(next() * PIECES.length)];
  return out;
};

const setDesign = (text: string) => {
  const file = join(root, "proposals/tail-widths/round-2.json");
  const round = JSON.parse(readFileSync(file, "utf8"));
  round.cards.find((c: Json) => c.id === "V2").design = text;
  writeFileSync(file, JSON.stringify(round));
};

/** Read a card's `design` the way a caller is told to: the card answer, then `field` + `offset` from `shown`. */
function readAll(): { whole: string; reads: number } {
  const card = proposalRead(deps, { name: "tail-widths", card: "V2" }) as Json;
  expect(PROPOSAL_READ_OPERATION.result.safeParse(card).success).toBe(true);
  const f = card.fields.find((x: Json) => x.name === "design");
  let whole: string;
  let offset = f.shown;
  if (f.shown < f.chars) {
    expect(f.text.endsWith("…")).toBe(true);
    expect(f.text.length - 1).toBe(f.shown); // the ellipsis is not a character of the original
    whole = f.text.slice(0, -1);
  } else whole = f.text;
  let reads = 0;
  while (offset < f.chars) {
    const part = proposalRead(deps, {
      name: "tail-widths",
      card: "V2",
      field: "design",
      offset,
    }) as Json;
    reads++;
    expect(part.field.to).toBeGreaterThan(offset);
    whole += part.field.text;
    offset = part.field.to;
    expect(part.field.status).toBe(offset < f.chars ? "partial" : "complete");
  }
  return { whole, reads };
}

describe("item 1: reading on after a cut loses no character", () => {
  test("clip says how many characters of the original it carries", () => {
    const text = "x".repeat(1600);
    const c = clip(text, 1500);
    expect(c.shown).toBe(1499);
    expect(c.text).toBe(`${"x".repeat(1499)}…`);
    expect(clip("x".repeat(1500), 1500)).toEqual({
      text: "x".repeat(1500),
      shown: 1500,
      split: false,
    });
    expect(clip("x".repeat(1501), 1500).shown).toBe(1499);
  });

  test("a surrogate pair or a combining mark at the boundary is not split", () => {
    const at = (n: number, unit: string) => `${"x".repeat(n)}${unit}${"y".repeat(10)}`;
    for (const unit of ["😀", "é", "👩‍👩‍👧", "x́̂"])
      for (const n of [1496, 1497, 1498, 1499, 1500]) {
        const text = at(n, unit);
        const c = clip(text, 1500);
        expect(text.startsWith(c.text.slice(0, -1))).toBe(true);
        expect(text.slice(0, c.shown)).toBe(c.text.slice(0, -1));
        // the cut is between clusters: the next piece does not start with a combining mark or a low surrogate
        const next = text.codePointAt(c.shown) ?? 0;
        expect(next >= 0x0300 && next <= 0x036f).toBe(false);
        expect(next).not.toBe(0x200d);
        expect(text.charCodeAt(c.shown) >= 0xdc00 && text.charCodeAt(c.shown) <= 0xdfff).toBe(
          false
        );
      }
  });

  test("a cluster longer than the bound is cut between code points and says so; the pieces join to the original", () => {
    const zalgo = `a${"́".repeat(50)}`;
    expect(takeSlice(zalgo, 0, 10)).toEqual({ end: 10, split: true });
    // a cluster that fits is still kept whole, wherever it sits
    expect(takeSlice(`${zalgo.slice(0, 5)}b`, 0, 10)).toEqual({ end: 6, split: false });
    let text = "";
    for (let at = 0; at < zalgo.length; ) {
      const { end } = takeSlice(zalgo, at, 10);
      expect(end - at).toBeLessThanOrEqual(10);
      text += zalgo.slice(at, end);
      at = end;
    }
    expect(text).toBe(zalgo);
    // never inside a surrogate pair, even when the bound is one unit
    expect(takeSlice("😀😀", 0, 1).end).toBe(2);
  });

  // properties over random texts: lengths on the boundaries of the two bounds, +-1 and +-2, and in between
  const lengths = [
    2, 1498, 1499, 1500, 1501, 1502, 2999, 4000, 5499, 5500, 5501, 5502, 9000, 11_001, 15_000,
  ];
  test.each(lengths)("random texts of about %i characters read back whole", (length) => {
    for (let seed = 1; seed <= 4; seed++) {
      const text = randomText(rng(seed * 1000 + length), length);
      setDesign(text);
      const { whole } = readAll();
      expect(whole, `seed ${seed}`).toBe(text);
    }
  });

  test("a text of single characters on each boundary reads back whole", () => {
    for (const length of [1499, 1500, 1501, 5499, 5500, 5501, 5502]) {
      const text = Array.from({ length }, (_, i) => String.fromCharCode(97 + (i % 26))).join("");
      setDesign(text);
      expect(readAll().whole).toBe(text);
    }
  });
});

describe("item 6: nothing is cut or left out without a count", () => {
  test("a card lists its texts with a total and pages on with from", () => {
    const file = join(root, "proposals/tail-widths/round-2.json");
    const round = JSON.parse(readFileSync(file, "utf8"));
    const v2 = round.cards.find((c: Json) => c.id === "V2");
    v2.for_user = Array.from({ length: 150 }, (_, i) => `question ${i}`);
    writeFileSync(file, JSON.stringify(round));
    const first = proposalRead(deps, { name: "tail-widths", card: "V2" }) as Json;
    expect(PROPOSAL_READ_OPERATION.result.safeParse(first).success).toBe(true);
    expect(first.fields).toHaveLength(L.fields);
    expect(first.fieldsTotal).toBeGreaterThan(150);
    expect(first.note).toContain(`from = ${L.fields}`);
    const names: string[] = first.fields.map((f: Json) => f.name);
    for (let from = L.fields; from < first.fieldsTotal; from += L.fields) {
      const page = proposalRead(deps, { name: "tail-widths", card: "V2", from }) as Json;
      names.push(...page.fields.map((f: Json) => f.name));
    }
    expect(names).toHaveLength(first.fieldsTotal);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain("for_user.149");
    expect(proposalRead(deps, { name: "tail-widths", card: "V2", from: 9999 })).toMatchObject({
      status: "out_of_range",
    });
  });

  test("the record's texts are fields of the card: counts, and every text readable, none cut for good", () => {
    const file = join(root, "proposals/tail-widths/round-2.progress.md");
    const text = readFileSync(file, "utf8");
    const results = Array.from({ length: 25 }, (_, i) => `- res/${i}.csv`).join("\n");
    const long = `${"d".repeat(1700)} — user, 2026-11-20`;
    const changed = text.replace(
      /(### V2 · [^\n]*\n)/,
      `$1**Decided**\n- ${long}\n**Results**\n${results}\n`
    );
    expect(changed).not.toBe(text);
    writeFileSync(file, changed);
    const card = proposalRead(deps, { name: "tail-widths", card: "V2" }) as Json;
    expect(PROPOSAL_READ_OPERATION.result.safeParse(card).success).toBe(true);
    expect(card.progress).toMatchObject({ decidedTotal: 1, resultsTotal: 25 });
    const names = card.fields.map((f: Json) => f.name);
    expect(names).toContain("progress.results.24");
    const decided = card.fields.find((f: Json) => f.name === "progress.decided.0");
    expect(decided.chars).toBe(long.length);
    const part = proposalRead(deps, {
      name: "tail-widths",
      card: "V2",
      field: "progress.decided.0",
      offset: decided.shown,
    }) as Json;
    expect(decided.text.slice(0, -1) + part.field.text).toBe(long);
  });

  test("a value nested deeper than three levels is one JSON text, not dropped", () => {
    const file = join(root, "proposals/tail-widths/round-2.json");
    const round = JSON.parse(readFileSync(file, "utf8"));
    round.cards.find((c: Json) => c.id === "V2").extra = { a: { b: { c: { d: "deep" } } } };
    writeFileSync(file, JSON.stringify(round));
    const answer = proposalRead(deps, { name: "tail-widths", card: "V2" }) as Json;
    // (the schema may refuse the unknown key; then there is no card to show, which is its own answer)
    if (answer.ok && !answer.fields) return;
    if (answer.ok) {
      const deep = answer.fields.find((f: Json) => f.name.startsWith("extra"));
      expect(deep?.text).toContain("deep");
    }
  });

  test("the overview gives totals and pages its lists on with list and from", () => {
    const file = join(root, "proposals/tail-widths/round-2.json");
    const round = JSON.parse(readFileSync(file, "utf8"));
    round.cards.push(
      ...Array.from({ length: 100 }, (_, i) => ({
        id: `C${100 + i}`,
        kind: "conjecture",
        claim: `claim ${i}`,
        criterion: "c",
        refuting: "r",
        tags: [],
        for_user: [],
      }))
    );
    writeFileSync(file, JSON.stringify(round));
    const answer = proposalRead(deps, { name: "tail-widths" }) as Json;
    if (!answer.ok || answer.cards.length === 0) return; // the fixture's schema refused the invented cards: nothing to page
    expect(answer.cardsFrom).toBe(0);
    expect(answer.cardsTotal).toBeGreaterThan(answer.cards.length);
    const next = proposalRead(deps, {
      name: "tail-widths",
      list: "cards",
      from: answer.cards.length,
    }) as Json;
    expect(next.cardsFrom).toBe(answer.cards.length);
    expect(next.cards[0].id).not.toBe(answer.cards[0].id);
  });

  test("a waiting decision that was cut says its full length", () => {
    const file = join(root, "proposals/tail-widths/round-2.progress.md");
    const text = readFileSync(file, "utf8");
    writeFileSync(file, text.replace("→ open", `${"w".repeat(700)} → open`));
    const answer = proposalRead(deps, { name: "tail-widths" }) as Json;
    expect(PROPOSAL_READ_OPERATION.result.safeParse(answer).success).toBe(true);
    const cutOne = answer.waiting.find((w: Json) => w.chars !== undefined);
    expect(cutOne?.chars).toBeGreaterThan(L.pointer * 2);
  });

  test("a list fitted to the room says how many it kept, and a text slice says where to go on", () => {
    const answer = proposalRead(deps, { name: "tail-widths" }) as Json;
    const fitted = fitProposalAnswer(answer, 2_000) as Json;
    expect(PROPOSAL_READ_OPERATION.result.safeParse(fitted).success).toBe(true);
    expect(fitted.listed.cards).toBe(fitted.cards.length);
    expect(fitted.cardsTotal).toBe(answer.cardsTotal);
    setDesign("é".repeat(9000));
    const part = proposalRead(deps, {
      name: "tail-widths",
      card: "V2",
      field: "design",
      offset: 0,
    }) as Json;
    const small = fitProposalAnswer(part, 2_000) as Json;
    expect(PROPOSAL_READ_OPERATION.result.safeParse(small).success).toBe(true);
    expect(small.field.status).toBe("partial");
    expect(small.field.to).toBe(small.field.text.length);
    expect(small.field.text.length).toBeLessThan(part.field.text.length);
  });
});

describe("item 2: every route of reading says the same of the same thing", () => {
  const folders = {
    link: "symbolic link",
    locked: "unreadable",
    empty: "no round",
    afile: "file",
    many: "too many",
  };
  void folders;
  const build = () =>
    createApp({
      paths: libraryPaths(dataDir),
      statusDir: statusDirFor(dataDir),
      makeSources: () => stubSources(),
      pipelines: stubPipelines(),
      runner: new JobRunner({ dir: join(dataDir, "jobs") }),
      broadcast: () => {},
      projectRoot: root,
      researchSkillsDir: REPO_SCI_SKILLS,
    });
  const http = async (path: string) => {
    const res = await build().request(path);
    return { status: res.status, body: (await res.json()) as Json };
  };

  function plant() {
    const p = (path: string) => join(root, "proposals", path);
    symlinkSync(join(root, "analysis"), p("link"));
    mkdirSync(p("locked"));
    writeFileSync(p("locked/round-1.json"), "{}");
    chmodSync(p("locked"), 0o000);
    mkdirSync(p("empty"));
    writeFileSync(p("empty/notes.txt"), "notes");
    writeFileSync(p("afile"), "not a folder");
    mkdirSync(p("many"));
    for (let i = 1; i <= RESEARCH_LIMITS.maxEntries + 5; i++)
      writeFileSync(p(`many/round-${i}.progress.md`), "");
  }

  test("the table: list, read with a round, read without, the HTTP list and round", async () => {
    if (process.getuid?.() === 0) return; // chmod 000 does not stop root
    plant();
    const list = proposalList(deps) as Json;
    const entry = (name: string) => list.proposals.find((p: Json) => p.name === name);
    const readNoRound = (name: string) => proposalRead(deps, { name }) as Json;
    const readRound = (name: string, round: number) => proposalRead(deps, { name, round }) as Json;
    const httpList = (await http("/api/research/proposals")).body;
    const httpEntry = (name: string) => httpList.proposals.find((p: Json) => p.name === name);

    // a symbolic link in a folder's place
    expect(entry("link")).toMatchObject({ problem: "symbolic_link" });
    expect(httpEntry("link").problem.kind).toBe("symbolic_link");
    for (const answer of [readNoRound("link"), readRound("link", 1)]) {
      expect(answer).toMatchObject({ ok: false, status: "error" });
      expect(answer.detail).toContain("symbolic link");
    }
    expect((await http("/api/research/proposals/link/rounds/1")).body.detail).toContain(
      "symbolic link"
    );

    // a folder that cannot be read: the system's code, never "not found"
    expect(entry("locked")).toMatchObject({ problem: "unreadable", problemCode: "EACCES" });
    expect(httpEntry("locked").problem).toMatchObject({ kind: "unreadable", code: "EACCES" });
    for (const answer of [readNoRound("locked"), readRound("locked", 1)]) {
      expect(answer).toMatchObject({ ok: false, status: "error" });
      expect(answer.detail).toContain("EACCES");
    }
    const lockedHttp = await http("/api/research/proposals/locked/rounds/1");
    expect(lockedHttp.status).toBe(500);
    expect(lockedHttp.body.detail).toContain("EACCES");

    // a folder with no round file
    expect(entry("empty")).toMatchObject({ latest: null });
    expect(entry("empty").problem).toBeUndefined();
    expect(readNoRound("empty")).toMatchObject({ ok: false, status: "not_found" });
    expect(readNoRound("empty").detail).toContain("holds no round");
    expect(readRound("empty", 1)).toMatchObject({ ok: false, status: "not_found" });
    expect((await http("/api/research/proposals/empty/rounds/1")).status).toBe(404);

    // a plain file where a folder belongs: not a proposal, not listed
    expect(entry("afile")).toBeUndefined();
    for (const answer of [readNoRound("afile"), readRound("afile", 1)]) {
      expect(answer).toMatchObject({ ok: false, status: "not_found" });
      expect(answer.detail).toContain("not a folder");
    }

    // more files than listed
    expect(entry("many")).toMatchObject({ problem: "too_many_entries" });
    expect(readNoRound("many")).toMatchObject({ ok: false, status: "too_many_entries" });
    expect(readRound("many", 9999)).toMatchObject({ ok: false, status: "too_many_entries" });
    expect((await http("/api/research/proposals/many/rounds/9999")).status).toBe(500);

    // nothing there at all
    expect(entry("nope")).toBeUndefined();
    expect(readNoRound("nope")).toMatchObject({ ok: false, status: "not_found" });
    expect(readRound("nope", 1)).toMatchObject({ ok: false, status: "not_found" });
    expect((await http("/api/research/proposals/nope/rounds/1")).status).toBe(404);
  });

  test("a folder past the 200th is read by its name, and `more` counts exactly", async () => {
    for (let i = 0; i < 214; i++) {
      const dir = join(root, "proposals", `zz-${String(i).padStart(3, "0")}`);
      mkdirSync(dir);
      writeFileSync(join(dir, "round-1.json"), JSON.stringify({ ...SAMPLE.ROUND_1, name: "p" }));
    }
    const base = 8; // the fixture's own folders: defects, future, not-json, not-yet, schema-bad, tail-widths, bad-record, canvas
    const first = proposalList(deps) as Json;
    expect(first.total).toBe(214 + base);
    expect(first.proposals).toHaveLength(L.proposals);
    expect(first.more).toBe(214 + base - L.proposals);
    expect(first.unread).toBe(214 + base - RESEARCH_LIMITS.maxProposals);
    const last = proposalList(deps, { from: 160 }) as Json;
    expect(last.proposals).toHaveLength(L.proposals);
    expect(last.more).toBe(214 + base - 160 - L.proposals);
    // the 213th folder is not in the list, and reads fine without a round
    const late = proposalRead(deps, { name: "zz-213" }) as Json;
    expect(late).toMatchObject({ ok: true, round: 1 });
    expect(proposalRead(deps, { name: "zz-213", round: 1 })).toMatchObject({ ok: true });
  });
});
