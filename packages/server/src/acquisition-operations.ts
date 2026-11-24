/**
 * The acquisition-side catalog operations of the Library domain (release-0.2 ticket 06): `acquire_arxiv_pdf`,
 * `attach_arxiv` and `attach_local_pdf` run the business code of the Copilot `library` tool (`library-actions.ts`),
 * for the CLI and over the workbench's operation route.
 *
 * `attach_arxiv` is the one that can need a person: refreshing an existing arXiv LaTeX Doc replaces its text and may
 * discard annotations, so the call that would do that waits for a card, exactly as the Files tab's acquisition dialog
 * and the Copilot tool do. The calls that only add a Doc (a docless Work, or a PDF-only Work) run without one. The card
 * is the Copilot card of the same action (`refresh_arxiv_source`), put in the workbench's external requests queue
 * (the Copilot tool keeps its own card in its conversation). The wording of every refusal is `prepareArxivRefresh`'s,
 * defined once with the Copilot path.
 */

import { cardChannel } from "./confirm-card.js";
import { type CardContent, type ConfirmedOperation, runConfirmed } from "./confirmed-operation.js";
import {
  type AcquireContext,
  type AcquireOutcome,
  type AcquisitionPort,
  applyAcquireArxivPdf,
  applyAttachArxiv,
  type LibraryOpDeps,
  prepareArxivRefresh,
  type RefreshPreparation,
} from "./library-actions.js";
import type { OperationCall, OperationRuntime } from "./operation-catalog.js";
import { needsCard, workbenchRequired } from "./workbench-required.js";

/** How the acquisition operations wait for their job, and when they stop being admitted. */
export function acquireContext(runtime: OperationRuntime, call: OperationCall): AcquireContext {
  const signal = call.signal ?? runtime.signal;
  return {
    admitting: () => signal?.aborted !== true,
    ...(runtime.jobWaitMs !== undefined ? { waitMs: runtime.jobWaitMs } : {}),
  };
}

/** What the card of an arXiv text replacement shows, spelled once for both entrances. */
export type ArxivRefreshCard = CardContent<"refresh_arxiv_source">;
/** A refusal of the acquisition operations: wording defined by `prepareArxivRefresh` and the check after the click. */
export type ArxivRefusal = {
  ok: false;
  status: "rejected" | "not_found" | "expired";
  detail: string;
};
/** What the call is about to do: the replacement the card shows, or null when it only adds a Doc. */
export interface ArxivState {
  prepared: Extract<RefreshPreparation, { ok: true }> | null;
}

const ADDS_ONLY: ArxivState = { prepared: null };

/**
 * `library.attach_arxiv` as the shared sequence sees it ({@link runConfirmed}): a call that replaces the text of an
 * existing Doc asks first (the Copilot's `refresh_arxiv_source` card), any other call submits at once. `acquire` is how
 * the entrance waits for the job and when it stops admitting; the job's own `onSubmitted` is the gate's.
 */
export function attachArxivOperation(
  library: LibraryOpDeps,
  port: AcquisitionPort,
  refId: string,
  acquire: AcquireContext
): ConfirmedOperation<ArxivState, ArxivRefreshCard, ArxivRefusal, AcquireOutcome> {
  return {
    screen: () => {
      const plan = port.describeSource(refId);
      // Not a replacement (a new Doc, or a refusal such as no_arxiv): no card, the shared submit answers.
      if (plan.kind !== "refresh") return { kind: "direct", state: ADDS_ONLY };
      return {
        kind: "card",
        describe: async () => {
          const prepared = await prepareArxivRefresh(library, refId, plan, {});
          if (!prepared.ok) return { ok: false, answer: prepared };
          return {
            ok: true,
            state: { prepared },
            card: {
              fields: {
                action: "refresh_arxiv_source",
                label: prepared.title,
                impact: prepared.impact,
                baseRev: prepared.rev,
                objectDigest: prepared.digest,
              },
              object: { kind: "doc", id: prepared.docId, workId: refId },
              ids: { workId: refId, docId: prepared.docId },
            },
          };
        },
      };
    },
    recheck: async (state) => {
      // The same check the click made, now that the job is about to be submitted.
      const again = port.describeSource(refId);
      const recheck =
        again.kind === "refresh" ? await prepareArxivRefresh(library, refId, again, {}) : null;
      if (!recheck?.ok || recheck.digest !== state.prepared?.digest)
        return {
          ok: false,
          answer: {
            ok: false,
            status: "expired",
            detail:
              "the library or the document's annotations changed after the user confirmed; nothing was changed. Read again and ask only if it is still wanted",
          },
        };
      return { ok: true, state };
    },
    apply: async (_state, gate) =>
      gate.admit()
        ? applyAttachArxiv(library, refId, {
            ...acquire,
            ...(gate.submitted ? { onSubmitted: gate.submitted } : {}),
          })
        : null,
  };
}

/** `library.acquire_arxiv_pdf` (the Copilot's; no card, it only adds a Doc) in the same sequence. */
export function acquireArxivPdfOperation(
  library: LibraryOpDeps,
  refId: string,
  acquire: AcquireContext
): ConfirmedOperation<ArxivState, ArxivRefreshCard, ArxivRefusal, AcquireOutcome> {
  return {
    screen: () => ({ kind: "direct", state: ADDS_ONLY }),
    apply: async (_state, gate) =>
      gate.admit()
        ? applyAcquireArxivPdf(library, refId, {
            ...acquire,
            ...(gate.submitted ? { onSubmitted: gate.submitted } : {}),
          })
        : null,
  };
}

/** The CLI's `library attach-arxiv`. */
export async function runAttachArxivOperation(
  runtime: OperationRuntime,
  params: { refId: string },
  call: OperationCall
): Promise<unknown> {
  const { refId } = params;
  const port = runtime.library.acquisition;
  const context = acquireContext(runtime, call);
  if (!port) return applyAttachArxiv(runtime.library, refId, context);
  return runConfirmed(
    attachArxivOperation(runtime.library, port, refId, context),
    cardChannel<ArxivState, "refresh_arxiv_source", ArxivRefusal, AcquireOutcome>(runtime, call, {
      nothing: "changed and no job was started",
      preflight: () =>
        runtime.confirm
          ? null
          : workbenchRequired(
              `${needsCard("refreshing the arXiv source")} (it replaces the text of an existing Doc and may discard its annotations)`,
              "changed and no job was started"
            ),
      // The decision call is told as soon as the job exists (the job can take minutes); this command's own answer is
      // the job's end.
      submitted: (jobId) => ({
        ok: true,
        status: "submitted",
        jobId,
        detail: "the job was submitted; its outcome goes to the command line",
      }),
    })
  );
}
