/**
 * The argument page's own server seams (sci-skills alignment ticket 06 fix round), beside the generic `PUT` and the
 * operations:
 *
 *  - the **impact** of card ids going away (`GET /api/works/:id/argument/impact`): what a save that removes or renames
 *    cards leaves dangling outside the Work's own folder (proposal and Paper references, link-list links and Audit Notes:
 *    the same `citationStanding`/`citationImpactOf` the replace/clear card and the member removal use, so the numbers and
 *    the "at least N, M files unreadable" wording agree) and inside it (Audit Notes and reference entries of the Work's
 *    own `reading.json`);
 *  - the **rename write**: `argument.json` and the Work's existing `reading.json` written in one step under the library
 *    lock, each on its fingerprint, so a card whose kind changed (a new id prefix) does not leave the Work's own notes
 *    pointing at an id that is gone. `reading.json` is never created, and one that cannot be read or does not fit its
 *    shape is left alone and reported;
 *  - the **clear**: the same `writeFile` the `argument clear` operation ends in (it removes `argument.json`; `reading.json`
 *    and `figures/` stay).
 */
import {
  type CitationImpact,
  isSharedArgumentFile,
  type ReadingFile,
  readingMentions,
  renameInReading,
  type SharedArgumentProblem,
} from "@argelanderspace/contracts";
import {
  type ArgumentFolderState,
  argumentFolderName,
  readArgumentFolder,
  writeArgumentAndReading,
} from "@argelanderspace/core";
import {
  type ArgumentOpDeps,
  type LoadedState,
  loadForTool,
  writeFile,
} from "./copilot-argument-tool.js";
import { citationImpactOf } from "./argument-library-operations.js";
import type { AsyncLock } from "./lock.js";
import type { WorkKey } from "./argument-library-actions.js";

// ---- impact ------------------------------------------------------------------------------------------------ //

export interface ArgumentImpact {
  fingerprint: string | null;
  /** Cards of the file that the save removes, and those it gives a new id (a kind change): the ids asked about that exist. */
  gone: string[];
  renamed: string[];
  /** What dangles outside the Work's own folder because of them (only what this save adds, never what already dangled). */
  citations: CitationImpact;
  /**
   * The Work's own `reading.json`: Audit Notes and reference entries naming a removed card (they will dangle); those naming
   * a renamed card are rewritten with the save (`rewritten`) when the file can be read, else left as they are (`state`).
   */
  reading: {
    state: "absent" | "ok" | "unusable";
    dangling: { notes: number; references: number };
    rewritten: { notes: number; references: number };
  };
}

export type ImpactAnswer =
  | { ok: true; impact: ArgumentImpact }
  | { ok: false; status: 404 | 409 | 500; detail: string };

const minus = (a: number | undefined, b: number | undefined) => Math.max(0, (a ?? 0) - (b ?? 0));

/** What `after` holds beyond `before`: counts only the damage this save adds (a reference that already dangled is not it). */
function addedBy(before: CitationImpact, after: CitationImpact): CitationImpact {
  if (after.state === "unknown" || before.state === "unknown") return { state: "unknown" };
  const broken = minus(after.broken, before.broken);
  const unreadable = after.unreadable;
  if (after.state === "not_member")
    return {
      state: "not_member",
      ...(broken > 0 ? { broken } : {}),
      ...(unreadable ? { unreadable } : {}),
    };
  const links = minus(after.links, before.state === "member" ? before.links : 0);
  const notes = minus(after.notes, before.state === "member" ? before.notes : 0);
  return {
    state: "member",
    broken,
    ...(unreadable ? { unreadable } : {}),
    ...(links > 0 ? { links } : {}),
    ...(notes > 0 ? { notes } : {}),
  };
}

export function argumentImpact(
  deps: ArgumentOpDeps,
  workId: string,
  asked: { gone: readonly string[]; renamed: readonly string[] }
): ImpactAnswer {
  const loaded = loadForTool(deps, workId);
  if (loaded.kind === "no_work") return { ok: false, status: 404, detail: "work not found" };
  if (loaded.kind === "no_key")
    return { ok: false, status: 409, detail: "the Work has no cite key yet" };
  if (loaded.kind !== "ok")
    return { ok: false, status: 500, detail: "the argument file or the library could not be read" };
  const present = new Set([
    ...(loaded.file?.arguments.map((a) => a.id) ?? []),
    ...(loaded.file?.figures.map((f) => f.id) ?? []),
  ]);
  const gone = [...new Set(asked.gone)].filter((id) => present.has(id));
  const renamed = [...new Set(asked.renamed)].filter((id) => present.has(id) && !gone.includes(id));
  const leaving = new Set([...gone, ...renamed]);
  const standing = deps.citations?.(workId, loaded.key) ?? { state: "unknown" as const };
  const surviving = new Set([...present].filter((id) => !leaving.has(id)));
  const citations = addedBy(
    citationImpactOf(standing, present),
    citationImpactOf(standing, surviving)
  );
  const reading = loaded.state.reading;
  const zero = { notes: 0, references: 0 };
  return {
    ok: true,
    impact: {
      fingerprint: loaded.fingerprint,
      gone,
      renamed,
      citations,
      reading:
        reading.state === "ok"
          ? {
              state: "ok",
              dangling: readingMentions(reading.reading, new Set(gone)),
              rewritten: readingMentions(reading.reading, new Set(renamed)),
            }
          : {
              state: reading.state === "absent" ? "absent" : "unusable",
              dangling: zero,
              rewritten: zero,
            },
    },
  };
}

