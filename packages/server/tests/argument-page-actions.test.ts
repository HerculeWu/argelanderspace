/**
 * The argument page's own server seams (sci-skills-alignment ticket 06 fix round): the impact of card ids going away
 * (`GET .../argument/impact`), the write that follows a card rename (`PUT .../argument` with `renames`: `argument.json` and
 * the Work's existing `reading.json` in one step, on two fingerprints) and the page's clear (`DELETE .../argument`).
 * Hermetic: tmp data dir and Project folder, Hono `app.request`.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { argumentFingerprint, argumentFolderPath, libraryPaths } from "@argelanderspace/core";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { writeArgumentWithRenames } from "../src/argument-page-actions.js";
import { statusDirFor } from "../src/deps.js";
import { JobRunner } from "../src/jobs.js";
import { AsyncLock } from "../src/lock.js";
import { setCitationScenario } from "./argument-citations-fixture.js";
import {
  collectBroadcasts,
  KNOWN_WORK_ID,
  makeDataDir,
  stubPipelines,
  stubSources,
} from "./helpers.js";

const KEY = "huisjes2025";
let dataDir: string;
let root: string;
let app: Hono;
let messages: ReturnType<typeof collectBroadcasts>["messages"];

beforeEach(() => {
  dataDir = makeDataDir();
  root = dirname(dataDir);
  const collector = collectBroadcasts();
  messages = collector.messages;
  app = createApp({
    paths: libraryPaths(dataDir),
    statusDir: statusDirFor(dataDir),
    projectRoot: root,
    makeSources: () => stubSources(),
    pipelines: stubPipelines(),
    runner: new JobRunner({ dir: join(dataDir, "jobs") }),
    broadcast: collector.broadcast,
  });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const url = (tail = "") => `/api/works/${encodeURIComponent(KNOWN_WORK_ID)}/argument${tail}`;
const folder = () => argumentFolderPath(dataDir, KEY);
const card = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: id.startsWith("e-") ? "end" : id.startsWith("m-") ? "method" : "result",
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
const graph = (ids = ["r-a", "r-b", "r-c"]) => ({
  version: 1,
  paper: { id: KEY, title: "A paper" },
  arguments: [...ids.map((id) => card(id)), card("e-top")],
  figures: [],
  edges: [...ids.map((id) => ({ from: id, to: "e-top", role: "grounds" }))],
});
const seedFiles = (reading?: unknown) => {
  mkdirSync(join(folder(), "figures"), { recursive: true });
  writeFileSync(join(folder(), "argument.json"), `${JSON.stringify(graph(), null, 2)}\n`);
  writeFileSync(join(folder(), "figures", "f.png"), "png");
  if (reading !== undefined)
    writeFileSync(
      join(folder(), "reading.json"),
      typeof reading === "string" ? reading : `${JSON.stringify(reading, null, 2)}\n`
    );
};
const readingOf = (audit: unknown[], references: unknown[]) => ({
  paper: { title: "A paper", year: 2025 },
  audit,
  references,
});
const fp = (name: string) => argumentFingerprint(readFileSync(join(folder(), name)));
const listing = () => readdirSync(folder(), { recursive: true }).map(String).sort();
const get = async () => (await app.request(url())).json() as Promise<Record<string, unknown>>;
// biome-ignore lint/suspicious/noExplicitAny: answers are read by shape
type Impact = Record<string, any>;
const impact = async (query: string) => {
  const res = await app.request(url(`/impact?${query}`));
  return { status: res.status, body: (await res.json()) as Impact };
};
const put = (body: unknown) =>
  app.request(url(), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const del = (fingerprint?: string) =>
  app.request(url(fingerprint === undefined ? "" : `?expected_fingerprint=${fingerprint}`), {
    method: "DELETE",
  });

describe("GET impact", () => {
  test("counts what the references, links and Audit Notes of the library name, only for the ids that go", async () => {
    seedFiles();
    setCitationScenario(root, dataDir, KEY, "member_links_notes_refs");
    // r-a is cited twice (a proposal's library card, a Paper's Ground) and is the end of one link; r-c has an Audit Note
    const a = await impact("gone=r-a");
    expect(a.status).toBe(200);
    expect(a.body.citations).toEqual({ state: "member", broken: 2, links: 1 });
    const c = await impact("gone=r-c");
    expect(c.body.citations).toEqual({ state: "member", broken: 0, notes: 1 });
    // a renamed card dangles outside the folder just like a removed one
    expect((await impact("renamed=r-a")).body.citations).toEqual({
      state: "member",
      broken: 2,
      links: 1,
    });
    // an id the file does not have is not counted (what already dangles is not this save's doing)
    const none = await impact("gone=r-nothing&gone=e-nothing");
    expect(none.body.citations).toEqual({ state: "member", broken: 0 });
    expect(none.body.gone).toEqual([]);
  });

  test("a file that cannot be read is said so, never taken for zero; an unreadable link list is unknown", async () => {
    seedFiles();
    setCitationScenario(root, dataDir, KEY, "not_member_file_unreadable");
    expect((await impact("gone=r-a")).body.citations).toEqual({
      state: "not_member",
      broken: 2,
      unreadable: 1,
    });
    setCitationScenario(root, dataDir, KEY, "list_unreadable");
    expect((await impact("gone=r-a")).body.citations).toEqual({ state: "unknown" });
  });

  test("names the Work's own reading.json entries: dangling for removed cards, rewritten for renamed ones", async () => {
    seedFiles(
      readingOf(
        [
          { cards: ["r-a", "r-b"], note: "one" },
          { cards: ["r-c"], note: "two" },
        ],
        [{ card: "r-a", entry: "Smith 2020" }]
      )
    );
    const removed = await impact("gone=r-a");
    expect(removed.body.reading).toEqual({
      state: "ok",
      dangling: { notes: 1, references: 1 },
      rewritten: { notes: 0, references: 0 },
    });
    const renamed = await impact("renamed=r-a");
    expect(renamed.body.reading.rewritten).toEqual({ notes: 1, references: 1 });
    expect(renamed.body.reading.dangling).toEqual({ notes: 0, references: 0 });
  });

  test("a reading.json that is absent or unusable is reported as such; nothing is written by a read", async () => {
    seedFiles();
    expect((await impact("gone=r-a")).body.reading.state).toBe("absent");
    writeFileSync(join(folder(), "reading.json"), "{ not json");
    const before = listing();
    expect((await impact("gone=r-a")).body.reading.state).toBe("unusable");
    expect(listing()).toEqual(before);
    expect(readFileSync(join(folder(), "reading.json"), "utf8")).toBe("{ not json");
  });

  test("an unknown Work is 404; a Work whose file cannot be read is 500", async () => {
    const unknown = await app.request("/api/works/arxiv%3A0000.00000/argument/impact?gone=r-a");
    expect(unknown.status).toBe(404);
    mkdirSync(folder(), { recursive: true });
    writeFileSync(join(folder(), "argument.json"), "{ not json");
    expect((await impact("gone=r-a")).status).toBe(500);
  });
});

describe("PUT with renames", () => {
  const renamedGraph = () => {
    const g = graph(["m-a", "r-b", "r-c"]);
    return g;
  };
  const body = async (extra: Record<string, unknown> = {}) => {
    const read = await get();
    return {
      argument: renamedGraph(),
      expected_fingerprint: read.fingerprint,
      renames: [{ from: "r-a", to: "m-a" }],
      expected_reading_fingerprint: read.reading_fingerprint,
      ...extra,
    };
  };

  test("rewrites the Work's reading.json in the same step; both fingerprints come back", async () => {
    seedFiles(
      readingOf(
        [{ cards: ["r-a", "r-b"], note: "one" }],
        [
          { card: "r-a", entry: "Smith 2020", uncited: true },
          { card: "r-c", entry: "Jones 2019" },
        ]
      )
    );
    const res = await put(await body());
    expect(res.status).toBe(200);
    const answered = (await res.json()) as Record<string, unknown>;
    expect(answered.reading).toBe("rewritten");
    expect(answered.fingerprint).toBe(fp("argument.json"));
    expect(answered.reading_fingerprint).toBe(fp("reading.json"));
    const reading = JSON.parse(readFileSync(join(folder(), "reading.json"), "utf8"));
    expect(reading.audit).toEqual([{ cards: ["m-a", "r-b"], note: "one" }]);
    expect(reading.references).toEqual([
      { card: "m-a", entry: "Smith 2020", uncited: true },
      { card: "r-c", entry: "Jones 2019" },
    ]);
    expect(messages.filter((m) => m.type === "argument.changed").length).toBeGreaterThan(0);
  });

  test("a reading.json that changed since the page read it: neither file is written", async () => {
    seedFiles(readingOf([{ cards: ["r-a"], note: "one" }], []));
    const request = await body();
    // an outside writer changes reading.json after the page read it
    writeFileSync(
      join(folder(), "reading.json"),
      `${JSON.stringify(readingOf([{ cards: ["r-a"], note: "changed outside" }], []), null, 2)}\n`
    );
    const before = {
      a: readFileSync(join(folder(), "argument.json")),
      r: readFileSync(join(folder(), "reading.json")),
    };
    const res = await put(request);
    expect(res.status).toBe(409);
    expect(readFileSync(join(folder(), "argument.json")).equals(before.a)).toBe(true);
    expect(readFileSync(join(folder(), "reading.json")).equals(before.r)).toBe(true);
  });

  test("an argument.json that changed since the page read it: neither file is written", async () => {
    seedFiles(readingOf([{ cards: ["r-a"], note: "one" }], []));
    const request = await body({ expected_fingerprint: "0".repeat(64) });
    const before = {
      a: readFileSync(join(folder(), "argument.json")),
      r: readFileSync(join(folder(), "reading.json")),
    };
    expect((await put(request)).status).toBe(409);
    expect(readFileSync(join(folder(), "argument.json")).equals(before.a)).toBe(true);
    expect(readFileSync(join(folder(), "reading.json")).equals(before.r)).toBe(true);
  });

  test("never creates reading.json; an unusable one is left alone and reported", async () => {
    seedFiles();
    const first = await put(await body());
    expect(first.status).toBe(200);
    expect(existsSync(join(folder(), "reading.json"))).toBe(false);
    // unusable: not JSON
    rmSync(folder(), { recursive: true });
    seedFiles("{ not json");
    const res = await put(await body());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, unknown>).reading).toBe("unusable");
    expect(readFileSync(join(folder(), "reading.json"), "utf8")).toBe("{ not json");
    // the new argument file was written all the same
    expect(JSON.parse(readFileSync(join(folder(), "argument.json"), "utf8")).arguments[0].id).toBe(
      "m-a"
    );
  });

  test("a rename that names nothing in reading.json leaves it byte for byte", async () => {
    seedFiles(readingOf([{ cards: ["r-c"], note: "two" }], []));
    const before = readFileSync(join(folder(), "reading.json"));
    const res = await put(await body());
    expect(res.status).toBe(200);
    expect(readFileSync(join(folder(), "reading.json")).equals(before)).toBe(true);
  });

  test("a body without renames is the plain write, reading.json untouched", async () => {
    seedFiles(readingOf([{ cards: ["r-a"], note: "one" }], []));
    const before = readFileSync(join(folder(), "reading.json"));
    const read = await get();
    const res = await put({ argument: renamedGraph(), expected_fingerprint: read.fingerprint });
    expect(res.status).toBe(200);
    expect(readFileSync(join(folder(), "reading.json")).equals(before)).toBe(true);
  });
});

describe("PUT with renames: the server judges the renames itself", () => {
  const seed = () =>
    seedFiles(
      readingOf(
        [{ cards: ["r-a", "r-b"], note: "one" }],
        [
          { card: "r-a", entry: "Smith 2020" },
          { card: "r-c", entry: "Jones 2019" },
        ]
      )
    );
  const request = async (argument: unknown, renames: { from: string; to: string }[]) => {
    const read = await get();
    return put({
      argument,
      expected_fingerprint: read.fingerprint,
      renames,
      expected_reading_fingerprint: read.reading_fingerprint,
    });
  };
  const untouched = async (run: () => Promise<Response>) => {
    const before = [
      readFileSync(join(folder(), "argument.json")),
      readFileSync(join(folder(), "reading.json")),
    ];
    const res = await run();
    expect(res.status).toBe(400);
    expect(((await res.json()) as { renames_mismatch?: boolean }).renames_mismatch).toBe(true);
    expect(readFileSync(join(folder(), "argument.json")).equals(before[0] as Buffer)).toBe(true);
    expect(readFileSync(join(folder(), "reading.json")).equals(before[1] as Buffer)).toBe(true);
  };

  test("A: the argument unchanged, a rename to another existing card: refused, nothing written", async () => {
    seed();
    await untouched(() => request(graph(), [{ from: "r-a", to: "r-b" }]));
  });
  test("B: the argument unchanged, a rename to an id that does not exist: refused", async () => {
    seed();
    await untouched(() => request(graph(), [{ from: "r-a", to: "m-nope" }]));
  });
  test("C: a real kind change plus a second, invented rename: the whole write is refused", async () => {
    seed();
    await untouched(() =>
      request(graph(["m-a", "r-b", "r-c"]), [
        { from: "r-a", to: "m-a" },
        { from: "r-b", to: "r-c" },
      ])
    );
  });
  test("a rename whose edges did not follow the card is refused", async () => {
    seed();
    const g = graph(["m-a", "r-b", "r-c"]);
    g.edges = g.edges.map((e) => (e.from === "m-a" ? { ...e, from: "r-b", to: "r-c" } : e));
    await untouched(() => request(g, [{ from: "r-a", to: "m-a" }]));
  });
  test("a rename that keeps the kind (same prefix) is refused", async () => {
    seed();
    await untouched(() => request(graph(["r-z", "r-b", "r-c"]), [{ from: "r-a", to: "r-z" }]));
  });
  test("the legitimate rename is applied, and only it; the answer says changed", async () => {
    seed();
    const res = await request(graph(["m-a", "r-b", "r-c"]), [{ from: "r-a", to: "m-a" }]);
    expect(res.status).toBe(200);
    const answered = (await res.json()) as Record<string, unknown>;
    expect(answered.changed).toBe(true);
    expect(answered.reading).toBe("rewritten");
    const reading = JSON.parse(readFileSync(join(folder(), "reading.json"), "utf8"));
    expect(reading.audit[0].cards).toEqual(["m-a", "r-b"]);
    expect(reading.references.map((r: { card: string }) => r.card)).toEqual(["m-a", "r-c"]);
  });
  test("no renames: reading.json is never rewritten and an unchanged argument answers changed:false", async () => {
    seed();
    const before = readFileSync(join(folder(), "reading.json"));
    const read = await get();
    const res = await put({
      argument: graph(),
      expected_fingerprint: read.fingerprint,
      renames: [],
    });
    expect(((await res.json()) as { changed: boolean }).changed).toBe(false);
    expect(readFileSync(join(folder(), "reading.json")).equals(before)).toBe(true);
  });
  test("reading.json keeps its key order, unknown keys and layout; only the ids change", async () => {
    const text =
      '{"x_future":{"a":[1,2]},\n  "audit":[{"note":"n","cards":["r-a","e-top"],"zz":1}],\n"paper":{"title":"T"},\n\t"references":[{"entry":"E","card":"r-a"}]}';
    seedFiles(text);
    const res = await request(graph(["m-a", "r-b", "r-c"]), [{ from: "r-a", to: "m-a" }]);
    expect(res.status).toBe(200);
    expect(readFileSync(join(folder(), "reading.json"), "utf8")).toBe(
      text.replaceAll("r-a", "m-a")
    );
  });
});

describe("PUT with renames: what is told apart (the third review round)", () => {
  const seedWith = (
    arguments_: ReturnType<typeof card>[],
    edges: { from: string; to: string; role: string }[]
  ) => {
    mkdirSync(join(folder(), "figures"), { recursive: true });
    writeFileSync(
      join(folder(), "argument.json"),
      `${JSON.stringify({ version: 1, paper: { id: KEY, title: "A paper" }, arguments: arguments_, figures: [], edges }, null, 2)}\n`
    );
    writeFileSync(
      join(folder(), "reading.json"),
      `${JSON.stringify(readingOf([{ cards: ["r-a"], note: "n" }], [{ card: "r-a", entry: "E" }]), null, 2)}\n`
    );
  };
  const withSources = [card("r-a", { sources: ["Sect. 3"] }), card("r-b"), card("e-top")];
  const baseEdges = [
    { from: "r-a", to: "e-top", role: "grounds" },
    { from: "r-b", to: "e-top", role: "grounds" },
  ];
  const attempt = async (argument: unknown, renames: { from: string; to: string }[]) => {
    const read = await get();
    return put({
      argument,
      expected_fingerprint: read.fingerprint,
      renames,
      expected_reading_fingerprint: read.reading_fingerprint,
    });
  };
  const refusedUntouched = async (run: () => Promise<Response>) => {
    const before = [
      readFileSync(join(folder(), "argument.json")),
      readFileSync(join(folder(), "reading.json")),
    ];
    const res = await run();
    expect(res.status).toBe(400);
    expect(((await res.json()) as { renames_mismatch?: boolean }).renames_mismatch).toBe(true);
    expect(readFileSync(join(folder(), "argument.json")).equals(before[0] as Buffer)).toBe(true);
    expect(readFileSync(join(folder(), "reading.json")).equals(before[1] as Buffer)).toBe(true);
  };
  const file = (cards: unknown[], edges: unknown[]) => ({
    version: 1,
    paper: { id: KEY, title: "A paper" },
    arguments: cards,
    figures: [],
    edges,
  });

  test("a stale fingerprint is a conflict (409), even when the rename the page names no longer fits the file", async () => {
    seedWith(withSources, baseEdges);
    const read = await get();
    const next = file(
      [card("m-k", { sources: ["Sect. 3"] }), card("r-b"), card("e-top")],
      [
        { from: "m-k", to: "e-top", role: "grounds" },
        { from: "r-b", to: "e-top", role: "grounds" },
      ]
    );
    // an agent deleted the card the page is changing
    writeFileSync(
      join(folder(), "argument.json"),
      `${JSON.stringify(file([card("r-b"), card("e-top")], [{ from: "r-b", to: "e-top", role: "grounds" }]), null, 2)}\n`
    );
    const res = await put({
      argument: next,
      expected_fingerprint: read.fingerprint,
      renames: [{ from: "r-a", to: "m-k" }],
      expected_reading_fingerprint: read.reading_fingerprint,
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { detail: string }).detail).toBe("fingerprint mismatch");
  });

  test("1: a card deleted and an unrelated new card with the same edges is not a kind change", async () => {
    seedWith(withSources, baseEdges);
    await refusedUntouched(() =>
      attempt(
        file(
          [card("m-z", { title: "totally unrelated", claim: "other" }), card("r-b"), card("e-top")],
          [
            { from: "m-z", to: "e-top", role: "grounds" },
            { from: "r-b", to: "e-top", role: "grounds" },
          ]
        ),
        [{ from: "r-a", to: "m-z" }]
      )
    );
  });

  test("2: two isolated cards, one deleted and an unrelated one made, are not a rename", async () => {
    seedWith([card("r-a", { sources: ["Sect. 3"] }), card("e-top")], []);
    await refusedUntouched(() =>
      attempt(file([card("m-q", { title: "unrelated" }), card("e-top")], []), [
        { from: "r-a", to: "m-q" },
      ])
    );
  });

  test("3: two kind changes at once, cross-paired, are refused (a request renames one card)", async () => {
    seedWith([card("r-a"), card("r-b"), card("e-top")], []);
    await refusedUntouched(() =>
      attempt(
        file(
          [card("m-a", { title: "title r-a" }), card("m-b", { title: "title r-b" }), card("e-top")],
          []
        ),
        [
          { from: "r-a", to: "m-b" },
          { from: "r-b", to: "m-a" },
        ]
      )
    );
  });

  test("5: a kind change that rewrites the text as well is applied (every other card is as it was)", async () => {
    seedWith(withSources, baseEdges);
    const res = await attempt(
      file(
        [
          card("m-k", { sources: ["Sect. 3"], title: "New title", claim: "new claim" }),
          card("r-b"),
          card("e-top"),
        ],
        [
          { from: "m-k", to: "e-top", role: "grounds" },
          { from: "r-b", to: "e-top", role: "grounds" },
        ]
      ),
      [{ from: "r-a", to: "m-k" }]
    );
    expect(res.status).toBe(200);
    expect(JSON.parse(readFileSync(join(folder(), "reading.json"), "utf8")).audit[0].cards).toEqual(
      ["m-k"]
    );
  });

  test("7: a kind change that also changes an edge elsewhere is applied (edges are not the card set)", async () => {
    seedWith(withSources, baseEdges);
    const res = await attempt(
      file(
        [card("m-k", { sources: ["Sect. 3"] }), card("r-b"), card("e-top")],
        [{ from: "m-k", to: "e-top", role: "grounds" }]
      ),
      [{ from: "r-a", to: "m-k" }]
    );
    expect(res.status).toBe(200);
  });

  test("a rename that keeps the title is applied even when another card was edited at the same time", async () => {
    seedWith(withSources, baseEdges);
    const res = await attempt(
      file(
        [
          card("m-k", { sources: ["Sect. 3"], title: "title r-a" }),
          card("r-b", { claim: "edited" }),
          card("e-top"),
        ],
        [
          { from: "m-k", to: "e-top", role: "grounds" },
          { from: "r-b", to: "e-top", role: "grounds" },
        ]
      ),
      [{ from: "r-a", to: "m-k" }]
    );
    expect(res.status).toBe(200);
  });

  test("another writer changes argument.json between the two steps: theirs stays, the answer says so (not 'both as they were')", async () => {
    seedWith(withSources, baseEdges);
    const read = await get();
    const theirs = `${JSON.stringify(file([card("r-a", { claim: "AGENT" }), card("r-b"), card("e-top")], baseEdges), null, 2)}\n`;
    const out = await writeArgumentWithRenames(
      dataDir,
      new AsyncLock(),
      () => ({ key: KEY }) as never,
      file(
        [card("m-k", { sources: ["Sect. 3"] }), card("r-b"), card("e-top")],
        [
          { from: "m-k", to: "e-top", role: "grounds" },
          { from: "r-b", to: "e-top", role: "grounds" },
        ]
      ),
      read.fingerprint as string,
      new Map([["r-a", "m-k"]]),
      read.reading_fingerprint as string,
      () => {},
      { betweenSteps: () => writeFileSync(join(folder(), "argument.json"), theirs) }
    );
    expect(out).toEqual({
      outsideWrite: {
        fingerprint: argumentFingerprint(theirs),
        reading: read.reading_fingerprint,
        readingHolds: "original",
      },
    });
    expect(readFileSync(join(folder(), "argument.json"), "utf8")).toBe(theirs);
  });
});

describe("DELETE (the page's Clear)", () => {
  test("removes argument.json only: reading.json and figures/ stay; broadcasts once", async () => {
    seedFiles(readingOf([{ cards: ["r-a"], note: "one" }], []));
    const reading = readFileSync(join(folder(), "reading.json"));
    const res = await del(fp("argument.json"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ fingerprint: null, changed: true });
    expect(listing()).toEqual(["figures", "figures/f.png", "reading.json"]);
    expect(readFileSync(join(folder(), "reading.json")).equals(reading)).toBe(true);
    expect(messages.filter((m) => m.type === "argument.changed")).toHaveLength(1);
    // the Work now reads as having no file
    expect((await get()).argument).toBeNull();
  });

  test("a fingerprint that is not the file's is 409 and writes nothing", async () => {
    seedFiles();
    const before = listing();
    const res = await del("0".repeat(64));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { fingerprint: string }).fingerprint).toBe(fp("argument.json"));
    expect(listing()).toEqual(before);
    expect(existsSync(join(folder(), "argument.json"))).toBe(true);
  });

  test("no fingerprint is 400; a bad file is 500 and is never removed; a file naming another paper is refused", async () => {
    seedFiles();
    expect((await del()).status).toBe(400);
    expect((await del("not-a-fingerprint")).status).toBe(400);
    const bytes = readFileSync(join(folder(), "argument.json"));
    const other = JSON.stringify({ ...graph(), paper: { id: "someoneelse2020", title: "X" } });
    writeFileSync(join(folder(), "argument.json"), other);
    const refused = await del(fp("argument.json"));
    expect(refused.status).toBe(400);
    expect(readFileSync(join(folder(), "argument.json"), "utf8")).toBe(other);
    writeFileSync(join(folder(), "argument.json"), "{ not json");
    const broken = await del(argumentFingerprint("{ not json"));
    expect(broken.status).toBe(500);
    expect(readFileSync(join(folder(), "argument.json"), "utf8")).toBe("{ not json");
    expect(bytes.length).toBeGreaterThan(0);
  });

  test("a Work without a file: the stale page's fingerprint is a conflict, nothing happens", async () => {
    const res = await del("1".repeat(64));
    expect(res.status).toBe(409);
    expect(existsSync(folder())).toBe(false);
  });

  test("an unknown Work is 404", async () => {
    const res = await app.request(
      `/api/works/arxiv%3A0000.00000/argument?expected_fingerprint=${"1".repeat(64)}`,
      { method: "DELETE" }
    );
    expect(res.status).toBe(404);
  });
});
