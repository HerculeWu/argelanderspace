/**
 * The `argument` operations on a Paper (`paper` in place of `workId`; sci-skills-alignment ticket 14): read, check, shape, judgements and the edits, through the
 * catalog's own entry point (`runCatalogOperation`, what the CLI and the Copilot call), on a synthetic Project. Every write
 * is also compared with the page's write (the PUT route) on the same data (ADR 0005): the operation's file and the page's
 * must be the same bytes. `paper.md`, `vN/` and `final/` are asserted byte for byte unchanged.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  addCardEdge,
  createArgumentCard,
  deleteCard,
  proposedFile,
  removeCardEdge,
  type SharedArgumentFile,
  updateCard,
} from "@argelanderspace/contracts";
import { libraryPaths } from "@argelanderspace/core";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { statusDirFor } from "../src/deps.js";
import { JobRunner } from "../src/jobs.js";
import {
  findCatalogOperation,
  type OperationRuntime,
  parseOperationParams,
  runCatalogOperation,
} from "../src/operation-catalog.js";
import { createSciScriptRunner } from "../src/sci-scripts.js";
import { makeDataDir, stubPipelines, stubSources } from "./helpers.js";
import { CLEAN_PAPER, writePapers } from "./papers-fixture.js";
import { writeSampleProject } from "./research-fixture.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

let dataDir: string;
let root: string;
let runtime: OperationRuntime;

beforeEach(() => {
  dataDir = makeDataDir();
  root = dirname(dataDir);
  writeSampleProject(root, { dataDirName: "data" });
  writePapers(root, { broken: true });
  runtime = {
    research: { projectRoot: root, dataDir, researchSkillsDir: REPO_SCI_SKILLS },
    sci: createSciScriptRunner({ researchSkillsDir: REPO_SCI_SKILLS, projectRoot: root, dataDir }),
  } as unknown as OperationRuntime;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// biome-ignore lint/suspicious/noExplicitAny: answers are read field by field
type Json = any;
const run = (id: string, params: Record<string, unknown>) =>
  runCatalogOperation(runtime, id as never, params as never, {}) as Promise<Json>;
const dirOf = (name = "tail-width") => join(root, "papers", name);
const argFile = (name = "tail-width") => join(dirOf(name), "argument.json");

const others = (name = "tail-width") => {
  const out: Record<string, string> = {};
  const walk = (dir: string, rel: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(dir, e.name), r);
      else if (r !== "argument.json") out[r] = readFileSync(join(dir, e.name), "utf8");
    }
  };
  walk(dirOf(name), "");
  return out;
};

describe("the target: a Work or a Paper, exactly one", () => {
  const ops = [
    "read",
    "create",
    "update",
    "delete",
    "add_edge",
    "remove_edge",
    "replace",
    "clear",
    "check",
  ];
  test("both or neither is a parameter error at every entrance (the CLI and the operation route parse alike)", () => {
    for (const name of ops) {
      const op = findCatalogOperation(`argument.${name}`);
      if (!op) throw new Error(name);
      for (const raw of [{}, { workId: "w", paper: "p" }]) {
        const parsed = parseOperationParams(op, raw);
        expect(parsed.ok, `${name} ${JSON.stringify(raw)}`).toBe(false);
      }
    }
  });
  test("one of them passes; what a Paper has no counterpart of does not take paper at all", () => {
    for (const name of ["read", "check", "clear"]) {
      const op = findCatalogOperation(`argument.${name}`);
      if (!op) throw new Error(name);
      expect(
        parseOperationParams(op, {
          paper: "p",
          ...(name === "clear" ? { expectedFingerprint: null } : {}),
        }).ok
      ).toBe(true);
      expect(
        parseOperationParams(op, {
          workId: "w",
          ...(name === "clear" ? { expectedFingerprint: null } : {}),
        }).ok
      ).toBe(true);
    }
    for (const name of ["undo_delete", "read_reading", "write_reading", "read_legacy"]) {
      const op = findCatalogOperation(`argument.${name}`);
      if (!op) throw new Error(name);
      expect(
        parseOperationParams(op, {
          paper: "p",
          workId: "w",
          id: "x",
          expectedFingerprint: null,
          reading: {},
        }).ok,
        name
      ).toBe(false);
    }
    const read = findCatalogOperation("argument.read");
    if (!read) throw new Error("read");
    // what only one kind of target reads
    expect(parseOperationParams(read, { paper: "p", edgeOffset: 1 }).ok).toBe(false);
    expect(parseOperationParams(read, { paper: "p", field: "claim", ids: ["a"] }).ok).toBe(false);
    expect(parseOperationParams(read, { workId: "w", mdOffset: 0 }).ok).toBe(false);
    expect(parseOperationParams(read, { paper: "p", mdOffset: 0 }).ok).toBe(true);
  });
  test("a caller that skipped the parse is told the same, and nothing is read or written", async () => {
    const before = readFileSync(argFile(), "utf8");
    for (const params of [{}, { workId: "w", paper: "tail-width" }]) {
      expect(await run("argument.read", params)).toMatchObject({
        ok: false,
        status: "unsupported",
      });
      expect(
        await run("argument.update", {
          ...params,
          expectedFingerprint: null,
          id: "e-main",
          patch: {},
        })
      ).toMatchObject({ ok: false, status: "unsupported" });
    }
    expect(readFileSync(argFile(), "utf8")).toBe(before);
  });
});

/** A runner that answers every script call with `result` (what a script that printed a lot, or something unknown, looks like). */
const stubbed = (result: Record<string, unknown>) =>
  ({
    research: { projectRoot: root, dataDir, researchSkillsDir: REPO_SCI_SKILLS },
    sci: { run: async () => result },
  }) as unknown as OperationRuntime;

