import { describe, expect, it } from "vitest";
import { auditNotesOf, buildOverview, buildPanorama, CROSS_COLOR, type GraphOk, libraryPage, standingOf } from "../src/argument-library/model";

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

const cardOf = (id: string, audit: string[]) => ({ id, paper: id.slice(0, id.indexOf(":")), audit, kind: "result", title: "t" }) as never;

describe("Audit Notes: an identity is the source and the cards it names, never the words", () => {
  it("two papers that wrote the same sentence in their own reading.json are two notes, both within one paper", () => {
    const g = graph({ cards: [cardOf("a:e", ["The abstract overstates the result."]), cardOf("b:n", ["The abstract overstates the result."])] });
    expect(auditNotesOf(g, [])).toEqual([
      { note: "The abstract overstates the result.", cards: ["a:e"], across: false },
      { note: "The abstract overstates the result.", cards: ["b:n"], across: false },
    ]);
  });

  it("one paper's note that names two of its cards is one note", () => {
    const g = graph({ cards: [cardOf("a:e", ["same"]), cardOf("a:f", ["same"]), cardOf("b:n", ["same"])] });
    const notes = auditNotesOf(g, []);
    expect(notes.map((n) => n.cards)).toEqual([["a:e", "a:f"], ["b:n"]]);
  });

  it("a note of the link list is across papers and names its one card; the same words on a card of another paper are a different note", () => {
    const g = graph({ cards: [cardOf("a:e", ["a cites b"]), cardOf("b:n", ["a cites b"])] });
    expect(auditNotesOf(g, [{ paper: "a", card: "e", note: "a cites b" }])).toEqual([
      { note: "a cites b", cards: ["a:e"], across: true },
      { note: "a cites b", cards: ["b:n"], across: false },
    ]);
  });

  it("a loop across papers is one note that names cards of both; its words carry the loop", () => {
    const loop = "Circular dependency across papers, through: a:e, b:n.";
    const g = graph({ cards: [cardOf("a:e", [loop]), cardOf("b:n", [loop])] });
    expect(auditNotesOf(g, [])).toEqual([{ note: loop, cards: ["a:e", "b:n"], across: true }]);
  });

  it("with no link list to ask (not there, not readable) a note on one paper has no known source, and still is not merged with another paper's", () => {
    const g = graph({ cards: [cardOf("a:e", ["x"]), cardOf("b:n", ["x"])] });
    expect(auditNotesOf(g, null)).toEqual([
      { note: "x", cards: ["a:e"], across: null },
      { note: "x", cards: ["b:n"], across: null },
    ]);
  });
});

describe("a member's standing", () => {
  const member = { key: "a", dir: "a", label: "A", year: null, workId: null, title: null, workState: "none", inLibrary: null } as never;
  it("when library.json is of a version this build does not know it is not known, and says why", () => {
    expect(standingOf(member, { state: "unknown", fingerprint: "f", unreadable: [], reasons: [], problem: "unknown_version", version: 2 })).toEqual({ kind: "unknown_version" });
    expect(standingOf(member, { state: "absent" })).toEqual({ kind: "no_library" });
    expect(standingOf(member)).toEqual({ kind: "no_library" });
  });
});
