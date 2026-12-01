/**
 * The catalog operations of the argument graph (release-0.2 ticket 08; contracts `argument-catalog.ts`; moved to the
 * shared schema by sci-skills alignment ticket 05): the read, the edits of one card or one edge, the whole-graph replace
 * and clear, `reading.json`, the argument check and the old-format read. They are the Copilot `argument` tool's
 * operations without the Copilot: the same stored file, the same pure edits (`argument-library-edit.ts`), the same write
 * path (`writeArgumentForWork`: one lock, the fingerprint comparison inside it, the in-lock "the Work is still in the
 * library" check, the `paper.id` rule) and the same wording of every answer (`copilot-argument-tool.ts` exports the pieces
 * both entrances use). What differs is who is asked and what is remembered: the Copilot keeps a journal and a conversation
 * card, this entrance has the CLI's request and the workbench's external-requests queue.
 *
 * Replacing or clearing a graph that exists waits for the real user's card (the Copilot's `replace_argument_graph` card,
 * drawn by the workbench for an external agent). Without a running workbench there is no place to show it: the answer is
 * `workbench_required` and nothing is written. A Work without an argument file is written at once, like the Copilot and
 * the page do.
 */
import type { ArgumentToolRead, ArgumentToolWrite, RemovedCard } from "@argelanderspace/contracts";
import { cardChannel } from "./confirm-card.js";
import { runConfirmed } from "./confirmed-operation.js";
import {
  alreadyEmptyAnswer,
  applyEditRequest,
  argumentReplaceOperation,
  checkAnswer,
  commitEdit,
  conflictAnswer,
  editedAnswer,
  expectedOf,
  GRAPH_CHANGED_ANSWER,
  legacyAnswer,
  loadForTool,
  NO_FILE,
  NOTHING_TO_UNDO,
  type ReplaceAnswer,
  type ReplaceOutcome,
  type ReplaceState,
  readFieldPayload,
  readingAnswer,
  readPayload,
  refusedAnswer,
  replacedAnswer,
  TargetUnreadable,
  unavailableAnswer,
  writeReadingAnswer,
} from "./copilot-argument-tool.js";
import type { OperationCall, OperationRuntime } from "./operation-catalog.js";
import { needsCard, workbenchRequired } from "./workbench-required.js";

const UNSUPPORTED_HERE = {
  ok: false,
  status: "unsupported",
  detail: "argument graphs are not available in this host",
} as const;

const UNKNOWN = {
  ok: false,
  status: "unknown",
  detail: "unexpected failure; the outcome is not known, read the argument graph before retrying",
} as const;

/** `argument.read`: the file in parts, or one text of one card (no window to fit: the fixed ceilings apply). */
export function runArgumentRead(runtime: OperationRuntime, request: ArgumentToolRead): unknown {
  const deps = runtime.argument;
  if (!deps) return UNSUPPORTED_HERE;
  if (request.field !== undefined && request.ids?.length !== 1)
    return {
      ok: false,
      status: "unsupported",
      detail: "field reads one text of ONE card: pass ids with exactly that card's id",
    };
  const loaded = loadForTool(deps, request.workId);
  if (loaded.kind !== "ok") return unavailableAnswer(loaded).payload;
  if (request.field !== undefined && request.ids) {
    const part = readFieldPayload(
      loaded,
      request.ids[0] as string,
      request.field,
      request.offset ?? 0
    );
    if (part.kind === "not_found") return { ok: false, status: "not_found", detail: part.detail };
    if (part.kind === "out_of_range")
      return { ok: false, status: "unsupported", detail: part.detail };
    if (part.kind === "gap")
      return { ok: false, status: "rejected", detail: part.detail, gap: { bytes: part.needs } };
    return { ok: true, status: "ok", ...part.payload };
  }
  const outcome = readPayload(loaded, {
    ...(request.offset !== undefined ? { offset: request.offset } : {}),
    ...(request.edgeOffset !== undefined ? { edgeOffset: request.edgeOffset } : {}),
    ...(request.ids ? { ids: request.ids } : {}),
  });
  if (outcome.kind === "gap")
    return { ok: false, status: "rejected", detail: outcome.detail, gap: { bytes: outcome.needs } };
  return { ok: true, status: "ok", ...outcome.payload };
}

/** `argument.read_reading`: `reading.json` and the fingerprint a write must name. */
export function runArgumentReadReading(
  runtime: OperationRuntime,
  request: { workId: string }
): unknown {
  const deps = runtime.argument;
  if (!deps) return UNSUPPORTED_HERE;
  return readingAnswer(deps, request.workId).payload;
}

/** `argument.write_reading`: replace `reading.json` on the fingerprint the caller read. */
export async function runArgumentWriteReading(
  runtime: OperationRuntime,
  request: Extract<ArgumentToolWrite, { action: "write_reading" }>
): Promise<unknown> {
  const deps = runtime.argument;
  if (!deps) return UNSUPPORTED_HERE;
  return (await writeReadingAnswer(deps, request, () => true)).payload;
}

/** `argument.check`: the bundled `library check` and the workbench's own findings, as structured findings. */
export async function runArgumentCheck(
  runtime: OperationRuntime,
  request: { workId: string },
  signal?: AbortSignal | undefined
): Promise<unknown> {
  const deps = runtime.argument;
  if (!deps) return UNSUPPORTED_HERE;
  // The runtime's own runner (the same one the sci operations use) when the deps carry none
  return (
    await checkAnswer(
      deps.sci || !runtime.sci ? deps : { ...deps, sci: runtime.sci },
      request.workId,
      signal
    )
  ).payload;
}

