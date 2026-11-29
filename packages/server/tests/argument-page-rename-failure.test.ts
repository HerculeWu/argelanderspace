/**
 * The page's rename write (`PUT .../argument` with `renames`) when the second file fails: the first is undone and the answer
 * says both files are as they were (500 `rolled_back`), a `reading.json` changed from outside between the two steps is a
 * 409 with nothing written, and an undo that fails too is a `partial` answer naming what each file holds. The failures are
 * injected into `renameSync` of `node:fs` (no real layout fails one chosen rename).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { argumentFingerprint, argumentFolderPath, libraryPaths } from "@argelanderspace/core";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const inject = vi.hoisted(() => ({
  /** "fail": the rename onto reading.json throws; the ids below say what else happens */
  failReading: false,
  /** the second rename onto argument.json (the undo) throws too */
  failUndo: false,
  /** after the first rename onto argument.json, run this (an outside write between the two steps) */
  afterArgumentRename: null as null | (() => void),
  /** after the undo's rename onto argument.json, run this (an outside write right after the rollback) */
  afterUndoRename: null as null | (() => void),
  argumentRenames: 0,
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    renameSync: (from: string, to: string) => {
      const target = String(to);
      if (inject.failReading && target.endsWith("reading.json"))
        throw Object.assign(new Error("injected ENOSPC"), { code: "ENOSPC" });
      if (target.endsWith("argument.json")) {
        inject.argumentRenames++;
        if (inject.failUndo && inject.argumentRenames === 2)
          throw Object.assign(new Error("injected EIO"), { code: "EIO" });
        actual.renameSync(from, to);
        if (inject.argumentRenames === 1) inject.afterArgumentRename?.();
        if (inject.argumentRenames === 2) inject.afterUndoRename?.();
        return;
      }
      return actual.renameSync(from, to);
    },
  };
});

const { createApp } = await import("../src/app.js");
const { statusDirFor } = await import("../src/deps.js");
const { JobRunner } = await import("../src/jobs.js");
const { collectBroadcasts, KNOWN_WORK_ID, makeDataDir, stubPipelines, stubSources } = await import(
  "./helpers.js"
);

const KEY = "huisjes2025";
let dataDir: string;
let root: string;
let app: Hono;
beforeEach(() => {
  inject.failReading = false;
  inject.failUndo = false;
  inject.afterArgumentRename = null;
  inject.afterUndoRename = null;
  inject.argumentRenames = 0;
  dataDir = makeDataDir();
  root = dirname(dataDir);
  app = createApp({
    paths: libraryPaths(dataDir),
    statusDir: statusDirFor(dataDir),
    projectRoot: root,
    makeSources: () => stubSources(),
    pipelines: stubPipelines(),
    runner: new JobRunner({ dir: join(dataDir, "jobs") }),
    broadcast: collectBroadcasts().broadcast,
  });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const url = `/api/works/${encodeURIComponent(KNOWN_WORK_ID)}/argument`;
const folder = () => argumentFolderPath(dataDir, KEY);
const card = (id: string) => ({
  id,
  kind: id.startsWith("e-") ? "end" : id.startsWith("m-") ? "method" : "result",
  title: `title ${id}`,
  claim: "c",
  grounds: [{ text: "g" }],
  warrant: "w",
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: [],
  cites: [],
  ...(id.startsWith("e-") ? { rank: "main", sentence: "s", reader: "r" } : {}),
});
const graph = (mid: string) => ({
  version: 1,
  paper: { id: KEY, title: "A paper" },
  arguments: [card(mid), card("e-top")],
  figures: [],
  edges: [{ from: mid, to: "e-top", role: "grounds" }],
});
const READING = '{"paper":{"title":"T"},"audit":[{"cards":["r-a"],"note":"n"}]}';

const seed = () => {
  mkdirSync(folder(), { recursive: true });
  writeFileSync(join(folder(), "argument.json"), `${JSON.stringify(graph("r-a"), null, 2)}\n`);
  writeFileSync(join(folder(), "reading.json"), READING);
};
const request = async () => {
  const read = (await (await app.request(url)).json()) as Record<string, unknown>;
  return app.request(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      argument: graph("m-a"),
      expected_fingerprint: read.fingerprint,
      renames: [{ from: "r-a", to: "m-a" }],
      expected_reading_fingerprint: read.reading_fingerprint,
    }),
  });
};
const bytes = (name: string) => readFileSync(join(folder(), name));

