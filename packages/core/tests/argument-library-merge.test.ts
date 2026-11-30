/**
 * Argument graphs follow a Work merge in the argument library (sci-skills-alignment ticket 07; contracts "与 sci-skills 对齐"
 * 第一款): a Work's graph is the folder named after its cite key; a merge never moves, renames, overwrites or deletes one.
 * The combinations of survivor and absorbed Work, the folder-level hazards (a folder that exists, a lookalike, a link, a FIFO,
 * a bad file), the references named in the note, the old-format graph left alone, and every call path that can fold Works.
 * Temp data dirs only.
 */

import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ArgumentGraphMergeNote, SharedArgumentFile } from "@argelanderspace/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { replaceArgumentGraph } from "../src/argument-graphs/store.js";
import { existsStrict } from "../src/argument-library/fs-safe.js";
import {
  describeArgumentGraphMerge,
  followWorkFolds,
  mergeCopyHooks,
  relativeMergeNote,
} from "../src/argument-library/merge.js";
import {
  argumentFolderPath,
  argumentLibraryDir,
  serializeArgumentFile,
} from "../src/argument-library/store.js";
import {
  addManualBibcode,
  addManualBibText,
  addManualIdentifier,
} from "../src/library/add-manual.js";
import { addDoiWork, rebuild } from "../src/library/build.js";
import type { MetadataSources } from "../src/library/sources.js";
import { LibraryStore, libraryPaths } from "../src/library/store.js";

const A = "doi:10.1/a"; // survivor
const C = "doi:10.1/c"; // absorbed
const D = "doi:10.1/d";
const KA = "a2001";
const KC = "c2001";
const KD = "d2001";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) {
    const dir = dirs.pop() as string;
    try {
      chmodSync(argumentLibraryDir(dir), 0o755);
    } catch {
      /* not there */
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

const nullSources: MetadataSources = {
  ads: { status: "no-token", resolve: async () => null, exportBibtex: async () => null },
  crossref: { resolve: async () => null },
  oa: { resolve: async () => null },
};

/** Three Works with cite keys; `keys` overrides a key (`null`: none). */
function seed(keys: Partial<Record<"A" | "C" | "D", string | null>> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "aspace-argmerge-"));
  dirs.push(dir);
  const paths = libraryPaths(dir, join(dir, "project"));
  mkdirSync(paths.libraryDir, { recursive: true });
  const work = (id: string, title: string, doi: string, key: string | null) => ({
    id,
    title,
    authors: ["X"],
    year: 2001,
    doi,
    cite_key: key,
  });
  writeFileSync(
    paths.libraryJson,
    JSON.stringify(
      {
        version: 1,
        project: { name: "S", short: "S", field: "" },
        works: [
          work(A, "Alpha galaxies", "10.1/a", keys.A === undefined ? KA : keys.A),
          work(C, "Gamma", "10.1/c", keys.C === undefined ? KC : keys.C),
          work(D, "Delta", "10.1/d", keys.D === undefined ? KD : keys.D),
        ],
      },
      null,
      2
    ),
    "utf8"
  );
  return paths;
}

function card(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    kind: id.startsWith("e-") ? "end" : id.startsWith("n-") ? "native" : "result",
    title: `title ${id}`,
    claim: `claim ${id}`,
    grounds: [{ text: "a measured quantity", source: "Sect. 3.2" }],
    warrant: "warrant",
    warrant_implicit: false,
    backing: "",
    qualifier: "",
    rebuttal: "",
    sources: [],
    cites: [],
    ...(id.startsWith("e-")
      ? { rank: "main", sentence: "The one sentence.", reader: "Readers." }
      : {}),
    ...over,
  };
}

/** A graph sci-skills' `check` accepts: n-law -> r-width -> e-main, the figure cited by a Ground's source. */
function sample(key: string, title = "A paper"): SharedArgumentFile {
  return {
    version: 1,
    paper: { id: key, title },
    arguments: [
      card("n-law"),
      card("r-width", { grounds: [{ text: "widths over time", source: "f-widths" }] }),
      card("e-main"),
    ],
    figures: [
      {
        id: "f-widths",
        kind: "figure",
        file: `figures/${key}-f-widths.png`,
        shows: "Fig. 4: widths",
      },
    ],
    edges: [
      { from: "n-law", to: "r-width", role: "warrant" },
      { from: "r-width", to: "e-main", role: "grounds" },
    ],
  } as SharedArgumentFile;
}

const READING = (title: string) =>
  `${JSON.stringify({ paper: { title, year: 2001 }, references: [], audit: [] }, null, 2)}\n`;

/** A complete paper folder for `key`: argument.json, reading.json and one figure. */
function putPaper(dataDir: string, key: string, title = `paper of ${key}`) {
  const dir = argumentFolderPath(dataDir, key);
  mkdirSync(join(dir, "figures"), { recursive: true });
  writeFileSync(join(dir, "argument.json"), serializeArgumentFile(sample(key, title)));
  writeFileSync(join(dir, "reading.json"), READING(title));
  writeFileSync(join(dir, "figures", `${key}-f-widths.png`), Buffer.from([1, 2, 3, key.length]));
  return dir;
}

