/**
 * The life of a human confirmation card: asked by a tool, shown to the real user, answered or ended, and explained
 * afterwards by the saved record.
 *
 * Interface (what the host calls): `port` (the one thing a tool can ask), `decide` and `revalidate` (the real UI and the
 * change notifications), `expireRun` / `expireAll` (Stop and shutdown), and the read side `shown`, `state`, `entries`.
 * Waiting cards live in memory only; what survives a restart is the request / resolution custom entries in the session
 * history, from which `state` infers what became of a card.
 *
 * The host provides the effects through {@link ConfirmationHostCallbacks}: saving a history entry, saving the conversation
 * record, announcing a change, whether a view exists. The conversation (`record.run`, `fileAllow`, the history entries)
 * is reached through the host's own `Loaded` record. This module reads `record.run.status` and replaces `record` in one
 * place only, `setWaiting` (the running <-> waiting-for-user transitions); it writes `fileAllow` only in `decide`, and
 * reads the history entries for `entries` / `state`. The run state machine's other transitions stay with the host.
 *
 * Order rules this module keeps (each is explained where it is enforced):
 *  1. A card is saved to the history before it is registered and shown; a failed save shows nothing.
 *  2. A decision is saved before the tool hears it; a failed save leaves the card pending.
 *  3. A remembered allowance is set before the tool hears the answer.
 *  4. Settling: remove from the map, remember the outcome, resolve the tool, move the run on, announce.
 *  5. `decide` checks the card is still the same card after every await.
 */

import { randomUUID } from "node:crypto";
import type {
  Conversation,
  CopilotConfirmation,
  CopilotConfirmationDecision,
  FileToolAllowClass,
  OperationConfirmation,
} from "@argelanderspace/contracts";
import {
  CopilotConfirmationSchema,
  OPERATION_CONFIRMATION_TYPE,
  subsessionCallId,
} from "@argelanderspace/contracts";
import {
  type ConfirmationKind,
  type ConfirmationKinds,
  type ConfirmationTrigger,
  confirmationCard,
  confirmationRecord,
} from "./copilot-confirmations/index.js";
import type { ConfirmationOutcome, ConfirmationPort } from "./copilot-tool-kit.js";

/** What this module needs of a conversation held by the host (the host's `Loaded` satisfies it). */
export interface ConfirmationSubject {
  /**
   * Read: `run.status`. Replaced only by `setWaiting`, for the two transitions running -> waiting-for-user (a card is
   * shown) and waiting-for-user -> running (the run's last card is settled); every other change is the host's.
   */
  record: Conversation;
  manager: {
    getEntries(): ReadonlyArray<{ type: string; customType?: string; data?: unknown }>;
  };
  /** "Allow for this session" of the file and command tools: set only here, by the real click. */
  fileAllow: Record<FileToolAllowClass, boolean>;
}
/** What this module needs of a run (the host's `RunState` satisfies it). */
export interface ConfirmationRun {
  runId: string;
  stopRequested: boolean;
  /** The view that receives navigation: the only one allowed to decide a card bound to it. */
  navViewId: string;
}
/** The refusals this module raises; the host builds them as its own error type. */
export type ConfirmationRefusal = "stale" | "not_found" | "invalid_input" | "unreadable";

/** The effects the host provides. Each is called afresh every time, so the host may replace what they reach. */
export interface ConfirmationHostCallbacks<L extends ConfirmationSubject> {
  /** Append a custom entry so it is on disk before it exists in memory; throws when it cannot be saved. */
  durableAppend(loaded: L, customType: string, data: unknown): void;
  /** Save the conversation record. */
  save(record: Conversation): void;
  /** Tell the subscribed views the conversation changed. */
  emit(loaded: L): void;
  /** The host's error for a storage-side failure of the save above. */
  failure(error: unknown): Error;
  /** The host's error for a refusal of this module. */
  refuse(code: ConfirmationRefusal): Error;
  /** Whether a published view of this id exists. */
  hasView(viewId: string): boolean;
  /** Whether the host has been closed. */
  isClosed(): boolean;
  /** The confirmation kinds as they are now (they are rebuilt when the workbench is attached). */
  kinds(): ConfirmationKinds;
  /** Whether the operation journal holds an entry for this tool call: the write began. */
  journaled(loaded: L, toolCallId: string): boolean;
}

interface PendingConfirmation<L> {
  confirmation: CopilotConfirmation;
  loaded: L;
  state: ConfirmationRun;
  resolve: (outcome: ConfirmationOutcome) => void;
}

export class ConfirmationLifecycle<L extends ConfirmationSubject> {
  /**
   * Cards waiting for the real user. In memory only: a restart revives none of them.
   * Private, but tests/copilot-confirmation.test.ts (the crash-window test) reaches this name by cast.
   */
  private readonly cards = new Map<string, PendingConfirmation<L>>();
  /** What each confirmation ended as in this process, so a repeated click gets the same answer. */
  private readonly settled = new Map<string, "approved" | "declined" | "expired">();

  constructor(private readonly host: ConfirmationHostCallbacks<L>) {}

