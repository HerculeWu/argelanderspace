/**
 * The CLI commands derived from the sci domain of the operation catalog (sci-skills-alignment ticket 03):
 * `argelanderspace sci run-script` and `sci run-script-write`. Registered from the catalog; bad parameters exit 2 before
 * anything runs; without a workbench the script runs in this command's process, in its working directory (the Project
 * folder), and with a running workbench the workbench runs it, in ITS Project folder. Both answer the same JSON and
 * the same exit codes. The scripts and the Project are synthetic (`packages/server/tests/sci-fixture.ts`); the CLI is
 * run from the repository's `packages/cli/dist`, which finds the pinned copy at `<repo>/sci-skills`.
 */
import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveGlobalDirsLeniently } from "@argelanderspace/infra";
import { createServer, newWorkbenchToken, registerWorkbench } from "@argelanderspace/server";
import { afterEach, expect, test } from "vitest";
import {
  LIBRARY,
  makeSciProject,
  REPO_SCI_SKILLS,
  type SciProject,
} from "../../server/tests/sci-fixture.js";

const PKG = fileURLToPath(new URL("..", import.meta.url));
const BIN = join(PKG, "dist", "bin.js");
const roots: string[] = [];
const closers: (() => unknown)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function setup() {
  const project: SciProject = makeSciProject();
  const home = mkdtempSync(join(tmpdir(), "aspace-cli-sci-home-"));
  const elsewhere = mkdtempSync(join(tmpdir(), "aspace-cli-sci-else-"));
  roots.push(project.root, home, elsewhere);
  const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, "xdg") };
  const run = (args: string[], cwd = project.root) =>
    new Promise<{ status: number; stdout: string; stderr: string }>((resolve) => {
      execFile(
        process.execPath,
        [BIN, ...args, "--data-dir", project.dataDir],
        { env, cwd, encoding: "utf8", timeout: 60_000 },
        (error, stdout, stderr) =>
          resolve({
            status: error === null ? 0 : ((error as { code?: number }).code ?? 1),
            stdout,
            stderr,
          })
      );
    });
  return { project, elsewhere, run };
}

const CHECK = [
  "sci",
  "run-script",
  "--script",
  "library",
  "--command",
  "check",
  "--args",
  '["papers/aa"]',
];

test("the sci operations are CLI commands with their options, and there is nothing for ads", async () => {
  const { run } = setup();
  const group = await run(["sci", "--help"]);
  expect(group.status).toBe(0);
  expect(group.stdout).toContain("run-script");
  expect(group.stdout).toContain("run-script-write");
  const help = await run(["sci", "run-script", "--help"]);
  for (const flag of ["--script", "--command", "--args", "--stdin", "--timeout-seconds", "--json"])
    expect(help.stdout).toContain(flag);
  expect(help.stdout).toContain("library|proposal|progress|paper-argument|paper");
  // the script names are the five; find-papers' ads is only named in the summary, as what to use instead
  expect(help.stdout).not.toMatch(/--script <[^>]*ads/);
});

test("bad parameters exit 2 with unsupported and run nothing", async () => {
  const { run, project } = setup();
  for (const args of [
    ["sci", "run-script"],
    ["sci", "run-script", "--script", "ads", "--command", "check"],
    ["sci", "run-script", "--script", "library", "--command", "rm"],
    ["sci", "run-script", "--script", "library", "--command", "merge"],
    ["sci", "run-script", "--script", "library", "--command", "check", "--args", "papers/aa"],
    ["sci", "run-script", "--script", "library", "--command", "check", "--timeout-seconds", "999"],
    ["sci", "run-script-write", "--script", "paper", "--command", "cites"],
    ["sci", "run-script-write", "--script", "library", "--command", "check"],
  ]) {
    const result = await run(args);
    expect(result.status, args.join(" ")).toBe(2);
    expect(JSON.parse(result.stdout), args.join(" ")).toMatchObject({
      ok: false,
      status: "unsupported",
    });
  }
  expect(existsSync(join(project.root, LIBRARY, "library.json"))).toBe(false);
});

