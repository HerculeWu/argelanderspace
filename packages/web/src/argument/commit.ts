/**
 * The one commit path of the argument page (ticket 06): take the file the caller last read, apply one pure edit (contracts
 * `argument-library-edit.ts`, the very functions the `argument` operations use, or a whole-file draft from `model.ts`), and
 * write the result naming the fingerprint of the file that was read. Nothing else writes. A refused edit sends nothing; a 409
 * overwrites nothing and the caller keeps what the person typed; a 400 carries the validator's own problem list.
 */
import type { CardEditRejection, CardEditResult, SharedArgumentFile, SharedArgumentProblem } from "@argelanderspace/contracts";
import { type ArgumentTarget, workTarget } from "./target";

export type CommitOutcome<T extends object = Record<never, never>> =
  | ({ kind: "ok"; file: SharedArgumentFile; fingerprint: string; reading?: "rewritten" | "untouched" | "unusable"; readingFingerprint?: string | null } & T)
  /** The edit itself refused (nothing was sent). */
  | { kind: "rejected"; rejection: CardEditRejection }
  /** The file moved on since `base` was read; nothing was written. */
  | { kind: "conflict"; fingerprint: string | null; uncertain?: true }
  /** The server's schema check refused what the edit produced. */
  | { kind: "invalid"; problems: SharedArgumentProblem[]; more: number; detail: string }
  | { kind: "not-found" }
  | { kind: "unusable" }
  | { kind: "corrupt" }
  /** The second file (reading.json) could not be written and the first was undone: both files are as they were. */
  | { kind: "rolled-back" }
  /** `argument.json` was saved with the new ids, `reading.json` could not follow and still names the old ones. `file` is what was written; the fingerprints are what the two files hold now. */
  | { kind: "partial"; file: SharedArgumentFile; fingerprint: string | null; readingFingerprint: string | null }
  | { kind: "error"; unreachable: boolean };

/**
 * What an edit returns when the file it finally runs on no longer is the one the person's request was made against (the card
 * under a form changed elsewhere, a delete of a card that is gone): nothing is written, the outcome is a `conflict`. The check
 * belongs inside the edit because a queued write runs on the file of the moment it runs, not of the moment it was asked for.
 */
export const STALE = { ok: false, stale: true } as const;
export type StaleEdit = typeof STALE;

/** What a write starts from: the file as read and its fingerprint (`null`, `null`: the Work has no file). */
export interface CommitBase {
  file: SharedArgumentFile | null;
  fingerprint: string | null;
  /** The fingerprint of the Work's `reading.json` as read (`null`: none); named when the edit renames cards. */
  readingFingerprint?: string | null;
}

/** A card an edit gives a new id (a kind change): the Work's own reading.json follows it in the same write. */
export interface CardRename {
  from: string;
  to: string;
}

/** Applies `edit` to `base` and writes the result naming `base.fingerprint`. */
export async function commitArgumentEdit<T extends object = Record<never, never>>(
  workId: string,
  base: CommitBase,
  edit: (file: SharedArgumentFile | null) => CardEditResult<T> | StaleEdit,
  target: ArgumentTarget = workTarget(workId)
): Promise<CommitOutcome<T>> {
  const result = edit(base.file);
  if ("stale" in result) return { kind: "conflict", fingerprint: base.fingerprint };
  if (!result.ok) return { kind: "rejected", rejection: result.rejection };
  const { ok: _ok, file: next, ...extra } = result;
  const renames = (extra as { renames?: CardRename[] }).renames ?? [];
  const written = await target.writeFile(next, base.fingerprint, renames.length > 0 ? { renames, expectedReadingFingerprint: base.readingFingerprint ?? null } : undefined);
  if (written.kind === "ok") return { kind: "ok", file: next, fingerprint: written.fingerprint, ...(written.reading ? { reading: written.reading } : {}), ...(written.readingFingerprint !== undefined ? { readingFingerprint: written.readingFingerprint } : {}), ...(extra as unknown as T) };
  if (written.kind === "partial") return { kind: "partial", file: next, fingerprint: written.fingerprint, readingFingerprint: written.readingFingerprint };
  if (written.kind === "rolled-back") return { kind: "rolled-back" };
  return written;
}
