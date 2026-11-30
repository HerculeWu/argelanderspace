/**
 * Opening a file of the Project for the research page (sci-skills-alignment ticket 12; `docs/research.md`「打开指针里的文件」).
 * The page shows a pointer (`sims/r1/status.json`) and offers to open it; this is what answers, and it is deliberately NOT a
 * general file reader. What may be opened is a whitelist:
 *
 * (a) a regular file inside `proposals/` (`table.md`, a proposal's notes), or
 * (b) a path that the progress record of the round the caller names POINTS AT, in a field the page shows with a button (`pointerPaths`), as the caller re-read it
 *     (`pointed`: the route builds it from `pointerPaths`; a path not in it is refused).
 *
 * On top of the whitelist, always refused: a path that after every link is followed (`realpath`, and by device+inode of its
 * folders) lies inside the data directory, which holds the argument library, the workbench token and the annotations; a path
 * with a part that starts with a dot (`.git`, `.env`, `.scratch`); a part that is a symbolic link; anything that is not a
 * regular file; anything over `openMaxBytes`; anything that is not UTF-8 text. "Inside a folder" is `isInside` and
 * `reachesFolder` (core `path-inside.ts`, the Copilot file tools' own definition: names fold by platform, and both the real
 * and the written path count), so `Literatures/…` on a case-insensitive disk or a data directory entered through an alias is
 * the same refusal.
 */
import { lstatSync, readlinkSync, realpathSync, type Stats, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  normalizePointerPath,
  PROPOSALS_DIR,
  RESEARCH_LIMITS,
  type ResearchFileResult,
} from "@argelanderspace/contracts";
import { reachesFolder } from "../path-inside.js";
import { readRegularFile } from "../regular-file.js";
import { code, decode, problemOf } from "./proposals.js";

export interface ProjectFileOptions {
  /** Folders that are never opened from here (the data directory). */
  forbidden: readonly string[];
  /** Normalized paths outside `proposals/` that the round being read points at; none: only `proposals/` opens. */
  pointed?: ReadonlySet<string>;
  /** The path rules to fold names by (the running platform unless a test says otherwise). */
  platform?: NodeJS.Platform;
  /**
   * Ask the kernel where the opened file is (`/proc/self/fd`, Linux only). Default: where `/proc` exists. A test turns it
   * off to run the path of the platforms that have no `/proc` (macOS, Windows) on Linux.
   */
  useProc?: boolean;
}

const refused = (
  status: "bad_path" | "outside_project" | "not_allowed",
  detail: string
): ResearchFileResult => ({ ok: false, status, detail });

const realOf = (path: string): string | null => {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
};

/** Whether any folder on the way to `real` (itself included, if it is one) is the same folder as one of `forbidden`. */
function sameFolderAs(real: string, forbidden: readonly string[]): boolean {
  const identities = forbidden.flatMap((folder) => {
    try {
      const stat = statSync(folder, { bigint: true });
      return stat.ino === 0n ? [] : [`${stat.dev}:${stat.ino}`];
    } catch {
      return [];
    }
  });
  if (identities.length === 0) return false;
  let here = real;
  for (;;) {
    try {
      const stat = statSync(here, { bigint: true });
      if (stat.ino !== 0n && identities.includes(`${stat.dev}:${stat.ino}`)) return true;
    } catch {
      // a part that cannot be looked at proves nothing; the other checks still stand
    }
    const up = dirname(here);
    if (up === here) return false;
    here = up;
  }
}

/**
 * A folder as a caller vouched for it at one moment: its real path (a string) and its `dev:ino`. Reading under a pinned root
 * compares everything with THIS, never with a fresh `realpath(root)`: a fresh answer follows a link that was swapped in
 * after the caller's check (the folder and a link to another folder exchanged with `renameat2(RENAME_EXCHANGE)`), and so
 * agrees with whatever was opened.
 */
export interface PinnedRoot {
  real: string;
  id: string;
}

/**
 * Pin `root`: its real path and identity as they are now, or `null` when it is not a folder, or when the name, its real
 * path and what the name leads to do not agree at this very moment (a swap in progress). With `noLink` the name itself must
 * not be a symbolic link (the argument library folder is the real one or nothing).
 */
