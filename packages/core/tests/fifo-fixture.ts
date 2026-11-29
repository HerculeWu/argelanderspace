/**
 * A named pipe planted where a regular file should be, with a helper that opens its write end again and again and
 * writes `content` (a valid file of that kind) into it: a read that wrongly opens the pipe is released at once and sees
 * a perfectly good file, so a regression shows as a wrong answer or a replaced pipe, and never as a hung test process.
 * Code that behaves never opens it, so the helper just waits and is killed.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const helpers: ChildProcess[] = [];

export function plantFifo(path: string, content = ""): void {
  rmSync(path, { force: true, recursive: true });
  execFileSync("mkfifo", [path]);
  const source = join(mkdtempSync(join(tmpdir(), "aspace-fifo-src-")), "content");
  writeFileSync(source, content);
  const child = spawn("sh", ["-c", 'while :; do cat "$1" > "$0"; done', path, source], {
    stdio: "ignore",
  });
  helpers.push(child);
}

export function stopFifoHelpers(): void {
  for (const child of helpers.splice(0)) child.kill("SIGKILL");
}
