/**
 * The undo of a task delete, tested on the TaskDeleteUndo interface alone (architecture-deepening-2 ticket 04): a fake
 * conversation, fake host callbacks, no CopilotHost. Plans use a real temp plans.json where an undo really restores a
 * task. The routes' answers are tested in copilot-confirmation.test.ts.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TASK_UNDO_WINDOW_MS } from "@argelanderspace/contracts";
import { plansPath } from "@argelanderspace/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskDeleteUndo, UNDO_NOTE_TYPE, type UndoSubject } from "../src/copilot-task-undo.js";
import { AsyncLock } from "../src/lock.js";
import { applyPlanDelete, type PlanOpDeps } from "../src/plans-actions.js";
import { TaskUndoRegistry } from "../src/plans-undo.js";

type Entry = { customType: string; content: string; display: boolean };
interface FakeLoaded extends UndoSubject {
  entries: Entry[];
}
class Refused extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
class Failed extends Error {}

function harness(options: { plans?: () => PlanOpDeps | undefined } = {}) {
  const log: string[] = [];
  const entries: Entry[] = [];
  const loaded: FakeLoaded = {
    entries,
    manager: {
      appendCustomMessageEntry: (customType, content, display) => {
        entries.push({ customType, content, display });
        log.push(`message:${customType}:${display}`);
      },
    },
  };
  const control = {
    failFlush: false,
    failGuard: false,
    failGet: false,
    views: new Set(["v1"]),
    gets: [] as string[],
  };
  const taskUndo = new TaskUndoRegistry();
  const journal = new TaskDeleteUndo<FakeLoaded>(
    {
      flush: () => {
        log.push("flush");
        if (control.failFlush) throw new Error("disk");
      },
      guard: () => {
        log.push("guard");
        if (control.failGuard) throw new Error("unsafe");
      },
      failure: (error) => (error instanceof Refused ? error : new Failed(String(error))),
      refuse: (code) => new Refused(code),
      hasView: (id) => control.views.has(id),
      get: async (id) => {
        control.gets.push(id);
        if (control.failGet) throw new Error("gone");
        return loaded;
      },
      plans: options.plans ?? (() => undefined),
    },
    taskUndo
  );
  return { journal, loaded, log, control, taskUndo };
}

describe("undo", () => {
  let statusDir: string;
  let deps: PlanOpDeps;
  const SEED = {
    version: 1,
    rev: 4,
    plans: [
      {
        id: "p_aaaaaaaa",
        name: "Alpha",
        due: "2026-12-01",
        icon: "target",
        created_at: "2026-10-01T00:00:00.000Z",
        tasks: ["1", "2"].map((n) => ({
          id: `t_0000000${n}`,
          title: `Task ${n}`,
          status: "todo",
          due: "2026-11-01",
          links: [],
          focused: false,
          created_at: "2026-10-01T00:00:00.000Z",
        })),
      },
    ],
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-06T10:00:00.000Z"));
    statusDir = mkdtempSync(join(tmpdir(), "task-undo-"));
    writeFileSync(plansPath(statusDir), JSON.stringify(SEED, null, 2));
    deps = { statusDir, planLock: new AsyncLock(), onChanged: () => {}, docExists: () => true };
  });
  afterEach(() => vi.useRealTimers());

  async function deleteFirst(h: ReturnType<typeof harness>, conversationId = "c1") {
    const outcome = await applyPlanDelete(deps, {
      action: "delete_task",
      planId: "p_aaaaaaaa",
      taskId: "t_00000001",
      baseRev: 4,
    });
    if (!outcome.ok || !outcome.removed) throw new Error("delete failed");
    return h.journal.registerUndo(conversationId, "call-1", "p_aaaaaaaa", outcome.removed);
  }
  const notes = (h: ReturnType<typeof harness>) =>
    h.loaded.entries.filter((entry) => entry.customType === UNDO_NOTE_TYPE);
  const RESTORED =
    '{"version":1,"toolCallId":"call-1","undo":"restored","note":"The user undid this task delete: the task is back at its original position. Read the plans before further edits."}';
  const FAILED_WINDOW =
    '{"version":1,"toolCallId":"call-1","undo":"failed","reason":"window_closed","note":"The user tried to undo this task delete but it could not be restored; the task stays deleted."}';

  it("registerUndo opens the window and returns its closing time", async () => {
    const h = harness({ plans: () => deps });
    const until = await deleteFirst(h);
    expect(Date.parse(until)).toBe(Date.now() + TASK_UNDO_WINDOW_MS);
    expect(h.taskUndo.active()).toHaveLength(1);
  });

  it("restores inside the window, tells the model once (guard, message, flush), repeat is noop with no second note", async () => {
    const h = harness({ plans: () => deps });
    await deleteFirst(h);
    const result = await h.journal.undo("c1", "call-1", "v1");
    expect(result.status).toBe("ok");
    expect(notes(h).map((entry) => entry.content)).toEqual([RESTORED]);
    expect(notes(h)[0]?.display).toBe(false);
    expect(h.log).toEqual(["guard", `message:${UNDO_NOTE_TYPE}:false`, "flush"]);
    h.log.length = 0;
    const again = await h.journal.undo("c1", "call-1", "v1");
    expect(again.status).toBe("noop");
    expect(notes(h)).toHaveLength(1);
    expect(h.log).toEqual([]);
  });

  it("an undo of a delete the sub-session made tells the model in words, never with the scoped call id", async () => {
    const h = harness({ plans: () => deps });
    const outcome = await applyPlanDelete(deps, {
      action: "delete_task",
      planId: "p_aaaaaaaa",
      taskId: "t_00000001",
      baseRev: 4,
    });
    if (!outcome.ok || !outcome.removed) throw new Error("delete failed");
    const scoped = "sub:00000000-0000-4000-8000-0000000000bb:call-7";
    h.journal.registerUndo("c1", scoped, "p_aaaaaaaa", outcome.removed);
    await h.journal.undo("c1", scoped, "v1");
    const [note] = notes(h);
    expect(note?.content).not.toContain("sub:");
    expect(note?.content).not.toContain("call-7");
    expect(JSON.parse(note?.content ?? "{}")).toMatchObject({
      undo: "restored",
      inSubsession: true,
      note: expect.stringContaining("the task delete the sub-session made"),
    });
  });

  it("outside the window the undo is refused as stale and the model is told window_closed", async () => {
    const h = harness({ plans: () => deps });
    await deleteFirst(h);
    vi.advanceTimersByTime(TASK_UNDO_WINDOW_MS + 1000);
    await expect(h.journal.undo("c1", "call-1", "v1")).rejects.toMatchObject({ code: "stale" });
    expect(notes(h).map((entry) => entry.content)).toEqual([FAILED_WINDOW]);
  });

  it("an undo the registry does not know is refused as not_found (and the model is told)", async () => {
    const h = harness({ plans: () => deps });
    await expect(h.journal.undo("c1", "call-9", "v1")).rejects.toMatchObject({ code: "not_found" });
    expect(notes(h)).toHaveLength(1);
    expect(JSON.parse(notes(h)[0]?.content ?? "{}")).toMatchObject({
      undo: "failed",
      reason: "not_found",
    });
  });

  it("an unknown view is refused before anything is written; no workbench is not_found with a note", async () => {
    const h = harness();
    await expect(h.journal.undo("c1", "call-1", "nope")).rejects.toMatchObject({ code: "stale" });
    expect(h.log).toEqual([]);
    await expect(h.journal.undo("c1", "call-1", "v1")).rejects.toMatchObject({ code: "not_found" });
    expect(JSON.parse(notes(h)[0]?.content ?? "{}")).toMatchObject({ reason: "not_found" });
  });

  it("a failure to write the note is swallowed: a failed guard writes no note and the undo still returns; so does a failed flush", async () => {
    const h = harness({ plans: () => deps });
    await deleteFirst(h);
    h.control.failGuard = true;
    await expect(h.journal.undo("c1", "call-1", "v1")).resolves.toMatchObject({ status: "ok" });
    expect(h.log).toEqual(["guard"]);
    expect(notes(h)).toHaveLength(0);

    // A second delete (the task is back, delete it again), this time the flush fails after the note is appended.
    h.control.failGuard = false;
    h.control.failFlush = true;
    h.log.length = 0;
    const outcome = await applyPlanDelete(deps, {
      action: "delete_task",
      planId: "p_aaaaaaaa",
      taskId: "t_00000001",
      baseRev: 6,
    });
    if (!outcome.ok || !outcome.removed) throw new Error("delete failed");
    h.journal.registerUndo("c1", "call-2", "p_aaaaaaaa", outcome.removed);
    await expect(h.journal.undo("c1", "call-2", "v1")).resolves.toMatchObject({ status: "ok" });
    expect(h.log).toEqual(["guard", `message:${UNDO_NOTE_TYPE}:false`, "flush"]);
  });

  it("undoTaskDelete restores for the Plan page and tells the conversation that made the delete", async () => {
    const h = harness({ plans: () => deps });
    await deleteFirst(h, "c-made-it");
    const id = h.taskUndo.active()[0]?.id ?? "";
    const outcome = await h.journal.undoTaskDelete(id);
    expect(outcome).toMatchObject({ ok: true, status: "ok" });
    expect(h.control.gets).toEqual(["c-made-it"]);
    expect(notes(h).map((entry) => entry.content)).toEqual([RESTORED]);
  });

  it("undoTaskDelete swallows a conversation that no longer exists and still answers the undo", async () => {
    const h = harness({ plans: () => deps });
    await deleteFirst(h);
    const id = h.taskUndo.active()[0]?.id ?? "";
    h.control.failGet = true;
    await expect(h.journal.undoTaskDelete(id)).resolves.toMatchObject({ ok: true, status: "ok" });
    expect(notes(h)).toHaveLength(0);
  });

  it("undoTaskDelete outside the window answers expired and tells the model; without plans it answers not_found", async () => {
    const h = harness({ plans: () => deps });
    await deleteFirst(h);
    const id = h.taskUndo.active()[0]?.id ?? "";
    vi.advanceTimersByTime(TASK_UNDO_WINDOW_MS + 1000);
    expect(await h.journal.undoTaskDelete(id)).toMatchObject({ ok: false, status: "expired" });
    expect(notes(h).map((entry) => entry.content)).toEqual([FAILED_WINDOW]);
    const bare = harness();
    expect(await bare.journal.undoTaskDelete("x")).toMatchObject({
      ok: false,
      status: "not_found",
    });
  });
});
