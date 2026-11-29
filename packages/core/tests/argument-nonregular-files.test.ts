/**
 * Files that are not regular files (a named pipe, a socket, a directory) where `argument.json`, `reading.json` or an
 * old-format graph should be (sci-skills alignment ticket 05, second review round). A synchronous read of a pipe blocks
 * the whole process, so none of them is opened for reading: each is "cannot be read" (`unreadable`, never "absent"), so
 * no write replaces it, and the entry stays where it was. Also the temporary file of a write: a random name taken with
 * `wx`, so a link planted under the old fixed name is never written through.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SharedArgumentFile } from "@argelanderspace/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { argumentGraphPath, loadArgumentGraph } from "../src/argument-graphs/store.js";
import {
  ArgumentLibraryFileError,
  argumentFolderPath,
  readArgumentFolder,
  readLegacyArgumentGraph,
  removeArgumentFile,
  writeArgumentFile,
  writeReadingFile,
} from "../src/argument-library/store.js";
import { plantFifo, stopFifoHelpers } from "./fifo-fixture.js";

const KEY = "2010MNRAS.401..105K";
const WORK = "arxiv:2603.03522";
const FILE = {
  version: 1,
  paper: { id: KEY, title: "A paper" },
  arguments: [
    {
      id: "e-main",
      kind: "end",
      title: "t",
      claim: "c",
      grounds: [{ text: "g" }],
      warrant: "w",
      warrant_implicit: false,
      backing: "",
      qualifier: "",
      rebuttal: "",
      sources: [],
      cites: [],
      rank: "main",
      sentence: "s",
      reader: "r",
    },
  ],
  figures: [],
  edges: [],
} as unknown as SharedArgumentFile;
const READING = { paper: { title: "A paper" } };

const tmp: string[] = [];
const servers: ReturnType<typeof createServer>[] = [];
const dataDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "aspace-nonreg-"));
  tmp.push(dir);
  return dir;
};
afterEach(() => {
  stopFifoHelpers();
  for (const s of servers.splice(0)) s.close();
  for (const dir of tmp.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const problemOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
};
const isFifo = (path: string) => lstatSync(path).isFIFO();

describe("argument.json is a named pipe", () => {
  const setup = () => {
    const dir = dataDir();
    const folder = argumentFolderPath(dir, KEY);
    mkdirSync(folder, { recursive: true });
    const file = join(folder, "argument.json");
    plantFifo(file, JSON.stringify(FILE));
    return { dir, file };
  };

  it("reading it is a system error (unreadable), not an empty graph, and the pipe is not opened", () => {
    const { dir } = setup();
    const error = problemOf(() => readArgumentFolder(dir, KEY));
    expect(error).toBeInstanceOf(ArgumentLibraryFileError);
    expect((error as ArgumentLibraryFileError).problem).toEqual({
      reason: "unreadable",
      code: "ENOTREGULAR",
    });
  });

  it("a write, with any fingerprint, throws and leaves the pipe; a clear throws and leaves it", () => {
    const { dir, file } = setup();
    for (const expected of [null, "0".repeat(64)]) {
      expect(problemOf(() => writeArgumentFile(dir, KEY, FILE, expected))).toBeInstanceOf(
        ArgumentLibraryFileError
      );
      expect(problemOf(() => removeArgumentFile(dir, KEY, expected))).toBeInstanceOf(
        ArgumentLibraryFileError
      );
    }
    expect(isFifo(file)).toBe(true);
    expect(readdirSync(argumentFolderPath(dir, KEY))).toEqual(["argument.json"]);
  });
});

describe("reading.json is a named pipe", () => {
  const setup = () => {
    const dir = dataDir();
    const folder = argumentFolderPath(dir, KEY);
    mkdirSync(folder, { recursive: true });
    const file = join(folder, "reading.json");
    plantFifo(file, JSON.stringify(READING));
    return { dir, file };
  };

  it("is reported unreadable with no fingerprint; the argument file beside it still reads", () => {
    const { dir } = setup();
    expect(writeArgumentFile(dir, KEY, FILE, null)).toHaveProperty("saved");
    const state = readArgumentFolder(dir, KEY);
    expect(state.reading).toEqual({ state: "unreadable", code: "ENOTREGULAR" });
    expect(state.readingFingerprint).toBeNull();
    expect(state.argument).not.toBeNull();
  });

  it("a write_reading throws and leaves the pipe in place", () => {
    const { dir, file } = setup();
    for (const expected of [null, "0".repeat(64)])
      expect(problemOf(() => writeReadingFile(dir, KEY, READING, expected))).toBeInstanceOf(
        ArgumentLibraryFileError
      );
    expect(isFifo(file)).toBe(true);
  });
});

describe("the old-format graph file is a named pipe", () => {
  it("loadArgumentGraph and readLegacyArgumentGraph throw the old store's unreadable error", () => {
    const dir = dataDir();
    const file = argumentGraphPath(dir, WORK);
    mkdirSync(join(file, ".."), { recursive: true });
    plantFifo(
      file,
      JSON.stringify({ version: 1, rev: 1, work_id: WORK, arguments: [], edges: [] })
    );
    for (const read of [
      () => loadArgumentGraph(dir, WORK),
      () => readLegacyArgumentGraph(dir, WORK),
    ]) {
      const error = problemOf(read) as { name?: string; problem?: unknown };
      expect(error.name).toBe("ArgumentGraphFileError");
      expect(error.problem).toEqual({ reason: "unreadable", code: "ENOTREGULAR" });
    }
    expect(isFifo(file)).toBe(true);
  });
});

describe("a socket or a directory in the place of a file is refused the same way, without blocking", () => {
  it("socket as argument.json and as reading.json", async () => {
    const dir = dataDir();
    const folder = argumentFolderPath(dir, KEY);
    mkdirSync(folder, { recursive: true });
    for (const name of ["argument.json", "reading.json"]) {
      const server = createServer();
      servers.push(server);
      await new Promise<void>((resolve) => server.listen(join(folder, name), resolve));
    }
    expect(
      (problemOf(() => readArgumentFolder(dir, KEY)) as ArgumentLibraryFileError).problem
    ).toEqual({
      reason: "unreadable",
      code: "ENOTREGULAR",
    });
    rmSync(join(folder, "argument.json"));
    const state = readArgumentFolder(dir, KEY);
    expect(state.reading).toEqual({ state: "unreadable", code: "ENOTREGULAR" });
  });

  it("directory as argument.json is EISDIR", () => {
    const dir = dataDir();
    mkdirSync(join(argumentFolderPath(dir, KEY), "argument.json"), { recursive: true });
    expect(
      (problemOf(() => readArgumentFolder(dir, KEY)) as ArgumentLibraryFileError).problem
    ).toEqual({
      reason: "unreadable",
      code: "EISDIR",
    });
  });

  it("a link to a pipe is refused like the pipe; a link to a regular file still reads", () => {
    const dir = dataDir();
    const folder = argumentFolderPath(dir, KEY);
    mkdirSync(folder, { recursive: true });
    const target = join(dir, "somewhere.json");
    plantFifo(target, JSON.stringify(FILE));
    symlinkSync(target, join(folder, "argument.json"));
    expect(
      (problemOf(() => readArgumentFolder(dir, KEY)) as ArgumentLibraryFileError).problem
    ).toMatchObject({
      reason: "unreadable",
    });
    expect(isFifo(target)).toBe(true);
    rmSync(join(folder, "argument.json"));
    writeFileSync(target.replace("somewhere", "plain"), `${JSON.stringify(FILE)}\n`);
    symlinkSync(target.replace("somewhere", "plain"), join(folder, "argument.json"));
    expect(readArgumentFolder(dir, KEY).argument).not.toBeNull();
  });
});

describe("the temporary file of a write is exclusive: a planted link under the old name is never followed", () => {
  it.each([
    ["argument.json", (dir: string) => writeArgumentFile(dir, KEY, FILE, null)],
    ["reading.json", (dir: string) => writeReadingFile(dir, KEY, READING, null)],
  ])("%s", (name, write) => {
    const dir = dataDir();
    const folder = argumentFolderPath(dir, KEY);
    mkdirSync(folder, { recursive: true });
    const outside = join(dir, "outside.txt");
    writeFileSync(outside, "precious\n");
    symlinkSync(outside, join(folder, `${name}.tmp`));
    expect(write(dir)).toHaveProperty("saved");
    expect(readFileSync(outside, "utf8")).toBe("precious\n");
    expect(lstatSync(join(folder, `${name}.tmp`)).isSymbolicLink()).toBe(true);
    expect(lstatSync(join(folder, name)).isFile()).toBe(true);
    // no temporary file of the write itself is left behind
    expect(
      readdirSync(folder)
        .filter((n) => n.endsWith(".tmp"))
        .sort()
    ).toEqual([`${name}.tmp`]);
    expect(existsSync(outside)).toBe(true);
  });
});
