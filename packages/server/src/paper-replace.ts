/**
 * Replacing or clearing a Paper's whole graph while it has one (sci-skills-alignment ticket 14): `argument.replace` (with `paper`) and
 * `argument.clear`, the shared confirmation sequence (`confirmed-operation.ts`) on the `replace_argument_graph` card with
 * the Paper as its target (`object: { kind: "paper", id }`, `versions` and `versionsState`, no `citations`). The wording of the card, the digest
 * rule and the three-state check at the click are the Work's; what differs is what the card is bound to: the content
 * fingerprint of the Paper's `argument.json` and the number of Version folders (a Version's outline names cards by id and no
 * Version is read here, so the card says that and never "nothing refers to these cards").
 *
 * A Paper without a graph takes `replace` at once and `clear` answers `noop`; a graph that cannot be taken is never
 * overwritten (`error`); the proposed graph is checked before anyone is asked. `clear` removes `argument.json` only
 * (`paper.md`, `vN/` and `final/` stay). At the click: a file that cannot be read now is an `error` (a system problem, never
 * "it changed"); a file that is gone or different is `expired`.
 */
import {
  type ArgumentGraphSize,
  type OutlineImpactCard,
  type OutlineUnreadReason,
  outlineImpactCard,
  type PaperReadResult,
  proposedFile,
  type SharedArgumentFile,
  sizeOfFile,
  type VersionStanding,
  versionStanding,
} from "@argelanderspace/contracts";
import {
  clearPaperArgument,
  outlineImpact,
  readPaper,
  writePaperArgument,
} from "@argelanderspace/core";
import { cardChannel } from "./confirm-card.js";
import { type CardContent, type ConfirmedOperation, runConfirmed } from "./confirmed-operation.js";
import { GRAPH_CHANGED_ANSWER } from "./copilot-argument-tool.js";
import { digest } from "./copilot-tool-kit.js";
import type { OperationCall, OperationRuntime } from "./operation-catalog.js";
import type { PaperOpDeps } from "./paper-operations.js";
import { needsCard, workbenchRequired } from "./workbench-required.js";

const NONE = "none";

export type PaperReplaceRequest =
  | {
      action: "replace";
      paper: string;
      expectedFingerprint: string | null;
      graph: Parameters<typeof proposedFile>[2];
    }
  | { action: "clear"; paper: string; expectedFingerprint: string | null };

export type PaperReplaceCard = CardContent<"replace_argument_graph">;

/** An answer or an outcome as the command and the tool print it. */
type Payload = Record<string, unknown> & { ok: boolean };

export interface PaperReplaceState {
  /** The fingerprint of the file the card showed (null: there was none, a direct write). */
  fingerprint: string | null;
  /** The proposed file; null removes the file (a clear). */
  file: SharedArgumentFile | null;
  label: string;
  objectDigest?: string;
  /** The Version folders the card showed. */
  versions?: VersionStanding;
  /** The counted outline entries the card showed (a card of this version always has them). */
  outline?: OutlineImpactCard;
  /** The ids the proposed graph keeps (none for a clear): what the operation removes is the stored graph's ids without these. */
  kept?: string[];
}

const sizeOf = (file: SharedArgumentFile | null): ArgumentGraphSize => ({
  arguments: file?.arguments.length ?? 0,
  figures: file?.figures.length ?? 0,
  edges: file?.edges.length ?? 0,
});

const unusable = (kind: string): Payload => ({
  ok: false,
  status: "error",
  detail: `argument.json cannot be taken (${kind}); it is never overwritten or removed here: fix or remove it outside the workbench. Nothing was changed`,
});

const unreadable = (read: Extract<PaperReadResult, { ok: false }>): Payload => ({
  ok: false,
  status:
    read.status === "bad_name" || read.status === "name_collision"
      ? "rejected"
      : read.status === "problem"
        ? "error"
        : read.status,
  detail: read.detail,
});

/** What the card is bound to: the fingerprint of the stored file, the Version folders and the outline entries, read just now. */
type Described =
  | {
      ok: true;
      fingerprint: string;
      size: ArgumentGraphSize;
      /** The ids of the stored graph's cards, arguments and figures (sorted). */
      cardIds: string[];
      versions: VersionStanding;
      /** The outline entries that list the cards that go (absent when `kept` was not given: a card of before ticket 22). */
      outline?: OutlineImpactCard;
      objectDigest: string;
    }
  | { ok: false; kind: "absent" | "error"; detail: string };

