/**
 * The shared-schema argument endpoints (ADR 0017): `GET`/`PUT /api/works/:workId/argument` and the read-only
 * `GET /api/works/:workId/argument/legacy`, against `<dataDir>/argument-library/<cite key>/`. They stand beside the old
 * `/argument-graph` routes, which keep working. Unknown Work 404; a Work without an `argument.json` reads as null; PUT
 * checks the schema first (400, zero writes) and the content fingerprint second (409, zero writes) and does not refuse
 * graph-rule problems; an unreadable file is a 500 and is never overwritten; the old-format files stay byte for byte.
 * Hermetic: tmp data dir, Hono `app.request` (no socket). The over-the-wire `argument.changed` is in
 * argument-library-ws.test.ts.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  ARGUMENT_FOLDER_UNREADABLE_PREFIX,
  ARGUMENT_LIBRARY_READ_LIMITS,
  ArgumentFolderReadSchema,
  type SharedArgumentFile,
} from "@argelanderspace/contracts";
import {
  argumentFingerprint,
  argumentFolderPath,
  argumentGraphPath,
  argumentLibraryDir,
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

/** The cite key of KNOWN_WORK_ID in the fixture library. */
const KEY = "huisjes2025";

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
  rmSync(dirname(dataDir), { recursive: true, force: true });
});

const url = (workId: string, tail = "") =>
  `/api/works/${encodeURIComponent(workId)}/argument${tail}`;
const get = (workId: string, tail = "") => app.request(url(workId, tail));
const put = (workId: string, body: unknown, headers?: Record<string, string>) =>
  app.request(url(workId), {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const putGraph = (graph: unknown, expected: string | null, workId = KNOWN_WORK_ID) =>
  put(workId, { argument: graph, expected_fingerprint: expected });

const card = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: id.startsWith("e-") ? "end" : id.startsWith("n-") ? "native" : "result",
  title: `title ${id}`,
  claim: `claim ${id}`,
  grounds: [{ text: "a measured quantity", source: "Sect. 3.2" }],
  warrant: "warrant",
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: [],
  cites: [],
  ...(id.startsWith("e-")
    ? { rank: "main", sentence: "The one sentence.", reader: "Readers." }
    : {}),
  ...over,
});

const graph = (title = "A paper"): SharedArgumentFile =>
  ({
    version: 1,
    paper: { id: KEY, title },
    arguments: [card("n-law"), card("r-width"), card("e-main")],
    figures: [
      {
        id: "f-widths",
        kind: "figure",
        file: `figures/${KEY}-f-widths.png`,
        shows: "Fig. 4: widths",
      },
    ],
    edges: [
      { from: "n-law", to: "r-width", role: "warrant" },
      { from: "r-width", to: "e-main", role: "grounds" },
    ],
  }) as SharedArgumentFile;

const file = () => join(argumentFolderPath(dataDir, KEY), "argument.json");
const changedEvents = () => messages.filter((m) => m.type === "argument.changed");

