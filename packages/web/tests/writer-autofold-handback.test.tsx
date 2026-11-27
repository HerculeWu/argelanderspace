/**
 * The Writer's side panels fold on their own when the pane is too narrow (writerAutoFold); what is set by hand wins
 * until the width class changes. The hand-back must happen in the render that sees the new class: a hand-made fold
 * landing in the commit that first shows it (before any passive effect) is the user's and must survive (ticket 09,
 * the same window as the Readers' hook, web-test-flake 08). Not layout evidence (happy-dom).
 */
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useLayoutEffect, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WriterManuscript, WriterTemplate } from "@argelanderspace/contracts";
import type { LatexSourceField } from "../src/writer/latexSource";
import { WriterView } from "../src/writer/WriterView";

const ID = "m_0a1b2c3d";

const h = vi.hoisted(() => {
  const sample = (): WriterManuscript =>
    ({
      version: 1, id: "m_0a1b2c3d", rev: 0, template: "report", title: "Stellar Streams", authors: [], affiliations: [], userPreamble: "", infoValues: {},
      cells: [{ id: "c_0ab50001", type: "latex", data: { source: "First paragraph." } }],
      comments: [], created_at: "2026-09-15T09:00:00.000Z", updated_at: "2026-09-15T09:00:00.000Z",
    }) as WriterManuscript;
  const templates: WriterTemplate[] = [
    { id: "report", version: 1, label: "Generic Report", chip: "Generic report", preamble: "", types: ["latex", "figure"], infoFields: [], frontMatter: "", deps: [] } as WriterTemplate,
  ];
  // the hand-made fold: the outline toggle presses itself in the layout phase of the commit that first shows the outline folded
  const hook = { armed: false };
  return {
    hook,
    api: {
      fetchTemplates: async () => ({ templates, warnings: [] }),
      fetchManuscripts: async () => ({ manuscripts: [{ id: ID, title: "Stellar Streams", template: "report", rev: 0, created_at: "", updated_at: "" }], warnings: [] }),
      fetchManuscript: async () => sample(),
      probeManuscript: async () => "found" as const,
      createManuscript: async () => { throw new Error("unused"); },
      putManuscript: async (doc: WriterManuscript) => ({ ok: true as const, doc: { ...doc, rev: doc.rev + 1 } }),
      deleteManuscript: async () => true,
      uploadAsset: async (_id: string, file: File) => file.name,
      assetUrl: (id: string, name: string) => `/a/${id}/${name}`,
      fetchNumbering: async () => null,
      refreshNumbering: vi.fn(async () => ({ status: "never" as const, facts: null, lastError: null })),
      exportUrl: (id: string) => `/export/${id}`,
    },
  };
});

vi.mock("../src/writer/latexSource", () => ({ LatexSourceField: (p: ComponentProps<typeof LatexSourceField>) => (
  <textarea id={p.id} data-field="source" aria-label={p.label} value={p.value} onChange={(e) => p.onChange(e.target.value)} />
) }));
vi.mock("../src/api/writer", () => h.api);
vi.mock("../src/api/ws", () => ({ onWriterChanged: () => () => {} }));
vi.mock("../src/ui", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/ui")>();
  const ActionButton = (props: ComponentProps<typeof orig.ActionButton>) => {
    const ui = (props as { "data-ui"?: string })["data-ui"];
    useLayoutEffect(() => {
      if (ui === "toggle-writer-outline" && h.hook.armed && document.querySelector('[data-ui="writer-outline-panel"]')?.className.includes("collapsed")) {
        h.hook.armed = false;
        props.onClick?.({} as never);
      }
    });
    return <orig.ActionButton {...props} />;
  };
  return { ...orig, ActionButton };
});

let width = 1400;
const observers = new Set<() => void>();
const real = Element.prototype.getBoundingClientRect;
beforeEach(() => {
  width = 1400;
  h.hook.armed = false;
  (globalThis as { fetch: unknown }).fetch = vi.fn(async () => new Response(JSON.stringify({ refs: [] }), { status: 200 }));
  vi.stubGlobal("ResizeObserver", class { constructor(private cb: () => void) {} observe() { observers.add(this.cb); } unobserve() {} disconnect() { observers.delete(this.cb); } });
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return this.classList.contains("writer-root") ? ({ width, height: 600, top: 0, left: 0, right: width, bottom: 600, x: 0, y: 0, toJSON() {} } as DOMRect) : real.call(this);
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Element.prototype.getBoundingClientRect = real;
  observers.clear();
});

const panel = (view: ReturnType<typeof render>, ui: string) => view.container.querySelector(`[data-ui="${ui}"]`)!.className.includes("collapsed");
const folds = (view: ReturnType<typeof render>) => [panel(view, "writer-outline-panel"), panel(view, "writer-reference-panel")];
async function open(view: ReturnType<typeof render>, controller: { current: { apply: (a: unknown) => Promise<unknown> } | null }) {
  await waitFor(() => expect(controller.current).not.toBeNull());
  expect(await controller.current?.apply({ action: "open_manuscript", manuscriptId: ID })).toEqual({ ok: true });
  await waitFor(() => expect(view.container.querySelector('[data-ui="writer-outline-panel"]')).not.toBeNull());
}
const resize = async (w: number) => { width = w; await act(async () => { for (const cb of [...observers]) cb(); }); };
const mount = () => {
  const controller: { current: { apply: (a: unknown) => Promise<unknown> } | null } = { current: null };
  const view = render(<WriterView paneId={1} onContext={() => {}} onController={(_p, c) => { controller.current = c as never; }} />);
  return { view, controller };
};

describe("the Writer's panels and the width class", () => {
  it("a hand-made fold in the commit that first shows the narrow auto-fold survives the hand-back", async () => {
    // 600 px: the outline folds on its own; its toggle unfolds it in the layout phase of the commit that shows it folded
    width = 1400;
    const { view, controller } = mount();
    await open(view, controller);
    expect(folds(view)).toEqual([false, false]);
    h.hook.armed = true;
    await resize(600);
    await waitFor(() => expect(folds(view)).toEqual([false, false]));
  });

  it("a width class change hands the layout back: a hand-made unfold does not survive wide and narrow again", async () => {
    width = 500;
    const { view, controller } = mount();
    await open(view, controller);
    await resize(500);
    await waitFor(() => expect(folds(view)).toEqual([true, true]));
    await act(async () => { await controller.current?.apply({ action: "set_writer_panel", panel: "outline", collapsed: false }); });
    await waitFor(() => expect(folds(view)).toEqual([false, true]));
    await resize(1400);
    await waitFor(() => expect(folds(view)).toEqual([false, false]));
    // narrow again: were the hand-made value kept across the class change, the outline would still be open here
    await resize(500);
    await waitFor(() => expect(folds(view)).toEqual([true, true]));
  });
});