/** `argument.read_legacy`: the old-format graph, read only (no window to fit). */
export function runArgumentReadLegacy(
  runtime: OperationRuntime,
  request: { workId: string }
): unknown {
  const deps = runtime.argument;
  if (!deps) return UNSUPPORTED_HERE;
  return legacyAnswer(deps, request.workId).payload;
}

/** `argument.create|update|delete|undo_delete|add_edge|remove_edge`: one pure edit, written with the page's write. */
export async function runArgumentEdit(
  runtime: OperationRuntime,
  request: Exclude<ArgumentToolWrite, { action: "replace" | "clear" | "write_reading" }>
): Promise<unknown> {
  const deps = runtime.argument;
  if (!deps) return UNSUPPORTED_HERE;
  const { workId, expectedFingerprint } = request;
  let deleted: RemovedCard | undefined;
  if (request.action === "undo_delete") {
    // Like the page's Undo: only onto the file the delete produced. Anything else may have moved on.
    const entry = deps.undo.take(workId, request.id);
    if (!entry) return { ok: false, status: "not_found", detail: NOTHING_TO_UNDO };
    if (entry.fingerprint !== (expectedOf(expectedFingerprint) ?? NO_FILE)) {
      const latest = loadForTool(deps, workId);
      if (latest.kind !== "ok") return unavailableAnswer(latest).payload;
      return conflictAnswer(latest, undefined);
    }
  }
  const outcome = await commitEdit(
    deps,
    workId,
    expectedFingerprint,
    (file) =>
      applyEditRequest(deps, request, file, (removed) => {
        deleted = removed;
      }),
    () => true
  );
  switch (outcome.kind) {
    case "not_saved":
    case "unknown":
      return UNKNOWN;
    case "no_work":
    case "library_error":
    case "no_key":
    case "unreadable":
      return unavailableAnswer(outcome).payload;
    case "conflict":
      return conflictAnswer(outcome.latest, undefined);
    case "rejected":
      return refusedAnswer(outcome.rejection);
    case "ok": {
      const extra = outcome.extra as { id?: string };
      if (deleted && !outcome.unchanged) deps.undo.remember(workId, deleted, outcome.fingerprint);
      if (request.action === "undo_delete") deps.undo.forget(workId, request.id);
      return editedAnswer(
        outcome.file,
        outcome.fingerprint,
        outcome.unchanged,
        request.action === "create" ? extra.id : undefined,
        deleted
      );
    }
  }
}

/** Which object a card could not be checked for, from the error the shared sequence carries. */
function targetObject(cause: unknown): string {
  if (cause instanceof TargetUnreadable)
    return cause.object === "library"
      ? "the library"
      : cause.object === "cite_key"
        ? "the Work's cite key (it has none yet, so no argument folder)"
        : cause.object === "argument_library"
          ? "the argument library's link list"
          : cause.object === "reference_scan"
            ? "the count of the places that cite the Work's cards"
            : "the Work's argument file";
  return "the argument file";
}

/** What an answer of `argument.replace` / `argument.clear` without a write is, as the command prints it. */
function replaceAnswer(answer: ReplaceAnswer): unknown {
  switch (answer.kind) {
    case "unavailable":
      return unavailableAnswer(answer.state).payload;
    case "conflict":
      return conflictAnswer(answer.current, undefined);
    case "refused":
      return refusedAnswer(answer.rejection);
    case "already_empty":
      return alreadyEmptyAnswer();
    case "unreadable":
      return {
        ok: false,
        status: "error",
        detail: `${targetObject(answer.cause)} could not be checked; nothing was written`,
      };
    case "recheck_failed":
      // After the click the file could not be read or no longer fits the schema: a system error, never "it changed".
      return {
        ok: false,
        status: "error",
        detail: `${targetObject(answer.cause)} could not be read, or no longer fits what it must, when the card was approved; nothing was written. Tell the user`,
      };
    case "changed":
      return GRAPH_CHANGED_ANSWER;
  }
}

/** What the write of `argument.replace` / `argument.clear` ended as, as the command prints it. */
function replaceResult(outcome: ReplaceOutcome): unknown {
  switch (outcome.kind) {
    case "unknown":
      return UNKNOWN;
    case "unavailable":
      return unavailableAnswer(outcome.state).payload;
    case "changed":
      return GRAPH_CHANGED_ANSWER;
    case "conflict":
      return conflictAnswer(outcome.latest, undefined);
    case "rejected":
      return refusedAnswer(outcome.rejection);
    case "ok":
      return replacedAnswer(outcome.file, outcome.fingerprint, outcome.unchanged);
  }
}

/**
 * `argument.replace` and `argument.clear`: the shared sequence (`argumentReplaceOperation`) on the CLI's channel. The
 * proposed file is checked first (a bad one is refused before anyone is asked); a Work that has an argument file is
 * replaced only after the user approved the card and the file is still the one the card showed.
 */
export async function runArgumentReplace(
  runtime: OperationRuntime,
  request: Extract<ArgumentToolWrite, { action: "replace" | "clear" }>,
  call: OperationCall
): Promise<unknown> {
  const deps = runtime.argument;
  if (!deps) return UNSUPPORTED_HERE;
  return runConfirmed(
    argumentReplaceOperation(deps, request),
    cardChannel<ReplaceState, "replace_argument_graph", ReplaceAnswer, ReplaceOutcome>(
      runtime,
      call,
      {
        nothing: "written",
        // Whatever is there would be lost: only the real user can say yes, and only the running workbench can ask.
        preflight: () =>
          runtime.confirm
            ? null
            : workbenchRequired(
                needsCard(`${request.action} of a graph that has arguments`),
                "written"
              ),
        answer: replaceAnswer,
        outcome: replaceResult,
      }
    )
  );
}