describe("GET", () => {
  test("unknown Work is 404", async () => {
    expect((await get("arxiv:0000.00000")).status).toBe(404);
  });

  test("a Work without an argument file reads as null, and nothing is created", async () => {
    const res = await get(KNOWN_WORK_ID);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      work_id: KNOWN_WORK_ID,
      key: KEY,
      folder: KEY,
      argument: null,
      fingerprint: null,
      reading: { state: "absent" },
      reading_fingerprint: null,
      figures: [],
    });
    expect(ArgumentFolderReadSchema.safeParse(body).success).toBe(true);
    expect(existsSync(argumentLibraryDir(dataDir))).toBe(false);
  });

  test("a Work without a cite key is 409", async () => {
    const lib = join(dataDir, "library", "library.json");
    const data = JSON.parse(readFileSync(lib, "utf8")) as {
      works: { id: string; cite_key: unknown }[];
    };
    for (const w of data.works) if (w.id === KNOWN_WORK_ID) w.cite_key = null;
    writeFileSync(lib, JSON.stringify(data));
    expect(LibraryStore.load(libraryPaths(dataDir)).get(KNOWN_WORK_ID)?.cite_key).toBeNull();
    const res = await get(KNOWN_WORK_ID);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ detail: "work has no cite key yet" });
    expect((await putGraph(graph(), null)).status).toBe(409);
    expect(existsSync(argumentLibraryDir(dataDir))).toBe(false);
  });

  test("returns the file as written by someone else, with reading.json and the figure names", async () => {
    const dir = argumentFolderPath(dataDir, KEY);
    mkdirSync(join(dir, "figures"), { recursive: true });
    const text = `${JSON.stringify(graph("From a research skill"), null, 2)}\n`;
    writeFileSync(join(dir, "argument.json"), text);
    writeFileSync(join(dir, "reading.json"), JSON.stringify({ paper: { title: "T" }, audit: [] }));
    writeFileSync(join(dir, "figures", "x.png"), "x");
    const body = (await (await get(KNOWN_WORK_ID)).json()) as {
      argument: SharedArgumentFile;
      fingerprint: string;
      reading: { state: string };
      figures: string[];
    };
    expect(body.argument.paper.title).toBe("From a research skill");
    expect(body.fingerprint).toBe(argumentFingerprint(text));
    expect(body.reading.state).toBe("ok");
    expect(body.figures).toEqual(["x.png"]);
  });

  test("a file that fits no schema is a 500 that lists the problems, and is not touched", async () => {
    const dir = argumentFolderPath(dataDir, KEY);
    mkdirSync(dir, { recursive: true });
    const text = JSON.stringify({ ...graph(), rev: 4, arguments: [] });
    writeFileSync(join(dir, "argument.json"), text);
    const res = await get(KNOWN_WORK_ID);
    expect(res.status).toBe(500);
    const body = (await res.json()) as { detail: string; problems: { path: string }[] };
    expect(body.detail).toBe(`${ARGUMENT_FOLDER_UNREADABLE_PREFIX} (corrupt)`);
    expect(body.problems.length).toBeGreaterThan(0);
    expect(JSON.stringify(body)).not.toContain(dirname(dataDir));
    expect(readFileSync(join(dir, "argument.json"), "utf8")).toBe(text);
  });

  test("an argument.json over the read limit is a 500 naming the file and the limit, never the path; a PUT writes nothing", async () => {
    const dir = argumentFolderPath(dataDir, KEY);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "argument.json");
    writeFileSync(file, "");
    truncateSync(file, ARGUMENT_LIBRARY_READ_LIMITS.argumentBytes + 1);
    const before = statSync(file, { bigint: true });
    const res = await get(KNOWN_WORK_ID);
    expect(res.status).toBe(500);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      detail: `${ARGUMENT_FOLDER_UNREADABLE_PREFIX} (corrupt)`,
      reason: "too_large",
      file: "argument.json",
      limit_bytes: ARGUMENT_LIBRARY_READ_LIMITS.argumentBytes,
    });
    for (const expected of [null, "0".repeat(64)]) {
      const put500 = await putGraph(graph(), expected);
      expect(put500.status).toBe(500);
      expect(JSON.stringify(await put500.json())).not.toContain(dirname(dataDir));
    }
    const after = statSync(file, { bigint: true });
    expect([after.size, after.mtimeNs, after.ino]).toEqual([
      before.size,
      before.mtimeNs,
      before.ino,
    ]);
  });

  test("not JSON and a future version are 500s with their own kind", async () => {
    const dir = argumentFolderPath(dataDir, KEY);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "argument.json"), "{ nope");
    expect(((await (await get(KNOWN_WORK_ID)).json()) as { detail: string }).detail).toBe(
      `${ARGUMENT_FOLDER_UNREADABLE_PREFIX} (corrupt)`
    );
    writeFileSync(join(dir, "argument.json"), JSON.stringify({ ...graph(), version: 2 }));
    const res = await get(KNOWN_WORK_ID);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      detail: `${ARGUMENT_FOLDER_UNREADABLE_PREFIX} (future_version)`,
      version: 2,
    });
  });

  test("a cite key that cannot be a folder name is a 409 (the Work's state, not a bad request)", async () => {
    const lib = join(dataDir, "library", "library.json");
    const data = JSON.parse(readFileSync(lib, "utf8")) as {
      works: { id: string; cite_key: unknown }[];
    };
    for (const w of data.works) if (w.id === KNOWN_WORK_ID) w.cite_key = "shorts";
    writeFileSync(lib, JSON.stringify(data));
    const res = await get(KNOWN_WORK_ID);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { detail: string }).detail).toBe(
      "cite key cannot be used for an argument folder"
    );
    expect((await putGraph(graph(), null)).status).toBe(409);
    expect(existsSync(argumentLibraryDir(dataDir))).toBe(false);
  });

  test("a directory where the file should be is a 500 without leaking the data dir", async () => {
    mkdirSync(join(argumentFolderPath(dataDir, KEY), "argument.json"), { recursive: true });
    const res = await get(KNOWN_WORK_ID);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain(dirname(dataDir));
    expect((await putGraph(graph(), null)).status).toBe(500);
  });
});