export function pinRoot(root: string, options: { noLink?: boolean } = {}): PinnedRoot | null {
  try {
    if (options.noLink) {
      const named = lstatSync(root, { bigint: true });
      if (named.isSymbolicLink() || !named.isDirectory()) return null;
    }
    const led = statSync(root, { bigint: true });
    if (!led.isDirectory()) return null;
    const real = realpathSync(root);
    const actual = statSync(real, { bigint: true });
    if (actual.dev !== led.dev || actual.ino !== led.ino) return null;
    return { real, id: `${actual.dev}:${actual.ino}` };
  } catch {
    return null;
  }
}

const rootStill = (pinned: PinnedRoot): boolean => {
  try {
    const now = statSync(pinned.real, { bigint: true });
    return now.isDirectory() && `${now.dev}:${now.ino}` === pinned.id;
  } catch {
    return false;
  }
};

/**
 * The identity (`dev:ino`) of every part of `parts` under `root`, the way a walk with `lstat` sees them now: no part a
 * symbolic link, every folder a directory, the last a regular file. Throws like a refusal when one is not.
 */
function chainIdentities(root: string, parts: readonly string[]): string[] {
  const out: string[] = [];
  let here = root;
  for (const [index, part] of parts.entries()) {
    here = join(here, part);
    const stat = lstatSync(here, { bigint: true });
    if (stat.isSymbolicLink()) throw errno("ELOOP", `${part} is a symbolic link`);
    const last = index === parts.length - 1;
    if (last ? !stat.isFile() : !stat.isDirectory())
      throw errno("ENOTREGULAR", "not a regular file");
    out.push(`${stat.dev}:${stat.ino}`);
  }
  return out;
}

/**
 * The bytes of the file, read so that a swap between the checks above and the read cannot lead out of the Project: the open
 * is `O_NOFOLLOW`, everything is asked of the handle, and after the open the written path is walked again and must name
 * the very file that was opened. A path that was a link, or went through one, at any moment of the open is therefore refused,
 * not read; a file with several hard links is refused (a name of it may be inside the data directory).
 *
 * Where the kernel can say where the opened file is (Linux `/proc/self/fd`), that answer must be the written path under the
 * real Project root: no link was followed anywhere, whatever was swapped meanwhile. Where it cannot (macOS, Windows), Node
 * has no `openat`, so a folder in the MIDDLE of the path swapped for a link to another folder and back can slip between two
 * of the walk's own `lstat`s. The residual is cut by repetition, not closed: the identities of every part are taken BEFORE
 * the open (`before`) and again twice AFTER it with the real path asked in between, and the content is returned only when all
 * three agree and the last part is the opened file. `docs/research.md` gives the measured number of hits of the swap test.
 */
/** Walks (and real-path questions) after the open where the kernel cannot say where the opened file is. */
const WALKS_AFTER_OPEN = 4;

/** How often a read whose path changed under it is started again before it is reported as `changed_while_reading`. */
const READ_ATTEMPTS = 3;

type NoFollowRead =
  | { state: "ok"; value: Buffer }
  | { state: "absent" }
  | { state: "refused"; detail: string }
  | { state: "problem"; problem: ReturnType<typeof problemOf> };

/**
 * One read, retried while the path changes under it (an editor saving by writing a temporary file and renaming it over
 * this one): a link is reported as a link only when one is SEEN, by the open itself or by a walk of the path afterwards; a
 * path that merely differs from the one the open saw is `changed_while_reading`, and the read is made again first.
 */
function readFileNoFollow(
  pinned: PinnedRoot,
  parts: readonly string[],
  absolute: string,
  useProc: boolean,
  maxBytes: number
): NoFollowRead {
  const root = pinned.real;
  for (let attempt = 1; ; attempt++) {
    const once = readFileNoFollowOnce(pinned, parts, absolute, useProc, maxBytes);
    if (once.state !== "problem" || once.problem.kind !== "changed_while_reading") return once;
    try {
      chainIdentities(root, parts);
    } catch (err) {
      if (code(err) === "ELOOP") return { state: "problem", problem: { kind: "symbolic_link" } };
    }
    if (attempt >= READ_ATTEMPTS) return once;
  }
}

