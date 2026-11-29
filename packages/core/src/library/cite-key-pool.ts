/**
 * The cite keys a NEW assignment must avoid (ticket 07): the keys of the Works in the library, and the names of the folders
 * that already stand in `argument-library/` and of the graph files that stand in `argument-graphs/`. A folder is a Work's
 * graph by its name alone; after a Work merge the absorbed Work's key is free in the library but its folder stays on disk, so
 * a later, unrelated Work given that key would take someone else's graph for its own (and an edit or a clear on its page would
 * change the only copy). Only NEW assignments consult this: no Work's existing key ever changes.
 *
 * Folder names are compared as a case-insensitive or normalizing filesystem would (NFC, lower case). A directory that cannot
 * be listed for any reason but not existing is NOT read as "no folders": the assignment throws, so no key is handed out
 * blind (the build/import reports the error).
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { ARGUMENT_LIBRARY_DIR } from "../argument-library/store.js";
import type { Work } from "./store.js";

const fold = (s: string): string => s.normalize("NFC").toLowerCase();

/** A set of keys in use that also answers `has` for any key that lands on an existing folder or old graph file. */
export class CiteKeyPool extends Set<string> {
  private reserved: ReadonlySet<string> | null = null;
  constructor(
    keys: Iterable<string>,
    private readonly loadReserved: () => ReadonlySet<string>
  ) {
    super(keys);
  }
  /** The folders are listed on the first question (a pass that needs no new key never reads them, and never fails on them). */
  override has(key: string): boolean {
    if (super.has(key)) return true;
    this.reserved ??= this.loadReserved();
    return this.reserved.has(fold(key));
  }
}

function listOrEmpty(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return [];
    throw new Error(
      `cite keys cannot be assigned: ${dir} cannot be listed (${typeof code === "string" ? code : "UNKNOWN"}), so it is not known which keys already name a graph there`
    );
  }
}

/** The folded names that stand in the argument library and the old graph directory. Throws when a directory cannot be listed. */
export function reservedCiteKeys(dataDir: string): Set<string> {
  const out = new Set<string>();
  for (const name of listOrEmpty(join(dataDir, ARGUMENT_LIBRARY_DIR))) out.add(fold(name));
  for (const name of listOrEmpty(join(dataDir, "argument-graphs")))
    out.add(fold(name.replace(/\.json$/i, "")));
  return out;
}

/** The keys of `works` plus the reserved names under `dataDir`: what a new assignment passes to `assignCiteKey`. */
export function citeKeyPool(dataDir: string, works: readonly Work[]): CiteKeyPool {
  return new CiteKeyPool(
    works.map((w) => w.cite_key).filter((k): k is string => typeof k === "string"),
    () => reservedCiteKeys(dataDir)
  );
}
