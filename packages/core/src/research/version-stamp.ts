/**
 * What the watcher stamps of a Version (ticket 15): `lstat` only, nothing is opened.
 */
import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { PAPER_LIMITS, PAPER_VERSION_FILES } from "@argelanderspace/contracts";
import { entriesOf } from "./folder-entries.js";
import { code } from "./proposals.js";

export const isPdfName = (name: string): boolean => /\.pdf$/i.test(name) && !name.startsWith(".");

const byName = (a: { name: string }, b: { name: string }): number =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

/** The kind and the `lstat` stamp of one path: `-` absent, `!` cannot be looked at. */
function stampOf(path: string): string {
  try {
    const s = lstatSync(path, { bigint: true });
    const kind = s.isSymbolicLink() ? "l" : s.isFile() ? "f" : s.isDirectory() ? "d" : "x";
    return `${kind}${s.mtimeNs}:${s.size}`;
  } catch (err) {
    return code(err) === "ENOENT" ? "-" : "!";
  }
}

/**
 * The stamp of `sections/` and of the `.tex` files in it, within the reader's own bounds (`maxSectionEntries` examined). The
 * folder is `lstat`ed first and a link is NOT listed (it is not followed, here or when the text is read).
 */
function sectionsStamp(dir: string): string[] {
  const at = join(dir, "sections");
  const own = stampOf(at);
  const out = [`sections=${own}`];
  if (!own.startsWith("d")) return out;
  const listing = entriesOf(at, PAPER_LIMITS.maxSectionEntries);
  if ("error" in listing) return [...out, "sections/=!"];
  for (const e of listing.entries.filter((x) => x.name.endsWith(".tex")).sort(byName))
    out.push(`sections/${e.name}=${stampOf(join(at, e.name))}`);
  if (listing.more) out.push("sections/…");
  return out;
}

/** The `lstat` stamps of what the page shows of a Version: the six files, the PDFs at the top and in `build/`, and `sections/` with its `.tex` files (nothing opened). */
export function versionStamp(dir: string): string {
  const parts = PAPER_VERSION_FILES.map((f) => `${f}=${stampOf(join(dir, f))}`);
  const top = entriesOf(dir, PAPER_LIMITS.maxVersionEntries);
  if ("error" in top) return [...parts, ...sectionsStamp(dir), "!"].join(",");
  for (const e of top.entries.filter((x) => isPdfName(x.name)).sort(byName))
    parts.push(`${e.name}=${stampOf(join(dir, e.name))}`);
  if (top.entries.some((e) => e.name === "build" && e.kind === "dir")) {
    const inside = entriesOf(join(dir, "build"), PAPER_LIMITS.maxVersionEntries);
    if ("error" in inside) parts.push("build=!");
    else
      for (const e of inside.entries.filter((x) => isPdfName(x.name)).sort(byName))
        parts.push(`build/${e.name}=${stampOf(join(dir, "build", e.name))}`);
  }
  parts.push(...sectionsStamp(dir));
  return parts.join(",");
}

/** The stamp as the listing hands it to the page: a short digest, so the page learns THAT a Version changed, not what is in it. */
export const versionStampDigest = (dir: string): string =>
  createHash("sha256").update(versionStamp(dir)).digest("hex").slice(0, 16);
