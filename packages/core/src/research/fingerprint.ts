/**
 * The change fingerprint of `proposals/` for the server's watcher (sci-skills-alignment ticket 12). External agents write
 * `round-N.json`, `round-N.progress.md` and `table.md` directly, so the watcher polls and compares, per proposal folder, a
 * stamp of each file that matters (name, kind, size, modification time in nanoseconds). Nothing is opened or read: every
 * stamp is an `lstat`, so a symbolic link is stamped as a link and never followed, and a pipe in a file's place is stamped
 * as a pipe and never opened.
 *
 * Bounds (the same as the reader's, `RESEARCH_LIMITS`): `proposals/<name>/<file>` is the whole depth; at most
 * `maxProposals` folders and `maxEntries` entries of one are looked at, so a change beyond those is not noticed. Dot names
 * (editor swap files, temporary files of an atomic rename) are ignored. The key `""` stands for `proposals/` itself.
 */
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  CANVAS_FILE_PATTERN,
  PROGRESS_FILE_PATTERN,
  PROPOSALS_DIR,
  RESEARCH_LIMITS,
  ROUND_FILE_PATTERN,
  TABLE_FILE,
} from "@argelanderspace/contracts";

function stampOf(path: string): string {
  try {
    const stat = lstatSync(path, { bigint: true });
    const kind = stat.isSymbolicLink() ? "l" : stat.isFile() ? "f" : stat.isDirectory() ? "d" : "x";
    return `${kind}${stat.mtimeNs}:${stat.size}`;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? "-" : "!";
  }
}

const relevant = (name: string): boolean =>
  ROUND_FILE_PATTERN.test(name) ||
  PROGRESS_FILE_PATTERN.test(name) ||
  CANVAS_FILE_PATTERN.test(name) ||
  name === TABLE_FILE;

/** A stamp per proposal folder (key = its name), and `""` for `proposals/` itself. */
export function proposalsFingerprint(projectRoot: string): Map<string, string> {
  const out = new Map<string, string>();
  const root = join(projectRoot, PROPOSALS_DIR);
  const rootStamp = stampOf(root);
  out.set("", rootStamp.startsWith("d") ? "d" : rootStamp);
  if (!rootStamp.startsWith("d")) return out;
  let names: string[];
  try {
    names = readdirSync(root)
      .filter((name) => !name.startsWith("."))
      .sort();
  } catch {
    out.set("", "!");
    return out;
  }
  for (const name of names.slice(0, RESEARCH_LIMITS.maxProposals)) {
    const folder = join(root, name);
    const folderStamp = stampOf(folder);
    if (!folderStamp.startsWith("d")) {
      out.set(name, `folder:${folderStamp}`);
      continue;
    }
    let files: string[];
    try {
      files = readdirSync(folder)
        .filter((file) => !file.startsWith("."))
        .sort();
    } catch {
      out.set(name, "!");
      continue;
    }
    const parts = files
      .slice(0, RESEARCH_LIMITS.maxEntries)
      .filter(relevant)
      .map((file) => `${file}=${stampOf(join(folder, file))}`);
    out.set(name, parts.join("\n"));
  }
  return out;
}
