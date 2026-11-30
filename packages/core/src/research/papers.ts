/**
 * Reading and writing `papers/` (sci-skills-alignment ticket 14; contracts「与 sci-skills 对齐」第四款): the Project
 * folder's `papers/<paper>/argument.json`, `paper.md`, `vN/` and `final/`. The files are the authority; the workbench keeps no
 * copy.
 *
 * READING is bounded and honest (the same rules as `proposals.ts`, whose file readers are reused):
 * - depth two: `papers/<paper>/<file>`; a Version folder (`vN/`) and `final/` are only looked at for being there and are
 *   never entered or read (reading a Version is ticket 15);
 * - at most `PAPER_LIMITS.maxPapers` Paper folders read and `maxEntries` entries examined in one; past that the answer says
 *   it was cut (`unread`, `truncated`, `totalIsLowerBound`) and never answers "absent" for what it did not look at;
 * - a symbolic link is never followed (a link where a folder or a file belongs is `symbolic_link`), a thing that is not a
 *   regular file is never opened (`lstat`, then an `O_NOFOLLOW` non-blocking open that asks the handle again), a file over
 *   its limit is `too_large`, an unreadable one is `unreadable` with the system's code; ONLY ENOENT is "absent";
 * - an `argument.json` that is not UTF-8, not JSON, has a `version` this build does not know, or does not fit the shared
 *   schema is reported by category with the checker's messages, and its content is NOT returned;
 * - a folder that differs from another only by case or Unicode form is not opened by the wrong name (`name_collision`); past
 *   `maxPaperNames` entries that lookalike check is not made and the read says so (`collisionCheck: "not_run"`).
 *
 * WRITING is `writePaperArgument` (and `clearPaperArgument`, which removes the file): ONLY `argument.json`, never `paper.md`,
 * `vN/` or `final/`. The folder must already exist (a new Paper is the skill's); the file is read again right before the
 * write and must still be what the writer read (content fingerprint); a file this build cannot use (unreadable, not JSON,
 * unknown version, off schema, not a regular file, a link) is never overwritten whatever fingerprint is presented. The write
 * is a same-folder exclusive temporary file renamed over the target (`replaceFileAtomically`, keeping the target's permission
 * bits). No link is written through: `papers/` and the Paper folder must be real folders, and the folder is checked against
 * the identity it was pinned with after the temporary file is created (before a byte is written to it) and again before the
 * rename. A failure removes the temporary file it made; a stale one (older than ten minutes, named exactly
 * `.argument.json.<hex>.tmp`) left by a killed process is swept from the Paper folder after the next successful write. This is
 * a guard, not a lock: a directory swapped between the last check and the rename is a window it does not close, and two
 * processes writing the same file are not supported (contracts 第四款).
 */
import { type Dir, lstatSync, opendirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  PAPER_ARGUMENT_FILE,
  PAPER_FINAL_DIR,
  PAPER_LIMITS,
  PAPER_MD_FILE,
  PAPER_VERSION_PATTERN,
  PAPERS_DIR,
  type PaperListEntry,
  type PaperListResult,
  type PaperReadResult,
  type ReadOutcome,
  type ReadProblem,
  SHARED_ARGUMENT_PROBLEM_LIMIT,
  SHARED_ARGUMENT_VERSION,
  type SharedArgumentFile,
  type SharedArgumentProblem,
  sharedArgumentProblemLine,
  sharedArgumentProblems,
  validPaperName,
} from "@argelanderspace/contracts";
import { foldFolderName } from "../argument-library/folder-name.js";
import {
  argumentFingerprint,
  replaceFileAtomically,
  serializeArgumentFile,
} from "../argument-library/store.js";
import { code, decode, problemOf, readProjectFileBytes } from "./proposals.js";
import { versionStamp } from "./versions.js";

const capped = (messages: string[]): Pick<ReadProblem, "messages" | "total"> => ({
  messages: messages.slice(0, 20),
  ...(messages.length > 20 ? { total: messages.length } : {}),
});