describe("a script's output the runner cut, or this build does not recognise", () => {
  const cut = (over: Record<string, unknown>) => ({
    ok: false,
    status: "failed",
    exitCode: 1,
    timedOut: false,
    stdout: "",
    stderr: "",
    stdoutTruncated: false,
    stderrTruncated: false,
    ...over,
  });
  test("check: a cut output is incomplete, at least N, the cut last line is not a finding, never a pass", async () => {
    const named = realpathSync(join(dirOf(), "argument.json"));
    const half = `error: ${named}: argument "r-wi`;
    const out = await runCatalogOperation(
      stubbed(
        cut({
          stderr: `error: ${named}: argument "a": no path to an End Argument\nerror: ${named}: argument "b": no path to an End Argument\n${half}`,
          stderrTruncated: true,
        })
      ),
      "argument.check" as never,
      { paper: "tail-width" } as never,
      {}
    );
    expect(out).toMatchObject({ ok: true, state: "errors", truncated: true, graphRules: "ran" });
    expect((out as Json).errors).toHaveLength(2);
    expect((out as Json).note).toMatch(/NOT the whole result: at least 2 errors/);
    expect((out as Json).note).not.toContain("the lists are the whole result");
  });
  test("check: a cut output with no error and exit 0 is incomplete, not a pass", async () => {
    const out = await runCatalogOperation(
      stubbed({
        ok: true,
        status: "ok",
        exitCode: 0,
        stdout: "fault: a card\nfault: ano",
        stderr: "",
        stdoutTruncated: true,
        stderrTruncated: false,
      }),
      "argument.check" as never,
      { paper: "tail-width" } as never,
      {}
    );
    expect(out).toMatchObject({ ok: true, state: "incomplete", truncated: true });
    expect((out as Json).faults).toEqual(["a card"]);
  });
  test("judgements: lines this build does not recognise are counted and said; a cut output is at least", async () => {
    const out = await runCatalogOperation(
      stubbed({
        ok: true,
        status: "ok",
        exitCode: 0,
        stdout:
          "tail-widths/round-1:C1 · held · new\n  Claim: c\nsomething new the script prints\nanother\nhalf a li",
        stderr: "",
        stdoutTruncated: true,
        stderrTruncated: false,
      }),
      "argument.judgements" as never,
      { paper: "tail-width" } as never,
      {}
    );
    expect(out).toMatchObject({ ok: true, unrecognised: 2, truncated: true });
    expect((out as Json).judgements).toHaveLength(1);
    expect((out as Json).note).toMatch(/2 lines of the script's output were not recognised/);
  });
  test("judgements: a Project with no proposals/ says there is nothing to compare with; another way it cannot be looked at is an error", async () => {
    rmSync(join(root, "proposals"), { recursive: true, force: true });
    expect(await run("argument.judgements", { paper: "tail-width" })).toMatchObject({
      ok: true,
      noProposals: true,
      judgements: [],
    });
    writeFileSync(join(root, "proposals"), "a file, not a folder");
    expect(await run("argument.judgements", { paper: "tail-width" })).toMatchObject({
      ok: false,
      status: "error",
    });
  });
});

describe("reads", () => {
  test("a read says when the lookalike (case) check was not made, because papers/ is too long to list", async () => {
    expect(await run("argument.read", { paper: "tail-width" })).not.toHaveProperty(
      "collisionCheck"
    );
    for (let i = 0; i < 5001; i++) mkdirSync(join(root, "papers", `bulk-${i}`));
    expect(await run("argument.read", { paper: "tail-width" })).toMatchObject({
      ok: true,
      collisionCheck: "not_run",
    });
  });

  test("list and read: counts, the fingerprint a write names, paper.md's state; text only on request", async () => {
    const list = await run("argument.papers", {});
    expect(list.papers.map((p: Json) => p.name)).toContain("tail-width");
    const read = await run("argument.read", { paper: "tail-width" });
    expect(read).toMatchObject({ ok: true, counts: { arguments: 4 }, paperMd: { state: "ok" } });
    expect(read.paperMd.text).toBeUndefined();
    expect(read.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(read.cards.find((c: Json) => c.id === "e-main")).toMatchObject({ rank: "main" });
    const md = await run("argument.read", { paper: "tail-width", mdOffset: 0 });
    expect(md.paperMd.text).toContain("<script>");
    const full = await run("argument.read", { paper: "tail-width", ids: ["e-main", "zzz"] });
    expect(full.cards[0].sentence).toBe("The tails are narrower with the new treatment.");
    expect(full.notFound).toEqual(["zzz"]);
  });

  test("a broken graph is reported by category with no fingerprint; a missing Paper is not_found", async () => {
    const read = await run("argument.read", { paper: "schema-bad" });
    expect(read).toMatchObject({
      ok: true,
      argument: { state: "problem", problem: { kind: "schema_invalid" } },
    });
    expect(read.fingerprint).toBeUndefined();
    expect(await run("argument.read", { paper: "nope" })).toMatchObject({
      ok: false,
      status: "not_found",
    });
  });

  test("check: errors and faults apart; a clean Paper passes only when the graph rules ran", async () => {
    expect(await run("argument.check", { paper: "tail-width" })).toMatchObject({
      ok: true,
      state: "pass",
      graphRules: "ran",
    });
    const faulty = await run("argument.check", { paper: "faulty" });
    expect(faulty.state).toBe("errors");
    expect(faulty.faults.length).toBeGreaterThan(0);
    expect(faulty.errors.every((e: string) => !e.startsWith("fault"))).toBe(true);
  });

  test("a check that could not run is not a pass", async () => {
    runtime = { ...runtime, sci: undefined } as OperationRuntime;
    expect(await run("argument.check", { paper: "tail-width" })).toMatchObject({
      ok: false,
      status: "unavailable",
    });
  });

  test("shape and judgements", async () => {
    expect(await run("argument.shape", { paper: "tail-width" })).toMatchObject({
      ok: true,
      thisGraph: { cards: 4 },
    });
    const j = await run("argument.judgements", { paper: "tail-width" });
    expect(j.ok).toBe(true);
    expect(j.judgements.find((x: Json) => x.ref === "tail-widths/round-1:C1")).toMatchObject({
      status: "held",
      inGraph: true,
    });
  });
});

describe("writes", () => {
  const fp = async () =>
    (await run("argument.read", { paper: "tail-width" })).fingerprint as string;

  test("update, create, add_edge, remove_edge, delete: each saved on the fingerprint, nothing else of the Paper touched", async () => {
    const before = others();
    let current = await fp();
    const upd = await run("argument.update", {
      paper: "tail-width",
      expectedFingerprint: current,
      id: "e-main",
      patch: { sentence: "A new sentence." },
    });
    expect(upd).toMatchObject({ ok: true, status: "ok" });
    current = upd.fingerprint;
    const made = await run("argument.create", {
      paper: "tail-width",
      expectedFingerprint: current,
      argument: {
        kind: "discussion",
        title: "A discussion card",
        claim: "A discussion claim.",
        grounds: [{ text: "from the result", source: "r-width" }],
        warrant: "w",
        warrant_implicit: false,
        backing: "",
        qualifier: "",
        rebuttal: "",
        sources: [],
        cites: [],
      },
    });
    expect(made).toMatchObject({ ok: true });
    current = made.fingerprint;
    const edge = await run("argument.add_edge", {
      paper: "tail-width",
      expectedFingerprint: current,
      from: made.id,
      to: "e-side",
      role: "rebuttal",
    });
    expect(edge.ok).toBe(true);
    const removed = await run("argument.remove_edge", {
      paper: "tail-width",
      expectedFingerprint: edge.fingerprint,
      from: made.id,
      to: "e-side",
      role: "rebuttal",
    });
    expect(removed.ok).toBe(true);
    const del = await run("argument.delete", {
      paper: "tail-width",
      expectedFingerprint: removed.fingerprint,
      id: made.id,
    });
    expect(del).toMatchObject({ ok: true, removed: { id: made.id } });
    expect(
      JSON.parse(readFileSync(argFile(), "utf8")).arguments.find((a: Json) => a.id === "e-main")
        .sentence
    ).toBe("A new sentence.");
    expect(others()).toEqual(before);
    expect(readdirSync(dirOf()).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });

  test("a stale fingerprint is a conflict that offers the current one and writes nothing", async () => {
    const stale = await fp();
    writeFileSync(
      argFile(),
      `${JSON.stringify({ ...CLEAN_PAPER, paper: { ...CLEAN_PAPER.paper, title: "By an agent" } }, null, 2)}\n`
    );
    const bytes = readFileSync(argFile(), "utf8");
    const out = await run("argument.update", {
      paper: "tail-width",
      expectedFingerprint: stale,
      id: "e-main",
      patch: { sentence: "X" },
    });
    expect(out).toMatchObject({ ok: false, status: "conflict" });
    expect(out.currentFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(argFile(), "utf8")).toBe(bytes);
  });

  test("an edit that breaks the schema is refused and writes nothing; a broken file is never overwritten", async () => {
    const bytes = readFileSync(argFile(), "utf8");
    const out = await run("argument.update", {
      paper: "tail-width",
      expectedFingerprint: await fp(),
      id: "e-main",
      patch: { rank: null },
    });
    expect(out.ok).toBe(false);
    expect(readFileSync(argFile(), "utf8")).toBe(bytes);
    const broken = readFileSync(argFile("schema-bad"), "utf8");
    const refused = await run("argument.update", {
      paper: "schema-bad",
      expectedFingerprint: null,
      id: "x",
      patch: {},
    });
    expect(refused).toMatchObject({ ok: false, status: "error" });
    expect(readFileSync(argFile("schema-bad"), "utf8")).toBe(broken);
  });

  test("replace gives a Paper with no graph its graph; one that has a graph is not replaced without a running workbench (the card needs one)", async () => {
    const graph = {
      ...CLEAN_PAPER,
      paper: { title: "Fresh" },
    } as unknown as Partial<SharedArgumentFile>;
    const first = await run("argument.replace", {
      paper: "draft-only",
      expectedFingerprint: null,
      graph: {
        paper: graph.paper,
        arguments: CLEAN_PAPER.arguments,
        figures: [],
        edges: CLEAN_PAPER.edges,
      },
    });
    expect(first).toMatchObject({ ok: true });
    expect(JSON.parse(readFileSync(argFile("draft-only"), "utf8")).paper).toEqual({
      id: "draft-only",
      title: "Fresh",
    });
    expect(readFileSync(join(dirOf("draft-only"), "paper.md"), "utf8")).toBe(
      "Notes before any graph exists.\n"
    );
    const bytes = readFileSync(argFile(), "utf8");
    const again = await run("argument.replace", {
      paper: "tail-width",
      expectedFingerprint: await fp(),
      graph: { arguments: CLEAN_PAPER.arguments, figures: [], edges: CLEAN_PAPER.edges },
    });
    expect(again).toMatchObject({ ok: false, status: "workbench_required" });
    expect(readFileSync(argFile(), "utf8")).toBe(bytes);
  });

  test("a Paper that does not exist is not created", async () => {
    const out = await run("argument.replace", {
      paper: "ghost",
      expectedFingerprint: null,
      graph: { arguments: CLEAN_PAPER.arguments, figures: [], edges: CLEAN_PAPER.edges },
    });
    expect(out).toMatchObject({ ok: false, status: "not_found" });
    expect(() => readdirSync(join(root, "papers", "ghost"))).toThrow();
  });
});

describe("byte parity with the page: every write through the operation and through the page's route, on the same starting file, writes the same bytes", () => {
  // the page applies the pure edit (contracts `argument-library-edit`) to the file it read and PUTs the whole result; the
  // operation applies the same edit itself. Two Projects hold byte-identical starting files, so every byte is comparable.
  const setupPage = () => {
    const dataDir2 = makeDataDir();
    const root2 = dirname(dataDir2);
    writeSampleProject(root2, { dataDirName: "data" });
    writePapers(root2, { broken: true });
    const app = createApp({
      paths: libraryPaths(dataDir2),
      statusDir: statusDirFor(dataDir2),
      makeSources: () => stubSources(),
      pipelines: stubPipelines(),
      runner: new JobRunner({ dir: join(dataDir2, "jobs") }),
      broadcast: () => {},
      projectRoot: root2,
      researchSkillsDir: REPO_SCI_SKILLS,
    });
    return { app, root2 };
  };
  const fp = async () =>
    (await run("argument.read", { paper: "tail-width" })).fingerprint as string;
  const pageRead = async (app: ReturnType<typeof setupPage>["app"]) =>
    (await (await app.request("/api/research/papers/tail-width")).json()) as Json;
  const put = (app: ReturnType<typeof setupPage>["app"], value: unknown, expected: string | null) =>
    app.request("/api/research/papers/tail-width/argument", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value, expectedFingerprint: expected }),
    });
  const draft = {
    kind: "result",
    title: "A new result",
    claim: "The new claim.",
    grounds: [{ text: "a ground", source: "n-law" }],
    warrant: "a warrant",
  };
  const cases: [string, Record<string, unknown>, (f: SharedArgumentFile) => SharedArgumentFile][] =
    [
      [
        "update",
        { id: "e-main", patch: { reader: "Everybody." } },
        (f) =>
          (updateCard(f, "e-main", { reader: "Everybody." }) as { file: SharedArgumentFile }).file,
      ],
      [
        "create",
        { argument: draft, id: "r-new" },
        (f) =>
          (createArgumentCard(f, draft as never, "r-new") as { file: SharedArgumentFile }).file,
      ],
      [
        "delete",
        { id: "e-side" },
        (f) => (deleteCard(f, "e-side") as { file: SharedArgumentFile }).file,
      ],
      [
        "add_edge",
        { from: "n-law", to: "e-side", role: "grounds" },
        (f) =>
          (
            addCardEdge(f, { from: "n-law", to: "e-side", role: "grounds" }) as {
              file: SharedArgumentFile;
            }
          ).file,
      ],
      [
        "remove_edge",
        { from: "r-width", to: "e-side", role: "grounds" },
        (f) =>
          (
            removeCardEdge(f, { from: "r-width", to: "e-side", role: "grounds" }) as {
              file: SharedArgumentFile;
            }
          ).file,
      ],
    ];
  for (const [action, params, apply] of cases)
    test(`${action}: the operation's file and the page's PUT file are the same bytes`, async () => {
      const { app, root2 } = setupPage();
      const page = await pageRead(app);
      const before = readFileSync(argFile(), "utf8");
      expect(readFileSync(join(root2, "papers", "tail-width", "argument.json"), "utf8")).toBe(
        before
      );
      const viaOp = await run(`argument.${action}`, {
        paper: "tail-width",
        expectedFingerprint: await fp(),
        ...params,
      });
      expect(viaOp.ok, JSON.stringify(viaOp)).toBe(true);
      const viaPage = await put(app, apply(page.argument.file), page.argument.fingerprint);
      expect(viaPage.status).toBe(200);
      const op = readFileSync(argFile(), "utf8");
      expect(op).not.toBe(before);
      expect(readFileSync(join(root2, "papers", "tail-width", "argument.json"), "utf8")).toBe(op);
    });
  test("replace: the operation's file and the page's PUT of the same whole graph are the same bytes", async () => {
    const { app, root2 } = setupPage();
    const graph = {
      arguments: CLEAN_PAPER.arguments.map((a) =>
        a.id === "n-law" ? { ...a, title: "Replaced" } : a
      ),
      edges: CLEAN_PAPER.edges,
    };
    // a Paper without a graph takes a replace at once (no card), and its title is then the folder name: both start from none
    rmSync(argFile());
    rmSync(join(root2, "papers", "tail-width", "argument.json"));
    const viaOp = await run("argument.replace", {
      paper: "tail-width",
      expectedFingerprint: null,
      graph,
    });
    expect(viaOp.ok, JSON.stringify(viaOp)).toBe(true);
    const built = proposedFile("tail-width", "tail-width", graph);
    if (!built.ok) throw new Error("fixture");
    expect((await put(app, built.file, null)).status).toBe(200);
    expect(readFileSync(join(root2, "papers", "tail-width", "argument.json"), "utf8")).toBe(
      readFileSync(argFile(), "utf8")
    );
  });
  test("clear: the operation and the page's DELETE both remove argument.json and nothing else", async () => {
    const { app, root2 } = setupPage();
    const page = await pageRead(app);
    const rest = others();
    // the operation's clear of a graph that exists waits for a card: the page's DELETE is the same removal after its own dialog,
    // and a Paper that has no graph answers noop (the operation side is `paper-replace.test.ts`)
    const del = await app.request(
      `/api/research/papers/tail-width/argument?expected_fingerprint=${page.argument.fingerprint}`,
      { method: "DELETE" }
    );
    expect(del.status).toBe(200);
    expect(existsSync(join(root2, "papers", "tail-width", "argument.json"))).toBe(false);
    expect(
      await run("argument.clear", { paper: "draft-only", expectedFingerprint: null })
    ).toMatchObject({ ok: true, status: "noop" });
    expect(others()).toEqual(rest);
  });
});
