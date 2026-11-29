/**
 * A named pipe (and a socket) where `argument.json`, `reading.json` or the old-format graph file should be, through every
 * entrance (sci-skills alignment ticket 05, second review round). A synchronous read of a pipe used to freeze the whole
 * process: the operations, the page's HTTP routes, a confirmation card's click and the watcher's recheck of pending cards.
 * Now each answers "cannot be read" at once, writes nothing, and leaves the pipe where it was. The pipe helper opens the
 * write end again and again, so a regression fails an assertion here instead of hanging the run.
 */
import { execFileSync } from "node:child_process";
import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer as createSocketServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { argumentGraphPath, libraryPaths } from "@argelanderspace/core";
import { afterEach, describe, expect, test } from "vitest";
import { ExternalRequestQueue } from "../src/external-requests.js";
import {
  createLocalOperationRuntime,
  createServer,
  type OperationRuntime,
  type RunningServer,
  runCatalogOperation,
} from "../src/index.js";
import { plantFifo, stopFifoHelpers } from "./fifo-fixture.js";
import { isolatedGlobalDirs, stubSources } from "./helpers.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

const WORK = "arxiv:2603.03522";
const KEY = "huisjes2025";
const roots: string[] = [];
const servers: RunningServer[] = [];
const sockets: ReturnType<typeof createSocketServer>[] = [];

