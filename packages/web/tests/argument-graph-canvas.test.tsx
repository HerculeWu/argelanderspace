/**
 * Restored from the old format's `argument-graph-canvas` (ticket 06), for the shared-schema canvas, at the component seam in
 * happy-dom (no layout: overlap counts and pixels are checked in a real browser): the four edge roles' line styles, an edge
 * on a cycle, chain focus, the connect handle and its drop, and ids that are arbitrary strings (`>` `:` a leading `~`)
 * still telling nodes and edges apart. Six card kinds and the figure-in-card rule are covered by `argument-view.test.tsx`.
 */
import type { SharedArgument, SharedArgumentFile, SharedEdge } from "@argelanderspace/contracts";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n";
import { ArgumentGraphCanvas } from "../src/argument/ArgumentGraphCanvas";
import { buildArgumentCanvas, cycleEdgeKeys } from "../src/argument/canvasModel";
import { sharedFile } from "./fixtures/argument-files";

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
beforeEach(() => vi.stubGlobal("ResizeObserver", RO));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NO_MARKS = { findings: new Map<string, number>(), drafts: new Set<string>() };
const text = { roleName: (r: string) => r[0]!.toUpperCase() + r.slice(1), kindName: (k: string) => k, findingMark: "finding", draftMark: "draft" };
/** happy-dom cannot match an attribute selector with escaped quotes, so find the element by its key. */
const byKey = (root: ParentNode, key: string) => [...root.querySelectorAll("[data-ui-key]")].find((e) => e.getAttribute("data-ui-key") === key) ?? null;
function renderCanvas(file: SharedArgumentFile, over: Partial<React.ComponentProps<typeof ArgumentGraphCanvas>> = {}) {
  return render(<ArgumentGraphCanvas file={file} marks={NO_MARKS} selectedId={null} onSelect={() => {}} stash={{}} sceneKey="w1" {...over} />);
}
const edgeId = (file: SharedArgumentFile, from: string, to: string, role: SharedEdge["role"]) => {
  const { edges } = buildArgumentCanvas(file, NO_MARKS, text);
  return edges.find((e) => e.from === from && e.to === to && e.tag === role)!.id;
};

describe("edge roles and cycles", () => {
  it("draws Backing dashed, Rebuttal dotted, the others solid, and every edge neutral at rest", () => {
    const file = sharedFile();
    const { container } = renderCanvas(file);
    const cls = (id: string) => byKey(container, id)!.querySelector("path.cg-edge")!.getAttribute("class")!;
    expect(cls(edgeId(file, "m-sim", "e-main", "backing"))).toContain("lg-edge-dashed");
    expect(cls(edgeId(file, "n-prior", "d-mech", "rebuttal"))).toContain("lg-edge-dotted");
    expect(cls(edgeId(file, "n-prior", "m-sim", "grounds"))).not.toMatch(/dashed|dotted/);
    expect(cls(edgeId(file, "m-sim", "r-width", "warrant"))).not.toMatch(/dashed|dotted/);
    for (const p of container.querySelectorAll<SVGPathElement>("path.cg-edge")) expect(p.getAttribute("style") ?? "").toBe("");
  });

  it("draws the edges of a cycle heavy and in the danger colour at rest, and no others", () => {
    const file = sharedFile();
    file.edges.push({ from: "e-main", to: "m-sim", role: "grounds" }); // m-sim -> r-width -> d-mech -> e-main -> m-sim
    const onCycle = cycleEdgeKeys(file);
    expect(onCycle.size).toBe(5); // the four edges of the loop and m-sim -> e-main (backing), both ends inside it
    const { container } = renderCanvas(file);
    const back = byKey(container, edgeId(file, "e-main", "m-sim", "grounds"))!.querySelector("path.cg-edge")!;
    expect(back.getAttribute("style")).toContain("var(--danger)");
    expect(byKey(container, edgeId(file, "n-prior", "m-sim", "grounds"))!.querySelector("path.cg-edge")!.getAttribute("style") ?? "").toBe("");
    const { edges } = buildArgumentCanvas(file, NO_MARKS, text);
    expect(edges.filter((e) => e.heavy).map((e) => e.id).sort()).toEqual([...onCycle].sort());
  });

  it("marks flagged cards and cards with a draft, in words as well as by badge", () => {
    const file = sharedFile();
    const { nodes } = buildArgumentCanvas(file, { findings: new Map([["r-width", 2]]), drafts: new Set(["n-prior"]) }, text);
    expect(nodes.find((n) => n.id === "r-width")!.name).toContain("finding");
    expect(nodes.find((n) => n.id === "n-prior")!.name).toContain("draft");
    expect(nodes.find((n) => n.id === "m-sim")!.name).not.toMatch(/finding|draft/);
    const { container } = renderCanvas(file, { marks: { findings: new Map([["r-width", 2]]), drafts: new Set() } });
    expect(container.querySelectorAll('[data-ui="argument-node-mark"]')).toHaveLength(1);
  });
});

