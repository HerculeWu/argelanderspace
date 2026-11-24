/**
 * Leaving the Writer with unsaved manuscript edits (a pane switch or close, the browser's Back, closing the tab): the
 * workspace leave guard of the Writer's pane asks the shared leave dialog; the Copilot is refused without one; a saved
 * manuscript is never asked about. Against a mocked REST api (as writer-view.test.tsx).
 */
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import type { WriterManuscript, WriterTemplate } from "@argelanderspace/contracts";
import type { LatexSourceField } from "../src/writer/latexSource";
import { askWorkspaceLeave } from "../src/argelander/workspace";
import { WriterView, type WriterViewController } from "../src/writer/WriterView";

const h = vi.hoisted(() => {
  const NOW = "2026-09-15T09:00:00.000Z";
  const template: WriterTemplate = {
    id: "aa", version: 1, label: "A&A", chip: "A&A manuscript", preamble: "\\documentclass{aa}",
    types: ["latex"], infoFields: [], frontMatter: "\\title{ {{title}} }\n\\maketitle", deps: [],
  };
  const sample = (): WriterManuscript => ({
    version: 1, id: "m_0a1b2c3d", rev: 0, template: "aa", title: "Stellar Streams", authors: [], affiliations: [],
    userPreamble: "", infoValues: {},
    cells: [{ id: "c_0ab50002", type: "latex", data: { source: "original" } }],
    comments: [], created_at: NOW, updated_at: NOW,
  } as WriterManuscript);
  const store = new Map<string, WriterManuscript>();
  const state = { gate: null as Promise<void> | null, puts: 0, renders: 0, failing: false };
  return {
    template, sample, store, state,
    reset() { store.clear(); store.set("m_0a1b2c3d", sample()); state.gate = null; state.puts = 0; state.renders = 0; state.failing = false; },
    gateNextPut() {
      let release!: () => void;
      state.gate = new Promise<void>((r) => (release = r));
      return release;
    },
    api: {
      fetchTemplates: async () => ({ templates: [template], warnings: [] }),
      fetchManuscripts: async () => ({
        manuscripts: [...store.values()].map((m) => ({ id: m.id, title: m.title, template: m.template, rev: m.rev, created_at: m.created_at, updated_at: m.updated_at })),
        warnings: [],
      }),
      fetchManuscript: async (id: string) => store.get(id) ?? null,
      probeManuscript: async (id: string) => (store.has(id) ? "found" : "missing"),
      putManuscript: async (doc: WriterManuscript) => {
        state.puts++;
        if (state.failing) return { ok: false as const, conflict: null };
        if (state.gate) { const g = state.gate; state.gate = null; await g; }
        const cur = store.get(doc.id);
        if (!cur) return { ok: false as const, conflict: null };
        if (doc.rev !== cur.rev) return { ok: false as const, conflict: cur };
        const saved = { ...doc, rev: doc.rev + 1 };
        store.set(doc.id, saved);
        return { ok: true as const, doc: saved };
      },
      deleteManuscript: async (id: string) => store.delete(id),
      uploadAsset: async (_id: string, file: File) => file.name,
      assetUrl: (id: string, name: string) => `/api/writer/manuscripts/${id}/assets/${name}`,
      fetchNumbering: async () => null,
      refreshNumbering: async () => { state.renders++; return { status: "never" as const, facts: null, lastError: null }; },
    },
  };
});

vi.mock("../src/writer/latexSource", () => ({ LatexSourceField: (p: ComponentProps<typeof LatexSourceField>) => (
  <textarea id={p.id} data-field="source" aria-label={p.label} value={p.value} onChange={(e) => p.onChange(e.target.value)} />
) }));
vi.mock("../src/api/writer", () => h.api);
vi.mock("../src/api/ws", () => ({ onWriterChanged: () => () => {} }));
vi.mock("../src/api/library", () => ({ fetchLibrary: async () => ({ data: { project: { name: "Demo", field: "Astro" }, refs: [], tags: [], graph: { nodes: [], links: [] } }, live: true }) }));

beforeEach(() => h.reset());
afterEach(cleanup);

const dialog = () => document.querySelector('[data-ui="leave-dialog"]');
const click = (ui: string) => fireEvent.click(document.querySelector(`[data-ui="${ui}"]`)!);
const stored = () => (h.store.get("m_0a1b2c3d")!.cells[0]!.data as { source: string }).source;

async function openEditor() {
  const controller: { current: WriterViewController | null } = { current: null };
  const view = render(<WriterView paneId={1} onController={(_id, c) => { controller.current = c; }} />);
  await waitFor(() => view.getByText("Stellar Streams"));
  fireEvent.click(view.getByText("Stellar Streams"));
  await waitFor(() => view.container.querySelector('[data-cell="c_0ab50002"]'));
  const cell = view.container.querySelector('[data-cell="c_0ab50002"]')!;
  fireEvent.click(cell.querySelector('[data-action="edit"]')!);
  const textarea = cell.querySelector<HTMLTextAreaElement>('textarea[data-field="source"]')!;
  return { view, controller, textarea, type: (value: string) => fireEvent.change(textarea, { target: { value } }) };
}

