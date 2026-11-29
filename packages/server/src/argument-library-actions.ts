/**
 * Reads and writes of a Work's shared-schema argument folder (ADR 0017): thin wrappers over the core store, beside the
 * old argument-graph actions (which stay until ticket 06). A write resolves the Work's cite key and saves inside the
 * app's argument-library lock, so "the Work is still here, this is its key" and the save are one critical section; an
 * unreadable existing file throws (the route answers 500) and is never overwritten.
 *
 * Every write through the workbench (the page's PUT and every operation) names the Work's cite key as `paper.id`: a file
 * that names another paper is refused, nothing written (contracts, "与 sci-skills 对齐" 第一款补充). A file written by an
 * outside tool that disagrees is not refused when it is read; the argument check reports it.
 */

import { isSharedArgumentFile, type SharedArgumentProblem } from "@argelanderspace/contracts";
import {
  type ArgumentFolderState,
  argumentFolderName,
  readArgumentFolder,
  readLegacyArgumentGraph,
  writeArgumentFile,
} from "@argelanderspace/core";
import type { AsyncLock } from "./lock.js";

export { readLegacyArgumentGraph };

export function readArgumentFor(dataDir: string, key: string): ArgumentFolderState {
  return readArgumentFolder(dataDir, key);
}

/** What the Work's cite key is when the write's turn comes. */
export type WorkKey =
  | { key: string }
  | { gone: true }
  | { noKey: true }
  | { libraryUnreadable: true };

export type WriteArgumentActionOutcome =
  | { saved: { fingerprint: string; key: string } }
  | { unchanged: { fingerprint: string; key: string } }
  | { invalid: SharedArgumentProblem[] }
  /** A valid file whose `paper.id` is not the Work's cite key: nothing written. */
  | { paperIdMismatch: { expected: string; got: string } }
  | { conflict: { fingerprint: string | null } }
  | { gone: true }
  | { noKey: true }
  | { libraryUnreadable: true };

/** Replace a Work's `argument.json`; `onChanged(key)` fires only after a save that changed the file. */
export async function writeArgumentForWork(
  dataDir: string,
  lock: AsyncLock,
  workKey: () => WorkKey,
  value: unknown,
  expectedFingerprint: string | null,
  onChanged: (key: string) => void
): Promise<WriteArgumentActionOutcome> {
  const outcome = await lock.run((): WriteArgumentActionOutcome => {
    const resolved = workKey();
    if (!("key" in resolved)) return resolved;
    // A cite key that cannot name a folder is the Work's state and is reported as such (the store throws), before anything else.
    argumentFolderName(resolved.key);
    // The schema's verdict comes next (the store reports the problems); only a valid file is held to the cite key.
    if (isSharedArgumentFile(value) && value.paper.id !== resolved.key)
      return { paperIdMismatch: { expected: resolved.key, got: value.paper.id } };
    const written = writeArgumentFile(dataDir, resolved.key, value, expectedFingerprint);
    if ("saved" in written) return { saved: { ...written.saved, key: resolved.key } };
    if ("unchanged" in written) return { unchanged: { ...written.unchanged, key: resolved.key } };
    return written;
  });
  if ("saved" in outcome) onChanged(outcome.saved.key);
  return outcome;
}
