/**
 * What happens to Work-owned argument graphs when two Works are merged (ADR 0009; sci-skills-alignment ticket 07; contracts
 * "与 sci-skills 对齐" 第一款).
 *
 * The merge itself is `LibraryStore.upsert`: a record that matches two stored Works folds the later into the first (the
 * survivor). A Work's graph is the folder `argument-library/<its cite key>/`, so what a merge does to a graph follows from the
 * two cite keys. The folds are handled AFTER the library file was saved (a failed library save finds every folder where it
 * was), one fold at a time in the order they happened (a chain is not collapsed).
 *
 * Nothing is ever moved, renamed, overwritten or deleted. Per fold (`absorbedKey` is the absorbed Work's key at the fold):
 *
 * - no key, an unusable key, or no `argument.json` under it: no new-format graph, nothing to report;
 * - the survivor's key is the same, or another Work still in the library has it: one folder, one owner. Nothing to report,
 *   except that a survivor that had NO key and took the absorbed one with the merge is told `inherited` (the folder is its
 *   own now; no reference changes);
 * - the absorbed graph cannot be read (a system error, a FIFO, a link, a bad file): `transfer_failed`, nothing is touched;
 * - the survivor has a graph: `kept_survivor`, the absorbed folder stays, unshown (`survivor_unreadable` when the survivor's
 *   file is there but cannot be read: it is never replaced);
 * - the survivor has none and its own folder does not exist: `adopted`. The absorbed `argument.json` (`paper.id` set to the
 *   survivor's key), `reading.json` and `figures/` are COPIED into a staging folder inside the library directory, which is
 *   renamed into the survivor's folder only while that name is still free; a failure removes the staging folder and reports
 *   `transfer_failed`. The absorbed folder stays where it is, unshown;
 * - the survivor has none but its folder exists, or its key cannot name a folder: `left_in_place` (`error` says why).
 *
 * The references to the absorbed key (proposals, Papers, link-list links and Audit Notes) are counted into `impact` for every
 * note in which the absorbed folder stays while its Work is gone; they are not rewritten. The old-format graph
 * (`argument-graphs/<work id>.json`) of an absorbed Work is read only: it stays where it is (`legacy_left`).
 *
 * Nothing here throws: every problem is a note.
 */

import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import {
  type ArgumentGraphMergeNote,
  type SharedArgumentFile,
  sharedArgumentProblems,
} from "@argelanderspace/contracts";
import { ArgumentGraphFileError, argumentGraphPath } from "../argument-graphs/store.js";
import {
  type LibraryPaths,
  type LibraryStore,
  libraryJsonWasReplaced,
  type Work,
  type WorkFold,
} from "../library/store.js";
import { readRegularFile } from "../regular-file.js";
import { citationImpactOf, citationStandingAt } from "./citation.js";
import {
  ARGUMENT_FILE,
  ArgumentLibraryFileError,
  argumentFolderName,
  argumentLibraryDir,
  FIGURES_DIR,
  READING_FILE,
  readArgumentFolder,
  readLegacyArgumentGraph,
  serializeArgumentFile,
} from "./store.js";

/** A leftover staging folder older than this is a crash residue, not another process mid-copy. */
const STALE_STAGE_MS = 60 * 60 * 1000;
const STAGE_NAME = /^\.adopt-[0-9a-f]{16}\.tmp$/;

/** Remove this module's own staging folders that a crashed run left behind (older than an hour). */
function cleanStaleStages(dataDir: string): void {
  try {
    const dir = argumentLibraryDir(dataDir);
    for (const name of readdirSync(dir)) {
      if (!STAGE_NAME.test(name)) continue;
      try {
        const path = join(dir, name);
        const st = lstatSync(path);
        if (st.isDirectory() && Date.now() - st.mtimeMs > STALE_STAGE_MS)
          rmSync(path, { recursive: true, force: true });
      } catch {
        /* a staging folder that cannot be inspected or removed stays; it is only clutter */
      }
    }
  } catch {
    /* no library directory yet */
  }
}

/** Whether anything is at `path` (a link counts, whether or not it leads anywhere). */
function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** A folder is only read through when it is a real directory, not a link to somewhere else. */
function isRealDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

