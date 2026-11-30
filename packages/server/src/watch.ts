/**
 * External-write watcher (Stage 3; plans sub-fingerprint added in Stage 4;
 * annotations sub-fingerprint in Stage 8): agents writing through the CLI
 * mutate `<dataDir>/library/library.json` (atomic tmp+rename),
 * `<dataDir>/output/<docId>/<docId>.json`, and `<statusDir>/plans.json`
 * directly, bypassing the server — so no in-process mutation fires and WS
 * clients never learn about the change. `createServer` runs this watcher and
 * rebroadcasts: library-side changes as `library.changed` "external",
 * plans-side as `plan.changed` "external", annotations-side as one
 * `annotation.changed` "external" per changed doc, and writer-side (Stage 10)
 * as `writer.changed` per changed manuscript / a templates-dir flag.
 *
 * Implementation: a polling fingerprint, not `fs.watch`. A non-recursive
 * `fs.watch` on `output/` misses `<docId>.json` landing inside a doc
 * directory that already exists (the upload layout: the directory is created
 * first, the JSON written into it later), and per-directory watchers are far
 * more machinery than this needs; a poll is deterministic in tests.
 *
 * The sub-fingerprints are compared independently so the rebroadcast
 * names the right domain: the library one is `library/library.json`'s
 * mtime+size plus the `output/` first-level directory listing with each
 * `<dir>/<dir>.json`'s mtime+size; the plans one is `status/plans.json`'s
 * mtime+size; the annotations one is each `annotations/<docId>/current.json`'s
 * mtime+size, PER DOC — the callback carries the changed doc ids so the
 * broadcast can name the doc; the argument-graph one (ADR 0009) is each
 * `argument-graphs/<encoded work id>.json`'s mtime+size, PER WORK, the callback
 * carrying the decoded work ids; the argument-library one (ADR 0017) is per cite key, see
 * {@link argumentLibraryFingerprint}. `archive/` is deliberately NOT observed
 * (archives are server-produced, immutable, and invisible to readers), and
 * the watcher only notifies — archiving itself happens on the REST access
 * path (roadmap §4), never here. Missing entries are tolerated (a
 * nonexistent directory is an empty fingerprint). The first poll only
 * establishes the baseline. The server's own writes re-trigger it too —
 * accepted: the frontend reload is idempotent.
 */

