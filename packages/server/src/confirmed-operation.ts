/**
 * The sequence of an operation that may need a real person's click first, written once (architecture-deepening-2
 * ticket 02): decide whether a card is needed, read what the card would show, ask, check again after the click, write.
 * Three operations have it today (`library.delete_doc`, `library.attach_arxiv` when it replaces a Doc's text,
 * `argument.replace` / `argument.clear` on a graph that has arguments) and two entrances each: the Copilot tool (the
 * card goes in its conversation) and the CLI over the workbench's operation route (the card goes in the external
 * requests queue). The business code is shared (`prepare…` / `recheck…` / `apply…`, the wording of every refusal); what
 * this module adds is the ORDER, and the one place the card's fields are put together.
 *
 * - An operation (`ConfirmedOperation`) says what is true of it: `screen` (what can be decided without writing:
 *   refuse, write now, or "a card is needed"), `describe` (what the card shows), `recheck` (still that, after the
 *   click), `apply` (the write). It never learns who is asking.
 * - A channel (`ConfirmationChannel`) says how this entrance does it: where the card is shown and the answers are
 *   rendered, the check right before writing (`Commit.admit`: the Copilot's journal begin, "no write after Stop"), and
 *   how a finished write is reported (journal and record, or `asked.settle`).
 *
 * The order, and what each step may return, is the contract the tests in `confirmed-operation.test.ts` pin:
 * `screen` → `preflight` → `describe` → `ask` → `recheck` → `apply` (which calls `gate.admit` at the moment it is about
 * to write) → `finished`. Nothing is written before the click; an approval is a commit, so a failure after it reaches
 * `Commit.failed` and is rethrown.
 */
import type { ConfirmationRequest } from "./copilot-confirmations/index.js";
import type { ConfirmationAction, ConfirmationCard } from "./copilot-confirmations/kind.js";
import type { ExternalCardFields } from "./external-requests.js";

/** The card's own fields of one action: everything but the host's ids and the object, `action` first. */
export type CardFields<A extends ConfirmationAction> = Omit<
  ConfirmationCard<A>,
  "id" | "runId" | "toolCallId" | "object"
>;

/** The flat identifiers the Copilot's request for `A` carries beside the card's fields (`docId` for a Doc delete…). */
export type CardIds<A extends ConfirmationAction> = Omit<
  Extract<ConfirmationRequest, { action: A }>,
  keyof CardFields<A> | "toolCallId"
>;

/**
 * What a card shows, as one operation spells it ONCE. `fields` are the card's fields; `object` is what the external
 * card names; `ids` are the flat identifiers the Copilot's confirmation kind makes its own object from. A missing
 * field, object or identifier does not compile.
 */
export interface CardContent<A extends ConfirmationAction> {
  fields: CardFields<A>;
  object: ConfirmationCard<A>["object"];
  ids: CardIds<A>;
}

/**
 * The card an external agent's request puts in the queue: `action`, `object`, then the other fields in their order.
 * One cast remains: TypeScript cannot see that `{ action, object, ...rest }` of a generic action is the arm of
 * `ExternalCardFields` for that action; the argument type is what is checked.
 */
export function externalCardOf<A extends ConfirmationAction>(
  content: CardContent<A>
): ExternalCardFields {
  const { action, ...rest } = content.fields;
  return { action, object: content.object, ...rest } as unknown as ExternalCardFields;
}

/**
 * The request a Copilot tool hands its confirmation port (the host makes the card from it, by the kind's keys). One
 * cast remains, for the same reason as {@link externalCardOf}.
 */
export function copilotRequestOf<A extends ConfirmationAction>(
  content: CardContent<A>,
  toolCallId: string
): ConfirmationRequest {
  return { toolCallId, ...content.fields, ...content.ids } as unknown as ConfirmationRequest;
}

/** What `screen` decides without writing. */
export type Screened<S, C, A> =
  /** Answered already (a refusal, or "nothing to do"): nothing is asked, nothing is written. */
  | { kind: "answer"; answer: A }
  /** Nothing needs a person's click: write now. */
  | { kind: "direct"; state: S }
  /**
   * A card is needed: `describe` reads what it shows. `label` is what the entrance may call the object in its own
   * records before the card is read (the Copilot's "no confirmation here" refusal names it).
   */
  | {
      kind: "card";
      label?: string;
      describe(): Promise<{ ok: true; state: S; card: C } | { ok: false; answer: A }>;
    };

