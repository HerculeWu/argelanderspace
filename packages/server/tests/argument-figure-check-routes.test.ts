/**
 * `GET /api/works/:id/argument/figure` and `GET .../argument/check` (sci-skills-alignment ticket 06 fix round): the figure
 * route serves one image of `figures/` and nothing else (no `..`, no absolute or encoded path, only image extensions, no
 * link followed at any level, no pipe, a size limit, a fixed Content-Type and a CSP that stops an SVG from running
 * anything) and tells a system error from "not found"; the check route answers what the `argument check` operation does and
 * tells a Work that is not there from a library that cannot be read.
 */
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { argumentFolderPath, libraryPaths } from "@argelanderspace/core";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { statusDirFor } from "../src/deps.js";
import { JobRunner } from "../src/jobs.js";
import { KNOWN_WORK_ID, makeDataDir, stubPipelines, stubSources } from "./helpers.js";

const KEY = "huisjes2025";
let dataDir: string;
let root: string;
let app: Hono;
let folder: string;

beforeEach(() => {
  dataDir = makeDataDir();
  root = dirname(dataDir);
  app = createApp({
    paths: libraryPaths(dataDir),
    statusDir: statusDirFor(dataDir),
    projectRoot: root,
    makeSources: () => stubSources(),
    pipelines: stubPipelines(),
    runner: new JobRunner({ dir: join(dataDir, "jobs") }),
  });
  folder = argumentFolderPath(dataDir, KEY);
  mkdirSync(join(folder, "figures"), { recursive: true });
});
afterEach(() => {
  try {
    chmodSync(join(folder, "figures"), 0o755);
  } catch {
    /* gone */
  }
  rmSync(root, { recursive: true, force: true });
});

const figure = (file: string, workId = KNOWN_WORK_ID) =>
  app.request(
    `/api/works/${encodeURIComponent(workId)}/argument/figure?file=${encodeURIComponent(file)}`
  );
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

describe("figure", () => {
  test("serves an image of figures/ with its own type, no sniffing, and a CSP that sandboxes it", async () => {
    writeFileSync(join(folder, "figures", "f.png"), PNG);
    writeFileSync(join(folder, "figures", "g.SVG"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const res = await figure("figures/f.png");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(Buffer.from(await res.arrayBuffer()).equals(PNG)).toBe(true);
    const svg = await figure("figures/g.SVG");
    expect(svg.headers.get("Content-Type")).toBe("image/svg+xml");
    expect(svg.headers.get("Content-Security-Policy")).toContain("sandbox");
    expect(svg.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
  });

  test.each([
    ["a parent segment", "figures/../argument.json"],
    ["a bare parent", "figures/.."],
    ["an encoded parent", "figures/%2e%2e/argument.json"],
    ["a backslash", "figures\\f.png"],
    ["an absolute path", "/etc/passwd"],
    ["an absolute path under figures", "figures//etc/hosts.png"],
    ["a nested path", "figures/sub/f.png"],
    ["not under figures/", "f.png"],
    ["a NUL byte", "figures/f.png\0.txt"],
    ["a data file", "figures/notes.json"],
    ["no extension", "figures/f"],
    ["a double extension that ends in a non-image", "figures/f.png.txt"],
    ["nothing", ""],
  ])("refuses %s (404) even when the target exists", async (_label, file) => {
    writeFileSync(join(folder, "figures", "f.png"), PNG);
    writeFileSync(join(folder, "figures", "notes.json"), "{}");
    writeFileSync(join(folder, "argument.json"), "{}");
    expect((await figure(file)).status).toBe(404);
  });

  test("a missing file, a directory with an image name and an unknown Work are 404", async () => {
    expect((await figure("figures/none.png")).status).toBe(404);
    mkdirSync(join(folder, "figures", "dir.png"));
    expect((await figure("figures/dir.png")).status).toBe(404);
    expect((await figure("figures/f.png", "arxiv:0000.00000")).status).toBe(404);
  });

  test("a link is never followed: a file link, a link at figures/, a link at the paper's folder", async () => {
    const outside = join(root, "outside.png");
    writeFileSync(outside, PNG);
    symlinkSync(outside, join(folder, "figures", "link.png"));
    expect((await figure("figures/link.png")).status).toBe(404);
    // figures/ itself is a link to a folder elsewhere
    const elsewhere = join(root, "elsewhere");
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, "f.png"), PNG);
    rmSync(join(folder, "figures"), { recursive: true });
    symlinkSync(elsewhere, join(folder, "figures"));
    expect((await figure("figures/f.png")).status).toBe(404);
    // the paper's folder is a link
    rmSync(folder, { recursive: true });
    mkdirSync(join(elsewhere, "figures"), { recursive: true });
    writeFileSync(join(elsewhere, "figures", "f.png"), PNG);
    symlinkSync(elsewhere, folder);
    expect((await figure("figures/f.png")).status).toBe(404);
  });

  test("a pipe is not read (no hang) and is not served", async () => {
    const fifo = join(folder, "figures", "pipe.png");
    execFileSync("mkfifo", [fifo]);
    expect((await figure("figures/pipe.png")).status).toBe(404);
    expect(existsSync(fifo)).toBe(true);
  });

  test("a file over the limit is refused (413) without being read", async () => {
    const big = join(folder, "figures", "big.png");
    writeFileSync(big, "");
    truncateSync(big, 25 * 1024 * 1024 + 1);
    expect((await figure("figures/big.png")).status).toBe(413);
  });

  test.skipIf(process.getuid?.() === 0)(
    "a system error (no permission to read) is a 500, not a 404",
    async () => {
      const f = join(folder, "figures", "locked.png");
      writeFileSync(f, PNG);
      chmodSync(f, 0o000);
      expect((await figure("figures/locked.png")).status).toBe(500);
      chmodSync(f, 0o644);
    }
  );
});

describe("check", () => {
  const check = (workId = KNOWN_WORK_ID) =>
    app.request(`/api/works/${encodeURIComponent(workId)}/argument/check`);

  test("an unknown Work is 404; nothing is cached", async () => {
    const res = await check("arxiv:0000.00000");
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  test("a Work without an argument file answers a finding that says so and the graph rules did not run", async () => {
    const res = await check();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      findings: { message: string }[];
      graphRules: string;
      fingerprint: string;
      note: string;
    };
    expect(body.findings.map((f) => f.message)).toEqual(["this Work has no argument.json yet"]);
    expect(body.graphRules).toBe("not_run");
    expect(body.fingerprint).toBe("none");
    expect(body.note).toContain("no argument file");
  });

  test("a damaged argument file is not 'no findings': it is a failure the page can tell", async () => {
    writeFileSync(join(folder, "argument.json"), "{ not json");
    const res = await check();
    expect(res.status).toBe(500);
    expect(existsSync(join(folder, "argument.json"))).toBe(true);
  });
});