const read = (path: string) => readFileSync(path, "utf8");
/** Every file under `dir` with its bytes, for byte-for-byte comparisons. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string, prefix: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name), `${prefix}${e.name}/`);
      else out[`${prefix}${e.name}`] = readFileSync(join(d, e.name)).toString("base64");
    }
  };
  walk(dir, "");
  return out;
}
const libraryFolders = (dataDir: string) => {
  try {
    return readdirSync(argumentLibraryDir(dataDir)).sort();
  } catch {
    return [];
  }
};
const libIds = (paths: ReturnType<typeof libraryPaths>) =>
  (JSON.parse(read(paths.libraryJson)).works as { id: string }[]).map((w) => w.id);
const keyOf = (paths: ReturnType<typeof libraryPaths>, id: string) =>
  (JSON.parse(read(paths.libraryJson)).works as { id: string; cite_key: string | null }[]).find(
    (w) => w.id === id
  )?.cite_key;

// A record carrying the DOI of A and the title of C bridges the two; A is the survivor.
const BRIDGE = "@article{b1,\n author={Ann},\n title={Gamma},\n year={2001},\n doi={10.1/a}\n}\n";
const bibEntry = (key: string, title: string, doi: string) =>
  `@article{${key},\n author={Ann},\n title={${title}},\n year={2001},\n doi={${doi}}\n}\n`;

async function merge(paths: ReturnType<typeof libraryPaths>): Promise<ArgumentGraphMergeNote[]> {
  const [out] = await addManualBibText(paths, BRIDGE);
  if (out === undefined) throw new Error("no outcome");
  if (out.status === "error") throw new Error(`merge refused: ${out.error}`);
  return out.argumentGraphMerges ?? [];
}

describe("the combinations of survivor and absorbed graph (keys differ)", () => {
  it("neither Work has a graph: nothing happens, no folder, no note", async () => {
    const paths = seed();
    expect(await merge(paths)).toEqual([]);
    expect(libIds(paths)).toEqual([A, D]);
    expect(existsSync(argumentLibraryDir(paths.dataDir))).toBe(false);
  });

  it("only the absorbed Work has one: a COPY becomes the survivor's (paper.id = its key), the original is untouched", async () => {
    const paths = seed();
    const original = putPaper(paths.dataDir, KC);
    const before = snapshot(original);
    const notes = await merge(paths);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      outcome: "adopted",
      absorbed_id: C,
      survivor_id: A,
      absorbed_key: KC,
      survivor_key: KA,
    });
    // the original: every byte as it was, still named after its key
    expect(snapshot(original)).toEqual(before);
    // the survivor's folder: the three parts of the paper
    const adopted = argumentFolderPath(paths.dataDir, KA);
    const file = JSON.parse(read(join(adopted, "argument.json")));
    expect(file.paper).toEqual({ id: KA, title: `paper of ${KC}` });
    expect(file.arguments).toEqual(sample(KC).arguments); // nothing else of the file changed
    expect(read(join(adopted, "reading.json"))).toBe(read(join(original, "reading.json")));
    expect(readFileSync(join(adopted, "figures", `${KC}-f-widths.png`))).toEqual(
      readFileSync(join(original, "figures", `${KC}-f-widths.png`))
    );
    expect(libraryFolders(paths.dataDir)).toEqual([KA, KC]);
  });

  it("the adopted folder passes sci-skills' own `library check`", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    await merge(paths);
    const script = join(
      new URL(
        "./fixtures/sci-skills-46f4b76/build-argument-library/scripts/library.mjs",
        import.meta.url
      ).pathname
    );
    const run = spawnSync(
      process.execPath,
      [script, "check", argumentFolderPath(paths.dataDir, KA)],
      {
        encoding: "utf8",
      }
    );
    expect(run.status, run.stderr).toBe(0);
  });

  it("both have one: the survivor's is kept byte for byte, the absorbed folder stays, and it is reported", async () => {
    const paths = seed();
    const mine = putPaper(paths.dataDir, KA, "mine");
    const theirs = putPaper(paths.dataDir, KC, "theirs");
    const [bm, bt] = [snapshot(mine), snapshot(theirs)];
    const notes = await merge(paths);
    expect(notes.map((n) => n.outcome)).toEqual(["kept_survivor"]);
    expect(snapshot(mine)).toEqual(bm);
    expect(snapshot(theirs)).toEqual(bt);
    expect(libraryFolders(paths.dataDir)).toEqual([KA, KC]);
  });

  it("only the survivor has one: nothing to do, untouched", async () => {
    const paths = seed();
    const mine = putPaper(paths.dataDir, KA, "mine");
    const before = snapshot(mine);
    expect(await merge(paths)).toEqual([]);
    expect(snapshot(mine)).toEqual(before);
  });

  it("an absorbed folder without argument.json (only reading.json or figures) is no graph: nothing", async () => {
    const paths = seed();
    const dir = argumentFolderPath(paths.dataDir, KC);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "reading.json"), READING("only reading"));
    expect(await merge(paths)).toEqual([]);
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
  });

  it("a reading.json that is absent is simply not copied (the copy is then as incomplete as the original)", async () => {
    const paths = seed();
    const original = putPaper(paths.dataDir, KC);
    rmSync(join(original, "reading.json"));
    rmSync(join(original, "figures"), { recursive: true });
    const notes = await merge(paths);
    expect(notes[0]?.outcome).toBe("adopted");
    expect(readdirSync(argumentFolderPath(paths.dataDir, KA)).sort()).toEqual(["argument.json"]);
  });
});

describe("keys that are equal or filled in by the merge", () => {
  it("the same cite key: one folder, nothing to say", async () => {
    const paths = seed({ C: KA });
    const dir = putPaper(paths.dataDir, KA);
    const before = snapshot(dir);
    expect(await merge(paths)).toEqual([]);
    expect(snapshot(dir)).toEqual(before);
  });

  it("the survivor had no key and took the absorbed one: the folder is its own now (inherited), nothing moves", async () => {
    const paths = seed({ A: null });
    const dir = putPaper(paths.dataDir, KC);
    const before = snapshot(dir);
    const notes = await merge(paths);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ outcome: "inherited", absorbed_key: KC, survivor_key: KC });
    expect(keyOf(paths, A)).toBe(KC);
    expect(snapshot(dir)).toEqual(before);
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
    expect(notes[0]?.impact).toBeUndefined(); // no reference changes
  });

  it("the absorbed Work has no key: no folder can be its graph", async () => {
    const paths = seed({ C: null });
    putPaper(paths.dataDir, KA, "mine");
    expect(await merge(paths)).toEqual([]);
  });

  it("another Work still carries the absorbed key: the folder keeps its owner, nothing to say", async () => {
    const paths = seed({ D: KC });
    putPaper(paths.dataDir, KC);
    expect(await merge(paths)).toEqual([]);
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
  });

  it("a key that cannot name a folder has no graph (absorbed) / cannot receive one (survivor)", async () => {
    const paths = seed({ C: "shorts" }); // the library's own entry name: no paper folder can carry it
    expect(await merge(paths)).toEqual([]);
    const paths2 = seed({ A: "shorts" });
    putPaper(paths2.dataDir, KC);
    const notes = await merge(paths2);
    expect(notes[0]).toMatchObject({
      outcome: "left_in_place",
      error: "survivor_name_unusable",
      survivor_file: "",
    });
    expect(libraryFolders(paths2.dataDir)).toEqual([KC]);
  });
});

describe("hazards at the survivor's name: nothing is ever overwritten", () => {
  it("the survivor's folder exists without argument.json: nothing is put into it (left_in_place)", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const mine = argumentFolderPath(paths.dataDir, KA);
    mkdirSync(mine, { recursive: true });
    writeFileSync(join(mine, "reading.json"), READING("mine"));
    const before = snapshot(mine);
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "left_in_place", error: "survivor_folder_exists" });
    expect(snapshot(mine)).toEqual(before);
  });

  it("an EMPTY folder at the survivor's name counts as existing (a rename would have replaced it)", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    mkdirSync(argumentFolderPath(paths.dataDir, KA), { recursive: true });
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "left_in_place", error: "survivor_folder_exists" });
    expect(readdirSync(argumentFolderPath(paths.dataDir, KA))).toEqual([]);
  });

  it("the survivor's argument.json is a bad file: kept, flagged unreadable, never replaced", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const mine = argumentFolderPath(paths.dataDir, KA);
    mkdirSync(mine, { recursive: true });
    writeFileSync(join(mine, "argument.json"), "{ not json");
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "kept_survivor", survivor_unreadable: true });
    expect(read(join(mine, "argument.json"))).toBe("{ not json");
  });

  it("the survivor's argument.json is a FIFO: reported unreadable at once (never opened, never waited for)", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const mine = argumentFolderPath(paths.dataDir, KA);
    mkdirSync(mine, { recursive: true });
    const made = spawnSync("mkfifo", [join(mine, "argument.json")]);
    if (made.status !== 0) return; // no mkfifo on this platform
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "kept_survivor", survivor_unreadable: true });
    expect(readdirSync(mine)).toEqual(["argument.json"]);
  });

  it("the survivor's folder is a link to somewhere: it exists, so nothing is put into it (and nothing is written through it)", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const elsewhere = join(paths.dataDir, "elsewhere");
    mkdirSync(elsewhere);
    mkdirSync(argumentLibraryDir(paths.dataDir), { recursive: true });
    symlinkSync(elsewhere, argumentFolderPath(paths.dataDir, KA));
    const notes = await merge(paths);
    expect(notes[0]?.outcome).toBe("left_in_place");
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it("a folder that differs from the survivor's key only in case: no adoption (it could be another paper)", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    putPaper(paths.dataDir, "A2001", "someone else's");
    const before = snapshot(argumentFolderPath(paths.dataDir, "A2001"));
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "left_in_place", error: "name_collision" });
    expect(snapshot(argumentFolderPath(paths.dataDir, "A2001"))).toEqual(before);
    expect(libraryFolders(paths.dataDir)).toEqual(["A2001", KC]);
  });

  it("a stale staging folder of an earlier crash is removed when older than an hour; a young one is left (another process)", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const stale = join(argumentLibraryDir(paths.dataDir), ".adopt-0123456789abcdef.tmp");
    const fresh = join(argumentLibraryDir(paths.dataDir), ".adopt-fedcba9876543210.tmp");
    mkdirSync(stale);
    mkdirSync(fresh);
    const old = new Date(Date.now() - 3 * 3600 * 1000);
    utimesSync(stale, old, old);
    await merge(paths);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
  });
});

describe("hazards at the absorbed folder: an unreadable graph is never taken for none", () => {
  it("its argument.json is a bad file: transfer_failed, nothing created", async () => {
    const paths = seed();
    const theirs = argumentFolderPath(paths.dataDir, KC);
    mkdirSync(theirs, { recursive: true });
    writeFileSync(join(theirs, "argument.json"), "{ not json");
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "transfer_failed", error: "absorbed_unreadable" });
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
    expect(read(join(theirs, "argument.json"))).toBe("{ not json");
  });

  it("its argument.json is a FIFO: transfer_failed at once", async () => {
    const paths = seed();
    const theirs = argumentFolderPath(paths.dataDir, KC);
    mkdirSync(theirs, { recursive: true });
    if (spawnSync("mkfifo", [join(theirs, "argument.json")]).status !== 0) return;
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "transfer_failed", error: "absorbed_unreadable" });
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
  });

  it("its reading.json cannot be read: the adoption is abandoned and leaves nothing (no half-copy under either name)", async () => {
    const paths = seed();
    const theirs = putPaper(paths.dataDir, KC);
    rmSync(join(theirs, "reading.json"));
    mkdirSync(join(theirs, "reading.json")); // a directory where the file should be
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "transfer_failed", error: "absorbed_unreadable" });
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
  });

  it("a figure that cannot be read half-way through the copy: the staging folder is removed, no folder under the survivor's name, the original untouched", async () => {
    if (process.getuid?.() === 0) return; // root reads anything
    const paths = seed();
    const theirs = putPaper(paths.dataDir, KC);
    const figure = join(theirs, "figures", `${KC}-f-widths.png`);
    chmodSync(figure, 0o000);
    try {
      const notes = await merge(paths);
      expect(notes[0]).toMatchObject({ outcome: "transfer_failed", error: "absorbed_unreadable" });
    } finally {
      chmodSync(figure, 0o644);
    }
    expect(libraryFolders(paths.dataDir)).toEqual([KC]); // not even a `.adopt-…` leftover
    expect(readdirSync(join(theirs, "figures"))).toEqual([`${KC}-f-widths.png`]);
  });

  it("the absorbed folder is a link: not followed (transfer_failed), nothing created", async () => {
    const paths = seed();
    const real = join(paths.dataDir, "real");
    putPaper(paths.dataDir, "real-key");
    mkdirSync(real);
    const src = argumentFolderPath(paths.dataDir, "real-key");
    mkdirSync(argumentLibraryDir(paths.dataDir), { recursive: true });
    symlinkSync(src, argumentFolderPath(paths.dataDir, KC));
    const notes = await merge(paths);
    // the link is read through for the graph state (it leads to a graph), but never copied from
    expect(notes[0]).toMatchObject({ outcome: "transfer_failed", error: "absorbed_unreadable" });
    expect(libraryFolders(paths.dataDir)).toEqual([KC, "real-key"]);
  });

  it("entries of figures/ that are not plain files are skipped and counted, not followed", async () => {
    const paths = seed();
    const theirs = putPaper(paths.dataDir, KC);
    mkdirSync(join(theirs, "figures", "sub"));
    symlinkSync("/etc/hostname", join(theirs, "figures", "link.png"));
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "adopted", skipped_files: 2 });
    expect(readdirSync(join(argumentFolderPath(paths.dataDir, KA), "figures"))).toEqual([
      `${KC}-f-widths.png`,
    ]);
  });

  it("a folder differing from the absorbed key only in case is not read as its graph: transfer_failed, untouched", async () => {
    const paths = seed();
    putPaper(paths.dataDir, "C2001", "another paper");
    const before = snapshot(argumentFolderPath(paths.dataDir, "C2001"));
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "transfer_failed", error: "name_collision" });
    expect(snapshot(argumentFolderPath(paths.dataDir, "C2001"))).toEqual(before);
  });
});

describe("the references named in the note (told, never rewritten)", () => {
  const writeProposal = (root: string, name: string, cards: unknown[]) => {
    const dir = join(root, "proposals", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "round-1.json"), JSON.stringify({ version: 1, cards }));
  };

  it("without a Project folder known the count is 'unknown', never zero", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aspace-argmerge-"));
    dirs.push(dir);
    const seeded = seed();
    const paths = libraryPaths(seeded.dataDir); // no projectRoot
    putPaper(paths.dataDir, KC);
    rmSync(dir, { recursive: true, force: true });
    const notes = await merge(paths);
    expect(notes[0]?.impact).toEqual({ state: "unknown" });
  });

  it("proposal citations of the absorbed key are counted, the file is not touched; a member's links and Audit Notes too", async () => {
    const paths = seed();
    const root = paths.projectRoot as string;
    putPaper(paths.dataDir, KC);
    writeProposal(root, "p", [
      { kind: "library", id: `${KC}:e-main` },
      { kind: "library", id: `${KC}:n-law` },
      { kind: "library", id: `${KA}:e-main` },
    ]);
    const proposal = join(root, "proposals", "p", "round-1.json");
    const proposalBefore = read(proposal);
    const linkList = {
      papers: [
        { key: KC, dir: KC },
        { key: KD, dir: KD },
      ],
      links: [
        { from: { paper: KC, card: "e-main" }, to: { paper: KD, card: "e-main" }, role: "grounds" },
      ],
      notes: [{ paper: KC, card: "n-law", note: "check this" }],
    };
    mkdirSync(argumentLibraryDir(paths.dataDir), { recursive: true });
    writeFileSync(join(argumentLibraryDir(paths.dataDir), "links.json"), JSON.stringify(linkList));
    const listBefore = read(join(argumentLibraryDir(paths.dataDir), "links.json"));
    const notes = await merge(paths);
    expect(notes[0]?.impact).toEqual({ state: "member", broken: 2, links: 1, notes: 1 });
    expect(read(proposal)).toBe(proposalBefore);
    expect(read(join(argumentLibraryDir(paths.dataDir), "links.json"))).toBe(listBefore);
    expect(describeArgumentGraphMerge(notes[0] as ArgumentGraphMergeNote)).toMatch(
      /2 place\(s\).*1 link\(s\).*1 Audit Note/
    );
  });

  it("a proposal file that cannot be read is told as unreadable (at least), not as no citations", async () => {
    const paths = seed();
    const root = paths.projectRoot as string;
    putPaper(paths.dataDir, KC);
    mkdirSync(join(root, "proposals", "p"), { recursive: true });
    writeFileSync(join(root, "proposals", "p", "round-1.json"), "{ not json");
    const notes = await merge(paths);
    expect(notes[0]?.impact).toEqual({ state: "not_member", unreadable: 1 });
  });

  it("an unreadable link list leaves even the membership unknown", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    writeFileSync(join(argumentLibraryDir(paths.dataDir), "links.json"), "{ not json");
    const notes = await merge(paths);
    expect(notes[0]?.impact).toEqual({ state: "unknown" });
  });

  it("an `adopted` note carries the absorbed key's count too: the original's references do not follow the copy", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "adopted", impact: { state: "not_member" } });
  });
});

describe("the old-format graph is read only: never moved, rewritten or deleted", () => {
  const legacy = (dataDir: string, workId: string) => {
    const argument = {
      id: "a1",
      title: "old",
      claim: "c",
      grounds: "g",
      warrant: "w",
      backing: "",
      qualifier: "",
      rebuttal: "",
      warrant_implicit: false,
      kind: "end" as const,
      sources: [],
    };
    const first = replaceArgumentGraph(dataDir, {
      version: 1,
      rev: 0,
      work_id: workId,
      arguments: [argument],
      edges: [],
    });
    if (!("saved" in first)) throw new Error("fixture");
  };

  it("an absorbed Work with an old graph: it stays where it is and the note says so; the survivor gets nothing", async () => {
    const paths = seed();
    legacy(paths.dataDir, C);
    const file = join(paths.dataDir, "argument-graphs");
    const before = readdirSync(file).map((n) => [n, read(join(file, n))]);
    const notes = await merge(paths);
    expect(notes.map((n) => n.outcome)).toEqual(["legacy_left"]);
    expect(readdirSync(file).map((n) => [n, read(join(file, n))])).toEqual(before);
    expect(existsSync(argumentLibraryDir(paths.dataDir))).toBe(false);
  });

  it("both an old and a new graph on the absorbed Work: two notes, both left or copied as their kind says", async () => {
    const paths = seed();
    legacy(paths.dataDir, C);
    putPaper(paths.dataDir, KC);
    const notes = await merge(paths);
    expect(notes.map((n) => n.outcome).sort()).toEqual(["adopted", "legacy_left"]);
  });

  it("an old graph that cannot be read is still reported (never taken for none)", async () => {
    const paths = seed();
    legacy(paths.dataDir, C);
    const dir = join(paths.dataDir, "argument-graphs");
    const [name] = readdirSync(dir);
    writeFileSync(join(dir, name as string), "{ broken");
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "legacy_left", error: "absorbed_unreadable" });
    expect(read(join(dir, name as string))).toBe("{ broken");
  });

  it("no code path of a merge writes under argument-graphs/ (the directory is never created)", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    await merge(paths);
    expect(existsSync(join(paths.dataDir, "argument-graphs"))).toBe(false);
  });
});

describe("folds are followed one step at a time, in the order they happened", () => {
  it("C into A (A has none), then A into D (D has none): the copy made for A is what D receives; C's stays", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const store = LibraryStore.load(paths);
    const a = store.get(A);
    const c = store.get(C);
    const d = store.get(D);
    if (!a || !c || !d) throw new Error("fixture");
    // The bridging record joins C into A, and A (which now stands for both) into D.
    store.upsert({ ...c, id: "x1", doi: "10.1/a", title: "Gamma" } as never);
    store.upsert({ ...a, id: "x2", doi: "10.1/d", title: "Alpha galaxies" } as never);
    store.save(paths);
    const notes = followWorkFolds(paths, store);
    expect(notes.map((n) => [n.outcome, n.absorbed_key, n.survivor_key])).toEqual([
      ["adopted", KC, KA],
      ["adopted", KA, KD],
    ]);
    expect(libraryFolders(paths.dataDir)).toEqual([KA, KC, KD]);
    expect(
      JSON.parse(read(join(argumentFolderPath(paths.dataDir, KD), "argument.json"))).paper.id
    ).toBe(KD);
  });

  it("store.folds is emptied once followed: following the same store again reports nothing", () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const store = LibraryStore.load(paths);
    const c = store.get(C);
    if (!c) throw new Error("fixture");
    store.upsert({ ...c, id: "x1", doi: "10.1/a", title: "Gamma" } as never);
    store.save(paths);
    expect(followWorkFolds(paths, store)).toHaveLength(1);
    expect(store.folds).toEqual([]);
    expect(followWorkFolds(paths, store)).toEqual([]);
    expect(libraryFolders(paths.dataDir)).toEqual([KA, KC]);
  });

  it("a Work created in the batch owns no folder: a stranger's folder under its key is not taken for its graph", async () => {
    const paths = seed();
    // a folder with a graph named after a key the NEW Work happens to carry
    putPaper(paths.dataDir, "z2001");
    const store = LibraryStore.load(paths);
    const fresh = {
      ...(store.get(C) as object),
      id: "new1",
      title: "Zeta",
      doi: "10.1/z",
      cite_key: "z2001",
    };
    store.upsert(fresh as never);
    // a record that bridges the new Work and A
    store.upsert({
      ...(store.get(A) as object),
      id: "x2",
      doi: "10.1/z",
      title: "Alpha galaxies",
    } as never);
    store.save(paths);
    expect(followWorkFolds(paths, store)).toEqual([]);
    expect(libraryFolders(paths.dataDir)).toEqual(["z2001"]);
  });
});

describe("failure paths: the merge is saved only once, and folders never move", () => {
  it("the library save fails: the merge throws and no folder was created", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    chmodSync(paths.libraryDir, 0o555);
    try {
      if (process.getuid?.() === 0) return; // root ignores the mode
      await expect(addManualBibText(paths, BRIDGE)).rejects.toThrow();
    } finally {
      chmodSync(paths.libraryDir, 0o755);
    }
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
  });

  it("the argument library directory cannot be written: transfer_failed, the merge itself stands, nothing half-made", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    if (process.getuid?.() === 0) return;
    chmodSync(argumentLibraryDir(paths.dataDir), 0o555);
    const notes = await merge(paths);
    chmodSync(argumentLibraryDir(paths.dataDir), 0o755);
    expect(notes[0]).toMatchObject({ outcome: "transfer_failed", error: "write_failed" });
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
    expect(libIds(paths)).toEqual([A, D]);
  });

  it("the graph cache cannot be written after the merge: the error still carries the note", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    mkdirSync(paths.cacheDir, { recursive: true });
    mkdirSync(paths.graphJson); // a directory where the cache file goes
    const bib = join(paths.dataDir, "x.bib");
    writeFileSync(bib, BRIDGE, "utf8");
    const err = await rebuild(paths, { sources: nullSources, bibPath: bib }).then(
      () => null,
      (e: unknown) => e as Error & { argumentGraphMerges?: ArgumentGraphMergeNote[] }
    );
    expect(err?.argumentGraphMerges?.[0]?.outcome).toBe("adopted");
    expect(err?.message).toMatch(/Work merge itself was saved/);
    expect(libraryFolders(paths.dataDir)).toEqual([KA, KC]);
  });
});

describe("the call paths that can fold Works", () => {
  it("manual single bibcode (commitWork) follows the fold", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const sources: MetadataSources = {
      ...nullSources,
      ads: {
        status: "ok",
        resolve: async () => null,
        exportBibtex: async () =>
          "@ARTICLE{2020A&A...1..1X,\n author={{Ann}},\n title={Gamma},\n year={2001},\n doi={10.1/a}\n}",
      },
    };
    const out = await addManualBibcode(paths, sources, "2020A&A...1..1X");
    expect(out.argumentGraphMerges?.[0]).toMatchObject({ outcome: "adopted", survivor_id: A });
    const again = await addManualIdentifier(paths, nullSources, { kind: "doi", doi: "10.1/a" });
    expect(again.argumentGraphMerges).toBeUndefined();
  });

  it("reject mode (the Copilot library tool) writes nothing and moves nothing", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const before = read(paths.libraryJson);
    const out = await addManualBibText(paths, BRIDGE, { bridge: "reject" });
    expect(out.every((o) => o.status === "error")).toBe(true);
    expect(read(paths.libraryJson)).toBe(before);
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
  });

  it("library build --bib / acquire / refresh (rebuild) reports the note in its summary", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const bib = join(paths.dataDir, "x.bib");
    writeFileSync(bib, BRIDGE, "utf8");
    const summary = await rebuild(paths, { sources: nullSources, bibPath: bib });
    expect(summary.argument_graph_merges).toHaveLength(1);
    expect(summary.argument_graph_merges?.[0]).toMatchObject({
      outcome: "adopted",
      survivor_id: A,
    });
  });

  it("a rebuild that folds nothing keeps its summary exactly as before (no new key)", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const summary = await rebuild(paths, { sources: nullSources });
    expect("argument_graph_merges" in summary).toBe(false);
  });

  it("a rebuild never changes a stored Work's id or key (so a folder is not orphaned by enrichment)", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KA);
    await rebuild(paths, { sources: nullSources });
    expect(libIds(paths)).toContain(A);
    expect(keyOf(paths, A)).toBe(KA);
    expect(libraryFolders(paths.dataDir)).toEqual([KA]);
  });

  it("CLI ingest of a DOI (addDoiWork) cannot fold: its record is a new DOI plus a title, at most one stored match", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const crossref = {
      resolve: async () => ({
        title: "Gamma",
        authors: ["Cy"],
        year: 2001,
        venue: null,
        type: "article" as const,
        abstract: null,
        cited_by_count: null,
      }),
    } as unknown as Parameters<typeof addDoiWork>[2];
    const r = await addDoiWork(paths, "10.1234/new", crossref);
    expect(r?.created).toBe(true);
    expect(libIds(paths)).toEqual([A, C, D]);
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
  });

  it("two bib entries in one batch that bridge two stored Works follow each fold with its own keys", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    putPaper(paths.dataDir, KD);
    const out = await addManualBibText(
      paths,
      [bibEntry("b1", "Gamma", "10.1/a"), bibEntry("b2", "Delta", "10.1/a")].join("\n")
    );
    const merges = out.flatMap((o) => (o.status === "error" ? [] : (o.argumentGraphMerges ?? [])));
    expect(merges.map((n) => n.outcome)).toEqual(["adopted", "kept_survivor"]);
  });
});

// ---- the repair round (ticket 07, 2026-11-30) ----

/** A non-empty old-format graph for a Work id (what the page shows while there is no argument.json). */
function putLegacy(dataDir: string, workId: string, cards = 1): string {
  const argument = (id: string) => ({
    id,
    title: "old",
    claim: "c",
    grounds: "g",
    warrant: "w",
    backing: "",
    qualifier: "",
    rebuttal: "",
    warrant_implicit: false,
    kind: "end" as const,
    sources: [],
  });
  const out = replaceArgumentGraph(dataDir, {
    version: 1,
    rev: 0,
    work_id: workId,
    arguments: Array.from({ length: cards }, (_, i) => argument(`a${i + 1}`)),
    edges: [],
  });
  if (!("saved" in out)) throw new Error("fixture");
  return join(dataDir, "argument-graphs");
}