describe("chain focus", () => {
  it("members of the selected card's chain stay lit, the rest dims, chain edges take their role colour and label", () => {
    const file = sharedFile();
    const { container } = renderCanvas(file, { selectedId: "d-mech" });
    const dim = (id: string) => byKey(container, id)!.getAttribute("class")!.includes("dim");
    expect(dim("d-mech")).toBe(false);
    expect(dim("r-width")).toBe(false); // feeds it
    expect(dim("e-main")).toBe(false); // it feeds
    expect(dim("e-side")).toBe(true);
    const grounds = byKey(container, edgeId(file, "d-mech", "e-main", "grounds"))!;
    expect(grounds.querySelector("path")!.getAttribute("style")).toContain("var(--ag-grounds)");
    expect(grounds.querySelector("text")?.textContent).toBeTruthy();
    const outside = byKey(container, edgeId(file, "r-width", "e-side", "grounds"))!;
    expect(outside.getAttribute("class")).toContain("dim");
    expect(outside.querySelector("text")).toBeNull();
  });

  it("keeps an edge's role label on when the caller turned it on for that edge", () => {
    const file = sharedFile();
    const id = edgeId(file, "m-sim", "e-main", "backing");
    const { container } = renderCanvas(file, { labelledEdges: new Set([id]) });
    expect(byKey(container, id)!.querySelector("text")?.textContent).toBeTruthy();
    expect(byKey(container, edgeId(file, "n-prior", "m-sim", "grounds"))!.querySelector("text")).toBeNull();
  });
});