describe("PUT over a file that cannot be used", () => {
  const broken: [string, string, string][] = [
    ["a future version", JSON.stringify({ version: 2, whatever: true }), "future_version"],
    ["half a file", `${JSON.stringify(graph(), null, 2)}\n`.slice(0, 100), "corrupt"],
    ["a file off the schema", JSON.stringify({ ...graph(), rev: 3 }), "corrupt"],
  ];
  for (const [name, text, kind] of broken) {
    test(`${name} is a 500 for any fingerprint, never overwritten, never broadcast`, async () => {
      mkdirSync(dirname(file()), { recursive: true });
      writeFileSync(file(), text);
      const mtime = statSync(file(), { bigint: true }).mtimeNs;
      for (const expected of [null, argumentFingerprint(text)]) {
        const res = await putGraph(graph(), expected);
        expect(res.status).toBe(500);
        const body = (await res.json()) as Record<string, unknown>;
        expect(body.detail).toBe(`${ARGUMENT_FOLDER_UNREADABLE_PREFIX} (${kind})`);
        expect(body).not.toHaveProperty("fingerprint");
        expect(readFileSync(file(), "utf8")).toBe(text);
        expect(statSync(file(), { bigint: true }).mtimeNs).toBe(mtime);
      }
      expect(changedEvents()).toHaveLength(0);
    });
  }
});