/** The names (kind-tagged) of the entries of a folder, at most `limit` of them; `more` says there were others. */
export function entriesOf(
  folder: string,
  limit: number
):
  | { entries: { name: string; kind: "dir" | "link" | "file" | "other" }[]; more: boolean }
  | { error: string } {
  let dir: Dir;
  try {
    dir = opendirSync(folder);
  } catch (err) {
    return { error: code(err) };
  }
  const entries: { name: string; kind: "dir" | "link" | "file" | "other" }[] = [];
  let more = false;
  try {
    for (;;) {
      const entry = dir.readSync();
      if (entry === null) break;
      if (entries.length >= limit) {
        more = true;
        break;
      }
      entries.push({
        name: entry.name,
        kind: entry.isSymbolicLink()
          ? "link"
          : entry.isDirectory()
            ? "dir"
            : entry.isFile()
              ? "file"
              : "other",
      });
    }
  } catch (err) {
    return { error: code(err) };
  } finally {
    try {
      dir.closeSync();
    } catch {
      /* closed already */
    }
  }
  return { entries, more };
}

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** `papers/` as a folder: its real path is not needed, only that it is a real directory (not a link). */
type Root =
  | { ok: true }
  | { ok: false; state: "absent" }
  | { ok: false; state: "problem"; problem: ReadProblem };

function papersRoot(projectRoot: string): Root {
  try {
    const stat = lstatSync(join(projectRoot, PAPERS_DIR));
    if (stat.isSymbolicLink())
      return { ok: false, state: "problem", problem: { kind: "symbolic_link" } };
    if (!stat.isDirectory())
      return { ok: false, state: "problem", problem: { kind: "not_regular_file" } };
    return { ok: true };
  } catch (err) {
    if (code(err) === "ENOENT" || code(err) === "ENOTDIR") return { ok: false, state: "absent" };
    return { ok: false, state: "problem", problem: problemOf(err) };
  }
}

// ---------------------------------------------------------------------------------------------------------------- //
// argument.json

/** The bytes of an `argument.json` taken as a Paper's: its content, or the category of why not. */
export type PaperArgumentRead =
  | { state: "ok"; file: SharedArgumentFile; fingerprint: string; bytes: number }
  | { state: "absent" }
  | { state: "problem"; problem: ReadProblem };

/** Parse and validate the bytes of an existing `argument.json`. */
export function parsePaperArgument(bytes: Buffer): PaperArgumentRead {
  const text = decode(bytes);
  if (text.state !== "ok") return { state: "problem", problem: { kind: "not_utf8" } };
  let data: unknown;
  try {
    data = JSON.parse(text.value);
  } catch {
    return { state: "problem", problem: { kind: "not_json" } };
  }
  const version = (data as { version?: unknown } | null)?.version;
  if (typeof version === "number" && version > SHARED_ARGUMENT_VERSION)
    return {
      state: "problem",
      problem: {
        kind: "unknown_version",
        ...capped([`version is ${version}, this build reads ${SHARED_ARGUMENT_VERSION}`]),
      },
    };
  const problems = sharedArgumentProblems(data);
  if (problems.length > 0)
    return {
      state: "problem",
      problem: { kind: "schema_invalid", ...capped(problems.map(sharedArgumentProblemLine)) },
    };
  return {
    state: "ok",
    file: data as SharedArgumentFile,
    fingerprint: argumentFingerprint(bytes),
    bytes: bytes.length,
  };
}

function readArgumentAt(absolute: string): PaperArgumentRead {
  const read = readProjectFileBytes(absolute, PAPER_LIMITS.argumentMaxBytes);
  if (read.state !== "ok") return read;
  return parsePaperArgument(read.value);
}

// ---------------------------------------------------------------------------------------------------------------- //
// folders

/** What `papers/<name>` is: a real folder, or why it is not usable (a name is never "absent" unless nothing is there). */
export type PaperFolder =
  | { ok: true; dir: string; id: string; collisionCheck?: "not_run" }
  | {
      ok: false;
      status: "bad_name" | "not_found" | "name_collision" | "problem";
      detail: string;
      problem?: ReadProblem;
    };

