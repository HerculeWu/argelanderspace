/**
 * What the watcher stamps of a Version (ticket 15): `lstat` only, nothing is opened.
 */
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { PAPER_LIMITS, PAPER_VERSION_FILES } from "@argelanderspace/contracts";
import { entriesOf } from "./folder-entries.js";
import { code } from "./proposals.js";

export const isPdfName = (name: string): boolean => /\.pdf$/i.test(name) && !name.startsWith(".");

/** The `lstat` stamps of what the page shows of a Version: the six files and the PDFs at the top and in `build/` (nothing opened). */
export function versionStamp(dir: string): string {
  const stamp = (path: string): string => {
    try {
      const s = lstatSync(path, { bigint: true });
      const kind = s.isSymbolicLink() ? "l" : s.isFile() ? "f" : s.isDirectory() ? "d" : "x";
      return `${kind}${s.mtimeNs}:${s.size}`;
    } catch (err) {
      return code(err) === "ENOENT" ? "-" : "!";
    }
  };
  const parts = PAPER_VERSION_FILES.map((f) => `${f}=${stamp(join(dir, f))}`);
  const top = entriesOf(dir, PAPER_LIMITS.maxVersionEntries);
  if ("error" in top) return [...parts, "!"].join(",");
  for (const e of top.entries
    .filter((x) => isPdfName(x.name))
    .sort((a, b) => (a.name < b.name ? -1 : 1)))
    parts.push(`${e.name}=${stamp(join(dir, e.name))}`);
  if (top.entries.some((e) => e.name === "build" && e.kind === "dir")) {
    const inside = entriesOf(join(dir, "build"), PAPER_LIMITS.maxVersionEntries);
    if ("error" in inside) parts.push("build=!");
    else
      for (const e of inside.entries
        .filter((x) => isPdfName(x.name))
        .sort((a, b) => (a.name < b.name ? -1 : 1)))
        parts.push(`build/${e.name}=${stamp(join(dir, "build", e.name))}`);
  }
  return parts.join(",");
}
