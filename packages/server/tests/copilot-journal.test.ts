/**
 * The operation journal, tested on the OperationJournalLog interface alone (architecture-deepening-2 ticket 04): a fake
 * conversation, fake host callbacks, no CopilotHost. The routes' answers are tested in copilot-confirmation.test.ts.
 */
import {
  type CopilotOperation,
  OPERATION_JOURNAL_TYPE,
  type OperationJournal,
} from "@argelanderspace/contracts";
import { describe, expect, it } from "vitest";
import { type JournalSubject, OperationJournalLog } from "../src/copilot-journal.js";

type Entry = { type: string; customType?: string; data?: unknown };
interface FakeLoaded extends JournalSubject {
  entries: Entry[];
}

const operation = { status: "applied" } as unknown as CopilotOperation;
const begin = (operationId = "op-1") => ({
  operationId,
  toolCallId: "call-1",
  action: "create_task",
  hash: "h1",
});

function harness() {
  const log: string[] = [];
  const entries: Entry[] = [];
  const loaded: FakeLoaded = {
    entries,
    manager: {
      getEntries: () => entries,
      appendCustomEntry: (customType, data) => {
        entries.push({ type: "custom", customType, data });
        log.push(`append:${customType}`);
      },
    },
  };
  const control = { failDurable: false, failFlush: false };
  const journal = new OperationJournalLog<FakeLoaded>({
    durableAppend: (target, customType, data) => {
      log.push(`durable:${(data as OperationJournal).phase}`);
      if (control.failDurable) throw new Error("disk");
      target.entries.push({ type: "custom", customType, data });
    },
    flush: () => {
      log.push("flush");
      if (control.failFlush) throw new Error("disk");
    },
  });
  return { journal, loaded, log, control };
}
const bytes = (entry: Entry | undefined) => JSON.stringify(entry?.data);

describe("a sub-session's calls (sci-skills-alignment ticket 10)", () => {
  const SUB = "44444444-4444-4444-8444-444444444444";
  it("are written into the same journal, marked by the sub-session and with the call id it scopes; the conversation's own are not", () => {
    const h = harness();
    h.journal.port(h.loaded, "run-1", { id: SUB }).begin(begin("op-sub"));
    h.journal.port(h.loaded, "run-1").begin(begin("op-main"));
    const [sub, main] = h.journal.entries(h.loaded);
    expect(sub).toMatchObject({
      phase: "begin",
      runId: "run-1",
      subsession: SUB,
      toolCallId: `sub:${SUB}:call-1`,
    });
    expect(main).not.toHaveProperty("subsession");
    expect(main?.toolCallId).toBe("call-1");
  });

  it("keep the mark through their result", () => {
    const h = harness();
    const port = h.journal.port(h.loaded, "run-1", { id: SUB });
    port.begin(begin("op-sub"));
    port.done("op-sub", { ok: true }, operation);
    const done = h.journal.entries(h.loaded).find((entry) => entry.phase === "done");
    expect(done).toMatchObject({ subsession: SUB, toolCallId: `sub:${SUB}:call-1` });
    expect(port.lookup("op-sub")).toMatchObject({ state: "done" });
  });
});

describe("journal", () => {
  it("begin is saved durably before it returns, and a failed save leaves no entry and throws", () => {
    const h = harness();
    const port = h.journal.port(h.loaded, "run-1");
    h.control.failDurable = true;
    expect(() => port.begin(begin())).toThrow("disk");
    expect(h.loaded.entries).toHaveLength(0);
    expect(port.lookup("op-1")).toBeNull();
    h.control.failDurable = false;
    port.begin(begin());
    expect(h.loaded.entries[0]?.customType).toBe(OPERATION_JOURNAL_TYPE);
    expect(bytes(h.loaded.entries[0])).toBe(
      '{"version":1,"phase":"begin","runId":"run-1","operationId":"op-1","toolCallId":"call-1","action":"create_task","hash":"h1"}'
    );
    expect(port.lookup("op-1")).toEqual({ state: "begun", hash: "h1" });
  });

  it("submitted writes a durable copy of begin with the job id; a failed save is swallowed; no begin writes nothing", () => {
    const h = harness();
    const port = h.journal.port(h.loaded, "run-1");
    port.submitted?.("op-1", "job-1");
    expect(h.log).toEqual([]);
    port.begin(begin());
    port.submitted?.("op-1", "job-1");
    expect(bytes(h.loaded.entries[1])).toBe(
      '{"version":1,"phase":"submitted","runId":"run-1","operationId":"op-1","toolCallId":"call-1","action":"create_task","hash":"h1","object":{"jobId":"job-1"}}'
    );
    expect(port.lookup("op-1")).toMatchObject({ state: "begun", jobId: "job-1" });
    h.control.failDurable = true;
    expect(() => port.submitted?.("op-1", "job-2")).not.toThrow();
    expect(h.loaded.entries).toHaveLength(2);
  });

  it("done appends the result in memory, then flushes; a failed flush is swallowed and the result stays known", () => {
    const h = harness();
    const port = h.journal.port(h.loaded, "run-1");
    port.begin(begin());
    h.log.length = 0;
    h.control.failFlush = true;
    expect(() => port.done("op-1", { ok: true }, operation)).not.toThrow();
    expect(h.log).toEqual([`append:${OPERATION_JOURNAL_TYPE}`, "flush"]);
    expect(bytes(h.loaded.entries[1])).toBe(
      '{"version":1,"phase":"done","runId":"run-1","operationId":"op-1","toolCallId":"call-1","action":"create_task","hash":"h1","result":{"payload":{"ok":true},"operation":{"status":"applied"}}}'
    );
    expect(port.lookup("op-1")).toMatchObject({ state: "done", payload: { ok: true } });
  });

  it("done without a begin writes nothing", () => {
    const h = harness();
    h.journal.port(h.loaded, "run-1").done("op-9", {}, operation);
    expect(h.log).toEqual([]);
  });

  it("entries returns only journal records, oldest first", () => {
    const h = harness();
    h.loaded.entries.push({ type: "message" }, { type: "custom", customType: "other", data: {} });
    h.journal.port(h.loaded, "run-1").begin(begin());
    expect(h.journal.entries(h.loaded).map((entry) => entry.phase)).toEqual(["begin"]);
  });
});