function readFileNoFollowOnce(
  pinned: PinnedRoot,
  parts: readonly string[],
  absolute: string,
  useProc: boolean,
  maxBytes: number
): NoFollowRead {
  const root = pinned.real;
  const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((v, i) => v === b[i]);
  let before: string[] | null = null;
  try {
    before = chainIdentities(root, parts);
  } catch {
    before = null; // the open below says why (absent, a link, ...)
  }
  const after = (handle: Stats, fd: number) => {
    // the root is the folder the caller checked, by identity: not whatever a link at its name leads to now
    if (!rootStill(pinned))
      throw errno("ECHANGED", "the root is no longer the folder that was checked");
    let procOk = false;
    if (useProc) {
      let where: string | null = null;
      try {
        where = readlinkSync(`/proc/self/fd/${fd}`);
      } catch {
        where = null;
      }
      if (where !== null) {
        procOk = true;
        if (where !== join(root, ...parts))
          throw errno("ECHANGED", "the opened file is not at the written path");
      }
    }
    const first = chainIdentities(root, parts);
    const last = first[first.length - 1];
    if (last !== `${handle.dev}:${handle.ino}`)
      throw errno("ECHANGED", "the path no longer names the file that was opened");
    if (!procOk) {
      // no kernel answer: ask for the real path and walk again, several times; every walk must agree with the one before the
      // open, so a swap has to be in place at the open and out of it, then in again, then out, ... across all of them
      if (before === null || !same(before, first))
        throw errno("ECHANGED", "the path changed while it was opened");
      for (let round = 0; round < WALKS_AFTER_OPEN; round++) {
        if (realpathSync(absolute) !== join(root, ...parts))
          throw errno("ECHANGED", "the path leads through a link");
        if (!rootStill(pinned)) throw errno("ECHANGED", "the root changed while it was opened");
        if (!same(first, chainIdentities(root, parts)))
          throw errno("ECHANGED", "the path changed while it was opened");
      }
    }
  };
  try {
    const bytes = readRegularFile(absolute, maxBytes, { noFollow: { after } });
    return bytes === null ? { state: "absent" } : { state: "ok", value: bytes };
  } catch (err) {
    switch (code(err)) {
      case "ENOENT":
        return { state: "absent" };
      case "EMULTILINK":
        return { state: "refused", detail: "has several hard links, not opened" };
      case "ELOOP":
        return { state: "problem", problem: { kind: "symbolic_link" } };
      case "ECHANGED":
        return { state: "problem", problem: { kind: "changed_while_reading" } };
      default:
        return { state: "problem", problem: problemOf(err) };
    }
  }
}

function errno(codeName: string, message: string): NodeJS.ErrnoException {
  const err: NodeJS.ErrnoException = new Error(message);
  err.code = codeName;
  return err;
}

/** The text of one whitelisted file of the Project, or why it is not given. */
export function readProjectText(
  projectRoot: string,
  relative: string,
  options: ProjectFileOptions
): ResearchFileResult {
  const platform = options.platform ?? process.platform;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
  if (relative === "" || /[\u0000-\u001f]/.test(relative)) return refused("bad_path", "not a path");
  const slashed = relative.replaceAll("\\", "/");
  if (slashed.startsWith("/") || /^[A-Za-z]:/.test(slashed))
    return refused("outside_project", "an absolute path is not in the Project");
  const parts = slashed.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.length === 0 || parts.includes(".."))
    return refused("outside_project", "a path with .. is not taken");
  if (parts.some((part) => part.startsWith(".")))
    return refused("not_allowed", "a path with a part that starts with a dot is not opened");
  const normalized = normalizePointerPath(parts.join("/"));
  const inProposals = parts.length >= 2 && parts[0] === PROPOSALS_DIR;
  const pointed = options.pointed?.has(normalized) ?? false;
  // the Project root as it is now, by real path and identity; everything below (the guards, the read) is about THIS folder
  const pinned = pinRoot(resolve(projectRoot));
  if (pinned === null) return { ok: false, status: "not_found", detail: "not found" };
  const absolute = join(pinned.real, ...parts);
  // the data directory, written or real, before anything else about the path is looked at
  const real = realOf(absolute);
  const guarded = options.forbidden.map((folder) => ({ folder, real: realOf(folder) }));
  for (const { folder, real: realFolder } of guarded) {
    if (reachesFolder({ absolute, real }, folder, realFolder, platform))
      return refused("outside_project", "the data directory is not opened from here");
  }
  if (real !== null && sameFolderAs(real, options.forbidden))
    return refused("outside_project", "the data directory is not opened from here");
  if (!inProposals && !pointed)
    return refused(
      "not_allowed",
      "only files in proposals/ and files the round's proposal or record points at are opened"
    );
  return readTextUnderRoot(pinned.real, parts, {
    maxBytes: RESEARCH_LIMITS.openMaxBytes,
    useProc: options.useProc ?? true,
    pinned,
  });
}

