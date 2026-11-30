/**
 * The Library page's own HTTP routes for the argument library mode (sci-skills-alignment ticket 09): the graph read
 * (cards of library.json, never rebuilt by a read, a bad file reported by category), and the writes with the fingerprint of
 * `links.json` the page read (a stale one writes nothing), including the page's removal with the digest of the numbers
 * its dialog showed.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  ArgumentLibraryGraphResultSchema,
  ArgumentLibraryRemovalSchema,
} from "@argelanderspace/contracts";
import { libraryPaths } from "@argelanderspace/core";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { projectLibraryGraph } from "../src/argument-library-page-routes.js";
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

  test("the cards and edges come through; an entry without an id is counted, not guessed at", async () => {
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
          grounds: [{ text: "g", source: "Sect. 2" }],
          warrant: "w",
          reader: "R",
          audit: ["note one"],
          references: ["r1"],
        },
        { title: "no id" },
      ],
      edges: [{ from: "a:c1", to: "b:c2", role: "grounds", cross: true }, { to: "x" }],
    });
    const body = (await (await app.request("/api/argument-library/graph")).json()) as {
      cards: { warrant: string; grounds: unknown[]; audit: string[]; reader: string }[];
      skipped: number;
      edges: unknown[];
      papers: unknown[];
    };
    expect(ArgumentLibraryGraphResultSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ ok: true, state: "ok", skipped: 3, version: 1 });
    expect(body.papers).toHaveLength(1);
    expect(body.cards).toHaveLength(1);
    expect(body.cards[0]).toMatchObject({ warrant: "w", audit: ["note one"], reader: "R" });
    expect(body.cards[0]?.grounds).toEqual([{ text: "g", source: "Sect. 2" }]);
    expect(body.edges).toEqual([{ from: "a:c1", to: "b:c2", role: "grounds", cross: true }]);
  });

  test("a library.json of a version this build does not know is reported with its version, and nothing is parsed or drawn", async () => {
    writeLibraryJson({
      version: 2,
      papers: [{ key: "a" }],
      arguments: [{ id: "a:c", paper: "a" }],
      edges: [],
    });
    const body = await (await app.request("/api/argument-library/graph")).json();
    expect(ArgumentLibraryGraphResultSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({ ok: true, status: "ok", state: "unknown_version", version: "2" });
    writeLibraryJson({ version: "one", papers: [], arguments: [] });
    expect(await (await app.request("/api/argument-library/graph")).json()).toMatchObject({
      state: "unknown_version",
      version: '"one"',
    });
  });

  test("an entry with a field of the wrong type is shown whole or not at all: counted in skipped, never rewritten", async () => {
    writeLibraryJson({
      version: 1,
      papers: [
        { key: "a", label: 5 },
        { key: "b", year: "2020" },
        { key: "ok", label: "Fine" },
      ],
      arguments: [
        { id: "a:1", paper: "a", kind: 3, title: "t" },
        { id: "a:2", paper: "a", kind: "end", grounds: ["bare string"] },
        { id: "a:3", paper: "a", kind: "end", references: [1] },
        { id: "a:4", paper: "a", kind: "end", title: "kept" },
      ],
      edges: [
        { from: "a:4", to: "a:3", role: 9 },
        { from: "a:4", to: "a:3", cross: "yes" },
        { from: "a:4", to: "a:3" },
      ],
    });
    const body = (await (await app.request("/api/argument-library/graph")).json()) as {
      papers: { key: string }[];
      cards: { id: string; kind: string }[];
      edges: unknown[];
      skipped: number;
    };
    expect(body.papers.map((p) => p.key)).toEqual(["ok"]);
    expect(body.cards.map((c) => c.id)).toEqual(["a:4"]);
    expect(body.edges).toHaveLength(1);
    expect(body.skipped).toBe(2 + 3 + 2);
  });

  test("a library with more cards than the page draws is answered as papers and the links between them, not as 5000 cards", async () => {
    const cards = Array.from({ length: 5000 }, (_, i) => ({
      id: `${i % 2 === 0 ? "a" : "b"}:c${i}`,
      paper: i % 2 === 0 ? "a" : "b",
      kind: "end",
      title: `t${i}`,
    }));
    writeLibraryJson({
      version: 1,
      papers: [{ key: "a" }, { key: "b" }],
      arguments: cards,
      edges: [
        { from: "b:c1", to: "a:c0", role: "grounds", cross: true },
        { from: "b:c3", to: "a:c2", role: "grounds", cross: true },
        { from: "a:c0", to: "a:c2", role: "grounds", cross: false },
      ],
    });
    const res = await app.request("/api/argument-library/graph");
    const text = await res.text();
    expect(text.length).toBeLessThan(5000);
    const body = JSON.parse(text);
    expect(ArgumentLibraryGraphResultSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      state: "ok",
      cards: [],
      edges: [],
      tooLarge: { cards: 5000, links: [{ from: "b", to: "a", count: 2 }] },
    });
    expect(projectLibraryGraph(dataDir, 5000)).toMatchObject({ cards: expect.any(Array) });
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
  const shorts = () => join(libraryDir(), "shorts");
  const put = (rel: string, content: string | Buffer) => {
    mkdirSync(dirname(join(libraryDir(), rel)), { recursive: true });
    writeFileSync(join(libraryDir(), rel), content);
  };

  test("a Short opens as text; anything outside shorts/ and writing/, or with a dot part, is refused with 403", async () => {
    put("shorts/a.md", "# Short of a");
    put("links.json", "{}");
    const ok = await file("shorts/a.md");
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, text: "# Short of a", bytes: 12 });
    for (const name of [
      "links.json",
      "../links.json",
      "shorts/../links.json",
      "shorts/.hidden",
      "shorts",
      "a/b/c/d/e",
    ]) {
      const res = await file(name);
      expect(res.status, name).toBe(403);
      expect(await res.json(), name).toMatchObject({ ok: false, status: "not_allowed" });
    }
    expect((await file("")).status).toBe(400);
    expect((await file("shorts/a\u0000.md")).status).toBe(400);
    expect((await file("shorts/missing.md")).status).toBe(404);
  });

  test("the calibration products in writing/ subfolders open (the upstream names them writing/labels/<Key>.json)", async () => {
    put("writing/labels/Pang2023.json", '{"labels":[]}');
    put("writing/a/b/c.md", "deep");
    expect(await (await file("writing/labels/Pang2023.json")).json()).toMatchObject({
      ok: true,
      text: '{"labels":[]}',
    });
    expect((await file("writing/a/b/c.md")).status).toBe(200);
  });

  test("a file with several hard links is refused: a name of it may be a file that is never opened from here", async () => {
    mkdirSync(shorts(), { recursive: true });
    writeFileSync(join(libraryDir(), "library.json"), '{"secret":1}');
    linkSync(join(libraryDir(), "library.json"), join(shorts(), "twin.md"));
    const res = await file("shorts/twin.md");
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ ok: false, status: "multiple_links" });
    // a hard link to a file of the literature library, outside the argument library folder
    const elsewhere = join(dataDir, "library.json");
    writeFileSync(elsewhere, '{"works":[]}');
    linkSync(elsewhere, join(shorts(), "lib.md"));
    expect((await file("shorts/lib.md")).status).toBe(403);
  });

  test("a symbolic link to a file, in a folder or as a folder, is not followed", async () => {
    put("links.json", "{}");
    mkdirSync(shorts(), { recursive: true });
    mkdirSync(join(libraryDir(), "elsewhere"), { recursive: true });
    writeFileSync(join(libraryDir(), "elsewhere", "x.md"), "outside");
    symlinkSync(join(libraryDir(), "links.json"), join(shorts(), "file-link.md"));
    symlinkSync(join(libraryDir(), "elsewhere"), join(libraryDir(), "writing"));
    for (const name of ["shorts/file-link.md", "writing/x.md"]) {
      const res = await file(name);
      expect(res.status, name).toBe(403);
      expect(JSON.stringify(await res.json()), name).not.toContain("outside");
    }
  });

  test("the argument library folder itself being a link to somewhere else is refused", async () => {
    const real = join(dirname(dataDir), "other-folder");
    mkdirSync(join(real, "shorts"), { recursive: true });
    writeFileSync(join(real, "shorts", "a.md"), "elsewhere");
    rmSync(libraryDir(), { recursive: true, force: true });
    symlinkSync(real, libraryDir());
    const res = await file("shorts/a.md");
    expect(res.status).toBe(403);
    expect(JSON.stringify(await res.json())).not.toContain("elsewhere");
  });

  // The argument library folder and a link to an outside folder exchanged atomically (`renameat2(RENAME_EXCHANGE)`) as fast as
  // a second process can, while the route is asked for a file that both hold: the route checks the folder once and pins it,
  // and the read must be of that folder. Needs Linux and a python3 with ctypes (skipped otherwise). Before the fix 550 of 39753
  // requests in 40 s returned the outside file.
  const canExchange =
    process.platform === "linux" &&
    spawnSync("python3", ["-c", "import ctypes;ctypes.CDLL(None).renameat2"]).status === 0;
  test.skipIf(!canExchange)(
    "the folder exchanged with a link to an outside one: never the outside file (bounded run)",
    async () => {
      put("shorts/x.md", "legit");
      const outside = join(dirname(dataDir), "outside-library");
      mkdirSync(join(outside, "shorts"), { recursive: true });
      writeFileSync(join(outside, "shorts", "x.md"), "EVIL");
      symlinkSync(outside, join(dataDir, "al-link"));
      const py = `
import ctypes, os, time
libc = ctypes.CDLL(None, use_errno=True)
os.chdir(${JSON.stringify(dataDir)})
end = time.time() + 2.8
while time.time() < end:
    if libc.renameat2(-100, b"argument-library", -100, b"al-link", 2) != 0: break
`;
      const child = spawn("python3", ["-c", py], { stdio: "ignore" });
      const exited = new Promise<void>((resolve) => child.on("exit", () => resolve()));
      let requests = 0;
      let leaked = 0;
      const end = Date.now() + 2700;
      while (Date.now() < end) {
        const res = await file("shorts/x.md");
        requests++;
        if ((await res.text()).includes("EVIL")) leaked++;
      }
      await exited;
      expect(requests).toBeGreaterThan(50);
      expect(leaked, `${leaked} of ${requests} requests returned the outside file`).toBe(0);
    }
  );

  test("a pipe is not opened (it would block the process), and a folder is not a file", async () => {
    mkdirSync(shorts(), { recursive: true });
    execFileSync("mkfifo", [join(shorts(), "pipe.md")]);
    mkdirSync(join(shorts(), "dir.md"));
    for (const name of ["shorts/pipe.md", "shorts/dir.md"]) {
      const res = await file(name);
      expect(res.status, name).toBe(403);
    }
  });

  test("a file over the limit is 413, never cut; a file that is not UTF-8 text is 415, never shown as replacement characters", async () => {
    put("shorts/big.md", "x".repeat(1_000_001));
    const big = await file("shorts/big.md");
    expect(big.status).toBe(413);
    expect(await big.json()).toMatchObject({
      ok: false,
      status: "problem",
      problem: { kind: "too_large" },
    });
    put("shorts/latin.md", Buffer.from([0x66, 0x6f, 0xe9, 0x6f]));
    const latin = await file("shorts/latin.md");
    expect(latin.status).toBe(415);
    expect(await latin.json()).toMatchObject({ ok: false, status: "binary" });
    put("shorts/nul.md", Buffer.from([0x61, 0, 0x62]));
    expect((await file("shorts/nul.md")).status).toBe(415);
  });

  test("the read names its folders: files below shorts/ and writing/ are listed to the depth the route opens, folders and dot files are not", async () => {
    put("shorts/a.md", "a");
    put("shorts/.tmp", "x");
    put("writing/labels/Key.json", "{}");
    put("writing/top.md", "t");
    put("writing/l1/l2/l3/too-deep.md", "d");
    mkdirSync(join(libraryDir(), "shorts", "emptydir"), { recursive: true });
    const read = (await (await app.request("/api/argument-library")).json()) as {
      shorts: string[];
      writing: string[];
      truncatedFolders?: string[];
    };
    expect(read.shorts).toEqual(["a.md"]);
    expect(read.writing).toEqual(["labels/Key.json", "top.md"]);
    for (const name of read.writing) expect((await file(`writing/${name}`)).status, name).toBe(200);
    // a file deeper than the route opens is not listed, and the list says it is not the whole story
    expect(read.truncatedFolders).toEqual(["writing"]);
  });

  test("a folder with more files than the list takes says so (500 are listed, the rest are not, and the answer marks it)", async () => {
    mkdirSync(shorts(), { recursive: true });
    for (let i = 0; i < 502; i++)
      writeFileSync(join(shorts(), `s${String(i).padStart(4, "0")}.md`), "x");
    const exact = (await (await app.request("/api/argument-library")).json()) as {
      shorts: string[];
      truncatedFolders?: string[];
    };
    expect(exact.shorts).toHaveLength(500);
    expect(exact.truncatedFolders).toEqual(["shorts"]);
    // exactly 500 is the whole list: no mark
    rmSync(join(shorts(), "s0500.md"));
    rmSync(join(shorts(), "s0501.md"));
    const full = (await (await app.request("/api/argument-library")).json()) as {
      shorts: string[];
      truncatedFolders?: string[];
    };
    expect(full.shorts).toHaveLength(500);
    expect(full).not.toHaveProperty("truncatedFolders");
  });

  test("shorts/ or writing/ itself a link: not followed by the list (as the route does not), shown as unreadable, no outside name", async () => {
    const outside = join(dirname(dataDir), "outside-names");
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "secret-name.md"), "x");
    mkdirSync(libraryDir(), { recursive: true });
    symlinkSync(outside, join(libraryDir(), "shorts"));
    put("writing/ok.md", "x");
    const read = (await (await app.request("/api/argument-library")).json()) as {
      shorts: string[];
      writing: string[];
      unreadableFolders?: string[];
    };
    expect(read.shorts).toEqual([]);
    expect(read.unreadableFolders).toEqual(["shorts"]);
    expect(JSON.stringify(read)).not.toContain("secret-name");
    expect(read.writing).toEqual(["ok.md"]);
    expect((await file("shorts/secret-name.md")).status).toBe(403);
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

  test("the page has no route that replaces connections or Audit Notes (it only reads them)", async () => {
    for (const path of ["/api/argument-library/links", "/api/argument-library/notes"])
      expect(
        (await send("PUT", path, { links: [], notes: [], expectedFingerprint: null })).status,
        path
      ).toBe(404);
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

  test("removal: a member that is not in the list is 404; missing parameters are 400; a tampered digest removes nothing", async () => {
    await send("POST", "/api/argument-library/members", {
      workId: KNOWN_WORK_ID,
      expectedFingerprint: null,
    });
    const fp = (await readLib()).linkList.fingerprint as string;
    expect(
      (await app.request("/api/argument-library/removal?key=zzz&fingerprint=abc")).status
    ).toBe(409);
    expect(
      (await app.request(`/api/argument-library/removal?key=zzz&fingerprint=${fp}`)).status
    ).toBe(404);
    expect((await app.request("/api/argument-library/removal?key=huisjes2025")).status).toBe(400);
    expect((await app.request(`/api/argument-library/removal?fingerprint=${fp}`)).status).toBe(400);
    const tampered = await send("DELETE", "/api/argument-library/members/huisjes2025", {
      expectedFingerprint: fp,
      digest: "not-the-digest",
      workUnreadable: false,
    });
    expect(tampered.status).toBe(409);
    expect(await tampered.json()).toMatchObject({ ok: false, status: "expired" });
    expect(((await readLib()) as unknown as { members: unknown[] }).members).toHaveLength(1);
  });

  test("a delete that names a fingerprint links.json no longer has writes nothing", async () => {
    await send("POST", "/api/argument-library/members", {
      workId: KNOWN_WORK_ID,
      expectedFingerprint: null,
    });
    const fp = (await readLib()).linkList.fingerprint as string;
    const shown = (await (
      await app.request(`/api/argument-library/removal?key=huisjes2025&fingerprint=${fp}`)
    ).json()) as { impact: { digest: string } };
    const before = readFileSync(join(libraryDir(), "links.json"));
    writeFileSync(
      join(libraryDir(), "links.json"),
      JSON.stringify({
        papers: [{ key: "huisjes2025", dir: "huisjes2025" }],
        links: [],
        notes: [],
        extra: 1,
      })
    );
    const after = readFileSync(join(libraryDir(), "links.json"));
    const res = await send("DELETE", "/api/argument-library/members/huisjes2025", {
      expectedFingerprint: fp,
      digest: shown.impact.digest,
      workUnreadable: false,
    });
    expect(res.status).toBe(409);
    expect(readFileSync(join(libraryDir(), "links.json")).equals(after)).toBe(true);
    expect(before.equals(after)).toBe(false);
    expect(messages.filter((m) => m.type === "argument-library.changed")).toHaveLength(1);
  });

  test("a links.json that cannot be used: add, remove and rebuild write nothing and say why", async () => {
    mkdirSync(libraryDir(), { recursive: true });
    writeFileSync(join(libraryDir(), "links.json"), "{not json");
    const bytes = readFileSync(join(libraryDir(), "links.json"));
    const attempts = [
      await send("POST", "/api/argument-library/members", {
        workId: KNOWN_WORK_ID,
        expectedFingerprint: null,
      }),
      await send("DELETE", "/api/argument-library/members/huisjes2025", {
        expectedFingerprint: "x",
        digest: "d",
        workUnreadable: false,
      }),
      await send("POST", "/api/argument-library/rebuild"),
    ];
    for (const res of attempts) expect(res.status).toBeGreaterThanOrEqual(400);
    expect(readFileSync(join(libraryDir(), "links.json")).equals(bytes)).toBe(true);
    expect(existsSync(join(libraryDir(), "library.json"))).toBe(false);
    expect(messages.filter((m) => m.type === "argument-library.changed")).toHaveLength(0);
  });

  test("a rebuild with no link list says so; with members it writes library.json and answers without this machine's paths", async () => {
    expect((await send("POST", "/api/argument-library/rebuild")).status).toBe(404);
    for (const [key, work] of [
      ["huisjes2025", KNOWN_WORK_ID],
      ["hunt2021", "doi:10.1051/0004-6361/202039341"],
    ] as const) {
      mkdirSync(join(libraryDir(), key), { recursive: true });
      writeFileSync(
        join(libraryDir(), key, "argument.json"),
        JSON.stringify({
          version: 1,
          paper: { id: key, title: key },
          arguments: [
            {
              id: "e-main",
              kind: "end",
              title: "T",
              claim: "C",
              grounds: [{ text: "g" }],
              warrant: "w",
              warrant_implicit: false,
              backing: "",
              qualifier: "",
              rebuttal: "",
              sources: ["Sect. 2"],
              cites: [],
              rank: "main",
              sentence: "S",
              reader: "R",
            },
          ],
          figures: [],
          edges: [],
        })
      );
      writeFileSync(
        join(libraryDir(), key, "reading.json"),
        JSON.stringify({ paper: { title: key, year: 2021 }, references: [], audit: [] })
      );
      await send("POST", "/api/argument-library/members", {
        workId: work,
        expectedFingerprint: (await readLib()).linkList.fingerprint ?? null,
      });
    }
    const res = await send("POST", "/api/argument-library/rebuild");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, included: ["huisjes2025", "hunt2021"], excluded: [] });
    expect(JSON.stringify(body)).not.toContain(dirname(dataDir));
    expect(body).not.toHaveProperty("wrote");
    expect(body).not.toHaveProperty("stdout");
    expect(statSync(join(libraryDir(), "library.json")).isFile()).toBe(true);
    const graph = (await (await app.request("/api/argument-library/graph")).json()) as {
      state: string;
      papers: unknown[];
    };
    expect(graph).toMatchObject({ state: "ok" });
    expect(graph.papers).toHaveLength(2);
  });
});