type FolderState =
  | { kind: "none" }
  | { kind: "graph"; file: SharedArgumentFile }
  | { kind: "unreadable" }
  | { kind: "name_collision" }
  | { kind: "unusable_key" };

/** Whether the key's folder holds an `argument.json`, told apart from "could not tell" (never "none" on a system error). */
function folderState(dataDir: string, key: string): FolderState {
  try {
    const state = readArgumentFolder(dataDir, key);
    return state.argument === null
      ? { kind: "none" }
      : { kind: "graph", file: state.argument.file };
  } catch (err) {
    if (err instanceof ArgumentLibraryFileError) {
      if (err.kind === "unsafe_key") return { kind: "unusable_key" };
      if (err.kind === "name_collision") return { kind: "name_collision" };
    }
    return { kind: "unreadable" };
  }
}

type Adoption =
  | { kind: "adopted"; skipped: number }
  | { kind: "failed"; error: "absorbed_unreadable" | "write_failed" };

/**
 * Copy the absorbed paper's files into a staging folder and rename it into the survivor's folder. Called only when the
 * survivor's folder name is free. A failure removes the staging folder; nothing else is ever created.
 */
function adoptByCopy(
  dataDir: string,
  absorbedKey: string,
  survivorKey: string,
  source: SharedArgumentFile
): Adoption {
  const libraryDir = argumentLibraryDir(dataDir);
  const from = join(libraryDir, argumentFolderName(absorbedKey));
  const to = join(libraryDir, argumentFolderName(survivorKey));
  // Not through a link: the absorbed folder and its figures are only copied when they are what they look like.
  if (!isRealDirectory(from)) return { kind: "failed", error: "absorbed_unreadable" };
  const stage = join(libraryDir, `.adopt-${randomBytes(8).toString("hex")}.tmp`);
  let made = false;
  const fail = (error: "absorbed_unreadable" | "write_failed"): Adoption => {
    if (made) {
      try {
        rmSync(stage, { recursive: true, force: true });
      } catch {
        /* only clutter */
      }
    }
    return { kind: "failed", error };
  };
  try {
    mkdirSync(stage);
    made = true;
    const argument: SharedArgumentFile = {
      ...source,
      paper: { ...source.paper, id: survivorKey },
    };
    if (sharedArgumentProblems(argument).length > 0) return fail("write_failed");
    writeFileSync(join(stage, ARGUMENT_FILE), serializeArgumentFile(argument), {
      encoding: "utf8",
      flag: "wx",
    });
    let reading: Buffer | null;
    try {
      reading = readRegularFile(join(from, READING_FILE));
    } catch {
      return fail("absorbed_unreadable"); // present but unreadable: the copy would silently lack it
    }
    if (reading !== null) writeFileSync(join(stage, READING_FILE), reading, { flag: "wx" });
    let skipped = 0;
    const figuresFrom = join(from, FIGURES_DIR);
    if (exists(figuresFrom)) {
      if (!isRealDirectory(figuresFrom)) skipped += 1;
      else {
        mkdirSync(join(stage, FIGURES_DIR));
        let names: string[];
        try {
          names = readdirSync(figuresFrom);
        } catch {
          return fail("absorbed_unreadable");
        }
        for (const name of names) {
          const path = join(figuresFrom, name);
          let bytes: Buffer | null;
          try {
            if (!lstatSync(path).isFile()) {
              skipped += 1;
              continue;
            }
            bytes = readRegularFile(path);
          } catch {
            return fail("absorbed_unreadable"); // a source that cannot be read is not a failed write
          }
          if (bytes === null) return fail("absorbed_unreadable");
          writeFileSync(join(stage, FIGURES_DIR, name), bytes, { flag: "wx" });
        }
      }
    }
    // The name must still be free right before it is taken (a rename would also replace an empty folder there).
    if (exists(to)) return fail("write_failed");
    renameSync(stage, to);
    return { kind: "adopted", skipped };
  } catch {
    return fail("write_failed");
  }
}

function folderPath(dataDir: string, key: string | null): string {
  if (key === null || key === "") return "";
  try {
    return join(argumentLibraryDir(dataDir), argumentFolderName(key));
  } catch {
    return "";
  }
}

