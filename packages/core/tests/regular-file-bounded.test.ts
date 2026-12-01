/**
 * `readRegularFile` with a limit reads at most what it checked (sci-skills-alignment ticket 20, repair round): the read is
 * of the size the open handle reported, so a file that grows after the check is not read past it; a file that reports
 * size 0 (a `/proc` file) is read in bounded chunks and refused when it turns out over the limit.
 */
import { spawn } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readRegularFile } from "../src/regular-file.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "aspace-bounded-"));
  dirs.push(d);
  return d;
};

describe("readRegularFile with a limit", () => {
  it("reads the bytes of the size it checked, not what the file grew to after the check", () => {
    const file = join(tmp(), "f.bin");
    writeFileSync(file, Buffer.alloc(100, 1));
    const bytes = readRegularFile(file, 150, {
      // runs after the handle's size was taken and before any byte is read: the file grows past the limit meanwhile
      noFollow: { after: () => appendFileSync(file, Buffer.alloc(500, 2)) },
    });
    expect(bytes).not.toBeNull();
    expect(bytes?.length).toBe(100);
    expect(bytes?.every((b) => b === 1)).toBe(true);
  });

  it("a file over the limit is still refused before it is read", () => {
    const file = join(tmp(), "f.bin");
    writeFileSync(file, Buffer.alloc(101));
    expect(() => readRegularFile(file, 100)).toThrowError(/ETOOBIG|over the limit/);
  });

  it("a file that reports size 0 is read in bounded chunks: whole when within the limit, refused when over", () => {
    // /proc/self/status is a regular file whose size is 0 and whose content is a few KB
    const whole = readRegularFile("/proc/self/status", 1024 * 1024);
    expect(whole?.length).toBeGreaterThan(100);
    let code: string | undefined;
    try {
      readRegularFile("/proc/self/status", 10);
    } catch (err) {
      code = (err as NodeJS.ErrnoException).code;
    }
    expect(code).toBe("ETOOBIG");
  });

  it("another process appending while it is read never makes it return more than the limit", async () => {
    const file = join(tmp(), "grow.bin");
    const limit = 64 * 1024;
    writeFileSync(file, Buffer.alloc(limit - 1024, 3));
    const writer = spawn(
      process.execPath,
      [
        "-e",
        `const fs=require("fs");const f=process.argv[1];const end=Date.now()+1500;while(Date.now()<end){fs.appendFileSync(f,Buffer.alloc(997,4));}`,
        file,
      ],
      { stdio: "ignore" }
    );
    const exited = new Promise((r) => writer.on("exit", r));
    let longest = 0;
    let refused = 0;
    const end = Date.now() + 1200;
    while (Date.now() < end) {
      try {
        const bytes = readRegularFile(file, limit);
        longest = Math.max(longest, bytes?.length ?? 0);
      } catch (err) {
        expect((err as NodeJS.ErrnoException).code).toBe("ETOOBIG");
        refused += 1;
      }
    }
    await exited;
    expect(longest).toBeLessThanOrEqual(limit);
    expect(longest + refused).toBeGreaterThan(0);
  });
});
