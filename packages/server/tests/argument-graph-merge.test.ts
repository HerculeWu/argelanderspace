/**
 * Work merge and argument graphs over HTTP (sci-skills-alignment ticket 07): the import route reports what happened to the
 * absorbed Work's graph folder; the page reads the survivor's graph from the same folder; the absorbed Work's folder stays on
 * disk, unshown, and nothing deletes it. Without a graph the response body keeps its old shape. Tmp data dir only.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ArgumentGraphMergeNote, SharedArgumentFile } from "@argelanderspace/contracts";
import {
  argumentFolderPath,
  emptyWork,
  LibraryStore,
  libraryPaths,
  serializeArgumentFile,
} from "@argelanderspace/core";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { statusDirFor } from "../src/deps.js";
import { JobRunner } from "../src/jobs.js";
import { collectBroadcasts, makeDataDir, stubPipelines, stubSources } from "./helpers.js";

const A = "doi:10.1/a";
const C = "doi:10.1/c";
const KA = "a2001";
const KC = "c2001";
const BRIDGE = "@article{b1,\n author={Ann},\n title={Gamma},\n year={2001},\n doi={10.1/a}\n}\n";

let dataDir: string;
let app: Hono;

beforeEach(() => {
  dataDir = makeDataDir();
  const paths = libraryPaths(dataDir);
  const store = LibraryStore.load(paths);
  store.works = [
    { ...emptyWork(A), title: "Alpha galaxies", doi: "10.1/a", cite_key: KA, year: 2001 },
    { ...emptyWork(C), title: "Gamma", doi: "10.1/c", cite_key: KC, year: 2001 },
  ];
  store.save(paths);
  app = createApp({
    paths,
    statusDir: statusDirFor(dataDir),
    makeSources: () => stubSources(),
    pipelines: stubPipelines(),
    runner: new JobRunner({ dir: join(dataDir, "jobs") }),
    broadcast: collectBroadcasts().broadcast,
  });
});

afterEach(() => {
  rmSync(dirname(dataDir), { recursive: true, force: true });
});

function putGraph(key: string, title: string): SharedArgumentFile {
  const file = {
    version: 1,
    paper: { id: key, title },
    arguments: [
      {
        id: "e-main",
        kind: "end",
        title: `end of ${key}`,
        claim: "a claim",
        grounds: [{ text: "a ground", source: "Sect. 1" }],
        warrant: "a warrant",
        warrant_implicit: false,
        backing: "",
        qualifier: "",
        rebuttal: "",
        sources: [],
        cites: [],
        rank: "main",
        sentence: "One line.",
        reader: "Readers.",
      },
    ],
    figures: [],
    edges: [],
  } as SharedArgumentFile;
  const dir = argumentFolderPath(dataDir, key);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "argument.json"), serializeArgumentFile(file));
  writeFileSync(
    join(dir, "reading.json"),
    JSON.stringify({ paper: { title, year: 2001 }, references: [], audit: [] })
  );
  return file;
}
const importBridge = async () => {
  const res = await app.request("/api/library/works", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "bib", bib: BRIDGE }),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as {
    results: { status: string }[];
    argument_graph_merges?: ArgumentGraphMergeNote[];
  };
};
const getGraph = (workId: string) =>
  app.request(`/api/works/${encodeURIComponent(workId)}/argument`);

describe("POST /api/library/works when argument-library/ cannot be listed", () => {
  test("a new Work that needs a synthetic key: 500 with a plain, relative explanation (no raw null body, no absolute path); nothing is added", async () => {
    if (process.getuid?.() === 0) return;
    const lib = join(dataDir, "argument-library");
    mkdirSync(lib, { recursive: true });
    chmodSync(lib, 0o000);
    try {
      const res = await app.request("/api/library/works", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "identifier", value: "10.9999/fresh-one" }),
      });
      expect(res.status).toBe(500);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toMatchObject({
        error: "argument_graph_unreadable",
        errno: "EACCES",
        path: "argument-library",
      });
      expect(JSON.stringify(body)).not.toContain(dataDir);
      expect(String(body.detail)).toContain("argument-library/");
    } finally {
      chmodSync(lib, 0o755);
    }
    const stored = JSON.parse(readFileSync(libraryPaths(dataDir).libraryJson, "utf8")).works as {
      id: string;
    }[];
    expect(stored.map((w) => w.id)).toEqual([A, C]);
  });
});

describe("POST /api/library/works folds Works", () => {
  test("neither has a graph: the body is exactly the old shape", async () => {
    const body = await importBridge();
    expect(Object.keys(body)).toEqual(["results"]);
  });

  test("only the absorbed Work has one: the survivor's page reads a copy, the response says so", async () => {
    putGraph(KC, "from C");
    const body = await importBridge();
    expect(body.argument_graph_merges).toHaveLength(1);
    expect(body.argument_graph_merges?.[0]).toMatchObject({
      outcome: "adopted",
      survivor_id: A,
      absorbed_file: `argument-library/${KC}`,
      survivor_file: `argument-library/${KA}`,
      // the Project folder is known to the app: the references to the absorbed key are counted (none here), not "unknown"
      impact: { state: "not_member" },
    });
    const res = await getGraph(A);
    expect(res.status).toBe(200);
    const served = (await res.json()) as { argument: SharedArgumentFile; key: string };
    expect(served.key).toBe(KA);
    expect(served.argument.paper).toEqual({ id: KA, title: "from C" });
    // the original is where it was
    expect(existsSync(join(argumentFolderPath(dataDir, KC), "argument.json"))).toBe(true);
  });

  test("both have one: the survivor's is served; the other stays on disk, 404 by Work id, not an error", async () => {
    putGraph(KA, "from A");
    putGraph(KC, "from C");
    const left = readFileSync(join(argumentFolderPath(dataDir, KC), "argument.json"), "utf8");
    const body = await importBridge();
    expect(body.argument_graph_merges?.[0]).toMatchObject({
      outcome: "kept_survivor",
      absorbed_file: `argument-library/${KC}`, // relative to the data directory
      survivor_file: `argument-library/${KA}`,
    });
    const served = (await (await getGraph(A)).json()) as { argument: SharedArgumentFile };
    expect(served.argument.paper.title).toBe("from A");
    // the absorbed Work is gone from the library: 404, and the folder is neither read nor removed
    expect((await getGraph(C)).status).toBe(404);
    expect(readFileSync(join(argumentFolderPath(dataDir, KC), "argument.json"), "utf8")).toBe(left);
  });
});

describe("what the response may contain", () => {
  test("no absolute path and no raw system message, also when the graph could not be read", async () => {
    mkdirSync(argumentFolderPath(dataDir, KC), { recursive: true });
    writeFileSync(join(argumentFolderPath(dataDir, KC), "argument.json"), "{broken");
    const res = await app.request("/api/library/works", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "bib", bib: BRIDGE }),
    });
    const text = await res.text();
    expect(text).not.toContain(dataDir);
    const body = JSON.parse(text) as { argument_graph_merges: ArgumentGraphMergeNote[] };
    expect(body.argument_graph_merges[0]).toMatchObject({
      outcome: "transfer_failed",
      error: "absorbed_unreadable",
    });
    expect(readFileSync(join(argumentFolderPath(dataDir, KC), "argument.json"), "utf8")).toBe(
      "{broken"
    );
  });

  test("the old-format graph of the absorbed Work is left, said so, and never written under argument-graphs/", async () => {
    mkdirSync(join(dataDir, "argument-graphs"), { recursive: true });
    const file = join(dataDir, "argument-graphs", "doi%3A10%2E1%2Fc.json");
    const legacy = JSON.stringify({
      version: 1,
      rev: 1,
      work_id: C,
      arguments: [
        {
          id: "a1",
          title: "old",
          claim: "",
          grounds: "",
          warrant: "",
          backing: "",
          qualifier: "",
          rebuttal: "",
          warrant_implicit: false,
          kind: "end",
          sources: [],
        },
      ],
      edges: [],
    });
    writeFileSync(file, legacy);
    const body = await importBridge();
    expect(body.argument_graph_merges?.map((n) => n.outcome)).toEqual(["legacy_left"]);
    expect(body.argument_graph_merges?.[0]?.absorbed_file).toBe(
      "argument-graphs/doi%3A10%2E1%2Fc.json"
    );
    expect(readFileSync(file, "utf8")).toBe(legacy);
  });
});

describe("library.json saved, library.bib failed", () => {
  test("500 with the notes (relative paths) instead of a silent merge; the graph did follow", async () => {
    const paths = libraryPaths(dataDir);
    putGraph(KC, "from C");
    rmSync(paths.libraryBib, { force: true });
    mkdirSync(paths.libraryBib, { recursive: true });
    writeFileSync(join(paths.libraryBib, "keep"), "x");
    const res = await app.request("/api/library/works", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "bib", bib: BRIDGE }),
    });
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain(dataDir);
    const body = JSON.parse(text) as {
      detail: string;
      argument_graph_merges: ArgumentGraphMergeNote[];
    };
    expect(body.argument_graph_merges[0]).toMatchObject({ outcome: "adopted", survivor_id: A });
    expect(body.detail).toContain("argument graph");
    const served = (await (await getGraph(A)).json()) as { argument: SharedArgumentFile };
    expect(served.argument.paper.title).toBe("from C");
  });
});
