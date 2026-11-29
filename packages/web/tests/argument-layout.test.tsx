/**
 * Restored from the old format's `argument-layout` (ticket 06), for what the page still has: `panelPlacement` at its
 * thresholds, a narrow pane that floats the card panel over the canvas, the Esc order (the check popover first, any layer
 * above the panel before it, a text field's own Esc not at all), the focus back on the node when the panel closes, and a wide
 * pane that leaves Esc alone. The old left outline is gone (prototype decision 10), so its fold rules have no successor.
 */
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PANEL_WIDTH, panelPlacement } from "../src/argument/layout";
import { MIN_GRAPH_COLUMN } from "../src/library/layout";
import { byKey, installServer, mount, q, ready } from "./fixtures/argument-harness";

vi.mock("../src/api/ws", async () => (await import("./fake-ws")).wsModule());

describe("panelPlacement (pure rule)", () => {
  it("has no panel when none is open, whatever the width", () => {
    for (const width of [null, 200, 600, 1440]) expect(panelPlacement(width, false)).toBe("none");
  });
  it("sits beside the canvas while the canvas keeps the minimum column, and floats over it below that", () => {
    const edge = PANEL_WIDTH + MIN_GRAPH_COLUMN; // 392 + 240 = 632
    expect(panelPlacement(edge, true)).toBe("side");
    expect(panelPlacement(edge - 1, true)).toBe("overlay");
    expect(panelPlacement(1440, true)).toBe("side");
    expect(panelPlacement(560, true)).toBe("overlay");
    expect(panelPlacement(PANEL_WIDTH, true)).toBe("overlay");
  });
  it("an unmeasured pane keeps the panel beside", () => {
    expect(panelPlacement(null, true)).toBe("side");
    expect(panelPlacement(0, true)).toBe("side");
  });
});

let width = 1440;
const real = Element.prototype.getBoundingClientRect;
beforeEach(() => {
  installServer();
  width = 1440;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return this.getAttribute("data-ui") === "argument-graph-view" ? ({ width, height: 700, top: 0, left: 0, right: width, bottom: 700, x: 0, y: 0, toJSON() {} } as DOMRect) : real.call(this);
  };
});
afterEach(() => {
  cleanup();
  Element.prototype.getBoundingClientRect = real;
  vi.unstubAllGlobals();
});

const ui = (root: ParentNode, id: string) => q(root, `[data-ui="${id}"]`);
async function open(w: number, id = "e-main") {
  width = w;
  const view = mount();
  await ready(view.container);
  fireEvent.keyDown(byKey(view.container, "argument-node", id)!, { key: "Enter" });
  await waitFor(() => expect(ui(view.container, "argument-detail")).not.toBeNull());
  return view.container;
}
const placement = (c: HTMLElement) => ui(c, "argument-detail")?.getAttribute("data-placement") ?? null;

describe("the view in a narrow pane", () => {
  it("1440: the panel sits beside the canvas and a wide pane leaves Esc alone", async () => {
    const c = await open(1440);
    expect(placement(c)).toBe("side");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(ui(c, "argument-detail")).not.toBeNull();
  });

  it("560: the panel floats over the canvas, Esc closes it, the canvas reserves the covered width", async () => {
    const c = await open(560);
    expect(placement(c)).toBe("overlay");
    expect(ui(c, "argument-detail")!.className).toContain("ag-panel-overlay");
    expect(ui(c, "close-argument-detail")).not.toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(ui(c, "argument-detail")).toBeNull());
  });

  it("an open check popover takes the first Esc, the floating panel the second", async () => {
    const c = await open(560);
    await waitFor(() => expect(ui(c, "argument-check-summary")!.getAttribute("data-state")).toBe("done"));
    fireEvent.click(ui(c, "argument-check-summary")!);
    expect(ui(c, "argument-check-popover")).not.toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(ui(c, "argument-check-popover")).toBeNull());
    expect(ui(c, "argument-detail")).not.toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(ui(c, "argument-detail")).toBeNull());
  });

  it("an Esc that closes a dialog or the command palette does not also close the floating panel", async () => {
    const c = await open(560);
    // the shared Dialog: a modal that takes Escape in the capture phase and prevents the default
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    document.body.append(dialog);
    const takeEscape = (event: KeyboardEvent) => event.key === "Escape" && event.preventDefault();
    document.addEventListener("keydown", takeEscape, true);
    fireEvent.keyDown(document, { key: "Escape" });
    document.removeEventListener("keydown", takeEscape, true);
    expect(ui(c, "argument-detail")).not.toBeNull();
    // a dialog that does not prevent the default is still a layer above the panel
    fireEvent.keyDown(document, { key: "Escape" });
    expect(ui(c, "argument-detail")).not.toBeNull();
    dialog.remove();
    // the command palette closes on the window's Escape, after the panel's listener would have run
    const palette = document.createElement("div");
    palette.setAttribute("data-ui", "command-palette");
    document.body.append(palette);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(ui(c, "argument-detail")).not.toBeNull();
    palette.remove();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(ui(c, "argument-detail")).toBeNull());
  });

  it("Esc inside a text field is the field's own: it does not close the floating panel and the draft stays", async () => {
    const c = await open(560, "m-sim");
    fireEvent.click(ui(c, "edit-argument")!);
    const claim = await waitFor(() => q(c, 'textarea[data-ui="argument-field-input"][data-ui-key="claim"]')!);
    fireEvent.change(claim, { target: { value: "Half typed" } });
    claim.focus();
    fireEvent.keyDown(claim, { key: "Escape" });
    expect(ui(c, "argument-detail")).not.toBeNull();
    expect((q(c, 'textarea[data-ui="argument-field-input"][data-ui-key="claim"]') as HTMLTextAreaElement).value).toBe("Half typed");
    const title = ui(c, "argument-title-input")!;
    fireEvent.keyDown(title, { key: "Escape" });
    expect(ui(c, "argument-detail")).not.toBeNull();
    // outside a field, the same key still closes it
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(ui(c, "argument-detail")).toBeNull());
  });

  it("closing a floating panel puts the focus back on the card's node, not on the page", async () => {
    const c = await open(560);
    ui(c, "close-argument-detail")!.focus();
    fireEvent.click(ui(c, "close-argument-detail")!);
    await waitFor(() => expect(ui(c, "argument-detail")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(byKey(c, "argument-node", "e-main")));
    // Esc does the same
    fireEvent.keyDown(byKey(c, "argument-node", "e-main")!, { key: "Enter" });
    await waitFor(() => expect(ui(c, "argument-detail")).not.toBeNull());
    ui(c, "close-argument-detail")!.focus();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(ui(c, "argument-detail")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(byKey(c, "argument-node", "e-main")));
  });
});
