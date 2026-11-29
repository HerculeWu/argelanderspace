/**
 * The Project file route against a link planted at the last moment, and against a second name of a data-directory file
 * (sci-skills-alignment ticket 12, second review). The read is `O_NOFOLLOW`, asked of the handle, and the path is checked to
 * still name the file that was opened; a hard-linked file is not opened.
 */
import { spawn } from "node:child_process";
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readProjectText } from "../src/research/file.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "file-race-"));
  mkdirSync(join(root, "data"));
  mkdirSync(join(root, "proposals/p"), { recursive: true });
  writeFileSync(join(root, "data/secret.json"), "SECRET: token\n");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const read = (path: string) => readProjectText(root, path, { forbidden: [join(root, "data")] });

describe("a second name of a data-directory file", () => {
  it("a hard link inside proposals/ is not opened, and says why", () => {
    linkSync(join(root, "data/secret.json"), join(root, "proposals/p/notes.txt"));
    const answer = read("proposals/p/notes.txt");
    expect(answer).toMatchObject({ ok: false, status: "not_allowed" });
    if (!answer.ok) expect(answer.detail).toContain("hard links");
    expect(JSON.stringify(answer)).not.toContain("SECRET");
  });

  it("an ordinary file with one name is still read", () => {
    writeFileSync(join(root, "proposals/p/notes.txt"), "plain\n");
    expect(read("proposals/p/notes.txt")).toMatchObject({ ok: true, text: "plain\n" });
  });

  it("a symbolic link in the last place is refused without being followed", () => {
    writeFileSync(join(root, "proposals/p/real.txt"), "x\n");
    symlinkSync(join(root, "proposals/p/real.txt"), join(root, "proposals/p/l.txt"));
    expect(read("proposals/p/l.txt")).toMatchObject({
      ok: false,
      problem: { kind: "symbolic_link" },
    });
  });
});

/** A child process that swaps `x.txt` between a link to the secret and a decoy as fast as it can, for `ms`. */
function swapper(dir: string, target: string, ms: number): Promise<void> {
  const script = `
    const fs = require("node:fs"); const path = require("node:path");
    process.chdir(${JSON.stringify(dir)});
    const end = Date.now() + ${ms};
    while (Date.now() < end) {
      try { fs.symlinkSync(${JSON.stringify(target)}, "l.tmp"); } catch {}
      fs.renameSync("l.tmp", "x.txt");
      fs.writeFileSync("f.tmp", "DECOY\\n");
      fs.renameSync("f.tmp", "x.txt");
    }`;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["-e", script], { stdio: "ignore" });
    child.on("exit", () => resolve());
  });
}

describe("a swap between the check and the read", () => {
  it("never yields the secret (bounded run: 1.5 s of a link swapped in and out)", async () => {
    writeFileSync(join(root, "proposals/p/x.txt"), "DECOY\n");
    const swapping = swapper(join(root, "proposals/p"), join(root, "data/secret.json"), 1500);
    let reads = 0;
    let leaked = 0;
    const end = Date.now() + 1400;
    while (Date.now() < end) {
      const answer = read("proposals/p/x.txt");
      reads++;
      if (answer.ok && answer.text.includes("SECRET")) leaked++;
      // yield so the swapper gets its turns on a busy machine
      if (reads % 200 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    await swapping;
    expect(reads).toBeGreaterThan(50);
    expect(leaked).toBe(0);
  });

  it("a directory swapped for a link to a folder holding the secret is refused too", async () => {
    mkdirSync(join(root, "proposals/p/d"));
    writeFileSync(join(root, "proposals/p/d/x.txt"), "DECOY\n");
    mkdirSync(join(root, "data/d"));
    writeFileSync(join(root, "data/d/x.txt"), "SECRET: dir\n");
    const script = `
      const fs = require("node:fs");
      process.chdir(${JSON.stringify(join(root, "proposals/p"))});
      const end = Date.now() + 1500;
      while (Date.now() < end) {
        fs.renameSync("d", "d.real");
        fs.symlinkSync(${JSON.stringify(join(root, "data/d"))}, "d");
        fs.unlinkSync("d");
        fs.renameSync("d.real", "d");
      }`;
    const child = spawn(process.execPath, ["-e", script], { stdio: "ignore" });
    const exited = new Promise<void>((resolve) => child.on("exit", () => resolve()));
    let leaked = 0;
    let reads = 0;
    const end = Date.now() + 1400;
    while (Date.now() < end) {
      const answer = read("proposals/p/d/x.txt");
      reads++;
      if (answer.ok && answer.text.includes("SECRET")) leaked++;
      if (reads % 200 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    await exited;
    expect(leaked).toBe(0);
  });
});