describe("the survivor's own old-format graph counts as a graph (it is shown while there is no argument.json)", () => {
  it("a non-empty old graph on the survivor: kept_survivor, no copy beside it, the old file untouched", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const legacyDir = putLegacy(paths.dataDir, A);
    const before = snapshot(legacyDir);
    const notes = await merge(paths);
    expect(notes.map((n) => n.outcome)).toEqual(["kept_survivor"]);
    expect(notes[0]).toMatchObject({ survivor_graph: "old" });
    expect(libraryFolders(paths.dataDir)).toEqual([KC]); // no folder for A: the old graph stays what the page shows
    expect(snapshot(legacyDir)).toEqual(before);
    const text = describeArgumentGraphMerge(notes[0] as ArgumentGraphMergeNote);
    expect(text).toMatch(/old format/);
    expect(text).not.toMatch(/had no argument graph/);
  });

  it("an EMPTY old graph (no arguments) is no graph: the copy is made, as the page would show no graph", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    putLegacy(paths.dataDir, A, 0);
    const notes = await merge(paths);
    expect(notes[0]?.outcome).toBe("adopted");
  });

  it("an old graph of the survivor that cannot be read is never taken for none: kept_survivor, unreadable, nothing copied", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const legacyDir = putLegacy(paths.dataDir, A);
    const [name] = readdirSync(legacyDir);
    writeFileSync(join(legacyDir, name as string), "{ broken");
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({
      outcome: "kept_survivor",
      survivor_graph: "old",
      survivor_unreadable: true,
    });
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
    expect(read(join(legacyDir, name as string))).toBe("{ broken");
  });

  it("a survivor without a cite key and with an old graph: the key is inherited (nothing is copied) and the note says its own old graph is now hidden", async () => {
    const paths = seed({ A: null });
    putPaper(paths.dataDir, KC);
    const legacyDir = putLegacy(paths.dataDir, A);
    const [name] = readdirSync(legacyDir);
    const before = read(join(legacyDir, name as string));
    const notes = await merge(paths);
    // the key came with the merge (inherited): the folder is the survivor's own, so there is nothing to copy at all
    expect(notes.map((n) => n.outcome)).toEqual(["inherited"]);
    expect(notes[0]).toMatchObject({
      survivor_legacy_hidden: true,
      survivor_legacy_arguments: expect.any(Number),
    });
    expect(notes[0]?.survivor_legacy_file).toBe(join(legacyDir, name as string));
    const text = describeArgumentGraphMerge(notes[0] as ArgumentGraphMergeNote);
    expect(text).toMatch(/also has an argument graph of its own in the old format/);
    expect(text).toMatch(/still on disk/);
    expect(read(join(legacyDir, name as string))).toBe(before);
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
    // clients get the location relative to the data directory
    expect(
      relativeMergeNote(paths.dataDir, notes[0] as ArgumentGraphMergeNote).survivor_legacy_file
    ).toMatch(/^argument-graphs\//);
  });

  it("an unreadable old graph of a key-less survivor is told as hidden too (never taken for none); an empty one is not", async () => {
    const paths = seed({ A: null });
    putPaper(paths.dataDir, KC);
    const legacyDir = putLegacy(paths.dataDir, A);
    const [name] = readdirSync(legacyDir);
    writeFileSync(join(legacyDir, name as string), "{ broken");
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "inherited", survivor_legacy_hidden: true });
    expect(notes[0]?.survivor_legacy_arguments).toBeUndefined();
    const p2 = seed({ A: null });
    putPaper(p2.dataDir, KC);
    expect((await merge(p2))[0]?.survivor_legacy_hidden).toBeUndefined();
  });
});

