/**
 * Whether a path lies inside a folder, by the path rules of the platform. One definition for everything that guards a
 * folder: the Copilot file tools' write guard (`guardTarget`) and the research file route that refuses to read the data
 * directory. Names compare after NFC and case folding on macOS, case folded on Windows.
 */
import { posix, resolve, win32 } from "node:path";

/** Whether `child` is `root` or lies below it, by the path rules of the platform (names compare after NFC on macOS). */
export function isInside(
  child: string,
  root: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  const P = platform === "win32" ? win32 : posix;
  const fold = (value: string) => {
    const normalized = P.normalize(value);
    return platform === "darwin"
      ? normalized.normalize("NFC").toLowerCase()
      : platform === "win32"
        ? normalized.toLowerCase()
        : normalized;
  };
  const rel = P.relative(fold(root), fold(child));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${P.sep}`) && !P.isAbsolute(rel));
}

/**
 * Whether a target reaches `folder`: where it really lands (`real`, every link followed) is inside the folder or inside
 * the folder's own real path (`realFolder`), or the path as written (`absolute`) is inside the folder as named. The folder
 * itself may be entered through a link that is not in the path, so both spellings count.
 */
export function reachesFolder(
  target: { absolute: string; real: string | null },
  folder: string,
  realFolder: string | null,
  platform: NodeJS.Platform = process.platform
): boolean {
  const named = resolve(folder);
  const real = realFolder ?? named;
  if (isInside(target.absolute, named, platform) || isInside(target.absolute, real, platform))
    return true;
  return (
    target.real !== null &&
    (isInside(target.real, real, platform) || isInside(target.real, named, platform))
  );
}