describe("PUT", () => {
  test("first write saves the canonical bytes, answers the fingerprint, GET returns it, broadcasts once", async () => {
    const res = await putGraph(graph(), null);
    expect(res.status).toBe(200);
    const text = `${JSON.stringify(graph(), null, 2)}\n`;
    expect(await res.json()).toEqual({ fingerprint: argumentFingerprint(text), changed: true });
    expect(readFileSync(file(), "utf8")).toBe(text);
    const back = (await (await get(KNOWN_WORK_ID)).json()) as {
      argument: unknown;
      fingerprint: string;
    };
    expect(back.argument).toEqual(graph());
    expect(back.fingerprint).toBe(argumentFingerprint(text));
    expect(changedEvents()).toHaveLength(1);
    expect(changedEvents()[0]).toMatchObject({ cause: "put", work_id: KNOWN_WORK_ID, key: KEY });
  });

  test("paper.id must be the Work's cite key: another paper is a 400 with nothing written, whatever the fingerprint says", async () => {
    const wrong = { ...graph(), paper: { id: "someone-else", title: "A paper" } };
    const res = await putGraph(wrong, null);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { detail: string; expected: string };
    expect(body.expected).toBe(KEY);
    expect(body.detail).toContain("cite key");
    expect(existsSync(file())).toBe(false);
    expect(changedEvents()).toHaveLength(0);
    // on top of a file that exists, too: the stored bytes stay as they were
    const first = (await (await putGraph(graph(), null)).json()) as { fingerprint: string };
    const before = readFileSync(file(), "utf8");
    expect((await putGraph(wrong, first.fingerprint)).status).toBe(400);
    expect(readFileSync(file(), "utf8")).toBe(before);
  });

  test("the file holds only the schema's fields: no rev, no fingerprint, no jump targets", async () => {
    await putGraph(graph(), null);
    const onDisk = JSON.parse(readFileSync(file(), "utf8")) as Record<string, unknown>;
    expect(Object.keys(onDisk)).toEqual(["version", "paper", "arguments", "figures", "edges"]);
  });

  test("a second write on the fingerprint it read replaces; the same content again changes nothing and is silent", async () => {
    const first = (await (await putGraph(graph(), null)).json()) as { fingerprint: string };
    messages.length = 0;
    const same = await putGraph(graph(), first.fingerprint);
    expect(await same.json()).toEqual({ fingerprint: first.fingerprint, changed: false });
    expect(changedEvents()).toHaveLength(0);
    const second = await putGraph(graph("Second"), first.fingerprint);
    expect(second.status).toBe(200);
    const body = (await second.json()) as { fingerprint: string; changed: boolean };
    expect(body.changed).toBe(true);
    expect(body.fingerprint).not.toBe(first.fingerprint);
    expect(changedEvents()).toHaveLength(1);
  });

  test("a stale fingerprint is 409 with the current one, nothing written, no broadcast", async () => {
    const first = (await (await putGraph(graph(), null)).json()) as { fingerprint: string };
    const second = (await (await putGraph(graph("Second"), first.fingerprint)).json()) as {
      fingerprint: string;
    };
    messages.length = 0;
    const before = readFileSync(file());
    for (const stale of [first.fingerprint, null, "0".repeat(64)]) {
      const res = await putGraph(graph("Stale"), stale);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        detail: "fingerprint mismatch",
        fingerprint: second.fingerprint,
      });
    }
    expect(readFileSync(file()).equals(before)).toBe(true);
    expect(changedEvents()).toHaveLength(0);
  });

  test("an edit made on disk since the read is a conflict, and the edit stays", async () => {
    const first = (await (await putGraph(graph(), null)).json()) as { fingerprint: string };
    const edited = `${JSON.stringify(graph("Edited by hand"), null, 4)}\n`;
    writeFileSync(file(), edited);
    const res = await putGraph(graph("Mine"), first.fingerprint);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { fingerprint: string }).fingerprint).toBe(
      argumentFingerprint(edited)
    );
    expect(readFileSync(file(), "utf8")).toBe(edited);
  });

  test("unknown Work is 404 and creates nothing", async () => {
    const res = await putGraph(graph(), null, "arxiv:0000.00000");
    expect(res.status).toBe(404);
    expect(existsSync(argumentLibraryDir(dataDir))).toBe(false);
  });

  test("a body of the wrong shape is 400", async () => {
    for (const body of [
      "not json {",
      {},
      { argument: graph() },
      { expected_fingerprint: null },
      [],
      null,
    ]) {
      const res = await put(KNOWN_WORK_ID, body);
      expect(res.status).toBe(400);
    }
    expect(existsSync(argumentLibraryDir(dataDir))).toBe(false);
  });

  const violations: [string, (g: Record<string, unknown>) => unknown][] = [
    ["a rev", (g) => ({ ...g, rev: 0 })],
    [
      "an unknown kind",
      (g) => ({ ...g, arguments: [{ ...(g.arguments as object[])[0], kind: "normal" }] }),
    ],
    [
      "a blank claim",
      (g) => ({ ...g, arguments: [{ ...(g.arguments as object[])[0], claim: " " }] }),
    ],
    [
      "a numeric Ground with no source",
      (g) => ({
        ...g,
        arguments: [{ ...(g.arguments as object[])[0], grounds: [{ text: "12 pc" }] }],
      }),
    ],
    [
      "no main End",
      (g) => ({
        ...g,
        arguments: (g.arguments as { rank?: string }[]).map((a) =>
          a.rank ? { ...a, rank: "side" } : a
        ),
      }),
    ],
    [
      "a figure with an id that is neither f- nor t-",
      (g) => ({ ...g, figures: [{ ...(g.figures as object[])[0], id: "x-widths" }] }),
    ],
    [
      "a figure with an unknown kind",
      (g) => ({ ...g, figures: [{ ...(g.figures as object[])[0], kind: "plot" }] }),
    ],
    [
      "a figure whose file is a number",
      (g) => ({ ...g, figures: [{ ...(g.figures as object[])[0], file: 3 }] }),
    ],
    [
      "a figure without shows",
      (g) => ({ ...g, figures: [{ ...(g.figures as object[])[0], shows: " " }] }),
    ],
    [
      "an extra key on a figure",
      (g) => ({ ...g, figures: [{ ...(g.figures as object[])[0], caption: "x" }] }),
    ],
    ["an extra key on paper", (g) => ({ ...g, paper: { ...(g.paper as object), year: 2010 } })],
    [
      "an extra key on a Ground",
      (g) => ({
        ...g,
        arguments: [
          {
            ...(g.arguments as object[])[0],
            grounds: [{ text: "a measured quantity", note: "x" }],
          },
        ],
      }),
    ],
    [
      "an End without a sentence",
      (g) => ({
        ...g,
        arguments: (g.arguments as { rank?: string }[]).map((a) => {
          if (!a.rank) return a;
          const { sentence: _s, ...rest } = a as Record<string, unknown>;
          return rest;
        }),
      }),
    ],
    [
      "an End without a reader",
      (g) => ({
        ...g,
        arguments: (g.arguments as { rank?: string }[]).map((a) => {
          if (!a.rank) return a;
          const { reader: _r, ...rest } = a as Record<string, unknown>;
          return rest;
        }),
      }),
    ],
    [
      "a rank on a card that is not an End",
      (g) => ({
        ...g,
        arguments: [
          { ...(g.arguments as object[])[0], rank: "side" },
          ...(g.arguments as object[]).slice(1),
        ],
      }),
    ],
    [
      "a title over 80 characters",
      (g) => ({ ...g, arguments: [{ ...(g.arguments as object[])[0], title: "x".repeat(81) }] }),
    ],
  ];
  for (const [name, mutate] of violations) {
    test(`${name} is 400 with the problem list, nothing written, no broadcast`, async () => {
      const bad = mutate(structuredClone(graph()) as unknown as Record<string, unknown>);
      const none = await putGraph(bad, null);
      expect(none.status).toBe(400);
      const body = (await none.json()) as {
        detail: string;
        problems: { path: string; message: string }[];
      };
      expect(body.detail).toBe("request body is not a valid argument file");
      expect(body.problems.length).toBeGreaterThan(0);
      expect(existsSync(argumentLibraryDir(dataDir))).toBe(false);
      // and over an existing file
      const ok = (await (await putGraph(graph(), null)).json()) as { fingerprint: string };
      messages.length = 0;
      const before = readFileSync(file());
      const mtime = statSync(file(), { bigint: true }).mtimeNs;
      expect((await putGraph(bad, ok.fingerprint)).status).toBe(400);
      expect(readFileSync(file()).equals(before)).toBe(true);
      expect(statSync(file(), { bigint: true }).mtimeNs).toBe(mtime);
      expect(changedEvents()).toHaveLength(0);
    });
  }

  test("a graph with a cycle, an unused card and a dangling edge is saved", async () => {
    const g = graph();
    g.arguments.push(card("r-b") as never, card("d-loose", { kind: "discussion" }) as never);
    g.edges.push(
      { from: "r-width", to: "r-b", role: "grounds" },
      { from: "r-b", to: "r-width", role: "grounds" },
      { from: "r-b", to: "r-ghost", role: "backing" }
    );
    const res = await putGraph(g, null);
    expect(res.status).toBe(200);
    expect(((await (await get(KNOWN_WORK_ID)).json()) as { argument: unknown }).argument).toEqual(
      g
    );
  });

  test("two writers who read the same state: one saves, the other conflicts", async () => {
    const [a, b] = await Promise.all([putGraph(graph("A"), null), putGraph(graph("B"), null)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const saved = JSON.parse(readFileSync(file(), "utf8")) as SharedArgumentFile;
    expect(["A", "B"]).toContain(saved.paper.title);
    expect(changedEvents()).toHaveLength(1);
  });

  test("a cross-site request is refused before anything is written", async () => {
    const res = await put(
      KNOWN_WORK_ID,
      { argument: graph(), expected_fingerprint: null },
      { Origin: "https://evil.example" }
    );
    expect(res.status).toBe(403);
    expect(existsSync(argumentLibraryDir(dataDir))).toBe(false);
  });
});

