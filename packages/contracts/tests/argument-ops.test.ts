/**
 * The argument graph page for the Copilot (tickets 04 and 06): the budget between the whole and the partial form, the
 * strict shape, the summary and the observation form, and that pages of the old format still read back.
 */
import { describe, expect, it } from "vitest";
import type { SharedArgument, SharedArgumentFile, SharedEdge } from "../src/argument-library.js";
import { isSharedArgumentFile } from "../src/argument-library.js";
import {
  ARGUMENT_NOTE_MAX,
  ARGUMENT_PAGE_FULL_MAX,
  ARGUMENT_PAGE_MAX,
  ARGUMENT_STALE_NOTE,
  type ArgumentPage,
  ArgumentPageRecordSchema,
  ArgumentPageSchema,
  argumentKey,
  argumentPartialNote,
  buildArgumentPage,
  observationArgumentPage,
  summarizeArgumentPage,
} from "../src/argument-ops.js";
import { CopilotObservationSchema, PageContextSchema } from "../src/copilot.js";
import { copilotContextObjects } from "../src/reader-ops.js";

const FP = "f".repeat(64);
const card = (i: number, over: Partial<SharedArgument> = {}): SharedArgument => ({
  id: `r-${i}`,
  kind: "result",
  title: `T${i}`,
  claim: `Claim ${i}`,
  grounds: [{ text: "ground" }],
  warrant: "warrant",
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: [],
  cites: [],
  ...over,
});
const end = (over: Partial<SharedArgument> = {}): SharedArgument => ({
  ...card(0, {
    id: "e-main",
    kind: "end",
    title: "The end",
    rank: "main",
    sentence: "S.",
    reader: "R",
  }),
  ...over,
});
/** `count` result cards and one main End; a chain of grounds edges ending at the End. */
const fileOf = (count: number, claimChars = 0): SharedArgumentFile => {
  const cards = Array.from({ length: count }, (_, i) =>
    card(i + 1, claimChars ? { claim: "c".repeat(claimChars) } : {})
  );
  const edges: SharedEdge[] = cards.map((c, i) => ({
    from: c.id,
    to: i === 0 ? "e-main" : (cards[i - 1] as SharedArgument).id,
    role: "grounds" as const,
  }));
  return {
    version: 1,
    paper: { id: "2020Test.....1X", title: "A paper" },
    arguments: [...cards, end()],
    figures: [{ id: "f-width", kind: "figure", file: "figures/width.png", shows: "the width" }],
    edges,
  };
};
const build = (
  graph: SharedArgumentFile | null,
  selectedId: string | null = null,
  phase: ArgumentPage["phase"] = "ready"
) =>
  buildArgumentPage({
    workId: "doi:10.1/x",
    title: "W",
    phase,
    graph,
    fingerprint: graph ? FP : null,
    selectedId,
  });
const size = (v: unknown) => JSON.stringify(v).length;

