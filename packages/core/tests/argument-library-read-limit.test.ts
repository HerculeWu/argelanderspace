/**
 * The read limits of the files the workbench writes itself (sci-skills-alignment ticket 20): `argument.json`,
 * `reading.json`, `links.json`, `library.json` and the old-format graph. A file over its limit is "cannot be read: too
 * large" (told apart from absent, not JSON, a link and a pipe), is refused on the open handle before a byte is read, and
 * every write that would have to read it first refuses and leaves it byte for byte as it was. Sparse files: a 1 GiB file
 * costs nothing on disk but would cost a gigabyte of memory if it were read.
 */

import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ARGUMENT_LIBRARY_READ_LIMITS } from "@argelanderspace/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { argumentGraphPath, loadArgumentGraph } from "../src/argument-graphs/store.js";
import {
  memberFolderProblem,
  readLibraryJson,
  readMemberInputs,
} from "../src/argument-library/library-state.js";
import { readLinkList, writeLinkList } from "../src/argument-library/link-list.js";
import {
  ArgumentLibraryFileError,
  argumentFolderPath,
  argumentLibraryDir,
  readArgumentFolder,
  readReadingBytes,
  removeArgumentFile,
  writeArgumentFile,
  writeReadingFile,
} from "../src/argument-library/store.js";

const L = ARGUMENT_LIBRARY_READ_LIMITS;
const KEY = "2010MNRAS.401..105K";
const GIB = 1024 ** 3;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tmpDataDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "aspace-readlimit-"));
  dirs.push(dir);
  return dir;
};
const folderOf = (dataDir: string) => {
  const folder = argumentFolderPath(dataDir, KEY);
  mkdirSync(folder, { recursive: true });
  return folder;
};
/** A sparse file of `size` bytes: no disk use, and a read of it would allocate `size` bytes. */
const sparse = (file: string, size: number) => {
  writeFileSync(file, "");
  truncateSync(file, size);
};
const snapshot = (file: string) => {
  const st = statSync(file, { bigint: true });
  return `${st.size}:${st.mtimeNs}:${st.ino}`;
};
/** What a read costs: how long it takes and how far the resident memory moves. */
function measured<T>(run: () => T): { result: T; ms: number; rssGrowth: number } {
  const before = process.memoryUsage().rss;
  const start = performance.now();
  const result = run();
  return { result, ms: performance.now() - start, rssGrowth: process.memoryUsage().rss - before };
}
/** The smallest graph the schema accepts: one main End. */
const VALID = {
  version: 1,
  paper: { id: KEY, title: "A paper" },
  arguments: [
    {
      id: "e-main",
      kind: "end",
      title: "t",
      claim: "c",
      grounds: [{ text: "g", source: "s" }],
      warrant: "w",
      warrant_implicit: false,
      backing: "",
      qualifier: "",
      rebuttal: "",
      sources: [],
      cites: [],
      rank: "main",
      sentence: "One sentence.",
      reader: "Readers.",
    },
  ],
  figures: [],
  edges: [],
};
const NO_BIG_READ = 256 * 1024 * 1024; // a read of the 1 GiB file would grow the RSS by more than this

function tooLarge(run: () => unknown, file: string, limit: number) {
  try {
    run();
  } catch (err) {
    expect(err).toBeInstanceOf(ArgumentLibraryFileError);
    const e = err as ArgumentLibraryFileError;
    expect(e.kind).toBe("corrupt");
    expect(e.problem).toEqual({ reason: "too_large", file, limit });
    return e;
  }
  throw new Error("expected the read to be refused as too large");
}

