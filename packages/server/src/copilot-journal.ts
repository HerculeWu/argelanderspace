/**
 * The operation journal: what a conversation remembers about the writes its tools made.
 *
 * Interface (what the host calls): `port` (the journal one tool run writes through) and `entries` (the read side: the
 * host's snapshot, resume text and orphan settling read the journal only through it).
 *
 * The journal is custom entries in the conversation's session history: "begin" is saved before the write may run,
 * "submitted" is best effort, "done" is appended and flushed. The host provides the two effects through
 * {@link JournalHostCallbacks}; the conversation is reached through the host's own `Loaded` record, of which this
 * module reads the history entries and appends custom entries, nothing else.
 *
 * Order rules this module keeps (each is explained where it is enforced):
 *  1. `begin` saves the record before the write runs; a refusal leaves no entry behind.
 *  2. `submitted` is best effort; `done` appends, then flushes, and a failed flush is swallowed.
 */

import {
  OPERATION_JOURNAL_TYPE,
  type OperationJournal,
  subsessionCallId,
} from "@argelanderspace/contracts";
import type { KnownOperation, OperationJournalPort } from "./copilot-tool-kit.js";

/** What this module needs of a conversation held by the host (the host's `Loaded` satisfies it). */
export interface JournalSubject {
  manager: {
    getEntries(): ReadonlyArray<{ type: string; customType?: string; data?: unknown }>;
    appendCustomEntry(customType: string, data?: unknown): unknown;
  };
}

/** The effects the host provides. Each is called afresh every time, so the host may replace what they reach. */
export interface JournalHostCallbacks<L extends JournalSubject> {
  /** Append a custom entry so it is on disk before it exists in memory; throws when it cannot be saved. */
  durableAppend(loaded: L, customType: string, data: unknown): void;
  /** Save the conversation's history as it is now; throws when it cannot be saved. */
  flush(loaded: L): void;
}

export class OperationJournalLog<L extends JournalSubject> {
  constructor(private readonly host: JournalHostCallbacks<L>) {}

  /** The journal records saved in this conversation's history, oldest first. */
  entries(loaded: L): OperationJournal[] {
    return loaded.manager
      .getEntries()
      .filter((entry) => entry.type === "custom" && entry.customType === OPERATION_JOURNAL_TYPE)
      .map((entry) => entry.data as OperationJournal);
  }

  /**
   * The journal one run's tools write through. A sub-session's calls (`sub` given) are written into the same journal,
   * marked with its id, and their tool call ids scoped by it: they cannot be taken for the conversation's own calls.
   */
  port(loaded: L, runId: string, sub?: { id: string }): OperationJournalPort {
    return {
      lookup: (operationId): KnownOperation | null => {
        const list = this.entries(loaded).filter((entry) => entry.operationId === operationId);
        const done = list.find((entry) => entry.phase === "done");
        if (done?.result)
          return {
            state: "done",
            hash: done.hash,
            payload: done.result.payload,
            operation: done.result.operation,
          };
        const begin = list.find((entry) => entry.phase === "begin");
        const jobId = [...list]
          .reverse()
          .map((entry) => entry.object?.jobId)
          .find((id) => !!id);
        const sendId = list.map((entry) => entry.object?.sendId).find((id) => !!id);
        return begin
          ? {
              state: "begun",
              hash: begin.hash,
              ...(jobId ? { jobId } : {}),
              ...(sendId ? { sendId } : {}),
            }
          : null;
      },
      begin: (entry) => {
        // The write may only run once the record that explains it is on disk; a refusal leaves no begin behind.
        this.host.durableAppend(loaded, OPERATION_JOURNAL_TYPE, {
          version: 1,
          phase: "begin",
          runId,
          ...(sub ? { subsession: sub.id } : {}),
          ...entry,
          ...(sub ? { toolCallId: subsessionCallId(sub.id, entry.toolCallId) } : {}),
        } satisfies OperationJournal);
      },
      submitted: (operationId, jobId) => {
        const begin = this.entries(loaded).find(
          (entry) => entry.operationId === operationId && entry.phase === "begin"
        );
        if (!begin) return;
        try {
          this.host.durableAppend(loaded, OPERATION_JOURNAL_TYPE, {
            ...begin,
            phase: "submitted",
            object: { ...begin.object, jobId },
          } satisfies OperationJournal);
        } catch {
          /* the job exists in the Job table either way; read_jobs still finds it */
        }
      },
      done: (operationId, payload, operation) => {
        const begin = this.entries(loaded).find(
          (entry) => entry.operationId === operationId && entry.phase === "begin"
        );
        if (!begin) return;
        loaded.manager.appendCustomEntry(OPERATION_JOURNAL_TYPE, {
          ...begin,
          phase: "done",
          result: { payload, operation },
        } satisfies OperationJournal);
        try {
          this.host.flush(loaded);
        } catch {
          /* the next model request refuses to start on a broken record; the write already has its result */
        }
      },
    };
  }
}

/**
 * The writes a set of journal records shows, one line each, in the words of the resume request: those with a recorded
 * result (and its status), and those that began without one (unknown: they may or may not have been applied).
 */
export function journalWrites(entries: readonly OperationJournal[]): {
  done: string[];
  unknown: string[];
} {
  const jobOf = (entry: OperationJournal) =>
    entries.find(
      (other) =>
        other.operationId === entry.operationId &&
        other.phase === "submitted" &&
        other.object?.jobId
    )?.object?.jobId;
  const label = (entry: OperationJournal) =>
    [
      entry.action,
      entry.object?.planId,
      entry.object?.taskId,
      entry.object?.workId,
      entry.object?.manuscriptId,
      jobOf(entry) ? `(job ${jobOf(entry)})` : undefined,
      entry.object?.summary,
    ]
      .filter(Boolean)
      .join(" ");
  return {
    done: entries
      .filter((entry) => entry.phase === "done" && entry.result)
      .map((entry) => `- ${label(entry)}: ${entry.result?.operation.status}`),
    unknown: entries
      .filter(
        (entry) =>
          entry.phase === "begin" &&
          !entries.some(
            (other) => other.operationId === entry.operationId && other.phase === "done"
          )
      )
      .map((entry) => `- ${label(entry)} (operationId ${entry.operationId})`),
  };
}
