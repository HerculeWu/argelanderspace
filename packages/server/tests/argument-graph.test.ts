/**
 * The old-format argument-graph REST endpoint (ADR 0009): `GET /api/works/:workId/argument-graph` against
 * `<dataDir>/argument-graphs/`; the `PUT` is refused (the old format is read only).
 * Unknown Work 404; a Work without a graph reads as the empty graph at rev 0;
 * PUT 410 with nothing written; a corrupt or future-version file 500 and untouched;
 * a Doc's global physical delete leaves the graph file alone.
 * Hermetic: tmp data dir, Hono `app.request` (no socket). The over-the-wire
 * `argument-graph.changed` is in ws.test.ts.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { ARGUMENT_GRAPH_UNREADABLE_PREFIX, type ArgumentGraph } from "@argelanderspace/contracts";
import {
  argumentGraphDir,
  argumentGraphPath,
  LibraryStore,
  libraryPaths,
  replaceArgumentGraph,
} from "@argelanderspace/core";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { statusDirFor } from "../src/deps.js";
import { JobRunner } from "../src/jobs.js";
import {
  collectBroadcasts,
  KNOWN_WORK_ID,
  makeDataDir,
  stubPipelines,
  stubSources,
} from "./helpers.js";

/** An id with `:` and `/` — the file-name encoding must carry it. */
const SLASH_WORK_ID = "doi:10.1051/0004-6361/202453302";

let dataDir: string;
let app: Hono;
let messages: ReturnType<typeof collectBroadcasts>["messages"];

beforeEach(() => {
  dataDir = makeDataDir();
  const collector = collectBroadcasts();
  messages = collector.messages;
  app = createApp({
    paths: libraryPaths(dataDir),
    statusDir: statusDirFor(dataDir),
    makeSources: () => stubSources(),
    pipelines: stubPipelines(),
    runner: new JobRunner({ dir: join(dataDir, "jobs") }),
    broadcast: collector.broadcast,
  });
});

afterEach(() => {
  rmSync(dirname(dataDir), { recursive: true, force: true }); // makeDataDir's temp root
});

const url = (workId: string) => `/api/works/${encodeURIComponent(workId)}/argument-graph`;
const get = (workId: string) => app.request(url(workId));
const put = (workId: string, body: unknown, headers?: Record<string, string>) =>
  app.request(url(workId), {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

/** An old-format file for a Work, written through the core store (the page no longer can: that is what these tests pin). */
const seed = (workId: string) => replaceArgumentGraph(dataDir, graphFor(workId));

const graphFor = (workId: string, rev = 0, title = "结论"): ArgumentGraph => ({
  version: 1,
  rev,
  work_id: workId,
  arguments: [
    {
      id: "a",
      title,
      claim: "$E=mc^2$",
      grounds: "",
      warrant: "",
      backing: "",
      qualifier: "",
      rebuttal: "",
      warrant_implicit: false,
      kind: "end",
      sources: [{ text: "Section 3.2", target: { doc_id: "arxiv-2501.17225", anchor: "sec-3" } }],
    },
  ],
  edges: [],
});

describe("GET", () => {
  test("unknown Work is 404", async () => {
    const res = await get("arxiv:0000.00000");
    expect(res.status).toBe(404);
  });

  test("a Work without a graph reads as the empty graph at rev 0, and nothing is written", async () => {
    const res = await get(KNOWN_WORK_ID);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      version: 1,
      rev: 0,
      work_id: KNOWN_WORK_ID,
      arguments: [],
      edges: [],
    });
    expect(existsSync(argumentGraphDir(dataDir))).toBe(false);
  });

  test("a corrupt file is 500 and is not touched", async () => {
    mkdirSync(argumentGraphDir(dataDir), { recursive: true });
    writeFileSync(argumentGraphPath(dataDir, KNOWN_WORK_ID), "{ not json");
    const res = await get(KNOWN_WORK_ID);
    expect(res.status).toBe(500);
    const { detail } = (await res.json()) as { detail: string };
    expect(detail).toBe("argument graph file is unreadable (corrupt)");
    // the web view recognises a corrupt file by this shared prefix (contracts), not by its own copy of the wording
    expect(detail.startsWith(ARGUMENT_GRAPH_UNREADABLE_PREFIX)).toBe(true);
    expect(detail).not.toContain(dataDir);
    expect(readFileSync(argumentGraphPath(dataDir, KNOWN_WORK_ID), "utf8")).toBe("{ not json");
  });

  test("an unreadable path (a directory) is 500 without leaking the data dir", async () => {
    mkdirSync(argumentGraphPath(dataDir, KNOWN_WORK_ID), { recursive: true });
    const res = await get(KNOWN_WORK_ID);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain(dirname(dataDir));
  });

  test("argument-graphs being a plain file is the same 500, not an empty graph", async () => {
    writeFileSync(argumentGraphDir(dataDir), "x");
    const res = await get(KNOWN_WORK_ID);
    expect(res.status).toBe(500);
    const { detail } = (await res.json()) as { detail: string };
    expect(detail).toBe("argument graph file is unreadable (corrupt)");
    expect(JSON.stringify(detail)).not.toContain(dirname(dataDir));
    expect(readFileSync(argumentGraphDir(dataDir), "utf8")).toBe("x");
  });

  test("a future-version file is 500", async () => {
    mkdirSync(argumentGraphDir(dataDir), { recursive: true });
    const body = JSON.stringify({ version: 2, rev: 1, work_id: KNOWN_WORK_ID });
    writeFileSync(argumentGraphPath(dataDir, KNOWN_WORK_ID), body);
    const res = await get(KNOWN_WORK_ID);
    expect(res.status).toBe(500);
    const { detail } = (await res.json()) as { detail: string };
    expect(detail).toBe("argument graph file is unreadable (future_version)");
    expect(detail).not.toContain(dataDir);
  });
});

