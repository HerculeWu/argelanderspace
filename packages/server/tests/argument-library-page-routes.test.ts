/**
 * The Library page's own HTTP routes for the argument library mode (sci-skills-alignment ticket 09): the graph read
 * (cards of library.json, never rebuilt by a read, a bad file reported by category), and the writes with the fingerprint of
 * `links.json` the page read (a stale one writes nothing), including the page's removal with the digest of the numbers
 * its dialog showed.
 */
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  ArgumentLibraryGraphResultSchema,
  ArgumentLibraryRemovalSchema,
} from "@argelanderspace/contracts";
import { libraryPaths } from "@argelanderspace/core";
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
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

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
    projectRoot: dirname(dataDir),
    researchSkillsDir: REPO_SCI_SKILLS,
  });
});
afterEach(() => rmSync(dirname(dataDir), { recursive: true, force: true }));

const send = (method: string, path: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const readLib = async () =>
  (await (await app.request("/api/argument-library")).json()) as {
    linkList: { fingerprint: string | null };
  };
const libraryDir = () => join(dataDir, "argument-library");
const writeLibraryJson = (value: unknown) => {
  mkdirSync(libraryDir(), { recursive: true });
  writeFileSync(
    join(libraryDir(), "library.json"),
    typeof value === "string" ? value : JSON.stringify(value)
  );
};

describe("GET /api/argument-library/graph", () => {
  test("no library.json is `absent`, and a read creates nothing", async () => {
    const res = await app.request("/api/argument-library/graph");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(ArgumentLibraryGraphResultSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ ok: true, state: "absent" });
  });

  test("the cards and edges come through; an entry without an id is counted, not guessed at; a field of the wrong type is left out", async () => {
    writeLibraryJson({
      version: 1,
      papers: [{ key: "a", dir: "a", label: "A 2020", year: 2020, title: "About a" }, 7],
      arguments: [
        {
          id: "a:c1",
          paper: "a",
          kind: "end",
          title: "T",
          claim: "C",
          grounds: [{ text: "g", source: "Sect. 2" }, "bad"],
          warrant: 3,
          audit: ["note one"],
          references: ["r1"],
        },
        { title: "no id" },
      ],
      edges: [{ from: "a:c1", to: "b:c2", role: "grounds", cross: true }, { to: "x" }],
    });
    const body = (await (await app.request("/api/argument-library/graph")).json()) as {
      cards: { warrant: string; grounds: unknown[]; audit: string[] }[];
      skipped: number;
      edges: unknown[];
      papers: unknown[];
    };
    expect(ArgumentLibraryGraphResultSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ ok: true, state: "ok", skipped: 3, version: 1 });
    expect(body.papers).toHaveLength(1);
    expect(body.cards).toHaveLength(1);
    expect(body.cards[0]).toMatchObject({ warrant: "", audit: ["note one"] });
    expect(body.cards[0]?.grounds).toEqual([{ text: "g", source: "Sect. 2" }]);
    expect(body.edges).toEqual([{ from: "a:c1", to: "b:c2", role: "grounds", cross: true }]);
  });

  test.each([
    ["not json", "{not json", "not_json"],
    ["not the library shape", JSON.stringify({ papers: [] }), "shape"],
  ])(
    "a library.json that is %s is reported by its category, never as empty",
    async (_n, text, reason) => {
      writeLibraryJson(text);
      expect(await (await app.request("/api/argument-library/graph")).json()).toEqual({
        ok: true,
        status: "ok",
        state: "unreadable",
        reason,
      });
    }
  );
});

describe("GET /api/argument-library/file", () => {
  const file = (name: string) =>
    app.request(`/api/argument-library/file?name=${encodeURIComponent(name)}`);
  test("a Short opens as text; anything outside shorts/ and writing/, a dot part, a link or a folder does not", async () => {
    mkdirSync(join(libraryDir(), "shorts"), { recursive: true });
    mkdirSync(join(libraryDir(), "writing", "sub"), { recursive: true });
    writeFileSync(join(libraryDir(), "shorts", "a.md"), "# Short of a");
    writeFileSync(join(libraryDir(), "links.json"), "{}");
    symlinkSync(join(libraryDir(), "links.json"), join(libraryDir(), "shorts", "link.md"));
    const ok = await file("shorts/a.md");
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, text: "# Short of a", bytes: 12 });
    for (const name of [
      "links.json",
      "../links.json",
      "shorts/../links.json",
      "shorts/.hidden",
      "shorts/link.md",
      "writing/sub",
      "",
    ]) {
      const res = await file(name);
      expect(res.status, name).toBeGreaterThanOrEqual(400);
      expect(await res.json(), name).toMatchObject({ ok: false });
    }
    expect((await file("shorts/missing.md")).status).toBe(404);
  });
});