/**
 * The cards an operation makes dangle: the stored graph's ids the proposed graph does not keep (all of them for a clear, which
 * keeps none), sorted so the same operation names the same set.
 */
export const goneIds = (current: readonly string[], kept: readonly string[]): string[] => {
  const keep = new Set(kept);
  return current.filter((id) => !keep.has(id)).sort();
};

const keptOf = (proposed: SharedArgumentFile | null): string[] =>
  proposed ? [...proposed.arguments.map((a) => a.id), ...proposed.figures.map((f) => f.id)] : [];

/**
 * What the check at the click and the background recheck need of a card that is not in the operation's own memory (the
 * Copilot's: `check` gets the card alone) and that the card does not carry: the fingerprint it was made on and the ids the
 * operation keeps. The set of cards that go is never on the card (it grows with the graph); it is derived again from the file as
 * it is now. Bounded; a card whose entry was dropped (or a restarted workbench) is `changed`, which is what an unreadable-from-
 * here card is.
 */
const BOUND_MAX = 64;
const bound = new Map<string, { fingerprint: string; kept: readonly string[] }>();
const remember = (key: string, value: { fingerprint: string; kept: readonly string[] }): void => {
  bound.delete(key);
  bound.set(key, value);
  while (bound.size > BOUND_MAX) bound.delete(bound.keys().next().value as string);
};

/**
 * Reads the Paper now and (when `kept` is given) counts the outline entries that list the cards that go. `kept` is the ids the
 * operation keeps because the set that goes depends on the file read here. Asked without it, the digest is the one a card had
 * before the outline was counted.
 */
export async function describePaperTarget(
  projectRoot: string,
  name: string,
  kept?: readonly string[]
): Promise<Described> {
  const read = readPaper(projectRoot, name);
  if (!read.ok)
    return {
      ok: false,
      kind: read.status === "not_found" ? "absent" : "error",
      detail: read.detail,
    };
  if (read.argument.state === "absent")
    return { ok: false, kind: "absent", detail: "this Paper has no argument.json" };
  if (read.argument.state === "problem")
    return {
      ok: false,
      kind: "error",
      detail: `argument.json cannot be taken (${read.argument.problem.kind})`,
    };
  const versions = versionStanding(read);
  const file = read.argument.file as SharedArgumentFile;
  const cardIds = [...file.arguments.map((a) => a.id), ...file.figures.map((f) => f.id)].sort();
  const ids = kept === undefined ? undefined : goneIds(cardIds, kept);
  const outline =
    ids === undefined ? undefined : outlineImpactCard(await outlineImpact(projectRoot, name, ids));
  return {
    ok: true,
    fingerprint: read.argument.fingerprint,
    size: sizeOfFile(file),
    cardIds,
    versions,
    ...(outline ? { outline } : {}),
    // the Version standing and the outline entries are bound too: a folder that could not be listed and one that can are
    // different cards, and so are two counts of the entries that list the cards that go; so is the set of cards that go
    // (hashed: it is not on the card)
    objectDigest: digest({
      fingerprint: read.argument.fingerprint,
      versions,
      ...(outline ? { outline, gone: digest({ ids }) } : {}),
    }),
  };
}

const REASON_WORDS: Record<OutlineUnreadReason, string> = {
  folder: "its folder cannot be taken",
  unreadable: "the file cannot be read",
  too_large: "it is too big",
  not_utf8: "it is not text",
  entries_cut: "it has more entries than are read",
  budget: "past the total size read",
};

/** What the card was made on, and what a check compares the Paper now with. */
interface Showed {
  fingerprint: string;
  versions: VersionStanding;
  outline?: OutlineImpactCard | undefined;
}

type Verdict =
  | { kind: "valid" }
  | { kind: "changed"; what: "graph" | "outline" | "versions" }
  | { kind: "error"; detail: string };

const sameVersions = (a: VersionStanding, b: VersionStanding): boolean =>
  a.state === b.state && (a.state === "unknown" || (b.state !== "unknown" && a.count === b.count));

/**
 * Whether the Paper now is what the card showed, in the three states of the contract: still it (`valid`), gone or really
 * different (`changed`: the graph, the Version folders' number, or the outline entries' number, their distribution or the
 * outlines that were read), or something that cannot be read NOW that could be read when the card was made (`error`: a system
 * problem, never a change, and nothing is spent; the user may approve again later or deny). What could not be read when the
 * card was made is no news: the card said "at least"/"not known" and the user was told.
 */