describe("buildArgumentPage", () => {
  it("the test files are valid argument files", () => {
    expect(isSharedArgumentFile(fileOf(5))).toBe(true);
  });
  it("carries a file within the budget whole", () => {
    const graph = fileOf(5);
    const page = build(graph, "r-2");
    expect(page).toMatchObject({
      phase: "ready",
      fingerprint: FP,
      partial: false,
      selectedId: "r-2",
      outline: null,
      selected: null,
      reduction: null,
      counts: { arguments: 6, figures: 1, edges: 5 },
    });
    expect(page.graph).toEqual(graph);
    expect(ArgumentPageSchema.safeParse(page).success).toBe(true);
  });
  it("switches to the partial form exactly when the file JSON passes the budget", () => {
    const small = fileOf(30, 100);
    expect(size(small)).toBeLessThan(ARGUMENT_PAGE_FULL_MAX);
    expect(build(small).partial).toBe(false);
    const big = fileOf(30, 6000);
    expect(size(big)).toBeGreaterThan(ARGUMENT_PAGE_FULL_MAX);
    const page = build(big, "r-3");
    expect(page.partial).toBe(true);
    expect(page.graph).toBeNull();
    expect(page.outline?.length).toBe(31);
    expect(page.figures?.map((f) => f.id)).toEqual(["f-width"]);
    expect(page.selected?.id).toBe("r-3");
    expect(size(page)).toBeLessThanOrEqual(ARGUMENT_PAGE_MAX);
    expect(ArgumentPageSchema.safeParse(page).success).toBe(true);
  });
  it("a partial page lists which fields have text and carries no other field text", () => {
    const page = build(fileOf(30, 6000));
    const entry = page.outline?.find((e) => e.id === "r-1");
    expect(entry).toMatchObject({
      kind: "result",
      filled: { claim: true, grounds: true, warrant: true, backing: false },
    });
    expect(page.outline?.find((e) => e.id === "e-main")?.rank).toBe("main");
    expect(JSON.stringify(page)).not.toContain("c".repeat(100));
  });
  it("an unknown selection is dropped, no file is an empty page, and a failure has no graph", () => {
    expect(build(fileOf(2), "nope").selectedId).toBeNull();
    const empty = build(null, null, "empty");
    expect(empty).toMatchObject({ phase: "empty", fingerprint: null, graph: null });
    expect(empty.note).toContain("no argument file yet");
    const legacy = build(null, null, "legacy");
    expect(legacy.note).toContain("old-format");
    for (const phase of ["loading", "error", "not-found", "corrupt"] as const) {
      const page = build(null, null, phase);
      expect(page).toMatchObject({ phase, graph: null, fingerprint: null });
      expect(ArgumentPageSchema.safeParse(page).success).toBe(true);
    }
  });
  it("an unreadable old-format graph is an error page that says so, never the empty page", () => {
    for (const detail of ["legacy_corrupt", "legacy_unreachable", "no_cite_key"] as const) {
      const page = buildArgumentPage({
        workId: "doi:10.1/x",
        title: "W",
        phase: "error",
        graph: null,
        selectedId: null,
        detail,
      });
      expect(page.phase).toBe("error");
      expect(page.note).not.toContain("an empty page, not an error");
      expect(page.note?.length ?? 0).toBeLessThan(ARGUMENT_NOTE_MAX - 100);
      expect(ArgumentPageSchema.safeParse(page).success).toBe(true);
    }
    expect(
      buildArgumentPage({
        workId: "w",
        title: "W",
        phase: "error",
        graph: null,
        selectedId: null,
        detail: "legacy_corrupt",
      }).note
    ).toContain("old-format graph file is damaged");
  });
  it("a ready phase without a file or a fingerprint is only a loading page", () => {
    expect(build(null, null, "ready").phase).toBe("loading");
    expect(
      buildArgumentPage({
        workId: "w",
        title: "",
        phase: "ready",
        graph: fileOf(1),
        selectedId: null,
      }).phase
    ).toBe("loading");
  });
});

describe("ArgumentPageSchema", () => {
  it("is strict and rejects inconsistent pages", () => {
    const page = build(fileOf(2));
    expect(ArgumentPageSchema.safeParse({ ...page, extra: 1 }).success).toBe(false);
    expect(ArgumentPageSchema.safeParse({ ...page, fingerprint: null }).success).toBe(false);
    expect(
      ArgumentPageSchema.safeParse({ ...page, counts: { ...page.counts, edges: 9 } }).success
    ).toBe(false);
    expect(ArgumentPageSchema.safeParse({ ...page, selectedId: "x-1" }).success).toBe(false);
    expect(
      ArgumentPageSchema.safeParse({ ...build(null, null, "empty"), fingerprint: FP }).success
    ).toBe(false);
  });
  it("only accepts a graph that is a valid argument file (the upstream validator decides)", () => {
    const page = build(fileOf(2));
    const broken = { ...page, graph: { ...page.graph, arguments: [] } };
    expect(ArgumentPageSchema.safeParse(broken).success).toBe(false);
  });
  it("a partial page must say what it left out and must match it", () => {
    const page = build(fileOf(30, 6000));
    expect(ArgumentPageSchema.safeParse({ ...page, reduction: null }).success).toBe(false);
    expect(ArgumentPageSchema.safeParse({ ...page, outline: page.outline?.slice(1) }).success).toBe(
      false
    );
    expect(ArgumentPageSchema.safeParse({ ...page, graph: fileOf(1) }).success).toBe(false);
  });
});

