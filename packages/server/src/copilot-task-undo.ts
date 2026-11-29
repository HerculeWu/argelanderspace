/**
 * The undo of a task delete a Copilot tool made, and the note that tells the model what the undo did.
 *
 * Interface (what the host calls): `registerUndo` (a tool deleted a task), `undo` and `undoTaskDelete` (the Copilot
 * panel's and the Plan page's undo). The in-memory undo window itself is the {@link TaskUndoRegistry} the host owns and
 * shares with the tool registry and the Plan page; this module is given it.
 *
 * The host provides the effects through {@link TaskUndoHostCallbacks}; the conversation is reached through the host's
 * own `Loaded` record, of which this module only appends the model-visible note.
 *
 * Order rule this module keeps: an undo outcome is told to the model through a custom message entry, best effort. A
 * failure to write it never changes or hides the undo's own outcome.
 */
import { subsessionOfCall } from "@argelanderspace/contracts";

import type { PlanOpDeps, RemovedTask } from "./plans-actions.js";
import type { TaskUndoRegistry, UndoResult } from "./plans-undo.js";

/** The custom message type that tells the model what the user's undo did. */
export const UNDO_NOTE_TYPE = "argelander.undo.v1";

/** What this module needs of a conversation held by the host (the host's `Loaded` satisfies it). */
export interface UndoSubject {
  manager: {
    appendCustomMessageEntry(customType: string, content: string, display: boolean): unknown;
  };
}

/** The effects the host provides. Each is called afresh every time, so the host may replace what they reach. */
export interface TaskUndoHostCallbacks<L extends UndoSubject> {
  /** Save the conversation's history as it is now; throws when it cannot be saved. */
  flush(loaded: L): void;
  /** Throws when the storage directories are not safe to write to. */
  guard(): void;
  /**
   * The host's error for a failure of an undo. Errors this module raised through `refuse` inside the same try also
   * come through here: the host must return a refusal of this module unchanged.
   */
  failure(error: unknown): Error;
  /** The host's error for a refusal of this module. */
  refuse(code: "stale" | "not_found"): Error;
  /** Whether a published view of this id exists. */
  hasView(viewId: string): boolean;
  /** The saved conversation of this id. */
  get(conversationId: string): Promise<L>;
  /** The Plan operations, or undefined when the host has no workbench. */
  plans(): PlanOpDeps | undefined;
}

export class TaskDeleteUndo<L extends UndoSubject> {
  constructor(
    private readonly host: TaskUndoHostCallbacks<L>,
    private readonly taskUndo: TaskUndoRegistry
  ) {}

  /** A tool deleted a task: open its undo window. Returns when the window closes (ISO time). */
  registerUndo(
    conversationId: string,
    toolCallId: string,
    planId: string,
    removed: RemovedTask
  ): string {
    const entry = this.taskUndo.register({
      planId,
      taskId: String(removed.raw.id),
      title: String(removed.raw.title ?? ""),
      removed,
      source: { conversationId, toolCallId },
    });
    return new Date(entry.until).toISOString();
  }

  /**
   * Tell the model, through the saved conversation, what the user's undo did. Written as a model-visible custom
   * message so the next step knows the task is back (or that it could not be restored). Best effort: the undo
   * itself is already committed or refused by then.
   */
  private noteUndo(loaded: L, toolCallId: string, result: "restored" | "failed", why?: string) {
    try {
      this.host.guard();
      // A delete a sub-session made carries a scoped call id the model never saw: it is told which delete in words instead.
      const inSubsession = subsessionOfCall(toolCallId) !== null;
      const thisDelete = inSubsession ? "the task delete the sub-session made" : "this task delete";
      loaded.manager.appendCustomMessageEntry(
        UNDO_NOTE_TYPE,
        JSON.stringify({
          version: 1,
          ...(inSubsession ? { inSubsession: true } : { toolCallId }),
          undo: result,
          ...(why ? { reason: why } : {}),
          note:
            result === "restored"
              ? `The user undid ${thisDelete}: the task is back at its original position. Read the plans before further edits.`
              : `The user tried to undo ${thisDelete} but it could not be restored; the task stays deleted.`,
        }),
        false
      );
      this.host.flush(loaded);
    } catch {
      /* the undo outcome stands; the next read of the plans shows the truth */
    }
  }

  /** Undo of a task delete, inside its window, through the one undo the Copilot tool and the Plan page share. */
  async undo(
    id: string,
    toolCallId: string,
    viewId: string
  ): Promise<{ status: "ok" | "noop"; rev: number }> {
    const loaded = await this.host.get(id);
    if (!this.host.hasView(viewId)) throw this.host.refuse("stale");
    const plans = this.host.plans();
    if (!plans) {
      this.noteUndo(loaded, toolCallId, "failed", "not_found");
      throw this.host.refuse("not_found");
    }
    try {
      const outcome = await this.taskUndo.undo(plans, { conversationId: id, toolCallId });
      if (!outcome.ok) {
        this.noteUndo(
          loaded,
          toolCallId,
          "failed",
          outcome.status === "expired" ? "window_closed" : outcome.status
        );
        throw this.host.refuse(outcome.status === "not_found" ? "not_found" : "stale");
      }
      // "noop": another surface (the Plan page, the Copilot's own tool) already put it back and said so: no second note.
      if (outcome.status === "ok") this.noteUndo(loaded, toolCallId, "restored");
      return { status: outcome.status, rev: outcome.rev };
    } catch (error) {
      throw this.host.failure(error);
    }
  }

  /**
   * The Plan page's undo snackbar for a task the Copilot deleted: the same registry and restore as the tool and the
   * panel. When the delete came from a conversation, that conversation's model is told what the undo did.
   */
  async undoTaskDelete(entryId: string): Promise<UndoResult> {
    const plans = this.host.plans();
    if (!plans) return { ok: false, status: "not_found", detail: "the plans are not available" };
    const entry = this.taskUndo.find({ id: entryId });
    const outcome = await this.taskUndo.undo(plans, { id: entryId });
    if (entry?.source) {
      try {
        const loaded = await this.host.get(entry.source.conversationId);
        if (outcome.ok) {
          if (outcome.status === "ok") this.noteUndo(loaded, entry.source.toolCallId, "restored");
        } else
          this.noteUndo(
            loaded,
            entry.source.toolCallId,
            "failed",
            outcome.status === "expired" ? "window_closed" : outcome.status
          );
      } catch {
        /* the undo outcome stands; the conversation may be gone */
      }
    }
    return outcome;
  }
}
