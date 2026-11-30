/**
 * The names of a folder's entries, bounded (shared by the Paper and Version readers, which would otherwise import each other).
 * Nothing is opened but the folder itself.
 */
import { type Dir, opendirSync } from "node:fs";
import { code } from "./proposals.js";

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