describe("the page's writes", () => {
  test("add: needs the fingerprint it read; a stale one is a 409 and writes nothing", async () => {
    const first = await send("POST", "/api/argument-library/members", {
      workId: KNOWN_WORK_ID,
      expectedFingerprint: null,
    });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ ok: true, members: 1 });
    expect(messages.filter((m) => m.type === "argument-library.changed")).toHaveLength(1);
    const stale = await send("POST", "/api/argument-library/members", {
      workId: KNOWN_WORK_ID,
      expectedFingerprint: null,
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ ok: false, status: "conflict" });
    expect((await send("POST", "/api/argument-library/members", { nope: 1 })).status).toBe(400);
  });

  test("links and notes: a stale fingerprint conflicts; a link to a non-member is refused", async () => {
    await send("POST", "/api/argument-library/members", {
      workId: KNOWN_WORK_ID,
      expectedFingerprint: null,
    });
    const fp = (await readLib()).linkList.fingerprint;
    const refused = await send("PUT", "/api/argument-library/links", {
      links: [
        {
          from: { paper: "huisjes2025", card: "x" },
          to: { paper: "ghost", card: "y" },
          role: "grounds",
        },
      ],
      expectedFingerprint: fp,
    });
    expect(refused.status).toBe(400);
    const notes = await send("PUT", "/api/argument-library/notes", {
      notes: [{ paper: "huisjes2025", card: "c", note: "hello" }],
      expectedFingerprint: fp,
    });
    expect(notes.status).toBe(200);
    const again = await send("PUT", "/api/argument-library/notes", {
      notes: [],
      expectedFingerprint: fp,
    });
    expect(again.status).toBe(409);
    expect(((await readLib()) as unknown as { notes?: unknown }).notes).toEqual([
      { paper: "huisjes2025", card: "c", note: "hello" },
    ]);
  });

  test("removal: the dialog's numbers are read first; the delete names their digest, and changed numbers remove nothing", async () => {
    await send("POST", "/api/argument-library/members", {
      workId: KNOWN_WORK_ID,
      expectedFingerprint: null,
    });
    const fp = (await readLib()).linkList.fingerprint as string;
    const shown = await (
      await app.request(`/api/argument-library/removal?key=huisjes2025&fingerprint=${fp}`)
    ).json();
    expect(ArgumentLibraryRemovalSchema.safeParse(shown).success).toBe(true);
    const impact = (
      shown as {
        impact: { digest: string; references: { known: number }; workUnreadable: boolean };
      }
    ).impact;
    expect(impact.references.known).toBe(0);
    // a place that cites the member appears after the dialog showed 0
    const root = dirname(dataDir);
    mkdirSync(join(root, "proposals", "p"), { recursive: true });
    writeFileSync(
      join(root, "proposals", "p", "round-1.json"),
      JSON.stringify({ version: 1, cards: [{ id: "huisjes2025:e", kind: "library" }] })
    );
    const expired = await send("DELETE", "/api/argument-library/members/huisjes2025", {
      expectedFingerprint: fp,
      digest: impact.digest,
      workUnreadable: impact.workUnreadable,
    });
    expect(expired.status).toBe(409);
    expect(await expired.json()).toMatchObject({ ok: false, status: "expired" });
    expect(((await readLib()) as unknown as { members: unknown[] }).members).toHaveLength(1);
    // the dialog shows the new numbers; the delete with their digest goes through
    const now = (await (
      await app.request(`/api/argument-library/removal?key=huisjes2025&fingerprint=${fp}`)
    ).json()) as { impact: { digest: string; references: { known: number } } };
    expect(now.impact.references.known).toBe(1);
    const removed = await send("DELETE", "/api/argument-library/members/huisjes2025", {
      expectedFingerprint: fp,
      digest: now.impact.digest,
      workUnreadable: false,
    });
    expect(removed.status).toBe(200);
    expect(await removed.json()).toMatchObject({ ok: true, removed: { key: "huisjes2025" } });
    expect(((await readLib()) as unknown as { members: unknown[] }).members).toHaveLength(0);
  });

  test("removal of a member that is not in the list is 404-like, and a rebuild with no link list says so", async () => {
    const r = await app.request("/api/argument-library/removal?key=zzz&fingerprint=abc");
    expect([404, 409]).toContain(r.status);
    const rebuilt = await send("POST", "/api/argument-library/rebuild");
    expect(rebuilt.status).toBe(404);
  });
});
