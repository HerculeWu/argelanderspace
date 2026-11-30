/**
 * The Version routes (sci-skills-alignment ticket 15): the listing, one Version, a Version's PDF and the bundled `paper.mjs`
 * findings. Synthetic Project with a hand-made `versioned` Paper (`papers-fixture.ts`). Every test is a READ: the one that
 * matters most compares every byte under `papers/` and the data directory's file list before and after.
 */
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  PaperVersionCheckSchema,
  PaperVersionReadSchema,
  PaperVersionsResultSchema,
} from "@argelanderspace/contracts";
import { libraryPaths } from "@argelanderspace/core";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { statusDirFor } from "../src/deps.js";
import { JobRunner } from "../src/jobs.js";
import { versionRun } from "../src/paper-version-operations.js";
import { makeDataDir, stubPipelines, stubSources } from "./helpers.js";
import { miniPdf, writePapers, writeVersionedPaper } from "./papers-fixture.js";
import { writeSampleProject } from "./research-fixture.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

let dataDir: string;
let root: string;
let app: Hono;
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
  writePapers(root);
  writeVersionedPaper(root);
  app = build();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// biome-ignore lint/suspicious/noExplicitAny: the answers are checked against the contract's schemas
type Json = any;
const get = async (path: string) => {
  const res = await app.request(path);
  return { status: res.status, res, body: (await res.json()) as Json };
};

/** Every file below `dir`: path, mtime and bytes (hex) — "nothing changed" is compared on this. */
function tree(dir: string): string {
  const out: string[] = [];
  const walk = (d: string, rel: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      // `lstat` and `readlink`: a link swapped for another, or removed, must show (a followed link would hide it)
      const stat = lstatSync(p, { throwIfNoEntry: false });
      if (!stat) continue;
      if (stat.isSymbolicLink()) out.push(`${rel}${name} -> ${readlinkSync(p)}`);
      else if (stat.isDirectory()) {
        out.push(`${rel}${name}/ ${stat.mtimeMs}`);
        walk(p, `${rel}${name}/`);
      } else if (stat.isFile())
        out.push(`${rel}${name} ${stat.mtimeMs} ${readFileSync(p).toString("hex")}`);
      else out.push(`${rel}${name} special`);
    }
  };
  walk(dir, "");
  return out.join("\n");
}
const names = (dir: string): string[] => {
  const out: string[] = [];
  const walk = (d: string, rel: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      out.push(`${rel}${e.name}`);
      if (e.isDirectory()) walk(join(d, e.name), `${rel}${e.name}/`);
    }
  };
  walk(dir, "");
  return out.sort();
};

const BASE = "/api/research/papers/versioned";

