/**
 * Restored from the old format's `argument-edit-unreadable` (ticket 06): the argument file turns unreadable (or the Work
 * disappears) while a draft is open. The panel and the draft stay, Save is off with the reason in words, and when the file is
 * readable again the draft is saveable, or is the ordinary conflict when its card was changed meanwhile: never an overwrite.
 */
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { argumentChanged } from "./fake-ws";
import { byKey, installServer, mount, q, ready, srv, titleOf, WORK_ID } from "./fixtures/argument-harness";

vi.mock("../src/api/ws", async () => (await import("./fake-ws")).wsModule());
beforeEach(installServer);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const must = (c: HTMLElement, id: string) => {
  const el = q(c, `[data-ui="${id}"]`);
  if (!el) throw new Error(`no [data-ui=${id}]`);
  return el;
};
async function editing(title: string) {
  const view = mount();
  await ready(view.container);
  fireEvent.keyDown(byKey(view.container, "argument-node", "m-sim")!, { key: "Enter" });
  await waitFor(() => expect(q(view.container, '[data-ui="edit-argument"]')).not.toBeNull());
  fireEvent.click(must(view.container, "edit-argument"));
  fireEvent.change(await waitFor(() => must(view.container, "argument-title-input")), { target: { value: title } });
  return view.container;
}
const refresh = async (to: typeof srv.mode) => {
  srv.mode = to;
  await act(async () => argumentChanged(WORK_ID));
};

describe("a draft survives the file turning unreadable", () => {
  for (const [kind, expected] of [
    ["corrupt", "unreadable"],
    ["404", "no longer exists"],
  ] as const) {
    it(`${kind}: the panel and the draft stay, Save is off with the reason; when it is readable again the draft saves`, async () => {
      const c = await editing("Half written");
      await refresh(kind);
      await waitFor(() => expect(q(c, '[data-ui="argument-save-unavailable"]')).not.toBeNull());
      expect(q(c, '[data-ui="argument-detail"]')).not.toBeNull();
      expect((must(c, "argument-title-input") as HTMLInputElement).value).toBe("Half written");
      expect((must(c, "save-argument") as HTMLButtonElement).disabled).toBe(true);
      expect(must(c, "argument-save-unavailable").textContent).toContain(expected);
      await refresh("ok");
      await waitFor(() => expect(q(c, '[data-ui="argument-save-unavailable"]')).toBeNull());
      expect((must(c, "argument-title-input") as HTMLInputElement).value).toBe("Half written");
      expect((must(c, "save-argument") as HTMLButtonElement).disabled).toBe(false);
      await act(async () => fireEvent.click(must(c, "save-argument")));
      await waitFor(() => expect(titleOf("m-sim")).toBe("Half written"));
    });
  }

  it("the card was changed while the file was unreadable: on recovery it is the ordinary conflict, never an overwrite", async () => {
    const c = await editing("Half written");
    await refresh("corrupt");
    await waitFor(() => expect(q(c, '[data-ui="argument-save-unavailable"]')).not.toBeNull());
    const other = structuredClone(srv.file)!;
    other.arguments.find((a) => a.id === "m-sim")!.claim = "Changed elsewhere";
    srv.mode = "ok";
    srv.setFile(other);
    await waitFor(() => expect(q(c, '[data-ui="argument-save-conflict"]')).not.toBeNull());
    expect(q(c, '[data-ui="argument-save-unavailable"]')).toBeNull();
    expect((must(c, "argument-title-input") as HTMLInputElement).value).toBe("Half written");
    expect((must(c, "save-argument") as HTMLButtonElement).disabled).toBe(true);
    expect(srv.puts).toHaveLength(0);
    expect(titleOf("m-sim")).not.toBe("Half written");
  });

  it("a new card being written survives too", async () => {
    const view = mount();
    await ready(view.container);
    const c = view.container;
    fireEvent.click(must(c, "create-argument"));
    fireEvent.change(await waitFor(() => must(c, "argument-title-input")), { target: { value: "A new one" } });
    await refresh("404");
    await waitFor(() => expect(q(c, '[data-ui="argument-save-unavailable"]')).not.toBeNull());
    expect((must(c, "argument-title-input") as HTMLInputElement).value).toBe("A new one");
    expect((must(c, "save-argument") as HTMLButtonElement).disabled).toBe(true);
  });

  it("with no draft the page is the error state, as before", async () => {
    const view = mount();
    await ready(view.container);
    fireEvent.keyDown(byKey(view.container, "argument-node", "m-sim")!, { key: "Enter" });
    await waitFor(() => expect(q(view.container, '[data-ui="argument-detail"]')).not.toBeNull());
    await refresh("corrupt");
    await waitFor(() => expect(q(view.container, '[data-ui="argument-graph-view"]')!.getAttribute("data-phase")).toBe("corrupt"));
    expect(q(view.container, '[data-ui="argument-detail"]')).toBeNull();
    expect(q(view.container, '[data-ui="argument-save-unavailable"]')).toBeNull();
  });
});