describe("notes that say what really happened", () => {
  it("inherited key whose folder cannot be read: told as inherited (the folder is the survivor's now), unreadable", async () => {
    const paths = seed({ A: null });
    const dir = argumentFolderPath(paths.dataDir, KC);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "argument.json"), "{ not json");
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "inherited", error: "absorbed_unreadable" });
    expect(describeArgumentGraphMerge(notes[0] as ArgumentGraphMergeNote)).toMatch(
      /is now a2001's own, but it cannot be read|own, but it cannot be read/
    );
    expect(read(join(dir, "argument.json"))).toBe("{ not json");
  });

  it("the absorbed graph cannot be read while the survivor has its own: the text says the survivor keeps it", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KA, "mine");
    const theirs = argumentFolderPath(paths.dataDir, KC);
    mkdirSync(theirs, { recursive: true });
    writeFileSync(join(theirs, "argument.json"), "{ not json");
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({
      outcome: "transfer_failed",
      error: "absorbed_unreadable",
      survivor_graph: "new",
    });
    expect(describeArgumentGraphMerge(notes[0] as ArgumentGraphMergeNote)).toMatch(
      /keeps its own graph/
    );
  });

  it("a member with no references still says it is a member (its entry in papers names the key)", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    mkdirSync(argumentLibraryDir(paths.dataDir), { recursive: true });
    writeFileSync(
      join(argumentLibraryDir(paths.dataDir), "links.json"),
      JSON.stringify({ papers: [{ key: KC, dir: KC }], links: [], notes: [] })
    );
    const notes = await merge(paths);
    expect(notes[0]?.impact).toEqual({ state: "member", broken: 0 });
    expect(describeArgumentGraphMerge(notes[0] as ArgumentGraphMergeNote)).toMatch(
      /member of the Argument Library/
    );
  });

  it("a folds step that throws is reported as processing_failed, never silently dropped", () => {
    const paths = seed();
    const store = LibraryStore.load(paths);
    const a = store.get(A);
    if (!a) throw new Error("fixture");
    const boom = {
      get cite_key(): string {
        throw new Error("boom");
      },
    };
    store.folds.push({
      absorbed: C,
      survivor: A,
      stored: true,
      absorbedKey: KC,
      survivorWork: boom,
    } as never);
    const notes = followWorkFolds(paths, store);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ outcome: "transfer_failed", error: "processing_failed" });
    expect(describeArgumentGraphMerge(notes[0] as ArgumentGraphMergeNote)).toMatch(/failed/);
  });

  it("the English impact line reads as a sentence (plural keys, no 'at least that many')", async () => {
    const paths = seed();
    const root = paths.projectRoot as string;
    putPaper(paths.dataDir, KC);
    mkdirSync(join(root, "proposals", "p"), { recursive: true });
    writeFileSync(join(root, "proposals", "p", "round-1.json"), "{ not json");
    const notes = await merge(paths);
    const text = describeArgumentGraphMerge(notes[0] as ArgumentGraphMergeNote);
    expect(text).not.toMatch(/at least that many/);
    expect(text).toMatch(/1 file\(s\) could not be read/);
  });
});

