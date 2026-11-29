import { closeSync, constants, fstatSync, openSync, readFileSync, statSync } from "node:fs";

/**
 * The bytes of a file the workbench reads synchronously, `null` when there is no such file (ENOENT). Only a regular
 * file is ever read: a pipe, a socket or a device would block the whole process on the read (or never end), so it is
 * refused with an errno-style error instead (`EISDIR` for a directory, `ENOTREGULAR` for anything else), never read.
 * The check is a `stat` (a link is followed to what it leads to), then the open is `O_NONBLOCK` and the handle is
 * asked again, so a path swapped for a pipe between the two cannot block the open or the read. Any other failure is
 * thrown as it came.
 */
export function readRegularFile(file: string): Buffer | null {
  let fd: number | undefined;
  try {
    const entry = statSync(file);
    if (!entry.isFile()) throw notRegular(entry.isDirectory());
    fd = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    if (!fstatSync(fd).isFile()) throw notRegular(false);
    return readFileSync(fd);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function notRegular(directory: boolean): NodeJS.ErrnoException {
  const err: NodeJS.ErrnoException = new Error(
    directory ? "is a directory, not a regular file" : "is not a regular file"
  );
  err.code = directory ? "EISDIR" : "ENOTREGULAR";
  return err;
}
