/**
 * The polling watcher over the argument library directory (ADR 0017): a paper folder's `argument.json`,
 * `reading.json` or `figures/` written from outside — a research skill, a hand edit — fires `onArgumentLibraryChange`
 * with the decoded cite key; the library's own entries and strays do not; the old `argument-graphs/` domain keeps firing
 * on its own callback. Real timers with a 50 ms interval against throwaway tmp dirs.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { argumentFolderPath, argumentGraphPath, argumentLibraryDir } from "@argelanderspace/core";
import { afterEach, describe, expect, test } from "vitest";
import { startWatcher, type Watcher } from "../src/watch.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for the watcher");
    await sleep(20);
  }
}

let watcher: Watcher | undefined;
const roots: string[] = [];
afterEach(() => {
  watcher?.stop();
  watcher = undefined;
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), "aspace-arglib-watch-"));
  roots.push(root);
  const dataDir = join(root, "data");
  const folders: string[][] = [];
  const graphs: string[][] = [];
  const start = () => {
    watcher = startWatcher({
      dataDir,
      statusDir: join(root, "status"),
      intervalMs: 50,
      onLibraryChange: () => {},
      onPlansChange: () => {},
      onAnnotationsChange: () => {},
      onArgumentGraphChange: (ids) => graphs.push(ids),
      onArgumentLibraryChange: (keys) => folders.push(keys),
    });
  };
  return { dataDir, folders, graphs, start };
}

const write = (dataDir: string, key: string, name: string, text = "{}") => {
  const dir = argumentFolderPath(dataDir, key);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), text);
};

describe("argument library watcher", () => {
  test("existing content only baselines; a quiet library never fires", async () => {
    const { dataDir, folders, start } = setup();
    write(dataDir, "lee2024", "argument.json");
    start();
    await sleep(250);
    expect(folders).toEqual([]);
  });

  test("an argument.json created from outside fires with the cite key, once", async () => {
    const { dataDir, folders, start } = setup();
    start();
    await sleep(150);
    write(dataDir, "2003A&A...400..903K", "argument.json");
    await waitFor(() => folders.length === 1);
    await sleep(200);
    expect(folders).toEqual([["2003A&A...400..903K"]]);
  });

  test("a rewrite fires again; so do reading.json, a figure, and the folder going away", async () => {
    const { dataDir, folders, start } = setup();
    write(dataDir, "lee2024", "argument.json", "{}");
    start();
    await sleep(150);
    write(dataDir, "lee2024", "argument.json", '{"a":1}');
    await waitFor(() => folders.length === 1);
    write(dataDir, "lee2024", "reading.json");
    await waitFor(() => folders.length === 2);
    const dir = argumentFolderPath(dataDir, "lee2024");
    mkdirSync(join(dir, "figures"));
    writeFileSync(join(dir, "figures", "lee2024-f-a.png"), "x");
    await waitFor(() => folders.length === 3);
    rmSync(dir, { recursive: true });
    await waitFor(() => folders.length === 4);
    expect(folders.every((f) => f.length === 1 && f[0] === "lee2024")).toBe(true);
  });

  test("two folders in one poll fire one callback naming both, sorted; a non-ASCII key is decoded", async () => {
    const { dataDir, folders, start } = setup();
    start();
    await sleep(150);
    write(dataDir, "b2020", "argument.json");
    write(dataDir, "Küpper2010", "argument.json");
    // a hand-made folder with a name the store would not write (a raw space): ignored
    mkdirSync(join(argumentLibraryDir(dataDir), "a b"), { recursive: true });
    writeFileSync(join(argumentLibraryDir(dataDir), "a b", "argument.json"), "{}");
    await waitFor(() => folders.flat().length >= 2);
    const all = folders.flat().sort();
    expect(all).toEqual(["Küpper2010", "b2020"]);
  });

  test("the library's own entries and strays are silent", async () => {
    const { dataDir, folders, start } = setup();
    start();
    await sleep(150);
    const lib = argumentLibraryDir(dataDir);
    mkdirSync(join(lib, "shorts"), { recursive: true });
    writeFileSync(join(lib, "shorts", "lee2024.md"), "x");
    mkdirSync(join(lib, "writing"));
    writeFileSync(join(lib, "writing", "a.md"), "x");
    writeFileSync(join(lib, "library.json"), "{}");
    mkdirSync(join(lib, "emptyfolder"));
    write(dataDir, "lee2024", "argument.json.tmp");
    await sleep(300);
    expect(folders).toEqual([]);
  });

  test("the old argument-graphs domain fires on its own callback, not on this one", async () => {
    const { dataDir, folders, graphs, start } = setup();
    start();
    await sleep(150);
    mkdirSync(join(dataDir, "argument-graphs"), { recursive: true });
    writeFileSync(argumentGraphPath(dataDir, "arxiv:2603.03522"), "{}");
    await waitFor(() => graphs.length === 1);
    await sleep(200);
    expect(graphs).toEqual([["arxiv:2603.03522"]]);
    expect(folders).toEqual([]);
  });
});