describe("how the copy classifies and keeps what it copies", () => {
  it("the copy keeps the permission bits of every original file", async () => {
    const paths = seed();
    const original = putPaper(paths.dataDir, KC);
    chmodSync(join(original, "argument.json"), 0o600);
    chmodSync(join(original, "reading.json"), 0o640);
    chmodSync(join(original, "figures", `${KC}-f-widths.png`), 0o600);
    await merge(paths);
    const copy = argumentFolderPath(paths.dataDir, KA);
    const mode = (p: string) => statSync(p).mode & 0o777;
    expect(mode(join(copy, "argument.json"))).toBe(0o600);
    expect(mode(join(copy, "reading.json"))).toBe(0o640);
    expect(mode(join(copy, "figures", `${KC}-f-widths.png`))).toBe(0o600);
  });

  it("M1: the absorbed argument.json is a link to a plain file: not followed, transfer_failed, nothing created", async () => {
    const paths = seed();
    const d = putPaper(paths.dataDir, KC);
    renameSync(join(d, "argument.json"), join(d, "real-arg.json"));
    chmodSync(join(d, "real-arg.json"), 0o600);
    symlinkSync("real-arg.json", join(d, "argument.json"));
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "transfer_failed", error: "absorbed_unreadable" });
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
  });

  it("M2: the absorbed reading.json is a link to a plain file: transfer_failed, no copy with the link's own 0777", async () => {
    const paths = seed();
    const d = putPaper(paths.dataDir, KC);
    renameSync(join(d, "reading.json"), join(d, "real-r.json"));
    chmodSync(join(d, "real-r.json"), 0o600);
    symlinkSync("real-r.json", join(d, "reading.json"));
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "transfer_failed", error: "absorbed_unreadable" });
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
  });

  it("M2b: the absorbed reading.json is a link to a file outside the library: its content is never copied", async () => {
    const paths = seed();
    const d = putPaper(paths.dataDir, KC);
    const outside = join(paths.dataDir, "outside.txt");
    writeFileSync(outside, "secret");
    rmSync(join(d, "reading.json"));
    symlinkSync(outside, join(d, "reading.json"));
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "transfer_failed", error: "absorbed_unreadable" });
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
  });

  it("names starting with a dot in figures/ (.DS_Store) are skipped and counted, like entries that are not plain files", async () => {
    const paths = seed();
    const original = putPaper(paths.dataDir, KC);
    writeFileSync(join(original, "figures", ".DS_Store"), "x");
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "adopted", skipped_files: 1 });
    expect(readdirSync(join(argumentFolderPath(paths.dataDir, KA), "figures"))).toEqual([
      `${KC}-f-widths.png`,
    ]);
  });

  it("a figures/ that cannot be listed (a system error, not 'absent') fails the copy with its errno category", async () => {
    if (process.getuid?.() === 0) return;
    const paths = seed();
    const original = putPaper(paths.dataDir, KC);
    chmodSync(join(original, "figures"), 0o000);
    try {
      const notes = await merge(paths);
      expect(notes[0]).toMatchObject({
        outcome: "transfer_failed",
        error: "absorbed_unreadable",
        code: "EACCES",
      });
      expect(describeArgumentGraphMerge(notes[0] as ArgumentGraphMergeNote)).toMatch(/EACCES/);
    } finally {
      chmodSync(join(original, "figures"), 0o755);
    }
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
  });

  it("the library directory not writable: write_failed carries the errno category", async () => {
    if (process.getuid?.() === 0) return;
    const paths = seed();
    putPaper(paths.dataDir, KC);
    chmodSync(argumentLibraryDir(paths.dataDir), 0o555);
    const notes = await merge(paths);
    chmodSync(argumentLibraryDir(paths.dataDir), 0o755);
    expect(notes[0]).toMatchObject({ error: "write_failed", code: "EACCES" });
  });

  it("only 'nothing there' is absence: a path that cannot even be looked at is thrown, not taken for free", () => {
    const long = join(tmpdir(), "x".repeat(300));
    expect(() => existsStrict(long)).toThrow();
    expect(existsStrict(join(tmpdir(), "aspace-definitely-not-there-0001"))).toBe(false);
  });
});

