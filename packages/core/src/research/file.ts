/**
 * Opening a file of the Project for the research page (sci-skills-alignment ticket 12; `docs/research.md`「打开指针里的文件」).
 * The page shows a pointer (`sims/r1/status.json`) and offers to open it; this is what answers, and it is deliberately NOT a
 * general file reader. What may be opened is a whitelist:
 *
 * (a) a regular file inside `proposals/` (`table.md`, a proposal's notes), or
 * (b) a path that the proposal or progress record of the round the caller names POINTS AT, as the caller re-read it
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
import { lstatSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  normalizePointerPath,
  PROPOSALS_DIR,
  RESEARCH_LIMITS,
  type ResearchFileResult,
} from "@argelanderspace/contracts";
import { reachesFolder } from "../path-inside.js";
import { code, decode, problemOf, readProjectFileBytes } from "./proposals.js";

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
  const bytes = readProjectFileBytes(absolute, RESEARCH_LIMITS.openMaxBytes);
  if (bytes.state === "absent") return { ok: false, status: "not_found", detail: "not found" };
  if (bytes.state === "problem")
    return { ok: false, status: "problem", detail: bytes.problem.kind, problem: bytes.problem };
  if (bytes.value.subarray(0, 8192).includes(0))
    return { ok: false, status: "binary", detail: "not a text file" };
  const text = decode(bytes.value);
  if (text.state !== "ok") return { ok: false, status: "binary", detail: "not UTF-8 text" };
  return { ok: true, path: parts.join("/"), text: text.value, bytes: bytes.value.length };
}
