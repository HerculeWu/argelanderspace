/**
 * What the argument operations (sci-skills alignment ticket 05) need of the argument library store beyond the file
 * itself: removing `argument.json` on a fingerprint (a "clear": an empty graph is no valid file) and writing `reading.json`
 * on its own fingerprint, with the same guarantees as the argument file's write.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SharedArgumentFile } from "@argelanderspace/contracts";
import { afterEach, describe, expect, it } from "vitest";
import {
  ArgumentLibraryFileError,
  argumentFingerprint,
  argumentFolderPath,
  readArgumentFolder,
  removeArgumentFile,
  serializeArgumentFile,
  writeArgumentFile,
  writeReadingFile,
} from "../src/argument-library/store.js";

const tmpDirs: string[] = [];
const tmpDataDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "aspace-arglib-ops-"));
  tmpDirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const KEY = "2010MNRAS.401..105K";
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
const READING = {
  paper: { title: "A paper", year: 2020 },
  audit: [{ cards: ["e-main"], note: "A note." }],
};

describe("removeArgumentFile", () => {
  it("removes argument.json on the fingerprint that was read and leaves reading.json, figures and the folder", () => {
    const dir = tmpDataDir();
    const written = writeArgumentFile(dir, KEY, FILE, null);
    expect(written).toHaveProperty("saved");
    const folder = argumentFolderPath(dir, KEY);
    writeFileSync(join(folder, "reading.json"), "{}\n");
    mkdirSync(join(folder, "figures"));
    const fp = (written as { saved: { fingerprint: string } }).saved.fingerprint;
    expect(removeArgumentFile(dir, KEY, fp)).toEqual({ removed: { fingerprint: fp } });
    expect(existsSync(join(folder, "argument.json"))).toBe(false);
    expect(existsSync(join(folder, "reading.json"))).toBe(true);
    expect(statSync(join(folder, "figures")).isDirectory()).toBe(true);
    expect(readArgumentFolder(dir, KEY).argument).toBeNull();
  });

  it("a different fingerprint is a conflict that removes nothing; no file and no expectation is nothing to do", () => {
    const dir = tmpDataDir();
    expect(removeArgumentFile(dir, KEY, null)).toEqual({ absent: true });
    expect(removeArgumentFile(dir, KEY, "f".repeat(64))).toEqual({
      conflict: { fingerprint: null },
    });
    writeArgumentFile(dir, KEY, FILE, null);
    const at = join(argumentFolderPath(dir, KEY), "argument.json");
    const before = readFileSync(at, "utf8");
    expect(removeArgumentFile(dir, KEY, "f".repeat(64))).toEqual({
      conflict: { fingerprint: argumentFingerprint(before) },
    });
    expect(removeArgumentFile(dir, KEY, null)).toEqual({
      conflict: { fingerprint: argumentFingerprint(before) },
    });
    expect(readFileSync(at, "utf8")).toBe(before);
  });

  it("a file that cannot be used is never removed, whatever fingerprint is offered", () => {
    const dir = tmpDataDir();
    const folder = argumentFolderPath(dir, KEY);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "argument.json"), "{ broken");
    expect(() => removeArgumentFile(dir, KEY, argumentFingerprint("{ broken"))).toThrow(
      ArgumentLibraryFileError
    );
    expect(() => removeArgumentFile(dir, KEY, null)).toThrow(ArgumentLibraryFileError);
    expect(readFileSync(join(folder, "argument.json"), "utf8")).toBe("{ broken");
  });
});

describe("writeReadingFile", () => {
  it("writes the canonical text, answers the fingerprint, and the folder read reports it", () => {
    const dir = tmpDataDir();
    const out = writeReadingFile(dir, KEY, READING, null);
    const text = serializeArgumentFile(READING);
    expect(out).toEqual({ saved: { fingerprint: argumentFingerprint(text) } });
    expect(readFileSync(join(argumentFolderPath(dir, KEY), "reading.json"), "utf8")).toBe(text);
    const state = readArgumentFolder(dir, KEY);
    expect(state.readingFingerprint).toBe(argumentFingerprint(text));
    expect(state.reading).toEqual({ state: "ok", reading: READING });
    expect(state.argument).toBeNull();
  });

  it("an equal value is not written; a stale or missing fingerprint is a conflict that writes nothing", () => {
    const dir = tmpDataDir();
    writeReadingFile(dir, KEY, READING, null);
    const at = join(argumentFolderPath(dir, KEY), "reading.json");
    const fp = argumentFingerprint(readFileSync(at, "utf8"));
    const mtime = statSync(at).mtimeMs;
    expect(writeReadingFile(dir, KEY, READING, fp)).toEqual({ unchanged: { fingerprint: fp } });
    expect(statSync(at).mtimeMs).toBe(mtime);
    const other = { ...READING, paper: { title: "Another" } };
    expect(writeReadingFile(dir, KEY, other, null)).toEqual({ conflict: { fingerprint: fp } });
    expect(writeReadingFile(dir, KEY, other, "e".repeat(64))).toEqual({
      conflict: { fingerprint: fp },
    });
    expect(readFileSync(at, "utf8")).toBe(serializeArgumentFile(READING));
    expect(writeReadingFile(dir, KEY, other, fp)).toHaveProperty("saved");
  });

  it("a value that is not a reading.json is refused before the disk is touched", () => {
    const dir = tmpDataDir();
    for (const bad of [
      {},
      { paper: { title: " " } },
      { paper: { title: "T", year: 1.5 } },
      { paper: { title: "T" }, audit: [{ cards: [], note: "n" }] },
      "text",
      null,
    ]) {
      const out = writeReadingFile(dir, KEY, bad, null);
      expect(out).toHaveProperty("invalid");
    }
    expect(existsSync(argumentFolderPath(dir, KEY))).toBe(false);
  });

  it("an existing reading.json the workbench cannot use is never overwritten", () => {
    const dir = tmpDataDir();
    const folder = argumentFolderPath(dir, KEY);
    mkdirSync(folder, { recursive: true });
    const at = join(folder, "reading.json");
    for (const text of ["{ not json", '{"paper":{"title":" "}}']) {
      writeFileSync(at, text);
      expect(() => writeReadingFile(dir, KEY, READING, argumentFingerprint(text))).toThrow(
        ArgumentLibraryFileError
      );
      expect(() => writeReadingFile(dir, KEY, READING, null)).toThrow(ArgumentLibraryFileError);
      expect(readFileSync(at, "utf8")).toBe(text);
    }
  });

  it("does not touch argument.json, and a key that cannot name a folder is refused", () => {
    const dir = tmpDataDir();
    writeArgumentFile(dir, KEY, FILE, null);
    const at = join(argumentFolderPath(dir, KEY), "argument.json");
    const before = readFileSync(at, "utf8");
    writeReadingFile(dir, KEY, READING, null);
    expect(readFileSync(at, "utf8")).toBe(before);
    expect(() => writeReadingFile(dir, "", READING, null)).toThrow(ArgumentLibraryFileError);
  });
});