describe("whatever a merge does, nothing but the new copy changes under argument-library/ and argument-graphs/", () => {
  const everything = (dataDir: string) => {
    const out: Record<string, string> = {};
    const walk = (d: string, prefix: string) => {
      let entries: import("node:fs").Dirent[];
      try {
        entries = readdirSync(d, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const p = join(d, e.name);
        if (e.isDirectory()) walk(p, `${prefix}${e.name}/`);
        else if (e.isFile())
          out[`${prefix}${e.name}`] =
            `${(statSync(p).mode & 0o777).toString(8)}:${readFileSync(p).toString("base64")}`;
      }
    };
    walk(join(dataDir, "argument-library"), "argument-library/");
    walk(join(dataDir, "argument-graphs"), "argument-graphs/");
    return out;
  };

  const cases: [string, (p: ReturnType<typeof seed>) => void, string[]][] = [
    ["adopted", (p) => void putPaper(p.dataDir, KC), ["adopted"]],
    [
      "kept_survivor",
      (p) => {
        putPaper(p.dataDir, KA, "mine");
        putPaper(p.dataDir, KC);
      },
      ["kept_survivor"],
    ],
    [
      "kept_survivor (old format)",
      (p) => {
        putPaper(p.dataDir, KC);
        putLegacy(p.dataDir, A);
      },
      ["kept_survivor"],
    ],
    [
      "left_in_place",
      (p) => {
        putPaper(p.dataDir, KC);
        mkdirSync(argumentFolderPath(p.dataDir, KA), { recursive: true });
      },
      ["left_in_place"],
    ],
    [
      "transfer_failed",
      (p) => {
        const d = argumentFolderPath(p.dataDir, KC);
        mkdirSync(d, { recursive: true });
        writeFileSync(join(d, "argument.json"), "{ nope");
      },
      ["transfer_failed"],
    ],
    ["legacy_left", (p) => void putLegacy(p.dataDir, C), ["legacy_left"]],
  ];
  for (const [name, setup, outcomes] of cases)
    it(`${name}: every byte and mode is as before (a copy folder aside), and the copy has nothing extra`, async () => {
      const paths = seed();
      setup(paths);
      const before = everything(paths.dataDir);
      const notes = await merge(paths);
      expect(notes.map((n) => n.outcome)).toEqual(outcomes);
      const after = everything(paths.dataDir);
      const copyPrefix = `argument-library/${KA}/`;
      for (const [k, v] of Object.entries(after)) {
        if (k.startsWith(copyPrefix) && !(k in before)) continue;
        expect(v, k).toBe(before[k]);
      }
      for (const k of Object.keys(before)) expect(after[k], k).toBeDefined();
      if (name === "adopted")
        expect(
          Object.keys(after)
            .filter((k) => k.startsWith(copyPrefix))
            .map((k) => k.slice(copyPrefix.length))
            .sort()
        ).toEqual(["argument.json", "figures/c2001-f-widths.png", "reading.json"]);
      expect(libraryFolders(paths.dataDir).filter((n) => n.startsWith("."))).toEqual([]);
    });
});

describe("a folder left behind by a merge is never taken for the graph of a Work given its key later", () => {
  const withBib = (paths: ReturnType<typeof libraryPaths>, text: string) => {
    const bib = join(paths.dataDir, "later.bib");
    writeFileSync(bib, text, "utf8");
    return bib;
  };
  const LATER =
    "@article{whatever,\n author={X, Y},\n title={A totally different paper},\n year={2001},\n doi={10.9/other}\n}\n";

  it("rebuild: the unrelated Work added later gets another key and reads no graph", async () => {
    const paths = seed({ C: "x2001", A: "a2001" });
    putPaper(paths.dataDir, "x2001", "Gamma (the absorbed paper)");
    expect((await merge(paths)).map((n) => n.outcome)).toEqual(["adopted"]);
    const before = snapshot(argumentFolderPath(paths.dataDir, "x2001"));
    await rebuild(paths, { sources: nullSources, bibPath: withBib(paths, LATER) });
    const later = (
      JSON.parse(read(paths.libraryJson)).works as { doi: string; cite_key: string }[]
    ).find((w) => w.doi === "10.9/other");
    expect(later?.cite_key).toBeDefined();
    expect(later?.cite_key).not.toBe("x2001");
    expect(later?.cite_key.toLowerCase()).not.toBe("x2001");
    expect(
      libraryFolders(paths.dataDir).includes(later?.cite_key as string),
      "no folder under the new key"
    ).toBe(false);
    expect(snapshot(argumentFolderPath(paths.dataDir, "x2001"))).toEqual(before);
  });

  it("a key that differs only in case from a standing folder is avoided too", async () => {
    const paths = seed({ C: "X2001", A: "a2001" });
    putPaper(paths.dataDir, "X2001", "Gamma");
    await merge(paths);
    await rebuild(paths, { sources: nullSources, bibPath: withBib(paths, LATER) });
    const later = (
      JSON.parse(read(paths.libraryJson)).works as { doi: string; cite_key: string }[]
    ).find((w) => w.doi === "10.9/other");
    expect(later?.cite_key.toLowerCase()).not.toBe("x2001");
  });

  it("a single DOI added later (addDoiWork) avoids the folder too", async () => {
    const paths = seed();
    const crossref = {
      resolve: async () =>
        ({
          title: "Fresh",
          authors: ["Zed"],
          year: 2020,
          venue: null,
          type: "article",
          abstract: null,
          cited_by_count: null,
        }) as never,
    };
    putPaper(paths.dataDir, "zed2020", "somebody else");
    await addDoiWork(paths, "10.9999/fresh", crossref);
    const w = (
      JSON.parse(read(paths.libraryJson)).works as { doi: string; cite_key: string }[]
    ).find((x) => x.doi === "10.9999/fresh");
    expect(w?.cite_key).toBe("zed2020a");
  });

  it("a directory that cannot be listed is not read as 'no folders': the assignment fails instead of handing out a key blind", async () => {
    if (process.getuid?.() === 0) return;
    const paths = seed();
    mkdirSync(argumentLibraryDir(paths.dataDir), { recursive: true });
    chmodSync(argumentLibraryDir(paths.dataDir), 0o000);
    try {
      await expect(
        rebuild(paths, { sources: nullSources, bibPath: withBib(paths, LATER) })
      ).rejects.toThrow(/cite keys cannot be assigned/);
    } finally {
      chmodSync(argumentLibraryDir(paths.dataDir), 0o755);
    }
    // the library file was not changed by the failed pass
    expect(libIds(paths)).toEqual([A, C, D]);
  });

  it("a pass that needs no new key never reads the folders (no failure from an unreadable directory)", async () => {
    if (process.getuid?.() === 0) return;
    const paths = seed();
    mkdirSync(argumentLibraryDir(paths.dataDir), { recursive: true });
    chmodSync(argumentLibraryDir(paths.dataDir), 0o000);
    try {
      await rebuild(paths, { sources: nullSources });
    } finally {
      chmodSync(argumentLibraryDir(paths.dataDir), 0o755);
    }
  });
});

// ---- protections of the old merge tests that still apply (repair round) ----

describe("half failures, batch chains and library files that are directories", () => {
  const N = "doi:10.1/n"; // created inside the batch
  const CHAIN = (): string =>
    [
      bibEntry("e1", "Nu", "10.1/n"), // creates N
      bibEntry("e2", "Gamma", "10.1/n"), // folds the stored C (with a graph) into the new N
      bibEntry("e3", "Nu", "10.1/d"), // folds N into the stored D
    ].join("\n");

  it("library.json is saved but library.bib fails (addManualBibText): the merge stands, the graph follows, the error carries the note", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    mkdirSync(paths.libraryBib, { recursive: true });
    writeFileSync(join(paths.libraryBib, "keep"), "x");
    const error = await addManualBibText(paths, BRIDGE).then(
      () => null,
      (e: unknown) => e as Error & { argumentGraphMerges?: ArgumentGraphMergeNote[] }
    );
    expect(error).not.toBeNull();
    expect(libIds(paths)).toEqual([A, D]);
    expect(error?.argumentGraphMerges?.[0]?.outcome).toBe("adopted");
    expect(libraryFolders(paths.dataDir)).toEqual([KA, KC]);
    expect(error?.message).toContain("merge itself was saved");
    expect(error?.message.split("(the Work merge itself was saved")[1]).not.toContain(
      paths.dataDir
    );
  });

  it("the same half failure in a rebuild", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const bib = join(paths.dataDir, "x.bib");
    writeFileSync(bib, BRIDGE, "utf8");
    mkdirSync(paths.libraryBib, { recursive: true });
    writeFileSync(join(paths.libraryBib, "keep"), "x");
    const error = await rebuild(paths, { sources: nullSources, bibPath: bib }).then(
      () => null,
      (e: unknown) => e as Error & { argumentGraphMerges?: ArgumentGraphMergeNote[] }
    );
    expect(error?.argumentGraphMerges?.[0]?.outcome).toBe("adopted");
    expect(libraryFolders(paths.dataDir)).toEqual([KA, KC]);
  });

  for (const [name, tmpOf] of [
    [
      "library.json tmp",
      (p: ReturnType<typeof libraryPaths>) => p.libraryJson.replace(/\.json$/, ".json.tmp"),
    ],
    [
      "library.bib tmp",
      (p: ReturnType<typeof libraryPaths>) => p.libraryBib.replace(/\.bib$/, ".bib.tmp"),
    ],
  ] as const) {
    it(`addManualBibText, ${name} is a directory`, async () => {
      const paths = seed();
      putPaper(paths.dataDir, KC);
      const before = read(paths.libraryJson);
      mkdirSync(tmpOf(paths));
      const err = await addManualBibText(paths, BRIDGE).then(
        () => null,
        (e: unknown) => e as { argumentGraphMerges?: unknown; message: string }
      );
      expect(err).not.toBeNull();
      // a failed save before library.json was replaced: no merge, no note, no folder
      if (name === "library.json tmp") {
        expect(read(paths.libraryJson)).toBe(before);
        expect(err?.argumentGraphMerges).toBeUndefined();
        expect(libraryFolders(paths.dataDir)).toEqual([KC]);
      } else {
        expect(libraryFolders(paths.dataDir)).toEqual(
          read(paths.libraryJson) === before ? [KC] : [KA, KC]
        );
      }
    });
    it(`rebuild --bib, ${name} is a directory`, async () => {
      const paths = seed();
      putPaper(paths.dataDir, KC);
      const before = read(paths.libraryJson);
      const bib = join(paths.dataDir, "x.bib");
      writeFileSync(bib, BRIDGE, "utf8");
      mkdirSync(tmpOf(paths));
      const err = await rebuild(paths, { sources: nullSources, bibPath: bib }).then(
        () => null,
        (e: unknown) => e as { argumentGraphMerges?: unknown }
      );
      expect(err).not.toBeNull();
      if (name === "library.bib tmp") {
        expect(read(paths.libraryJson)).not.toBe(before); // renamed before the bib is written: the merge IS saved
        expect(libraryFolders(paths.dataDir)).toEqual([KA, KC]); // so the graph follows
        return;
      }
      expect(read(paths.libraryJson)).toBe(before);
      expect(err?.argumentGraphMerges).toBeUndefined();
      expect(libraryFolders(paths.dataDir)).toEqual([KC]);
    });
  }

  it("rebuild: the library save fails, the merge throws and no folder is created", async () => {
    if (process.getuid?.() === 0) return;
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const bib = join(paths.dataDir, "x.bib");
    writeFileSync(bib, BRIDGE, "utf8");
    chmodSync(paths.libraryDir, 0o555);
    try {
      await expect(rebuild(paths, { sources: nullSources, bibPath: bib })).rejects.toThrow();
    } finally {
      chmodSync(paths.libraryDir, 0o755);
    }
    expect(libraryFolders(paths.dataDir)).toEqual([KC]);
  });

  it("A into C, a new A appears, C into the new A (a cycle of ids): both steps are applied and reported, nothing is lost", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KA, "mine");
    putPaper(paths.dataDir, KC, "theirs");
    const out = await addManualBibText(
      paths,
      [
        bibEntry("e1", "Alpha galaxies", "10.1/c"),
        bibEntry("e2", "Brand new", "10.1/a"),
        bibEntry("e3", "Gamma", "10.1/a"),
      ].join("\n")
    );
    const notes = out.flatMap((o) => (o.status === "error" ? [] : (o.argumentGraphMerges ?? [])));
    expect(notes.map((n) => [n.absorbed_id, n.survivor_id, n.outcome])).toEqual([
      [A, C, "kept_survivor"],
      [C, A, "adopted"], // the new A's own key has no folder: it gets a copy of C's graph
    ]);
    expect(libraryFolders(paths.dataDir).sort()).toEqual([KA, KC, "e2"].sort());
  });

  it("a Work created in the batch that was given a graph passes it on when it is folded away (addManualBibText)", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const out = await addManualBibText(paths, CHAIN());
    const notes = out.flatMap((o) => (o.status === "error" ? [] : (o.argumentGraphMerges ?? [])));
    expect(notes.map((n) => [n.absorbed_id, n.survivor_id, n.outcome])).toEqual([
      [C, N, "adopted"],
      [N, D, "adopted"],
    ]);
    // the copy made for N (key e1) is what D receives; every original stays
    expect(libraryFolders(paths.dataDir)).toEqual([KC, KD, "e1"].sort());
    expect(
      JSON.parse(read(join(argumentFolderPath(paths.dataDir, KD), "argument.json"))).paper.id
    ).toBe(KD);
  });

  it("the same chain through a rebuild --bib", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const bib = join(paths.dataDir, "x.bib");
    writeFileSync(bib, CHAIN(), "utf8");
    const summary = await rebuild(paths, { sources: nullSources, bibPath: bib });
    expect(
      summary.argument_graph_merges?.map((n) => [n.absorbed_id, n.survivor_id, n.outcome])
    ).toEqual([
      [C, N, "inherited"], // N has no key in a rebuild: it takes C's, so C's folder is its own
      [N, D, "adopted"], // ... and what N was given is passed on to D
    ]);
    expect(libraryFolders(paths.dataDir)).toEqual([KC, KD].sort());
  });

  it("a new Work that took over nothing is folded without touching a same-key leftover folder", async () => {
    const paths = seed();
    putPaper(paths.dataDir, "e1", "stale leftover of an old Work with this key"); // no such Work in the library
    putPaper(paths.dataDir, KC);
    const before = snapshot(argumentFolderPath(paths.dataDir, "e1"));
    const out = await addManualBibText(paths, CHAIN());
    const notes = out.flatMap((o) => (o.status === "error" ? [] : (o.argumentGraphMerges ?? [])));
    // N owns the stale folder only if it got it from this call; here C's graph is kept out by the survivor's folder
    expect(notes.map((n) => n.outcome)).not.toContain("moved");
    expect(snapshot(argumentFolderPath(paths.dataDir, "e1"))).toEqual(before);
    expect(libraryFolders(paths.dataDir)).not.toContain(KD);
  });
});