describe("PUT with renames, second step fails", () => {
  test("the rename onto reading.json fails: 500 rolled_back, both files byte for byte as they were", async () => {
    seed();
    const before = [bytes("argument.json"), bytes("reading.json")];
    inject.failReading = true;
    const res = await request();
    expect(res.status).toBe(500);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.rolled_back).toBe(true);
    expect(String(body.detail)).toContain(
      "the contents of argument.json and reading.json are as they were"
    );
    expect(body.fingerprint).toBe(argumentFingerprint(before[0] as Buffer));
    expect(body.reading_fingerprint).toBe(argumentFingerprint(before[1] as Buffer));
    expect(bytes("argument.json").equals(before[0] as Buffer)).toBe(true);
    expect(bytes("reading.json").equals(before[1] as Buffer)).toBe(true);
  });

  test("reading.json changed from outside between the two steps: 409, nothing of ours written", async () => {
    seed();
    const before = bytes("argument.json");
    const outside = READING.replace('"T"', '"outside"');
    inject.afterArgumentRename = () => writeFileSync(join(folder(), "reading.json"), outside);
    const res = await request();
    expect(res.status).toBe(409);
    expect(((await res.json()) as Record<string, unknown>).detail).toBe("fingerprint mismatch");
    expect(bytes("argument.json").equals(before)).toBe(true);
    expect(readFileSync(join(folder(), "reading.json"), "utf8")).toBe(outside);
  });

  test("another writer changed argument.json between the two steps: 409 naming whose content each file holds, theirs untouched", async () => {
    seed();
    const theirs = `${JSON.stringify({ ...graph("r-a"), arguments: [{ ...card("r-a"), claim: "AGENT" }, card("e-top")] }, null, 2)}\n`;
    inject.afterArgumentRename = () => writeFileSync(join(folder(), "argument.json"), theirs);
    const res = await request();
    expect(res.status).toBe(409);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.detail).toBe("fingerprint mismatch");
    expect(body.fingerprint).toBe(argumentFingerprint(Buffer.from(theirs)));
    expect(body.argument_holds).toBe("another writer's content");
    expect(body.reading_holds).toBe("the content it had before this write");
    expect(readFileSync(join(folder(), "argument.json"), "utf8")).toBe(theirs);
    expect(bytes("reading.json").toString()).toBe(READING);
  });

  test("an outside write right after the rollback: 409 uncertain, no word about the new ids", async () => {
    seed();
    inject.failReading = true;
    const theirs = '{"external":1}';
    inject.afterUndoRename = () => writeFileSync(join(folder(), "argument.json"), theirs);
    const res = await request();
    expect(res.status).toBe(409);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.detail).toBe("fingerprint mismatch");
    expect(body.uncertain).toBe(true);
    expect(body.fingerprint).toBe(argumentFingerprint(Buffer.from(theirs)));
    expect(String(body.argument_holds)).toContain("not known");
    expect(JSON.stringify(body)).not.toContain("new ids");
  });

  test("the undo fails as well: 500 partial, naming the two files as they are", async () => {
    seed();
    inject.failReading = true;
    inject.failUndo = true;
    const res = await request();
    expect(res.status).toBe(500);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.partial).toBe(true);
    expect(String(body.detail)).toContain("still names the old ones");
    expect(body.fingerprint).toBe(argumentFingerprint(bytes("argument.json")));
    expect(body.reading_fingerprint).toBe(argumentFingerprint(bytes("reading.json")));
    expect(JSON.parse(bytes("argument.json").toString()).arguments[0].id).toBe("m-a");
    expect(bytes("reading.json").toString()).toBe(READING);
  });
});