const identity = (stat: { dev: bigint; ino: bigint }): string => `${stat.dev}:${stat.ino}`;

/**
 * The folder of Paper `name` for a read or a write. The name must be one segment; `papers/` and the folder must be real
 * directories (a link is `symbolic_link`, never followed); and the exact name must be among the folder's entries, so a file
 * system that folds case or Unicode form does not open another Paper's folder (`name_collision`) — checked on the listing
 * of at most `maxPaperNames` entries, and by the `lstat` alone past that (the folder then says `collisionCheck: "not_run"`).
 */
export function resolvePaperFolder(projectRoot: string, name: string): PaperFolder {
  if (!validPaperName(name))
    return {
      ok: false,
      status: "bad_name",
      detail: "not a Paper name (one folder name under papers/)",
    };
  const root = papersRoot(projectRoot);
  if (!root.ok)
    return root.state === "absent"
      ? { ok: false, status: "not_found", detail: "there is no papers/ folder" }
      : { ok: false, status: "problem", detail: "papers/ cannot be used", problem: root.problem };
  const listing = entriesOf(join(projectRoot, PAPERS_DIR), PAPER_LIMITS.maxPaperNames);
  // a folder that cannot be listed cannot be checked for a lookalike: that is not "there is none"
  if ("error" in listing)
    return {
      ok: false,
      status: "problem",
      detail: `papers/ cannot be listed (${listing.error}), so it is not known whether another folder differs from "${name}" only by case or Unicode form; nothing was opened`,
      problem: { kind: "unreadable", code: listing.error },
    };
  if (!listing.more) {
    const names = listing.entries.map((e) => e.name);
    if (!names.includes(name)) {
      // the same name listed in another Unicode form is a macOS volume's spelling of THIS folder only when it is canonically
      // equal; a name that merely folds equal (case) is another Paper's folder
      const other = names.find((n) => n !== name && foldFolderName(n) === foldFolderName(name));
      return other !== undefined
        ? {
            ok: false,
            status: "name_collision",
            detail: `papers/ has "${other}", which differs from "${name}" only by case or Unicode form; nothing was opened`,
          }
        : { ok: false, status: "not_found", detail: "no such Paper" };
    }
  }
  const dir = join(projectRoot, PAPERS_DIR, name);
  try {
    const stat = lstatSync(dir, { bigint: true });
    if (stat.isSymbolicLink())
      return {
        ok: false,
        status: "problem",
        detail: "the Paper's folder is a symbolic link; it is not followed",
        problem: { kind: "symbolic_link" },
      };
    if (!stat.isDirectory())
      return {
        ok: false,
        status: "problem",
        detail: "the Paper is not a folder",
        problem: { kind: "not_regular_file" },
      };
    // past the listing's bound the lookalike check was not made: the answer says so instead of passing silently
    return {
      ok: true,
      dir,
      id: identity(stat),
      ...(listing.more ? { collisionCheck: "not_run" as const } : {}),
    };
  } catch (err) {
    if (code(err) === "ENOENT") return { ok: false, status: "not_found", detail: "no such Paper" };
    return { ok: false, status: "problem", detail: code(err), problem: problemOf(err) };
  }
}

const problemWord = (read: ReadOutcome<unknown> | PaperArgumentRead): string =>
  read.state === "ok" ? "present" : read.state === "absent" ? "absent" : read.problem.kind;

type FinalState = Extract<PaperReadResult, { ok: true }>["final"];

function finalOf(dir: string): FinalState {
  try {
    const stat = lstatSync(join(dir, PAPER_FINAL_DIR));
    if (stat.isSymbolicLink()) return { state: "problem", problem: { kind: "symbolic_link" } };
    if (stat.isDirectory()) return { state: "dir" };
    return { state: "problem", problem: { kind: "not_regular_file" } };
  } catch (err) {
    return code(err) === "ENOENT"
      ? { state: "absent" }
      : { state: "problem", problem: problemOf(err) };
  }
}

