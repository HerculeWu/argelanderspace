/**
 * The change fingerprint of `proposals/` for the server's watcher (sci-skills-alignment ticket 12). External agents write
 * `round-N.json`, `round-N.progress.md` and `table.md` directly, so the watcher polls and compares, per proposal folder, a
 * stamp of each file that matters (name, kind, size, modification time in nanoseconds). Nothing is opened or read: every
 * stamp is an `lstat`, so a symbolic link is stamped as a link and never followed, and a pipe in a file's place is stamped
 * as a pipe and never opened.
 *
 * Bounds (the same as the reader's, `RESEARCH_LIMITS`, and in the same order): `proposals/<name>/<file>` is the whole depth;
 * the folders are picked out first and the first `maxProposals` of them stamped; in one folder the files that matter
 * (round, record, canvas, table) are picked out first and the first `maxEntries` stamped, so unrelated files neither use up
 * the limit nor are noticed. A plain file directly in `proposals/` is not a proposal and a change to it is not named. Dot names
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

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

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
    // the reader's own rule: only the folders (a link in a folder's place counts, it is reported) go into the first
    // `maxProposals`; a plain file at the top neither takes a place nor is ever named in a change
    names = readdirSync(root, { withFileTypes: true })
      .filter(
        (entry) => !entry.name.startsWith(".") && (entry.isDirectory() || entry.isSymbolicLink())
      )
      .map((entry) => entry.name)
      .sort(byName);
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
        .filter((file) => !file.startsWith(".") && relevant(file))
        .sort(byName);
    } catch {
      out.set(name, "!");
      continue;
    }
    const parts = files
      .slice(0, RESEARCH_LIMITS.maxEntries)
      .map((file) => `${file}=${stampOf(join(folder, file))}`);
    out.set(name, parts.join("\n"));
  }
  return out;
}
