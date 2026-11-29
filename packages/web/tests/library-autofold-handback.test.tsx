/**
 * The Library's work list folds on its own while a detail is open in a narrow pane; a manual unfold wins until the
 * width class changes. The hand-back must happen in the render that sees the new class: an unfold landing in the commit
 * that first shows the folded rail (before any passive effect) is the user's and must survive (ticket 09, the same
 * window as the Readers' hook, web-test-flake 08). Not layout evidence (happy-dom).
 */
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { type ComponentProps, useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceProvider, type Workspace } from "../src/argelander/workspace";
import { LibraryView } from "../src/library/LibraryView";
import type { LibraryData, LibraryRef } from "../src/library/types";

vi.mock("../src/api/ws", () => ({ onArgumentGraphChanged: () => () => {}, onArgumentChanged: () => () => {}, onLibraryChanged: () => () => {}, onJobEvent: () => () => {} }));

const hook = vi.hoisted(() => ({ armed: false }));
// the rail's expand button unfolds the list in its own layout phase: the commit that first shows the rail
vi.mock("../src/ui", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/ui")>();
  const ActionButton = (props: ComponentProps<typeof orig.ActionButton>) => {
    const ui = (props as { "data-ui"?: string })["data-ui"];
    useLayoutEffect(() => {
      if (ui === "expand-library-sidebar" && hook.armed) {
        hook.armed = false;
        props.onClick?.({} as never);
      }
    });
    return <orig.ActionButton {...props} />;
  };
  return { ...orig, ActionButton };
});

const REFS: LibraryRef[] = [1, 2, 3].map((n) => ({
  id: `w${n}`,
  title: `Paper ${n}`,
  authors: "Able",
  year: 2020 + n,
  venue: "ApJ",
  type: "article",
  cite: `able${n}`,
  tags: [],
  pdf: false,
  read: false,
  star: false,
}));
const PAYLOAD: LibraryData = {
  project: { name: "Test" },
  refs: REFS,
  tags: [],
  graph: { nodes: REFS.map((r) => ({ id: r.cite, ref: r.id, y: r.year, c: 1, a: r.authors, v: r.venue, t: r.title })), links: [] },
};
const WORKSPACE: Workspace = {
  papers: [],
  currentDoc: null,
  setCurrentDoc: () => {},
  openDoc: () => {},
  pendingAnchor: null,
  clearPendingAnchor: () => {},
  docDeleted: () => {},
  tweaks: { theme: "dark", accent: "azure", density: "regular", labels: true },
};

let width = 612;
const observers = new Set<() => void>();
class RO {
  private readonly run = () => this.cb();
  constructor(private cb: () => void) {}
  observe(el: Element) {
    // only the pane's own width matters here; the graph canvas has its own observer, which stays idle
    if (el.getAttribute("data-ui") === "library-view") {
      observers.add(this.run);
    }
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
const ui = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-ui="${id}"]`);

beforeEach(() => {
  width = 612;
  vi.stubGlobal("ResizeObserver", RO);
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return this.getAttribute("data-ui") === "library-view" ? ({ width, height: 600, top: 0, left: 0, right: width, bottom: 600, x: 0, y: 0, toJSON() {} } as DOMRect) : real.call(this);
  };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => (String(input) === "/api/library" ? ({ ok: true, json: async () => PAYLOAD } as Response) : ({ ok: false, status: 404, json: async () => ({}) } as unknown as Response))));
});
afterEach(() => {
  cleanup();
  Element.prototype.getBoundingClientRect = real;
  vi.unstubAllGlobals();
});


async function open() {
  const view = render(
    <WorkspaceProvider value={WORKSPACE}>
      <LibraryView />
    </WorkspaceProvider>
  );
  await waitFor(() => expect(ui(view.container, "work-detail")).not.toBeNull());
  return view;
}

describe("the Library's work list and the width class", () => {
  beforeEach(() => { hook.armed = false; });

  it("an unfold in the commit that first shows the folded rail survives the hand-back", async () => {
    width = 1200;
    const { container } = await open();
    expect(ui(container, "library-sidebar")).not.toBeNull();
    hook.armed = true;
    await resize(612);
    await waitFor(() => expect(ui(container, "library-sidebar")).not.toBeNull());
    expect(ui(container, "expand-library-sidebar")).toBeNull();
  });

  it("a width class change hands the list back to the automatic fold: a manual unfold does not survive wide and narrow again", async () => {
    width = 612;
    const { container } = await open();
    await waitFor(() => expect(ui(container, "expand-library-sidebar")).not.toBeNull());
    await act(async () => { ui(container, "expand-library-sidebar")!.click(); });
    expect(ui(container, "library-sidebar")).not.toBeNull();
    await resize(1200);
    expect(ui(container, "library-sidebar")).not.toBeNull();
    // narrow again: were the manual unfold kept across the class change, the list would still be open here
    await resize(612);
    await waitFor(() => expect(ui(container, "library-sidebar")).toBeNull());
    expect(ui(container, "expand-library-sidebar")).not.toBeNull();
  });
});