function judge(showed: Showed, now: Extract<Described, { ok: true }>): Verdict {
  if (now.fingerprint !== showed.fingerprint) return { kind: "changed", what: "graph" };
  if (now.versions.state === "unknown" && showed.versions.state !== "unknown")
    return {
      kind: "error",
      detail: "the Paper's folder cannot be listed now, so its Version folders cannot be counted",
    };
  const was = showed.outline;
  const is = now.outline;
  if (was && is) {
    if (is.state === "unknown" && was.state !== "unknown")
      return {
        kind: "error",
        detail:
          "the Paper's folder cannot be listed now, so the outline entries that list these cards cannot be counted",
      };
    const wasUnread = new Set(was.unread.map((u) => u.version));
    const fresh = is.unread.filter((u) => !wasUnread.has(u.version));
    if (fresh.length > 0 || (is.unreadOmitted ?? 0) > (was.unreadOmitted ?? 0))
      return {
        kind: "error",
        detail: `${fresh
          .slice(0, 3)
          .map(
            (u) =>
              `the outline.md of Version ${u.version} cannot be read now (${REASON_WORDS[u.reason]})`
          )
          .join(
            "; "
          )}${fresh.length > 3 ? `; and ${fresh.length - 3} more` : ""}${fresh.length === 0 ? "more outlines cannot be read now than when the card was shown" : ""}`,
      };
  }
  if (!sameVersions(now.versions, showed.versions)) return { kind: "changed", what: "versions" };
  if (was && is && !sameOutline(was, is)) return { kind: "changed", what: "outline" };
  return { kind: "valid" };
}

/** The counts that were read: their number, where they are, and what was left out of the examined Versions. */
function sameOutline(was: OutlineImpactCard, is: OutlineImpactCard): boolean {
  if (was.state === "unknown" || is.state === "unknown") return was.state === is.state;
  return (
    was.count === is.count &&
    JSON.stringify(was.versions) === JSON.stringify(is.versions) &&
    (was.olderOmitted ?? 0) === (is.olderOmitted ?? 0) &&
    (was.listingCut ?? false) === (is.listingCut ?? false)
  );
}

/**
 * The check of a Paper's card at the click and in the background (`ConfirmationKind.check`: the card alone). The set of cards
 * that go is derived from the file as it is now and the ids the operation keeps, which the server remembered when the card was
 * made (see `bound`).
 */
export async function checkPaperCard(
  projectRoot: string,
  name: string,
  card: {
    objectDigest: string;
    versionsState?: "exact" | "at_least" | "unknown" | undefined;
    versions?: number | undefined;
    outline?: OutlineImpactCard | undefined;
  }
): Promise<"valid" | "changed" | { error: string }> {
  const showedVersions: VersionStanding =
    card.versionsState === "unknown" || card.versionsState === undefined
      ? { state: "unknown" }
      : { state: card.versionsState, count: card.versions ?? 0 };
  if (card.outline === undefined) {
    // a card of before the outline was counted: the digest of the file and the Versions alone
    const now = await describePaperTarget(projectRoot, name);
    if (!now.ok) return now.kind === "absent" ? "changed" : { error: now.detail };
    if (now.objectDigest === card.objectDigest) return "valid";
    // the same file with other Versions is a change in the folders, or a folder that cannot be listed now
    const sameFile = digest({ fingerprint: now.fingerprint, versions: showedVersions });
    if (sameFile === card.objectDigest && now.versions.state === "unknown")
      return {
        error: "the Paper's folder cannot be listed now, so its Version folders cannot be counted",
      };
    return "changed";
  }
  const known = bound.get(card.objectDigest);
  if (known === undefined) return "changed";
  const now = await describePaperTarget(projectRoot, name, known.kept);
  if (!now.ok) return now.kind === "absent" ? "changed" : { error: now.detail };
  const verdict = judge(
    { fingerprint: known.fingerprint, versions: showedVersions, outline: card.outline },
    now
  );
  return verdict.kind === "valid"
    ? "valid"
    : verdict.kind === "changed"
      ? "changed"
      : { error: verdict.detail };
}

export const paperObject = (name: string) => ({ kind: "paper" as const, id: name });