/** The impact of the absorbed key's folder staying behind its gone Work: every citation of its cards. */
function impactOf(paths: LibraryPaths, key: string): ArgumentGraphMergeNote["impact"] {
  if (paths.projectRoot === undefined) return { state: "unknown" };
  try {
    return citationImpactOf(citationStandingAt(paths.dataDir, paths.projectRoot, key));
  } catch {
    return { state: "unknown" };
  }
}

/** The old-format graph of the absorbed Work, left where it is (read only: never moved, rewritten or deleted). */
function legacyNote(dataDir: string, fold: WorkFold): ArgumentGraphMergeNote | null {
  let file: string;
  try {
    file = argumentGraphPath(dataDir, fold.absorbed);
  } catch {
    return null; // an id that cannot be a file name has no old graph
  }
  const base = {
    outcome: "legacy_left" as const,
    absorbed_id: fold.absorbed,
    survivor_id: fold.survivor,
    absorbed_file: file,
    survivor_file: "",
  };
  try {
    const graph = readLegacyArgumentGraph(dataDir, fold.absorbed);
    return graph === null || graph.arguments.length === 0 ? null : base;
  } catch (err) {
    if (err instanceof ArgumentGraphFileError && err.kind === "unsafe_id") return null;
    return { ...base, error: "absorbed_unreadable" };
  }
}

/** The new-format note of one fold, `null` when there is nothing to say. */
function keyedNote(
  paths: LibraryPaths,
  fold: WorkFold,
  survivorKey: string | null,
  keyHeldByAnother: (key: string) => boolean
): ArgumentGraphMergeNote | null {
  const dataDir = paths.dataDir;
  const absorbedKey = fold.absorbedKey ?? null;
  if (absorbedKey === null || absorbedKey === "") return null;
  const absorbedFolder = folderPath(dataDir, absorbedKey);
  if (absorbedFolder === "") return null; // a key that cannot name a folder has no graph
  const survivorFolder = folderPath(dataDir, survivorKey);
  const base = {
    absorbed_id: fold.absorbed,
    survivor_id: fold.survivor,
    absorbed_file: absorbedFolder,
    survivor_file: survivorFolder,
    absorbed_key: absorbedKey,
    survivor_key: survivorKey,
  };
  const absorbed = folderState(dataDir, absorbedKey);
  if (absorbed.kind === "none") return null;
  if (absorbed.kind !== "graph")
    // A folder that is there but cannot be read may be someone's only copy: said, never touched.
    return {
      ...base,
      outcome: "transfer_failed",
      error: absorbed.kind === "name_collision" ? "name_collision" : "absorbed_unreadable",
      impact: impactOf(paths, absorbedKey),
    };
  if (survivorKey === absorbedKey) {
    // The merge gave the survivor the absorbed Work's key: the folder is the survivor's own now.
    return (fold.survivorKeyBefore ?? null) === null ? { ...base, outcome: "inherited" } : null;
  }
  // One folder, one owner: another Work still in the library carries the absorbed key.
  if (keyHeldByAnother(absorbedKey)) return null;
  const left = (error: NonNullable<ArgumentGraphMergeNote["error"]>): ArgumentGraphMergeNote => ({
    ...base,
    outcome: "left_in_place",
    error,
    impact: impactOf(paths, absorbedKey),
  });
  if (survivorKey === null || survivorKey === "") return left("survivor_name_unusable");
  const survivor = folderState(dataDir, survivorKey);
  if (survivor.kind === "unusable_key") return left("survivor_name_unusable");
  if (survivor.kind === "name_collision") return left("name_collision");
  if (survivor.kind === "graph" || survivor.kind === "unreadable")
    // Its graph (or one that cannot be read, which is never replaced) stays the survivor's.
    return {
      ...base,
      outcome: "kept_survivor",
      ...(survivor.kind === "unreadable" ? { survivor_unreadable: true } : {}),
      impact: impactOf(paths, absorbedKey),
    };
  // The survivor has no graph. Nothing is put into a folder that already has something in it.
  if (exists(survivorFolder)) return left("survivor_folder_exists");
  const done = adoptByCopy(dataDir, absorbedKey, survivorKey, absorbed.file);
  if (done.kind === "failed")
    return {
      ...base,
      outcome: "transfer_failed",
      error: done.error,
      impact: impactOf(paths, absorbedKey),
    };
  return {
    ...base,
    outcome: "adopted",
    ...(done.skipped > 0 ? { skipped_files: done.skipped } : {}),
    impact: impactOf(paths, absorbedKey),
  };
}

