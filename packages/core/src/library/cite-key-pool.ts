/**
 * The cite keys a NEW assignment must avoid (ticket 07, second round). Two different questions:
 *
 * - `has(key)`: is the key used by a Work in the library. This is all a key that comes from the paper's own identity (its
 *   bibcode) or that the user wrote in BibTeX is checked against, as before the ticket.
 * - `folderTaken(key)`: does `argument-library/` already hold a folder for that key. Only a SYNTHETIC key (family + year +
 *   letter suffix, see `citeKey`) consults it: such a key means nothing outside this library, so a folder standing under it is
 *   somebody else's graph (the leftover of a merge, or of a Work that left the library), and a later, unrelated Work given the
 *   same key would take it for its own. A bibcode names one paper everywhere: a folder under it that an external agent (or an
 *   earlier merge) left is that very paper's graph, and taking it up is the intended outcome.
 *
 * Folder names are decoded (`decodeFolderName`) and compared as a case-insensitive or normalizing filesystem would (NFC, lower
 * case). A directory that cannot be listed for any reason but not existing is NOT read as "no folders": the question throws
 * {@link ArgumentLibraryUnreadableError}, so no synthetic key is handed out blind. A pass that needs no synthetic key never
 * lists the directory and never fails on it. Only NEW assignments consult this: no Work's existing key ever changes.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { decodeFolderName } from "../argument-library/folder-name.js";
import { ARGUMENT_LIBRARY_DIR } from "../argument-library/store.js";
import type { Work } from "./store.js";

const fold = (s: string): string => s.normalize("NFC").toLowerCase();

/** The argument library directory could not be listed (and is not simply missing). Carries no absolute path in `detail`. */
export class ArgumentLibraryUnreadableError extends Error {
  readonly code = "argument_graph_unreadable";
  constructor(
    /** errno category, e.g. EACCES, EIO, or UNKNOWN. */
    readonly errno: string,
    /** The directory relative to the data directory. */
    readonly relativeDir: string
  ) {
    super(
      `cite keys cannot be assigned: ${relativeDir} cannot be listed (${errno}), so it is not known which keys already name a graph there`
    );
  }
}

/** A set of keys in use that can also say whether a folder for a key already stands in `argument-library/`. */
export class CiteKeyPool extends Set<string> {
  private reserved: ReadonlySet<string> | null = null;
  constructor(
    keys: Iterable<string>,
    private readonly loadReserved: () => ReadonlySet<string>
  ) {
    super(keys);
  }
  /** The folders are listed on the first question (a pass that needs no synthetic key never reads them). */
  folderTaken(key: string): boolean {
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
    throw new ArgumentLibraryUnreadableError(
      typeof code === "string" ? code : "UNKNOWN",
      ARGUMENT_LIBRARY_DIR
    );
  }
}

/** The folded, decoded folder names that stand in the argument library. Throws when the directory cannot be listed. */
export function reservedCiteKeys(dataDir: string): Set<string> {
  const out = new Set<string>();
  for (const name of listOrEmpty(join(dataDir, ARGUMENT_LIBRARY_DIR))) {
    const key = decodeFolderName(name);
    if (key !== null) out.add(fold(key));
  }
  return out;
}

/** The keys of `works` plus the reserved names under `dataDir`: what a new assignment passes to `assignCiteKey`. */
export function citeKeyPool(dataDir: string, works: readonly Work[]): CiteKeyPool {
  return new CiteKeyPool(
    works.map((w) => w.cite_key).filter((k): k is string => typeof k === "string"),
    () => reservedCiteKeys(dataDir)
  );
}