/** The outcome of a write that happened, as the command prints it. */
const wrote = (
  file: SharedArgumentFile | null,
  fingerprint: string,
  unchanged: boolean
): Payload => ({
  ok: true,
  status: unchanged ? "noop" : "ok",
  fingerprint,
  counts: file ? sizeOfFile(file) : { arguments: 0, figures: 0, edges: 0 },
});

export function paperReplaceOperation(
  deps: PaperOpDeps,
  request: PaperReplaceRequest
): ConfirmedOperation<PaperReplaceState, PaperReplaceCard, Payload, Payload> {
  const { paper: name } = request;
  const expected = request.expectedFingerprint === NONE ? null : request.expectedFingerprint;
  return {
    screen: () => {
      const read = readPaper(deps.projectRoot, name);
      if (!read.ok) return { kind: "answer", answer: unreadable(read) };
      if (read.argument.state === "problem")
        return { kind: "answer", answer: unusable(read.argument.problem.kind) };
      const fingerprint = read.argument.state === "ok" ? read.argument.fingerprint : null;
      const title =
        read.argument.state === "ok"
          ? (read.argument.file as SharedArgumentFile).paper.title
          : name;
      if (fingerprint !== expected)
        return {
          kind: "answer",
          answer: {
            ok: false,
            status: "conflict",
            detail:
              "argument.json is not what you read; nothing was written. Read it again and redo the change on what is there",
            currentFingerprint: fingerprint ?? NONE,
          },
        };
      let proposed: SharedArgumentFile | null = null;
      if (request.action === "replace") {
        const built = proposedFile(name, title, request.graph);
        if (!built.ok)
          return {
            kind: "answer",
            answer:
              "paperIdMismatch" in built
                ? {
                    ok: false,
                    status: "rejected",
                    detail: `paper.id must be the Paper's folder name "${built.paperIdMismatch.expected}", not "${built.paperIdMismatch.got}"`,
                  }
                : {
                    ok: false,
                    status: "invalid",
                    detail: "the graph does not fit the shared schema; nothing was written",
                    problems: built.rejection.code === "invalid" ? built.rejection.problems : [],
                  },
          };
        proposed = built.file;
      } else if (fingerprint === null)
        return {
          kind: "answer",
          answer: {
            ok: true,
            status: "noop",
            fingerprint: NONE,
            counts: { arguments: 0, figures: 0, edges: 0 },
            detail: "the Paper has no argument.json; there is nothing to clear",
          },
        };
      if (fingerprint === null)
        return { kind: "direct", state: { fingerprint: null, file: proposed, label: name } };
      return {
        kind: "card",
        label: name,
        describe: async () => {
          const kept = keptOf(proposed);
          const now = await describePaperTarget(deps.projectRoot, name, kept);
          if (!now.ok)
            return {
              ok: false,
              answer:
                now.kind === "absent"
                  ? GRAPH_CHANGED_ANSWER
                  : { ok: false, status: "error", detail: `${now.detail}; nothing was written` },
            };
          remember(now.objectDigest, { fingerprint: now.fingerprint, kept });
          return {
            ok: true,
            state: {
              fingerprint: now.fingerprint,
              file: proposed,
              label: name,
              objectDigest: now.objectDigest,
              versions: now.versions,
              kept,
              ...(now.outline ? { outline: now.outline } : {}),
            },
            card: {
              fields: {
                action: "replace_argument_graph",
                label: name,
                mode: request.action === "clear" ? "clear" : "replace",
                current: now.size,
                next: sizeOf(proposed),
                versionsState: now.versions.state,
                ...(now.versions.state === "unknown" ? {} : { versions: now.versions.count }),
                ...(now.outline ? { outline: now.outline } : {}),
                baseRev: 0,
                objectDigest: now.objectDigest,
              },
              object: paperObject(name),
              ids: { paper: name },
            },
          };
        },
      };
    },
    recheck: async (state) => {
      const now = await describePaperTarget(
        deps.projectRoot,
        name,
        state.outline ? (state.kept ?? []) : undefined
      );
      // a file that cannot be read now is a system error, never a change; one that is gone or different is a change
      if (!now.ok && now.kind === "error")
        return {
          ok: false,
          answer: {
            ok: false,
            status: "error",
            detail: `argument.json could not be read, or no longer fits what it must, when the card was approved (${now.detail}); nothing was written. Tell the user`,
          },
        };
      if (!now.ok) return { ok: false, answer: GRAPH_CHANGED_ANSWER };
      const verdict =
        state.outline === undefined
          ? now.objectDigest === state.objectDigest
            ? ({ kind: "valid" } as const)
            : ({
                kind: "changed",
                what: now.fingerprint !== state.fingerprint ? "graph" : "versions",
              } as const)
          : judge(
              {
                fingerprint: state.fingerprint ?? "",
                versions: state.versions ?? { state: "unknown" },
                outline: state.outline,
              },
              now
            );
      if (verdict.kind === "valid") return { ok: true, state };
      if (verdict.kind === "error")
        // not a change: something that could be read when the card was shown cannot be now. The card is not spent by this:
        // the user may approve again later, or deny
        return {
          ok: false,
          answer: {
            ok: false,
            status: "error",
            detail: `${verdict.detail}; nothing was written. This is a system problem and not a change: try again when it is fixed, or deny`,
          },
        };
      return {
        ok: false,
        answer:
          verdict.what === "graph"
            ? GRAPH_CHANGED_ANSWER
            : verdict.what === "outline"
              ? OUTLINE_CHANGED_ANSWER
              : VERSIONS_CHANGED_ANSWER,
      };
    },
    apply: async (state, gate) => {
      if (!gate.admit()) return null;
      try {
        if (state.file === null) {
          const out = clearPaperArgument(deps.projectRoot, name, state.fingerprint);
          if ("cleared" in out) return wrote(null, NONE, false);
          if ("absent" in out) return wrote(null, NONE, true);
          if ("conflict" in out) return GRAPH_CHANGED_ANSWER;
          return {
            ok: false,
            status: "error",
            detail: "the Paper's folder or argument.json could not be used; nothing was removed",
          };
        }
        const out = writePaperArgument(deps.projectRoot, name, state.file, state.fingerprint);
        if ("saved" in out) return wrote(state.file, out.saved.fingerprint, false);
        if ("unchanged" in out) return wrote(state.file, out.unchanged.fingerprint, true);
        if ("conflict" in out)
          return state.fingerprint === null
            ? {
                ok: false,
                status: "conflict",
                detail: "argument.json is not what you read; nothing was written",
                currentFingerprint: out.conflict.fingerprint ?? NONE,
              }
            : GRAPH_CHANGED_ANSWER;
        return {
          ok: false,
          status: "error",
          detail: "the Paper's folder or argument.json could not be used; nothing was written",
        };
      } catch {
        return {
          ok: false,
          status: "unknown",
          detail: "unexpected failure; the outcome is not known, read the Paper before retrying",
        };
      }
    },
  };
}