  /** The cards of one conversation that wait for the user now. */
  shown(loaded: L): CopilotConfirmation[] {
    return [...this.cards.values()]
      .filter((pending) => pending.loaded === loaded)
      .map((pending) => pending.confirmation);
  }

  /** The confirmation records (requested / resolved) saved in this conversation's history, oldest first. */
  entries(loaded: L): OperationConfirmation[] {
    return loaded.manager
      .getEntries()
      .filter(
        (entry) => entry.type === "custom" && entry.customType === OPERATION_CONFIRMATION_TYPE
      )
      .map((entry) => entry.data as OperationConfirmation);
  }
  private pendingFor(loaded: L, toolCallId: string) {
    return [...this.cards.values()].find(
      (pending) => pending.loaded === loaded && pending.confirmation.toolCallId === toolCallId
    );
  }
  /**
   * What the saved record proves about a tool call that has no result. A confirmation that is not pending in
   * THIS process and never reached a write is expired: the user can no longer act on it, nothing was deleted.
   */
  state(loaded: L, toolCallId: string): "pending" | "declined" | "expired" | null {
    const entries = this.entries(loaded).filter((entry) => entry.toolCallId === toolCallId);
    if (!entries.length) return null;
    if (this.pendingFor(loaded, toolCallId)) return "pending";
    // What the saved record says the user decided wins over "expired".
    if (entries.some((entry) => entry.phase === "resolved" && entry.outcome === "declined"))
      return "declined";
    const began = this.host.journaled(loaded, toolCallId);
    return began ? null : "expired";
  }

