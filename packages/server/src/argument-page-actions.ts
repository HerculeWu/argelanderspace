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
import { isDeepStrictEqual } from "node:util";
import {
  type ArgumentImpact,
  CARD_ID_PREFIX,
  type CitationImpact,
  isSharedArgumentFile,
  type ReadingFile,
  readingMentions,
  renameInReading,
  renameInReadingText,
  type SharedArgumentFile,
  type SharedArgumentProblem,
} from "@argelanderspace/contracts";
import {
  type ArgumentFolderState,
  argumentFingerprint,
  argumentFolderName,
  readArgumentFolder,
  readReadingBytes,
  type TwoFileWriteHooks,
  writeArgumentAndReading,
} from "@argelanderspace/core";
import type { WorkKey } from "./argument-library-actions.js";
import { citationImpactOf } from "./argument-library-operations.js";
import {
  type ArgumentOpDeps,
  type LoadedState,
  loadForTool,
  writeFile,
} from "./copilot-argument-tool.js";
import type { AsyncLock } from "./lock.js";

// ---- impact ------------------------------------------------------------------------------------------------ //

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

export async function argumentImpact(
  deps: ArgumentOpDeps,
  workId: string,
  asked: { gone: readonly string[]; renamed: readonly string[] }
): Promise<ImpactAnswer> {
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
  const standing = (await deps.citations?.(workId, loaded.key)) ?? { state: "unknown" as const };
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
  /** The renames the page named are not the ones the file makes (see {@link verifiedRenames}): nothing was written. */
  | { renamesMismatch: { problem: string } }
  | { conflict: { fingerprint: string | null; reading?: string | null } }
  /** The second step failed and the first was undone: the contents of both files are as they were. */
  | {
      rolledBack: {
        reason: "reading_moved" | "write_failed";
        code?: string;
        fingerprint: string | null;
        reading: string | null;
      };
    }
  /** The second step failed and the first could not be undone: `argument.json` has the new ids, `reading.json` the old ones. */
  | { partial: { code: string; fingerprint: string | null; reading: string | null } }
  /** Another writer changed `argument.json` between the two steps; theirs stays (see the core outcome). */
  | {
      outsideWrite: {
        fingerprint: string | null;
        reading: string | null;
        readingHolds: "original" | "theirs";
      };
    }
  /** The undo could not be confirmed: what `argument.json` holds is not known. */
  | { uncertain: { fingerprint: string | null; reading: string | null } }
  | { gone: true }
  | { noKey: true }
  | { libraryUnreadable: true };

const idPrefix = (id: string) => id.split("-")[0] ?? "";

/**
 * Whether the renames a request names are exactly renames this file makes over the stored one, judged by the server on the
 * two files and nothing the client says: every `from` is a card of the stored file and not of the new one, every `to` a
 * card of the new file and not of the stored one, the id prefix follows the kind on both sides and differs between them
 * (a kind change and nothing else is what gives a card another id), no id is named twice, and the edges around `from` are
 * the very edges around `to`. A rename that is not made by the file (the argument unchanged, a target that does not exist,
 * a card that is not the one that moved) is `problem`, and the whole write is refused.
 */
export function verifiedRenames(
  stored: SharedArgumentFile | null,
  next: unknown,
  claimed: ReadonlyMap<string, string>
): { ok: true } | { ok: false; problem: string } {
  if (claimed.size === 0) return { ok: true };
  if (claimed.size > 1)
    return {
      ok: false,
      problem: "a request may rename one card; the page changes one card's kind at a time",
    };
  if (stored === null)
    return { ok: false, problem: "there is no stored file whose cards could be renamed" };
  if (!isSharedArgumentFile(next)) return { ok: true }; // the write refuses it as a file anyway
  const before = new Map(stored.arguments.map((a) => [a.id, a]));
  const after = new Map(next.arguments.map((a) => [a.id, a]));
  const beforeIds = new Set([...before.keys(), ...stored.figures.map((f) => f.id)]);
  const afterIds = new Set([...after.keys(), ...next.figures.map((f) => f.id)]);
  const edgeKey = (e: { from: string; to: string; role: string }, me: string, as: string) =>
    JSON.stringify([e.from === me ? as : e.from, e.to === me ? as : e.to, e.role]);
  const seen = new Set<string>();
  for (const [from, to] of claimed) {
    const oldCard = before.get(from);
    const newCard = after.get(to);
    if (!oldCard || afterIds.has(from))
      return { ok: false, problem: `${from} is not a card this file renames` };
    if (!newCard || beforeIds.has(to))
      return { ok: false, problem: `${to} is not a new card of this file` };
    if (seen.has(from) || seen.has(to))
      return { ok: false, problem: `${from} / ${to} are named twice` };
    seen.add(from);
    seen.add(to);
    if (
      idPrefix(from) !== CARD_ID_PREFIX[oldCard.kind] ||
      idPrefix(to) !== CARD_ID_PREFIX[newCard.kind] ||
      oldCard.kind === newCard.kind
    )
      return { ok: false, problem: `${from} to ${to} is not a change of kind` };
    // The card that moved is the same card, not another one that happens to have the same place in the graph: its title is
    // the old one, or the request touched this card and its edges only (every other card is as it was, and the card kept
    // the sources and the cited papers it had). A delete plus a new card of the same edge pattern has neither.
    const sameTitle = oldCard.title === newCard.title;
    const othersSame = (() => {
      const others = (m: typeof before, skip: string) =>
        [...m].filter(([id]) => id !== skip).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
      return (
        isDeepStrictEqual(others(before, from), others(after, to)) &&
        isDeepStrictEqual(oldCard.sources, newCard.sources) &&
        isDeepStrictEqual(oldCard.cites, newCard.cites)
      );
    })();
    if (!sameTitle && !othersSame)
      return { ok: false, problem: `${to} is not ${from} changed to another kind` };
    const was = stored.edges
      .filter((e) => e.from === from || e.to === from)
      .map((e) => edgeKey(e, from, to))
      .sort();
    const is = next.edges
      .filter((e) => e.from === to || e.to === to)
      .map((e) => edgeKey(e, to, to))
      .sort();
    if (JSON.stringify(was) !== JSON.stringify(is))
      return { ok: false, problem: `the edges of ${from} did not follow it to ${to}` };
  }
  return { ok: true };
}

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
  onChanged: (key: string) => void,
  hooks?: TwoFileWriteHooks
): Promise<RenameWriteOutcome> {
  let changedKey: string | null = null;
  const outcome = await lock.run((): RenameWriteOutcome => {
    const resolved = workKey();
    if (!("key" in resolved)) return resolved;
    argumentFolderName(resolved.key);
    if (isSharedArgumentFile(value) && value.paper.id !== resolved.key)
      return { paperIdMismatch: { expected: resolved.key, got: value.paper.id } };
    // an unreadable argument.json throws here, as in the generic write: the route answers 500 and nothing is touched
    const state: ArgumentFolderState = readArgumentFolder(dataDir, resolved.key);
    // A write whose fingerprint is not the stored file's is a conflict before anything else is judged: the page that sent
    // the old file's change is told to read again, not that its request "does not fit".
    const storedFingerprint = state.argument?.fingerprint ?? null;
    if (storedFingerprint !== expectedFingerprint)
      return { conflict: { fingerprint: storedFingerprint } };
    const verdict = verifiedRenames(state.argument?.file ?? null, value, renames);
    if (!verdict.ok) return { renamesMismatch: { problem: verdict.problem } };
    let readingValue: ReadingFile | null = null;
    let readingText: string | undefined;
    let usable = state.reading.state === "ok";
    if (state.reading.state === "ok") {
      const renamed = renameInReading(state.reading.reading, renames);
      readingValue = renamed === state.reading.reading ? null : renamed;
      if (readingValue !== null) {
        // the file's own text with only the ids replaced; used only when it is the very bytes the state was read from
        const bytes = readReadingBytes(dataDir, resolved.key);
        if (bytes !== null && argumentFingerprint(bytes) === state.readingFingerprint)
          readingText = renameInReadingText(bytes.toString("utf8"), renames) ?? undefined;
      }
    }
    if (state.reading.state === "invalid" || state.reading.state === "unreadable") usable = false;
    const written = writeArgumentAndReading(
      dataDir,
      resolved.key,
      value,
      expectedFingerprint,
      readingValue === null
        ? null
        : {
            value: readingValue,
            expected: expectedReading,
            ...(readingText !== undefined ? { text: readingText } : {}),
          },
      hooks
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
    if ("partial" in written || "outsideWrite" in written || "uncertain" in written) {
      changedKey = resolved.key;
      return written;
    }
    return written;
  });
  if ("saved" in outcome) onChanged(outcome.saved.key);
  else if (changedKey !== null) onChanged(changedKey);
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
