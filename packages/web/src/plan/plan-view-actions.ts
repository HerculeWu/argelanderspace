/**
 * The Plan page's navigation view actions as a pure decision (architecture-deepening-2 ticket 09, same shape as the
 * Library's): given the action and a read-only snapshot of the loaded plans, say whether the page would refuse it (and
 * why) or which state changes it makes. PlanView takes the snapshot, asks, and applies the changes in order. Not decided
 * here: `retry_plans` (a reload whose outcome depends on what the reload finds) and `set_completed` (the list view's
 * controller answers it), both side-effect orchestration that stays in PlanView, as does the "plans.json is not loaded"
 * gate that precedes every action but `retry_plans`.
 */
import type { PlanViewAction } from "@argelanderspace/contracts";
import type { ViewActionOutcome } from "../argelander/panes";

/** The Plan actions decided here. */
export type NavigationPlanViewAction = Exclude<PlanViewAction, { action: "retry_plans" | "set_completed" }>;

export interface PlanViewActionSnapshot {
  plans: readonly { id: string; tasks: readonly { id: string }[] }[];
  /** `plans` were just reloaded for this action: an id still unknown is not found, never reloaded again. */
  reloaded: boolean;
}

export type PlanViewChange =
  | { set: "selectedPlan"; id: string }
  | { set: "special"; view: "focus" | "timeline" | null }
  | { set: "openTask"; id: string | null }
  | { set: "mode"; mode: "list" | "board" };

export type PlanViewDecision =
  | { kind: "reject"; outcome: ViewActionOutcome }
  /** The named plan or task is unknown to this snapshot: reload once and decide again with `reloaded: true`. */
  | { kind: "reload" }
  | { kind: "apply"; changes: PlanViewChange[] };

const unreachable = (action: never): never => {
  throw new Error(`unhandled Plan view action ${JSON.stringify(action)}`);
};
const reject = (detail: NonNullable<ViewActionOutcome["detail"]>): PlanViewDecision => ({ kind: "reject", outcome: { ok: false, detail } });

export function decidePlanViewAction(action: NavigationPlanViewAction, snap: PlanViewActionSnapshot): PlanViewDecision {
  switch (action.action) {
    // Opening a linked Doc leaves this page, so the Shell (which owns the panes) does it.
    case "open_task_doc":
      return reject("unavailable");
    case "close_task":
      return { kind: "apply", changes: [{ set: "openTask", id: null }] };
    case "open_task": {
      const target = snap.plans.find((p) => p.tasks.some((t) => t.id === action.taskId));
      if (!target) return snap.reloaded ? reject("not_found") : { kind: "reload" };
      return { kind: "apply", changes: [{ set: "selectedPlan", id: target.id }, { set: "special", view: null }, { set: "openTask", id: action.taskId }] };
    }
    case "show": {
      const planId = action.planId;
      const target = planId ? snap.plans.find((p) => p.id === planId) : undefined;
      if (planId && !target) return snap.reloaded ? reject("not_found") : { kind: "reload" };
      const changes: PlanViewChange[] = [];
      if (action.view === "focus" || action.view === "timeline") {
        if (target) changes.push({ set: "selectedPlan", id: target.id });
        changes.push({ set: "special", view: action.view }, { set: "openTask", id: null });
      } else {
        if (target) changes.push({ set: "selectedPlan", id: target.id }, { set: "openTask", id: null });
        changes.push({ set: "special", view: null }, { set: "mode", mode: action.view });
      }
      return { kind: "apply", changes };
    }
    default:
      return unreachable(action);
  }
}
