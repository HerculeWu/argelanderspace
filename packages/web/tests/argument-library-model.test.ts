import { describe, expect, it } from "vitest";
import { buildOverview, buildPanorama, CROSS_COLOR, type GraphOk, libraryPage } from "../src/argument-library/model";

const text = { roleName: (r: string) => r, kindName: (k: string) => k, auditMark: "!", links: (n: number) => `${n} links`, cards: (n: number) => `${n} cards` };
const graph = (over: Partial<GraphOk> = {}): GraphOk => ({
  ok: true,
  status: "ok",
  state: "ok",
  fingerprint: "f",
  version: 1,
  papers: [{ key: "a", label: "A", year: null, title: null }, { key: "b", label: "B", year: null, title: null }],
  cards: [],
  edges: [{ from: "b:n", to: "a:e", role: "grounds", cross: true }],
  skipped: 0,
  ...over,
});

describe("the canvases of the argument library", () => {
  it("the links between papers in the overview are the 'link across papers' of the legend at rest and lit: its colour, the heavy line", () => {
    const { edges } = buildOverview(graph(), text);
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ color: CROSS_COLOR, restingColor: CROSS_COLOR, heavy: true, tag: "cross" });
    expect(CROSS_COLOR).toBe("var(--ag-cross)");
    // a cross edge of the whole-library canvas is the same
    const panorama = buildPanorama(graph({ cards: [{ id: "a:e", paper: "a", audit: [], kind: "end", title: "t" } as never, { id: "b:n", paper: "b", audit: [], kind: "native", title: "t" } as never] }), text);
    expect(panorama.edges[0]).toMatchObject({ color: CROSS_COLOR, restingColor: CROSS_COLOR, heavy: true });
  });

  it("a library too large for its cards still has its overview, from the per-pair link counts", () => {
    const { edges } = buildOverview(graph({ edges: [], tooLarge: { cards: 9000, links: [{ from: "b", to: "a", count: 4 }] } }), text);
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ from: "b", to: "a", label: "4 links", restingColor: CROSS_COLOR });
  });
});

describe("what the Copilot is told", () => {
  const base = { phase: "ready" as const, view: "overview" as const, refreshFailed: false, auditNotes: null, openMember: null, selectedCard: null };
  it("nothing is 0 that was not read; the phase and the states do not contradict each other", () => {
    expect(libraryPage({ ...base, phase: "failed", read: null })).toMatchObject({ phase: "failed", members: null, leftOut: null, linkListState: "failed", libraryState: "failed", auditNotes: null });
    expect(libraryPage({ ...base, phase: "loading", read: null })).toMatchObject({ phase: "loading", linkListState: "loading", libraryState: "loading" });
    const read = { linkList: { state: "invalid", reason: "shape", problems: [], fingerprint: null }, members: [], library: { state: "absent" } } as never;
    expect(libraryPage({ ...base, read })).toMatchObject({ phase: "ready", members: null, leftOut: null, linkListState: "invalid:shape", libraryState: "absent" });
  });
});
