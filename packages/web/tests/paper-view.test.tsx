// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n";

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
}));
vi.mock("../src/api/argument-library", () => ({
  fetchLibraryGraph: async () => ({ ok: true, data: { ok: true, status: "ok", state: "ok", cards: [{ id: "Alpha2020:e-main" }] } }),
}));
// the canvas is the argument page's own (tested there): here a card is a button
vi.mock("../src/argument/ArgumentGraphCanvas", () => ({
  ArgumentGraphCanvas: ({ file, onSelect, marks }: { file: { arguments: { id: string }[] }; onSelect: (id: string) => void; marks: { findings: Map<string, number>; drafts: Set<string> } }) => (
    <div data-testid="canvas">
      {file.arguments.map((a) => (
        <button key={a.id} type="button" data-testid={`node-${a.id}`} onClick={() => onSelect(a.id)}>
          {a.id}
          {(marks.findings.get(a.id) ?? 0) > 0 ? "!" : ""}
          {marks.drafts.has(a.id) ? "✎" : ""}
        </button>
      ))}
    </div>
  ),
}));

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
      <PaperView name="alpha" proposals={proposals} onOpenFile={onOpenFile} onOpenJudgement={onOpenJudgement} {...extra} />
    </WorkspaceProvider>
  );
  return { onOpenFile, onOpenJudgement };
};
const select = async (id: string) => {
  await waitFor(() => expect(screen.getByTestId(`node-${id}`)).toBeTruthy());
  fireEvent.click(screen.getByTestId(`node-${id}`));
};

beforeEach(() => {
  fetchPaper.mockReset().mockResolvedValue(ok());
  fetchPaperCheck.mockReset().mockResolvedValue(checkOf());
  putPaperArgument.mockReset();
  fetchPapers.mockReset();
});
afterEach(cleanup);

describe("the Paper list", () => {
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
  it("shows a Paper's graph, its counts and the check chip as passed only when the graph rules ran", async () => {
    renderView();
    await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
    await waitFor(() => expect(screen.getByText("检查通过")).toBeTruthy());
  });

  it("a check that stopped before the graph rules is incomplete, never passed", async () => {
    fetchPaperCheck.mockResolvedValue(checkOf({ state: "incomplete", graphRules: "partial", blocker: "x" }));
    renderView();
    await waitFor(() => expect(screen.getByText("检查未完成")).toBeTruthy());
    expect(screen.queryByText("检查通过")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "检查" }));
    expect(screen.getByText("图规则没有跑")).toBeTruthy();
  });

  it("keeps errors and faults apart", async () => {
    fetchPaperCheck.mockResolvedValue(checkOf({ state: "errors", errors: ['argument "r-width": nothing uses it, so it is an End: x'], faults: ['argument "n-law": the title states 26 %'] }));
    renderView();
    await waitFor(() => expect(screen.getByText("1 个 error")).toBeTruthy());
    fireEvent.click(screen.getByRole("tab", { name: "检查" }));
    const errors = screen.getByText(/nothing uses it/).closest("ul") as HTMLElement;
    const faults = screen.getByText(/the title states/).closest("ul") as HTMLElement;
    expect(errors).not.toBe(faults);
    expect(within(errors).queryByText(/the title states/)).toBeNull();
    // a finding that names a card is marked on the canvas
    expect(screen.getByTestId("node-r-width").textContent).toContain("!");
  });

  it("a graph that cannot be taken is reported by category with nothing repaired", async () => {
    fetchPaper.mockResolvedValue(ok({ argument: { state: "problem", problem: { kind: "schema_invalid", messages: ["/paper must have title"] } } }));
    renderView();
    await waitFor(() => expect(screen.getByText("argument.json 无法使用")).toBeTruthy());
    expect(screen.getByText("/paper must have title")).toBeTruthy();
    expect(screen.queryByTestId("canvas")).toBeNull();
    expect(fetchPaperCheck).not.toHaveBeenCalled();
  });

  it("a Paper without a graph says so, and is not an error", async () => {
    fetchPaper.mockResolvedValue(ok({ argument: { state: "absent" } }));
    renderView();
    await waitFor(() => expect(screen.getByText(/还没有 argument.json/)).toBeTruthy());
  });

  it("shows paper.md as text: a tag or a script in it is shown and never run", async () => {
    renderView();
    await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
    fireEvent.click(screen.getByRole("tab", { name: "paper.md" }));
    const pre = screen.getByText(/window.__x = 1/).closest("pre") as HTMLElement;
    expect(pre.textContent).toContain("<script>window.__x = 1</script>");
    expect(pre.querySelector("script")).toBeNull();
    expect((window as unknown as { __x?: number }).__x).toBeUndefined();
  });

  it("reads again when papers.changed names it, and not when it names another Paper", async () => {
    renderView();
    await waitFor(() => expect(fetchPaper).toHaveBeenCalledTimes(1));
    act(() => changed(["other"]));
    await new Promise((r) => setTimeout(r, 30));
    expect(fetchPaper).toHaveBeenCalledTimes(1);
    act(() => changed(["alpha"]));
    await waitFor(() => expect(fetchPaper).toHaveBeenCalledTimes(2));
    act(() => changed([]));
    await waitFor(() => expect(fetchPaper).toHaveBeenCalledTimes(3));
  });
});

