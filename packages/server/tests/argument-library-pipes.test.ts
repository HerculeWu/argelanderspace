/**
 * The argument library's own files are read as regular files only (sci-skills-alignment tickets 05 and 08 joined):
 * `links.json`, `library.json` and the proposal and Paper files that the reference count reads are never opened when
 * they are a named pipe, because opening a pipe for reading blocks the process until someone writes to it. A helper keeps
 * writing a valid file of the kind into each pipe, so code that wrongly opens one is released at once and sees a good
 * file: the failure is a wrong answer (or a replaced pipe), never a hung test run. Every operation answers a system
 * error, in time, and leaves the pipe where it is.
 */
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  argumentLibraryDir,
  libraryPaths,
  readLibraryJson,
  readLinkList,
  readReferenceCount,
} from "@argelanderspace/core";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  type ArgumentLibraryDeps,
  addMember,
  citationStanding,
  describeRemoval,
  readArgumentLibrary,
  rebuildLibrary,
  writeLinks,
  writeNotes,
} from "../src/argument-library-operations.js";
import type { Workbench } from "../src/copilot.js";
import { createConfirmationKinds } from "../src/copilot-confirmations/index.js";
import { AsyncLock } from "../src/lock.js";
import { createSciScriptRunner } from "../src/sci-scripts.js";
import { plantFifo, stopFifoHelpers } from "./fifo-fixture.js";
import { KNOWN_WORK_ID, makeDataDir } from "./helpers.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

const A = "huisjes2025";
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const LIST = json({ papers: [{ key: A, dir: A }], links: [], notes: [] });
const LIBRARY = json({ version: 1, papers: [], arguments: [], figures: [], edges: [] });

let root: string;
let dataDir: string;
let libraryDir: string;
let deps: ArgumentLibraryDeps;
const isFifo = (path: string) => lstatSync(path).isFIFO();
const mkfifo = (path: string) => execFileSync("mkfifo", [path]);

beforeEach(() => {
  dataDir = makeDataDir();
  root = dirname(dataDir);
  libraryDir = argumentLibraryDir(dataDir);
  mkdirSync(join(libraryDir, A), { recursive: true });
  const lock = new AsyncLock();
  deps = {
    paths: libraryPaths(dataDir),
    projectRoot: root,
    lock,
    sci: createSciScriptRunner({
      researchSkillsDir: REPO_SCI_SKILLS,
      projectRoot: root,
      dataDir,
      libraryLock: lock,
    }),
  };
});
afterEach(() => {
  stopFifoHelpers();
  rmSync(root, { recursive: true, force: true });
});

describe("links.json is a named pipe", () => {
  const links = () => join(libraryDir, "links.json");
  beforeEach(() => plantFifo(links(), LIST));

  test("the read says it cannot be read; nothing opens the pipe", () => {
    expect(readLinkList(dataDir)).toMatchObject({ state: "invalid", reason: "unreadable" });
    expect(citationStanding(deps, A)).toEqual({ state: "unknown" });
    expect(isFifo(links())).toBe(true);
  });

  test("the library read, every write, the rebuild and the removal card all answer an error, never a good list", async () => {
    const read = await readArgumentLibrary(deps);
    expect(read).toMatchObject({ ok: true, linkList: { state: "invalid", reason: "unreadable" } });
    expect(
      await addMember(deps, { workId: KNOWN_WORK_ID, expectedFingerprint: null })
    ).toMatchObject({
      ok: false,
      status: "error",
    });
    expect(await writeLinks(deps, { links: [], expectedFingerprint: null })).toMatchObject({
      ok: false,
      status: "error",
    });
    expect(await writeNotes(deps, { notes: [], expectedFingerprint: null })).toMatchObject({
      ok: false,
      status: "error",
    });
    expect(await rebuildLibrary(deps)).toMatchObject({ ok: false });
    expect(await describeRemoval(deps, A, null)).toMatchObject({
      ok: false,
      answer: { status: "error" },
    });
    expect(isFifo(links())).toBe(true);
  });

  test("a removal card judged against it is a system error, not a change", async () => {
    const kinds = createConfirmationKinds({ argumentLibrary: deps } as unknown as Workbench);
    const checked = await kinds.argument_library_remove_member.check({
      action: "argument_library_remove_member",
      object: { kind: "library_member", id: A },
      objectDigest: "x".repeat(64),
      workUnknown: false,
    } as never);
    expect(checked).toMatchObject({ error: expect.any(String) });
    expect(isFifo(links())).toBe(true);
  });
});

describe("library.json is a named pipe", () => {
  const library = () => join(libraryDir, "library.json");
  beforeEach(() => {
    writeFileSync(join(libraryDir, "links.json"), LIST);
    plantFifo(library(), LIBRARY);
  });

  test("it reads as unreadable, never as a library", () => {
    expect(readLibraryJson(dataDir)).toEqual({ state: "unreadable", reason: "unreadable" });
    expect(isFifo(library())).toBe(true);
  });

  test("the library read does not open it, and a rebuild neither replaces nor reads it", async () => {
    const read = await readArgumentLibrary(deps);
    expect(read).toMatchObject({ ok: true, library: { state: "unreadable" } });
    expect((await rebuildLibrary(deps)).ok).toBe(false);
    expect(isFifo(library())).toBe(true);
  });
});

describe("a proposal or Paper file is a named pipe", () => {
  test("the reference count and the standing say a file could not be read, never zero", () => {
    writeFileSync(join(libraryDir, "links.json"), LIST);
    mkdirSync(join(root, "proposals", "p1"), { recursive: true });
    mkdirSync(join(root, "papers", "x"), { recursive: true });
    mkfifo(join(root, "proposals", "p1", "round-1.json"));
    mkfifo(join(root, "papers", "x", "argument.json"));
    plantFifo(
      join(root, "proposals", "p2-late.json"),
      json({ version: 1, cards: [{ kind: "library", id: `${A}:r-a` }] })
    );
    const count = readReferenceCount(root, { key: A });
    expect(count).toMatchObject({ known: 0, unknown: 2 });
    expect(count.files.map((f) => f.problem)).toEqual(["not_regular_file", "not_regular_file"]);
    expect(citationStanding(deps, A)).toMatchObject({
      state: "member",
      profile: { cards: {}, unknown: 2 },
    });
  });
});