function paperMdOf(dir: string): ReadOutcome<{ text: string; bytes: number }> {
  const read = readProjectFileBytes(join(dir, PAPER_MD_FILE), PAPER_LIMITS.paperMdMaxBytes);
  if (read.state !== "ok") return read;
  const text = decode(read.value);
  return text.state === "ok"
    ? { state: "ok", value: { text: text.value, bytes: read.value.length } }
    : text;
}

/** What a Paper's folder listing says about its Version folders: the names found, whether the listing was cut, or that it could not be taken. */
export interface VersionsRead {
  versions: string[];
  /** The folder holds more entries than the reader examines: the count is "at least". */
  truncated: boolean;
  /** The folder could not be listed (the system's code): the count is NOT KNOWN, and `versions` is empty. */
  unreadable?: string;
}

/** The Version folders (real directories named `vN`) of a listing of a Paper's folder, by number. */
export function versionsFromListing(
  listing:
    | { entries: { name: string; kind: "dir" | "link" | "file" | "other" }[]; more: boolean }
    | { error: string }
): VersionsRead {
  if ("error" in listing) return { versions: [], truncated: false, unreadable: listing.error };
  const versions = listing.entries
    .filter((e) => e.kind === "dir" && PAPER_VERSION_PATTERN.test(e.name))
    .map((e) => e.name)
    .sort(
      (a, b) =>
        Number(PAPER_VERSION_PATTERN.exec(a)?.[1]) - Number(PAPER_VERSION_PATTERN.exec(b)?.[1])
    )
    .slice(0, PAPER_LIMITS.maxVersions);
  return { versions, truncated: listing.more };
}

/** Version folders among the first entries of a Paper's folder (real directories only); a folder that cannot be listed is `unreadable`, never "none". */
function versionsOf(dir: string): VersionsRead {
  return versionsFromListing(entriesOf(dir, PAPER_LIMITS.maxEntries));
}

// ---------------------------------------------------------------------------------------------------------------- //
// list and read

export function listPapers(projectRoot: string): PaperListResult {
  const root = papersRoot(projectRoot);
  if (!root.ok)
    return root.state === "absent"
      ? { folder: "absent", papers: [], total: 0, unread: 0 }
      : { folder: root.problem.kind, folderProblem: root.problem, papers: [], total: 0, unread: 0 };
  const listing = entriesOf(join(projectRoot, PAPERS_DIR), PAPER_LIMITS.maxPaperNames);
  if ("error" in listing)
    return {
      folder: "unreadable",
      folderProblem: { kind: "unreadable", code: listing.error },
      papers: [],
      total: 0,
      unread: 0,
    };
  // only folders (a link in a folder's place counts: it is reported) are Papers; a plain file or a dot name is not
  const candidates = listing.entries
    .filter(
      (e) =>
        !e.name.startsWith(".") && (e.kind === "dir" || e.kind === "link" || e.kind === "other")
    )
    .map((e) => e.name)
    .sort(byName);
  const groups = new Map<string, string[]>();
  for (const name of candidates) {
    const key = foldFolderName(name);
    groups.set(key, [...(groups.get(key) ?? []), name]);
  }
  const read = candidates.slice(0, PAPER_LIMITS.maxPapers);
  const papers: PaperListEntry[] = read.map((name) => {
    const lookalikes = (groups.get(foldFolderName(name)) ?? []).filter((n) => n !== name);
    const entry = paperEntry(projectRoot, name);
    return lookalikes.length > 0 ? { ...entry, lookalikes } : entry;
  });
  return {
    folder: "ok",
    papers,
    total: candidates.length,
    ...(listing.more ? { totalIsLowerBound: true } : {}),
    unread: Math.max(0, candidates.length - read.length),
  };
}

