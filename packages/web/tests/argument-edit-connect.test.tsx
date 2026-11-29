/**
 * Restored from the old format's `argument-edit-connect` (ticket 06): the role choice after a drag on the canvas, and the
 * panel's own way to link. The canvas is stubbed to hand the view its `onConnect` (the gesture itself is tested with the
 * canvas, `argument-graph-canvas.test.tsx`); what is checked here is what the view does with a drop: a drop on the card itself
 * is refused with a notice, otherwise a role chooser opens at the drop point with the roles the pair already has disabled, a
 * choice is one write on the fingerprint that was read, Esc, Cancel or an outside press write nothing, and a drop that
 * lost the race to another writer is not written and says so.
 */
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { byKey, installServer, mount, q, ready, srv } from "./fixtures/argument-harness";

const last = <T,>(list: T[]): T => list[list.length - 1] as T;

vi.mock("../src/api/ws", async () => (await import("./fake-ws")).wsModule());

let drop: ((from: string, to: string, at: { x: number; y: number }) => void) | undefined;
vi.mock("../src/argument/ArgumentGraphCanvas", () => ({
  ArgumentGraphCanvas: (props: { onConnect?: typeof drop; onSelect?: (id: string) => void }) => {
    drop = props.onConnect;
    return (
      <div data-ui="argument-canvas">
        {["n-prior", "m-sim", "r-width", "e-main"].map((id) => (
          <button key={id} type="button" data-ui="argument-node" data-ui-key={id} onKeyDown={() => props.onSelect?.(id)} />
        ))}
      </div>
    );
  },
}));

beforeEach(installServer);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const chooser = () => document.querySelector<HTMLElement>('[data-ui="argument-role-chooser"]');
const role = (r: string) => chooser()!.querySelector<HTMLButtonElement>(`[data-ui="choose-argument-role"][data-ui-key="${r}"]`)!;
const edges = () => srv.file!.edges;