afterEach(async () => {
  stopFifoHelpers();
  for (const s of sockets.splice(0)) s.close();
  for (const srv of servers.splice(0)) await srv.close().catch(() => {});
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixtureDataDir(): string {
  const root = mkdtempSync(join(tmpdir(), "aspace-nonreg-"));
  roots.push(root);
  const dir = join(root, "data");
  mkdirSync(join(dir, "library"), { recursive: true });
  cpSync(
    join(import.meta.dirname, "..", "..", "core", "tests", "fixtures", "library.json"),
    join(dir, "library", "library.json")
  );
  return dir;
}
const card = (id: string) => ({
  id,
  kind: id.startsWith("e") ? "end" : "result",
  title: `title of ${id}`,
  claim: `claim of ${id}`,
  grounds: [{ text: `grounds of ${id}`, source: "Section 1" }],
  warrant: `warrant of ${id}`,
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: [],
  cites: [],
  ...(id.startsWith("e-") ? { rank: "main", sentence: `line ${id}`, reader: `reader ${id}` } : {}),
});
const body = (...ids: string[]) => ({
  arguments: [...ids.map((i) => card(`r-${i}`)), card("e-top")],
  edges: [...ids.map((i) => `r-${i}`), "e-top"]
    .slice(1)
    .map((to, i) => ({ from: `r-${ids[i]}`, to, role: "grounds" })),
});
// biome-ignore lint/suspicious/noExplicitAny: answers are read by shape
type Answer = Record<string, any>;
const runtimeOf = (dir: string): OperationRuntime =>
  createLocalOperationRuntime(
    libraryPaths(dir),
    {},
    {
      sciScripts: { researchSkillsDir: REPO_SCI_SKILLS, projectRoot: join(dir, "..") },
    }
  );
const run = async (
  dir: string,
  id: string,
  params: Record<string, unknown>,
  rt?: OperationRuntime
) => (await runCatalogOperation(rt ?? runtimeOf(dir), id as never, params)) as Answer;

const folderOf = (dir: string) => join(dir, "argument-library", KEY);
const argumentFile = (dir: string) => join(folderOf(dir), "argument.json");
const readingFile = (dir: string) => join(folderOf(dir), "reading.json");
const isFifo = (path: string) => lstatSync(path).isFIFO();
const names = (dir: string) => readdirSync(folderOf(dir)).sort();

/** A Work with a saved graph and reading.json, then the chosen file swapped for a pipe. */
async function seeded(target: "argument" | "reading" | "legacy") {
  const dir = fixtureDataDir();
  const g = await run(dir, "argument.replace", {
    workId: WORK,
    expectedFingerprint: null,
    graph: body("a", "b"),
  });
  const w = await run(dir, "argument.write_reading", {
    workId: WORK,
    expectedFingerprint: null,
    reading: { paper: { title: "T" } },
  });
  expect(g.status).toBe("ok");
  expect(w.status).toBe("ok");
  const good = readFileSync(argumentFile(dir), "utf8");
  let path: string;
  let content = good;
  if (target === "legacy") {
    path = argumentGraphPath(dir, WORK);
    mkdirSync(join(path, ".."), { recursive: true });
    content = JSON.stringify({ version: 1, rev: 1, work_id: WORK, arguments: [], edges: [] });
  } else if (target === "argument") path = argumentFile(dir);
  else {
    path = readingFile(dir);
    content = readFileSync(path, "utf8");
  }
  plantFifo(path, content);
  return { dir, path, fp: g.fingerprint as string, rfp: w.fingerprint as string, good };
}

async function workbench(dir: string) {
  const srv = createServer({
    globalDirs: isolatedGlobalDirs(),
    dataDir: dir,
    port: 0,
    heartbeatMs: 0,
    webDist: null,
    deps: { makeSources: () => stubSources() },
    researchSkillsDir: REPO_SCI_SKILLS,
    projectRoot: join(dir, ".."),
    watchIntervalMs: 30,
  });
  servers.push(srv);
  return `http://127.0.0.1:${await srv.ready()}`;
}

/** Answers that mean "this file cannot be read and nothing was done". */
const refused = (a: Answer) => {
  expect(a.ok).toBe(false);
  expect(a.status).toBe("error");
  expect(JSON.stringify(a)).toMatch(/unreadable|cannot be (read|used)|could not be/);
};

describe("argument.json is a named pipe", () => {
  test.each([
    ["read", () => ({ id: "argument.read", params: { workId: WORK } })],
    ["read_reading", () => ({ id: "argument.read_reading", params: { workId: WORK } })],
    ["check", () => ({ id: "argument.check", params: { workId: WORK } })],
  ])("%s answers an error and leaves the pipe", async (_name, make) => {
    const { dir, path } = await seeded("argument");
    const before = names(dir);
    const call = make();
    refused(await run(dir, call.id, call.params));
    expect(isFifo(path)).toBe(true);
    expect(names(dir)).toEqual(before);
  });

  test("every write, with a stale or a made-up fingerprint, is refused, writes nothing and leaves the pipe", async () => {
    const { dir, path, fp, rfp } = await seeded("argument");
    const before = names(dir);
    const attempts: [string, Record<string, unknown>][] = [
      [
        "argument.update",
        { workId: WORK, expectedFingerprint: fp, id: "r-a", patch: { claim: "x" } },
      ],
      [
        "argument.create",
        {
          workId: WORK,
          expectedFingerprint: null,
          argument: {
            kind: "result",
            title: "t",
            claim: "c",
            warrant: "w",
            grounds: [{ text: "g" }],
          },
        },
      ],
      ["argument.delete", { workId: WORK, expectedFingerprint: fp, id: "r-a" }],
      [
        "argument.add_edge",
        { workId: WORK, expectedFingerprint: fp, from: "r-a", to: "e-top", role: "warrant" },
      ],
      [
        "argument.remove_edge",
        { workId: WORK, expectedFingerprint: fp, from: "r-a", to: "r-b", role: "grounds" },
      ],
      [
        "argument.write_reading",
        { workId: WORK, expectedFingerprint: rfp, reading: { paper: { title: "U" } } },
      ],
      [
        "argument.write_reading",
        { workId: WORK, expectedFingerprint: null, reading: { paper: { title: "U" } } },
      ],
    ];
    for (const [id, params] of attempts) refused(await run(dir, id, params));
    expect(isFifo(path)).toBe(true);
    expect(names(dir)).toEqual(before);
    expect(readFileSync(readingFile(dir), "utf8")).toContain('"T"');
  });

  test.each(["replace", "clear"])(
    "%s of the Work with a pipe in place of the file is refused before any card; nothing is written",
    async (action) => {
      const { dir, path, fp } = await seeded("argument");
      const queue = new ExternalRequestQueue({ onChanged: () => {} });
      const rt = { ...runtimeOf(dir), confirm: queue };
      const params =
        action === "replace"
          ? { workId: WORK, expectedFingerprint: fp, graph: body("z") }
          : { workId: WORK, expectedFingerprint: fp };
      refused(await run(dir, `argument.${action}`, params, rt));
      expect(queue.list()).toEqual([]);
      expect(isFifo(path)).toBe(true);
    }
  );

  test("the page's GET and PUT answer an error at once", async () => {
    const { dir, path, fp, good } = await seeded("argument");
    const base = await workbench(dir);
    const url = `${base}/api/works/${encodeURIComponent(WORK)}/argument`;
    const got = await fetch(url);
    expect(got.status).toBeGreaterThanOrEqual(400);
    const put = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ argument: JSON.parse(good), expected_fingerprint: fp }),
    });
    expect(put.status).toBeGreaterThanOrEqual(400);
    expect(isFifo(path)).toBe(true);
    // the server still answers (its event loop is not stuck behind the watcher either)
    expect(
      (await fetch(`${base}/api/works/${encodeURIComponent(WORK)}/argument/legacy`)).status
    ).toBe(200);
  });
});

