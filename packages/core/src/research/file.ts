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
 * The bytes of the file, read so that a swap between the checks above and the read cannot lead out of the Project: the open
 * is `O_NOFOLLOW`, everything is asked of the handle, and after the open the written path is walked again (no part a
 * symbolic link, the last one a regular file) and must name the very file that was opened (device and inode). A path that
 * was a link, or went through one, at any moment of the open is therefore refused, not read; a file with several hard links
 * is refused (a name of it may be inside the data directory). On Windows there is no `O_NOFOLLOW`: the walk and the
 * identity check are what stands (a swap there needs rights to the Project folder, and NTFS reports the file id as `ino`).
 */
function readFileNoFollow(
  root: string,
  parts: readonly string[],
  absolute: string
):
  | { state: "ok"; value: Buffer }
  | { state: "absent" }
  | { state: "refused"; detail: string }
  | { state: "problem"; problem: ReturnType<typeof problemOf> } {
  const after = (handle: Stats, fd: number) => {
    // Linux: the kernel says where the opened file really is (`/proc/self/fd/<n>`), whatever was swapped meanwhile; it must be
    // exactly the written path under the real Project root, so no link was followed anywhere on the way. (The walk below
    // follows a link in a middle part at the moment of its own `lstat`, so it cannot be the only guard.) Where `/proc` is
    // not there (macOS, Windows, a container without it) the walk and the identity check stand alone, which narrows the
    // window but cannot close it; a swap needs write rights to the Project folder.
    if (process.platform === "linux") {
      let where: string | null = null;
      try {
        where = readlinkSync(`/proc/self/fd/${fd}`);
      } catch {
        where = null;
      }
      if (where !== null && where !== join(realpathSync(root), ...parts))
        throw errno("ELOOP", "the opened file is not at the written path");
    }
    let here = root;
    for (const [index, part] of parts.entries()) {
      here = join(here, part);
      const stat = lstatSync(here);
      if (stat.isSymbolicLink()) throw errno("ELOOP", `${part} is a symbolic link`);
      const last = index === parts.length - 1;
      if (last ? !stat.isFile() : !stat.isDirectory())
        throw errno("ENOTREGULAR", "not a regular file");
      if (last && (stat.ino !== handle.ino || stat.dev !== handle.dev))
        throw errno("ELOOP", "the path no longer names the file that was opened");
    }
  };
  try {
    const bytes = readRegularFile(absolute, RESEARCH_LIMITS.openMaxBytes, { noFollow: { after } });
    return bytes === null ? { state: "absent" } : { state: "ok", value: bytes };
  } catch (err) {
    switch (code(err)) {
      case "ENOENT":
        return { state: "absent" };
      case "EMULTILINK":
        return { state: "refused", detail: "has several hard links, not opened" };
      case "ELOOP":
        return { state: "problem", problem: { kind: "symbolic_link" } };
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
  const root = resolve(projectRoot);
  const absolute = join(root, ...parts);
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
  const bytes = readFileNoFollow(root, parts, absolute);
  if (bytes.state === "absent") return { ok: false, status: "not_found", detail: "not found" };
  if (bytes.state === "refused") return refused("not_allowed", bytes.detail);
  if (bytes.state === "problem")
    return { ok: false, status: "problem", detail: bytes.problem.kind, problem: bytes.problem };
  if (bytes.value.subarray(0, 8192).includes(0))
    return { ok: false, status: "binary", detail: "not a text file" };
  const text = decode(bytes.value);
  if (text.state !== "ok") return { ok: false, status: "binary", detail: "not UTF-8 text" };
  return { ok: true, path: parts.join("/"), text: text.value, bytes: bytes.value.length };
}
