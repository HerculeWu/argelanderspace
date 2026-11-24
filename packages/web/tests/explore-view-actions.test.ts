/** The exploration page's own view actions as a pure decision: every answer, with no page rendered. */
import type { DiscoveryViewAction } from "@argelanderspace/contracts";
import { describe, expect, it } from "vitest";
import { decideExploreViewAction, type ExploreViewActionSnapshot, type ExploreViewChange, type ExploreViewDecision } from "../src/library/explore-view-actions";

const snap = (over: Partial<ExploreViewActionSnapshot> = {}): ExploreViewActionSnapshot => ({
  graph: {
    nodes: [
      { bibcode: "SEED", roles: ["seed"], libraryId: null },
      { bibcode: "SAVED", roles: ["related"], libraryId: "r1" },
      { bibcode: "OTHER", roles: ["useful"], libraryId: null },
    ],
  },
  selection: "SAVED",
  reachable: new Set(["SEED", "SAVED", "OTHER", "CITED"]),
  hasGraphControls: true,
  hasError: true,
  ...over,
});
const reject = (detail: "unavailable" | "disabled" | "not_found"): ExploreViewDecision => ({ kind: "reject", outcome: { ok: false, detail } });
const apply = (change: ExploreViewChange): ExploreViewDecision => ({ kind: "apply", change });

const rows: [string, DiscoveryViewAction, Partial<ExploreViewActionSnapshot>, ExploreViewDecision][] = [
  ["filter_discovery", { action: "filter_discovery", filter: "related" }, {}, apply({ set: "filter", filter: "related" })],
  ["filter_discovery without a graph", { action: "filter_discovery", filter: "related" }, { graph: null }, reject("disabled")],
  ["search_discovery", { action: "search_discovery", query: "q" }, { graph: null }, apply({ set: "query", query: "q" })],
  ["set_discovery_display", { action: "set_discovery_display", display: "list" }, {}, apply({ set: "display", display: "list" })],
  ["select_candidate", { action: "select_candidate", bibcode: "CITED" }, {}, apply({ set: "selection", bibcode: "CITED" })],
  ["select_candidate null closes", { action: "select_candidate", bibcode: null }, {}, apply({ set: "selection", bibcode: null })],
  ["select_candidate unreachable", { action: "select_candidate", bibcode: "GHOST" }, {}, reject("not_found")],
  ["explore_candidate", { action: "explore_candidate", bibcode: "OTHER" }, {}, apply({ set: "exploreFrom", bibcode: "OTHER" })],
  ["explore_candidate unreachable", { action: "explore_candidate", bibcode: "GHOST" }, {}, reject("not_found")],
  ["explore_candidate on the origin", { action: "explore_candidate", bibcode: "SEED" }, {}, reject("disabled")],
  ["explore_candidate reachable only through the open inspector", { action: "explore_candidate", bibcode: "CITED" }, {}, apply({ set: "exploreFrom", bibcode: "CITED" })],
  ["set_discovery_tab", { action: "set_discovery_tab", tab: "citations" }, {}, apply({ set: "detailTab", tab: "citations" })],
  ["set_discovery_tab with nothing open", { action: "set_discovery_tab", tab: "citations" }, { selection: null }, reject("disabled")],
  ["set_discovery_tab with a selection the graph lacks", { action: "set_discovery_tab", tab: "citations" }, { selection: "CITED" }, reject("disabled")],
  ["set_discovery_tab without a graph", { action: "set_discovery_tab", tab: "citations" }, { graph: null }, reject("disabled")],
  ["dismiss_discovery_error", { action: "dismiss_discovery_error" }, {}, apply({ set: "dismissError" })],
  ["dismiss_discovery_error without a banner", { action: "dismiss_discovery_error" }, { hasError: false }, reject("disabled")],
  ["view_candidate_in_library", { action: "view_candidate_in_library", bibcode: "SAVED" }, {}, apply({ set: "viewInLibrary", libraryId: "r1" })],
  ["view_candidate_in_library unsaved", { action: "view_candidate_in_library", bibcode: "OTHER" }, {}, reject("disabled")],
  ["view_candidate_in_library unknown", { action: "view_candidate_in_library", bibcode: "CITED" }, {}, reject("not_found")],
  ["view_candidate_in_library not reachable", { action: "view_candidate_in_library", bibcode: "SAVED" }, { reachable: new Set() }, reject("not_found")],
  ["set_discovery_graph_labels", { action: "set_discovery_graph_labels", on: true }, {}, apply({ set: "graphLabels", on: true })],
  ["set_discovery_graph_labels in the table", { action: "set_discovery_graph_labels", on: true }, { hasGraphControls: false }, reject("unavailable")],
  ["discovery_graph_control", { action: "discovery_graph_control", control: "focus_seed" }, {}, apply({ set: "graphControl", control: "focus_seed" })],
  ["discovery_graph_control in the table", { action: "discovery_graph_control", control: "fit" }, { hasGraphControls: false }, reject("unavailable")],
  ["the stack's explore_work is not this page's", { action: "explore_work", refId: "r1" }, {}, reject("unavailable")],
  ["the stack's retry_exploration is not this page's", { action: "retry_exploration" }, {}, reject("unavailable")],
  ["the stack's cancel_exploration is not this page's", { action: "cancel_exploration" }, {}, reject("unavailable")],
  ["the stack's step_exploration is not this page's", { action: "step_exploration", direction: "back" }, {}, reject("unavailable")],
  ["the stack's exit_exploration is not this page's", { action: "exit_exploration" }, {}, reject("unavailable")],
  ["the stack's resume_exploration is not this page's", { action: "resume_exploration" }, {}, reject("unavailable")],
];

describe("decideExploreViewAction", () => {
  it.each(rows)("%s", (_name, action, over, expected) => {
    expect(decideExploreViewAction(action, snap(over))).toEqual(expected);
  });
});