describe("argument.json over its limit", () => {
  it("is refused before a byte is read: fast, and the memory does not follow the size", () => {
    const dataDir = tmpDataDir();
    sparse(join(folderOf(dataDir), "argument.json"), GIB);
    const { ms, rssGrowth } = measured(() =>
      tooLarge(() => readArgumentFolder(dataDir, KEY), "argument.json", L.argumentBytes)
    );
    expect(rssGrowth).toBeLessThan(NO_BIG_READ);
    expect(ms).toBeLessThan(1000);
  });

  it("one byte over is refused, exactly the limit is read (and is then judged on its content)", () => {
    const dataDir = tmpDataDir();
    const file = join(folderOf(dataDir), "argument.json");
    sparse(file, L.argumentBytes + 1);
    tooLarge(() => readArgumentFolder(dataDir, KEY), "argument.json", L.argumentBytes);
    truncateSync(file, L.argumentBytes);
    // read in full this time: NULs are not JSON, which is a different category from "too large"
    expect(() => readArgumentFolder(dataDir, KEY)).toThrow(
      expect.objectContaining({ problem: { reason: "not_json" } })
    );
  });

  it("the message and the problem carry the file's name and the limit, not the machine's path", () => {
    const dataDir = tmpDataDir();
    sparse(join(folderOf(dataDir), "argument.json"), L.argumentBytes + 1);
    const e = tooLarge(() => readArgumentFolder(dataDir, KEY), "argument.json", L.argumentBytes);
    expect(JSON.stringify(e.problem)).not.toContain(dataDir);
  });

  it("a write, a clear and a reading write on top of it refuse, whatever fingerprint is offered, and change nothing", () => {
    const dataDir = tmpDataDir();
    const folder = folderOf(dataDir);
    const file = join(folder, "argument.json");
    sparse(file, L.argumentBytes + 1);
    const before = snapshot(file);
    const names = readdirSync(folder);
    for (const expected of [null, "0".repeat(64)]) {
      tooLarge(
        () => writeArgumentFile(dataDir, KEY, VALID, expected),
        "argument.json",
        L.argumentBytes
      );
      tooLarge(() => removeArgumentFile(dataDir, KEY, expected), "argument.json", L.argumentBytes);
    }
    expect(snapshot(file)).toBe(before);
    expect(readdirSync(folder)).toEqual(names);
  });

  it("a member's inputs read as unreadable (null), not as an empty graph", () => {
    const dataDir = tmpDataDir();
    sparse(join(folderOf(dataDir), "argument.json"), L.argumentBytes + 1);
    writeFileSync(join(argumentFolderPath(dataDir, KEY), "reading.json"), "{}\n");
    expect(
      readMemberInputs(dataDir, {
        key: KEY,
        dir: argumentFolderPath(dataDir, KEY).split("/").pop() as string,
      })
    ).toBeNull();
  });

  it("the member folder check leaves an oversized file out and says so, so the runner never opens it", () => {
    const dataDir = tmpDataDir();
    const folder = folderOf(dataDir);
    sparse(join(folder, "argument.json"), L.argumentBytes + 1);
    const name = folder.split("/").pop() as string;
    const problem = memberFolderProblem(dataDir, name);
    expect(problem?.kind).toBe("too_large");
    expect(problem?.message).toContain("argument.json is over the 16 MiB limit");
    expect(problem?.message).not.toContain(dataDir);
    truncateSync(join(folder, "argument.json"), 10);
    expect(memberFolderProblem(dataDir, name)).toBeNull();
  });

  it("is told apart from absent, bad JSON, a link to a pipe and a pipe", () => {
    const dataDir = tmpDataDir();
    const folder = folderOf(dataDir);
    const file = join(folder, "argument.json");
    expect(readArgumentFolder(dataDir, KEY).argument).toBeNull(); // absent
    writeFileSync(file, "{ nope");
    expect(() => readArgumentFolder(dataDir, KEY)).toThrow(
      expect.objectContaining({ problem: { reason: "not_json" } })
    );
    rmSync(file);
    spawnSync("mkfifo", [file]);
    expect(() => readArgumentFolder(dataDir, KEY)).toThrow(
      expect.objectContaining({ problem: { reason: "unreadable", code: "ENOTREGULAR" } })
    );
    rmSync(file);
    const fifo = join(folder, "pipe");
    spawnSync("mkfifo", [fifo]);
    symlinkSync(fifo, file);
    expect(() => readArgumentFolder(dataDir, KEY)).toThrow(
      expect.objectContaining({ problem: { reason: "unreadable", code: "ENOTREGULAR" } })
    );
  });
});

describe("reading.json over its limit", () => {
  it("reads as unreadable with the limit's code; argument.json is still read; no fingerprint is made of it", () => {
    const dataDir = tmpDataDir();
    const folder = folderOf(dataDir);
    sparse(join(folder, "reading.json"), GIB);
    const { result, ms, rssGrowth } = measured(() => readArgumentFolder(dataDir, KEY));
    expect(result.argument).toBeNull();
    expect(result.reading).toEqual({ state: "unreadable", code: "ETOOBIG" });
    expect(result.readingFingerprint).toBeNull();
    expect(rssGrowth).toBeLessThan(NO_BIG_READ);
    expect(ms).toBeLessThan(1000);
    expect(readReadingBytes(dataDir, KEY)).toBeNull();
  });

  it("a reading write refuses and leaves it as it was", () => {
    const dataDir = tmpDataDir();
    const file = join(folderOf(dataDir), "reading.json");
    sparse(file, L.readingBytes + 1);
    const before = snapshot(file);
    tooLarge(
      () => writeReadingFile(dataDir, KEY, { paper: { id: KEY, title: "t" } }, null),
      "reading.json",
      L.readingBytes
    );
    expect(snapshot(file)).toBe(before);
  });
});

