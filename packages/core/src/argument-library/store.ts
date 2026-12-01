/**
 * The argument library store (ADR 0017, contracts "与 sci-skills 对齐" 第一款): a Work's argument graph in the shared
 * schema, one folder per Work named after its cite key, `<dataDir>/argument-library/<folder>/` holding `argument.json`,
 * `reading.json` and `figures/` as sci-skills reads and writes them. The old per-Work store (`argument-graphs/`) is
 * untouched and keeps working beside this one until tickets 05 and 06 switch over.
 *
 * `argument.json` holds only the schema's fields (no `rev`): the optimistic lock is a content fingerprint, the SHA-256
 * of the file's exact bytes. A write must name the fingerprint it read (`null` for "there was no file"); any other
 * current content is a conflict and nothing is written. A write that does not fit the schema is refused before the disk
 * is touched. Graph rules (cycles, an unused card that is not an End, ...) are NOT checked here.
 *
 * Writes are `JSON.stringify(value, null, 2) + "\n"` (the way sci-skills writes), to a same-directory temp file that is
 * renamed over the target. A value equal to what the file already holds is not written at all, so saving without a
 * change leaves the bytes as someone else formatted them. A cross-process concurrent write of one graph is unsupported
 * (I013's boundary) and there is no file lock; the server serializes writes within its own process.
 *
 * Failure semantics: a missing `argument.json` (or folder, or library directory) is "no graph yet"; any other failure
 * to read an existing one, bytes that are not JSON, a `version` this build does not know, or content the schema refuses,
 * is a system error ({@link ArgumentLibraryFileError}) — never "no graph", and the file is neither reset nor
 * rewritten. `reading.json` is only ever read here; trouble with it is reported, not thrown.
 */

import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  ARGUMENT_LIBRARY_READ_LIMITS,
  type ArgumentGraph,
  type ReadingFile,
  ReadingFileSchema,
  SHARED_ARGUMENT_PROBLEM_LIMIT,
  SHARED_ARGUMENT_VERSION,
  type SharedArgumentFile,
  type SharedArgumentProblem,
  sharedArgumentProblemLine,
  sharedArgumentProblems,
} from "@argelanderspace/contracts";
import { loadArgumentGraph } from "../argument-graphs/store.js";
import { readRegularFile } from "../regular-file.js";
import {
  decodeFolderName,
  encodeCiteKeyForFolder,
  sameFolderOnSomeFilesystem,
  UnsafeCiteKeyError,
} from "./folder-name.js";

export const ARGUMENT_LIBRARY_DIR = "argument-library";
export const ARGUMENT_FILE = "argument.json";
export const READING_FILE = "reading.json";
export const FIGURES_DIR = "figures";

/** Why an existing argument file is unusable, in a form callers word themselves (the HTTP layer's fixed phrases). */
export type ArgumentLibraryFileProblem =
  | { reason: "unreadable"; code: string }
  /** The file is over what the workbench reads of it (see ARGUMENT_LIBRARY_READ_LIMITS); it was not read. */
  | { reason: "too_large"; file: string; limit: number }
  | { reason: "not_json" }
  | { reason: "schema"; problems: SharedArgumentProblem[]; more: number }
  | { reason: "future_version"; version: number }
  | { reason: "unsafe_key"; why: UnsafeCiteKeyError["reason"] }
  | { reason: "name_collision"; other: string };

export class ArgumentLibraryFileError extends Error {
  constructor(
    readonly kind: "corrupt" | "future_version" | "unsafe_key" | "name_collision",
    message: string,
    readonly problem: ArgumentLibraryFileProblem,
    /** The file concerned, when there is one. */
    readonly file?: string
  ) {
    super(message);
    this.name = "ArgumentLibraryFileError";
  }
}

export function argumentLibraryDir(dataDir: string): string {
  return join(dataDir, ARGUMENT_LIBRARY_DIR);
}

/** The folder name of a cite key (throws {@link ArgumentLibraryFileError} `unsafe_key`). */
export function argumentFolderName(key: string): string {
  try {
    return encodeCiteKeyForFolder(key);
  } catch (err) {
    if (err instanceof UnsafeCiteKeyError) {
      throw new ArgumentLibraryFileError("unsafe_key", `argument library: ${err.message}`, {
        reason: "unsafe_key",
        why: err.reason,
      });
    }
    throw err;
  }
}

export function argumentFolderPath(dataDir: string, key: string): string {
  return join(argumentLibraryDir(dataDir), argumentFolderName(key));
}