/** The card was approved but the Paper's Version folders are not what the card said (the graph itself is the same). */
const VERSIONS_CHANGED_ANSWER = {
  ok: false as const,
  status: "expired" as const,
  detail:
    "the Paper's Version folders changed after the card was shown (argument.json did not); nothing was written. Read the Paper again and ask only if it is still wanted",
};

/** The card was approved but the outline entries that list its cards are not what the card said (the graph itself is the same). */
const OUTLINE_CHANGED_ANSWER = {
  ok: false as const,
  status: "expired" as const,
  detail:
    "the outline entries that list these cards changed after the card was shown (argument.json did not); nothing was written. Read the Paper again and ask only if it is still wanted",
};

/**
 * `argument.replace` / `argument.clear` with `paper` for the CLI and the workbench's operation route: the card goes in the external
 * requests queue. Without a running workbench there is no place to show it: `workbench_required`, nothing written (a Paper
 * without a graph, and a refusal that needs no card, are answered before this matters).
 */
export function runPaperReplace(
  runtime: OperationRuntime,
  request: PaperReplaceRequest,
  call: OperationCall
): Promise<unknown> {
  const research = runtime.research;
  if (!research) return Promise.resolve({ ok: false, status: "unavailable" });
  const deps: PaperOpDeps = {
    projectRoot: research.projectRoot,
    dataDir: research.dataDir,
    sci: runtime.sci,
  };
  return runConfirmed(
    paperReplaceOperation(deps, request),
    cardChannel<PaperReplaceState, "replace_argument_graph", Payload, Payload>(runtime, call, {
      nothing: "written",
      preflight: () =>
        runtime.confirm
          ? null
          : workbenchRequired(
              needsCard(`${request.action} of a Paper's graph that has arguments`),
              "written"
            ),
    })
  );
}