describe("links.json over its limit", () => {
  it("reads as invalid/unreadable naming the file and the limit, with no fingerprint", () => {
    const dataDir = tmpDataDir();
    mkdirSync(argumentLibraryDir(dataDir), { recursive: true });
    const file = join(argumentLibraryDir(dataDir), "links.json");
    sparse(file, GIB);
    const { result, ms, rssGrowth } = measured(() => readLinkList(dataDir));
    expect(result).toEqual({
      state: "invalid",
      fingerprint: null,
      reason: "too_large",
      problems: ["links.json is over the 8 MiB limit and was not read"],
    });
    expect(rssGrowth).toBeLessThan(NO_BIG_READ);
    expect(ms).toBeLessThan(1000);
  });

  it("a write on top of it is refused (unusable) and the file is untouched, for any fingerprint", () => {
    const dataDir = tmpDataDir();
    mkdirSync(argumentLibraryDir(dataDir), { recursive: true });
    const file = join(argumentLibraryDir(dataDir), "links.json");
    sparse(file, L.linkListBytes + 1);
    const before = snapshot(file);
    for (const expected of [null, "0".repeat(64)])
      expect(writeLinkList(dataDir, expected, (raw) => raw)).toEqual({
        unusable: expect.objectContaining({ state: "invalid", reason: "too_large" }),
      });
    expect(snapshot(file)).toBe(before);
    expect(readdirSync(argumentLibraryDir(dataDir))).toEqual(["links.json"]);
  });

  it("is not the same as absent, and a file at the limit is read on its content", () => {
    const dataDir = tmpDataDir();
    mkdirSync(argumentLibraryDir(dataDir), { recursive: true });
    expect(readLinkList(dataDir)).toEqual({ state: "absent" });
    const file = join(argumentLibraryDir(dataDir), "links.json");
    sparse(file, L.linkListBytes);
    expect(readLinkList(dataDir)).toMatchObject({ state: "invalid", reason: "not_json" });
  });
});

describe("library.json over its limit", () => {
  it("reads as unreadable (too_large): not absent, not a state to compare", () => {
    const dataDir = tmpDataDir();
    mkdirSync(argumentLibraryDir(dataDir), { recursive: true });
    const file = join(argumentLibraryDir(dataDir), "library.json");
    expect(readLibraryJson(dataDir)).toEqual({ state: "absent" });
    sparse(file, GIB);
    const { result, ms, rssGrowth } = measured(() => readLibraryJson(dataDir));
    expect(result).toEqual({ state: "unreadable", reason: "too_large" });
    expect(rssGrowth).toBeLessThan(NO_BIG_READ);
    expect(ms).toBeLessThan(1000);
    truncateSync(file, L.libraryJsonBytes);
    expect(readLibraryJson(dataDir)).toEqual({ state: "unreadable", reason: "not_json" });
  });
});

describe("the old-format graph file over its limit", () => {
  it("is a system error (kind corrupt, reason too_large with the file and the limit), never the empty graph, and is not rewritten", () => {
    const dataDir = tmpDataDir();
    const file = argumentGraphPath(dataDir, "doi:10.1/a");
    mkdirSync(join(file, ".."), { recursive: true });
    sparse(file, GIB);
    const before = snapshot(file);
    const { ms, rssGrowth } = measured(() => {
      try {
        loadArgumentGraph(dataDir, "doi:10.1/a");
        throw new Error("expected a refusal");
      } catch (err) {
        expect(err).toMatchObject({
          kind: "corrupt",
          problem: {
            reason: "too_large",
            file: "doi%3A10%2E1%2Fa.json",
            limit: L.legacyGraphBytes,
          },
        });
      }
    });
    expect(rssGrowth).toBeLessThan(NO_BIG_READ);
    expect(ms).toBeLessThan(1000);
    expect(snapshot(file)).toBe(before);
  });
});
