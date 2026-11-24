/**
 * The exploration page's own view actions as a pure decision (architecture-deepening-2 ticket 09, same shape as the
 * Library's): given the action and a read-only snapshot of what the page shows right now, say whether the page would
 * refuse it (and why) or what it does. ExploreMode takes the snapshot, asks, and carries the change out. Unlike the
 * Library's decision (a list of changes) this one returns a single change: every action here is one control. The history
 * stack's actions are LibraryView's; they are named below only so a new action must be placed on purpose. What an
 * `exploreFrom` request then reports is the stack's answer.
 */
import type { DiscoveryPaper, DiscoveryViewAction } from "@argelanderspace/contracts";
import type { ViewActionOutcome } from "../argelander/panes";

type Action<K extends DiscoveryViewAction["action"]> = Extract<DiscoveryViewAction, { action: K }>;

export interface ExploreViewActionSnapshot {
  /** The shown graph (null before the first one arrives); only what the checks read. */
  graph: { nodes: readonly Pick<DiscoveryPaper, "bibcode" | "roles" | "libraryId">[] } | null;
  /** The open candidate. */
  selection: string | null;
  /** What the user can reach on this page: the visible nodes, the open candidate and its citations. */
  reachable: ReadonlySet<string>;
  /** The graph canvas's buttons are mounted (the graph display). */
  hasGraphControls: boolean;
  /** An error banner is showing. */
  hasError: boolean;
}

/**
 * What an accepted action does. The first group sets page state (the setters ExploreMode owns); the last three are
 * effects the page carries out through its callbacks: dismiss the error banner, leave for the Library, start an
 * exploration (awaited, and answered by the stack's report).
 */
export type ExploreViewChange =
  | { set: "filter"; filter: Action<"filter_discovery">["filter"] }
  | { set: "query"; query: string }
  | { set: "display"; display: Action<"set_discovery_display">["display"] }
  | { set: "selection"; bibcode: string | null }
  | { set: "detailTab"; tab: Action<"set_discovery_tab">["tab"] }
  | { set: "graphLabels"; on: boolean }
  | { set: "graphControl"; control: Action<"discovery_graph_control">["control"] }
  // effects
  | { set: "dismissError" }
  | { set: "viewInLibrary"; libraryId: string }
  | { set: "exploreFrom"; bibcode: string };

export type ExploreViewDecision =
  | { kind: "reject"; outcome: ViewActionOutcome }
  | { kind: "apply"; change: ExploreViewChange };

const unreachable = (action: never): never => {
  throw new Error(`unhandled exploration view action ${JSON.stringify(action)}`);
};
const reject = (detail: NonNullable<ViewActionOutcome["detail"]>): ExploreViewDecision => ({ kind: "reject", outcome: { ok: false, detail } });
const apply = (change: ExploreViewChange): ExploreViewDecision => ({ kind: "apply", change });

export function decideExploreViewAction(action: DiscoveryViewAction, snap: ExploreViewActionSnapshot): ExploreViewDecision {
  switch (action.action) {
    case "filter_discovery":
      // the filter tabs exist once a graph is shown
      return snap.graph ? apply({ set: "filter", filter: action.filter }) : reject("disabled");
    case "search_discovery":
      return apply({ set: "query", query: action.query });
    case "set_discovery_display":
      return apply({ set: "display", display: action.display });
    case "select_candidate":
      // only what the page lets the user reach: the visible nodes, the open candidate and its citations
      if (action.bibcode !== null && !snap.reachable.has(action.bibcode)) return reject("not_found");
      return apply({ set: "selection", bibcode: action.bibcode });
    case "explore_candidate":
      // the inspector's "Explore from here": the candidate must be one the user can reach, and never the origin
      if (!snap.reachable.has(action.bibcode)) return reject("not_found");
      if (snap.graph?.nodes.find((n) => n.bibcode === action.bibcode)?.roles.includes("seed")) return reject("disabled");
      return apply({ set: "exploreFrom", bibcode: action.bibcode });
    case "set_discovery_tab":
      // the tabs belong to the open inspector
      return snap.graph?.nodes.some((n) => n.bibcode === snap.selection) ? apply({ set: "detailTab", tab: action.tab }) : reject("disabled");
    case "dismiss_discovery_error":
      return snap.hasError ? apply({ set: "dismissError" }) : reject("disabled");
    case "view_candidate_in_library": {
      const node = snap.graph?.nodes.find((n) => n.bibcode === action.bibcode);
      if (!node || !snap.reachable.has(action.bibcode)) return reject("not_found");
      // the inspector shows this button only for a saved candidate
      return node.libraryId === null ? reject("disabled") : apply({ set: "viewInLibrary", libraryId: node.libraryId });
    }
    case "set_discovery_graph_labels":
      return snap.hasGraphControls ? apply({ set: "graphLabels", on: action.on }) : reject("unavailable");
    case "discovery_graph_control":
      return snap.hasGraphControls ? apply({ set: "graphControl", control: action.control }) : reject("unavailable");
    // the history stack's actions are not this page's
    case "explore_work":
    case "retry_exploration":
    case "cancel_exploration":
    case "step_exploration":
    case "exit_exploration":
    case "resume_exploration":
      return reject("unavailable");
    default:
      return unreachable(action);
  }
}
