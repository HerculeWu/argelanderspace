/**
 * The catalog operation `library.delete_doc` (release-0.2 ticket 04): the Files tab's global physical delete of one
 * Doc, asked of a real person first. Two channels ask, with the same business code behind them:
 * - the Copilot `library` tool (copilot-library-tool.ts) puts the card in its conversation and uses
 *   {@link prepareDocDelete} / {@link recheckDocDelete} around its own wait;
 * - the CLI over the workbench's operation route ({@link runDeleteDocOperation}) puts the card in the external
 *   requests queue (external-requests.ts) and runs the same delete after the click.
 * Both read what the dialog would show without writing, refuse a Doc the dialog would not offer, and check again after
 * the click, so the wording of every refusal is defined once, here.
 */

import { cardChannel } from "./confirm-card.js";
import { type CardContent, type ConfirmedOperation, runConfirmed } from "./confirmed-operation.js";
import {
  applyDocDelete,
  type DocDeleteDescription,
  type DocDeleteResult,
  type DocDeletionPort,
  type LibraryOpDeps,
} from "./library-actions.js";
import type { OperationCall, OperationRuntime } from "./operation-catalog.js";
import { cardWorkbenchRequired } from "./workbench-required.js";

export type DocDeleteReady = Extract<DocDeleteDescription, { kind: "ready" }>;
export type DocDeleteRefusal = {
  ok: false;
  status: "error" | "rejected" | "not_found" | "expired" | "unsupported";
  detail: string;
};

export const DOC_DELETE_UNAVAILABLE = "deleting documents is not available in this host";

/** What the dialog would show, or the refusal of a Doc it would not offer (nothing is written, no card is asked). */
export async function prepareDocDelete(
  port: DocDeletionPort,
  docId: string
): Promise<{ ok: true; described: DocDeleteReady } | DocDeleteRefusal> {
  let described: DocDeleteDescription;
  try {
    described = await port.describe(docId);
  } catch {
    return {
      ok: false,
      status: "error",
      detail: "the document could not be checked; nothing was deleted",
    };
  }
  if (described.kind === "ready") return { ok: true, described };
  if (described.kind === "error")
    return { ok: false, status: "error", detail: `${described.detail}; nothing was deleted` };
  if (described.kind === "bad_id")
    return { ok: false, status: "rejected", detail: "that is not a valid Doc id" };
  if (described.kind === "orphan")
    return {
      ok: false,
      status: "rejected",
      detail:
        "no work lists this Doc, and the Files tab can only delete Docs a work lists, so it is not offered here either; nothing was deleted. Tell the user it has to be dealt with outside the application",
    };
  if (described.kind === "busy")
    return {
      ok: false,
      status: "rejected",
      detail:
        "the document is busy (an upload or refresh is writing it, or it is being deleted); nothing was deleted and no confirmation was asked. Try again when the task finishes",
    };
  return {
    ok: false,
    status: "not_found",
    detail: "no such Doc (it may already have been deleted); nothing was deleted",
  };
}

/** The check made once the user approved, right before the delete runs: still exactly what the card showed. */
export async function recheckDocDelete(
  port: DocDeletionPort,
  docId: string,
  shown: DocDeleteReady
): Promise<{ ok: true; holders: string } | DocDeleteRefusal> {
  let again: DocDeleteDescription;
  try {
    again = await port.describe(docId);
  } catch {
    return {
      ok: false,
      status: "error",
      detail: "the document could not be checked again; nothing was deleted",
    };
  }
  if (again.kind !== "ready" || again.digest !== shown.digest)
    return {
      ok: false,
      status: "expired",
      detail:
        "the Doc, the works that list it or its annotations changed after the user confirmed; nothing was deleted. Read again and ask only if it is still wanted",
    };
  return { ok: true, holders: again.holders };
}

/** What the card of a Doc delete shows, spelled once for both entrances. */
export type DocDeleteCard = CardContent<"delete_doc">;

/**
 * The Doc delete as the shared sequence sees it ({@link runConfirmed}): the state is what the dialog would show, and after
 * the click it is that again with the holders as they are then.
 */
export function docDeleteOperation(
  library: LibraryOpDeps,
  port: DocDeletionPort,
  docId: string
): ConfirmedOperation<DocDeleteReady, DocDeleteCard, DocDeleteRefusal, DocDeleteResult> {
  return {
    screen: () => ({
      kind: "card",
      describe: async () => {
        const prepared = await prepareDocDelete(port, docId);
        if (!prepared.ok) return { ok: false, answer: prepared };
        const { described } = prepared;
        return {
          ok: true,
          state: described,
          card: {
            fields: {
              action: "delete_doc",
              format: described.format,
              works: described.works,
              impact: described.impact,
              baseRev: described.rev,
              objectDigest: described.digest,
            },
            object: { kind: "doc", id: docId },
            ids: { docId },
          },
        };
      },
    }),
    recheck: async (state) => {
      const checked = await recheckDocDelete(port, docId, state);
      return checked.ok
        ? { ok: true, state: { ...state, holders: checked.holders } }
        : { ok: false, answer: checked };
    },
    apply: async (state, gate) =>
      gate.admit() ? applyDocDelete(library, docId, { holders: state.holders }) : null,
  };
}

/** The CLI's `library delete-doc`: card in the workbench's queue, the delete after the click. */
export async function runDeleteDocOperation(
  runtime: OperationRuntime,
  params: { docId: string },
  call: OperationCall
): Promise<unknown> {
  const port = runtime.library.deletion;
  if (!port) return { ok: false, status: "unsupported", detail: DOC_DELETE_UNAVAILABLE };
  return runConfirmed(
    docDeleteOperation(runtime.library, port, params.docId),
    cardChannel<DocDeleteReady, "delete_doc", DocDeleteRefusal, DocDeleteResult>(runtime, call, {
      nothing: "deleted",
      // Only the running workbench has a place to show the card; without it nothing is deleted and nothing is asked.
      preflight: () => (runtime.confirm ? null : cardWorkbenchRequired("library.delete_doc")),
    })
  );
}