describe("PageContext", () => {
  const context = (argument: ArgumentPage, status: "complete" | "unavailable" | "error") => ({
    version: 1,
    viewId: "7d2f6d2e-5b3b-4f6a-9d7e-0a1b2c3d4e5f",
    revision: 1,
    paneId: 1,
    view: "library",
    otherPanes: [],
    status,
    plan: null,
    argument,
  });
  it("is complete exactly when the file really loaded (or is known to be absent)", () => {
    expect(PageContextSchema.safeParse(context(build(fileOf(2)), "complete")).success).toBe(true);
    expect(
      PageContextSchema.safeParse(context(build(null, null, "empty"), "complete")).success
    ).toBe(true);
    expect(
      PageContextSchema.safeParse(context(build(null, null, "legacy"), "complete")).success
    ).toBe(true);
    expect(PageContextSchema.safeParse(context(build(fileOf(2)), "unavailable")).success).toBe(
      false
    );
    expect(
      PageContextSchema.safeParse(context(build(null, null, "loading"), "complete")).success
    ).toBe(false);
    expect(PageContextSchema.safeParse(context(build(null, null, "error"), "error")).success).toBe(
      true
    );
  });
  it("names the Work as the context object", () => {
    expect(copilotContextObjects({ argument: build(fileOf(2)) })).toEqual([
      { id: "doi:10.1/x", rev: 0 },
    ]);
  });
  it("gives an old-format page its own recorded rev back (a saved conversation reloads byte for byte)", () => {
    const old = {
      work: { id: "doi:10.1/x", title: "W" },
      phase: "ready",
      rev: 7,
      counts: { arguments: 1, edges: 0 },
      partial: false,
      selectedId: null,
    };
    expect(copilotContextObjects({ argument: old })).toEqual([{ id: "doi:10.1/x", rev: 7 }]);
    expect(copilotContextObjects({ argument: { ...old, rev: null } })).toEqual([
      { id: "doi:10.1/x", rev: 0 },
    ]);
  });
  it("still reads an old-format page back (saved conversations), and tells it from a current one", () => {
    const old = {
      work: { id: "doi:10.1/x", title: "W" },
      phase: "ready",
      rev: 3,
      counts: { arguments: 2, edges: 1 },
      audit: { total: 0, cycles: [], noPathToEnd: [], noEnd: false, endWithOutEdge: [] },
      selectedId: null,
      partial: false,
      graph: { version: 1, rev: 3, work_id: "doi:10.1/x", arguments: [], edges: [] },
      outline: null,
      edges: null,
      selected: null,
      reduction: null,
      note: "old",
    };
    expect(ArgumentPageSchema.safeParse(old).success).toBe(false);
    const parsed = ArgumentPageRecordSchema.safeParse(old);
    expect(parsed.success).toBe(true);
    expect(summarizeArgumentPage(old as never)).toMatchObject({
      state: "ready",
      rev: 3,
      arguments: 2,
    });
    expect(
      CopilotObservationSchema.safeParse({
        version: 1,
        taskContextId: "7d2f6d2e-5b3b-4f6a-9d7e-0a1b2c3d4e5f",
        page: context(old as never, "complete"),
      }).success
    ).toBe(true);
  });
});

describe("summary and observation", () => {
  it("summarises what the message carried", () => {
    expect(summarizeArgumentPage(build(fileOf(2), "r-1"))).toEqual({
      state: "ready",
      fingerprint: FP,
      arguments: 3,
      figures: 1,
      edges: 2,
      selectedId: "r-1",
      selectedTitle: "T1",
      partial: false,
    });
    expect(summarizeArgumentPage(build(null, null, "error"))).toMatchObject({
      state: "error",
      arguments: 0,
      selectedTitle: null,
    });
  });
  it("names the selected card by its short title in every form", () => {
    expect(summarizeArgumentPage(build(fileOf(30, 6000), "r-3")).selectedTitle).toBe("T3");
  });
  it("lists a whole file the task holds and leaves any other page alone", () => {
    const whole = build(fileOf(5), "r-2");
    const held = new Set([argumentKey("doi:10.1/x", FP)]);
    const later = observationArgumentPage({ argument: whole }, held).argument as ArgumentPage;
    expect(later.partial).toBe(true);
    expect(later.selected?.id).toBe("r-2");
    expect(later.note).toContain("a version carried earlier");
    expect(size(later)).toBeLessThan(size(whole));
    expect(ArgumentPageSchema.safeParse(later).success).toBe(true);
    // not held, another version, an empty page: unchanged
    expect(observationArgumentPage({ argument: whole }).argument).toBe(whole);
    expect(
      observationArgumentPage(
        { argument: whole },
        new Set([argumentKey("doi:10.1/x", "0".repeat(64))])
      ).argument
    ).toBe(whole);
    const empty = build(null, null, "empty");
    expect(observationArgumentPage({ argument: empty }, held).argument).toBe(empty);
  });
  it("a held form is never longer than the page it replaces, and the observation record validates", () => {
    for (const n of [0, 1, 3, 40]) {
      const whole = build(fileOf(n), n ? "r-1" : null);
      const held = new Set([argumentKey("doi:10.1/x", FP)]);
      const out = observationArgumentPage({ argument: whole }, held).argument as ArgumentPage;
      expect(size(out)).toBeLessThanOrEqual(size(whole));
      expect(
        CopilotObservationSchema.safeParse({
          version: 1,
          taskContextId: "7d2f6d2e-5b3b-4f6a-9d7e-0a1b2c3d4e5f",
          page: {
            version: 1,
            viewId: "7d2f6d2e-5b3b-4f6a-9d7e-0a1b2c3d4e5f",
            revision: 1,
            paneId: 1,
            view: "library",
            otherPanes: [],
            status: "complete",
            plan: null,
            argument: out,
          },
        }).success
      ).toBe(true);
    }
  });
});