describe("GET …/versions", () => {
  test("lists each Version with what it holds, and final", async () => {
    const { status, res, body } = await get(`${BASE}/versions`);
    expect(status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const parsed = PaperVersionsResultSchema.parse(body);
    if (!parsed.ok) throw new Error("list");
    expect(parsed.versions.map((v) => v.name)).toEqual(["v1", "v2", "v3"]);
    expect(parsed.versions[0]?.files["REFEREE.md"].state).toBe("present");
    expect(parsed.versions[0]?.pdfs.map((p) => p.path)).toEqual(["build/main.pdf"]);
    expect(parsed.versions[1]?.pdfs).toEqual([]);
    expect(parsed.final?.pdfs.map((p) => p.path)).toEqual(["main.pdf"]);
  });

  test("a Paper that is not there is 404, a bad name 400", async () => {
    expect((await get("/api/research/papers/nope/versions")).status).toBe(404);
    expect((await get("/api/research/papers/..%2Fx/versions")).status).toBe(400);
  });
});

describe("GET …/versions/:version", () => {
  test("gives the six files, the parsed outline and the referee's classification", async () => {
    const { status, body } = await get(`${BASE}/versions/v1`);
    expect(status).toBe(200);
    const parsed = PaperVersionReadSchema.parse(body);
    if (!parsed.ok) throw new Error("read");
    expect(parsed.files["REPORT.md"].state).toBe("ok");
    expect(parsed.outline?.entries.map((e) => e.id)).toEqual([
      "intro.stake",
      "results.width",
      "results.aside",
      "conclusions.main",
    ]);
    expect(parsed.outline?.entries[3]?.cards.map((c) => c.id)).toEqual(["e-main", "r-ghost"]);
    expect(parsed.referee?.state).toBe("parsed");
    const v2 = PaperVersionReadSchema.parse((await get(`${BASE}/versions/v2`)).body);
    expect(v2.ok && v2.referee).toMatchObject({ state: "unparsed" });
  });

  test("a bad file is its category, not absence and not content", async () => {
    const v3 = PaperVersionReadSchema.parse((await get(`${BASE}/versions/v3`)).body);
    if (!v3.ok) throw new Error("read");
    expect(v3.files["REVIEW.md"]).toEqual({ state: "problem", problem: { kind: "not_utf8" } });
    expect(v3.files["REPORT.md"].state).toBe("ok");
    expect(v3.files["REFEREE.md"]).toEqual({ state: "absent" });
  });

  test("a Version that is a link is reported and not entered; names that are not Versions are 400; a missing Version 404", async () => {
    const outside = join(root, "elsewhere");
    mkdirSync(outside);
    writeFileSync(join(outside, "REPORT.md"), "outside content\n");
    symlinkSync(outside, join(root, "papers", "versioned", "v7"));
    const { body } = await get(`${BASE}/versions/v7`);
    expect(JSON.stringify(body)).not.toContain("outside content");
    expect(PaperVersionReadSchema.parse(body)).toMatchObject({
      ok: true,
      problem: { kind: "symbolic_link" },
    });
    expect((await get(`${BASE}/versions/vx`)).status).toBe(400);
    expect((await get(`${BASE}/versions/v99`)).status).toBe(404);
  });
});

describe("GET …/versions/:version/pdf", () => {
  test("gives the PDF's bytes as a download, never inline", async () => {
    const res = await app.request(`${BASE}/versions/v1/pdf?file=build%2Fmain.pdf`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-disposition")).toContain("attachment");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(Buffer.from(await res.arrayBuffer()).equals(miniPdf(3, "Version one"))).toBe(true);
  });

  test("refuses a path that is not a PDF of the Version, a link and a missing file", async () => {
    expect((await app.request(`${BASE}/versions/v1/pdf?file=..%2Fv2%2Fmain.pdf`)).status).toBe(400);
    expect((await app.request(`${BASE}/versions/v1/pdf?file=outline.md`)).status).toBe(400);
    expect((await app.request(`${BASE}/versions/v1/pdf`)).status).toBe(400);
    expect((await app.request(`${BASE}/versions/v1/pdf?file=missing.pdf`)).status).toBe(404);
    symlinkSync(
      join(root, "papers", "versioned", "final", "main.pdf"),
      join(root, "papers", "versioned", "v2", "link.pdf")
    );
    expect((await app.request(`${BASE}/versions/v2/pdf?file=link.pdf`)).status).toBe(500);
  });
});

describe("GET …/versions/:version/check", () => {
  test("runs the bundled lint-outline and check and never shows a failure as a pass", async () => {
    const { status, body } = await get(`${BASE}/versions/v1/check`);
    expect(status).toBe(200);
    const parsed = PaperVersionCheckSchema.parse(body);
    if (!parsed.ok) throw new Error("check");
    expect(parsed.runs.map((r) => r.command)).toEqual(["lint-outline", "check"]);
    // paper.md names no **Library** and the Version has no sections/: the scripts report that in their own lines
    for (const run of parsed.runs) {
      expect(run.state).toBe("findings");
      expect(run.lines.length).toBeGreaterThan(0);
      expect(run.lines.join("\n")).not.toContain(root);
    }
  });

  test("a Version without outline.md is not linted (not_run, not a pass); final is only checked", async () => {
    const v3 = PaperVersionCheckSchema.parse((await get(`${BASE}/versions/v3/check`)).body);
    if (!v3.ok) throw new Error("check");
    expect(v3.runs[0]).toMatchObject({ command: "lint-outline", state: "not_run" });
    const final = PaperVersionCheckSchema.parse((await get(`${BASE}/versions/final/check`)).body);
    if (!final.ok) throw new Error("check");
    expect(final.runs.map((r) => r.command)).toEqual(["check"]);
  });

  test("a host without the bundled scripts says so (503), it does not answer with a pass", async () => {
    app = build(null);
    const { status, body } = await get(`${BASE}/versions/v1/check`);
    expect(status).toBe(503);
    expect(PaperVersionCheckSchema.parse(body)).toMatchObject({ ok: false, status: "unavailable" });
  });
});

describe("the check reads outline.md the way the reading does", () => {
  const outlinePath = (v: string) => join(root, "papers", "versioned", v, "outline.md");
  const lint = async (v: string) => {
    const parsed = PaperVersionCheckSchema.parse((await get(`${BASE}/versions/${v}/check`)).body);
    if (!parsed.ok) throw new Error("check");
    return parsed.runs[0];
  };
  test("a symbolic link is not given to the script and is said to be a link, not 'no outline.md'", async () => {
    writeFileSync(join(root, "outside.md"), "# x\n");
    symlinkSync(join(root, "outside.md"), outlinePath("v3"));
    const run = await lint("v3");
    expect(run).toMatchObject({ command: "lint-outline", state: "not_run" });
    expect(run?.note).toContain("symbolic link");
    expect(run?.note).not.toContain("There is no outline.md");
    expect(run?.note).not.toContain(root);
  });
  test("a file with several hard links is not given to the script either (the reading refuses it)", async () => {
    linkSync(outlinePath("v1"), outlinePath("v3"));
    const run = await lint("v3");
    expect(run).toMatchObject({ state: "not_run" });
    expect(run?.note).toContain("several hard links");
    expect(run?.note).not.toContain(root);
    const read = PaperVersionReadSchema.parse((await get(`${BASE}/versions/v3`)).body);
    if (!read.ok) throw new Error("read");
    expect(read.files["outline.md"]).toMatchObject({ state: "problem" });
  });
  test("a folder named outline.md is not a regular file", async () => {
    mkdirSync(outlinePath("v3"));
    const run = await lint("v3");
    expect(run).toMatchObject({ state: "not_run" });
    expect(run?.note).toContain("not a regular file");
  });
  test.skipIf(typeof process.getuid === "function" && process.getuid() === 0)(
    "a system error is reported with its code, not as absence",
    async () => {
      mkdirSync(join(root, "papers", "versioned", "v4"));
      writeFileSync(outlinePath("v4"), "# x\n");
      chmodSync(join(root, "papers", "versioned", "v4"), 0o000);
      try {
        const run = await lint("v4");
        expect(run).toMatchObject({ state: "not_run" });
        expect(run?.note).toContain("EACCES");
        expect(run?.note).not.toContain("There is no outline.md");
      } finally {
        chmodSync(join(root, "papers", "versioned", "v4"), 0o755);
      }
    }
  );
  test("a plain absence is still said to be an absence", async () => {
    expect((await lint("v3"))?.note).toContain("no outline.md");
  });
});

describe("a finding is an error: line", () => {
  const ran = (stderr: string) =>
    ({
      ok: true,
      status: "failed",
      stdout: "",
      stderr,
      stdoutTruncated: false,
      stderrTruncated: false,
    }) as never;
  test("with only error: lines every line is a finding; with other lines too, the note says which are not", () => {
    const only = versionRun("check", ran("error: a\nerror: b\n"), []);
    expect(only.state).toBe("findings");
    expect(only.note).toContain("each is a problem");
    const mixed = versionRun("check", ran("error: a\nnote: something else\n"), []);
    expect(mixed.state).toBe("findings");
    expect(mixed.note).not.toContain("each is a problem");
    expect(mixed.note).toContain("not counted as findings");
  });
});

describe("a script that is refused says so without the Project's path", () => {
  test("the runner's detail loses the Project's absolute path", () => {
    const run = versionRun(
      "check",
      {
        ok: false,
        status: "rejected",
        detail: `cannot start ${root}/papers/versioned/v1: no`,
      } as never,
      [`${root}/`]
    );
    expect(run.state).toBe("not_run");
    expect(run.note).toContain("papers/versioned/v1");
    expect(run.note).not.toContain(root);
  });
});

describe("a pathological text does not hold the workbench up", () => {
  test("the Version is answered within the time limit with the counts not given, while another request is answered at once", async () => {
    const sections = join(root, "papers", "versioned", "v1", "sections");
    mkdirSync(sections, { recursive: true });
    writeFileSync(join(sections, "a.tex"), `% outline: results.width\n${"\\cite[".repeat(80_000)}`);
    const t0 = performance.now();
    const slow = get(`${BASE}/versions/v1`);
    // the event loop is free: a request made meanwhile is answered without waiting for the counts
    await new Promise((r) => setTimeout(r, 100));
    const t1 = performance.now();
    const other = await get(`${BASE}/versions`);
    const otherMs = performance.now() - t1;
    const { status, body } = await slow;
    const slowMs = performance.now() - t0;
    expect(other.status).toBe(200);
    expect(otherMs).toBeLessThan(1500);
    expect(status).toBe(200);
    expect(PaperVersionReadSchema.safeParse(body).success).toBe(true);
    expect(body.text).toMatchObject({ state: "incomplete", cause: "too_slow" });
    // the rest of the Version is there as ever
    expect(body.files["REPORT.md"].state).toBe("ok");
    expect(body.outline.entries.length).toBeGreaterThan(0);
    expect(slowMs).toBeLessThan(6000);
  });
});

describe("one status code per kind of failure", () => {
  test("a Version name that is not one is bad_version (400) on every route, the PDF route included", async () => {
    for (const path of ["", "/check", "/pdf?file=main.pdf"]) {
      const { status, body } = await get(`${BASE}/versions/v1.bak${path}`);
      expect(status, path).toBe(400);
      expect(body.status, path).toBe("bad_version");
    }
  });
  test("a Paper whose name differs from another only by case is name_collision (409) on every route, the PDF route included", async () => {
    for (const path of [
      "/versions",
      "/versions/v1",
      "/versions/v1/check",
      "/versions/v1/pdf?file=build%2Fmain.pdf",
    ]) {
      const { status, body } = await get(`/api/research/papers/VERSIONED${path}`);
      expect(status, path).toBe(409);
      expect(body.status, path).toBe("name_collision");
    }
  });
});

describe("reading is read only", () => {
  test("no request changes a byte or a time under papers/, adds a file to the Project root or to the data directory", async () => {
    const papersBefore = tree(join(root, "papers"));
    const dataBefore = names(dataDir);
    const rootBefore = readdirSync(root).sort();
    for (const path of [
      `${BASE}/versions`,
      `${BASE}/versions/v1`,
      `${BASE}/versions/v2`,
      `${BASE}/versions/v3`,
      `${BASE}/versions/final`,
      `${BASE}/versions/v1/check`,
      `${BASE}/versions/v2/check`,
      `${BASE}/versions/final/check`,
      `${BASE}/versions/v1/pdf?file=build%2Fmain.pdf`,
      `${BASE}/versions/final/pdf?file=main.pdf`,
      `${BASE}/versions/v1/pdf?file=nope.pdf`,
    ])
      await app.request(path);
    expect(tree(join(root, "papers"))).toBe(papersBefore);
    expect(names(dataDir)).toEqual(dataBefore);
    expect(readdirSync(root).sort()).toEqual(rootBefore);
  });

  test("opening a Version's PDF creates no Doc, annotation file or reading position", async () => {
    const before = names(dataDir);
    await app.request(`${BASE}/versions/v1/pdf?file=build%2Fmain.pdf`);
    const after = names(dataDir);
    expect(after).toEqual(before);
    // and no name that looks like a Doc, a sidecar or a position appeared (the lists are equal, so none can have)
    expect(after.filter((n) => /annot|reading|position|\.pdf$|docs?\//i.test(n))).toEqual([]);
  });
});