import { type Dirent, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { LINK_LIST_FILE } from "@argelanderspace/contracts";
import {
  ARGUMENT_FILE,
  argumentGraphPath,
  argumentLibraryDir,
  decodeFolderName,
  FIGURES_DIR,
  LIBRARY_FILE,
  listArgumentGraphWorkIds,
  papersFingerprint,
  plansPath,
  proposalsFingerprint,
  READING_FILE,
  SHORTS_DIR,
  WRITING_DIR,
} from "@argelanderspace/core";
import { intakeChecklistState } from "./intake-state.js";

export interface WatcherOptions {
  dataDir: string;
  /** The plan page's status dir (`plans.json` inside); `statusDirFor(dataDir)`. */
  statusDir: string;
  /** Poll interval in ms (default 1500); tests inject ~50. */
  intervalMs?: number;
  /** Called once per poll in which the library sub-fingerprint changed. */
  onLibraryChange: () => void;
  /** Called once per poll in which the plans sub-fingerprint changed. */
  onPlansChange: () => void;
  /** Called once per poll in which any doc's annotations `current.json`
   *  changed (created/rewritten/deleted), with those doc ids (sorted). */
  onAnnotationsChange: (docIds: string[]) => void;
  /** Called once per poll in which writer manuscripts or the templates dir
   *  changed (Stage 10). `ids` = changed/created/deleted manuscript ids
   *  (sorted); `templates: true` marks a templates-dir change. Assets are
   *  deliberately NOT fingerprinted (epoch-review D4). Optional: pre-Stage-10
   *  callers don't observe the domain. */
  onWriterChange?: (changes: { ids: string[]; templates: boolean }) => void;
  /** Called once per poll in which any Work's argument-graph file changed
   *  (created/rewritten/deleted), with those Work ids (decoded, sorted).
   *  Optional: pre-argument-graph callers don't observe the domain. */
  onArgumentGraphChange?: (workIds: string[]) => void;
  /** Called once per poll in which any paper folder of the argument library (`argument-library/<cite key>/`: its
   *  `argument.json`, `reading.json` or `figures/`) changed (created/rewritten/deleted — by the server's own PUT, a
   *  research skill or a hand edit), with those cite keys (decoded, sorted). Optional like the other domains. */
  onArgumentLibraryChange?: (keys: string[]) => void;
  /** Called once per poll in which a file of the argument library beside the paper folders changed: `library.json`,
   *  the link list (`links.json`), `shorts/` or `writing/` (a file created, rewritten or deleted in it, by the server, a
   *  research skill or a hand edit), with the parts that changed. Optional like the other domains. */
  onArgumentLibraryFilesChange?: (parts: ArgumentLibraryPart[]) => void;
  /** The Project root whose intake checklist (`argelanderspace-intake.md`) is watched for appearing, disappearing or
   *  becoming unreadable (project-intake ticket 06): existence only, never the content. Needs `onIntakeChange`. */
  projectRoot?: string;
  /** Called once per poll in which the checklist's state (`present` / `absent` / `unknown`) changed. */
  onIntakeChange?: () => void;
  /**
   * Called once per poll in which something under the Project root's `proposals/` changed (sci-skills-alignment ticket 12:
   * an external agent wrote a round, a progress record or `table.md`), with the proposal folders that changed (sorted;
   * empty when `proposals/` itself appeared, vanished or changed shape). Needs `projectRoot`. The fingerprint is `lstat`
   * stamps only, bounded and never following a link (core `proposalsFingerprint`).
   */
  onProposalsChange?: (names: string[]) => void;
  /**
   * The same for the Project's `papers/` (ticket 14): called once per poll in which a Paper's `argument.json`, `paper.md`,
   * `final/` or a Version folder changed (an external agent wrote it, a hand edit, or this workbench's own save), with the
   * Paper folders that changed (empty when `papers/` itself appeared, vanished or changed shape). Needs `projectRoot`;
   * stamps only, bounded, never following a link (core `papersFingerprint`).
   */
  onPapersChange?: (names: string[]) => void;
}

export interface Watcher {
  stop(): void;
}

/** Poll the three sub-fingerprints; fire the matching callback(s) on change. */
export function startWatcher(opts: WatcherOptions): Watcher {
  let lastLibrary = libraryFingerprint(opts.dataDir);
  let lastPlans = plansFingerprint(opts.statusDir);
  let lastAnnotations = annotationsFingerprint(opts.dataDir);
  let lastWriter = writerFingerprint(opts.dataDir);
  let lastGraphs = argumentGraphFingerprint(opts.dataDir);
  let lastLibraryFolders = argumentLibraryFingerprint(opts.dataDir);
  let lastLibraryFiles = argumentLibraryFilesFingerprint(opts.dataDir);
  const intakeRoot = opts.onIntakeChange ? opts.projectRoot : undefined;
  let lastIntake = intakeRoot === undefined ? "" : intakeChecklistState(intakeRoot);
  const proposalsRoot = opts.onProposalsChange ? opts.projectRoot : undefined;
  let lastProposals =
    proposalsRoot === undefined ? new Map<string, string>() : proposalsFingerprint(proposalsRoot);
  const papersRoot = opts.onPapersChange ? opts.projectRoot : undefined;
  let lastPapers =
    papersRoot === undefined ? new Map<string, string>() : papersFingerprint(papersRoot);
  const timer = setInterval(() => {
    const nextLibrary = libraryFingerprint(opts.dataDir);
    if (nextLibrary !== lastLibrary) {
      lastLibrary = nextLibrary;
      opts.onLibraryChange();
    }
    const nextPlans = plansFingerprint(opts.statusDir);
    if (nextPlans !== lastPlans) {
      lastPlans = nextPlans;
      opts.onPlansChange();
    }
    const nextAnnotations = annotationsFingerprint(opts.dataDir);
    const changedDocs = changedKeys(lastAnnotations, nextAnnotations);
    if (changedDocs.length > 0) {
      lastAnnotations = nextAnnotations;
      opts.onAnnotationsChange(changedDocs);
    }
    const nextWriter = writerFingerprint(opts.dataDir);
    const writerChanges = changedWriter(lastWriter, nextWriter);
    if (writerChanges.ids.length > 0 || writerChanges.templates) {
      lastWriter = nextWriter;
      opts.onWriterChange?.(writerChanges);
    }
    const nextGraphs = argumentGraphFingerprint(opts.dataDir);
    const changedGraphs = changedKeys(lastGraphs, nextGraphs);
    if (changedGraphs.length > 0) {
      lastGraphs = nextGraphs;
      opts.onArgumentGraphChange?.(changedGraphs);
    }
    const nextFolders = argumentLibraryFingerprint(opts.dataDir);
    const changedFolders = changedKeys(lastLibraryFolders, nextFolders);
    if (changedFolders.length > 0) {
      lastLibraryFolders = nextFolders;
      opts.onArgumentLibraryChange?.(changedFolders);
    }
    const nextFiles = argumentLibraryFilesFingerprint(opts.dataDir);
    const changedFiles = changedKeys(lastLibraryFiles, nextFiles) as ArgumentLibraryPart[];
    if (changedFiles.length > 0) {
      lastLibraryFiles = nextFiles;
      opts.onArgumentLibraryFilesChange?.(changedFiles);
    }
    if (proposalsRoot !== undefined) {
      const nextProposals = proposalsFingerprint(proposalsRoot);
      const changedProposals = changedKeys(lastProposals, nextProposals);
      if (changedProposals.length > 0) {
        lastProposals = nextProposals;
        opts.onProposalsChange?.(changedProposals.filter((name) => name !== ""));
      }
    }
    if (papersRoot !== undefined) {
      const nextPapers = papersFingerprint(papersRoot);
      const changedPapers = changedKeys(lastPapers, nextPapers);
      if (changedPapers.length > 0) {
        lastPapers = nextPapers;
        opts.onPapersChange?.(changedPapers.filter((name) => name !== ""));
      }
    }
    if (intakeRoot !== undefined) {
      const nextIntake = intakeChecklistState(intakeRoot);
      if (nextIntake !== lastIntake) {
        lastIntake = nextIntake;
        opts.onIntakeChange?.();
      }
    }
  }, opts.intervalMs ?? 1500);
  timer.unref(); // never keep the process alive just for watching
  return {
    stop: () => clearInterval(timer),
  };
}

/** The library fingerprint: `library.json` plus the `output/` doc dirs' doc JSONs. */
function libraryFingerprint(dataDir: string): string {
  const parts = [stamp(join(dataDir, "library", "library.json"))];
  const outputDir = join(dataDir, "output");
  let names: string[] = [];
  try {
    if (statSync(outputDir).isDirectory()) names = readdirSync(outputDir).sort();
  } catch {
    names = []; // not a directory / missing: empty listing (app.ts's pattern)
  }
  for (const name of names) {
    try {
      if (!statSync(join(outputDir, name)).isDirectory()) continue;
    } catch {
      continue; // vanished mid-poll
    }
    parts.push(`${name}=${stamp(join(outputDir, name, `${name}.json`))}`);
  }
  return parts.join("\n");
}

/** The plans fingerprint: just `status/plans.json`'s stamp. */
function plansFingerprint(statusDir: string): string {
  return stamp(plansPath(statusDir));
}

/**
 * The annotations fingerprint: a per-doc map of `current.json` stamps under
 * `annotations/` (doc dirs that vanished mid-poll are skipped). Only
 * `current.json` is stamped — `archive/` stays unobserved (see the banner).
 */
function annotationsFingerprint(dataDir: string): Map<string, string> {
  const out = new Map<string, string>();
  const root = join(dataDir, "annotations");
  let names: string[] = [];
  try {
    if (statSync(root).isDirectory()) names = readdirSync(root).sort();
  } catch {
    names = []; // not a directory / missing: empty listing (library pattern above)
  }
  for (const name of names) {
    try {
      if (!statSync(join(root, name)).isDirectory()) continue;
    } catch {
      continue; // vanished mid-poll
    }
    out.set(name, stamp(join(root, name, "current.json")));
  }
  return out;
}

/** Keys (doc ids, work ids) whose stamp changed between two polls: changed,
 *  created, or deleted file. Sorted for a deterministic callback payload. */
function changedKeys(prev: Map<string, string>, next: Map<string, string>): string[] {
  const changed = new Set<string>();
  for (const [key, s] of next) {
    if (prev.get(key) !== s) changed.add(key);
  }
  for (const key of prev.keys()) {
    if (!next.has(key)) changed.add(key);
  }
  return [...changed].sort();
}

/**
 * The writer fingerprints (Stage 10): per manuscript `manuscript.json` stamps
 * under `manuscripts/m_.../`, plus the `templates/*.json` name-stamp set. Like
 * annotations this is a per-entry map so the callback can name the changed
 * manuscript. `assets/` is deliberately NOT observed (epoch-review D4: no
 * asset watching).
 */
function writerFingerprint(dataDir: string): {
  manuscripts: Map<string, string>;
  templates: string;
} {
  const manuscripts = new Map<string, string>();
  const root = join(dataDir, "manuscripts");
  let names: string[] = [];
  try {
    if (statSync(root).isDirectory()) names = readdirSync(root).sort();
  } catch {
    names = []; // not a directory / missing: empty listing (library pattern above)
  }
  for (const name of names) {
    if (!/^m_[0-9a-f]{8}$/.test(name)) continue;
    try {
      if (!statSync(join(root, name)).isDirectory()) continue;
    } catch {
      continue; // vanished mid-poll
    }
    manuscripts.set(name, stamp(join(root, name, "manuscript.json")));
  }
  const templatesDir = join(dataDir, "templates");
  let templates = "-";
  try {
    if (statSync(templatesDir).isDirectory()) {
      templates = readdirSync(templatesDir)
        .filter((n) => n.endsWith(".json"))
        .sort()
        .map((n) => `${n}=${stamp(join(templatesDir, n))}`)
        .join("\n");
    }
  } catch {
    templates = "-"; // missing/vanished: still part of the fingerprint
  }
  return { manuscripts, templates };
}

/** Manuscript ids whose stamp changed (changed/created/deleted), plus the
 *  templates-dir change flag. Sorted for a deterministic callback payload. */
function changedWriter(
  prev: { manuscripts: Map<string, string>; templates: string },
  next: { manuscripts: Map<string, string>; templates: string }
): { ids: string[]; templates: boolean } {
  const ids = new Set<string>();
  for (const [id, s] of next.manuscripts) {
    if (prev.manuscripts.get(id) !== s) ids.add(id);
  }
  for (const id of prev.manuscripts.keys()) {
    if (!next.manuscripts.has(id)) ids.add(id);
  }
  return { ids: [...ids].sort(), templates: prev.templates !== next.templates };
}

/**
 * The argument-graph fingerprint (ADR 0009): per Work, the stamp of its
 * `argument-graphs/<encoded id>.json`, keyed by the DECODED work id. Names the
 * store would not write (tmp files, strays) are ignored.
 */
function argumentGraphFingerprint(dataDir: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const workId of listArgumentGraphWorkIds(dataDir)) {
    out.set(workId, stamp(argumentGraphPath(dataDir, workId)));
  }
  return out;
}