describe("reading.json is a named pipe", () => {
  test("read_reading and both write_reading forms answer an error naming reading.json; the pipe stays", async () => {
    const { dir, path, rfp } = await seeded("reading");
    const before = names(dir);
    const a = await run(dir, "argument.read_reading", { workId: WORK });
    refused(a);
    for (const expectedFingerprint of [rfp, null]) {
      const w = await run(dir, "argument.write_reading", {
        workId: WORK,
        expectedFingerprint,
        reading: { paper: { title: "U" } },
      });
      refused(w);
      expect(w.detail).toContain("reading.json");
      expect(w.detail).not.toContain("argument file");
    }
    expect(isFifo(path)).toBe(true);
    expect(names(dir)).toEqual(before);
  });

  test("the argument file beside it still reads and edits; check does not start the script and says the rules did not run", async () => {
    const { dir, path, fp } = await seeded("reading");
    expect((await run(dir, "argument.read", { workId: WORK })).status).toBe("ok");
    const started = Date.now();
    const c = await run(dir, "argument.check", { workId: WORK });
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(c.status).toBe("ok");
    expect(c.graphRules).toBe("not_run");
    expect(c.findings.map((f: { message: string }) => f.message).join("\n")).toContain(
      "reading.json"
    );
    const u = await run(dir, "argument.update", {
      workId: WORK,
      expectedFingerprint: fp,
      id: "r-a",
      patch: { claim: "changed" },
    });
    expect(u.status).toBe("ok");
    expect(isFifo(path)).toBe(true);
  });

  test("the page's GET reports reading unreadable; the watcher keeps running", async () => {
    const { dir, path } = await seeded("reading");
    const base = await workbench(dir);
    const got = await fetch(`${base}/api/works/${encodeURIComponent(WORK)}/argument`);
    expect(got.status).toBe(200);
    expect(((await got.json()) as Answer).reading).toEqual({
      state: "unreadable",
      code: "ENOTREGULAR",
    });
    await new Promise((r) => setTimeout(r, 200)); // several watcher ticks over the pipe
    expect((await fetch(`${base}/api/works/${encodeURIComponent(WORK)}/argument`)).status).toBe(
      200
    );
    expect(isFifo(path)).toBe(true);
  });
});

describe("the old-format graph file is a named pipe", () => {
  test("read_legacy and both HTTP routes answer an error", async () => {
    const { dir, path } = await seeded("legacy");
    refused(await run(dir, "argument.read_legacy", { workId: WORK }));
    const base = await workbench(dir);
    for (const tail of ["/argument/legacy", "/argument-graph"]) {
      const r = await fetch(`${base}/api/works/${encodeURIComponent(WORK)}${tail}`);
      expect(r.status).toBeGreaterThanOrEqual(400);
    }
    expect(isFifo(path)).toBe(true);
  });
});

describe("a card's click over a file that became a pipe", () => {
  test.each(["argument", "reading"] as const)(
    "the CLI route's clear, approved after %s.json was swapped for a pipe, writes nothing and answers",
    async (which) => {
      const dir = fixtureDataDir();
      const g = await run(dir, "argument.replace", {
        workId: WORK,
        expectedFingerprint: null,
        graph: body("a", "b"),
      });
      await run(dir, "argument.write_reading", {
        workId: WORK,
        expectedFingerprint: null,
        reading: { paper: { title: "T" } },
      });
      const queue = new ExternalRequestQueue({ onChanged: () => {} });
      const rt = { ...runtimeOf(dir), confirm: queue };
      const pending = run(
        dir,
        "argument.clear",
        { workId: WORK, expectedFingerprint: g.fingerprint },
        rt
      );
      let shown: ReturnType<typeof queue.list>[number] | undefined;
      for (let i = 0; i < 300 && !shown; i++) {
        shown = queue.list()[0];
        if (!shown) await new Promise((r) => setTimeout(r, 10));
      }
      expect(shown).toBeDefined();
      const path = which === "argument" ? argumentFile(dir) : readingFile(dir);
      const content = readFileSync(path, "utf8");
      plantFifo(path, content);
      queue.decide((shown as { id: string }).id, "approve");
      const a = await pending;
      expect(isFifo(path)).toBe(true);
      if (which === "argument") {
        expect(a.ok).toBe(false);
        expect(a.status).toBe("error");
      } else {
        // reading.json is not what a clear binds: the graph is cleared and the pipe is not touched
        expect(a.ok).toBe(true);
      }
    }
  );
});

describe("a socket or a directory in the place of the file does not block either", () => {
  test("socket as argument.json and directory as reading.json", async () => {
    const dir = fixtureDataDir();
    mkdirSync(folderOf(dir), { recursive: true });
    const srv = createSocketServer();
    sockets.push(srv);
    await new Promise<void>((resolve) => srv.listen(argumentFile(dir), resolve));
    refused(await run(dir, "argument.read", { workId: WORK }));
    rmSync(argumentFile(dir));
    mkdirSync(readingFile(dir));
    refused(await run(dir, "argument.read_reading", { workId: WORK }));
    writeFileSync(join(dir, "marker"), "");
    execFileSync("true");
  });
});
