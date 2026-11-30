/**
 * The Project file route against a link planted at the last moment, and against a second name of a data-directory file
 * (sci-skills-alignment ticket 12, second review). The read is `O_NOFOLLOW`, asked of the handle, and the path is checked to
 * still name the file that was opened; a hard-linked file is not opened.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pinRoot, readProjectText, readTextUnderRoot } from "../src/research/file.js";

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
    expect(answer).toMatchObject({ ok: false, status: "multiple_links" });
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

describe("an editor's save (write a temporary file, rename it over) is not a link", () => {
  it("never reports symbolic_link for it: the file is read, or changed_while_reading after the retries", async () => {
    writeFileSync(join(root, "proposals/p/x.txt"), "one\n");
    const script = `
      const fs = require("node:fs");
      process.chdir(${JSON.stringify(join(root, "proposals/p"))});
      const end = Date.now() + 1500; let n = 0;
      while (Date.now() < end) { fs.writeFileSync("e.tmp", "v" + (n++) + "\\n"); fs.renameSync("e.tmp", "x.txt"); }`;
    const child = spawn(process.execPath, ["-e", script], { stdio: "ignore" });
    const done = new Promise<void>((resolve) => child.on("exit", () => resolve()));
    const kinds = new Map<string, number>();
    let reads = 0;
    const end = Date.now() + 1400;
    while (Date.now() < end) {
      const answer = read("proposals/p/x.txt");
      reads++;
      const kind = answer.ok ? "ok" : (answer.problem?.kind ?? answer.status);
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
      if (reads % 200 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    await done;
    expect(reads).toBeGreaterThan(50);
    expect([...kinds.keys()].filter((k) => k !== "ok" && k !== "changed_while_reading")).toEqual(
      []
    );
    expect(kinds.get("ok") ?? 0).toBeGreaterThan(0);
  });
});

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

// A middle folder EXCHANGED atomically (`renameat2(RENAME_EXCHANGE)`) with a link to the folder that holds the secret, as fast
// as a second process can. With `/proc` the kernel names the opened file and the swap cannot lead out; without it (macOS,
// Windows: `useProc: false` runs that path here) the walk's own checks stand, repeated before and after the open. Needs
// Linux and a `python3` with `ctypes` for the exchange.
const canExchange =
  process.platform === "linux" &&
  spawnSync("python3", ["-c", "import ctypes;ctypes.CDLL(None).renameat2"]).status === 0;

describe.skipIf(!canExchange)(
  "a folder in the middle exchanged with a link to the data folder",
  () => {
    const run = async (useProc: boolean) => {
      mkdirSync(join(root, "proposals/p/sub"));
      writeFileSync(join(root, "proposals/p/sub/x.txt"), "DECOY\n");
      mkdirSync(join(root, "data/sub"));
      writeFileSync(join(root, "data/sub/x.txt"), "SECRET: mid\n");
      symlinkSync(join(root, "data/sub"), join(root, "proposals/p/sublink"));
      const py = `
import ctypes, os, time
libc = ctypes.CDLL(None, use_errno=True)
os.chdir(${JSON.stringify(join(root, "proposals/p"))})
end = time.time() + 1.6
while time.time() < end:
    if libc.renameat2(-100, b"sub", -100, b"sublink", 2) != 0: break
`;
      const child = spawn("python3", ["-c", py], { stdio: "ignore" });
      const exited = new Promise<void>((resolve) => child.on("exit", () => resolve()));
      let reads = 0;
      let leaked = 0;
      const end = Date.now() + 1500;
      while (Date.now() < end) {
        const answer = readProjectText(root, "proposals/p/sub/x.txt", {
          forbidden: [join(root, "data")],
          useProc,
        });
        reads++;
        if (answer.ok && answer.text.includes("SECRET")) leaked++;
        if (reads % 200 === 0) await new Promise((r) => setTimeout(r, 0));
      }
      await exited;
      return { reads, leaked };
    };
    it("with /proc: never the secret", async () => {
      const { reads, leaked } = await run(true);
      expect(reads).toBeGreaterThan(50);
      expect(leaked).toBe(0);
    });
    it("without /proc (the macOS and Windows path): never the secret in a bounded run", async () => {
      const { reads, leaked } = await run(false);
      expect(reads).toBeGreaterThan(50);
      expect(leaked, `${leaked} of ${reads} reads returned the secret`).toBe(0);
    });
  }
);

// The ROOT itself exchanged (`renameat2(RENAME_EXCHANGE)`) with a link to the data directory: the guards looked at the
// Project folder, and the read must still be of that folder. Every check compares with the root as it was pinned, not with
// a fresh `realpath(root)` (which follows the swapped-in link and so agrees with whatever was opened).
describe.skipIf(!canExchange)("the root exchanged with a link to the data folder", () => {
  it("never the data directory's file, however the exchange lands (bounded run)", async () => {
    const proj = join(root, "proj");
    mkdirSync(join(proj, "proposals/p"), { recursive: true });
    writeFileSync(join(proj, "proposals/p/x.txt"), "DECOY\n");
    mkdirSync(join(root, "data/proposals/p"), { recursive: true });
    writeFileSync(join(root, "data/proposals/p/x.txt"), "SECRET: root\n");
    symlinkSync(join(root, "data"), join(root, "projlink"));
    const py = `
import ctypes, os, time
libc = ctypes.CDLL(None, use_errno=True)
os.chdir(${JSON.stringify(root)})
end = time.time() + 2.4
while time.time() < end:
    if libc.renameat2(-100, b"proj", -100, b"projlink", 2) != 0: break
`;
    const child = spawn("python3", ["-c", py], { stdio: "ignore" });
    const exited = new Promise<void>((resolve) => child.on("exit", () => resolve()));
    let reads = 0;
    let leaked = 0;
    const end = Date.now() + 2300;
    while (Date.now() < end) {
      const answer = readProjectText(proj, "proposals/p/x.txt", {
        forbidden: [join(root, "data")],
      });
      reads++;
      if (answer.ok && answer.text.includes("SECRET")) leaked++;
      if (reads % 200 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    await exited;
    expect(reads).toBeGreaterThan(50);
    expect(leaked, `${leaked} of ${reads} reads returned the data directory's file`).toBe(0);
  });

  it("a pinned root is compared by its real path and identity: the same name leading elsewhere is refused", () => {
    mkdirSync(join(root, "lib/shorts"), { recursive: true });
    writeFileSync(join(root, "lib/shorts/x.md"), "legit\n");
    mkdirSync(join(root, "ext/shorts"), { recursive: true });
    writeFileSync(join(root, "ext/shorts/x.md"), "EVIL\n");
    const pinned = pinRoot(join(root, "lib"), { noLink: true });
    expect(pinned).not.toBeNull();
    const opts = { maxBytes: 1000, pinned: pinned as NonNullable<typeof pinned> };
    expect(readTextUnderRoot(join(root, "lib"), ["shorts", "x.md"], opts)).toMatchObject({
      ok: true,
      text: "legit\n",
    });
    // `lib` becomes a link to `ext` (a swap landed after the pin): the path still opens a file, but not under the pin
    renameSync(join(root, "lib"), join(root, "lib.real"));
    symlinkSync(join(root, "ext"), join(root, "lib"));
    const answer = readTextUnderRoot(join(root, "lib"), ["shorts", "x.md"], opts);
    expect(JSON.stringify(answer)).not.toContain("EVIL");
    expect(answer.ok).toBe(false);
    expect(
      readTextUnderRoot(join(root, "lib"), ["shorts", "x.md"], { ...opts, useProc: false })
    ).toMatchObject({
      ok: false,
    });
    // a name that is a link is not pinnable as a real folder
    expect(pinRoot(join(root, "lib"), { noLink: true })).toBeNull();
  });
});
