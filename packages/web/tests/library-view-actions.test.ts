/** The Library page's simple view actions as a pure decision: every answer, with no page rendered. */
import type { LibraryViewAction } from "@argelanderspace/contracts";
import { describe, expect, it } from "vitest";
import { decideLibraryViewAction, type LibraryViewActionSnapshot, type LibraryViewChange, type LibraryViewDecision, type SimpleLibraryViewAction } from "../src/library/library-view-actions";

type Simple = SimpleLibraryViewAction;
const snap = (over: Partial<LibraryViewActionSnapshot> = {}): LibraryViewActionSnapshot => ({
  exploring: false,
  argumentOpen: false,
  hasGraphControls: true,
  detailOpen: true,
  refs: [{ id: "r1" }, { id: "r2" }],
  graph: { nodes: [{ id: "n1", ref: "r1" }, { id: "n2", ref: "r2" }] },
  reloaded: false,
  ...over,
});
const reject = (detail: "unavailable" | "disabled" | "not_found"): LibraryViewDecision => ({ kind: "reject", outcome: { ok: false, detail } });
const apply = (...changes: LibraryViewChange[]): LibraryViewDecision => ({ kind: "apply", changes });

const A = {
  filter: { action: "filter_library", query: "x" },
  labels: { action: "set_graph_labels", on: true },
  control: { action: "graph_control", control: "fit" },
  side: { action: "set_sidebar", collapsed: true },
  select: { action: "select_work", refId: "r1" },
  selectNull: { action: "select_work", refId: null },
  selectGhost: { action: "select_work", refId: "ghost" },
  tab: { action: "set_detail_tab", tab: "files", refId: "r2" },
  tabHere: { action: "set_detail_tab", tab: "bib" },
  tabGhost: { action: "set_detail_tab", tab: "bib", refId: "ghost" },
  temp: { action: "set_temp_label", refId: "r2", label: "red" },
  tempClear: { action: "set_temp_label", refId: "r2", label: null },
  tempGhost: { action: "set_temp_label", refId: "ghost", label: "blue" },
} satisfies Record<string, LibraryViewAction>;

const cases: [string, Simple, Partial<LibraryViewActionSnapshot>, LibraryViewDecision][] = [
  ["filter", A.filter, {}, apply({ set: "query", query: "x" })],
  ["set_graph_labels", A.labels, {}, apply({ set: "graphLabels", on: true })],
  ["set_graph_labels without graph", A.labels, { hasGraphControls: false }, reject("unavailable")],
  ["graph_control", A.control, {}, apply({ set: "graphControl", control: "fit" })],
  ["graph_control without graph", A.control, { hasGraphControls: false }, reject("unavailable")],
  ["set_sidebar", A.side, {}, apply({ set: "sidebar", collapsed: true })],
  ["select_work maps ref to node", A.select, {}, apply({ set: "selectedNode", node: "n1" })],
  ["select_work null closes", A.selectNull, {}, apply({ set: "selectedNode", node: null })],
  ["select_work, ref without a node, keeps the id", A.select, { graph: { nodes: [] } }, apply({ set: "selectedNode", node: "r1" })],
  ["select_work unknown id asks for one reload", A.selectGhost, {}, { kind: "reload" }],
  ["select_work unknown id after reload", A.selectGhost, { reloaded: true }, reject("not_found")],
  ["select_work found after reload", A.select, { reloaded: true, refs: [{ id: "r1" }] }, apply({ set: "selectedNode", node: "n1" })],
  ["set_detail_tab with ref selects it first", A.tab, {}, apply({ set: "selectedNode", node: "n2" }, { set: "detailTab", tab: "files" })],
  ["set_detail_tab on the open work", A.tabHere, {}, apply({ set: "detailTab", tab: "bib" })],
  ["set_detail_tab with no open work", A.tabHere, { detailOpen: false }, reject("disabled")],
  ["set_detail_tab with a ref and no open work still selects it", A.tab, { detailOpen: false }, apply({ set: "selectedNode", node: "n2" }, { set: "detailTab", tab: "files" })],
  ["set_detail_tab unknown id asks for reload", A.tabGhost, {}, { kind: "reload" }],
  ["set_detail_tab unknown id after reload", A.tabGhost, { reloaded: true }, reject("not_found")],
  ["set_temp_label", A.temp, {}, apply({ set: "tempLabel", refId: "r2", label: "red" })],
  ["set_temp_label clear", A.tempClear, {}, apply({ set: "tempLabel", refId: "r2", label: null })],
  ["set_temp_label unknown id asks for reload", A.tempGhost, {}, { kind: "reload" }],
  ["set_temp_label unknown id after reload", A.tempGhost, { reloaded: true }, reject("not_found")],
];

describe("decideLibraryViewAction", () => {
  it.each(cases)("%s", (_name, action, over, expected) => {
    expect(decideLibraryViewAction(action, snap(over))).toEqual(expected);
  });

  const guarded = Object.entries(A) as [string, Simple][];
  it.each(guarded)("%s is unavailable while exploring", (_name, action) => {
    expect(decideLibraryViewAction(action, snap({ exploring: true }))).toEqual(reject("unavailable"));
  });
  it.each(guarded)("%s is unavailable while the argument graph view is open", (_name, action) => {
    expect(decideLibraryViewAction(action, snap({ argumentOpen: true }))).toEqual(reject("unavailable"));
  });
  it("the guards come before the id check: an unknown id is not reloaded while exploring", () => {
    expect(decideLibraryViewAction(A.selectGhost, snap({ exploring: true }))).toEqual(reject("unavailable"));
  });
});
