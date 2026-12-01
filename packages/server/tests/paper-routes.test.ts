/**
 * The Paper routes (sci-skills-alignment ticket 14): list, one Paper, the bundled checks, the one write (the graph), the file
 * route's Paper whitelist and the watcher. Synthetic Project (`research-fixture.ts` + `papers-fixture.ts`); the checks run the
 * bundled, pinned `paper-argument.mjs`. Every write test asserts that `paper.md`, `vN/` and `final/` are byte for byte what
 * they were.
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  OutlineImpactSchema,
  PAPER_LIMITS,
  PaperCheckResultSchema,
  PaperListResultSchema,
  PaperReadResultSchema,
} from "@argelanderspace/contracts";
import { libraryPaths } from "@argelanderspace/core";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { statusDirFor } from "../src/deps.js";
import { ExternalRequestQueue } from "../src/external-requests.js";
import { JobRunner } from "../src/jobs.js";
import { type OperationRuntime, runCatalogOperation } from "../src/operation-catalog.js";
import { startWatcher, type Watcher } from "../src/watch.js";
import { makeDataDir, stubPipelines, stubSources } from "./helpers.js";
import { CLEAN_PAPER, VERSION_OUTLINE, writePapers } from "./papers-fixture.js";
import { writeSampleProject } from "./research-fixture.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

let dataDir: string;
let root: string;
let app: Hono;
let watcher: Watcher | undefined;
const build = (researchSkillsDir: string | null = REPO_SCI_SKILLS) =>
  createApp({
    paths: libraryPaths(dataDir),
    statusDir: statusDirFor(dataDir),
    makeSources: () => stubSources(),
    pipelines: stubPipelines(),
    runner: new JobRunner({ dir: join(dataDir, "jobs") }),
    broadcast: () => {},
    projectRoot: root,
    researchSkillsDir: researchSkillsDir ?? undefined,
  });

beforeEach(() => {
  dataDir = makeDataDir();
  root = dirname(dataDir);
  writeSampleProject(root, { dataDirName: "data" });
  writePapers(root, { broken: true });
  app = build();
});
afterEach(() => {
  watcher?.stop();
  watcher = undefined;
  rmSync(root, { recursive: true, force: true });
});

// biome-ignore lint/suspicious/noExplicitAny: the answers are read field by field and then checked against the contract's schemas
type Json = any;
const get = async (path: string) => {
  const res = await app.request(path);
  return {
    status: res.status,
    cache: res.headers.get("cache-control"),
    body: (await res.json()) as Json,
  };
};
const put = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
  const res = await app.request(path, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Json };
};

const paperDir = (name = "tail-width") => join(root, "papers", name);
const snapshot = (name = "tail-width") => {
  const out: Record<string, string> = {};
  const walk = (dir: string, rel: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(dir, e.name), r);
      else if (r !== "argument.json") out[r] = readFileSync(join(dir, e.name), "utf8");
    }
  };
  walk(paperDir(name), "");
  return out;
};

describe("GET /api/research/papers", () => {
  test("lists the Papers with what each holds; the broken ones by category; fits the contract", async () => {
    const { status, cache, body } = await get("/api/research/papers");
    expect(status).toBe(200);
    expect(cache).toBe("no-store");
    expect(PaperListResultSchema.safeParse(body).success).toBe(true);
    const by = Object.fromEntries(body.papers.map((p: Json) => [p.name, p]));
    expect(Object.keys(by).sort()).toEqual([
      "draft-only",
      "faulty",
      "future",
      "not-json",
      "schema-bad",
      "tail-width",
    ]);
    expect(by["tail-width"]).toMatchObject({
      argument: "present",
      paperMd: "present",
      versions: 1,
      final: false,
    });
    expect(by["draft-only"]).toMatchObject({ argument: "absent", paperMd: "present" });
    expect(by["not-json"].argument).toBe("not_json");
    expect(by.future.argument).toBe("unknown_version");
    expect(by["schema-bad"].argument).toBe("schema_invalid");
  });

  test("a Project with no papers/ is an empty list, not an error", async () => {
    rmSync(join(root, "papers"), { recursive: true });
    const { status, body } = await get("/api/research/papers");
    expect(status).toBe(200);
    expect(body).toMatchObject({ folder: "absent", papers: [], total: 0 });
  });
});

describe("GET /api/research/papers/:name", () => {
  test("one Paper: the graph and its fingerprint, paper.md as text, the Versions", async () => {
    const { status, body } = await get("/api/research/papers/tail-width");
    expect(status).toBe(200);
    expect(PaperReadResultSchema.safeParse(body).success).toBe(true);
    expect(body.argument.state).toBe("ok");
    expect(body.argument.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(body.paperMd.text).toContain("<script>window.__pwned = 1</script>");
    expect(body.versions).toEqual(["v1"]);
  });

  test("a broken graph is reported by category with no content; a missing Paper is 404; a bad name 400", async () => {
    const broken = await get("/api/research/papers/schema-bad");
    expect(broken.status).toBe(200);
    expect(broken.body.argument).toMatchObject({
      state: "problem",
      problem: { kind: "schema_invalid" },
    });
    expect(JSON.stringify(broken.body)).not.toContain('"file"');
    expect((await get("/api/research/papers/nope")).status).toBe(404);
    expect((await get("/api/research/papers/..%2Fx")).status).toBe(400);
  });
});

describe("GET /api/research/papers/:name/check", () => {
  test("a clean Paper passes: the graph rules ran, no errors, no faults", async () => {
    const { status, body } = await get("/api/research/papers/tail-width/check");
    expect(status).toBe(200);
    expect(PaperCheckResultSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      state: "pass",
      errors: [],
      graphRules: "ran",
      library: "checked",
    });
  });

  test("errors and faults are kept apart, and the Project's path is not in them", async () => {
    const { body } = await get("/api/research/papers/faulty/check");
    expect(body.state).toBe("errors");
    expect(body.graphRules).toBe("ran");
    expect(body.errors.join("\n")).toContain("r-orphan");
    expect(body.faults.join("\n")).toContain("the title states 26 %");
    expect(JSON.stringify(body)).not.toContain(root);
    // the line is the finding, not the file's path in front of it
    expect(body.errors.every((l: string) => !l.includes("argument.json:"))).toBe(true);
    // faults never appear among the errors
    expect(body.errors.some((l: string) => l.startsWith("fault:"))).toBe(false);
  });

  test("with no bundled scripts the Paper is not checked, and that is said, not shown as a pass", async () => {
    app = build(null);
    const { status, body } = await get("/api/research/papers/tail-width/check");
    expect(status).toBe(503);
    expect(body).toMatchObject({ ok: false, status: "unavailable" });
  });

  test("a graph that cannot be taken is not handed to the script; the category is the answer", async () => {
    const { status, body } = await get("/api/research/papers/schema-bad/check");
    expect(status).toBe(409);
    expect(body).toMatchObject({
      ok: false,
      status: "problem",
      problem: { kind: "schema_invalid" },
    });
    expect((await get("/api/research/papers/draft-only/check")).status).toBe(404);
  });

  test("without library.json the library part is `absent`, and the note says no library card was looked up", async () => {
    rmSync(join(dataDir, "argument-library", "library.json"), { force: true });
    const { body } = await get("/api/research/papers/tail-width/check");
    expect(body.library).toBe("absent");
    expect(body.note).toContain("no library.json");
  });
});

describe("GET /api/research/papers/:name/shape", () => {
  test("the graph's shape beside the library's median", async () => {
    const { status, body } = await get("/api/research/papers/tail-width/shape");
    expect(status).toBe(200);
    expect(body.thisGraph).toMatchObject({ cards: 4 });
    expect(body.lines.some((l: string) => l.startsWith("this graph"))).toBe(true);
  });
});

describe("PUT /api/research/papers/:name/argument", () => {
  const fingerprintOf = async () =>
    (await get("/api/research/papers/tail-width")).body.argument.fingerprint as string;
  const edited = (title: string) => ({ ...CLEAN_PAPER, paper: { ...CLEAN_PAPER.paper, title } });

  test("saves on the fingerprint that was read and touches nothing else of the Paper", async () => {
    const before = snapshot();
    const fp = await fingerprintOf();
    const { status, body } = await put("/api/research/papers/tail-width/argument", {
      value: edited("Renamed"),
      expectedFingerprint: fp,
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: "saved" });
    expect(JSON.parse(readFileSync(join(paperDir(), "argument.json"), "utf8")).paper.title).toBe(
      "Renamed"
    );
    expect(readdirSync(paperDir()).filter((n) => n.endsWith(".tmp"))).toEqual([]);
    expect(snapshot()).toEqual(before);
    // and what is read back is what was written
    expect((await get("/api/research/papers/tail-width")).body.argument.fingerprint).toBe(
      body.fingerprint
    );
  });

  test("a graph changed on disk after the read is a 409 conflict that carries the current graph, and nothing is written", async () => {
    const fp = await fingerprintOf();
    const other = { ...CLEAN_PAPER, paper: { ...CLEAN_PAPER.paper, title: "By an agent" } };
    writeFileSync(join(paperDir(), "argument.json"), `${JSON.stringify(other, null, 2)}\n`);
    const bytes = readFileSync(join(paperDir(), "argument.json"), "utf8");
    const { status, body } = await put("/api/research/papers/tail-width/argument", {
      value: edited("Mine"),
      expectedFingerprint: fp,
    });
    expect(status).toBe(409);
    expect(body).toMatchObject({
      status: "conflict",
      current: { paper: { title: "By an agent" } },
    });
    expect(readFileSync(join(paperDir(), "argument.json"), "utf8")).toBe(bytes);
  });

  test("a conflict answer never offers the fingerprint of a broken file, and a broken file is never overwritten", async () => {
    const before = readFileSync(join(paperDir("schema-bad"), "argument.json"), "utf8");
    for (const expected of [null, "0".repeat(64)]) {
      const { status, body } = await put("/api/research/papers/schema-bad/argument", {
        value: { ...CLEAN_PAPER, paper: { ...CLEAN_PAPER.paper, id: "schema-bad" } },
        expectedFingerprint: expected,
      });
      expect(status).toBe(409);
      expect(body).toMatchObject({
        status: "refused",
        reason: "file",
        problem: { kind: "schema_invalid" },
      });
      expect(body.fingerprint).toBeUndefined();
    }
    expect(readFileSync(join(paperDir("schema-bad"), "argument.json"), "utf8")).toBe(before);
  });

  test("a graph off the schema is a 422 with the problems, nothing written; so is another paper.id", async () => {
    const fp = await fingerprintOf();
    const bytes = readFileSync(join(paperDir(), "argument.json"), "utf8");
    const bad = await put("/api/research/papers/tail-width/argument", {
      value: { version: 1 },
      expectedFingerprint: fp,
    });
    expect(bad.status).toBe(422);
    expect(bad.body.status).toBe("invalid");
    const wrongId = await put("/api/research/papers/tail-width/argument", {
      value: { ...CLEAN_PAPER, paper: { ...CLEAN_PAPER.paper, id: "other" } },
      expectedFingerprint: fp,
    });
    expect(wrongId.status).toBe(422);
    expect(wrongId.body.status).toBe("paper_id");
    expect(readFileSync(join(paperDir(), "argument.json"), "utf8")).toBe(bytes);
  });

  test("a Paper that does not exist is not created; a Paper without a graph takes one on `null`", async () => {
    const missing = await put("/api/research/papers/ghost/argument", {
      value: { ...CLEAN_PAPER, paper: { ...CLEAN_PAPER.paper, id: "ghost" } },
      expectedFingerprint: null,
    });
    expect(missing.status).toBe(404);
    expect(existsSync(join(root, "papers", "ghost"))).toBe(false);
    const first = await put("/api/research/papers/draft-only/argument", {
      value: { ...CLEAN_PAPER, paper: { ...CLEAN_PAPER.paper, id: "draft-only" } },
      expectedFingerprint: null,
    });
    expect(first.body).toMatchObject({ ok: true, status: "saved" });
    expect(readFileSync(join(paperDir("draft-only"), "paper.md"), "utf8")).toBe(
      "Notes before any graph exists.\n"
    );
  });

  test("a Paper folder that is a symbolic link is not written through", async () => {
    mkdirSync(join(root, "outside"));
    symlinkSync(join(root, "outside"), join(root, "papers", "linked"));
    const { status, body } = await put("/api/research/papers/linked/argument", {
      value: { ...CLEAN_PAPER, paper: { ...CLEAN_PAPER.paper, id: "linked" } },
      expectedFingerprint: null,
    });
    expect(status).toBe(409);
    expect(body).toMatchObject({ status: "refused", reason: "folder" });
    expect(readdirSync(join(root, "outside"))).toEqual([]);
  });

  test("an unwritable folder is a 500 that says nothing was changed and leaves no temporary file", async () => {
    if (typeof process.getuid === "function" && process.getuid() === 0) return;
    const fp = await fingerprintOf();
    const bytes = readFileSync(join(paperDir(), "argument.json"), "utf8");
    chmodSync(paperDir(), 0o555);
    try {
      const { status, body } = await put("/api/research/papers/tail-width/argument", {
        value: edited("No room"),
        expectedFingerprint: fp,
      });
      expect(status).toBe(500);
      expect(body.detail).toContain("as it was");
    } finally {
      chmodSync(paperDir(), 0o755);
    }
    expect(readFileSync(join(paperDir(), "argument.json"), "utf8")).toBe(bytes);
    expect(readdirSync(paperDir()).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });

  test("a cross-site request is rejected before it reaches the write (the route is guarded)", async () => {
    const fp = await fingerprintOf();
    const bytes = readFileSync(join(paperDir(), "argument.json"), "utf8");
    const { status } = await put(
      "/api/research/papers/tail-width/argument",
      { value: edited("Evil"), expectedFingerprint: fp },
      { Origin: "http://evil.example" }
    );
    expect(status).toBe(403);
    expect(readFileSync(join(paperDir(), "argument.json"), "utf8")).toBe(bytes);
  });

  test("malformed bodies are 400", async () => {
    const res = await app.request("/api/research/papers/tail-width/argument", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: "{nope",
    });
    expect(res.status).toBe(400);
    expect(
      (await put("/api/research/papers/tail-width/argument", { value: CLEAN_PAPER })).status
    ).toBe(400);
    expect(
      (
        await put("/api/research/papers/tail-width/argument", {
          value: CLEAN_PAPER,
          expectedFingerprint: "abc",
        })
      ).status
    ).toBe(400);
  });
});

describe("GET /api/research/file?paper=", () => {
  const open = (path: string, paper = "tail-width") =>
    get(`/api/research/file?paper=${encodeURIComponent(paper)}&path=${encodeURIComponent(path)}`);

  test("opens a project file the Paper's graph names, and nothing it does not", async () => {
    const named = await open("analysis/out/v2_profile_t1.csv");
    expect(named.status).toBe(200);
    expect(named.body.text).toContain("bin_kpc");
    // a file the graph does not name stays closed
    writeFileSync(join(root, "analysis", "other.csv"), "x");
    expect((await open("analysis/other.csv")).status).toBe(403);
  });

  test("the data directory, a dot name and a symbolic link are refused even when the graph names them", async () => {
    const named = (source: string) => ({
      ...CLEAN_PAPER,
      arguments: CLEAN_PAPER.arguments.map((a) =>
        a.id === "r-width" ? { ...a, grounds: [...a.grounds, { text: "x", source }] } : a
      ),
    });
    writeFileSync(join(dataDir, "secret.txt"), "TOKEN");
    writeFileSync(join(root, ".env"), "SECRET");
    mkdirSync(join(root, "analysis"), { recursive: true });
    symlinkSync(join(dataDir, "secret.txt"), join(root, "analysis", "link.txt"));
    for (const path of ["data/secret.txt", ".env", "analysis/link.txt"]) {
      writeFileSync(join(paperDir(), "argument.json"), JSON.stringify(named(path)));
      const { status, body } = await open(path);
      expect([403, 404]).toContain(status);
      expect(JSON.stringify(body)).not.toContain("TOKEN");
      expect(JSON.stringify(body)).not.toContain("SECRET");
    }
  });

  test("a Paper whose graph cannot be taken names nothing: only proposals/ opens", async () => {
    expect((await open("analysis/out/v2_profile_t1.csv", "schema-bad")).status).toBe(403);
    expect((await open("proposals/tail-widths/table.md", "schema-bad")).status).toBe(200);
  });

  test("paper goes alone and must be a Paper name", async () => {
    expect((await get("/api/research/file?paper=..%2Fx&path=a")).status).toBe(400);
    expect(
      (await get("/api/research/file?paper=tail-width&proposal=tail-widths&round=1&path=a")).status
    ).toBe(400);
  });
});

describe("the watcher", () => {
  test("names the Paper whose graph, paper.md or Version changed, and is quiet otherwise", async () => {
    const seen: string[][] = [];
    watcher = startWatcher({
      dataDir,
      statusDir: statusDirFor(dataDir),
      intervalMs: 30,
      projectRoot: root,
      onLibraryChange: () => {},
      onPlansChange: () => {},
      onAnnotationsChange: () => {},
      onPapersChange: (names) => seen.push(names),
    });
    await new Promise((r) => setTimeout(r, 120));
    expect(seen).toEqual([]);
    writeFileSync(
      join(paperDir(), "argument.json"),
      `${JSON.stringify({ ...CLEAN_PAPER, paper: { ...CLEAN_PAPER.paper, title: "Agent edit" } })}\n`
    );
    await new Promise((r) => setTimeout(r, 200));
    expect(seen.flat()).toContain("tail-width");
    seen.length = 0;
    mkdirSync(join(paperDir(), "v2"));
    await new Promise((r) => setTimeout(r, 200));
    expect(seen.flat()).toContain("tail-width");
    seen.length = 0;
    // an unrelated file in a Paper's folder is not noticed
    writeFileSync(join(paperDir(), "scratch.txt"), "x");
    await new Promise((r) => setTimeout(r, 150));
    expect(seen).toEqual([]);
  });
});

describe("one Paper written in turns through the workbench's routes", () => {
  const TOKEN = "t".repeat(32);
  test("read, write, read again, write: the page's PUT and the operations (the CLI's path into a running workbench) agree on the fingerprint every time", async () => {
    const withOps = createApp({
      paths: libraryPaths(dataDir),
      statusDir: statusDirFor(dataDir),
      makeSources: () => stubSources(),
      pipelines: stubPipelines(),
      runner: new JobRunner({ dir: join(dataDir, "jobs") }),
      broadcast: () => {},
      projectRoot: root,
      researchSkillsDir: REPO_SCI_SKILLS,
      operations: { token: TOKEN },
    });
    const run = async (id: string, params: unknown) => {
      const res = await withOps.request("/api/operations/run", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ id, params }),
      });
      return (await res.json()) as Json;
    };
    const mdBefore = readFileSync(join(root, "papers", "tail-width", "paper.md"), "utf8");
    // the file on disk is the author's formatting, not our serialisation: the first write must still be judged by its bytes
    const read1 = await run("argument.read", { paper: "tail-width" });
    expect(read1.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    const up1 = await run("argument.update", {
      paper: "tail-width",
      expectedFingerprint: read1.fingerprint,
      id: "e-main",
      patch: { sentence: "First." },
    });
    expect(up1).toMatchObject({ ok: true, status: "ok" });
    const read2 = await run("argument.read", { paper: "tail-width" });
    expect(read2.fingerprint).toBe(up1.fingerprint);
    const page = await withOps.request("/api/research/papers/tail-width");
    expect(((await page.json()) as Json).argument.fingerprint).toBe(up1.fingerprint);
    const up2 = await run("argument.update", {
      paper: "tail-width",
      expectedFingerprint: read2.fingerprint,
      id: "e-main",
      patch: { sentence: "Second." },
    });
    expect(up2).toMatchObject({ ok: true, status: "ok" });
    // the page's PUT on the fingerprint the operation returned, then an operation on the page's
    const file = JSON.parse(
      readFileSync(join(root, "papers", "tail-width", "argument.json"), "utf8")
    );
    file.paper.title = "Retitled";
    const putRes = await withOps.request("/api/research/papers/tail-width/argument", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: file, expectedFingerprint: up2.fingerprint }),
    });
    const saved = (await putRes.json()) as Json;
    expect(saved).toMatchObject({ ok: true, status: "saved" });
    const up3 = await run("argument.update", {
      paper: "tail-width",
      expectedFingerprint: saved.fingerprint,
      id: "e-main",
      patch: { sentence: "Third." },
    });
    expect(up3).toMatchObject({ ok: true, status: "ok" });
    // a stale fingerprint is still refused, with the current one named
    const stale = await run("argument.update", {
      paper: "tail-width",
      expectedFingerprint: read1.fingerprint,
      id: "e-main",
      patch: { sentence: "Stale." },
    });
    expect(stale).toMatchObject({
      ok: false,
      status: "conflict",
      currentFingerprint: up3.fingerprint,
    });
    expect(readFileSync(join(root, "papers", "tail-width", "paper.md"), "utf8")).toBe(mdBefore);
  });
});

describe("DELETE /api/research/papers/:name/argument (the page's Clear)", () => {
  const del = async (name: string, fp: string | null) => {
    const res = await app.request(
      `/api/research/papers/${name}/argument${fp === null ? "" : `?expected_fingerprint=${fp}`}`,
      { method: "DELETE" }
    );
    return { status: res.status, body: (await res.json()) as Json };
  };
  const arg = (name = "tail-width") => join(root, "papers", name, "argument.json");
  const fpOf = async () =>
    ((await get("/api/research/papers/tail-width")).body as Json).argument.fingerprint as string;

  test("removes argument.json only, on the fingerprint read; a stale one, none, a bad name or a broken file remove nothing", async () => {
    const rest = ["paper.md", "v1/outline.md"].map((f) =>
      readFileSync(join(root, "papers", "tail-width", f), "utf8")
    );
    expect((await del("tail-width", null)).status).toBe(400);
    expect((await del("not-there", "0".repeat(64))).status).toBe(404);
    const stale = await del("tail-width", "0".repeat(64));
    expect(stale).toMatchObject({ status: 409, body: { status: "conflict" } });
    expect(existsSync(arg())).toBe(true);
    const broken = await del("schema-bad", "0".repeat(64));
    expect(broken).toMatchObject({ status: 409, body: { status: "refused" } });
    expect(existsSync(arg("schema-bad"))).toBe(true);
    const done = await del("tail-width", await fpOf());
    expect(done).toMatchObject({ status: 200, body: { ok: true, status: "cleared" } });
    expect(existsSync(arg())).toBe(false);
    expect(
      ["paper.md", "v1/outline.md"].map((f) =>
        readFileSync(join(root, "papers", "tail-width", f), "utf8")
      )
    ).toEqual(rest);
    // nothing to remove now: a conflict, not a success
    expect(await del("tail-width", "1".repeat(64))).toMatchObject({ status: 409 });
  });
});

describe("POST /api/research/papers/:name/outline-impact (ticket 22)", () => {
  const post = async (name: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(`/api/research/papers/${name}/outline-impact`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Json };
  };
  beforeEach(() => writeFileSync(join(paperDir(), "v1", "outline.md"), VERSION_OUTLINE));

  test("counts the entries that list the cards, answers in the contract's shape, and writes nothing", async () => {
    const before = snapshot();
    const { status, body } = await post("tail-width", { ids: ["e-main", "r-width"] });
    expect(status).toBe(200);
    expect(OutlineImpactSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      state: "exact",
      count: 3,
      versions: [{ version: "v1", count: 3 }],
      entries: [
        { version: "v1", id: "intro.stake", section: "Introduction", cards: ["e-main"] },
        { version: "v1", id: "results.width", section: "Results", cards: ["r-width"] },
        { version: "v1", id: "conclusions.main", cards: ["e-main"] },
      ],
    });
    expect(snapshot()).toEqual(before);
  });

  test("a Paper that does not exist is 404 not_found like on every other Paper route, never a count", async () => {
    const { status, body } = await post("no-such-paper", { ids: ["e-main"] });
    expect(status).toBe(404);
    expect(body).toMatchObject({ ok: false, status: "not_found" });
    expect(body).not.toHaveProperty("count");
    expect(body).not.toHaveProperty("state");
  });

  test.skipIf(process.getuid?.() === 0)(
    "a Paper whose folder cannot be listed is not known, never zero",
    async () => {
      chmodSync(join(root, "papers", "tail-width"), 0o311);
      try {
        const { status, body } = await post("tail-width", { ids: ["e-main"] });
        expect(status).toBe(200);
        expect(body).toMatchObject({ state: "unknown" });
        expect(body).not.toHaveProperty("count");
      } finally {
        chmodSync(join(root, "papers", "tail-width"), 0o755);
      }
    }
  );

  test("an id has no length limit of its own (upstream has none): a long id is counted, not refused", async () => {
    const long = `r-${"x".repeat(5000)}`;
    const { status, body } = await post("tail-width", { ids: [long, "e-main"] });
    expect(status).toBe(200);
    expect(body).toMatchObject({ state: "exact", count: 2 });
  });

  test("a bad name, a body that is not { ids: [strings] }, too many ids and a cross-site request are refused", async () => {
    expect((await post(".hidden", { ids: [] })).status).toBe(400);
    expect((await post("tail-width", "{nope")).status).toBe(400);
    expect((await post("tail-width", { ids: "e-main" })).status).toBe(400);
    expect((await post("tail-width", { ids: [1] })).status).toBe(400);
    expect(
      (await post("tail-width", { ids: Array(PAPER_LIMITS.maxImpactIds + 1).fill("x") })).status
    ).toBe(400);
    expect(
      (await post("tail-width", { ids: ["e-main"] }, { Origin: "http://evil.example" })).status
    ).toBe(403);
  });

  test("the page's count and the confirmation card's are the same number from the same start (clear and replace)", async () => {
    const queue = new ExternalRequestQueue({ onChanged: () => {} });
    const runtime = {
      research: { projectRoot: root, dataDir, researchSkillsDir: REPO_SCI_SKILLS },
      confirm: queue,
    } as unknown as OperationRuntime;
    const read = (await runCatalogOperation(
      runtime,
      "argument.read" as never,
      { paper: "tail-width" } as never,
      {}
    )) as Json;
    const one = (id: string) => ({
      id,
      kind: id.startsWith("e-") ? "end" : "native",
      title: `Title ${id}`,
      claim: `Claim ${id}.`,
      grounds: [{ text: "a ground" }],
      warrant: "a warrant",
      warrant_implicit: false,
      backing: "",
      qualifier: "",
      rebuttal: "",
      sources: [],
      cites: [],
      ...(id.startsWith("e-")
        ? { rank: "main", sentence: "One sentence.", reader: "Readers." }
        : {}),
    });
    const replacement = {
      arguments: [one("n-law"), one("n-new"), one("e-top")],
      edges: [
        { from: "n-law", to: "e-top", role: "grounds" },
        { from: "n-new", to: "e-top", role: "grounds" },
      ],
    };
    for (const [action, graph, gone] of [
      ["clear", undefined, ["e-main", "e-side", "n-law", "r-width"]],
      ["replace", replacement, ["e-main", "e-side", "r-width"]],
    ] as const) {
      const waiting = runCatalogOperation(
        runtime,
        `argument.${action}` as never,
        {
          paper: "tail-width",
          expectedFingerprint: read.fingerprint,
          ...(graph ? { graph } : {}),
        } as never,
        {}
      );
      let request = queue.list()[0];
      for (let i = 0; i < 200 && !request; i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        request = queue.list()[0];
      }
      const card = request?.card as Json;
      const page = (await post("tail-width", { ids: gone })).body;
      expect(card.outline.count).toBe(page.count);
      expect(card.outline.state).toBe(page.state);
      expect(card.outline.versions).toEqual(page.versions);
      expect(card.outline.unread).toEqual(page.unread);
      expect(card.outline.count).toBe(3);
      if (request) await queue.decide(request.id, "deny");
      await waiting;
    }
  });
});