export interface FoldNote {
  fold: WorkFold;
  note: ArgumentGraphMergeNote;
}

/**
 * Follow every fold of a saved merge, one step at a time in the order they happened, and EMPTY `store.folds` (a second call
 * on the same store reports nothing again). Call it only after the library file holding the merge was written. Never throws.
 * Returns the fold each note belongs to, in order.
 *
 * Whose graph a fold may touch: a Work that was in the library file when the store was loaded owns whatever folder carries
 * its key (and the old-format file carrying its id). A Work created in this batch owns none (its key or id may be one a
 * folded-away Work had) UNLESS an earlier step of this very call gave it a folder (`inherited`, `adopted`): only then is the
 * folder under its key that graph, and the next fold of it carries on (tracked by Work object, never by id).
 */
export function followFolds(paths: LibraryPaths, store: LibraryStore): FoldNote[] {
  const todo = store.folds.splice(0, store.folds.length);
  if (todo.length === 0) return [];
  cleanStaleStages(paths.dataDir);
  const out: FoldNote[] = [];
  const took = new Set<object>(); // Work objects that received a graph in this call
  for (const fold of todo) {
    const owns = fold.stored || (fold.absorbedWork !== undefined && took.has(fold.absorbedWork));
    if (!owns) continue;
    try {
      const survivorKey =
        fold.survivorKeyAfter !== undefined
          ? fold.survivorKeyAfter
          : ((fold.survivorWork as Work | undefined)?.cite_key ?? null);
      const holder = (key: string): boolean =>
        store.works.some((w) => w.cite_key === key && w !== (fold.absorbedWork as Work));
      const notes = [keyedNote(paths, fold, survivorKey, holder), legacyNote(paths.dataDir, fold)];
      for (const note of notes) {
        if (note === null) continue;
        out.push({ fold, note });
        if (
          (note.outcome === "inherited" || note.outcome === "adopted") &&
          fold.survivorWork !== undefined
        )
          took.add(fold.survivorWork);
      }
    } catch {
      /* a note that could not even be worked out is not invented; the library merge itself stands */
    }
  }
  return out;
}

/** {@link followFolds} without the fold each note belongs to. */
export function followWorkFolds(
  paths: LibraryPaths,
  store: LibraryStore
): ArgumentGraphMergeNote[] {
  return followFolds(paths, store).map((x) => x.note);
}

/**
 * A library save threw. When library.json was nevertheless replaced (the save flagged the error; it renames it before it writes
 * library.bib), the merge is part of the library and its graphs must follow: do it, put the notes on the error
 * (`argumentGraphMerges`) and say so in its message (paths relative to the data directory). The error is returned
 * for the caller to throw; nothing else changes about it.
 */
export function followFoldsAfterFailedSave(
  paths: LibraryPaths,
  store: LibraryStore,
  error: unknown
): unknown {
  if (store.folds.length === 0 || !(error instanceof Error)) return error;
  // The save itself recorded that library.json was renamed into place; nothing is inferred from file contents.
  if (!libraryJsonWasReplaced(error)) return error;
  return attachMergeNotes(paths.dataDir, error, followWorkFolds(paths, store));
}

/** Put the notes of an already saved (and followed) merge on an error that happened afterwards. Returns the error. */
export function attachMergeNotes(
  dataDir: string,
  error: unknown,
  notes: ArgumentGraphMergeNote[]
): unknown {
  if (notes.length === 0 || !(error instanceof Error)) return error;
  (error as Error & { argumentGraphMerges?: ArgumentGraphMergeNote[] }).argumentGraphMerges = notes;
  error.message += ` (the Work merge itself was saved. ${notes
    .map((n) => describeArgumentGraphMerge(relativeMergeNote(dataDir, n)))
    .join(" ")})`;
  return error;
}

