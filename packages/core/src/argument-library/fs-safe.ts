/**
 * Small file-system checks the argument library's writers share (the Work merge's copy and the Shelf's take): what a path
 * is without following a link, with ONLY "there is nothing there" (ENOENT, or ENOTDIR for a path below a file) read as
 * absence. Any other failure is thrown as it came, so a caller never takes "could not tell" for "none".
 */
import { closeSync, fchmodSync, lstatSync, openSync, type Stats, writeFileSync } from "node:fs";

/** The errno-style code of an error (`UNKNOWN` when it has none). */
export function errnoOf(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === "string" ? code : "UNKNOWN";
}

/** `lstat` of `path`; `null` when nothing is there (ENOENT/ENOTDIR). Other failures are thrown. */
export function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch (err) {
    const code = errnoOf(err);
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw err;
  }
}

/** Whether anything is at `path` (a link counts, whether or not it leads anywhere). Throws on a failure that is not absence. */
export function existsStrict(path: string): boolean {
  return lstatOrNull(path) !== null;
}

/** Whether `path` is a real directory, not a link to one. Absent is `false`; any other failure is thrown. */
export function isRealDirectory(path: string): boolean {
  return lstatOrNull(path)?.isDirectory() === true;
}

/**
 * Create a file that must not exist yet (`wx`: nothing there, a planted link included, is followed or replaced) and keep the
 * permission bits of the original it is a copy of (`mode`, `null`: the default).
 */
export function writeNewFile(path: string, content: string | Buffer, mode: number | null): void {
  const fd = openSync(path, "wx", 0o666);
  try {
    if (mode !== null) fchmodSync(fd, mode & 0o777);
    writeFileSync(fd, content);
  } finally {
    closeSync(fd);
  }
}
