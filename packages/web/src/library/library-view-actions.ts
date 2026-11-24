/**
 * The Library page's simple view actions as a pure decision (architecture-deepening-2 ticket 08): given the action and a
 * read-only snapshot of what the page has right now, say whether the control would refuse it (and why) or which state
 * changes it makes. Nothing here reads a ref or calls a setter; LibraryView takes the snapshot, asks, and applies the
 * changes. The page's other actions (discovery, argument graph view, discovery_saved) are not decided here.
 */
import type { DiscoveryViewAction, LibraryDetailTab, LibraryViewAction } from "@argelanderspace/contracts";
import type { ViewActionOutcome } from "../argelander/panes";
import type { GraphNode, LibraryRef } from "./types";

/** The Library actions decided here: the page's own, i.e. not the exploration's (those are the discovery actions). */
export type SimpleLibraryViewAction = Exclude<LibraryViewAction, DiscoveryViewAction>;

export interface LibraryViewActionSnapshot {
  /** An exploration replaces the Library page. */
  exploring: boolean;
  /** The argument graph view replaces the Library page. */
  argumentOpen: boolean;
  /** The graph's buttons are mounted. */
  hasGraphControls: boolean;
  /** A work's detail panel is open (there is a tab control to press). */
  detailOpen: boolean;
  refs: readonly Pick<LibraryRef, "id">[];
  graph: { nodes: readonly Pick<GraphNode, "id" | "ref">[] };
  /** `refs`/`graph` were just reloaded for this action: an id still unknown is not found, never reloaded again. */
  reloaded: boolean;
}

export type LibraryViewChange =
  | { set: "query"; query: string }
  | { set: "graphLabels"; on: boolean }
  | { set: "sidebar"; collapsed: boolean }
  | { set: "selectedNode"; node: string | null }
  | { set: "detailTab"; tab: LibraryDetailTab }
  | { set: "tempLabel"; refId: string; label: string | null }
  | { set: "graphControl"; control: "zoom_in" | "zoom_out" | "fit" | "relayout" };

export type LibraryViewDecision =
  | { kind: "reject"; outcome: ViewActionOutcome }
  /** The named work is unknown to this snapshot: reload once and decide again with `reloaded: true`. */
  | { kind: "reload" }
  | { kind: "apply"; changes: LibraryViewChange[] };

const unreachable = (action: never): never => {
  throw new Error(`unhandled Library view action ${JSON.stringify(action)}`);
};
const reject = (detail: NonNullable<ViewActionOutcome["detail"]>): LibraryViewDecision => ({ kind: "reject", outcome: { ok: false, detail } });
const apply = (...changes: LibraryViewChange[]): LibraryViewDecision => ({ kind: "apply", changes });

export function decideLibraryViewAction(action: SimpleLibraryViewAction, snap: LibraryViewActionSnapshot): LibraryViewDecision {
  // Exploration replaces this page: its own controls are the discovery actions.
  if (snap.exploring || snap.argumentOpen) return reject("unavailable");
  switch (action.action) {
    case "filter_library":
      return apply({ set: "query", query: action.query });
    case "set_graph_labels":
      return snap.hasGraphControls ? apply({ set: "graphLabels", on: action.on }) : reject("unavailable");
    case "graph_control":
      return snap.hasGraphControls ? apply({ set: "graphControl", control: action.control }) : reject("unavailable");
    case "set_sidebar":
      return apply({ set: "sidebar", collapsed: action.collapsed });
    case "select_work":
    case "set_detail_tab":
    case "set_temp_label":
      break;
    default:
      return unreachable(action);
  }
  // The remaining actions name a work (a null/absent one names none). An id the page does not know yet gets one reload.
  const target = action.refId;
  if (target && !snap.refs.some((r) => r.id === target)) return snap.reloaded ? reject("not_found") : { kind: "reload" };
  const nodeOf = (id: string) => snap.graph.nodes.find((n) => n.ref === id)?.id ?? id;
  switch (action.action) {
    case "select_work":
      return apply({ set: "selectedNode", node: action.refId === null ? null : nodeOf(action.refId) });
    case "set_detail_tab":
      if (target) return apply({ set: "selectedNode", node: nodeOf(target) }, { set: "detailTab", tab: action.tab });
      return snap.detailOpen ? apply({ set: "detailTab", tab: action.tab }) : reject("disabled");
    case "set_temp_label":
      // the right-click menu's own state change; a display overlay in this tab only
      return apply({ set: "tempLabel", refId: action.refId, label: action.label });
    default:
      return unreachable(action);
  }
}