describe("a Ground's source", () => {
  const sourceButtons = () => screen.queryAllByTestId("never");
  it("is a link only where it resolves: judgement, file, library card, card of this graph; the rest is text", async () => {
    const { onOpenFile, onOpenJudgement } = renderView();
    await select("r-width");
    const byKey = (key: string) => Array.from(document.querySelectorAll(`[data-ui="paper-source"][data-ui-key="${key}"]`)) as HTMLElement[];
    // judgement: only the round the proposals list has
    expect(byKey("judgement").map((b) => b.textContent)).toEqual(["tail-widths/round-1:C1"]);
    fireEvent.click(byKey("judgement")[0] as HTMLElement);
    expect(onOpenJudgement).toHaveBeenCalledWith("tail-widths", 1, "C1");
    // file
    expect(byKey("file").map((b) => b.textContent)).toEqual(["analysis/out/v2.csv"]);
    fireEvent.click(byKey("file")[0] as HTMLElement);
    expect(onOpenFile).toHaveBeenCalledWith("analysis/out/v2.csv");
    // library card: only the one library.json lists (no workspace here to open it: shown as text)
    expect(byKey("library")).toEqual([]);
    expect(screen.getByText("Alpha2020:zzz").tagName).toBe("SPAN");
    // a card of this graph selects it
    fireEvent.click(byKey("node")[0] as HTMLElement);
    await waitFor(() => expect(screen.getByText("Title n-law")).toBeTruthy());
    expect(sourceButtons()).toEqual([]);
  });
});

describe("editing an End", () => {
  const setRank = (value: string) => fireEvent.change(document.querySelector('[data-ui="paper-end-rank"]') as HTMLElement, { target: { value } });

  it("saves Rank, Sentence and Reader as one whole-file write naming the fingerprint that was read", async () => {
    putPaperArgument.mockResolvedValue({ kind: "ok", fingerprint: "b".repeat(64), unchanged: false });
    renderView();
    await select("e-side");
    fireEvent.change(document.querySelector('[data-ui="paper-end-sentence"]') as HTMLElement, { target: { value: "New sentence." } });
    fireEvent.change(document.querySelector('[data-ui="paper-end-reader"]') as HTMLElement, { target: { value: "Everybody." } });
    setRank("secondary");
    fireEvent.click(document.querySelector('[data-ui="paper-end-save"]') as HTMLElement);
    await waitFor(() => expect(putPaperArgument).toHaveBeenCalledTimes(1));
    const [name, value, expected] = putPaperArgument.mock.calls[0] as [string, typeof FILE, string];
    expect(name).toBe("alpha");
    expect(expected).toBe(FP);
    const side = value.arguments.find((a) => a.id === "e-side") as Record<string, unknown>;
    expect(side).toMatchObject({ rank: "secondary", sentence: "New sentence.", reader: "Everybody." });
    // nothing else of the file changed
    expect(value.arguments.find((a) => a.id === "e-main")).toEqual(FILE.arguments.find((a) => a.id === "e-main"));
    expect(value.arguments.find((a) => a.id === "r-width")).toEqual(FILE.arguments.find((a) => a.id === "r-width"));
  });

  it("the exactly-one-main rule is said at once: making another End main moves the main in one save; leaving none is refused", async () => {
    putPaperArgument.mockResolvedValue({ kind: "ok", fingerprint: "b".repeat(64), unchanged: false });
    renderView();
    await select("e-side");
    setRank("main");
    expect(document.querySelector('[data-ui="paper-main-swap"]')?.textContent).toContain("e-main");
    fireEvent.click(document.querySelector('[data-ui="paper-end-save"]') as HTMLElement);
    await waitFor(() => expect(putPaperArgument).toHaveBeenCalled());
    const value = (putPaperArgument.mock.calls[0] as [string, typeof FILE])[1];
    expect(value.arguments.filter((a) => (a as { rank?: string }).rank === "main").map((a) => a.id)).toEqual(["e-side"]);
    expect((value.arguments.find((a) => a.id === "e-main") as { rank?: string }).rank).toBe("secondary");
    cleanup();
    putPaperArgument.mockClear();
    renderView();
    await select("e-main");
    setRank("side");
    expect(document.querySelector('[data-ui="paper-main-none"]')).toBeTruthy();
    expect((document.querySelector('[data-ui="paper-end-save"]') as HTMLButtonElement).disabled).toBe(true);
    expect(putPaperArgument).not.toHaveBeenCalled();
  });

  it("a conflict keeps what was typed, shows the file's current values, and writes nothing over it", async () => {
    const current = { ...FILE, arguments: FILE.arguments.map((a) => (a.id === "e-side" ? { ...a, sentence: "Changed by an agent" } : a)) };
    putPaperArgument.mockResolvedValue({ kind: "conflict", fingerprint: "c".repeat(64), current });
    renderView();
    await select("e-side");
    fireEvent.change(document.querySelector('[data-ui="paper-end-sentence"]') as HTMLElement, { target: { value: "My sentence" } });
    fireEvent.click(document.querySelector('[data-ui="paper-end-save"]') as HTMLElement);
    await waitFor(() => expect(document.querySelector('[data-ui="paper-conflict"]')).toBeTruthy());
    expect((document.querySelector('[data-ui="paper-end-sentence"]') as HTMLTextAreaElement).value).toBe("My sentence");
    expect(screen.getByText("Changed by an agent")).toBeTruthy();
    expect(putPaperArgument).toHaveBeenCalledTimes(1);
  });

  it("a refused or failed write says so and keeps the input; nothing is shown as saved", async () => {
    putPaperArgument.mockResolvedValue({ kind: "refused", detail: "x" });
    renderView();
    await select("e-side");
    fireEvent.change(document.querySelector('[data-ui="paper-end-reader"]') as HTMLElement, { target: { value: "R" } });
    fireEvent.click(document.querySelector('[data-ui="paper-end-save"]') as HTMLElement);
    await waitFor(() => expect(document.querySelector('[data-ui="paper-save-error"]')).toBeTruthy());
    expect((document.querySelector('[data-ui="paper-end-reader"]') as HTMLTextAreaElement).value).toBe("R");
  });
});
