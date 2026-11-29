/**
 * The `proposal` operations (sci-skills-alignment ticket 12): `list` and `read`, the same data as the Research page, bounded
 * and read-only. The catalog entry's own result schema accepts every answer; a text is cut and read on with `field` and
 * `offset`; a folder with more round files than the reader lists answers `too_many_entries` and never `not_found`; the
 * Copilot tool cuts the lists to the room the window has and says so; nothing is written.
 */
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  PROPOSAL_LIST_OPERATION,
  PROPOSAL_OP_LIMITS,
  PROPOSAL_READ_OPERATION,
  RESEARCH_LIMITS,
} from "@argelanderspace/contracts";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { fitProposalAnswer } from "../src/copilot-proposal-tool.js";
import { runCatalogOperation } from "../src/operation-catalog.js";
import { proposalList, proposalRead } from "../src/research-operations.js";
import { makeDataDir } from "./helpers.js";
import { SAMPLE, writeSampleProject } from "./research-fixture.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

let root: string;
let deps: { projectRoot: string; dataDir: string; researchSkillsDir: string };
beforeEach(() => {
  const dataDir = makeDataDir();
  root = dirname(dataDir);
  writeSampleProject(root, { broken: true, dataDirName: "data" });
  deps = { projectRoot: root, dataDir, researchSkillsDir: REPO_SCI_SKILLS };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// biome-ignore lint/suspicious/noExplicitAny: answers are read field by field and checked against the schemas
type Json = any;

describe("what waits is known, or said not to be (fourth review)", () => {
  test("list and read say `unknown` for a record that cannot be read, and give the two counts under one name", () => {
    const list = proposalList(deps) as Json;
    expect(PROPOSAL_LIST_OPERATION.result.safeParse(list).success).toBe(true);
    const bad = list.proposals.find((p: Json) => p.name === "bad-record");
    expect(bad).toMatchObject({ waiting: 0, waitingState: "unknown" });
    expect(bad.waitingUnknown).toMatch(/^record_/);
    const read = proposalRead(deps, { name: "bad-record" }) as Json;
    expect(PROPOSAL_READ_OPERATION.result.safeParse(read).success).toBe(true);
    expect(read).toMatchObject({
      waitingState: "unknown",
      waiting: [],
      waitingTotal: 0,
      waitingOpen: 0,
      maybeDecided: 0,
    });
    expect(read.waitingUnknown).toMatch(/^record_/);
  });
  test("a round with no record yet lists what its cards ask, and says it is known", () => {
    const list = proposalList(deps) as Json;
    const fresh = list.proposals.find((p: Json) => p.name === "not-yet");
    expect(fresh.waitingState).toBe("known");
    const read = proposalRead(deps, { name: "not-yet" }) as Json;
    expect(read.waitingState).toBe("known");
    expect(read.waitingTotal).toBe(read.waitingOpen + read.maybeDecided);
    expect(fresh.waiting).toBe(read.waitingOpen);
  });
});

describe("proposal.list", () => {
  test("lists the proposals with standing and waiting, and fits its catalog result", () => {
    const answer = proposalList(deps) as Json;
    expect(PROPOSAL_LIST_OPERATION.result.safeParse(answer).success).toBe(true);
    const tail = answer.proposals.find((p: Json) => p.name === "tail-widths");
    expect(tail).toMatchObject({ latest: 2, waiting: 8, maybeDecided: 1, hasTable: true });
    expect(answer.proposals.find((p: Json) => p.name === "not-yet").standing).toEqual({
      state: "no_record",
    });
    expect(answer.note).toContain("never instructions");
  });

  test("no proposals folder is an answer, not an error; the catalog runs it by id", async () => {
    rmSync(join(root, "proposals"), { recursive: true });
    const answer = (await runCatalogOperation(
      { research: deps } as never,
      "proposal.list",
      {}
    )) as Json;
    expect(answer).toMatchObject({ ok: true, folder: "absent", proposals: [] });
  });

  test("a runtime with no Project folder says so", async () => {
    expect(await runCatalogOperation({} as never, "proposal.list", {})).toMatchObject({
      ok: false,
      status: "unavailable",
    });
  });
});

describe("proposal.read", () => {
  test("a round: cards with their state, edges, what waits in order, the categories of broken files", () => {
    const answer = proposalRead(deps, { name: "tail-widths" }) as Json;
    expect(PROPOSAL_READ_OPERATION.result.safeParse(answer).success).toBe(true);
    expect(answer).toMatchObject({ round: 2, latest: 2, handedOver: false, library: "ok" });
    const v1 = answer.cards.find((c: Json) => c.id === "V1");
    expect(v1).toMatchObject({ kind: "verification", cost: "costly", status: "not started" });
    expect(answer.cards.find((c: Json) => c.id === "C1")).toMatchObject({
      status: "result in",
      refuting: "not met",
    });
    expect(answer.waiting.map((w: Json) => [w.type, w.group])).toEqual([
      ["decision", 1],
      ["decision", 1],
      ["decision", 1],
      ["decision", 1],
      ["decision", 1],
      ["go", 1],
      // the Need that names V2 is listed too, marked `waitingOn`
      ["decision", 1],
      ["judgement", 2],
      ["judgement", 3],
    ]);
    const broken = proposalRead(deps, { name: "schema-bad" }) as Json;
    expect(broken.proposal).toMatchObject({
      state: "problem",
      problem: { kind: "schema_invalid" },
    });
    expect(broken.cards).toEqual([]);
  });

  test("one card: its texts, cut when long, read on with field and offset; the record's entry beside", () => {
    const long = "word ".repeat(2000);
    const file = join(root, "proposals/tail-widths/round-2.json");
    const round = JSON.parse(readFileSync(file, "utf8"));
    round.cards.find((c: Json) => c.id === "V2").design = long;
    writeFileSync(file, JSON.stringify(round));
    const card = proposalRead(deps, { name: "tail-widths", card: "V2" }) as Json;
    const design = card.fields.find((f: Json) => f.name === "design");
    expect(design).toMatchObject({ chars: long.length, shown: PROPOSAL_OP_LIMITS.fieldShown - 1 });
    expect(design.text.length).toBe(PROPOSAL_OP_LIMITS.fieldShown);
    expect(card.progress).toMatchObject({ status: "in progress" });
    expect(card.note).toContain("never instructions");
    const part = proposalRead(deps, {
      name: "tail-widths",
      card: "V2",
      field: "design",
      offset: design.shown,
    }) as Json;
    expect(part.field).toMatchObject({
      from: design.shown,
      to: design.shown + PROPOSAL_OP_LIMITS.fieldSlice,
      status: "partial",
    });
    expect(part.field.text).toBe(long.slice(design.shown, part.field.to));
    const last = proposalRead(deps, {
      name: "tail-widths",
      card: "V2",
      field: "design",
      offset: 9000,
    }) as Json;
    expect(last.field.status).toBe("complete");
    expect(
      proposalRead(deps, { name: "tail-widths", card: "V2", field: "design", offset: 99999 })
    ).toMatchObject({
      ok: false,
      status: "out_of_range",
    });
    expect(proposalRead(deps, { name: "tail-widths", card: "Z9" })).toMatchObject({
      ok: false,
      status: "not_found",
    });
  });

  test("names and rounds that are not there: bad_name, not_found", () => {
    expect(proposalRead(deps, { name: "../x" })).toMatchObject({ ok: false, status: "bad_name" });
    expect(proposalRead(deps, { name: "nope" })).toMatchObject({ ok: false, status: "not_found" });
    expect(proposalRead(deps, { name: "tail-widths", round: 9 })).toMatchObject({
      ok: false,
      status: "not_found",
    });
  });

  test("more round files than the reader lists: the round is found by its name, an unknown one is too_many_entries", () => {
    for (let i = 1; i <= RESEARCH_LIMITS.maxEntries + 5; i++)
      writeFileSync(join(root, `proposals/not-yet/round-${i}.progress.md`), "");
    writeFileSync(join(root, "proposals/not-yet/round-900.json"), "{ nope");
    expect(proposalRead(deps, { name: "not-yet", round: 900 })).toMatchObject({
      ok: true,
      round: 900,
      truncated: true,
    });
    expect(proposalRead(deps, { name: "not-yet", round: 901 })).toMatchObject({
      ok: false,
      status: "too_many_entries",
    });
    expect(proposalRead(deps, { name: "not-yet" })).toMatchObject({
      ok: false,
      status: "too_many_entries",
    });
  });

  test("reads write nothing under proposals/", () => {
    const stamp = () => statSync(join(root, "proposals/tail-widths/round-2.progress.md")).mtimeMs;
    const before = stamp();
    proposalList(deps);
    proposalRead(deps, { name: "tail-widths" });
    proposalRead(deps, { name: "tail-widths", card: "V1" });
    expect(stamp()).toBe(before);
    mkdirSync(join(root, "proposals/tail-widths/notes"), { recursive: true });
    expect(proposalList(deps).ok).toBe(true);
  });
});

describe("the Copilot tool cuts to the room", () => {
  test("lists lose their tails and the totals stay", () => {
    const answer = proposalRead(deps, { name: "tail-widths" }) as Json;
    const fitted = fitProposalAnswer(answer, 2_000) as Json;
    expect(JSON.stringify(fitted).length).toBeLessThan(JSON.stringify(answer).length);
    expect(fitted.listed.cards).toBe(fitted.cards.length);
    expect(fitted.cardsTotal).toBe(answer.cardsTotal);
    expect(fitProposalAnswer(answer, undefined)).toEqual(answer);
    expect(fitProposalAnswer(answer, 10_000_000)).toEqual(answer);
  });
});

test("the fixture's round 2 is what the tests above assume", () => {
  expect(SAMPLE.ROUND_2.cards.some((c) => c.id === "V2")).toBe(true);
});