describe("the old format", () => {
  const oldGraph = (rev = 0) => ({
    version: 1 as const,
    rev,
    work_id: KNOWN_WORK_ID,
    arguments: [],
    edges: [],
  });

  test("legacy reads null when the Work never had an old graph, and 404 for an unknown Work", async () => {
    const res = await get(KNOWN_WORK_ID, "/legacy");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ work_id: KNOWN_WORK_ID, legacy: null });
    expect(existsSync(dirname(argumentGraphPath(dataDir, KNOWN_WORK_ID)))).toBe(false);
    expect((await get("arxiv:0000.00000", "/legacy")).status).toBe(404);
  });

  test("legacy returns the old graph read only; the old file stays byte for byte through new writes", async () => {
    expect("saved" in replaceArgumentGraph(dataDir, oldGraph())).toBe(true);
    const oldFile = argumentGraphPath(dataDir, KNOWN_WORK_ID);
    const before = readFileSync(oldFile);
    const mtime = statSync(oldFile, { bigint: true }).mtimeNs;
    const res = await get(KNOWN_WORK_ID, "/legacy");
    expect(((await res.json()) as { legacy: { rev: number } }).legacy.rev).toBe(1);
    const first = (await (await putGraph(graph(), null)).json()) as { fingerprint: string };
    await putGraph(graph("again"), first.fingerprint);
    await get(KNOWN_WORK_ID);
    expect(readFileSync(oldFile).equals(before)).toBe(true);
    expect(statSync(oldFile, { bigint: true }).mtimeNs).toBe(mtime);
  });

  test("the old read route works beside the new ones; its write is refused", async () => {
    const old = await app.request(
      `/api/works/${encodeURIComponent(KNOWN_WORK_ID)}/argument-graph`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(oldGraph()),
      }
    );
    expect(old.status).toBe(410);
    const read = await app.request(
      `/api/works/${encodeURIComponent(KNOWN_WORK_ID)}/argument-graph`
    );
    expect(((await read.json()) as { rev: number }).rev).toBe(0);
    // and the new store is still empty for that Work
    expect(
      ((await (await get(KNOWN_WORK_ID)).json()) as { argument: unknown }).argument
    ).toBeNull();
  });

  test("a plain file where the old directory should be is a 500, not 'no old graph'", async () => {
    writeFileSync(dirname(argumentGraphPath(dataDir, KNOWN_WORK_ID)), "not a directory");
    const res = await get(KNOWN_WORK_ID, "/legacy");
    expect(res.status).toBe(500);
    expect(((await res.json()) as { detail: string }).detail).toBe(
      "argument graph file is unreadable (corrupt)"
    );
  });

  test("an unreadable old file is the old store's 500 on the legacy route", async () => {
    mkdirSync(dirname(argumentGraphPath(dataDir, KNOWN_WORK_ID)), { recursive: true });
    writeFileSync(argumentGraphPath(dataDir, KNOWN_WORK_ID), "{ not json");
    const res = await get(KNOWN_WORK_ID, "/legacy");
    expect(res.status).toBe(500);
    expect(((await res.json()) as { detail: string }).detail).toBe(
      "argument graph file is unreadable (corrupt)"
    );
    expect(readFileSync(argumentGraphPath(dataDir, KNOWN_WORK_ID), "utf8")).toBe("{ not json");
  });
});