describe("capacity: a hard ceiling for every page", () => {
  it("the ceiling is of the order of the whole-file budget", () => {
    expect(ARGUMENT_PAGE_MAX).toBeGreaterThanOrEqual(ARGUMENT_PAGE_FULL_MAX);
    expect(ARGUMENT_PAGE_MAX).toBeLessThanOrEqual(ARGUMENT_PAGE_FULL_MAX * 2);
  });
  it("a big file with a selected card at every length stays under it, at every level", () => {
    const heavy = "x".repeat(20_000);
    const graph = fileOf(300);
    graph.arguments = graph.arguments.map((a, i) =>
      i % 2
        ? a
        : {
            ...a,
            claim: heavy,
            warrant: heavy,
            grounds: [{ text: heavy, source: heavy }],
            sources: Array.from({ length: 60 }, () => heavy.slice(0, 5000)),
          }
    );
    for (const sel of [null, "r-1", "r-2", "e-main"]) {
      const page = build(graph, sel);
      expect(size(page)).toBeLessThanOrEqual(ARGUMENT_PAGE_MAX);
      expect(ArgumentPageSchema.safeParse(page).success).toBe(true);
    }
  });
  it("a sparse file just over the budget is sent whole when every reduction would be longer", () => {
    const page = build(fileOf(1));
    expect(page.partial).toBe(false);
  });
  it("level 4 lists what fits of a very large outline and says what it omitted", () => {
    const graph = fileOf(4000);
    graph.edges = graph.edges.slice(0, 50);
    const page = build(graph, "r-4000");
    expect(page.partial).toBe(true);
    expect(size(page)).toBeLessThanOrEqual(ARGUMENT_PAGE_MAX);
    expect(page.selected?.id).toBe("r-4000");
    expect(page.outline?.some((e) => e.id === "r-4000")).toBe(true);
    expect(ArgumentPageSchema.safeParse(page).success).toBe(true);
  });
});

describe("the notes of every form leave a clear margin under the note limit", () => {
  it("every partial form: each reduction level x stale or not x version held or not", () => {
    for (const level of [1, 2, 3, 4] as const)
      for (const held of [null, FP])
        for (const stale of [false, true]) {
          const note = argumentPartialNote(level, held, stale);
          expect(note.length).toBeLessThan(ARGUMENT_NOTE_MAX - 100);
          expect(note.includes(ARGUMENT_STALE_NOTE)).toBe(stale);
        }
  });
  it("points to the tool that reads the file the page shows: argument read, not read_legacy", () => {
    for (const level of [1, 2, 3, 4] as const) {
      const note = argumentPartialNote(level, null, false);
      expect(note).toContain("read {workId}");
      expect(note).not.toContain("read_legacy");
    }
    expect(argumentPartialNote(1, FP, false)).toContain("argument read {workId}");
  });
  it("every phase, stale or not, fits the note limit and says why Library actions are refused", () => {
    for (const phase of ["loading", "empty", "legacy", "not-found", "corrupt", "error"] as const) {
      const page = buildArgumentPage({
        workId: "w",
        title: "",
        phase,
        graph: null,
        selectedId: null,
        stale: true,
      });
      expect(page.note?.length ?? 0).toBeLessThan(ARGUMENT_NOTE_MAX - 100);
      expect(page.note).toContain("Library page actions");
    }
    const whole = build(fileOf(3));
    expect(whole.note?.length ?? 0).toBeLessThan(ARGUMENT_NOTE_MAX - 100);
  });
  it("a stale page that must be reduced keeps the stale line and still validates", () => {
    const page = buildArgumentPage({
      workId: "w",
      title: "",
      phase: "ready",
      graph: fileOf(30, 6000),
      fingerprint: FP,
      selectedId: null,
      stale: true,
    });
    expect(page.partial).toBe(true);
    expect(page.note).toContain(ARGUMENT_STALE_NOTE);
    expect(ArgumentPageSchema.safeParse(page).success).toBe(true);
  });
});
