/** The Plan page's navigation view actions as a pure decision: every answer, with no page rendered. */
import { describe, expect, it } from "vitest";
import { decidePlanViewAction, type NavigationPlanViewAction, type PlanViewActionSnapshot, type PlanViewChange, type PlanViewDecision } from "../src/plan/plan-view-actions";

const plans = [
  { id: "p_a", tasks: [{ id: "t_1" }, { id: "t_2" }] },
  { id: "p_b", tasks: [{ id: "t_3" }] },
];
const snap = (over: Partial<PlanViewActionSnapshot> = {}): PlanViewActionSnapshot => ({ plans, reloaded: false, ...over });
const apply = (...changes: PlanViewChange[]): PlanViewDecision => ({ kind: "apply", changes });
const reject = (detail: "unavailable" | "not_found"): PlanViewDecision => ({ kind: "reject", outcome: { ok: false, detail } });

const rows: [string, NavigationPlanViewAction, Partial<PlanViewActionSnapshot>, PlanViewDecision][] = [
  ["open_task_doc is the Shell's", { action: "open_task_doc", taskId: "t_1", docId: "d_1" }, {}, reject("unavailable")],
  ["close_task", { action: "close_task" }, {}, apply({ set: "openTask", id: null })],
  ["open_task selects its plan, leaves special views", { action: "open_task", taskId: "t_3" }, {}, apply({ set: "selectedPlan", id: "p_b" }, { set: "special", view: null }, { set: "openTask", id: "t_3" })],
  ["open_task found after the reload", { action: "open_task", taskId: "t_9" }, { reloaded: true, plans: [...plans, { id: "p_c", tasks: [{ id: "t_9" }] }] }, apply({ set: "selectedPlan", id: "p_c" }, { set: "special", view: null }, { set: "openTask", id: "t_9" })],
  ["show a plan found after the reload", { action: "show", view: "board", planId: "p_c" }, { reloaded: true, plans: [...plans, { id: "p_c", tasks: [] }] }, apply({ set: "selectedPlan", id: "p_c" }, { set: "openTask", id: null }, { set: "special", view: null }, { set: "mode", mode: "board" })],
  ["open_task unknown: reload once", { action: "open_task", taskId: "t_9" }, {}, { kind: "reload" }],
  ["open_task unknown after reload", { action: "open_task", taskId: "t_9" }, { reloaded: true }, reject("not_found")],
  ["show board without a plan", { action: "show", view: "board" }, {}, apply({ set: "special", view: null }, { set: "mode", mode: "board" })],
  ["show list of a plan closes the drawer", { action: "show", view: "list", planId: "p_b" }, {}, apply({ set: "selectedPlan", id: "p_b" }, { set: "openTask", id: null }, { set: "special", view: null }, { set: "mode", mode: "list" })],
  ["show focus without a plan", { action: "show", view: "focus" }, {}, apply({ set: "special", view: "focus" }, { set: "openTask", id: null })],
  ["show timeline of a plan", { action: "show", view: "timeline", planId: "p_a" }, {}, apply({ set: "selectedPlan", id: "p_a" }, { set: "special", view: "timeline" }, { set: "openTask", id: null })],
  ["show unknown plan: reload once", { action: "show", view: "list", planId: "p_z" }, {}, { kind: "reload" }],
  ["show unknown plan after reload", { action: "show", view: "focus", planId: "p_z" }, { reloaded: true }, reject("not_found")],
];

describe("decidePlanViewAction", () => {
  it.each(rows)("%s", (_name, action, over, expected) => {
    expect(decidePlanViewAction(action, snap(over))).toEqual(expected);
  });
});