test("without a workbench: a read in this process, a write in the Project folder, a refusal and a script's own failure as exit 1", async () => {
  const { run, project } = setup();
  const read = await run(CHECK);
  expect(read.status).toBe(0);
  expect(JSON.parse(read.stdout)).toEqual({
    ok: true,
    status: "ok",
    exitCode: 0,
    stdout: `ok ${join(project.root, "papers/aa")}\n`,
    stderr: "",
    stdoutTruncated: false,
    stderrTruncated: false,
  });
  const merged = await run([
    "sci",
    "run-script-write",
    "--script",
    "library",
    "--command",
    "merge",
    "--args",
    JSON.stringify([`${LIBRARY}/links.json`, `${LIBRARY}/library.json`]),
  ]);
  expect(merged.status).toBe(0);
  expect(JSON.parse(merged.stdout)).toMatchObject({ ok: true, exitCode: 0 });
  expect(existsSync(join(project.root, LIBRARY, "library.json"))).toBe(true);
  const refused = await run([
    "sci",
    "run-script",
    "--script",
    "library",
    "--command",
    "check",
    "--args",
    '["/etc"]',
  ]);
  expect(refused.status).toBe(1);
  expect(JSON.parse(refused.stdout)).toMatchObject({ ok: false, status: "rejected" });
  const failing = await run([
    "sci",
    "run-script",
    "--script",
    "library",
    "--command",
    "check",
    "--args",
    '["papers/none"]',
  ]);
  expect(failing.status).toBe(1);
  expect(JSON.parse(failing.stdout)).toMatchObject({
    ok: false,
    status: "failed",
    exitCode: 1,
    timedOut: false,
  });
  expect(failing.stderr).toBe("");
});

test("the working directory is the Project folder: from another folder the same relative path finds nothing", async () => {
  const { run, elsewhere } = setup();
  const result = await run(CHECK, elsewhere);
  expect(result.status).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, status: "failed" });
});

test("with a running workbench the workbench runs it, in its own Project folder, with the same answer and exit codes", async () => {
  const { run, project, elsewhere } = setup();
  const local = await run(CHECK);
  const operationToken = newWorkbenchToken();
  const srv = createServer({
    globalDirs: resolveGlobalDirsLeniently({}).dirs,
    dataDir: project.dataDir,
    projectRoot: project.root,
    researchSkillsDir: REPO_SCI_SKILLS,
    port: 0,
    heartbeatMs: 0,
    webDist: null,
    operationToken,
  });
  closers.push(() => srv.close());
  const port = await srv.ready();
  const registration = await registerWorkbench(project.dataDir, { port, token: operationToken });
  closers.push(() => registration.revoke());
  const routed = await run(CHECK);
  expect(routed.status).toBe(0);
  expect(routed.stdout).toBe(local.stdout);
  // proof that it was the workbench: its Project folder, not this command's folder, is where paths start
  const fromElsewhere = await run(CHECK, elsewhere);
  expect(fromElsewhere.status).toBe(0);
  expect(JSON.parse(fromElsewhere.stdout)).toMatchObject({
    ok: true,
    stdout: `ok ${join(project.root, "papers/aa")}\n`,
  });
  const merged = await run(
    [
      "sci",
      "run-script-write",
      "--script",
      "progress",
      "--command",
      "init",
      "--args",
      '["proposals/demo/round-1.json"]',
    ],
    elsewhere
  );
  expect(merged.status).toBe(0);
  expect(existsSync(join(project.root, "proposals/demo/round-1.progress.md"))).toBe(true);
  const refused = await run(
    ["sci", "run-script", "--script", "library", "--command", "check", "--args", '["/etc"]'],
    elsewhere
  );
  expect(refused.status).toBe(1);
  expect(JSON.parse(refused.stdout)).toMatchObject({ ok: false, status: "rejected" });
});

test.skipIf(process.platform === "win32")(
  "Ctrl-C or TERM to the command ends the script it started and answers interrupted",
  async () => {
    const { project } = setup();
    // `library check` reads <folder>/argument.json: a named pipe nobody writes makes it wait for ever
    const fifo = join(project.root, "papers", "blocked");
    mkdirSync(fifo, { recursive: true });
    execFileSync("mkfifo", [join(fifo, "argument.json")]);
    const env = { ...process.env, HOME: join(project.root, "home") };
    const child = spawn(
      process.execPath,
      [
        BIN,
        "sci",
        "run-script",
        "--script",
        "library",
        "--command",
        "check",
        "--args",
        '["papers/blocked"]',
        "--data-dir",
        project.dataDir,
      ],
      { env, cwd: project.root, stdio: ["ignore", "pipe", "pipe"] }
    );
    let stdout = "";
    child.stdout.on("data", (d) => (stdout += d));
    // the script is a child of the command. The command's cold start takes seconds under load, so
    // wait for the child to appear instead of a fixed delay (pgrep exits 1 while there is none)
    let kids: string[] = [];
    for (let i = 0; i < 250 && kids.length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 100));
      try {
        kids = execFileSync("pgrep", ["-P", String(child.pid)], { encoding: "utf8" })
          .trim()
          .split("\n");
      } catch {
        kids = [];
      }
    }
    // let the script reach its blocking read of the pipe
    await new Promise((r) => setTimeout(r, 300));
    expect(kids.length).toBe(1);
    child.kill("SIGTERM");
    const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
    expect(code).toBe(1);
    expect(JSON.parse(stdout)).toMatchObject({ ok: false, status: "interrupted", exitCode: null });
    // the script did not outlive the command
    await new Promise((r) => setTimeout(r, 300));
    expect(() => process.kill(Number(kids[0]), 0)).toThrow();
  }
);
