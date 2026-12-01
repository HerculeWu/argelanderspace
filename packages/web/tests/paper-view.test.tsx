// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n";
import i18n from "../src/i18n";

// the real routing table of the WebSocket: the Paper view asks again when `papers.changed` names it (or on a reconnect)
const fake = vi.hoisted(() => ({
  bus: null as unknown as import("../src/api/ws-bus").WsBus & {
    emit: (type: "papers.changed", msg: { names: string[]; at: string }) => void;
  },
}));
vi.mock("../src/api/ws-instance", async () => {
  const { createFakeBus } = await import("../src/api/ws-bus");
  fake.bus = createFakeBus() as never;
  return { bus: fake.bus };
});
const changed = (names: string[]) => fake.bus.emit("papers.changed", { names, at: "2026-11-30T00:00:00Z" });

const fetchPaper = vi.fn();
const fetchPaperCheck = vi.fn();
const putPaperArgument = vi.fn();
const fetchPapers = vi.fn();
vi.mock("../src/api/papers", () => ({
  fetchPapers: (...a: unknown[]) => fetchPapers(...a),
  fetchPaper: (...a: unknown[]) => fetchPaper(...a),
  fetchPaperCheck: (...a: unknown[]) => fetchPaperCheck(...a),
  putPaperArgument: (...a: unknown[]) => putPaperArgument(...a),
  // ticket 22: the count behind the dialogs; nothing in the Versions' outlines lists any card here
  fetchPaperOutlineImpact: async () => ({ ok: true, data: { state: "exact", count: 0, versions: [], unread: [], entries: [] } }),
}));
vi.mock("../src/api/argument-library", () => ({
  fetchLibraryGraph: async () => ({ ok: true, data: { ok: true, status: "ok", state: "ok", cards: [{ id: "Alpha2020:e-main" }] } }),
}));
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const { PaperView, PaperNav } = await import("../src/research/PaperView");
const { WorkspaceProvider } = await import("../src/argelander/workspace");
// no startSkill / openArgumentLibrary here: those buttons are the workspace's, and a link that cannot work is text
const ws = { papers: [], currentDoc: null, setCurrentDoc: () => {}, openDoc: () => {}, pendingAnchor: null, clearPendingAnchor: () => {}, docDeleted: () => {} } as never;

const card = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: id.startsWith("e-") ? "end" : id.startsWith("n-") ? "native" : "result",
  title: `Title ${id}`,
  claim: `Claim ${id}`,
  grounds: [{ text: "a ground", source: "n-law" }],
  warrant: "w",
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: [],
  cites: [],
  ...(id.startsWith("e-") ? { rank: id === "e-main" ? "main" : "side", sentence: `Sentence ${id}`, reader: `Reader ${id}` } : {}),
  ...over,
});
const FILE = {
  version: 1,
  paper: { id: "alpha", title: "A paper" },
  arguments: [
    card("n-law"),
    card("r-width", {
      grounds: [
        { text: "held: a judgement", source: "tail-widths/round-1:C1" },
        { text: "unknown round", source: "other/round-9:C2" },
        { text: "a file", source: "analysis/out/v2.csv" },
        { text: "a library card", source: "Alpha2020:e-main" },
        { text: "a missing library card", source: "Alpha2020:zzz" },
        { text: "this graph", source: "n-law" },
      ],
    }),
    card("e-main"),
    card("e-side"),
  ],
  figures: [],
  edges: [],
};
const FP = "a".repeat(64);
const ok = (over: Record<string, unknown> = {}) => ({
  ok: true,
  data: { ok: true, name: "alpha", argument: { state: "ok", file: FILE, fingerprint: FP, bytes: 10 }, paperMd: { state: "ok", text: "# T\n<script>window.__x = 1</script>", bytes: 30 }, versions: ["v1"], final: { state: "absent" }, ...over },
});
const checkOf = (over: Record<string, unknown> = {}) => ({
  ok: true,
  data: { ok: true, name: "alpha", fingerprint: FP, state: "pass", errors: [], faults: [], graphRules: "ran", library: "checked", note: "", ...over },
});
const proposals = [{ name: "tail-widths", rounds: [{ round: 1, proposal: "present", record: "present" }] }] as never;

