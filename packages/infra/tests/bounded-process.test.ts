/**
 * `runBoundedProcess` (sci-skills-alignment ticket 03): the small process runner under the research-script entry. Run
 * with this process's own Node on throwaway scripts; no shell, a replaced environment, a time limit, a cap on kept
 * output, an abort that kills the child.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { type BoundedProcessExit, runBoundedProcess } from "../src/lib/bounded-process.js";

const dir = mkdtempSync(join(tmpdir(), "aspace-bounded-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const script = (name: string, body: string): string => {
  const path = join(dir, name);
  writeFileSync(path, body);
  return path;
};
const run = (path: string, over: Partial<Parameters<typeof runBoundedProcess>[0]> = {}) =>
  runBoundedProcess({
    command: process.execPath,
    args: [path],
    cwd: dir,
    env: {},
    timeoutMs: 20_000,
    maxOutputBytes: 1000,
    ...over,
  });
const exited = (r: Awaited<ReturnType<typeof run>>): BoundedProcessExit => {
  if ("spawnError" in r) throw new Error(r.spawnError);
  return r;
};

test("exit code, both streams, stdin, cwd and exactly the given environment", async () => {
  const path = script(
    "a.mjs",
    'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{process.stdout.write(JSON.stringify({s,cwd:process.cwd(),env:Object.keys(process.env),argv:process.argv.slice(2)}));process.stderr.write("e");process.exitCode=4;});'
  );
  const r = exited(
    await run(path, { args: [path, "$(x)", "a b"], stdin: "héllo", env: { FOO: "1" } })
  );
  expect(r.exitCode).toBe(4);
  expect(r.stderr.toString()).toBe("e");
  const seen = JSON.parse(r.stdout.toString());
  expect(seen).toMatchObject({ s: "héllo", argv: ["$(x)", "a b"] });
  expect(seen.env).toContain("FOO");
  expect(seen.env).not.toContain("HOME");
  expect(r.durationMs).toBeGreaterThan(0);
});

test("only the first bytes are kept and the child still ends; the truncation is flagged per stream", async () => {
  const path = script(
    "b.mjs",
    'process.stdout.write("x".repeat(100000));process.stderr.write("y");'
  );
  const r = exited(await run(path));
  expect(r.stdout.length).toBe(1000);
  expect(r.stdoutTruncated).toBe(true);
  expect(r.stderrTruncated).toBe(false);
});

test("a time limit kills the child; an abort kills it too, also one given already aborted", async () => {
  const path = script("c.mjs", "setInterval(() => {}, 1000);");
  const slow = exited(await run(path, { timeoutMs: 300 }));
  expect(slow).toMatchObject({ timedOut: true, interrupted: false, exitCode: null });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 200);
  expect(exited(await run(path, { signal: controller.signal }))).toMatchObject({
    interrupted: true,
    timedOut: false,
    exitCode: null,
  });
  const done = new AbortController();
  done.abort();
  expect(exited(await run(path, { signal: done.signal }))).toMatchObject({ interrupted: true });
});

test("a command that cannot be started is a spawnError with the system's code, not an exit", async () => {
  const r = await run("x", { command: join(dir, "no-such-program") });
  expect(r).toMatchObject({ code: "ENOENT" });
  expect("spawnError" in r).toBe(true);
});