describe("PUT (the old format is read only)", () => {
  test("is refused (410) for a Work with an old file: the bytes, the mtime and the directory are untouched, nothing is broadcast", async () => {
    seed(KNOWN_WORK_ID);
    const file = argumentGraphPath(dataDir, KNOWN_WORK_ID);
    const before = readFileSync(file);
    const mtime = statSync(file, { bigint: true }).mtimeNs;
    const names = readdirSync(argumentGraphDir(dataDir)).sort();
    const res = await put(KNOWN_WORK_ID, graphFor(KNOWN_WORK_ID, 1, "changed"));
    expect(res.status).toBe(410);
    expect(((await res.json()) as { detail: string }).detail).toMatch(/refresh the page/);
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(statSync(file, { bigint: true }).mtimeNs).toBe(mtime);
    expect(readdirSync(argumentGraphDir(dataDir)).sort()).toEqual(names);
    expect(messages.filter((m) => m.type === "argument-graph.changed")).toHaveLength(0);
  });

  test("is refused for a Work without one, and creates neither the file nor the directory", async () => {
    const res = await put(KNOWN_WORK_ID, graphFor(KNOWN_WORK_ID));
    expect(res.status).toBe(410);
    expect(existsSync(argumentGraphDir(dataDir))).toBe(false);
    expect(messages.filter((m) => m.type === "argument-graph.changed")).toHaveLength(0);
  });

  test("is refused whatever the body is (a malformed one, an unknown Work), and still reads the old file afterwards", async () => {
    seed(KNOWN_WORK_ID);
    expect((await put(KNOWN_WORK_ID, "not json")).status).toBe(410);
    expect((await put("arxiv:0000.00000", graphFor("arxiv:0000.00000"))).status).toBe(410);
    expect(((await (await get(KNOWN_WORK_ID)).json()) as ArgumentGraph).rev).toBe(1);
  });
});

describe("Docs do not own the graph", () => {
  test("deleting a Doc globally leaves the graph file byte-identical", async () => {
    const paths = libraryPaths(dataDir);
    const store = LibraryStore.load(paths);
    const work = store.get(SLASH_WORK_ID);
    if (work) work.doc_ids = ["demo"];
    store.save(paths);
    seed(SLASH_WORK_ID);
    const file = argumentGraphPath(dataDir, SLASH_WORK_ID);
    const before = readFileSync(file, "utf8");
    const res = await app.request("/api/paper/demo", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(existsSync(join(dataDir, "output", "demo"))).toBe(false);
    expect(readFileSync(file, "utf8")).toBe(before);
    expect(await (await get(SLASH_WORK_ID)).json()).toEqual(graphFor(SLASH_WORK_ID, 1));
  });
});
