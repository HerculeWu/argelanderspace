/**
 * useAutoFoldedPanels hands the layout back to the automatic choice when the pane's width class changes. That hand-back
 * must happen in the same render that sees the new class: a hand-made fold set in the commit that first shows the new
 * class (before any passive effect could run) is the user's, not stale, and must survive.
 */
import { act, cleanup, render } from "@testing-library/react";
import { useLayoutEffect, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAutoFoldedPanels } from "../src/doc/auto-fold";

let width = 1000;
const observers = new Set<() => void>();
const real = Element.prototype.getBoundingClientRect;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { constructor(private cb: () => void) {} observe() { observers.add(this.cb); } unobserve() {} disconnect() { observers.delete(this.cb); } });
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return this.classList.contains("pane") ? ({ width, height: 600, top: 0, left: 0, right: width, bottom: 600, x: 0, y: 0, toJSON() {} } as DOMRect) : real.call(this);
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Element.prototype.getBoundingClientRect = real;
  observers.clear();
});

let api: ReturnType<typeof useAutoFoldedPanels>;
/** `unfoldInCommit`: the left panel is unfolded by hand in the layout phase of the first commit that shows it auto-folded. */
function Harness({ unfoldInCommit }: { unfoldInCommit: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const hook = useAutoFoldedPanels(ref);
  api = hook;
  const done = useRef(false);
  useLayoutEffect(() => {
    if (unfoldInCommit && !done.current && hook.collapsedLeft) {
      done.current = true;
      hook.setPanelCollapsed("left", false);
    }
  });
  return <div ref={ref} className="pane" data-left={String(hook.collapsedLeft)} data-right={String(hook.collapsedRight)} />;
}
const state = () => {
  const el = document.querySelector(".pane")!;
  return [el.getAttribute("data-left"), el.getAttribute("data-right")];
};

describe("useAutoFoldedPanels", () => {
  it("a hand-made unfold in the commit that first shows the narrow auto-fold survives the hand-back", async () => {
    width = 612;
    await act(async () => { render(<Harness unfoldInCommit />); });
    expect(state()).toEqual(["false", "true"]);
  });

  it("a width class change hands the layout back: a hand-made unfold does not survive wide and narrow again", async () => {
    width = 612;
    await act(async () => { render(<Harness unfoldInCommit={false} />); });
    expect(state()).toEqual(["true", "true"]);
    await act(async () => { api.setPanelCollapsed("left", false); });
    expect(state()).toEqual(["false", "true"]);
    width = 1000;
    await act(async () => { for (const cb of [...observers]) cb(); });
    expect(state()).toEqual(["false", "false"]);
    // narrow again: were the hand-made value kept across the class change, the left panel would still be open here
    width = 612;
    await act(async () => { for (const cb of [...observers]) cb(); });
    expect(state()).toEqual(["true", "true"]);
  });
});
