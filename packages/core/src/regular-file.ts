import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
  type Stats,
  statSync,
} from "node:fs";

/**
 * The bytes of a file the workbench reads synchronously, `null` when there is no such file (ENOENT). Only a regular
 * file is ever read: a pipe, a socket or a device would block the whole process on the read (or never end), so it is
 * refused with an errno-style error instead (`EISDIR` for a directory, `ENOTREGULAR` for anything else), never read.
 * The check is a `stat` (a link is followed to what it leads to), then the open is `O_NONBLOCK` and the handle is
 * asked again, so a path swapped for a pipe between the two cannot block the open or the read. Any other failure is
 * thrown as it came.
 *
 * With `options.noFollow` (the Project file route, where the path is attacker-influenced): the file is NOT looked at through
 * a link at all. There is no pre-`stat`; the open is `O_NOFOLLOW` (a link in the last place fails with `ELOOP`; on a
 * platform without the flag, `after` and the caller's own checks stand alone), everything is asked of the HANDLE (regular
 * file, size, link count), a file with more than one hard link is refused (`EMULTILINK`: another name of it may lead into a
 * folder that is never opened from here), and `after(handle, fd)` runs before any byte is read, so the caller can check that the
 * path still names the very file that was opened (same device and inode) and may throw to refuse.
 *
 * With `maxBytes`, a file larger than that is refused with `ETOOBIG` before any byte is read (the size comes from the
 * open handle, so it is the file that would be read), never read into memory; it is "cannot be read", not "absent".
 */
export interface RegularFileOptions {
  /** Open without following a link in the last place, refuse hard-linked files, and run `after` on the handle (see above). */
  noFollow?: {
    after?: (handle: Stats, fd: number) => void;
    /** Do not refuse a file with several hard links (a backed-up Project's files have them): only `O_NOFOLLOW` and the handle. */
    allowMultipleLinks?: boolean;
  };
}

export function readRegularFile(
  file: string,
  maxBytes?: number,
  options: RegularFileOptions = {}
): Buffer | null {
  let fd: number | undefined;
  try {
    if (!options.noFollow) {
      const entry = statSync(file);
      if (!entry.isFile()) throw notRegular(entry.isDirectory());
    }
    fd = openSync(
      file,
      constants.O_RDONLY |
        (constants.O_NONBLOCK ?? 0) |
        (options.noFollow ? (constants.O_NOFOLLOW ?? 0) : 0)
    );
    const handle = fstatSync(fd);
    if (!handle.isFile()) throw notRegular(handle.isDirectory());
    if (options.noFollow) {
      if (handle.nlink > 1 && !options.noFollow.allowMultipleLinks) throw multiLinked(handle.nlink);
      options.noFollow.after?.(handle, fd);
    }
    if (maxBytes !== undefined && handle.size > maxBytes) throw tooBig(handle.size, maxBytes);
    const bytes = readFileSync(fd);
    // a file that grew between the size and the read is as large as it is
    if (maxBytes !== undefined && bytes.length > maxBytes) throw tooBig(bytes.length, maxBytes);
    return bytes;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function tooBig(size: number, maxBytes: number): NodeJS.ErrnoException {
  const err: NodeJS.ErrnoException = new Error(`is ${size} bytes, over the limit of ${maxBytes}`);
  err.code = "ETOOBIG";
  return err;
}

function notRegular(directory: boolean): NodeJS.ErrnoException {
  const err: NodeJS.ErrnoException = new Error(
    directory ? "is a directory, not a regular file" : "is not a regular file"
  );
  err.code = directory ? "EISDIR" : "ENOTREGULAR";
  return err;
}

function multiLinked(count: number): NodeJS.ErrnoException {
  const err: NodeJS.ErrnoException = new Error(`has ${count} hard links, so it is not opened`);
  err.code = "EMULTILINK";
  return err;
}