/**
 * The argument-library fingerprint (ADR 0017): per cite key, the stamps of its folder's `argument.json` and
 * `reading.json` and the name+stamp list of the files directly in `figures/`, keyed by the DECODED cite key. A research
 * skill that writes the folder and a hand edit look the same here as the server's own write. Names the store would not
 * write, the library's own entries (`library.json`, `shorts/`, `writing/`) and temp files are ignored.
 */
function argumentLibraryFingerprint(dataDir: string): Map<string, string> {
  const out = new Map<string, string>();
  const library = argumentLibraryDir(dataDir);
  let names: string[];
  try {
    names = readdirSync(library);
  } catch {
    return out; // no library directory yet
  }
  for (const name of names) {
    const key = decodeFolderName(name);
    if (key === null) continue;
    const folder = join(library, name);
    // One stat per file per poll: a folder with neither file is not a paper folder (what listArgumentKeys decides).
    const argument = stamp(join(folder, ARGUMENT_FILE));
    const reading = stamp(join(folder, READING_FILE));
    if (argument === "-" && reading === "-") continue;
    let figures = "-";
    try {
      figures = readdirSync(join(folder, FIGURES_DIR), { withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => `${e.name}=${stamp(join(folder, FIGURES_DIR, e.name))}`)
        .sort()
        .join(",");
    } catch {
      figures = "-"; // missing/vanished: still part of the fingerprint
    }
    out.set(key, [argument, reading, figures].join("|"));
  }
  return out;
}

/** The files of the argument library beside the paper folders: `library.json`, `links.json`, `shorts/`, `writing/`. */
export type ArgumentLibraryPart = "library" | "links" | "shorts" | "writing";

/**
 * The fingerprint of the argument library's own files (sci-skills-alignment ticket 08), keyed by part: `library.json`, the
 * link list, and the name+stamp lists of `shorts/` and (to three levels, at most 500 entries) `writing/`. Dot names
 * (temporary files) are ignored; a part that does not exist has one fixed value, so its appearing is a change.
 */
function argumentLibraryFilesFingerprint(dataDir: string): Map<string, string> {
  const library = argumentLibraryDir(dataDir);
  const out = new Map<string, string>();
  out.set("library", stamp(join(library, LIBRARY_FILE)));
  out.set("links", stamp(join(library, LINK_LIST_FILE)));
  const listing = (dir: string, depth: number, budget: { left: number }): string => {
    let names: Dirent[];
    try {
      names = readdirSync(dir, { withFileTypes: true });
    } catch {
      return "-";
    }
    const parts: string[] = [];
    for (const entry of names) {
      if (entry.name.startsWith(".")) continue;
      if (budget.left-- <= 0) break;
      const path = join(dir, entry.name);
      if (entry.isDirectory())
        parts.push(`${entry.name}/{${depth > 1 ? listing(path, depth - 1, budget) : ""}}`);
      else parts.push(`${entry.name}=${stamp(path)}`);
    }
    return parts.sort().join(",");
  };
  out.set("shorts", listing(join(library, SHORTS_DIR), 1, { left: 500 }));
  out.set("writing", listing(join(library, WRITING_DIR), 3, { left: 500 }));
  return out;
}

/** `mtimeNs:size` (bigint stats: `mtimeNs` only exists there); `-` if absent. */
function stamp(p: string): string {
  try {
    const st = statSync(p, { bigint: true });
    return `${st.mtimeNs}:${st.size}`;
  } catch {
    return "-"; // ENOENT tolerated: a missing file is part of the fingerprint
  }
}