export interface TextUnderRootOptions {
  maxBytes: number;
  /**
   * The root as the caller checked it (`pinRoot`): the real path and identity every later check compares with. Without it
   * the root is pinned at the start of the call, which fixes the window inside the call but not the one between the
   * caller's own check and the call.
   */
  pinned?: PinnedRoot;
  /** Ask the kernel where the opened file is (see `ProjectFileOptions.useProc`). */
  useProc?: boolean;
}

/**
 * The text of the regular file `parts` under `root`, read the way the research page's file route reads (and the argument
 * library page's: one implementation): every part is `lstat`ed (a link, in any place, is a problem; a part before the last
 * that is not a folder is not found), then the open is `O_NOFOLLOW`, everything is asked of the handle, the path is
 * walked again and must name the opened file, a file with several hard links is refused, and the content is UTF-8 text or
 * `binary`. The caller has already decided WHAT may be opened (a whitelist, the folders that are never reached); this decides
 * that what is opened is the file the path names and nothing a link or a swap led to. `root` is the caller's to vouch for,
 * and to pin (`options.pinned`): the kernel's answer for the opened file and every walk are compared with the pinned real
 * path and identity, not with a fresh `realpath(root)`.
 */
export function readBytesUnderRoot(
  rootGiven: string,
  parts: readonly string[],
  options: TextUnderRootOptions
): BytesUnderRootResult {
  const pinned = options.pinned ?? pinRoot(rootGiven);
  if (pinned === null) return { ok: false, status: "not_found", detail: "not found" };
  const root = pinned.real;
  const absolute = join(root, ...parts);
  let here = root;
  for (const [index, part] of parts.entries()) {
    here = join(here, part);
    try {
      const stat = lstatSync(here);
      if (stat.isSymbolicLink())
        return {
          ok: false,
          status: "problem",
          detail: `${parts.slice(0, index + 1).join("/")} is a symbolic link`,
          problem: { kind: "symbolic_link" },
        };
      if (index < parts.length - 1 && !stat.isDirectory())
        return { ok: false, status: "not_found", detail: "not found" };
    } catch (err) {
      if (code(err) === "ENOENT") return { ok: false, status: "not_found", detail: "not found" };
      return { ok: false, status: "problem", detail: code(err), problem: problemOf(err) };
    }
  }
  const bytes = readFileNoFollow(
    pinned,
    parts,
    absolute,
    (options.useProc ?? true) && process.platform === "linux",
    options.maxBytes
  );
  if (bytes.state === "absent") return { ok: false, status: "not_found", detail: "not found" };
  if (bytes.state === "refused")
    return { ok: false, status: "multiple_links", detail: bytes.detail };
  if (bytes.state === "problem")
    return { ok: false, status: "problem", detail: bytes.problem.kind, problem: bytes.problem };
  return { ok: true, path: parts.join("/"), bytes: bytes.value };
}

/** What `readBytesUnderRoot` answers: the bytes, or the same refusals as the text read (`ResearchFileResult`). */
export type BytesUnderRootResult =
  | { ok: true; path: string; bytes: Buffer }
  | Extract<ResearchFileResult, { ok: false }>;

/** The text of the regular file `parts` under `root`: `readBytesUnderRoot`, then UTF-8 text without NUL (else `binary`). */
export function readTextUnderRoot(
  rootGiven: string,
  parts: readonly string[],
  options: TextUnderRootOptions
): ResearchFileResult {
  const read = readBytesUnderRoot(rootGiven, parts, options);
  if (!read.ok) return read;
  if (read.bytes.subarray(0, 8192).includes(0))
    return { ok: false, status: "binary", detail: "not a text file" };
  const text = decode(read.bytes);
  if (text.state !== "ok") return { ok: false, status: "binary", detail: "not UTF-8 text" };
  return { ok: true, path: parts.join("/"), text: text.value, bytes: read.bytes.length };
}