describe("leaving the Writer with unsaved edits", () => {
  it("asks before the pane is switched away while the edit is still waiting for its debounced save", async () => {
    const { type } = await openEditor();
    type("typed just now");
    const verdict = askWorkspaceLeave("write", 1);
    expect(verdict).not.toBe(true); // reproduction: no guard speaks, so the pane is left and the edit is dropped
    expect(stored()).toBe("original");
    await waitFor(() => expect(dialog()).toBeTruthy());
    click("leave-dialog-discard");
    expect(await verdict).toBe(true);
    // the editor goes away with the pane: the debounce that never fired does not send the discarded edit later
    cleanup();
    await new Promise((r) => setTimeout(r, 1200));
    expect(h.state.puts).toBe(0);
    expect(stored()).toBe("original");
  });

  it("the dialog sits outside the editor root, so React events from its buttons do not reach the editor's Shift+Enter render", async () => {
    const { type } = await openEditor();
    type("typed");
    const verdict = askWorkspaceLeave("write", 1);
    await waitFor(() => expect(dialog()).toBeTruthy());
    // a portal's events bubble through the React tree to the component that renders it: that must not be the editor root
    const root = document.querySelector('[data-ui="manuscript-editor"]')!;
    const stay = document.querySelector<HTMLElement>('[data-ui="leave-dialog-stay"]')!;
    expect(root.contains(stay)).toBe(false);
    fireEvent.keyDown(stay, { key: "Enter", shiftKey: true });
    await new Promise((r) => setTimeout(r, 100));
    expect(h.state.renders).toBe(0);
    click("leave-dialog-stay");
    expect(await verdict).toBe(false);
  });

  it("does not ask once the edit is saved", async () => {
    const { type } = await openEditor();
    type("saved text");
    await waitFor(() => expect(stored()).toBe("saved text"), { timeout: 2500 });
    await waitFor(() => expect(document.querySelector('[data-ui="manuscript-save-status"]')?.textContent).toContain("已保存"));
    expect(askWorkspaceLeave("write", 1)).toBe(true);
    expect(dialog()).toBeNull();
  });

  it("does not ask when nothing was edited", async () => {
    await openEditor();
    expect(askWorkspaceLeave("write", 1)).toBe(true);
  });

  it("asks while the save is in flight", async () => {
    const release = h.gateNextPut();
    const { type } = await openEditor();
    type("in flight");
    await waitFor(() => expect(h.state.puts).toBe(1), { timeout: 2500 });
    const verdict = askWorkspaceLeave("write", 1);
    expect(verdict).not.toBe(true);
    await waitFor(() => expect(dialog()).toBeTruthy());
    click("leave-dialog-stay");
    expect(await verdict).toBe(false);
    await act(async () => release());
    await waitFor(() => expect(stored()).toBe("in flight"));
  });

  it("keep editing stays: the edit is still there and is saved in the end", async () => {
    const { type, textarea } = await openEditor();
    type("keep me");
    const verdict = askWorkspaceLeave("write", 1);
    await waitFor(() => expect(dialog()).toBeTruthy());
    click("leave-dialog-stay");
    expect(await verdict).toBe(false);
    expect(dialog()).toBeNull();
    expect(textarea.value).toBe("keep me");
    await waitFor(() => expect(stored()).toBe("keep me"), { timeout: 2500 });
  });

  it("asks when the last save failed", async () => {
    const { type } = await openEditor();
    h.state.failing = true;
    type("will fail");
    await waitFor(() => expect(document.querySelector('[data-ui="manuscript-save-status"]')?.textContent).not.toContain("已保存"), { timeout: 2500 });
    await waitFor(() => expect(h.state.puts).toBe(1), { timeout: 2500 });
    await waitFor(() => expect(document.querySelector('[data-ui="manuscript-save-status"]')?.textContent).not.toContain("保存中"), { timeout: 2500 });
    const verdict = askWorkspaceLeave("write", 1);
    expect(verdict).not.toBe(true);
    await waitFor(() => expect(dialog()).toBeTruthy());
    click("leave-dialog-stay");
    expect(await verdict).toBe(false);
    expect(stored()).toBe("original");
  });

  it("the Copilot is refused without a dialog (leave_blocked) and the edit stays", async () => {
    const { type, textarea } = await openEditor();
    type("agent must not lose this");
    expect(askWorkspaceLeave("write", 1, "agent")).toBe(false);
    expect(dialog()).toBeNull();
    expect(textarea.value).toBe("agent must not lose this");
  });

  it("only the Writer pane's own view and id are asked: another pane, another view and the Doc group are not", async () => {
    const { type } = await openEditor();
    type("mine");
    expect(askWorkspaceLeave("write", 2)).toBe(true);
    expect(askWorkspaceLeave("library", 1)).toBe(true);
    expect(askWorkspaceLeave()).toBe(true);
  });

  it("closing the tab raises the browser prompt only while something is unsaved", async () => {
    const { type } = await openEditor();
    const fire = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(fire()).toBe(false);
    type("unsaved");
    expect(fire()).toBe(true);
    await waitFor(() => expect(stored()).toBe("unsaved"), { timeout: 2500 });
    await waitFor(() => expect(fire()).toBe(false));
  });
});
