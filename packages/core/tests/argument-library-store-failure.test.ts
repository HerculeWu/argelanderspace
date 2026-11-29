/**
 * A write that fails after the folder was made (the rename onto the target fails) leaves no temp file, no folder this
 * very call created, and an existing file as it was. The failure is injected by making `renameSync` throw, which no
 * real directory layout can do here without first making the read path throw; the cleanup branch is what is tested.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SharedArgumentFile } from "@argelanderspace/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

const failure = vi.hoisted(() => ({ rename: false }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    renameSync: (...args: Parameters<typeof actual.renameSync>) => {
      if (failure.rename) throw Object.assign(new Error("injected EXDEV"), { code: "EXDEV" });
      return actual.renameSync(...args);
    },
  };
});

const {
  argumentFingerprint,
  argumentLibraryDir,
  argumentFolderPath,
  serializeArgumentFile,
  writeArgumentFile,
} = await import("../src/argument-library/store.js");

const tmpDirs: string[] = [];
afterEach(() => {
  failure.rename = false;
  for (const dir of tmpDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tmpDataDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "aspace-arglib-fail-"));
  tmpDirs.push(dir);
  return dir;
};

const KEY = "2010MNRAS.401..105K";
const sample = (title = "A paper"): SharedArgumentFile =>
  ({
    version: 1,
    paper: { id: KEY, title },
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
  }) as SharedArgumentFile;

describe("a failed write", () => {
  it("leaves no temp file and removes the folder and library directory this call created", () => {
    const dataDir = tmpDataDir();
    failure.rename = true;
    expect(() => writeArgumentFile(dataDir, KEY, sample(), null)).toThrow(/injected EXDEV/);
    expect(existsSync(argumentLibraryDir(dataDir))).toBe(false);
  });

  it("keeps a library directory and a folder that were there before, with no temp file in them", () => {
    const dataDir = tmpDataDir();
    mkdirSync(join(argumentLibraryDir(dataDir), "other2020"), { recursive: true });
    failure.rename = true;
    expect(() => writeArgumentFile(dataDir, KEY, sample(), null)).toThrow(/injected EXDEV/);
    expect(readdirSync(argumentLibraryDir(dataDir))).toEqual(["other2020"]);
  });

  it("leaves an existing file as it was", () => {
    const dataDir = tmpDataDir();
    const dir = argumentFolderPath(dataDir, KEY);
    mkdirSync(dir, { recursive: true });
    const text = serializeArgumentFile(sample());
    writeFileSync(join(dir, "argument.json"), text);
    failure.rename = true;
    expect(() =>
      writeArgumentFile(dataDir, KEY, sample("changed"), argumentFingerprint(text))
    ).toThrow(/injected EXDEV/);
    expect(readdirSync(dir)).toEqual(["argument.json"]);
    expect(readFileSync(join(dir, "argument.json"), "utf8")).toBe(text);
  });
});
