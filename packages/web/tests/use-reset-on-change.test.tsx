/**
 * useResetOnChange: state that goes back to its initial value when the key changes, reset in the render that sees the
 * new key (no commit ever shows the new key with the old value), so a change made in that commit's layout phase stays.
 */
import { act, cleanup, render } from "@testing-library/react";
import { StrictMode, useLayoutEffect } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useResetOnChange } from "../src/lib/use-reset-on-change";

afterEach(cleanup);

let committed: string[] = [];
let set: ReturnType<typeof useResetOnChange<boolean, boolean>>[1];
const setters = new Set<unknown>();
/** `pressInCommit`: the value is set by hand in the layout phase of the first commit that shows key = true. */
function Harness({ k, pressInCommit = false }: { k: boolean; pressInCommit?: boolean }) {
  const [value, setValue] = useResetOnChange<boolean, boolean>(k, false);
  set = setValue;
  setters.add(setValue);
  useLayoutEffect(() => {
    committed.push(`${k}:${value}`);
    if (pressInCommit && k) setValue((_, key) => key);
  }, [k, value, pressInCommit, setValue]);
  return <span data-v={String(value)} />;
}
const shown = (c: HTMLElement) => c.querySelector("span")!.getAttribute("data-v");

describe("useResetOnChange", () => {
  it("resets in the render that sees the new key: no commit pairs the new key with the old value", async () => {
    committed = [];
    const r = render(<Harness k={false} />);
    await act(async () => { set(true); });
    expect(shown(r.container)).toBe("true");
    r.rerender(<Harness k />);
    expect(shown(r.container)).toBe("false");
    expect(committed).not.toContain("true:true");
  });

  it("a change made in the layout phase of the commit that shows the new key is kept", async () => {
    const r = render(<Harness k={false} pressInCommit />);
    r.rerender(<Harness k pressInCommit />);
    expect(shown(r.container)).toBe("true");
    await act(async () => {});
    expect(shown(r.container)).toBe("true");
    // and a later change of the key hands it back
    r.rerender(<Harness k={false} pressInCommit />);
    expect(shown(r.container)).toBe("false");
  });

  it("an updater gets the key its state belongs to; the setter keeps its identity", async () => {
    setters.clear();
    let seenKey: boolean | null = null;
    const r = render(<Harness k />);
    await act(async () => { set((previous, key) => { seenKey = key; return !previous; }); });
    expect(seenKey).toBe(true);
    expect(shown(r.container)).toBe("true");
    r.rerender(<Harness k={false} />);
    expect(setters.size).toBe(1);
  });

  it("gives the same results under StrictMode", async () => {
    const r = render(<StrictMode><Harness k={false} pressInCommit /></StrictMode>);
    r.rerender(<StrictMode><Harness k pressInCommit /></StrictMode>);
    expect(shown(r.container)).toBe("true");
    r.rerender(<StrictMode><Harness k={false} pressInCommit /></StrictMode>);
    expect(shown(r.container)).toBe("false");
    r.rerender(<StrictMode><Harness k pressInCommit={false} /></StrictMode>);
    expect(shown(r.container)).toBe("false");
  });
});
