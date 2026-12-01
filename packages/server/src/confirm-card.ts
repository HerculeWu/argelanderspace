/**
 * The CLI's entrance to the shared confirmation sequence (`confirmed-operation.ts`, `runConfirmed`): {@link cardChannel}
 * puts the card in the workbench's external-requests queue, waits for the real user, turns anything but an approval into
 * the operation's refusal, and reports how the approved operation ended to the click's decision call (`asked.settle`).
 * An operation declares what it is (a `ConfirmedOperation`); it does not ask itself (see `docs/operation-catalog.md`,
 * "给后续确认卡操作").
 */
import {
  type CardCommit,
  type CardContent,
  type ConfirmationChannel,
  externalCardOf,
} from "./confirmed-operation.js";
import type { ConfirmationAction } from "./copilot-confirmations/kind.js";
import type { ExternalAsk, ExternalCardFields } from "./external-requests.js";
import type { OperationCall, OperationRuntime } from "./operation-catalog.js";

export type CardRefusal = {
  ok: false;
  status: "rejected" | "interrupted" | "denied" | "error";
  detail: string;
};

/**
 * Ask the user. `nothing` completes "nothing was …" in every refusal ("deleted", "written", "changed and no job was
 * started"). The caller must have checked `runtime.confirm` (its `workbench_required` answer is its own).
 */
async function askCard(
  runtime: OperationRuntime,
  card: ExternalCardFields,
  call: OperationCall,
  nothing: string
): Promise<{ approved: true; asked: ExternalAsk } | { approved: false; refusal: CardRefusal }> {
  const waiting = runtime.confirm?.ask({ card, client: call.client, signal: call.signal }) ?? null;
  if (waiting === null)
    return {
      approved: false,
      refusal: {
        ok: false,
        status: "rejected",
        detail: `too many requests are already waiting for the user's confirmation; nothing was ${nothing}`,
      },
    };
  const asked = await waiting;
  if (asked.answer === "invalid")
    return {
      approved: false,
      refusal: {
        ok: false,
        status: "error",
        detail: `the confirmation card does not fit its schema (${asked.detail ?? "unknown"}); it was not shown and nothing was ${nothing}`,
      },
    };
  if (asked.answer === "withdrawn")
    return {
      approved: false,
      refusal: {
        ok: false,
        status: "interrupted",
        detail: `the request was withdrawn before it was decided; nothing was ${nothing}`,
      },
    };
  if (asked.answer === "denied")
    return {
      approved: false,
      refusal: {
        ok: false,
        status: "denied",
        detail: `the user denied the request; nothing was ${nothing}`,
      },
    };
  return { approved: true, asked };
}

/** What an operation's CLI entrance decides for itself; everything else is the same for every operation. */
export interface CardChannelOptions<A, O> {
  /** What was not done in every refusal ("deleted", "written", "changed and no job was started"). */
  nothing: string;
  /** Without a running workbench there is no place for a card: the answer, or null when one runs. */
  preflight?: () => unknown | null;
  /** An answer of the operation as the command prints it (default: the answer is the payload). */
  answer?: (answer: A) => unknown;
  /** The outcome of the write as the command prints it (default: the outcome is the payload). */
  outcome?: (outcome: O) => unknown;
  /** The job exists: what the decision call is told at once (the command's own answer is the job's end). */
  submitted?: (jobId: string) => unknown;
}

/**
 * The CLI's entrance to {@link runConfirmed}: the card goes in the workbench's external-requests queue, the answers are
 * the command's payloads, and the click's decision call is told how the approved operation ended (`asked.settle`).
 * A call that needs no card writes at once and tells nobody.
 */
export function cardChannel<S, K extends ConfirmationAction, A, O>(
  runtime: OperationRuntime,
  call: OperationCall,
  options: CardChannelOptions<A, O>
): ConfirmationChannel<S, CardContent<K>, A, O, unknown> {
  const show = options.answer ?? ((answer: A) => answer as unknown);
  const render = options.outcome ?? ((outcome: O) => outcome as unknown);
  const identity = <X>(work: Promise<X>) => work;
  const admit = () => null;
  return {
    ...(options.preflight ? { preflight: options.preflight } : {}),
    answer: (answer) => show(answer),
    async ask(card) {
      const asked = await askCard(runtime, externalCardOf(card), call, options.nothing);
      if (!asked.approved) return { approved: false, result: asked.refusal };
      // Told once: the first thing that ends the operation says how (an early `submitted` or the outcome).
      let settled = false;
      const settle = (result: unknown): void => {
        if (settled) return;
        settled = true;
        asked.asked.settle(result);
      };
      const commit: CardCommit<A, O, unknown> = {
        refused(answer) {
          const result = show(answer);
          settle(result);
          return result;
        },
        admit,
        track: identity,
        finished(outcome) {
          const result = render(outcome);
          settle(result);
          return result;
        },
        failed(error) {
          settle({
            ok: false,
            status: "error",
            detail: error instanceof Error ? error.message : String(error),
          });
        },
        ...(options.submitted
          ? { submitted: (jobId: string) => settle(options.submitted?.(jobId)) }
          : {}),
      };
      return { approved: true, commit };
    },
    direct() {
      return {
        admit,
        track: identity,
        finished: render,
        failed: () => {},
      };
    },
  };
}
