/**
 * The folder a cite key lives in inside the argument library (ADR 0017): `<dataDir>/argument-library/<folder>/`.
 *
 * A cite key is a bibcode (`2010MNRAS.401..105K`, `2003A&A...400..903+` style characters included) or a family-name-
 * plus-year key that keeps Unicode letters (`Küpper2010`). sci-skills' scripts and the Argument Library's cards name a
 * paper by that key, so the folder name IS the key whenever that is safe on every filesystem we run on (Linux, macOS,
 * Windows). The mapping is therefore the identity for any key made of
 *
 * - ASCII letters and digits, `_`, `+`, `&`, `-`;
 * - `.` anywhere except first or last (a leading dot hides the folder; Windows drops a trailing one);
 * - Unicode letters and decimal digits, when the key is in NFC (macOS's older filesystems store names decomposed, so a
 *   decomposed key would not come back as written);
 *
 * and every other byte of the key's UTF-8 is written `%XX` (upper-case hex): space, `/ \ : * ? " < > |`, a combining mark,
 * the `%` itself, a leading or trailing `.`, and — for a key that is not NFC — every non-ASCII character. A name
 * Windows reserves (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`, with or without an extension) has its first
 * character escaped. The mapping is injective, and {@link decodeFolderName} inverts it: only canonical names decode.
 *
 * Not identity ⇒ the folder name differs from the key; sci-skills' link list carries `key` and `dir` separately, so
 * `library.mjs` keeps working, but a skill that builds `<library>/<key>/` from a key by hand would miss such a folder.
 * That is the cost of a name that is safe everywhere, and it only arises for keys no Work gets in practice.
 */

/** Longest folder name accepted, in UTF-8 bytes (filesystems cap one component at 255). */
export const MAX_FOLDER_NAME_BYTES = 200;

/** Names the argument library itself uses beside the paper folders (compared case-insensitively). */
const LIBRARY_ENTRIES = new Set(["shorts", "writing"]);

const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export class UnsafeCiteKeyError extends Error {
  constructor(
    readonly reason: "empty" | "not_unicode" | "too_long" | "reserved",
    message: string
  ) {
    super(message);
    this.name = "UnsafeCiteKeyError";
  }
}

const hex = (byte: number): string => `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;

function escapeCodePoint(cp: string): string {
  let out = "";
  for (const byte of Buffer.from(cp, "utf8")) out += hex(byte);
  return out;
}

/** Cite key → folder name. Throws {@link UnsafeCiteKeyError} for a key that cannot be a folder at all. */
export function encodeCiteKeyForFolder(key: string): string {
  if (key === "") throw new UnsafeCiteKeyError("empty", "cite key is empty");
  if (/\p{Surrogate}/u.test(key)) {
    // with the u flag only a LONE surrogate matches: it would encode to U+FFFD and collide with another key
    throw new UnsafeCiteKeyError("not_unicode", "cite key is not well-formed Unicode");
  }
  const chars = [...key];
  const nfc = key.normalize("NFC") === key;
  let out = "";
  chars.forEach((ch, i) => {
    const edge = i === 0 || i === chars.length - 1;
    if (/^[A-Za-z0-9_+&-]$/.test(ch) || (ch === "." && !edge)) out += ch;
    else if (nfc && /^[\p{L}\p{Nd}]$/u.test(ch)) out += ch;
    else out += escapeCodePoint(ch);
  });
  const reservedStem = out.split(".")[0] ?? "";
  if (WINDOWS_RESERVED.test(reservedStem)) {
    // escape the first character (always ASCII here): `CON` -> `%43ON`
    const first = chars[0] ?? "";
    out = escapeCodePoint(first) + out.slice(first.length);
  }
  if (Buffer.byteLength(out, "utf8") > MAX_FOLDER_NAME_BYTES) {
    throw new UnsafeCiteKeyError("too_long", "cite key is too long for a folder name");
  }
  const lower = out.toLowerCase();
  if (LIBRARY_ENTRIES.has(lower) || lower.endsWith(".json")) {
    throw new UnsafeCiteKeyError(
      "reserved",
      "cite key collides with a name of the argument library"
    );
  }
  return out;
}

function decodeCanonical(name: string): string | null {
  if (name === "") return null;
  const bytes: number[] = [];
  for (let i = 0; i < name.length; ) {
    const ch = name.charAt(i);
    if (ch === "%") {
      const h = name.slice(i + 1, i + 3);
      if (!/^[0-9A-F]{2}$/.test(h)) return null;
      bytes.push(Number.parseInt(h, 16));
      i += 3;
    } else {
      const cp = String.fromCodePoint(name.codePointAt(i) ?? 0);
      for (const b of Buffer.from(cp, "utf8")) bytes.push(b);
      i += cp.length;
    }
  }
  let key: string;
  try {
    key = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes));
  } catch {
    return null;
  }
  try {
    return encodeCiteKeyForFolder(key) === name ? key : null;
  } catch {
    return null;
  }
}

/**
 * Folder name → cite key, or `null` for a name this module would not write (a stray folder, a hand-made name).
 * A name listed in decomposed Unicode (older macOS volumes) is tried in NFC as well.
 */
export function decodeFolderName(name: string): string | null {
  return decodeCanonical(name) ?? decodeCanonical(name.normalize("NFC"));
}

/** Two names a case-insensitive or normalizing filesystem would treat as one folder. */
export function sameFolderOnSomeFilesystem(a: string, b: string): boolean {
  return foldFolderName(a) === foldFolderName(b);
}

/** A folder name as a case-insensitive or normalizing filesystem would compare it. */
export function foldFolderName(name: string): string {
  return name.normalize("NFC").toLowerCase();
}