const renderView = (extra: Partial<Parameters<typeof PaperView>[0]> = {}) => {
  const onOpenFile = vi.fn();
  const onOpenJudgement = vi.fn();
  render(
    <WorkspaceProvider value={ws}>
      <PaperView name="alpha" proposals={proposals} onOpenFile={onOpenFile} onOpenJudgement={onOpenJudgement} onExit={() => undefined} {...extra} />
    </WorkspaceProvider>
  );
  return { onOpenFile, onOpenJudgement };
};
const ui = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-ui="${id}"]`)];
const byKey = (id: string, key: string) => ui(id).find((e) => e.getAttribute("data-ui-key") === key);
const select = async (id: string) => {
  await waitFor(() => expect(byKey("argument-node", id)).toBeTruthy());
  fireEvent.keyDown(byKey("argument-node", id) as HTMLElement, { key: "Enter" });
  await waitFor(() => expect(document.querySelector('[data-ui="argument-detail"]')).toBeTruthy());
};

beforeEach(() => {
  void i18n.changeLanguage("en");
  vi.stubGlobal("ResizeObserver", RO);
  fetchPaper.mockReset().mockResolvedValue(ok());
  fetchPaperCheck.mockReset().mockResolvedValue(checkOf());
  putPaperArgument.mockReset();
  fetchPapers.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the Paper list", () => {
  beforeEach(() => void i18n.changeLanguage("zh-CN"));
  const list = (over: Record<string, unknown>) => ({ ok: true, data: { folder: "ok", papers: [], total: 0, unread: 0, ...over } }) as never;
  it("says there is no papers/ folder, and that it is empty", () => {
    render(<PaperNav list={list({ folder: "absent" })} selected={null} onChoose={() => {}} />);
    expect(screen.getByText("这个 Project 还没有 papers/ 文件夹。")).toBeTruthy();
    cleanup();
    render(<PaperNav list={list({})} selected={null} onChoose={() => {}} />);
    expect(screen.getByText("papers/ 里还没有 Paper。")).toBeTruthy();
  });
  it("lists a Paper with its state, names a problem by category and a lookalike folder, and counts what it did not list", () => {
    const onChoose = vi.fn();
    render(
      <PaperNav
        selected="a"
        onChoose={onChoose}
        list={list({
          papers: [
            { name: "a", argument: "present", paperMd: "present", versions: 2, final: true },
            { name: "b", argument: "schema_invalid", paperMd: "absent", versions: 0, final: false, lookalikes: ["B"] },
            { name: "c", argument: "unknown", paperMd: "unknown", versions: 0, final: false, problem: { kind: "symbolic_link" } },
          ],
          total: 9,
          unread: 6,
        })}
      />
    );
    expect(screen.getByText("论证图")).toBeTruthy();
    expect(document.querySelector('[data-ui="paper-row"][data-ui-key="b"] .rs-standing-unknown')).toBeTruthy();
    expect(screen.getByText(/B/)).toBeTruthy();
    expect(screen.getByText(/另有 6 个 Paper/)).toBeTruthy();
    fireEvent.click(screen.getByText("b"));
    expect(onChoose).toHaveBeenCalledWith("b");
  });
  it("a failed read is not shown as an empty list", () => {
    render(<PaperNav list={{ ok: false, kind: "unreachable", detail: "x", status: 0 } as never} selected={null} onChoose={() => {}} />);
    expect(screen.queryByText("papers/ 里还没有 Paper。")).toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeTruthy();
  });
});

describe("the Paper page", () => {
  const chip = () => document.querySelector('[data-ui="argument-check-summary"]') as HTMLElement | null;
  const openChecks = async () => {
    await waitFor(() => expect(chip()?.getAttribute("data-state")).toBe("done"));
    fireEvent.click(chip() as HTMLElement);
    return document.querySelector('[data-ui="argument-check-popover"]') as HTMLElement;
  };

  it("shows a Paper's graph on the argument page, and the check as clean only when the graph rules ran", async () => {
    renderView();
    await waitFor(() => expect(ui("argument-node").length).toBe(4));
    await waitFor(() => expect(chip()?.getAttribute("data-state")).toBe("done"));
    expect(chip()?.getAttribute("data-rules")).toBe("ran");
    expect(chip()?.textContent).toContain("0 problems");
    // the page is the Paper's: its own title and crumb, no Work chrome
    expect(document.querySelector('[data-ui="argument-graph-title"]')?.textContent).toBe("A paper");
    expect(fetchPaperCheck).toHaveBeenCalled();
  });

  it("a check that stopped before the graph rules is incomplete, never passed", async () => {
    fetchPaperCheck.mockResolvedValue(checkOf({ state: "incomplete", graphRules: "partial", blocker: "x" }));
    renderView();
    const pop = await openChecks();
    expect(chip()?.textContent).not.toBe("Check passed");
    expect(pop.querySelector('[data-ui="argument-check-rules"]')?.getAttribute("data-rules")).toBe("partial");
    expect(pop.querySelector('[data-ui="argument-check-clean"]')).toBeNull();
  });

  it("keeps errors and faults apart: two kinds of finding, the cards they name are marked", async () => {
    fetchPaperCheck.mockResolvedValue(checkOf({ state: "errors", errors: ['argument "r-width": nothing uses it, so it is an End: x'], faults: ['argument "n-law": the title states 26 %'] }));
    renderView();
    const pop = await openChecks();
    const rows = [...pop.querySelectorAll<HTMLElement>('[data-ui="argument-audit-finding"]')];
    const err = rows.find((r) => r.textContent?.includes("nothing uses it")) as HTMLElement;
    const fault = rows.find((r) => r.textContent?.includes("the title states")) as HTMLElement;
    expect(err.getAttribute("data-source")).toBe("library_check");
    expect(err.className).toContain("sev-error");
    expect(fault.getAttribute("data-source")).toBe("paper_fault");
    expect(fault.className).toContain("sev-warning");
  });

  it("a graph that cannot be taken is reported by category with nothing repaired", async () => {
    fetchPaper.mockResolvedValue(ok({ argument: { state: "problem", problem: { kind: "schema_invalid", messages: ["/paper must have title"] } } }));
    renderView();
    await waitFor(() => expect(screen.getByText("argument.json cannot be used")).toBeTruthy());
    expect(screen.getByText("/paper must have title")).toBeTruthy();
    expect(ui("argument-node")).toEqual([]);
    expect(fetchPaperCheck).not.toHaveBeenCalled();
  });

  it("a Paper without a graph says so on the argument page, and is not an error", async () => {
    fetchPaper.mockResolvedValue(ok({ argument: { state: "absent" } }));
    renderView();
    await waitFor(() => expect(document.querySelector('[data-ui="argument-graph-view"]')).toBeTruthy());
    await waitFor(() => expect(document.querySelector('[data-ui="argument-graph-empty"]')).toBeTruthy());
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it("the wording is the Paper's, given by the target: the empty state names build-paper-argument; Clear keeps paper.md, the Versions and final/; a figure with a file says the page does not show Paper images", async () => {
    fetchPaper.mockResolvedValue(ok({ argument: { state: "absent" } }));
    renderView();
    await waitFor(() => expect(document.querySelector('[data-ui="argument-graph-empty"]')).toBeTruthy());
    const empty = document.querySelector('[data-ui="argument-graph-empty"]')?.textContent ?? "";
    expect(empty).toContain("build-paper-argument");
    expect(empty).not.toContain("read-a-paper");
    cleanup();
    // with a graph, the more-menu's Clear opens the page's own dialog
    fetchPaper.mockResolvedValue(ok());
    renderView();
    await waitFor(() => expect(ui("argument-node").length).toBeGreaterThan(0));
    fireEvent.click(document.querySelector('[data-ui="argument-more-menu"]') as HTMLElement);
    fireEvent.click(document.querySelector('[data-ui="clear-argument-graph"]') as HTMLElement);
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
    const dialog = document.querySelector('[role="dialog"]')?.textContent ?? "";
    expect(dialog).toContain("paper.md, the Versions and final/ stay");
    expect(dialog).not.toContain("reading.json");
    cleanup();
    // zh: the same three, in Chinese
    await i18n.changeLanguage("zh-CN");
    fetchPaper.mockResolvedValue(ok({ argument: { state: "absent" } }));
    renderView();
    await waitFor(() => expect(document.querySelector('[data-ui="argument-graph-empty"]')).toBeTruthy());
    expect(document.querySelector('[data-ui="argument-graph-empty"]')?.textContent).toContain("build-paper-argument");
  });

  it("a figure card with a file: the panel says this page does not show a Paper's image files and names the file", async () => {
    const withFigure = {
      ...FILE,
      arguments: FILE.arguments.map((a) => (a.id === "r-width" ? { ...a, grounds: [{ text: "see the figure", source: "f-1" }] } : a)),
      figures: [{ id: "f-1", kind: "figure", shows: "Fig. 1: widths", file: "figures/f-1.png" }],
    };
    fetchPaper.mockResolvedValue(ok({ argument: { state: "ok", file: withFigure, fingerprint: FP, bytes: 10 } }));
    renderView();
    await select("r-width");
    await waitFor(() => expect(document.querySelector('[data-ui="card-figure"]')).toBeTruthy());
    const text = document.querySelector('[data-ui="card-figure"]')?.textContent ?? "";
    expect(text).toContain("does not show the image files of a Paper");
    expect(text).toContain("figures/f-1.png");
    expect(text).not.toContain("only a label");
  });

  it("shows paper.md as text: a tag or a script in it is shown and never run", async () => {
    renderView();
    await waitFor(() => expect(ui("argument-node").length).toBeGreaterThan(0));
    fireEvent.click(document.querySelector('[data-ui="paper-md-toggle"]') as HTMLElement);
    const pre = screen.getByText(/window.__x = 1/).closest("pre") as HTMLElement;
    expect(pre.textContent).toContain("<script>window.__x = 1</script>");
    expect(pre.querySelector("script")).toBeNull();
    expect((window as unknown as { __x?: number }).__x).toBeUndefined();
  });

  it("reads again when papers.changed names it, and not when it names another Paper", async () => {
    renderView();
    await waitFor(() => expect(ui("argument-node").length).toBeGreaterThan(0));
    const before = fetchPaper.mock.calls.length;
    act(() => changed(["other"]));
    // the handler runs inside act (its effects flushed): a read for another Paper's change would already have been made
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchPaper.mock.calls.length).toBe(before);
    act(() => changed(["alpha"]));
    await waitFor(() => expect(fetchPaper.mock.calls.length).toBeGreaterThan(before));
  });

  it("tells the Copilot the Paper, the selected card, the fingerprint and the counts, never a card's text; a count it could not read is null", async () => {
    const pages: (import("@argelanderspace/contracts").ResearchPaperPage | null)[] = [];
    renderView({ onPage: (p) => pages.push(p) });
    await select("r-width");
    await waitFor(() => expect(pages.slice(-1)[0]?.selected?.id).toBe("r-width"));
    const last = pages.slice(-1)[0];
    expect(last).toMatchObject({ phase: "ready", name: "alpha", argumentFile: "ok", fingerprint: FP, cards: 4, edges: 0, versions: 1, selected: { id: "r-width", kind: "result" } });
    expect(JSON.stringify(last)).not.toContain("Claim r-width");
    cleanup();
    fetchPaper.mockResolvedValue({ ok: false, kind: "unreachable", detail: "x", status: 0 });
    const failed: (import("@argelanderspace/contracts").ResearchPaperPage | null)[] = [];
    renderView({ onPage: (p) => failed.push(p) });
    await waitFor(() => expect(failed.slice(-1)[0]?.phase).toBe("failed"));
    expect(failed.slice(-1)[0]).toMatchObject({ cards: null, edges: null, versions: null, fingerprint: null });
  });
});

describe("a Ground's source", () => {
  it("is a link only where it resolves: judgement, file, library card, card of this graph; the rest is text", async () => {
    const { onOpenFile, onOpenJudgement } = renderView();
    await select("r-width");
    const sources = (key: string) => [...document.querySelectorAll<HTMLElement>(`[data-ui="paper-source"][data-ui-key="${key}"]`)];
    expect(sources("judgement").map((b) => b.textContent)).toEqual(["tail-widths/round-1:C1"]);
    fireEvent.click(sources("judgement")[0] as HTMLElement);
    expect(onOpenJudgement).toHaveBeenCalledWith("tail-widths", 1, "C1");
    expect(sources("file").map((b) => b.textContent)).toEqual(["analysis/out/v2.csv"]);
    fireEvent.click(sources("file")[0] as HTMLElement);
    expect(onOpenFile).toHaveBeenCalledWith("analysis/out/v2.csv");
    // a library card: only the one library.json lists; no workspace here to open it, so text
    expect(sources("library")).toEqual([]);
    expect(screen.getByText("Alpha2020:zzz").tagName).toBe("SPAN");
    // a card of this graph selects it
    fireEvent.click(sources("node")[0] as HTMLElement);
    await waitFor(() => expect(document.querySelector('[data-ui="argument-detail"]')?.textContent).toContain("Title n-law"));
  });
});

describe("editing on the one argument page", () => {
  const typeIn = (el: Element | null, value: string) => fireEvent.change(el as HTMLElement, { target: { value } });
  const lastPut = () => putPaperArgument.mock.calls[putPaperArgument.mock.calls.length - 1] as [string, typeof FILE, string | null];

  it("an End's Sentence and Reader are saved as one whole-file write naming the fingerprint that was read", async () => {
    putPaperArgument.mockResolvedValue({ kind: "ok", fingerprint: "b".repeat(64), unchanged: false });
    renderView();
    await select("e-side");
    fireEvent.click(document.querySelector('[data-ui="edit-argument"]') as HTMLElement);
    typeIn(document.querySelector('[data-ui="argument-sentence-input"]'), "New sentence.");
    fireEvent.click(document.querySelector('[data-ui="save-argument"]') as HTMLElement);
    await waitFor(() => expect(putPaperArgument).toHaveBeenCalledTimes(1));
    const [name, value, expected] = lastPut();
    expect(name).toBe("alpha");
    expect(expected).toBe(FP);
    expect(value.arguments.find((a) => a.id === "e-side")).toMatchObject({ sentence: "New sentence." });
    expect(value.arguments.find((a) => a.id === "e-main")).toEqual(FILE.arguments.find((a) => a.id === "e-main"));
  });

  it("a conflict keeps what was typed and writes nothing over the file", async () => {
    putPaperArgument.mockResolvedValue({ kind: "conflict", fingerprint: "c".repeat(64), current: null });
    renderView();
    await select("e-side");
    fireEvent.click(document.querySelector('[data-ui="edit-argument"]') as HTMLElement);
    typeIn(document.querySelector('[data-ui="argument-sentence-input"]'), "My sentence");
    fireEvent.click(document.querySelector('[data-ui="save-argument"]') as HTMLElement);
    await waitFor(() => expect(putPaperArgument).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((document.querySelector('[data-ui="argument-sentence-input"]') as HTMLTextAreaElement | null)?.value).toBe("My sentence"));
    expect(putPaperArgument).toHaveBeenCalledTimes(1);
  });
});