describe("the connect handle", () => {
  it("is offered only on the selected card and only when a callback is given", () => {
    expect(renderCanvas(sharedFile(), { selectedId: "d-mech" }).container.querySelector('[data-ui="argument-connect-handle"]')).toBeNull();
    cleanup();
    const { container } = renderCanvas(sharedFile(), { selectedId: "d-mech", onConnect: () => {} });
    const handles = container.querySelectorAll('[data-ui="argument-connect-handle"]');
    expect(handles).toHaveLength(1);
    expect(handles[0]!.getAttribute("data-connect-from")).toBe("d-mech");
  });

  it("calls back (from, to, screen position) when the handle is dropped on another card, and moves nothing else", () => {
    const onConnect = vi.fn();
    const onSelect = vi.fn();
    const { container } = renderCanvas(sharedFile(), { selectedId: "d-mech", onConnect, onSelect });
    const handle = container.querySelector('[data-ui="argument-connect-handle"]')!;
    const target = container.querySelector('[data-ui-key="e-side"] circle')!;
    const spy = vi.spyOn(document, "elementFromPoint").mockReturnValue(target as unknown as Element);
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    expect(container.querySelector("line.lg-rubber")).toBeTruthy();
    fireEvent.pointerMove(container.querySelector("svg.cg-svg")!, { pointerId: 1, clientX: 60, clientY: 40 });
    fireEvent.pointerUp(container.querySelector("svg.cg-svg")!, { button: 0, pointerId: 1, clientX: 321, clientY: 123 });
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(onConnect).toHaveBeenCalledWith("d-mech", "e-side", { x: 321, y: 123 });
    expect(onSelect).not.toHaveBeenCalled();
    expect(container.querySelector("line.lg-rubber")).toBeNull();
    // dropped on empty canvas: no callback
    spy.mockReturnValue(container.querySelector("svg.cg-svg") as unknown as Element);
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(container.querySelector("svg.cg-svg")!, { button: 0, pointerId: 1, clientX: 12, clientY: 12 });
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it("ignores a node element of another canvas and an element whose id is not in this graph", () => {
    const onConnect = vi.fn();
    const { container } = renderCanvas(sharedFile(), { selectedId: "d-mech", onConnect });
    const svg = container.querySelector("svg.cg-svg")!;
    const drop = (el: Element | null) => {
      const spy = vi.spyOn(document, "elementFromPoint").mockReturnValue(el);
      fireEvent.pointerDown(container.querySelector('[data-ui="argument-connect-handle"]')!, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
      fireEvent.pointerUp(svg, { button: 0, pointerId: 1, clientX: 30, clientY: 30 });
      spy.mockRestore();
    };
    const foreign = document.createElement("div"); // a node of some other canvas that happens to carry a valid id
    foreign.setAttribute("data-node-id", "e-side");
    document.body.appendChild(foreign);
    drop(foreign);
    expect(onConnect).not.toHaveBeenCalled();
    foreign.remove();
    const stray = document.createElement("div"); // inside this canvas, but not one of its nodes
    stray.setAttribute("data-node-id", "no-such-card");
    container.querySelector('[data-ui="argument-canvas"]')!.appendChild(stray);
    drop(stray);
    expect(onConnect).not.toHaveBeenCalled();
    drop(container.querySelector('[data-ui-key="e-side"] circle')); // control: a real node of this canvas
    expect(onConnect).toHaveBeenCalledTimes(1);
  });
});

describe("ids are arbitrary strings", () => {
  const card = (id: string, kind: SharedArgument["kind"] = "result"): SharedArgument => ({ id, kind, title: `T ${id}`, claim: "c", grounds: [{ text: "g" }], warrant: "w", warrant_implicit: false, backing: "", qualifier: "", rebuttal: "", sources: [], cites: [], ...(kind === "end" ? { rank: "main" as const, sentence: "s", reader: "r" } : {}) });
  it("keeps distinct edge ids and one element per edge for ids containing > : and a leading ~", () => {
    const file: SharedArgumentFile = {
      version: 1,
      paper: { id: "k", title: "t" },
      arguments: [card("a>b", "native"), card("c"), card("a:x", "native"), card("b>c"), card("~x"), card("e", "end")],
      figures: [],
      edges: [
        { from: "a>b", to: "c", role: "grounds" },
        { from: "a:x", to: "b>c", role: "grounds" },
        { from: "~x", to: "e", role: "warrant" },
        { from: "c", to: "e", role: "grounds" },
        { from: "b>c", to: "e", role: "grounds" },
      ],
    };
    const { edges } = buildArgumentCanvas(file, NO_MARKS, text);
    expect(new Set(edges.map((e) => e.id)).size).toBe(file.edges.length);
    const { container } = renderCanvas(file);
    expect(container.querySelectorAll('[data-ui="argument-node"]')).toHaveLength(6);
    expect(new Set([...container.querySelectorAll('[data-ui="argument-edge"]')].map((e) => e.getAttribute("data-ui-key"))).size).toBe(5);
  });
});

// ---- the old-format canvas cases that were not restored by the first pass (fix round 4) ------------------------------------ //
describe("legend, zoom stack, titles, selection, relayout, empty graph, tooltip, focus", () => {
  const one = (id: string, kind: SharedArgument["kind"] = "result", title = `T ${id}`): SharedArgument => ({ id, kind, title, claim: "c", grounds: [{ text: "g" }], warrant: "w", warrant_implicit: false, backing: "", qualifier: "", rebuttal: "", sources: [], cites: [], ...(kind === "end" ? { rank: "main" as const, sentence: "s", reader: "r" } : {}) });
  const emptyFile = (): SharedArgumentFile => ({ version: 1, paper: { id: "k", title: "t" }, arguments: [], figures: [], edges: [] });

  it("renders every card and edge, the legend with the six kinds and four roles, and the shared zoom stack", () => {
    const { container } = renderCanvas(sharedFile());
    expect(container.querySelectorAll('[data-ui="argument-node"]')).toHaveLength(6);
    expect(container.querySelectorAll('[data-ui="argument-edge"]')).toHaveLength(7);
    const legend = container.querySelector('[data-ui="graph-legend"]')!;
    for (const word of ["Native", "End", "方法", "结果", "讨论", "Grounds", "Warrant", "Backing", "Rebuttal"]) expect(legend.textContent).toContain(word);
    expect(container.querySelector('[data-ui="zoom-in"]')).toBeTruthy();
    expect(container.querySelector('[data-ui="argument-canvas"]')).toBeTruthy();
  });

  it("shows at most two title lines per card", () => {
    const file = sharedFile();
    for (const a of file.arguments) a.title = `${a.title} with a rather long continuation that has to wrap onto lines and then be cut off somewhere`;
    const { container } = renderCanvas(file);
    const titles = container.querySelectorAll('[data-ui="argument-title"]');
    expect(titles).toHaveLength(6);
    for (const t of titles) expect(t.querySelectorAll("tspan").length).toBeLessThanOrEqual(2);
  });

  it("selects on click or Enter and reports a click on empty canvas as deselect", () => {
    const onSelect = vi.fn();
    const { container } = renderCanvas(sharedFile(), { onSelect });
    const node = container.querySelector('[data-ui-key="m-sim"]')!;
    fireEvent.pointerDown(node, { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerUp(node, { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    expect(onSelect).toHaveBeenLastCalledWith("m-sim");
    const svg = container.querySelector("svg.cg-svg")!;
    fireEvent.pointerDown(svg, { button: 0, pointerId: 1, clientX: 5, clientY: 5 });
    fireEvent.pointerUp(svg, { button: 0, pointerId: 1, clientX: 5, clientY: 5 });
    expect(onSelect).toHaveBeenLastCalledWith(null);
    fireEvent.keyDown(container.querySelector('[data-ui-key="d-mech"]')!, { key: "Enter" });
    expect(onSelect).toHaveBeenLastCalledWith("d-mech");
  });

  it("recomputes the layout when the structure, a kind or a short title changes, and drops a drag with it; an equal file keeps the drag", () => {
    const stash = {};
    const g = sharedFile();
    const view = (file: SharedArgumentFile) => <ArgumentGraphCanvas file={file} marks={NO_MARKS} selectedId={null} onSelect={() => {}} stash={stash} sceneKey="w1" />;
    const { container, rerender } = render(view(g));
    const tr = () => container.querySelector('[data-ui-key="m-sim"]')!.getAttribute("transform");
    const before = tr();
    const node = container.querySelector('[data-ui-key="m-sim"]')!;
    fireEvent.pointerDown(node, { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(container.querySelector("svg.cg-svg")!, { pointerId: 1, clientX: 160, clientY: 150 });
    fireEvent.pointerUp(container.querySelector("svg.cg-svg")!, { button: 0, pointerId: 1, clientX: 160, clientY: 150 });
    expect(tr()).not.toBe(before);
    const dragged = tr();
    rerender(view(structuredClone(g)));
    expect(tr()).toBe(dragged);
    const edited = structuredClone(g);
    edited.arguments.find((a) => a.id === "m-sim")!.title = "A new short title";
    rerender(view(edited));
    expect(tr()).not.toBe(dragged);
    expect(container.querySelector('[data-ui-key="m-sim"] [data-ui="argument-title"]')!.textContent).toBe("A new short title");
    // a new card (structure) relayouts too
    rerender(view({ ...edited, arguments: [...edited.arguments, one("r-new")] }));
    expect(container.querySelectorAll('[data-ui="argument-node"]')).toHaveLength(7);
  });

  it("renders an empty graph without nodes and without throwing", () => {
    const { container } = renderCanvas(emptyFile());
    expect(container.querySelectorAll('[data-ui="argument-node"]')).toHaveLength(0);
    expect(container.querySelector('[data-ui="graph-legend"]')).toBeTruthy();
  });

  it("names a card by title, kind and, when flagged, its finding; the hover tooltip carries no inline width", () => {
    const { container } = renderCanvas(sharedFile(), { marks: { findings: new Map([["r-width", 1]]), drafts: new Set() } });
    const name = (id: string) => container.querySelector(`[data-ui-key="${id}"]`)!.getAttribute("aria-label")!;
    expect(name("r-width")).toContain("The tail widens with time");
    expect(name("r-width")).toContain("结果");
    expect(name("r-width")).toContain("有检查发现");
    expect(name("n-prior")).not.toContain("有检查发现");
    fireEvent.pointerMove(container.querySelector('[data-ui-key="r-width"] circle')!, { pointerId: 1, clientX: 50, clientY: 50 });
    const tip = container.querySelector<HTMLElement>('[data-ui="argument-node-tooltip"]');
    expect(tip).toBeTruthy();
    expect(tip!.style.width).toBe("");
    expect(tip!.textContent).toContain("The tail widens with time");
  });

  it("lights a card's neighbourhood on keyboard focus, like hover, and restores on blur", () => {
    const { container } = renderCanvas(sharedFile());
    const dim = (id: string) => container.querySelector(`[data-ui-key="${id}"]`)!.getAttribute("class")!.includes("dim");
    expect([dim("d-mech"), dim("e-side")]).toEqual([false, false]);
    fireEvent.focus(container.querySelector('[data-ui-key="d-mech"]')!);
    expect(dim("d-mech")).toBe(false);
    expect(dim("e-side")).toBe(true);
    fireEvent.blur(container.querySelector('[data-ui-key="d-mech"]')!);
    expect(dim("e-side")).toBe(false);
  });

  it("the selected card stays visible after a relayout, also after a manual zoom", () => {
    const W = 1200;
    const H = 700;
    class SizedRO {
      constructor(private cb: ResizeObserverCallback) {}
      observe() {
        this.cb([{ contentRect: { width: W, height: H } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", SizedRO);
    const sel = "n-prior";
    const g = sharedFile();
    const stash: Record<string, unknown> = { view: { tx: 90, ty: H - 140, k: 2 }, auto: false };
    const view = (file: SharedArgumentFile) => <ArgumentGraphCanvas file={file} marks={NO_MARKS} selectedId={sel} onSelect={() => {}} stash={stash} sceneKey="w1" />;
    const { container, rerender } = render(view(g));
    const screen = () => {
      const k = container.querySelector(`[data-ui-key="${sel}"]`)!;
      const [x, y] = k.getAttribute("transform")!.match(/-?[\d.]+/g)!.map(Number);
      const v = container.querySelector("svg.cg-svg > g")!.getAttribute("transform")!.match(/-?[\d.]+/g)!.map(Number);
      return { x: x! * v[2]! + v[0]!, y: y! * v[2]! + v[1]! };
    };
    const inside = (p: { x: number; y: number }) => p.x >= 64 - 1 && p.x <= W - 176 + 1 && p.y >= 70 && p.y <= H - 96 + 9;
    expect(inside(screen())).toBe(true);
    const wide = structuredClone(g);
    for (const a of wide.arguments) if (a.id !== sel) a.title = "一个相当长的短标题文字用来撑开列宽一个相当长";
    rerender(view(wide));
    expect(inside(screen())).toBe(true);
  });
});