function paperEntry(projectRoot: string, name: string): PaperListEntry {
  const dir = join(projectRoot, PAPERS_DIR, name);
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(dir);
  } catch (err) {
    return {
      name,
      problem: problemOf(err),
      argument: "unknown",
      paperMd: "unknown",
      versions: 0,
      final: false,
    };
  }
  if (stat.isSymbolicLink() || !stat.isDirectory())
    return {
      name,
      problem: { kind: stat.isSymbolicLink() ? "symbolic_link" : "not_regular_file" },
      argument: "unknown",
      paperMd: "unknown",
      versions: 0,
      final: false,
    };
  const { versions, truncated, unreadable } = versionsOf(dir);
  const arg = readArgumentAt(join(dir, PAPER_ARGUMENT_FILE));
  const md = paperMdOf(dir);
  return {
    name,
    argument: problemWord(arg),
    paperMd: problemWord(md),
    versions: versions.length,
    final: finalOf(dir).state === "dir",
    ...(truncated ? { truncated: true } : {}),
    ...(unreadable !== undefined ? { versionsUnreadable: unreadable } : {}),
  };
}

/** One Paper: `argument.json` (parsed, with its fingerprint), `paper.md`, the Version folders and `final/`; nothing is written. */
export function readPaper(projectRoot: string, name: string): PaperReadResult {
  const folder = resolvePaperFolder(projectRoot, name);
  if (!folder.ok)
    return {
      ok: false,
      status: folder.status === "problem" ? "problem" : folder.status,
      detail: folder.detail,
      ...(folder.problem ? { problem: folder.problem } : {}),
    };
  const arg = readArgumentAt(join(folder.dir, PAPER_ARGUMENT_FILE));
  const md = paperMdOf(folder.dir);
  const { versions, truncated, unreadable } = versionsOf(folder.dir);
  return {
    ok: true,
    name,
    argument:
      arg.state === "ok"
        ? { state: "ok", file: arg.file, fingerprint: arg.fingerprint, bytes: arg.bytes }
        : arg,
    paperMd: md.state === "ok" ? { state: "ok", text: md.value.text, bytes: md.value.bytes } : md,
    versions,
    final: finalOf(folder.dir),
    ...(truncated ? { truncated: true } : {}),
    ...(unreadable !== undefined ? { versionsUnreadable: unreadable } : {}),
    ...(folder.collisionCheck ? { collisionCheck: folder.collisionCheck } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------------------- //
// watching

function stampOf(path: string): string {
  try {
    const stat = lstatSync(path, { bigint: true });
    const kind = stat.isSymbolicLink() ? "l" : stat.isFile() ? "f" : stat.isDirectory() ? "d" : "x";
    return `${kind}${stat.mtimeNs}:${stat.size}`;
  } catch (err) {
    return code(err) === "ENOENT" ? "-" : "!";
  }
}

/**
 * A stamp per Paper folder (key = its name), and `""` for `papers/` itself, for the server's watcher: the `lstat` stamps of
 * `argument.json`, `paper.md`, `final` and the Version folders (so an agent adding `v3/` is noticed) within the reader's own
 * bounds. Nothing is opened: a link is stamped as a link, a pipe as a pipe. Dot names (temporary files of an atomic rename)
 * are ignored.
 */
export function papersFingerprint(projectRoot: string): Map<string, string> {
  const out = new Map<string, string>();
  const root = join(projectRoot, PAPERS_DIR);
  const rootStamp = stampOf(root);
  out.set("", rootStamp.startsWith("d") ? "d" : rootStamp);
  if (!rootStamp.startsWith("d")) return out;
  const listing = entriesOf(root, PAPER_LIMITS.maxPaperNames);
  if ("error" in listing) {
    out.set("", "!");
    return out;
  }
  const names = listing.entries
    .filter(
      (e) =>
        !e.name.startsWith(".") && (e.kind === "dir" || e.kind === "link" || e.kind === "other")
    )
    .map((e) => e.name)
    .sort(byName)
    .slice(0, PAPER_LIMITS.maxPapers);
  for (const name of names) {
    const folder = join(root, name);
    const folderStamp = stampOf(folder);
    if (!folderStamp.startsWith("d")) {
      out.set(name, `folder:${folderStamp}`);
      continue;
    }
    const inside = entriesOf(folder, PAPER_LIMITS.maxEntries);
    const versions =
      "error" in inside
        ? ["!"]
        : inside.entries
            .filter((e) => PAPER_VERSION_PATTERN.test(e.name) || e.name === PAPER_FINAL_DIR)
            // a Version's files are read by the page (ticket 15): an edit in place changes a file's stamp, not the folder's
            .map((e) => {
              const at = join(folder, e.name);
              const stamp = stampOf(at);
              return `${e.name}=${stamp}${stamp.startsWith("d") ? `[${versionStamp(at)}]` : ""}`;
            })
            .sort(byName);
    out.set(
      name,
      [
        `${PAPER_ARGUMENT_FILE}=${stampOf(join(folder, PAPER_ARGUMENT_FILE))}`,
        `${PAPER_MD_FILE}=${stampOf(join(folder, PAPER_MD_FILE))}`,
        `${PAPER_FINAL_DIR}=${stampOf(join(folder, PAPER_FINAL_DIR))}`,
        ...versions,
      ].join("\n")
    );
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------- //
// writing

export type WritePaperOutcome =
  | { saved: { fingerprint: string } }
  /** The file already held exactly this content: nothing was written. */
  | { unchanged: { fingerprint: string } }
  /** The value does not fit the shared schema: nothing was written. */
  | { invalid: SharedArgumentProblem[]; more: number }
  /** `paper.id` is not the Paper's folder name: nothing was written. */
  | { paper_id: { expected: string; got: string } }
  /** The file is not what the writer read (`null`: there is none): nothing was written. */
  | { conflict: { fingerprint: string | null } }
  /**
   * The Paper's folder or its `argument.json` cannot be used and is never overwritten, whatever fingerprint was presented:
   * the folder is missing, a link, not a folder, a lookalike; or the file is a link, not a regular file, unreadable, not
   * JSON, of an unknown version or off schema (`problem` says which). Nothing was written.
   */
  | {
      refused:
        | {
            reason: "folder";
            status: "bad_name" | "not_found" | "name_collision" | "problem";
            detail: string;
            problem?: ReadProblem;
          }
        | { reason: "file"; problem: ReadProblem };
    }
  /** The folder was replaced between the staging and the rename: nothing was written, the temporary file is gone. */
  | { folder_changed: true };

export interface WritePaperHooks {
  /** Called after the temporary file is complete and before the rename (a test throws here to fail the write). */
  beforeRename?: (tmp: string) => void;
  /** Called right before the temporary file is created (a test swaps the folder here). */
  beforeCreate?: () => void;
  /** Called once the temporary file exists, before anything is written. */
  afterCreate?: (tmp: string) => void;
}

/** The only temp names the Paper writer makes; the sweep after a write removes nothing else. */
const PAPER_TEMP = /^\.argument\.json\.[0-9a-f]{16}\.tmp$/;

/**
 * Replace Paper `name`'s `argument.json` with `value`, on the condition that it is still what the writer read
 * (`expectedFingerprint`; `null` = there was no file). Order: schema → `paper.id` → folder → existing file usable → fingerprint
 * → equal content → write; the first failure writes nothing. Throws only a system error of the write itself (the temporary
 * file is removed first).
 */
export function writePaperArgument(
  projectRoot: string,
  name: string,
  value: unknown,
  expectedFingerprint: string | null,
  hooks: WritePaperHooks = {}
): WritePaperOutcome {
  const problems = sharedArgumentProblems(value);
  if (problems.length > 0)
    return {
      invalid: problems.slice(0, SHARED_ARGUMENT_PROBLEM_LIMIT),
      more: Math.max(0, problems.length - SHARED_ARGUMENT_PROBLEM_LIMIT),
    };
  const got = (value as SharedArgumentFile).paper.id;
  if (got !== name) return { paper_id: { expected: name, got } };
  const folder = resolvePaperFolder(projectRoot, name);
  if (!folder.ok)
    return {
      refused: {
        reason: "folder",
        status: folder.status,
        detail: folder.detail,
        ...(folder.problem ? { problem: folder.problem } : {}),
      },
    };
  const file = join(folder.dir, PAPER_ARGUMENT_FILE);
  const current = readProjectFileBytes(file, PAPER_LIMITS.argumentMaxBytes);
  if (current.state === "problem") return { refused: { reason: "file", problem: current.problem } };
  let held: SharedArgumentFile | null = null;
  let currentFingerprint: string | null = null;
  if (current.state === "ok") {
    const parsed = parsePaperArgument(current.value);
    if (parsed.state === "problem") return { refused: { reason: "file", problem: parsed.problem } };
    if (parsed.state === "ok") {
      held = parsed.file;
      currentFingerprint = parsed.fingerprint;
    }
  }
  if (currentFingerprint !== expectedFingerprint)
    return { conflict: { fingerprint: currentFingerprint } };
  if (held !== null && isDeepStrictEqual(held, value))
    return { unchanged: { fingerprint: currentFingerprint as string } };
  const text = serializeArgumentFile(value);
  // the folder is still the folder that was checked (not swapped for a link meanwhile): a guard right before the rename, not a
  // lock — a directory replaced between this check and the rename by another process is not covered (contracts 第四款)
  const folderStill = (): boolean => {
    try {
      const now = lstatSync(folder.dir, { bigint: true });
      return !(now.isSymbolicLink() || !now.isDirectory() || identity(now) !== folder.id);
    } catch {
      return false;
    }
  };
  const renamed = replaceFileAtomically(
    folder.dir,
    file,
    text,
    (tmp) => {
      hooks.beforeRename?.(tmp);
      return folderStill();
    },
    {
      sweepPattern: PAPER_TEMP,
      ...(hooks.beforeCreate ? { beforeCreate: hooks.beforeCreate } : {}),
      // the folder is the pinned one before a byte of the content is written, so a folder swapped for another path never receives it
      afterCreate: (tmp) => {
        hooks.afterCreate?.(tmp);
        return folderStill();
      },
    }
  );
  return renamed ? { saved: { fingerprint: argumentFingerprint(text) } } : { folder_changed: true };
}

// ---------------------------------------------------------------------------------------------------------------- //
// clear

export type ClearPaperOutcome =
  | { cleared: { fingerprint: string } }
  /** There was no `argument.json` and none was named: nothing to remove. */
  | { absent: true }
  | { conflict: { fingerprint: string | null } }
  | Extract<WritePaperOutcome, { refused: unknown } | { folder_changed: true }>;

/**
 * Remove Paper `name`'s `argument.json` (a "clear": an empty graph is not a valid argument file, so no graph is the file's
 * absence), on the condition that it is still what the caller read (`expectedFingerprint`; never `null` for a file that
 * exists). `paper.md`, `vN/` and `final/` are never touched. The same guards as the write: the folder is a real folder, a
 * file this build cannot use (a link, not a regular file, unreadable, off schema…) is not removed here, the fingerprint is
 * compared on the bytes just read, and the folder is checked once more right before the removal. Throws only a system
 * error of the removal itself.
 */
export function clearPaperArgument(
  projectRoot: string,
  name: string,
  expectedFingerprint: string | null
): ClearPaperOutcome {
  const folder = resolvePaperFolder(projectRoot, name);
  if (!folder.ok)
    return {
      refused: {
        reason: "folder",
        status: folder.status,
        detail: folder.detail,
        ...(folder.problem ? { problem: folder.problem } : {}),
      },
    };
  const file = join(folder.dir, PAPER_ARGUMENT_FILE);
  const current = readProjectFileBytes(file, PAPER_LIMITS.argumentMaxBytes);
  if (current.state === "problem") return { refused: { reason: "file", problem: current.problem } };
  if (current.state === "absent")
    return expectedFingerprint === null ? { absent: true } : { conflict: { fingerprint: null } };
  const parsed = parsePaperArgument(current.value);
  if (parsed.state === "problem") return { refused: { reason: "file", problem: parsed.problem } };
  if (parsed.state !== "ok") return { absent: true };
  if (parsed.fingerprint !== expectedFingerprint)
    return { conflict: { fingerprint: parsed.fingerprint } };
  const now = lstatSync(folder.dir, { bigint: true });
  if (now.isSymbolicLink() || !now.isDirectory() || identity(now) !== folder.id)
    return { folder_changed: true };
  rmSync(file);
  return { cleared: { fingerprint: parsed.fingerprint } };
}
