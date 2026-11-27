/**
 * The argument graph's outline folds on its own while the panel is open in a narrow pane; a manual unfold wins until
 * the automatic choice changes. The hand-back must happen in the render that sees the change: an unfold landing in the
 * commit that first shows the folded rail (before any passive effect) is the user's and must survive (ticket 09, the
 * same window as the Readers' hook, web-test-flake 08). Not layout evidence (happy-dom).
 */
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { type ComponentProps, useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n";
import i18n from "../src/i18n";
import { ArgumentGraphMode } from "../src/argument/ArgumentGraphMode";
import type { LibraryRef } from "../src/library/types";
import { ARGUMENT_FIXTURES } from "./fixtures/argument-graphs";

vi.mock("../src/api/ws", async () => (await import("./fake-ws")).wsModule());

const hook = vi.hoisted(() => ({ armed: false }));
// the rail's expand button unfolds the outline in its own layout phase: the commit that first shows the rail
vi.mock("../src/ui", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/ui")>();
  const ActionButton = (props: ComponentProps<typeof orig.ActionButton>) => {
    const ui = (props as { "data-ui"?: string })["data-ui"];
    useLayoutEffect(() => {
      if (ui === "expand-argument-outline" && hook.armed) {
        hook.armed = false;
        props.onClick?.({} as never);
      }
    });
    return <orig.ActionButton {...props} />;
  };
  return { ...orig, ActionButton };
});

const WORK_ID = "arxiv:0000.00001";
const WORK: LibraryRef = { id: WORK_ID, title: "合成星团论文", authors: "Zhang, Li & Wang", year: 2024, venue: "ApJ", type: "article", cite: "zhang2024", tags: [], pdf: false, read: false, star: false, doc_ids: ["arxiv-0000.00001"] };

let width = 1440;
const observers = new Set<() => void>();
class RO {
  private readonly run = () => this.cb();
  constructor(private cb: () => void) {}
  observe(el: Element) {
    if (el.getAttribute("data-ui") === "argument-graph-view") observers.add(this.run);
  }
  unobserve() {}
  disconnect() {
    observers.delete(this.run);
  }
}
const real = Element.prototype.getBoundingClientRect;
const resize = async (next: number) => {
  width = next;
  await act(async () => observers.forEach((cb) => cb()));
};
const ui = (root: ParentNode, id: string) => root.querySelector<HTMLElement>(`[data-ui="${id}"]`);

beforeEach(() => {
  void i18n.changeLanguage("zh-CN");
  width = 1440;
  vi.stubGlobal("ResizeObserver", RO);
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return this.getAttribute("data-ui") === "argument-graph-view" ? ({ width, height: 700, top: 0, left: 0, right: width, bottom: 700, x: 0, y: 0, toJSON() {} } as DOMRect) : real.call(this);
  };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(ARGUMENT_FIXTURES.clean()), { status: 200, headers: { "Content-Type": "application/json" } })));
});
afterEach(() => {
  cleanup();
  Element.prototype.getBoundingClientRect = real;
  vi.unstubAllGlobals();
});

async function mount(w: number) {
  width = w;
  const view = render(<ArgumentGraphMode workId={WORK_ID} work={WORK} onExit={() => {}} onOpenDoc={() => {}} />);
  await waitFor(() => expect(ui(view.container, "argument-graph-view")!.getAttribute("data-phase")).toBe("ready"));
  return view;
}
const select = (c: HTMLElement, id: string) => fireEvent.click(c.querySelector(`[data-ui="argument-outline-row"][data-ui-key="${id}"]`)!);


describe("the argument outline and the automatic fold", () => {
  beforeEach(() => { hook.armed = false; });

  it("an unfold in the commit that first shows the folded rail survives the hand-back", async () => {
    const { container } = await mount(1440);
    select(container, "e1");
    await waitFor(() => expect(ui(container, "argument-detail")).not.toBeNull());
    expect(ui(container, "argument-side")).not.toBeNull();
    hook.armed = true;
    await resize(900);
    await waitFor(() => expect(ui(container, "argument-side")).not.toBeNull());
    expect(ui(container, "expand-argument-outline")).toBeNull();
  });

  it("a change of the automatic fold hands the outline back: a manual unfold does not survive wide and narrow again", async () => {
    const { container } = await mount(900);
    select(container, "e1");
    await waitFor(() => expect(ui(container, "expand-argument-outline")).not.toBeNull());
    await act(async () => { ui(container, "expand-argument-outline")!.click(); });
    expect(ui(container, "argument-side")).not.toBeNull();
    await resize(1440);
    expect(ui(container, "argument-side")).not.toBeNull();
    // narrow again: were the manual unfold kept across the change, the outline would still be open here
    await resize(900);
    await waitFor(() => expect(ui(container, "argument-side")).toBeNull());
    expect(ui(container, "expand-argument-outline")).not.toBeNull();
  });
});