/** The two things `apply` needs from the entrance while it writes. */
export interface WriteGate {
  /**
   * Call at the moment the write is about to begin and before anything is written. False: the entrance's last check
   * stopped it (the module then returns what the entrance said, whatever `apply` returns).
   */
  admit(): boolean;
  /** Called once with the job's id as soon as the job exists (the operations that start a job only). */
  submitted?(jobId: string): void;
}

export interface ConfirmedOperation<S, C, A, O> {
  /** Without writing: refuse, write at once, or say a card is needed. */
  screen(): Promise<Screened<S, C, A>> | Screened<S, C, A>;
  /**
   * After the click: still what the card showed? The state it returns is the one `apply` writes from. Only an operation
   * that can ask has one.
   */
  recheck?(state: S): Promise<{ ok: true; state: S } | { ok: false; answer: A }>;
  /**
   * The write. It calls `gate.admit()` right before it begins and gives its own outcome (the channel reports it); when
   * `admit` said no it writes nothing and gives null (the module returns what the channel said instead).
   */
  apply(state: S, gate: WriteGate): Promise<O | null>;
}

/** What follows once the write is allowed to start: how it is gated, tracked and reported by this entrance. */
export interface Commit<O, T> {
  /** The entrance's last check before writing: null lets it write, anything else is the final result. */
  admit(): T | null;
  /** The job exists (see {@link WriteGate.submitted}). Absent when this entrance has nothing to say about it. */
  submitted?: (jobId: string) => void;
  /** The write itself, as the entrance counts work that is under way (the Copilot's Stop waits for it). */
  track<X>(work: Promise<X>): Promise<X>;
  /** The write ended: report it (record, journal, settle) and return the entrance's result. */
  finished(outcome: O): T | Promise<T>;
  /** The write or the check after the click threw: report it. The module rethrows afterwards. */
  failed(error: unknown): void;
}

/** The commit of a call that asked: it can also be refused after the click. */
export interface CardCommit<A, O, T> extends Commit<O, T> {
  /** The answer after the click: the card was not what is there any more. */
  refused(answer: A): T | Promise<T>;
}

export interface ConfirmationChannel<S, C, A, O, T> {
  /** Before the card is read, once one is known to be needed (the CLI without a workbench): a result, or null. */
  preflight?(label: string | undefined): T | null;
  /** The answer of `screen` or `describe`, in this entrance's shape. */
  answer(answer: A): T | Promise<T>;
  /** Show the card and wait for the person. Not approved: the result says what was not done. */
  ask(
    card: C,
    state: S
  ): Promise<{ approved: true; commit: CardCommit<A, O, T> } | { approved: false; result: T }>;
  /** The commit of a call that needs no card. */
  direct(state: S): Commit<O, T>;
}

export async function runConfirmed<S, C, A, O, T>(
  operation: ConfirmedOperation<S, C, A, O>,
  channel: ConfirmationChannel<S, C, A, O, T>
): Promise<T> {
  const screened = await operation.screen();
  if (screened.kind === "answer") return channel.answer(screened.answer);
  let state: S;
  let commit: Commit<O, T>;
  let card: CardCommit<A, O, T> | null = null;
  if (screened.kind === "direct") {
    state = screened.state;
    commit = channel.direct(state);
  } else {
    const early = channel.preflight?.(screened.label) ?? null;
    if (early !== null) return early;
    const described = await screened.describe();
    if (!described.ok) return channel.answer(described.answer);
    const answer = await channel.ask(described.card, described.state);
    if (!answer.approved) return answer.result;
    state = described.state;
    commit = answer.commit;
    card = answer.commit;
  }
  const stopped: { result: T | null } = { result: null };
  let admitted = false;
  const gate: WriteGate = {
    admit: () => {
      admitted = true;
      stopped.result = commit.admit();
      return stopped.result === null;
    },
    ...(commit.submitted ? { submitted: commit.submitted } : {}),
  };
  let outcome: O | null;
  try {
    if (card) {
      // Approved: the click is the commit. Whatever happens next is reported to the entrance.
      const again = (await operation.recheck?.(state)) ?? { ok: true as const, state };
      if (!again.ok) return await card.refused(again.answer);
      state = again.state;
    }
    outcome = await commit.track(operation.apply(state, gate));
  } catch (error) {
    commit.failed(error);
    throw error;
  }
  if (stopped.result !== null) return stopped.result;
  // Only a refused `admit` may give no outcome.
  if (outcome === null) throw new Error("apply gave no outcome although admit allowed the write");
  // The entrance's last check comes before any write: an apply that never asked has skipped it.
  if (!admitted) throw new Error("apply wrote without calling gate.admit()");
  return commit.finished(outcome);
}