describe("drag to connect", () => {
  it("a drop on the card itself is refused with a notice, no chooser, no write", async () => {
    const { container } = mount();
    await ready(container);
    act(() => drop!("m-sim", "m-sim", { x: 300, y: 300 }));
    expect(chooser()).toBeNull();
    expect(within(container).getByText("An argument cannot rest on itself.")).toBeTruthy();
    expect(srv.puts).toHaveLength(0);
  });

  it("opens the role chooser at the drop point naming both cards; roles the pair already has are disabled; the first free one has the focus", async () => {
    const { container } = mount();
    await ready(container);
    act(() => drop!("n-prior", "m-sim", { x: 300, y: 260 })); // n-prior -> m-sim is Grounds already
    const box = chooser()!;
    expect(box.textContent).toContain("The prior fixes the slope");
    expect(box.textContent).toContain("N-body runs follow the cluster");
    expect(box.style.left).toBe("300px");
    expect(box.style.top).toBe("260px");
    expect(role("grounds").disabled).toBe(true);
    expect(["warrant", "backing", "rebuttal"].every((r) => !role(r).disabled)).toBe(true);
    expect(document.activeElement).toBe(role("warrant"));
  });

  it("choosing a role writes that edge on the fingerprint read and closes the chooser; the same pair may take another role", async () => {
    const { container } = mount();
    await ready(container);
    const fingerprint = srv.fingerprint();
    const count = edges().length;
    act(() => drop!("n-prior", "m-sim", { x: 300, y: 260 }));
    await act(async () => fireEvent.click(role("backing")));
    await waitFor(() => expect(srv.puts).toHaveLength(1));
    expect(srv.puts[0]!.expected_fingerprint).toBe(fingerprint);
    expect(last(srv.puts[0]!.argument.edges)).toEqual({ from: "n-prior", to: "m-sim", role: "backing" });
    expect(chooser()).toBeNull();
    await waitFor(() => expect(q(container, '[data-ui="argument-graph-counts"]')!.textContent).toContain(`${count + 1} edges`));
    act(() => drop!("n-prior", "m-sim", { x: 300, y: 260 }));
    expect(role("backing").disabled).toBe(true);
    expect(role("grounds").disabled).toBe(true);
  });

  it("Esc, an outside press and Cancel close it without writing", async () => {
    const { container } = mount();
    await ready(container);
    act(() => drop!("n-prior", "e-main", { x: 10, y: 10 }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(chooser()).toBeNull();
    act(() => drop!("n-prior", "e-main", { x: 10, y: 10 }));
    fireEvent.pointerDown(document.body);
    expect(chooser()).toBeNull();
    act(() => drop!("n-prior", "e-main", { x: 10, y: 10 }));
    fireEvent.click(chooser()!.querySelector('[data-ui="cancel-argument-role"]')!);
    expect(chooser()).toBeNull();
    expect(srv.puts).toHaveLength(0);
  });

  it("Esc closes only the popover (nothing else hears it) and the focus returns to the node the drag started from; Cancel does the same, an outside press leaves the focus alone", async () => {
    const { container } = mount();
    await ready(container);
    const elsewhere = vi.fn();
    document.addEventListener("keydown", elsewhere);
    const node = () => byKey(document.body, "argument-node", "n-prior")!;
    act(() => drop!("n-prior", "e-main", { x: 10, y: 10 }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(chooser()).toBeNull();
    expect(elsewhere).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(node()));
    document.removeEventListener("keydown", elsewhere);
    act(() => drop!("n-prior", "e-main", { x: 10, y: 10 }));
    (document.activeElement as HTMLElement).blur();
    fireEvent.click(chooser()!.querySelector('[data-ui="cancel-argument-role"]')!);
    await waitFor(() => expect(document.activeElement).toBe(node()));
    act(() => drop!("n-prior", "e-main", { x: 10, y: 10 }));
    (document.activeElement as HTMLElement).blur();
    fireEvent.pointerDown(document.body);
    expect(chooser()).toBeNull();
    await new Promise((r) => setTimeout(r, 30));
    expect(document.activeElement).not.toBe(node());
  });

  it("a drop that lost the race to another writer is not written and says so", async () => {
    const { container } = mount();
    await ready(container);
    const other = structuredClone(srv.file)!;
    other.arguments.find((a) => a.id === "m-sim")!.title = "Changed elsewhere";
    srv.setFile(other, false); // the page has not heard yet
    act(() => drop!("n-prior", "e-main", { x: 10, y: 10 }));
    await act(async () => fireEvent.click(role("grounds")));
    await waitFor(() => expect(within(container).getByText(/this change was not written/)).toBeTruthy());
    expect(srv.file!.edges).toHaveLength(7);
    expect(srv.file!.edges.some((e) => e.from === "n-prior" && e.to === "e-main")).toBe(false);
  });
});

describe("linking from the panel", () => {
  it("'used by' picks a card (all cards once 'show all' is on) and a role, and writes that edge from this card", async () => {
    const { container } = mount();
    await ready(container);
    fireEvent.keyDown(byKey(container, "argument-node", "r-width")!, { key: "Enter" });
    await waitFor(() => expect(q(container, '[data-ui="add-argument-use"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="add-argument-use"]')!);
    fireEvent.click(await waitFor(() => q(container, '[data-ui="argument-picker-show-all"]')!));
    fireEvent.click(q(container, '[data-ui="argument-picker-select"] button')!);
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.trim() === "Tails widen as clusters age");
    fireEvent.click(option!);
    await act(async () => fireEvent.click(q(container, '[data-ui="add-picked-argument"]')!));
    await waitFor(() => expect(srv.puts).toHaveLength(1));
    expect(last(srv.puts[0]!.argument.edges)).toEqual({ from: "r-width", to: "e-main", role: "grounds" });
  });
});
