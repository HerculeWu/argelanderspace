/**
 * The polling watcher over the argument library's own files (sci-skills-alignment ticket 08): `library.json`, the link list
 * (`links.json`), `shorts/` and `writing/` written from outside — a research skill, the server's own write, a hand edit —
 * fire `onArgumentLibraryFilesChange` with the parts that changed; the paper folders have their own callback and temporary
 * files (dot names) are silent. Real timers with a 50 ms interval against throwaway tmp dirs.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { argumentFolderPath, argumentLibraryDir } from "@argelanderspace/core";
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
  const root = mkdtempSync(join(tmpdir(), "aspace-arglib-files-"));
  roots.push(root);
  const dataDir = join(root, "data");
  const library = argumentLibraryDir(dataDir);
  mkdirSync(library, { recursive: true });
  const files: string[][] = [];
  const folders: string[][] = [];
  const start = () => {
    watcher = startWatcher({
      dataDir,
      statusDir: join(root, "status"),
      intervalMs: 50,
      onLibraryChange: () => {},
      onPlansChange: () => {},
      onAnnotationsChange: () => {},
      onArgumentLibraryChange: (keys) => folders.push(keys),
      onArgumentLibraryFilesChange: (parts) => files.push(parts),
    });
  };
  return { dataDir, library, files, folders, start };
}

describe("argument library files watcher", () => {
  test("existing content only baselines; a quiet library never fires", async () => {
    const { library, files, start } = setup();
    writeFileSync(join(library, "links.json"), "{}");
    writeFileSync(join(library, "library.json"), "{}");
    mkdirSync(join(library, "shorts"));
    writeFileSync(join(library, "shorts", "a.md"), "x");
    start();
    await sleep(250);
    expect(files).toEqual([]);
  });

  test("library.json and the link list each fire their own part, on create, rewrite and delete", async () => {
    const { library, files, start } = setup();
    start();
    await sleep(150);
    writeFileSync(join(library, "links.json"), "{}");
    await waitFor(() => files.length === 1);
    expect(files[0]).toEqual(["links"]);
    writeFileSync(join(library, "library.json"), '{"a":1}');
    await waitFor(() => files.length === 2);
    expect(files[1]).toEqual(["library"]);
    writeFileSync(join(library, "links.json"), '{"papers":[]}');
    await waitFor(() => files.length === 3);
    expect(files[2]).toEqual(["links"]);
    rmSync(join(library, "library.json"));
    await waitFor(() => files.length === 4);
    expect(files[3]).toEqual(["library"]);
  });

  test("a file in shorts/ or writing/ (any level) fires its part; two parts in one poll fire one callback, sorted", async () => {
    const { library, files, start } = setup();
    start();
    await sleep(150);
    mkdirSync(join(library, "shorts"));
    writeFileSync(join(library, "shorts", "lee2024.md"), "x");
    await waitFor(() => files.length === 1);
    expect(files[0]).toEqual(["shorts"]);
    mkdirSync(join(library, "writing", "calibration"), { recursive: true });
    writeFileSync(join(library, "writing", "calibration", "style.md"), "x");
    writeFileSync(join(library, "links.json"), "{}");
    await waitFor(() => files.length === 2);
    expect(files[1]).toEqual(["links", "writing"]);
    writeFileSync(join(library, "shorts", "lee2024.md"), "changed");
    await waitFor(() => files.length === 3);
    expect(files[2]).toEqual(["shorts"]);
  });

  test("paper folders and temporary files are silent here; a paper folder still fires its own callback", async () => {
    const { dataDir, library, files, folders, start } = setup();
    start();
    await sleep(150);
    mkdirSync(argumentFolderPath(dataDir, "lee2024"), { recursive: true });
    writeFileSync(join(argumentFolderPath(dataDir, "lee2024"), "argument.json"), "{}");
    writeFileSync(join(library, ".links.json.123.tmp"), "x");
    writeFileSync(join(library, ".library.json.abc.tmp"), "x");
    await waitFor(() => folders.length === 1);
    await sleep(250);
    expect(files).toEqual([]);
    expect(folders).toEqual([["lee2024"]]);
  });
});
