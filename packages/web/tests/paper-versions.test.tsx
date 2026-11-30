// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n";
import i18n from "../src/i18n";

// Versions (ticket 15): the list, one Version's tabs, the outline's jumps and marks, the referee's groups, the checks and the
// skill buttons — against mocked reads. Nothing here writes: the one write function is asserted never called.
const fake = vi.hoisted(() => ({
  bus: null as unknown as import("../src/api/ws-bus").WsBus & { emit: (type: "papers.changed", msg: { names: string[]; at: string }) => void },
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
const fetchPaperVersions = vi.fn();
const fetchPaperVersion = vi.fn();
const fetchPaperVersionCheck = vi.fn();
vi.mock("../src/api/papers", () => ({
  fetchPapers: vi.fn(),
  fetchPaper: (...a: unknown[]) => fetchPaper(...a),
  fetchPaperCheck: (...a: unknown[]) => fetchPaperCheck(...a),
  putPaperArgument: (...a: unknown[]) => putPaperArgument(...a),
  fetchPaperVersions: (...a: unknown[]) => fetchPaperVersions(...a),
  fetchPaperVersion: (...a: unknown[]) => fetchPaperVersion(...a),
  fetchPaperVersionCheck: (...a: unknown[]) => fetchPaperVersionCheck(...a),
}));
vi.mock("../src/api/argument-library", () => ({
  fetchLibraryGraph: async () => ({ ok: true, data: { ok: true, status: "ok", state: "ok", cards: [] } }),
}));
// the PDF engine cannot run in happy-dom: the viewer is a stand-in that shows which file it was asked for
vi.mock("../src/research/VersionPdfViewer", () => ({
  VersionPdfViewer: ({ paper, version, file, generation }: { paper: string; version: string; file: string; generation: number }) => (
    <div data-ui="paper-version-pdf" data-file={`${paper}/${version}/${file}`} data-generation={generation}>
      pdf viewer
    </div>
  ),
}));
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const matchMedia = (wide: boolean) =>
  vi.fn().mockImplementation((query: string) => ({ matches: wide && query.includes("1280"), media: query, addEventListener() {}, removeEventListener() {} }));

const { PaperView } = await import("../src/research/PaperView");
const { WorkspaceProvider } = await import("../src/argelander/workspace");
const startSkill = vi.fn();
const ws = { papers: [], currentDoc: null, setCurrentDoc: () => {}, openDoc: () => {}, pendingAnchor: null, clearPendingAnchor: () => {}, docDeleted: () => {}, startSkill } as never;
const wsNoSkill = { ...(ws as object), startSkill: undefined } as never;

const card = (id: string) => ({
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
  ...(id.startsWith("e-") ? { rank: "main", sentence: `Sentence ${id}`, reader: `Reader ${id}` } : {}),
});
const FILE = { version: 1, paper: { id: "alpha", title: "A paper" }, arguments: [card("n-law"), card("r-width"), card("e-main")], figures: [], edges: [] };
const FP = "a".repeat(64);
const paperRead = (final: unknown = { state: "absent" }) => ({
  ok: true,
  data: { ok: true, name: "alpha", argument: { state: "ok", file: FILE, fingerprint: FP, bytes: 10 }, paperMd: { state: "absent" }, versions: ["v1", "v2"], final },
});
const checkOf = () => ({ ok: true, data: { ok: true, name: "alpha", fingerprint: FP, state: "pass", errors: [], faults: [], graphRules: "ran", library: "checked", note: "" } });

const absent = { state: "absent" } as const;
const present = (bytes = 10) => ({ state: "present", bytes }) as const;
const summary = (name: string, over: Record<string, unknown> = {}) => ({
  name,
  number: name === "final" ? null : Number(name.slice(1)),
  files: { "outline.md": present(), "OUTLINE-REPORT.md": absent, "REPORT.md": present(), "CALIBRATION.md": absent, "REVIEW.md": absent, "REFEREE.md": absent },
  pdfs: [{ path: "build/main.pdf" }],
  ...over,
});
const listOf = (over: Record<string, unknown> = {}) => ({
  ok: true,
  data: { ok: true, name: "alpha", versions: [summary("v1"), summary("v2", { pdfs: [] })], final: null, ...over },
});
const OUTLINE = {
  entries: [
    { id: "intro.stake", section: "Introduction", group: "Introduction", subsection: "Why", line: 3, fields: [{ name: "cards", value: "e-main (Claim), n-law" }, { name: "kind", value: "STAKE" }, { name: "context", value: "?" }], instructions: ["State the stake."], cards: [{ id: "e-main", parts: ["Claim"] }, { id: "n-law", parts: [] }] },
    { id: "results.width", section: "Results", group: "simulation", subsection: null, line: 12, fields: [{ name: "cards", value: "r-width, r-ghost" }, { name: "kind", value: "CASE" }], instructions: [], cards: [{ id: "r-width", parts: [] }, { id: "r-ghost", parts: [] }] },
    { id: "results.again", section: "Results", group: "simulation", subsection: null, line: 20, fields: [{ name: "cards", value: "r-width" }], instructions: [], cards: [{ id: "r-width", parts: [] }] },
  ],
};
const text = (t: string) => ({ state: "ok", text: t, bytes: t.length }) as const;
const readOf = (version: string, over: Record<string, unknown> = {}) => ({
  ok: true,
  data: {
    ok: true,
    name: "alpha",
    version,
    number: Number(version.slice(1)),
    files: {
      "outline.md": text("# outline"),
      "OUTLINE-REPORT.md": absent,
      "REPORT.md": text("# Report\n\nBody **bold**\n\n<script>window.__pwned = 1</script>\n\n![remote](https://example.invalid/t.png)\n"),
      "CALIBRATION.md": absent,
      "REVIEW.md": { state: "problem", problem: { kind: "not_utf8" } },
      "REFEREE.md": text("# Referee\n\n## Classification\n\n- M1 (a) graph\n"),
    },
    outline: OUTLINE,
    referee: { state: "parsed", heading: "Classification", groups: [{ class: "a", items: ["M1 (a) the graph lacks the seed card"] }, { class: "d", items: ["M2 (d) the referee misread"] }] },
    pdfs: [{ path: "build/main.pdf" }],
    ...over,
  },
});

const renderView = (workspace: unknown = ws) =>
  render(
    <WorkspaceProvider value={workspace as never}>
      <PaperView name="alpha" proposals={null} onOpenFile={() => undefined} onOpenJudgement={() => undefined} onExit={() => undefined} />
    </WorkspaceProvider>
  );
const ui = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-ui="${id}"]`)];
const byKey = (id: string, key: string) => ui(id).find((e) => e.getAttribute("data-ui-key") === key);
const openVersions = async () => {
  await waitFor(() => expect(ui("paper-versions-toggle").length).toBe(1));
  fireEvent.click(ui("paper-versions-toggle")[0] as HTMLElement);
  await waitFor(() => expect(ui("paper-versions").length).toBe(1));
};
const tab = (label: string) => screen.getByRole("tab", { name: label });

beforeEach(() => {
  void i18n.changeLanguage("en");
  vi.stubGlobal("ResizeObserver", RO);
  window.matchMedia = matchMedia(false) as never;
  startSkill.mockReset();
  fetchPaper.mockReset().mockResolvedValue(paperRead());
  fetchPaperCheck.mockReset().mockResolvedValue(checkOf());
  putPaperArgument.mockReset();
  fetchPaperVersions.mockReset().mockResolvedValue(listOf());
  fetchPaperVersion.mockReset().mockImplementation(async (_name: string, version: string) => readOf(version));
  fetchPaperVersionCheck.mockReset().mockResolvedValue({
    ok: true,
    data: {
      ok: true,
      name: "alpha",
      version: "v2",
      runs: [
        { command: "lint-outline", state: "findings", lines: ["error: v2/outline.md: entry x names a card that is not in argument.json"], note: "the script's own lines" },
        { command: "check", state: "incomplete", lines: ["error: partial"], note: "cut by the runner. This is not a pass." },
      ],
    },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the list", () => {
  it("lists the Versions with what each holds, shows the newest first and reads it", async () => {
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-row").length).toBe(2));
    expect(within(byKey("paper-version-row", "v1") as HTMLElement).getByText("PDF")).toBeTruthy();
    expect(within(byKey("paper-version-row", "v1") as HTMLElement).getByText("outline")).toBeTruthy();
    expect(within(byKey("paper-version-row", "v2") as HTMLElement).queryByText("PDF")).toBeNull();
    await waitFor(() => expect(fetchPaperVersion).toHaveBeenCalledWith("alpha", "v2"));
    expect(byKey("paper-version-row", "v2")?.getAttribute("aria-current")).toBe("true");
    fireEvent.click(byKey("paper-version-row", "v1") as HTMLElement);
    await waitFor(() => expect(fetchPaperVersion).toHaveBeenCalledWith("alpha", "v1"));
  });

  it("says a folder that cannot be listed is not known, never that there are no Versions", async () => {
    fetchPaperVersions.mockResolvedValue(listOf({ versions: [], unlisted: "EACCES" }));
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-versions-empty").length).toBe(1));
    expect(ui("paper-versions-empty")[0]?.textContent).toContain("EACCES");
    expect(ui("paper-versions-empty")[0]?.textContent).toContain("not known");
  });

  it("flags a Version that is a link or whose files cannot be taken, and a cut listing", async () => {
    fetchPaperVersions.mockResolvedValue(
      listOf({
        truncated: true,
        versions: [summary("v1", { problem: { kind: "symbolic_link" }, pdfs: [], files: { "outline.md": { state: "problem", problem: { kind: "symbolic_link" } }, "OUTLINE-REPORT.md": absent, "REPORT.md": absent, "CALIBRATION.md": absent, "REVIEW.md": absent, "REFEREE.md": absent } })],
      })
    );
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-row").length).toBe(1));
    expect(byKey("paper-version-row", "v1")?.textContent).toContain("symbolic link");
    expect(ui("paper-versions-truncated").length).toBe(1);
  });

  it("does not say there are no Version folders when the listing was cut and none was seen", async () => {
    fetchPaperVersions.mockResolvedValue(listOf({ versions: [], truncated: true }));
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-versions-empty").length).toBe(1));
    expect(ui("paper-versions-empty")[0]?.textContent).not.toContain("no Version folders");
    expect(ui("paper-versions-empty")[0]?.textContent).toContain("there may be some");
  });

  it("says only the newest Versions are shown, and counts the real folders apart from a vN that is a link", async () => {
    fetchPaperVersions.mockResolvedValue(
      listOf({ olderOmitted: 30, versions: [summary("v31"), summary("v32", { problem: { kind: "symbolic_link" }, pdfs: [] })] })
    );
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-versions-older-omitted").length).toBe(1));
    expect(ui("paper-versions-older-omitted")[0]?.textContent).toContain("Only the newest 2 Versions are shown; 30 older ones are not");
    expect(ui("paper-versions-count")[0]?.textContent).toContain("1 Version folder");
    expect(ui("paper-versions-count")[0]?.textContent).toContain("1 more named like one but not a folder");
  });

  it("re-reads when papers.changed names this Paper", async () => {
    renderView();
    await openVersions();
    await waitFor(() => expect(fetchPaperVersions).toHaveBeenCalledTimes(1));
    changed(["other"]);
    changed(["alpha"]);
    await waitFor(() => expect(fetchPaperVersions).toHaveBeenCalledTimes(2));
  });
});

describe("an outside change shows at once", () => {
  it("reads the shown Version again when papers.changed names the Paper, though the list's answer is the same (a report rewritten in place at the same size)", async () => {
    renderView();
    await openVersions();
    await waitFor(() => expect(fetchPaperVersion).toHaveBeenCalledTimes(1));
    fetchPaperVersion.mockImplementation(async (_n: string, version: string) =>
      readOf(version, { files: { ...(readOf(version).data.files as object), "REPORT.md": text("# Report\n\nREWRITTEN") } })
    );
    changed(["other"]);
    await new Promise((r) => setTimeout(r, 30));
    expect(fetchPaperVersion).toHaveBeenCalledTimes(1);
    changed(["alpha"]);
    await waitFor(() => expect(fetchPaperVersion).toHaveBeenCalledTimes(2));
    fireEvent.click(tab("Report"));
    await waitFor(() => expect(ui("paper-version-report")[0]?.textContent).toContain("REWRITTEN"));
  });

  it("gives the PDF viewer a new generation when the Paper changed (a PDF rebuilt at the same path), and no more than once per change", async () => {
    window.matchMedia = matchMedia(true) as never;
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-pdf").length).toBe(1));
    const g0 = ui("paper-version-pdf")[0]?.getAttribute("data-generation");
    changed(["alpha"]);
    await waitFor(() => expect(ui("paper-version-pdf")[0]?.getAttribute("data-generation")).not.toBe(g0));
    const g1 = ui("paper-version-pdf")[0]?.getAttribute("data-generation");
    changed(["other"]);
    await new Promise((r) => setTimeout(r, 30));
    expect(ui("paper-version-pdf")[0]?.getAttribute("data-generation")).toBe(g1);
  });

  it("marks the shown check stale after a change and does not run it again by itself; running again clears the mark", async () => {
    renderView();
    await openVersions();
    await waitFor(() => expect(tab("Checks")).toBeTruthy());
    fireEvent.click(tab("Checks"));
    await waitFor(() => expect(ui("paper-version-run").length).toBe(2));
    expect(ui("paper-version-checks-stale").length).toBe(0);
    const runs = fetchPaperVersionCheck.mock.calls.length;
    changed(["alpha"]);
    await waitFor(() => expect(ui("paper-version-checks-stale").length).toBe(1));
    expect(fetchPaperVersionCheck.mock.calls.length).toBe(runs);
    expect(ui("paper-version-run").length).toBe(2);
    fireEvent.click(ui("paper-version-check-again")[0] as HTMLElement);
    await waitFor(() => expect(fetchPaperVersionCheck.mock.calls.length).toBe(runs + 1));
    await waitFor(() => expect(ui("paper-version-checks-stale").length).toBe(0));
  });

  it("keeps the tab and the chosen Version through a change", async () => {
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-row").length).toBe(2));
    fireEvent.click(byKey("paper-version-row", "v1") as HTMLElement);
    fireEvent.click(tab("Review"));
    await waitFor(() => expect(fetchPaperVersion).toHaveBeenCalledWith("alpha", "v1"));
    changed(["alpha"]);
    await waitFor(() => expect(fetchPaperVersion.mock.calls.filter((c) => c[1] === "v1").length).toBeGreaterThan(1));
    expect(tab("Review").getAttribute("aria-selected")).toBe("true");
    expect(byKey("paper-version-row", "v1")?.getAttribute("aria-current")).toBe("true");
  });
});

describe("which entries list a card, and the cards no entry lists", () => {
  const FILE4 = { ...FILE, arguments: [...FILE.arguments, card("r-orphan")], figures: [{ id: "fig-1", kind: "figure", file: null, shows: "a plot" }] };
  const OUT4 = {
    entries: [...OUTLINE.entries, { id: "results.fig", section: "Results", group: "simulation", subsection: null, line: 30, fields: [{ name: "cards", value: "fig-1, r-width" }], instructions: [], cards: [{ id: "fig-1", parts: [] }, { id: "r-width", parts: [] }] }],
  };
  const arrange = (outline: unknown = OUT4) => {
    fetchPaper.mockResolvedValue({ ...paperRead(), data: { ...paperRead().data, argument: { state: "ok", file: FILE4, fingerprint: FP, bytes: 10 } } });
    fetchPaperVersion.mockImplementation(async (_n: string, version: string) => readOf(version, { outline }));
  };
  const selectCard = async (id: string) => {
    fireEvent.click(ui("paper-versions-toggle")[0] as HTMLElement);
    await waitFor(() => expect(ui("argument-node").length).toBeGreaterThan(0));
    fireEvent.keyDown(ui("argument-node").find((n) => n.getAttribute("data-ui-key") === id) as HTMLElement, { key: "Enter" });
    await waitFor(() => expect(document.querySelector('[data-ui="argument-detail"]')).toBeTruthy());
  };

  it("counts only the arguments (a figure is not a card the canvas shows), and lists the argument cards no entry lists", async () => {
    arrange();
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-entry").length).toBe(4));
    expect(ui("paper-version-outline-count")[0]?.textContent).toContain("3 of the graph's 4 cards");
    const unlisted = ui("paper-version-unlisted")[0] as HTMLElement;
    expect(unlisted.textContent).toContain("r-orphan");
    expect(within(unlisted).queryByText("fig-1")).toBeNull();
    expect(byKey("paper-version-unlisted-card", "r-orphan")?.tagName).toBe("BUTTON");
    fireEvent.click(byKey("paper-version-unlisted-card", "r-orphan") as HTMLElement);
    await waitFor(() => expect(ui("paper-versions").length).toBe(0));
    await waitFor(() => expect(document.querySelector('[data-ui="argument-detail"]')).toBeTruthy());
  });

  it("names no unlisted section when every argument is listed", async () => {
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-entry").length).toBe(3));
    expect(ui("paper-version-unlisted").length).toBe(0);
  });

  it("says in the mark's tooltip WHICH entries list a card, not only how many", async () => {
    arrange();
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-entry").length).toBe(4));
    fireEvent.click(ui("paper-versions-toggle")[0] as HTMLElement);
    await waitFor(() => expect(ui("argument-node-secondary-mark").length).toBeGreaterThan(0));
    const labels = ui("argument-node-secondary-mark").map((m) => m.querySelector("title")?.textContent ?? "");
    const width = labels.find((l) => l.includes("3 outline entries")) ?? "";
    expect(width).toContain("results.width");
    expect(width).toContain("results.again");
    expect(width).toContain("results.fig");
  });

  it("lists the entries, with their sections, in the panel of a selected card; a click opens that entry in the outline", async () => {
    arrange();
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-entry").length).toBe(4));
    await selectCard("r-width");
    const section = ui("argument-outline-uses")[0] as HTMLElement;
    expect(section.textContent).toContain("results.width");
    expect(section.textContent).toContain("Results");
    const jump = within(section).getAllByRole("button").find((b) => b.getAttribute("data-ui-key") === "results.again") as HTMLElement;
    fireEvent.click(jump);
    await waitFor(() => expect(ui("paper-versions").length).toBe(1));
    await waitFor(() => expect(byKey("paper-version-entry", "results.again")?.getAttribute("data-focused")).toBe("true"));
    expect(tab("Outline").getAttribute("aria-selected")).toBe("true");
  });

  it("says in the panel of a card no entry lists that none does", async () => {
    arrange();
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-entry").length).toBe(4));
    await selectCard("r-orphan");
    expect(ui("argument-outline-uses")[0]?.textContent).toContain("No entry of v2's outline lists this card");
  });

  it("bounds the list of entries and says how many more", async () => {
    const many = {
      entries: Array.from({ length: 20 }, (_, i) => ({ id: `s.e${i}`, section: "S", group: null, subsection: null, line: i + 1, fields: [], instructions: [], cards: [{ id: "r-width", parts: [] }] })),
    };
    arrange(many);
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-entry").length).toBe(20));
    await selectCard("r-width");
    const section = ui("argument-outline-uses")[0] as HTMLElement;
    expect(within(section).getAllByRole("button").length).toBe(12);
    expect(section.textContent).toContain("8 more");
    const mark = ui("argument-node-secondary-mark").map((m) => m.querySelector("title")?.textContent ?? "").find((l) => l.includes("20 outline entries")) ?? "";
    expect(mark).toContain("and 15 more");
  });
});

describe("what the text and the report say, where upstream gives a definite source", () => {
  const PARAGRAPHS = [
    { id: "intro.stake", file: "01.tex", source: "copy", notWritten: false, words: 40 },
    { id: "results.width", file: "02.tex", source: "imitate", notWritten: false, words: 150 },
    { id: "results.again", file: "02.tex", source: "written", notWritten: false, words: 60 },
  ];
  const withBudgets = {
    entries: OUTLINE.entries.map((e, i) => ({ ...e, fields: [...e.fields, { name: "budget", value: ["30–50", "90–130", "not a budget"][i] as string }] })),
  };
  const arrange = (text: unknown) => fetchPaperVersion.mockImplementation(async (_n: string, version: string) => readOf(version, { text, outline: withBudgets }));

  it("shows the shown Version's words, copied / imitated / written and the referee's (a)-(d) counts on its row", async () => {
    arrange({ state: "ok", paragraphs: PARAGRAPHS });
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-metrics").length).toBe(1));
    const m = ui("paper-version-metrics")[0] as HTMLElement;
    expect(m.closest('[data-ui="paper-version-row"]')?.getAttribute("data-ui-key")).toBe("v2");
    expect(m.textContent).toContain("250 words");
    expect(m.textContent).toContain("copied 1");
    expect(m.textContent).toContain("imitated 1");
    expect(m.textContent).toContain("written 1");
    expect(m.textContent).toContain("(a) 1");
    expect(m.textContent).toContain("(d) 1");
    expect(m.textContent).not.toContain("(b)");
  });

  it("gives a paragraph's words against its entry's budget, and marks one outside it", async () => {
    arrange({ state: "ok", paragraphs: PARAGRAPHS });
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-entry").length).toBe(3));
    const intro = byKey("paper-version-entry", "intro.stake")?.querySelector('[data-ui="paper-version-budget"]') as HTMLElement;
    expect(intro.textContent).toContain("40 / 30–50");
    expect(intro.getAttribute("data-state")).toBe("within");
    const width = byKey("paper-version-entry", "results.width")?.querySelector('[data-ui="paper-version-budget"]') as HTMLElement;
    expect(width.textContent).toContain("150 / 90–130");
    expect(width.getAttribute("data-state")).toBe("over");
    // an entry whose budget is not `lo–hi` shows no budget, not 0
    expect(byKey("paper-version-entry", "results.again")?.querySelector('[data-ui="paper-version-budget"]')).toBeNull();
  });

  it("shows no count and no budget when the text was not read (absent or incomplete), never zeros", async () => {
    for (const text of [{ state: "absent" }, { state: "incomplete", reason: "sections/x.tex is not UTF-8" }, undefined]) {
      cleanup();
      arrange(text);
      renderView();
      await openVersions();
      await waitFor(() => expect(ui("paper-version-entry").length).toBe(3));
      expect(ui("paper-version-budget").length).toBe(0);
      const m = ui("paper-version-metrics")[0]?.textContent ?? "";
      expect(m).not.toContain("words");
      expect(m).not.toContain("copied");
    }
  });

  it("says a paragraph with no readable source line is not counted as any class", async () => {
    arrange({ state: "ok", paragraphs: [...PARAGRAPHS, { id: "x.y", file: "03.tex", source: null, notWritten: false, words: 5 }] });
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-metrics").length).toBe(1));
    expect(ui("paper-version-metrics")[0]?.textContent).toContain("1 without a source line");
  });
});

describe("the tabs", () => {
  it("shows the outline entry by entry, with the cards as jumps and the ones the graph lacks as plain text", async () => {
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-entry").length).toBe(3));
    expect(byKey("paper-version-card", "e-main")?.tagName).toBe("BUTTON");
    expect(byKey("paper-version-card-missing", "r-ghost")?.tagName).toBe("SPAN");
    expect(ui("paper-version-outline-count")[0]?.textContent).toContain("3 of the graph's 3 cards");
    // `context: ?` is made visible
    expect(document.querySelector(".rs-pv-field dd.warn")?.textContent).toBe("?");
  });

  it("jumps from an outline card to the card in the graph", async () => {
    renderView();
    await openVersions();
    await waitFor(() => expect(byKey("paper-version-card", "r-width")).toBeTruthy());
    fireEvent.click(byKey("paper-version-card", "r-width") as HTMLElement);
    await waitFor(() => expect(ui("paper-versions").length).toBe(0));
    expect((ui("paper-graph")[0] as HTMLElement).hidden).toBe(false);
    await waitFor(() => expect(document.querySelector('[data-ui="argument-detail"]')).toBeTruthy());
  });

  it("marks on the graph the cards the outline lists, and says so", async () => {
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-entry").length).toBe(3));
    fireEvent.click(ui("paper-versions-toggle")[0] as HTMLElement);
    await waitFor(() => expect(ui("paper-versions-marknote").length).toBe(1));
    await waitFor(() => expect(ui("argument-node-secondary-mark").length).toBeGreaterThan(0));
    const labels = ui("argument-node-secondary-mark").map((m) => m.querySelector("title")?.textContent ?? "");
    // r-width is listed by two entries, e-main and n-law by one each
    expect(labels.filter((l) => l.includes("2 outline entries")).length).toBe(1);
    expect(labels.filter((l) => l.includes("1 outline entry")).length).toBe(2);
  });

  it("shows a report as safe Markdown: the script and the remote image are text, not elements", async () => {
    renderView();
    await openVersions();
    await waitFor(() => expect(tab("Report")).toBeTruthy());
    fireEvent.click(tab("Report"));
    await waitFor(() => expect(ui("paper-version-report").length).toBe(1));
    const body = ui("paper-version-report")[0] as HTMLElement;
    expect(body.querySelector("strong")?.textContent).toBe("bold");
    expect(body.querySelector("script")).toBeNull();
    expect(body.querySelector("img")).toBeNull();
    expect(body.textContent).toContain("<script>");
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it("names a file that is absent and one that cannot be taken, apart", async () => {
    renderView();
    await openVersions();
    await waitFor(() => expect(tab("Calibration")).toBeTruthy());
    fireEvent.click(tab("Calibration"));
    await waitFor(() => expect(ui("paper-version-calibration-absent").length).toBe(1));
    fireEvent.click(tab("Review"));
    await waitFor(() => expect(ui("paper-version-problem").length).toBe(1));
    expect(ui("paper-version-problem")[0]?.textContent).toContain("Not UTF-8");
  });

  it("groups the referee's points by class and still shows the report", async () => {
    renderView();
    await openVersions();
    await waitFor(() => expect(tab("Referee")).toBeTruthy());
    fireEvent.click(tab("Referee"));
    await waitFor(() => expect(ui("paper-version-referee-group").length).toBe(2));
    expect(byKey("paper-version-referee-group", "a")?.textContent).toContain("The graph is wrong");
    expect(byKey("paper-version-referee-group", "d")?.textContent).toContain("The referee is wrong");
    expect(byKey("paper-version-referee-group", "b")).toBeUndefined();
    expect(ui("paper-version-referee").length).toBe(1);
  });

  it("shows an unreadable classification as written and says it could not be grouped", async () => {
    fetchPaperVersion.mockImplementation(async (_n: string, v: string) => readOf(v, { referee: { state: "unparsed", reason: "item 1 has no (a)-(d) marker" } }));
    renderView();
    await openVersions();
    await waitFor(() => expect(tab("Referee")).toBeTruthy());
    fireEvent.click(tab("Referee"));
    await waitFor(() => expect(ui("paper-version-referee-unparsed").length).toBe(1));
    expect(ui("paper-version-referee-unparsed")[0]?.textContent).toContain("item 1 has no (a)-(d) marker");
    expect(ui("paper-version-referee-group").length).toBe(0);
    expect(ui("paper-version-referee").length).toBe(1);
  });

  it("shows the checks' findings, and never an incomplete or unrun check as a pass", async () => {
    renderView();
    await openVersions();
    await waitFor(() => expect(tab("Checks")).toBeTruthy());
    fireEvent.click(tab("Checks"));
    await waitFor(() => expect(ui("paper-version-run").length).toBe(2));
    expect(byKey("paper-version-run", "lint-outline")?.textContent).toContain("error: v2/outline.md");
    expect(byKey("paper-version-run", "check")?.getAttribute("data-state")).toBe("incomplete");
    expect(byKey("paper-version-run", "check")?.textContent).toContain("incomplete, not a pass");
    expect(byKey("paper-version-run", "check")?.textContent).not.toContain("no findings");
  });
});

describe("the layout", () => {
  it("below 1280 px the PDF is a tab; from 1280 px it sits beside the tabs", async () => {
    renderView();
    await openVersions();
    await waitFor(() => expect(tab("PDF")).toBeTruthy());
    expect(ui("paper-version-pdfpane").length).toBe(0);
    fireEvent.click(tab("PDF"));
    await waitFor(() => expect(ui("paper-version-pdf").length).toBe(1));
    expect(ui("paper-version-pdf")[0]?.getAttribute("data-file")).toBe("alpha/v2/build/main.pdf");
    cleanup();
    window.matchMedia = matchMedia(true) as never;
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-pdfpane").length).toBe(1));
    expect(screen.queryByRole("tab", { name: "PDF" })).toBeNull();
    expect(document.querySelector(".rs-pv-body.wide")).toBeTruthy();
  });

  it("says a Version without a PDF has none", async () => {
    fetchPaperVersion.mockImplementation(async (_n: string, v: string) => readOf(v, { pdfs: [] }));
    window.matchMedia = matchMedia(true) as never;
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-no-pdf").length).toBe(1));
    expect(ui("paper-version-no-pdf")[0]?.textContent).toContain("no PDF");
  });

  it("says a PDF that is a link cannot be shown, and does not ask the viewer for it", async () => {
    fetchPaperVersion.mockImplementation(async (_n: string, v: string) => readOf(v, { pdfs: [{ path: "main.pdf", problem: { kind: "symbolic_link" } }] }));
    window.matchMedia = matchMedia(true) as never;
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-pdf-problem").length).toBe(1));
    expect(ui("paper-version-pdf").length).toBe(0);
  });
});

describe("the buttons", () => {
  it("offers writing another version and calibrating, each starting its skill in a new conversation, and the check", async () => {
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-write").length).toBe(1));
    fireEvent.click(ui("paper-version-write")[0] as HTMLElement);
    expect(startSkill).toHaveBeenLastCalledWith("write-paper", [{ kind: "paper", id: "alpha", label: "A paper" }]);
    fireEvent.click(ui("paper-version-calibrate")[0] as HTMLElement);
    expect(startSkill).toHaveBeenLastCalledWith("calibrate-to-library", [{ kind: "paper", id: "alpha", label: "A paper" }]);
    fireEvent.click(ui("paper-version-check")[0] as HTMLElement);
    await waitFor(() => expect(ui("paper-version-checks").length).toBe(1));
  });

  it("offers only the check when final/ exists", async () => {
    fetchPaper.mockResolvedValue(paperRead({ state: "dir" }));
    fetchPaperVersions.mockResolvedValue(listOf({ final: summary("final") }));
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-check").length).toBe(1));
    expect(ui("paper-version-write").length).toBe(0);
    expect(ui("paper-version-calibrate").length).toBe(0);
    expect(ui("paper-version-final-note")[0]?.textContent).toContain("only the check");
    expect(byKey("paper-version-row", "final")).toBeTruthy();
  });

  it("offers no new Version when it is not known whether final/ exists", async () => {
    fetchPaper.mockResolvedValue(paperRead({ state: "problem", problem: { kind: "symbolic_link" } }));
    renderView();
    await openVersions();
    await waitFor(() => expect(ui("paper-version-check").length).toBe(1));
    expect(ui("paper-version-write").length).toBe(0);
    expect(ui("paper-version-final-note")[0]?.textContent).toContain("not known");
  });

  it("offers no skill button where the host cannot start one", async () => {
    renderView(wsNoSkill);
    await openVersions();
    await waitFor(() => expect(ui("paper-version-check").length).toBe(1));
    expect(ui("paper-version-write").length).toBe(0);
  });
});

describe("it is read only", () => {
  it("never writes the graph while Versions are listed, read and checked", async () => {
    renderView();
    await openVersions();
    await waitFor(() => expect(tab("Checks")).toBeTruthy());
    fireEvent.click(tab("Checks"));
    await waitFor(() => expect(ui("paper-version-run").length).toBe(2));
    expect(putPaperArgument).not.toHaveBeenCalled();
  });
});

describe("Chinese", () => {
  it("shows the page in Chinese, with the referee's classes as the ticket words them", async () => {
    await i18n.changeLanguage("zh-CN");
    renderView();
    await openVersions();
    await waitFor(() => expect(screen.getByRole("tab", { name: "审稿" })).toBeTruthy());
    fireEvent.click(screen.getByRole("tab", { name: "审稿" }));
    await waitFor(() => expect(ui("paper-version-referee-group").length).toBe(2));
    expect(byKey("paper-version-referee-group", "a")?.textContent).toContain("图错了");
    expect(byKey("paper-version-referee-group", "d")?.textContent).toContain("审稿人错了");
    expect(ui("paper-version-write")[0]?.textContent).toBe("再写一版");
  });
});