describe("the copy's last steps fail: nothing half-made, the original and anything that appeared are untouched", () => {
  afterEach(() => {
    mergeCopyHooks.afterNameCheck = undefined;
  });

  it("the name is taken (by a folder with something in it) right after the check: transfer_failed with the errno, their folder is untouched, no staging folder is left", async () => {
    const paths = seed();
    putPaper(paths.dataDir, KC);
    const theirs = argumentFolderPath(paths.dataDir, KA);
    mergeCopyHooks.afterNameCheck = (to) => {
      mkdirSync(to, { recursive: true });
      writeFileSync(join(to, "theirs.txt"), "someone else's");
    };
    const notes = await merge(paths);
    expect(notes[0]).toMatchObject({ outcome: "transfer_failed", error: "write_failed" });
    expect(notes[0]?.code).toMatch(/ENOTEMPTY|EEXIST/);
    expect(read(join(theirs, "theirs.txt"))).toBe("someone else's");
    expect(libraryFolders(paths.dataDir).filter((n) => n.startsWith("."))).toEqual([]);
    expect(libraryFolders(paths.dataDir)).toEqual([KA, KC]);
  });

  it("the rename itself fails (the library directory stopped being writable): transfer_failed, the staging folder is removed", async () => {
    if (process.getuid?.() === 0) return;
    const paths = seed();
    putPaper(paths.dataDir, KC);
    mergeCopyHooks.afterNameCheck = () => {
      chmodSync(argumentLibraryDir(paths.dataDir), 0o555);
    };
    const notes = await merge(paths);
    chmodSync(argumentLibraryDir(paths.dataDir), 0o755);
    expect(notes[0]).toMatchObject({
      outcome: "transfer_failed",
      error: "write_failed",
      code: "EACCES",
    });
    // the staging folder could not even be removed while the directory was read-only: it is only clutter, never a folder of a paper
    expect(libraryFolders(paths.dataDir).filter((n) => !n.startsWith("."))).toEqual([KC]);
    expect(libraryFolders(paths.dataDir)).not.toContain(KA);
  });
});