/** The same note with both locations relative to the data directory, for clients. */
export function relativeMergeNote(
  dataDir: string,
  note: ArgumentGraphMergeNote
): ArgumentGraphMergeNote {
  const rel = (p: string) => (p === "" ? "" : relative(dataDir, p).split(sep).join("/"));
  return {
    ...note,
    absorbed_file: rel(note.absorbed_file),
    survivor_file: rel(note.survivor_file),
  };
}

const ERROR_TEXT: Record<NonNullable<ArgumentGraphMergeNote["error"]>, string> = {
  absorbed_unreadable: "it could not be read",
  survivor_name_unusable: "the surviving Work has no cite key that can name a folder",
  write_failed: "the copy could not be written",
  name_collision: "a folder that differs only in case or Unicode form is there",
  survivor_folder_exists: "the surviving Work's folder already exists",
};

/** How many references name the absorbed key, as a sentence tail ("" when none or told elsewhere). */
function impactText(note: ArgumentGraphMergeNote): string {
  const impact = note.impact;
  if (impact === undefined) return "";
  if (impact.state === "unknown")
    return " How many references name its cards could not be found out.";
  const parts: string[] = [];
  if ((impact.broken ?? 0) > 0)
    parts.push(`${impact.broken} place(s) in proposals and Papers cite its cards`);
  if (impact.state === "member") {
    if ((impact.links ?? 0) > 0) parts.push(`${impact.links} link(s) in the link list`);
    if ((impact.notes ?? 0) > 0) parts.push(`${impact.notes} Audit Note(s) in the link list`);
  }
  if ((impact.unreadable ?? 0) > 0)
    parts.push(`at least that many: ${impact.unreadable} file(s) could not be read`);
  return parts.length === 0
    ? ""
    : ` References are not rewritten: ${parts.join("; ")} name its key, no Work shows that folder now.`;
}

/** One English sentence for a note (CLI, logs, error messages, tool results). */
export function describeArgumentGraphMerge(note: ArgumentGraphMergeNote): string {
  const who = `${note.absorbed_id} was merged into ${note.survivor_id}`;
  switch (note.outcome) {
    case "moved":
      return note.absorbed_file_left === true
        ? `${who}; its argument graph now belongs to ${note.survivor_id} (${note.survivor_file}), but the original file could not be removed and is still at ${note.absorbed_file}, unused.`
        : `${who}; its argument graph was moved to ${note.survivor_id} (${note.survivor_file}).`;
    case "inherited":
      return `${who} and ${note.survivor_id} took over its cite key ${JSON.stringify(note.absorbed_key)}, so its argument graph folder ${note.absorbed_file} is now ${note.survivor_id}'s own.`;
    case "adopted":
      return `${who}; ${note.survivor_id} had no argument graph, so a copy of it was made at ${note.survivor_file}. The original stays at ${note.absorbed_file}, not shown and not deleted.${note.skipped_files ? ` ${note.skipped_files} entr(ies) of its figures/ that were not plain files were not copied.` : ""}${impactText(note)}`;
    case "kept_survivor":
      return `${who}; both had an argument graph${note.survivor_unreadable === true ? " (the file of the surviving Work could not be read and was not replaced)" : ""}. ${note.survivor_id}'s was kept; the one of ${note.absorbed_id} stays on disk at ${note.absorbed_file}, not shown and not deleted.${impactText(note)}`;
    case "left_in_place":
      return `${who}; ${note.survivor_id} has no argument graph but none was copied (${ERROR_TEXT[note.error ?? "write_failed"]}). The graph of ${note.absorbed_id} stays at ${note.absorbed_file}, not shown and not deleted.${impactText(note)}`;
    case "transfer_failed":
      return `${who}; its argument graph could not be copied (${ERROR_TEXT[note.error ?? "write_failed"]}). It is untouched at ${note.absorbed_file}.${impactText(note)}`;
    case "legacy_left":
      return `${who}; it had an argument graph in the old format${note.error ? " (its file could not be read)" : ""}. Old-format files are read only and are never moved, so it stays at ${note.absorbed_file}, not shown and not deleted.`;
  }
}
