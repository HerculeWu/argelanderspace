/**
 * Copilot `plan` tool, end to end on the real seam (copilot ticket 09): real Pi session, real HTTP routes,
 * real Plan lock/store/disk and plan.changed notification. Only the model provider is scripted.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PageContext, PlansFile } from "@argelanderspace/contracts";
import { libraryPaths, plansPath } from "@argelanderspace/core";
import { getCurrentTools } from "@earendil-works/pi-ai";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "../src/app.js";
import { JobRunner } from "../src/jobs.js";
import {
  type CopilotFixture,
  openCopilotFixture,
  type ScriptStep,
} from "./copilot-host-fixture.js";
import { makeDataDir, stubPipelines, stubSources } from "./helpers.js";

let fx: CopilotFixture;
const _choice = { provider: "openai", model: "gpt-4.1", thinking: null };

const task = (n: number, extra: object = {}) => ({
  id: `t_${n.toString(16).padStart(8, "0")}`,
  title: `Task ${n}`,
  status: "todo",
  due: "2026-12-01",
  links: [],
  focused: false,
  created_at: "2026-10-02T00:00:00.000Z",
  ...extra,
});
const plan = (id: string, name: string, tasks: object[], extra: object = {}) => ({
  id,
  name,
  due: "2026-12-31",
  icon: "target",
  created_at: "2026-10-02T00:00:00.000Z",
  tasks,
  ...extra,
});
const A = "p_0000000a";
const B = "p_0000000b";
const seed = () => ({
  version: 1,
  rev: 7,
  x_external: "keep-me",
  plans: [
    plan(A, "Alpha", [task(1, { x_task: "keep-task" }), task(2, { status: "doing" })], {
      x_plan: 1,
    }),
    plan(B, "Beta", [task(9)]),
  ],
});
const disk = () => JSON.parse(readFileSync(plansPath(fx.statusDir), "utf8"));

beforeEach(async () => {
  fx = await openCopilotFixture({ tool: "plan", plans: seed() });
});
afterEach(async () => {
  await fx.close();
});

function page(selected: string, revision = 1, viewId: string = randomUUID()): PageContext {
  const file = seed() as unknown as PlansFile;
  const shown = file.plans.find((p) => p.id === selected) ?? file.plans[0];
  return {
    version: 1,
    viewId,
    revision,
    paneId: 1,
    view: "plan",
    status: "complete",
    otherPanes: [],
    plan: {
      rev: 7,
      mode: "list",
      selectedPlanId: selected,
      saveState: "saved",
      groups: [],
      detail: null,
      plans: shown ? [shown] : [],
    },
  };
}
async function run(context: PageContext, text = "Do the plan work") {
  const id = await fx.start(context, text);
  await vi.waitFor(
    async () => {
      expect((await fx.host.snapshot(id)).conversation.run?.status).not.toBe("running");
    },
    { timeout: 8000 }
  );
  return { id, snapshot: await fx.host.snapshot(id) };
}

test("the plan tool is the only active tool and an agent edit goes to the named plan while the user moves to another page", async () => {
  const context = page(A);
  fx.script = [
    () => ({ call: { action: "read" } }),
    (ctx) => {
      // The user switched to plan B after the task started.
      void fx.request(`/views/${context.viewId}`, "PUT", { ...page(B, 2, context.viewId) });
      return {
        call: {
          action: "update_task",
          expectedRev: fx.lastResult(ctx).rev,
          planId: A,
          taskId: "t_00000001",
          status: "done",
          note: "Agent note $x_1$",
        },
      };
    },
    () => ({
      call: {
        action: "update_task",
        expectedRev: 8,
        planId: A,
        taskId: "t_00000002",
        title: "Second renamed",
      },
    }),
    (ctx) => ({ text: `Edited, rev ${fx.lastResult(ctx).rev}` }),
  ];
  const { snapshot } = await run(context);
  expect(snapshot.conversation.run?.status).toBe("completed");
  expect(getCurrentTools(fx.seen[0]?.messages ?? []).map((tool) => tool.name)).toEqual([
    "plan",
    "workspace",
    "library",
    "reader",
    "writer",
    "text",
    "argument",
    "argument_library",
    "proposal",
    "paper_graph",
    "shelf",
    "subsession",
  ]);
  // The model was told about the page change but its edits kept the original target.
  expect(JSON.stringify(fx.seen[2]?.messages)).toMatch(
    /taskContextId.*"selectedPlanId\\":\\"p_0000000b/
  );
  const file = disk();
  expect(file.rev).toBe(9);
  expect(file.plans[0].tasks[0]).toMatchObject({
    status: "done",
    note: "Agent note $x_1$",
    x_task: "keep-task",
  });
  expect(file.plans[0].tasks[1].title).toBe("Second renamed");
  expect(file.plans[0].x_plan).toBe(1);
  expect(file.x_external).toBe("keep-me");
  expect(file.plans[1]).toEqual(seed().plans[1]);
  // Same notification as the UI PUT; a background edit sends no navigation.
  expect(fx.broadcasts.filter((m) => m.type === "plan.changed")).toHaveLength(2);
  expect(fx.broadcasts.some((m) => m.type === "copilot.view-action")).toBe(false);
  // The old message still points at plan A.
  const user = snapshot.messages[0];
  expect(user?.context?.objects.map((o) => o.id)).toEqual([A]);
  const operations = snapshot.messages.flatMap((m) => m.operations ?? []);
  expect(operations.map((o) => `${o.action}:${o.status}`)).toEqual([
    "read:ok",
    "update_task:ok",
    "update_task:ok",
  ]);
  expect(operations[1]).toMatchObject({
    object: { kind: "task", id: "t_00000001", planId: A },
    rev: 8,
  });
});

test("create_task with a note writes it; an undeclared key is still refused without a write (copilot ticket 62)", async () => {
  fx.script = [
    () => ({
      call: {
        action: "create_task",
        expectedRev: 7,
        planId: B,
        title: "Reproduce figure 3",
        note: "Use $\\chi^2$ fit",
      },
    }),
    (ctx) => ({
      call: {
        action: "create_task",
        expectedRev: fx.lastResult(ctx).rev,
        planId: B,
        title: "Bad",
        focused: true,
      },
    }),
    () => ({ text: "done" }),
  ];
  const { snapshot } = await run(page(B));
  expect(snapshot.conversation.run?.status).toBe("completed");
  const file = disk();
  expect(file.rev).toBe(8);
  expect(file.plans[1].tasks).toHaveLength(2);
  expect(file.plans[1].tasks[1]).toMatchObject({
    title: "Reproduce figure 3",
    note: "Use $\\chi^2$ fit",
    status: "todo",
    due: "2026-12-31",
  });
  expect(
    snapshot.messages.flatMap((m) => m.operations ?? []).map((o) => `${o.action}:${o.status}`)
  ).toEqual(["create_task:ok", "create_task:unsupported"]);
});

test("a user save between read and write makes the agent write stale: rejected in the lock, reread, then merged without losing the user's field", async () => {
  const context = page(A);
  const userEdit = async () => {
    const current = disk() as PlansFile;
    const edited = structuredClone(current) as PlansFile;
    const target = edited.plans[0]?.tasks[1];
    if (target) target.title = "User retitled";
    const res = await fx.app.request("/api/plans", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(edited),
    });
    expect(res.status).toBe(200);
  };
  fx.script = [
    () => ({ call: { action: "read" } }),
    async (ctx) => {
      const rev = fx.lastResult(ctx).rev;
      await userEdit();
      return {
        call: {
          action: "update_task",
          expectedRev: rev,
          planId: A,
          taskId: "t_00000001",
          status: "blocked",
        },
      };
    },
    (ctx) => {
      expect(fx.lastResult(ctx)).toMatchObject({ ok: false, status: "conflict", currentRev: 8 });
      return { call: { action: "read", planId: A } };
    },
    (ctx) => ({
      call: {
        action: "update_task",
        expectedRev: fx.lastResult(ctx).rev,
        planId: A,
        taskId: "t_00000001",
        status: "blocked",
      },
    }),
    () => ({ text: "Applied after rereading" }),
  ] as ScriptStep[];
  const { snapshot } = await run(context);
  expect(snapshot.conversation.run?.status).toBe("completed");
  const file = disk();
  expect(file.rev).toBe(9);
  expect(file.plans[0].tasks[1].title).toBe("User retitled");
  expect(file.plans[0].tasks[0]).toMatchObject({ status: "blocked" }); // the UI whole-document PUT itself strips unknown keys (accepted I010)
  expect(
    snapshot.messages.flatMap((m) => m.operations ?? []).map((o) => `${o.action}:${o.status}`)
  ).toEqual(["read:ok", "update_task:conflict", "read:ok", "update_task:ok"]);
});

test("unknown actions, extra fields, cross-plan moves and delete write nothing and never fall back to file tools", async () => {
  const before = readFileSync(plansPath(fx.statusDir), "utf8");
  fx.script = [
    () => ({ call: { action: "delete_task", planId: A, taskId: "t_00000001" } }),
    () => ({
      call: {
        action: "move_task",
        expectedRev: 7,
        planId: A,
        taskId: "t_00000001",
        layout: "board",
        status: "done",
        toPlanId: B,
      },
    }),
    () => ({
      call: {
        action: "update_task",
        expectedRev: 7,
        planId: A,
        taskId: "t_00000001",
        due: "next week",
      },
    }),
    () => ({
      call: {
        action: "move_task",
        expectedRev: 7,
        planId: A,
        taskId: "t_00000001",
        layout: "list",
        overTaskId: "t_00000002",
      },
    }),
    () => ({ text: "Could not do those" }),
  ];
  const { snapshot } = await run(page(A));
  expect(readFileSync(plansPath(fx.statusDir), "utf8")).toBe(before);
  expect(fx.broadcasts.some((m) => m.type === "plan.changed")).toBe(false);
  const statuses = snapshot.messages
    .flatMap((m) => m.operations ?? [])
    .map((o) => `${o.action}:${o.status}`);
  expect(statuses).toHaveLength(4);
  expect(statuses[3]).toBe("move_task:rejected");
  expect(statuses.slice(0, 3).every((s) => /:(error|unsupported)$/.test(s))).toBe(true);
  expect(getCurrentTools(fx.seen[0]?.messages ?? []).map((tool) => tool.name)).toEqual([
    "plan",
    "workspace",
    "library",
    "reader",
    "writer",
    "text",
    "argument",
    "argument_library",
    "proposal",
    "paper_graph",
    "shelf",
    "subsession",
  ]);
});

test("view actions go only to the run's bound view and report what the browser really did", async () => {
  const context = page(A);
  const other = page(A, 1, randomUUID());
  const delivered: { viewId: string; actionId: string; action: unknown }[] = [];
  fx.host.useViewDelivery((viewId, message) => {
    if (viewId !== context.viewId) return false;
    delivered.push({ viewId, actionId: message.actionId, action: message.action });
    setTimeout(async () => {
      // a different view cannot answer on this view's behalf
      const stolen = await fx.request(`/views/${other.viewId}/action-results`, "POST", {
        actionId: message.actionId,
        ok: true,
      });
      expect(stolen.status).toBe(404);
      const answered = await fx.request(`/views/${viewId}/action-results`, "POST", {
        actionId: message.actionId,
        ok: (message.action as { action: string }).action !== "open_task",
        ...((message.action as { action: string }).action === "open_task"
          ? { detail: "not_found" }
          : {}),
      });
      expect(answered.status).toBe(200);
    }, 5);
    return true;
  });
  fx.script = [
    () => ({ call: { action: "show", view: "board", planId: B } }),
    () => ({ call: { action: "open_task", taskId: "t_ffffffff" } }),
    () => ({ call: { action: "show", view: "timeline", planId: "p_00000000" } }),
    () => ({ text: "navigated" }),
  ];
  await fx.request(`/views/${other.viewId}`, "PUT", other);
  const { snapshot } = await run(context);
  expect(delivered.map((d) => d.action)).toEqual([
    { action: "show", view: "board", planId: B },
    { action: "open_task", taskId: "t_ffffffff" },
  ]);
  expect(
    snapshot.messages.flatMap((m) => m.operations ?? []).map((o) => `${o.action}:${o.status}`)
  ).toEqual(["show:ok", "open_task:not_found", "show:not_found"]);
});

test("without a connected browser a view action is reported as not displayed, never as done", async () => {
  fx.script = [() => ({ call: { action: "show", view: "focus" } }), () => ({ text: "tried" })];
  const { snapshot } = await run(page(A));
  expect(
    snapshot.messages.flatMap((m) => m.operations ?? []).map((o) => `${o.action}:${o.status}`)
  ).toEqual(["show:not_displayed"]);
});

test("a view that never answers times out as not displayed", async () => {
  fx.useViewTiming({ actionTimeoutMs: 50 });
  fx.host.useViewDelivery(() => true);
  fx.script = [
    () => ({ call: { action: "open_task", taskId: "t_00000001" } }),
    () => ({ text: "tried" }),
  ];
  const { snapshot } = await run(page(A));
  expect(
    snapshot.messages.flatMap((m) => m.operations ?? []).map((o) => `${o.action}:${o.status}`)
  ).toEqual(["open_task:not_displayed"]);
});

test("task links accept only the main Doc the UI offers, through the real app wiring", async () => {
  // aa53302-24 is the main Doc of its Work; arxiv-2501.17225 is a secondary Doc of the same Work.
  fx.app = createApp({
    paths: libraryPaths(makeDataDir()),
    statusDir: fx.statusDir,
    makeSources: () => stubSources(),
    pipelines: stubPipelines(),
    runner: new JobRunner({ dir: join(fx.root, "jobs2") }),
    providerSettings: fx.settings,
    copilot: fx.host,
    broadcast: (message) => fx.broadcasts.push(message),
  });
  const link = (docId: string, rev: number) => ({
    call: { action: "add_task_link", expectedRev: rev, planId: A, taskId: "t_00000001", docId },
  });
  fx.script = [
    () => link("arxiv-2501.17225", 7),
    () => link("no-such-doc", 7),
    () => link("aa53302-24", 7),
    () => ({ text: "done" }),
  ];
  const { snapshot } = await run(page(A));
  expect(snapshot.messages.flatMap((m) => m.operations ?? []).map((o) => o.status)).toEqual([
    "rejected",
    "rejected",
    "ok",
  ]);
  expect(disk().plans[0].tasks[0].links).toEqual([{ doc_id: "aa53302-24" }]);
});