/** SHA-256 (hex) of the exact bytes of an argument file: the content fingerprint writers present back. */
export function argumentFingerprint(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * A folder that is not ours but that a case-insensitive or normalizing filesystem would open for this key: the exact
 * folder does not exist, a differently written one does. Reading or writing through it would touch another paper.
 */
function assertNoLookalike(dataDir: string, folder: string): void {
  let names: string[];
  try {
    names = readdirSync(argumentLibraryDir(dataDir));
  } catch {
    return; // no library directory yet
  }
  if (names.includes(folder)) return;
  // The same name listed in another Unicode form (a macOS volume lists names decomposed) is the folder itself, not a
  // lookalike: only a name that is NOT canonically the same folder counts.
  const other = names.find(
    (n) => n.normalize("NFC") !== folder.normalize("NFC") && sameFolderOnSomeFilesystem(n, folder)
  );
  if (other !== undefined) {
    throw new ArgumentLibraryFileError(
      "name_collision",
      `argument library: another folder would be taken for ${JSON.stringify(folder)} on a case-insensitive filesystem`,
      { reason: "name_collision", other }
    );
  }
}

function formatLines(problems: SharedArgumentProblem[]): string {
  return problems.map(sharedArgumentProblemLine).join("; ");
}

function schemaProblem(all: SharedArgumentProblem[]): ArgumentLibraryFileProblem {
  const shown = all.slice(0, SHARED_ARGUMENT_PROBLEM_LIMIT);
  return { reason: "schema", problems: shown, more: all.length - shown.length };
}

/** Parse and validate the bytes of an existing `argument.json`; throws {@link ArgumentLibraryFileError}. */
function parseArgumentBytes(bytes: Buffer, file: string): SharedArgumentFile {
  let data: unknown;
  try {
    data = JSON.parse(bytes.toString("utf8"));
  } catch (err) {
    throw new ArgumentLibraryFileError(
      "corrupt",
      `argument library: ${file} is not valid JSON: ${(err as Error).message}`,
      { reason: "not_json" },
      file
    );
  }
  const version = (data as { version?: unknown } | null)?.version;
  if (typeof version === "number" && version > SHARED_ARGUMENT_VERSION) {
    throw new ArgumentLibraryFileError(
      "future_version",
      `argument library: ${file} has version ${version}; this build only reads version ${SHARED_ARGUMENT_VERSION}`,
      { reason: "future_version", version },
      file
    );
  }
  const problems = sharedArgumentProblems(data);
  if (problems.length > 0) {
    throw new ArgumentLibraryFileError(
      "corrupt",
      `argument library: ${file} does not fit the schema: ${formatLines(problems.slice(0, 20))}`,
      schemaProblem(problems),
      file
    );
  }
  return data as SharedArgumentFile;
}

/** What the workbench reads of a Work's `argument.json` / `reading.json` at most. */
function limitOf(file: string): number {
  return basename(file) === READING_FILE
    ? ARGUMENT_LIBRARY_READ_LIMITS.readingBytes
    : ARGUMENT_LIBRARY_READ_LIMITS.argumentBytes;
}

/**
 * The bytes of a file, `null` when it does not exist; any other failure is a system error. A file over its limit
 * ({@link limitOf}) is refused on the open handle before a byte is read: `too_large`, not absent and not empty.
 */
function readBytes(file: string): Buffer | null {
  const limit = limitOf(file);
  try {
    return readRegularFile(file, limit);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ETOOBIG")
      throw new ArgumentLibraryFileError(
        "corrupt",
        `argument library: ${file} is over the ${limit}-byte limit and was not read`,
        { reason: "too_large", file: basename(file), limit },
        file
      );
    throw new ArgumentLibraryFileError(
      "corrupt",
      `argument library: ${file} could not be read: ${(err as Error).message}`,
      { reason: "unreadable", code: typeof code === "string" ? code : "UNKNOWN" },
      file
    );
  }
}

export type ArgumentReading =
  | { state: "absent" }
  | { state: "ok"; reading: ReadingFile }
  | { state: "invalid"; problems: string[] }
  /** The file exists but the system could not read it (permission, a directory, I/O): `code` is the errno. */
  | { state: "unreadable"; code: string };

export interface ArgumentFolderState {
  key: string;
  folder: string;
  /** `null` when the Work has no `argument.json` (the folder may still exist). */
  argument: { file: SharedArgumentFile; fingerprint: string } | null;
  reading: ArgumentReading;
  /** SHA-256 of the exact bytes of `reading.json` that `reading` was parsed from; `null` when there is none or it cannot be read (`reading.state` says which). */
  readingFingerprint: string | null;
  /** File names directly inside `figures/`, sorted. */
  figures: string[];
}

/** `reading.json` read once: the state and the fingerprint come from the same bytes. */
function readReading(file: string): {
  reading: ArgumentReading;
  fingerprint: string | null;
  bytes: Buffer | null;
} {
  let bytes: Buffer | null;
  try {
    bytes = readRegularFile(file, ARGUMENT_LIBRARY_READ_LIMITS.readingBytes);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return {
      reading: { state: "unreadable", code: typeof code === "string" ? code : "UNKNOWN" },
      fingerprint: null,
      bytes: null,
    };
  }
  if (bytes === null) return { reading: { state: "absent" }, fingerprint: null, bytes: null };
  const fingerprint = argumentFingerprint(bytes);
  let data: unknown;
  try {
    data = JSON.parse(bytes.toString("utf8"));
  } catch {
    return {
      reading: { state: "invalid", problems: ["reading.json is not valid JSON"] },
      fingerprint,
      bytes,
    };
  }
  const parsed = ReadingFileSchema.safeParse(data);
  if (parsed.success) return { reading: { state: "ok", reading: parsed.data }, fingerprint, bytes };
  return {
    reading: {
      state: "invalid",
      problems: parsed.error.issues
        .slice(0, 20)
        .map((i) => `/${i.path.join("/")} ${i.message}`.replace(/^\/ /, "the file ")),
    },
    fingerprint,
    bytes,
  };
}

/** The exact bytes of a Work's `reading.json`, `null` when there is none or it cannot be read. */
export function readReadingBytes(dataDir: string, key: string): Buffer | null {
  try {
    return readRegularFile(
      join(argumentLibraryDir(dataDir), argumentFolderName(key), READING_FILE),
      ARGUMENT_LIBRARY_READ_LIMITS.readingBytes
    );
  } catch {
    return null;
  }
}

function listFigures(dir: string): string[] {
  try {
    // A `figures/` that is a link (or not a directory) is not read through: it counts as unreadable, i.e. no figures.
    if (!lstatSync(dir).isDirectory()) return [];
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * Read a Work's argument folder by cite key. Nothing is written. An unreadable or invalid `argument.json` throws
 * {@link ArgumentLibraryFileError}; `reading.json` trouble is reported in the result.
 */
export function readArgumentFolder(dataDir: string, key: string): ArgumentFolderState {
  const folder = argumentFolderName(key);
  assertNoLookalike(dataDir, folder);
  return readArgumentFolderAt(join(argumentLibraryDir(dataDir), folder), key);
}

/**
 * The same read of a folder given by its path (a member's `dir` of the link list, which need not be the key's folder
 * name). The caller has judged that the path is a folder of the argument library.
 */
export function readArgumentFolderAt(dir: string, key: string): ArgumentFolderState {
  return readArgumentFolderBytesAt(dir, key).state;
}

/** A folder read once, with the exact bytes of the two files `state` was made from (`null`: there is none, or it could not be read). */
export interface ArgumentFolderRead {
  state: ArgumentFolderState;
  argumentBytes: Buffer | null;
  readingBytes: Buffer | null;
}

/**
 * {@link readArgumentFolder} that also hands back the bytes it read, so a caller that copies the two files (the Shelf's add)
 * copies exactly what was checked and never reads a file a second time, without a limit.
 */
export function readArgumentFolderBytes(dataDir: string, key: string): ArgumentFolderRead {
  const folder = argumentFolderName(key);
  assertNoLookalike(dataDir, folder);
  return readArgumentFolderBytesAt(join(argumentLibraryDir(dataDir), folder), key);
}

function readArgumentFolderBytesAt(dir: string, key: string): ArgumentFolderRead {
  const folder = basename(dir);
  const file = join(dir, ARGUMENT_FILE);
  const bytes = readBytes(file);
  const argument =
    bytes === null
      ? null
      : { file: parseArgumentBytes(bytes, file), fingerprint: argumentFingerprint(bytes) };
  const reading = readReading(join(dir, READING_FILE));
  return {
    state: {
      key,
      folder,
      argument,
      reading: reading.reading,
      readingFingerprint: reading.fingerprint,
      figures: listFigures(join(dir, FIGURES_DIR)),
    },
    argumentBytes: bytes,
    readingBytes: reading.bytes,
  };
}

/**
 * Write `text` as `file` through a same-directory temp file renamed over the target, creating the folder. A failed
 * write leaves no half-written temp file and no folder this very call created and that is still empty. Cleaning up is
 * best effort: it must never replace the error that matters.
 */
/** The permission bits of the file a write replaces (through a link: of what it points at); `null`: there is none yet. */
function modeOf(file: string): number | null {
  try {
    return statSync(file).mode & 0o777;
  } catch {
    return null;
  }
}

/** Guards `replaceFileAtomically` takes (the Paper writer pins its folder with them) and the temp names it sweeps. */
export interface ReplaceOptions {
  /** Runs right before the temp file is created (a test swaps the folder here). */
  beforeCreate?: () => void;
  /** Runs once the temp file exists, before anything is written: `false` writes nothing and removes only that file. */
  afterCreate?: (tmp: string) => boolean;
  /** The temp names swept after a successful write (default: every name this module writes). */
  sweepPattern?: RegExp;
}

/** The temp files this module names (`.<file>.<16 hex>.tmp`) and how old one must be before it counts as left behind. */
const STALE_TEMP = /^\.(?:argument|reading)\.json\.[0-9a-f]{16}\.tmp$/;
const STALE_TEMP_AGE_MS = 10 * 60 * 1000;

/**
 * Removes temp files of this module's naming that an interrupted write left in `dir` (a process killed between the
 * staging and the rename), when they are older than ten minutes. Best effort, and only after a write succeeded: a write in
 * flight owns a young temp file, and nothing else is ever touched. `pattern` narrows the names to those of one writer (the
 * default is both this module's files).
 */
export function sweepStaleTemps(dir: string, pattern: RegExp = STALE_TEMP): void {
  try {
    const now = Date.now();
    for (const name of readdirSync(dir)) {
      if (!pattern.test(name)) continue;
      try {
        const path = join(dir, name);
        const st = lstatSync(path);
        if (st.isFile() && now - st.mtimeMs > STALE_TEMP_AGE_MS) rmSync(path, { force: true });
      } catch {
        /* gone already, or not ours to remove */
      }
    }
  } catch {
    /* the write that matters has succeeded */
  }
}

/**
 * Replace `file` (in `dir`, which must exist) with `text` through a same-directory temp file renamed over it, keeping the
 * permission bits of the file it replaces. `beforeRename` runs after the temp file is complete: it may throw (the write fails
 * and the temp is removed) or return `false` (nothing is renamed, the temp is removed, the answer is `false`) — the Paper
 * writer re-checks its folder there. The temp file is created exclusively (`wx`): an entry already there, a planted link
 * included, is never followed, and only a file this call created is ever removed. A temp file a killed process left is swept
 * after a successful write. The cleanup is best effort and a guard, not a guarantee: a directory swapped for another between
 * the check and the rename is a window this does not close (contracts: two processes writing the same Doc are not supported).
 */
export function replaceFileAtomically(
  dir: string,
  file: string,
  text: string,
  beforeRename?: (tmp: string) => boolean,
  options: ReplaceOptions = {}
): boolean {
  // A random name taken exclusively (`wx`): an entry that is already there (a planted link included) is never followed
  // or written through, and only a file this call created is ever removed.
  const tmp = join(dir, `.${basename(file)}.${randomBytes(8).toString("hex")}.tmp`);
  let tmpCreated = false;
  const mode = modeOf(file);
  try {
    options.beforeCreate?.();
    const fd = openSync(tmp, "wx", 0o666);
    tmpCreated = true;
    let refused = false;
    let ours = false;
    try {
      // The folder is checked again now that the temp file exists, before a byte is written: if it is no longer the folder
      // the caller pinned, or the name no longer leads to the file just created (the folder was swapped and swapped back
      // meanwhile, so the file is in the other one), nothing is written and only that file (by identity) is removed.
      if (options.afterCreate) {
        try {
          const made = fstatSync(fd, { bigint: true });
          const named = lstatSync(tmp, { bigint: true });
          ours = made.dev === named.dev && made.ino === named.ino && named.isFile();
        } catch {
          ours = false;
        }
        refused = !ours || !options.afterCreate(tmp);
      }
      if (!refused) {
        if (mode !== null) fchmodSync(fd, mode);
        writeFileSync(fd, text, "utf8");
      }
    } finally {
      closeSync(fd);
    }
    if (refused) {
      if (ours) rmSync(tmp, { force: true });
      tmpCreated = false;
      return false;
    }
    if (beforeRename && !beforeRename(tmp)) {
      rmSync(tmp, { force: true });
      return false;
    }
    renameSync(tmp, file);
    sweepStaleTemps(dir, options.sweepPattern);
    return true;
  } catch (err) {
    if (tmpCreated) {
      try {
        rmSync(tmp, { force: true });
      } catch {
        /* the original error is the one to report */
      }
    }
    throw err;
  }
}

function writeAtomically(libraryDir: string, dir: string, file: string, text: string): void {
  // `mkdirSync(recursive)` returns the first directory it had to create (undefined when all existed).
  const created = mkdirSync(dir, { recursive: true });
  try {
    replaceFileAtomically(dir, file, text);
  } catch (err) {
    if (created !== undefined) {
      for (const made of [dir, libraryDir]) {
        try {
          rmdirSync(made); // fails (and stays) unless empty
        } catch {
          /* not empty, or gone already */
        }
        if (made === created) break;
      }
    }
    throw err;
  }
}

export type WriteArgumentOutcome =
  | { saved: { fingerprint: string } }
  /** The file already held exactly this content: nothing was written. */
  | { unchanged: { fingerprint: string } }
  /** The value does not fit the schema: nothing was written. */
  | { invalid: SharedArgumentProblem[] }
  /** The file is not what the writer read (`null`: there is none): nothing was written. */
  | { conflict: { fingerprint: string | null } };

/** The text a graph is saved as. */
export function serializeArgumentFile(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * Replace a Work's `argument.json` with `value`, on the condition that it is still what the writer read
 * (`expectedFingerprint`; `null` = no file). Order: schema check → conflict check → write; the first failure writes
 * nothing, and no directory is created before the write is certain to be tried. An existing file that cannot be used
 * (unreadable, not JSON, an unknown `version`, off schema) throws {@link ArgumentLibraryFileError} before any
 * comparison: it is never overwritten, whatever fingerprint the writer presents, and none is offered back.
 */
export function writeArgumentFile(
  dataDir: string,
  key: string,
  value: unknown,
  expectedFingerprint: string | null
): WriteArgumentOutcome {
  const folder = argumentFolderName(key);
  const problems = sharedArgumentProblems(value);
  if (problems.length > 0) return { invalid: problems };
  assertNoLookalike(dataDir, folder);
  const libraryDir = argumentLibraryDir(dataDir);
  const dir = join(libraryDir, folder);
  const file = join(dir, ARGUMENT_FILE);
  const current = readBytes(file);
  // An existing file this build cannot use (unreadable, not JSON, a version it does not know, off schema) is a system
  // error: it is neither compared nor overwritten, and no fingerprint of it is handed to the writer, who could not
  // have read it. Only a usable file reaches the comparison below.
  const held = current === null ? null : parseArgumentBytes(current, file);
  const currentFingerprint = current === null ? null : argumentFingerprint(current);
  if (currentFingerprint !== expectedFingerprint) {
    return { conflict: { fingerprint: currentFingerprint } };
  }
  if (held !== null && isDeepStrictEqual(held, value)) {
    return { unchanged: { fingerprint: currentFingerprint as string } };
  }
  const text = serializeArgumentFile(value);
  writeAtomically(libraryDir, dir, file, text);
  return { saved: { fingerprint: argumentFingerprint(text) } };
}

/**
 * Cite keys that have a paper folder (an `argument.json` or a `reading.json` in it), sorted. Folder names this module
 * would not write are skipped, as are the library's own entries (`library.json`, `shorts/`, `writing/`).
 */
export function listArgumentKeys(dataDir: string): string[] {
  let names: string[];
  try {
    names = readdirSync(argumentLibraryDir(dataDir));
  } catch {
    return [];
  }
  const keys = new Set<string>();
  for (const name of names) {
    const key = decodeFolderName(name);
    if (key === null) continue;
    const dir = join(argumentLibraryDir(dataDir), name);
    const isPaperFolder = [ARGUMENT_FILE, READING_FILE].some((f) => {
      try {
        return statSync(join(dir, f)).isFile();
      } catch {
        return false;
      }
    });
    if (isPaperFolder) keys.add(key);
  }
  return [...keys].sort();
}

export type RemoveArgumentOutcome =
  | { removed: { fingerprint: string } }
  /** There was no file and the writer knew it (`expectedFingerprint` null): nothing to do. */
  | { absent: true }
  | { conflict: { fingerprint: string | null } };

/**
 * Remove a Work's `argument.json` on the condition that it is still what the writer read (the same comparison as
 * {@link writeArgumentFile}; `null` = the writer saw no file). An empty graph is not a valid argument file (the schema
 * wants exactly one main End), so "clear" is the file's removal: the Work then has no graph. `reading.json`, `figures/`
 * and the folder stay. An existing file this build cannot use is never removed (it throws, as a write does).
 */
export function removeArgumentFile(
  dataDir: string,
  key: string,
  expectedFingerprint: string | null
): RemoveArgumentOutcome {
  const folder = argumentFolderName(key);
  assertNoLookalike(dataDir, folder);
  const file = join(argumentLibraryDir(dataDir), folder, ARGUMENT_FILE);
  const current = readBytes(file);
  if (current !== null) parseArgumentBytes(current, file);
  const currentFingerprint = current === null ? null : argumentFingerprint(current);
  if (currentFingerprint !== expectedFingerprint)
    return { conflict: { fingerprint: currentFingerprint } };
  if (current === null) return { absent: true };
  unlinkSync(file);
  return { removed: { fingerprint: currentFingerprint as string } };
}

export type WriteReadingOutcome =
  | { saved: { fingerprint: string } }
  | { unchanged: { fingerprint: string } }
  /** The value is not a `reading.json` the workbench accepts: nothing was written. */
  | { invalid: string[] }
  | { conflict: { fingerprint: string | null } };

/**
 * Replace a Work's `reading.json` on the condition that it is still what the writer read (the content fingerprint of its
 * exact bytes; `null` = none). Same order and same guarantees as {@link writeArgumentFile}: the shape is checked before
 * the disk is touched, an existing file that cannot be used (unreadable, not JSON, off the shape) throws
 * {@link ArgumentLibraryFileError} and is never overwritten, a different current content is a conflict, an equal value is
 * not written, and the write is a same-directory temp file renamed over the target. Whether the Audit Notes and reference
 * entries name cards that exist is `library check`'s to say (it needs `argument.json`), not a reason to refuse here.
 */
export function writeReadingFile(
  dataDir: string,
  key: string,
  value: unknown,
  expectedFingerprint: string | null
): WriteReadingOutcome {
  const folder = argumentFolderName(key);
  const parsed = ReadingFileSchema.safeParse(value);
  if (!parsed.success)
    return {
      invalid: parsed.error.issues
        .slice(0, 20)
        .map((i) => `/${i.path.join("/")} ${i.message}`.replace(/^\/ /, "the file ")),
    };
  assertNoLookalike(dataDir, folder);
  const libraryDir = argumentLibraryDir(dataDir);
  const dir = join(libraryDir, folder);
  const file = join(dir, READING_FILE);
  const current = readBytes(file);
  let held: unknown;
  if (current !== null) {
    try {
      held = JSON.parse(current.toString("utf8"));
    } catch {
      throw new ArgumentLibraryFileError(
        "corrupt",
        `argument library: ${file} is not valid JSON`,
        { reason: "not_json" },
        file
      );
    }
    if (!ReadingFileSchema.safeParse(held).success)
      throw new ArgumentLibraryFileError(
        "corrupt",
        `argument library: ${file} does not fit the reading.json shape`,
        { reason: "schema", problems: [], more: 0 },
        file
      );
  }
  const currentFingerprint = current === null ? null : argumentFingerprint(current);
  if (currentFingerprint !== expectedFingerprint)
    return { conflict: { fingerprint: currentFingerprint } };
  if (current !== null && isDeepStrictEqual(held, value))
    return { unchanged: { fingerprint: currentFingerprint as string } };
  const text = serializeArgumentFile(value);
  writeAtomically(libraryDir, dir, file, text);
  return { saved: { fingerprint: argumentFingerprint(text) } };
}

export type WriteArgumentAndReadingOutcome =
  | { saved: { fingerprint: string; reading: string | null } }
  | { unchanged: { fingerprint: string; reading: string | null } }
  | { invalid: SharedArgumentProblem[] }
  /** The reading value is not one the workbench accepts: nothing was written. */
  | { invalidReading: string[] }
  /** Either file is not what the writer read: nothing was written. `reading` is set when it is the reading file that moved. */
  | { conflict: { fingerprint: string | null; reading?: string | null } }
  /**
   * The second step failed (or `reading.json` was changed from outside between the two steps) and the first was undone:
   * `argument.json` holds the bytes it held before, checked by fingerprint. Nothing was changed on balance. `reason` is
   * `reading_moved` (`reading` is its fingerprint now, a conflict in every way but the timing) or `write_failed`
   * (`code` is the errno).
   */
  | {
      rolledBack: {
        reason: "reading_moved" | "write_failed";
        code?: string;
        fingerprint: string | null;
        reading: string | null;
      };
    }
  /**
   * The second step failed and the first could not be undone either: `argument.json` is saved with the new ids and
   * `reading.json` is not updated, so it still names the old ones. `fingerprint` and `reading` are what the two files
   * hold now (`null`: unreadable or absent), `code` is the errno of the step that failed.
   */
  | { partial: { code: string; fingerprint: string | null; reading: string | null } }
  /**
   * Between the two steps another writer changed `argument.json` (so what it holds is theirs, not the one this call wrote):
   * nothing was rolled back, so their content is not overwritten. `fingerprint` is `argument.json`'s now; `reading` is
   * `reading.json`'s now, `readingHolds` whose content that is (`original`: as the writer read it, `theirs`: changed from
   * outside too). A conflict in every way; the writer reads both files again.
   */
  | {
      outsideWrite: {
        fingerprint: string | null;
        reading: string | null;
        readingHolds: "original" | "theirs";
      };
    }
  /**
   * The undo wrote the old `argument.json` back and then could not confirm it (another writer struck right after, or it
   * cannot be read): what `argument.json` holds is not known, and no claim is made about it. `fingerprint` and `reading`
   * are what the two files read as at that moment. The writer reads both files again.
   */
  | { uncertain: { fingerprint: string | null; reading: string | null } };

/**
 * The hooks a test uses to make a step of {@link writeArgumentAndReading} fail or to change the disk between two steps.
 * Not part of the production call.
 */
export interface TwoFileWriteHooks {
  /** Runs after `argument.json` was renamed and before the reading file is checked and renamed. */
  betweenSteps?: () => void;
  /** Runs where the rollback would write the old `argument.json` back; a throw makes the rollback fail. */
  beforeRollback?: () => void;
}

function stageTemp(
  dir: string,
  file: string,
  content: string | Buffer,
  mode: number | null
): string {
  const tmp = join(dir, `.${basename(file)}.${randomBytes(8).toString("hex")}.tmp`);
  const fd = openSync(tmp, "wx", 0o666);
  try {
    if (mode !== null) fchmodSync(fd, mode);
    writeFileSync(fd, content);
    fsyncSync(fd);
  } catch (err) {
    closeSync(fd);
    rmSync(tmp, { force: true });
    throw err;
  }
  closeSync(fd);
  return tmp;
}

function errnoOf(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === "string" ? code : "UNKNOWN";
}

function fingerprintOfFile(file: string): string | null {
  try {
    const bytes = readRegularFile(file, limitOf(file));
    return bytes === null ? null : argumentFingerprint(bytes);
  } catch {
    return null;
  }
}

/**
 * `argument.json` and `reading.json` written as one step (a card's id changed: the Work's own Audit Notes and references
 * must follow it). Both fingerprints are compared and both values checked before either file is touched, so a mismatch of
 * either writes neither. The caller holds the library lock. `reading: null` leaves `reading.json` alone (it is absent, or
 * the caller decided not to touch it); an existing `reading.json` that cannot be used throws, as every reading write does.
 * `reading.text`, when given, is the exact text to write (the caller kept the file's own layout); it must parse to
 * `reading.value`, otherwise the value is serialized the usual way.
 *
 * Order, so that the second step is one rename: both new files are first written under temp names inside the folder and
 * fsynced (a failure here removes them and leaves the folder as it was); then `argument.json` is renamed, `reading.json`
 * is checked against the fingerprint the writer read once more, and renamed. If that last check or rename fails the old
 * `argument.json` bytes are written back the same way (and its fingerprint checked): the outcome is `rolledBack`, nothing
 * changed on balance. Only when that fails too is it `partial`.
 */
export function writeArgumentAndReading(
  dataDir: string,
  key: string,
  argument: unknown,
  expectedArgument: string | null,
  reading: { value: unknown; expected: string | null; text?: string } | null,
  hooks: TwoFileWriteHooks = {}
): WriteArgumentAndReadingOutcome {
  const folder = argumentFolderName(key);
  const problems = sharedArgumentProblems(argument);
  if (problems.length > 0) return { invalid: problems };
  if (reading !== null) {
    const parsed = ReadingFileSchema.safeParse(reading.value);
    if (!parsed.success)
      return {
        invalidReading: parsed.error.issues
          .slice(0, 20)
          .map((i) => `/${i.path.join("/")} ${i.message}`.replace(/^\/ /, "the file ")),
      };
  }
  assertNoLookalike(dataDir, folder);
  const libraryDir = argumentLibraryDir(dataDir);
  const dir = join(libraryDir, folder);
  const argumentFile = join(dir, ARGUMENT_FILE);
  const readingFile = join(dir, READING_FILE);
  const argumentBytes = readBytes(argumentFile);
  let heldArgument: unknown;
  if (argumentBytes !== null) heldArgument = parseArgumentBytes(argumentBytes, argumentFile);
  const argumentNow = argumentBytes === null ? null : argumentFingerprint(argumentBytes);
  if (argumentNow !== expectedArgument) return { conflict: { fingerprint: argumentNow } };
  let readingNow: string | null = null;
  let heldReading: unknown;
  if (reading !== null) {
    const readingBytes = readBytes(readingFile);
    readingNow = readingBytes === null ? null : argumentFingerprint(readingBytes);
    if (readingNow !== reading.expected)
      return { conflict: { fingerprint: argumentNow, reading: readingNow } };
    if (readingBytes !== null) {
      try {
        heldReading = JSON.parse(readingBytes.toString("utf8"));
      } catch {
        throw new ArgumentLibraryFileError(
          "corrupt",
          `argument library: ${readingFile} is not valid JSON`,
          { reason: "not_json" },
          readingFile
        );
      }
      if (!ReadingFileSchema.safeParse(heldReading).success)
        throw new ArgumentLibraryFileError(
          "corrupt",
          `argument library: ${readingFile} does not fit the reading.json shape`,
          { reason: "schema", problems: [], more: 0 },
          readingFile
        );
    }
  }
  const writeArgument = argumentBytes === null || !isDeepStrictEqual(heldArgument, argument);
  const argumentText = serializeArgumentFile(argument);
  const argumentFp = writeArgument ? argumentFingerprint(argumentText) : (argumentNow as string);
  if (reading === null) {
    if (!writeArgument) return { unchanged: { fingerprint: argumentFp, reading: null } };
    writeAtomically(libraryDir, dir, argumentFile, argumentText);
    return { saved: { fingerprint: argumentFp, reading: null } };
  }
  const writeReading = readingNow === null || !isDeepStrictEqual(heldReading, reading.value);
  let readingText = serializeArgumentFile(reading.value);
  if (reading.text !== undefined) {
    try {
      if (isDeepStrictEqual(JSON.parse(reading.text), reading.value)) readingText = reading.text;
    } catch {
      /* the usual serialization stands */
    }
  }
  const readingFp = writeReading ? argumentFingerprint(readingText) : (readingNow as string);
  if (!writeArgument && !writeReading)
    return { unchanged: { fingerprint: argumentFp, reading: readingFp } };
  if (!writeReading) {
    writeAtomically(libraryDir, dir, argumentFile, argumentText);
    return { saved: { fingerprint: argumentFp, reading: readingFp } };
  }
  if (!writeArgument) {
    writeAtomically(libraryDir, dir, readingFile, readingText);
    return { saved: { fingerprint: argumentFp, reading: readingFp } };
  }

  // both files change: stage both, then two renames
  const staged: string[] = [];
  const argumentMode = modeOf(argumentFile);
  try {
    staged.push(stageTemp(dir, argumentFile, argumentText, argumentMode));
    staged.push(stageTemp(dir, readingFile, readingText, modeOf(readingFile)));
    renameSync(staged[0] as string, argumentFile);
    staged[0] = "";
  } catch (err) {
    for (const t of staged) if (t) rmSync(t, { force: true });
    throw err;
  }
  const readingTmp = staged[1] as string;
  const undo = (
    reason: "reading_moved" | "write_failed",
    code: string | undefined
  ): WriteArgumentAndReadingOutcome => {
    rmSync(readingTmp, { force: true });
    // The old bytes go back only over the content this call wrote itself. Anything else in `argument.json` now is
    // another writer's, and is never replaced (not even to restore "the original").
    const ours = fingerprintOfFile(argumentFile);
    if (ours !== argumentFp) {
      const readingNow2 = fingerprintOfFile(readingFile);
      return {
        outsideWrite: {
          fingerprint: ours,
          reading: readingNow2,
          readingHolds: readingNow2 === reading.expected ? "original" : "theirs",
        },
      };
    }
    try {
      hooks.beforeRollback?.();
      const back = stageTemp(dir, argumentFile, argumentBytes as Buffer, argumentMode);
      try {
        renameSync(back, argumentFile);
      } catch (err) {
        rmSync(back, { force: true });
        throw err;
      }
    } catch (err) {
      const now = fingerprintOfFile(argumentFile);
      if (now === argumentFp)
        return {
          partial: {
            code: code ?? errnoOf(err),
            fingerprint: now,
            reading: fingerprintOfFile(readingFile),
          },
        };
      return { uncertain: { fingerprint: now, reading: fingerprintOfFile(readingFile) } };
    }
    const verified = fingerprintOfFile(argumentFile);
    if (verified !== argumentNow)
      return { uncertain: { fingerprint: verified, reading: fingerprintOfFile(readingFile) } };
    return {
      rolledBack: {
        reason,
        ...(code !== undefined ? { code } : {}),
        fingerprint: argumentNow,
        reading: fingerprintOfFile(readingFile),
      },
    };
  };
  try {
    hooks.betweenSteps?.();
  } catch (err) {
    return undo("write_failed", errnoOf(err));
  }
  // either file changed from outside since the first step (argument.json no longer the content this call wrote, or
  // reading.json no longer the one the writer read): the second rename is not made; `undo` tells which of the two it was
  if (
    fingerprintOfFile(argumentFile) !== argumentFp ||
    fingerprintOfFile(readingFile) !== reading.expected
  )
    return undo("reading_moved", undefined);
  try {
    renameSync(readingTmp, readingFile);
  } catch (err) {
    return undo("write_failed", errnoOf(err));
  }
  sweepStaleTemps(dir);
  return { saved: { fingerprint: argumentFp, reading: readingFp } };
}

// ---- The old format, read only -------------------------------------------------------------------- //

/**
 * The Work's graph in the old format (`argument-graphs/<id>.json`), for a page that shows it marked as an old-format
 * graph; `null` when no such file exists. Nothing is written, moved or converted; an unreadable old file throws what the
 * old store throws.
 */
export function readLegacyArgumentGraph(dataDir: string, workId: string): ArgumentGraph | null {
  // The old store reads a missing file (ENOENT only) as the empty graph at rev 0; any other failure it throws. Going
  // through it keeps one classification and no check-then-read gap. A saved old graph always has rev >= 1, so rev 0
  // here is "there was no file".
  const graph = loadArgumentGraph(dataDir, workId);
  return graph.rev === 0 && graph.arguments.length === 0 && graph.edges.length === 0 ? null : graph;
}