  /**
   * The port the `plan` tool asks. The tool gets only the user's decision back; it holds no id and no way to answer.
   * A sub-session's port (`sub` given) is the same port of the same run: its cards are the conversation's cards, shown to
   * the real user, ended by the same Stop, and marked with the sub-session they come from; the call ids they carry are
   * scoped by it.
   */
  port(loaded: L, state: ConfirmationRun, sub?: { id: string }): ConfirmationPort {
    return {
      request: (asked) => {
        if (state.stopRequested || this.host.isClosed())
          return Promise.resolve({ outcome: "expired", reason: "stopped" } as const);
        const entry = sub
          ? { ...asked, toolCallId: subsessionCallId(sub.id, asked.toolCallId) }
          : asked;
        const kind = this.kindOf(entry.action);
        // Made in memory only: the card is registered and shown after its record is saved.
        const confirmation = {
          ...confirmationCard(kind, randomUUID(), state.runId, entry),
          ...(sub ? { subsession: sub.id } : {}),
        } as CopilotConfirmation;
        // A card that does not fit its own schema is never saved or shown (the port throws, and the tool answers a system error
        // with nothing written): the page parses the conversation's cards by it.
        const fits = CopilotConfirmationSchema.safeParse(confirmation);
        if (!fits.success)
          throw new Error(
            `the confirmation card does not fit its schema (${fits.error.issues
              .slice(0, 3)
              .map((issue) => `${issue.path.join(".") || "card"}: ${issue.message}`)
              .join("; ")})`
          );
        // Saved before the card exists: whatever the user sees can be explained by the record after a restart.
        this.host.durableAppend(
          loaded,
          OPERATION_CONFIRMATION_TYPE,
          confirmationRecord(kind, confirmation, "requested")
        );
        return new Promise<ConfirmationOutcome>((resolve) => {
          this.cards.set(confirmation.id, {
            confirmation,
            loaded,
            state,
            resolve,
          });
          try {
            this.setWaiting(loaded, state, true);
          } catch {
            /* the waiting state stays in memory; a restart sees an interrupted run either way */
          }
          this.host.emit(loaded);
        });
      },
    };
  }
  /** Moves the run to/from waiting-for-user. A Stop that already moved it on is never overwritten. */
  private setWaiting(loaded: L, state: ConfirmationRun, waiting: boolean): void {
    const status = loaded.record.run?.status;
    const stillPending = [...this.cards.values()].some((pending) => pending.state === state);
    if (waiting) {
      if (status !== "running") return;
    } else if (status !== "waiting-for-user" || stillPending) return;
    loaded.record = {
      ...loaded.record,
      run: { id: state.runId, status: waiting ? "waiting-for-user" : "running", error: null },
    };
    this.host.save(loaded.record);
  }
  private settle(id: string, result: ConfirmationOutcome): void {
    const pending = this.cards.get(id);
    if (!pending) return;
    this.cards.delete(id);
    // Bounded: only a repeated click shortly after the decision needs the answer.
    if (this.settled.size >= 200) this.settled.delete(this.settled.keys().next().value as string);
    this.settled.set(
      id,
      result.outcome === "approved"
        ? "approved"
        : result.outcome === "declined"
          ? "declined"
          : "expired"
    );
    pending.resolve(result);
    try {
      this.setWaiting(pending.loaded, pending.state, false);
    } catch {
      /* in-memory state is already right; the next save retries */
    }
    this.host.emit(pending.loaded);
  }
  /** Private, but tests/copilot-confirmation.test.ts (the crash-window test) reaches this name by cast. */
  private recordResolution(
    pending: { loaded: L; confirmation: CopilotConfirmation },
    outcome: "approved" | "declined" | "expired"
  ): void {
    const { confirmation } = pending;
    this.host.durableAppend(
      pending.loaded,
      OPERATION_CONFIRMATION_TYPE,
      confirmationRecord(this.kindOf(confirmation.action), confirmation, "resolved", outcome)
    );
  }
  private expire(
    match: (pending: PendingConfirmation<L>) => boolean,
    reason: "stale" | "stopped" | "closed"
  ): void {
    for (const [id, pending] of [...this.cards])
      if (match(pending)) {
        try {
          this.recordResolution(pending, "expired");
        } catch {
          /* the record still shows the request as unresolved, which reads as expired */
        }
        this.settle(id, { outcome: "expired", reason });
      }
  }
  /** Stop: the cards of this run end as expired (stopped). */
  expireRun(state: ConfirmationRun): void {
    this.expire((pending) => pending.state === state, "stopped");
  }
  /** Shutdown: every card ends as expired (closed). */
  expireAll(): void {
    this.expire(() => true, "closed");
  }
  /** The kind of one action, as the host uses it (each kind is typed by its own action). */
  private kindOf(action: ConfirmationKind["action"]): ConfirmationKind {
    return this.host.kinds()[action] as ConfirmationKind;
  }
  /**
   * A change notification (plans, Writer, or a library/Doc/annotation change) may make a pending card obsolete: each
   * kind it concerns is checked again, and only a value that really changed ends a card. A system error leaves it
   * pending: it is reported at the click, never as a change. Click time is still the authority.
   */
  async revalidate(trigger: ConfirmationTrigger): Promise<void> {
    for (const pending of [...this.cards.values()]) {
      const kind = this.kindOf(pending.confirmation.action);
      if (kind.revalidateOn !== trigger) continue;
      const check = await kind.check(pending.confirmation);
      if (check === "changed" && this.cards.get(pending.confirmation.id) === pending)
        this.expire((item) => item === pending, "stale");
    }
  }
  /**
   * The real UI's answer. It must come from a published view, repeat the object and version the card
   * showed, and arrive while that version is still current; anything else is refused without effect.
   */
  async decide(
    id: string,
    body: CopilotConfirmationDecision
  ): Promise<{ status: "approved" | "declined" }> {
    if (!this.host.hasView(body.viewId)) throw this.host.refuse("stale");
    const pending = this.cards.get(id);
    const wanted = body.decision === "approve" ? "approved" : "declined";
    if (!pending) {
      const settled = this.settled.get(id);
      if (settled === wanted) return { status: wanted };
      throw this.host.refuse(settled ? "stale" : "not_found");
    }
    const { confirmation } = pending;
    const kind = this.kindOf(confirmation.action);
    // A Doc or manuscript delete can take the open object away from the bound view and the leave guard (unsaved
    // drafts) is asked by the clicking tab about ITS object: only the view this run is bound to may decide it (the
    // rule of ticket 12).
    if (kind.boundToNavView && body.viewId !== pending.state.navViewId)
      throw this.host.refuse("stale");
    if (
      confirmation.action !== body.action ||
      confirmation.object.id !== body.objectId ||
      confirmation.baseRev !== body.baseRev
    )
      throw this.host.refuse("stale");
    // "Allow for this session" exists for the file and command cards only, and only goes with an approval.
    if (body.remember && (!kind.remembers || wanted !== "approved"))
      throw this.host.refuse("invalid_input");
    if (wanted === "approved") {
      const check = await kind.check(confirmation);
      // The check awaited: another decision, a Stop or a recheck may have settled this card meanwhile. Never append a
      // second resolution; the approving tab is answered by what the card ended as (same answer as a repeated click).
      if (this.cards.get(id) !== pending) {
        const settled = this.settled.get(id);
        if (settled === wanted) return { status: wanted };
        throw this.host.refuse("stale");
      }
      if (typeof check === "object") {
        // not a change: the real reason goes to the user (the click) and to the model (the tool result)
        try {
          this.recordResolution(pending, "expired");
        } catch {
          /* the record still shows the request as unresolved, which reads as expired */
        }
        this.settle(id, { outcome: "expired", reason: "error", detail: check.error });
        throw this.host.refuse("unreadable");
      }
      if (check === "changed") {
        this.expire((item) => item === pending, "stale");
        throw this.host.refuse("stale");
      }
    }
    // The check above may have awaited: another decision, a Stop or a change may have settled it meanwhile.
    if (this.cards.get(id) !== pending) throw this.host.refuse("stale");
    // The decision is saved before the tool hears it; if that fails the request stays pending.
    try {
      this.recordResolution(pending, wanted);
    } catch (error) {
      throw this.host.failure(error);
    }
    // The standing allowance is set here, by the click, before the tool hears the answer; the tool can only read it.
    if (body.remember && kind.remembers) pending.loaded.fileAllow[kind.remembers] = true;
    this.settle(
      id,
      wanted === "approved" && body.remember
        ? { outcome: "approved", remember: true }
        : { outcome: wanted }
    );
    return { status: wanted };
  }
}