// ---- the write that follows a rename ------------------------------------------------------------------------- //

export type RenameWriteOutcome =
  | {
      saved: {
        fingerprint: string;
        key: string;
        readingFingerprint: string | null;
        /** `rewritten`: the Work's reading.json followed the new ids; `untouched`: it names none of them or is absent; `unusable`: it could not be read or does not fit, and was left alone. */
        reading: "rewritten" | "untouched" | "unusable";
      };
    }
  | {
      unchanged: { fingerprint: string; key: string; readingFingerprint: string | null };
    }
  | { invalid: SharedArgumentProblem[] }
  | { invalidReading: string[] }
  | { paperIdMismatch: { expected: string; got: string } }
  | { conflict: { fingerprint: string | null; reading?: string | null } }
  | { gone: true }
  | { noKey: true }
  | { libraryUnreadable: true };

/**
 * Write `value` as the Work's `argument.json` and carry the Work's `reading.json` along with the card renames, on both
 * fingerprints. Everything is judged inside the lock, on the files of that moment; a mismatch of either writes neither.
 */
export async function writeArgumentWithRenames(
  dataDir: string,
  lock: AsyncLock,
  workKey: () => WorkKey,
  value: unknown,
  expectedFingerprint: string | null,
  renames: ReadonlyMap<string, string>,
  expectedReading: string | null,
  onChanged: (key: string) => void
): Promise<RenameWriteOutcome> {
  const outcome = await lock.run((): RenameWriteOutcome => {
    const resolved = workKey();
    if (!("key" in resolved)) return resolved;
    argumentFolderName(resolved.key);
    if (isSharedArgumentFile(value) && value.paper.id !== resolved.key)
      return { paperIdMismatch: { expected: resolved.key, got: value.paper.id } };
    // an unreadable argument.json throws here, as in the generic write: the route answers 500 and nothing is touched
    const state: ArgumentFolderState = readArgumentFolder(dataDir, resolved.key);
    let readingValue: ReadingFile | null = null;
    let usable = state.reading.state === "ok";
    if (state.reading.state === "ok") {
      const renamed = renameInReading(state.reading.reading, renames);
      readingValue = renamed === state.reading.reading ? null : renamed;
    }
    if (state.reading.state === "invalid" || state.reading.state === "unreadable") usable = false;
    const written = writeArgumentAndReading(
      dataDir,
      resolved.key,
      value,
      expectedFingerprint,
      readingValue === null ? null : { value: readingValue, expected: expectedReading }
    );
    if ("saved" in written)
      return {
        saved: {
          fingerprint: written.saved.fingerprint,
          key: resolved.key,
          readingFingerprint: written.saved.reading ?? state.readingFingerprint,
          reading:
            readingValue !== null
              ? "rewritten"
              : usable || state.reading.state === "absent"
                ? "untouched"
                : "unusable",
        },
      };
    if ("unchanged" in written)
      return {
        unchanged: {
          fingerprint: written.unchanged.fingerprint,
          key: resolved.key,
          readingFingerprint: written.unchanged.reading ?? state.readingFingerprint,
        },
      };
    return written;
  });
  if ("saved" in outcome) onChanged(outcome.saved.key);
  return outcome;
}

// ---- clear ------------------------------------------------------------------------------------------------------ //

export type ClearOutcome =
  | { kind: "ok"; unchanged: boolean }
  | { kind: "conflict"; fingerprint: string | null }
  | { kind: "no_work" | "no_key" | "library_error" }
  | { kind: "unreadable"; problem: string }
  | { kind: "refused"; detail: string }
  | { kind: "unknown" };

/**
 * Clear the Work's graph for the page: the very `writeFile(…, null, …)` the `argument clear` operation ends in. The
 * stored file must be readable (a bad one is `unreadable`, never removed), must name this Work's cite key as `paper.id`
 * (the operation's `stored_paper_id_clear` refusal), and must still be the one the page showed.
 */
export async function clearArgumentForPage(
  deps: ArgumentOpDeps,
  workId: string,
  expectedFingerprint: string | null
): Promise<ClearOutcome> {
  const loaded = loadForTool(deps, workId);
  if (loaded.kind === "no_work" || loaded.kind === "no_key" || loaded.kind === "library_error")
    return { kind: loaded.kind };
  if (loaded.kind === "unreadable") return { kind: "unreadable", problem: loaded.problem };
  if (loaded.fingerprint !== expectedFingerprint)
    return { kind: "conflict", fingerprint: loaded.fingerprint };
  if (!loaded.file) return { kind: "ok", unchanged: true };
  if (loaded.file.paper.id !== loaded.key)
    return {
      kind: "refused",
      detail: `the stored file names ${JSON.stringify(loaded.file.paper.id)} as its paper, not this Work's cite key ${JSON.stringify(loaded.key)}; fix paper.id by hand first`,
    };
  const outcome = await writeFile(deps, workId, loaded as LoadedState, null, {}, () => true);
  switch (outcome.kind) {
    case "ok":
      return { kind: "ok", unchanged: outcome.unchanged };
    case "conflict":
      return { kind: "conflict", fingerprint: outcome.latest?.fingerprint ?? null };
    case "no_work":
    case "no_key":
    case "library_error":
      return { kind: outcome.kind };
    case "unreadable":
      return { kind: "unreadable", problem: outcome.problem };
    case "rejected":
      return { kind: "refused", detail: "the clear was refused" };
    default:
      return { kind: "unknown" };
  }
}
