/**
 * Restored from the old format's `argument-edit` (ticket 06): the write queue and the undo of a delete. A Save that waits behind
 * another write is judged against the file it runs on, so a card changed elsewhere meanwhile is never overwritten; Undo
 * restores the card through a fingerprint-carrying write, fails with the reason in words when the file moved on, ends with
 * the next write of the page's own, and is reachable with Ctrl/Cmd+Z only outside a text field and inside this view.
 */
import { chooseOption } from "./select-helpers";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { byKey, installServer, mount, q, ready, srv, titleOf } from "./fixtures/argument-harness";

vi.mock("../src/api/ws", async () => (await import("./fake-ws")).wsModule());
beforeEach(installServer);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const must = (root: ParentNode, id: string) => {
  const el = q(root, `[data-ui="${id}"]`);
  if (!el) throw new Error(`no [data-ui=${id}]`);
  return el;
};
const open = async (c: HTMLElement, id: string) => {
  fireEvent.keyDown(byKey(c, "argument-node", id)!, { key: "Enter" });
  await waitFor(() => expect(byKey(c, "argument-detail", id)).toBeTruthy());
};
const hasCard = (id: string) => srv.file?.arguments.some((a) => a.id === id) === true;
const deleteCard = async (c: HTMLElement, id: string) => {
  await open(c, id);
  await act(async () => fireEvent.click(must(c, "delete-argument")));
  await waitFor(() => expect(hasCard(id)).toBe(false));
  return waitFor(() => must(c, "argument-notice"));
};

describe("a Save that waited for the impact question", () => {
  it("is judged on the file it finally runs on: a card changed elsewhere meanwhile is not overwritten", async () => {
    const { container: c } = mount();
    await ready(c);
    await open(c, "r-width");
    fireEvent.click(must(c, "edit-argument"));
    await waitFor(() => expect(q(c, '[data-ui="argument-kind"]')).not.toBeNull());
    chooseOption(q(c, '[data-ui="argument-kind"]')!, "method");
    srv.holdImpact = true;
    fireEvent.click(must(c, "save-argument")); // a kind change asks the server what it leaves dangling first
    await waitFor(() => expect(srv.heldImpact).toHaveLength(1));
    const other = structuredClone(srv.file)!;
    other.arguments.find((a) => a.id === "r-width")!.qualifier = "Written elsewhere";
    srv.setFile(other);
    await waitFor(() => expect(q(c, '[data-ui="argument-save-conflict"]')).not.toBeNull());
    await act(async () => srv.heldImpact.forEach((release) => release()));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(srv.puts).toHaveLength(0); // the save never wrote
    expect(srv.file!.arguments.find((a) => a.id === "r-width")!.qualifier).toBe("Written elsewhere");
  });
});

describe("a Save queued behind another write", () => {
  it("is judged against the file it runs on: a card changed elsewhere meanwhile is not overwritten", async () => {
    const { container: c } = mount();
    await ready(c);
    await open(c, "d-mech");
    fireEvent.click(must(c, "edit-argument"));
    fireEvent.change(must(c, "argument-title-input"), { target: { value: "My title" } });
    srv.holdPuts = true;
    // a link's x is a write in flight (held) ...
    fireEvent.click(c.querySelector<HTMLElement>('[data-ui="remove-argument-link"]')!);
    await waitFor(() => expect(srv.puts).toHaveLength(1));
    // ... Save is queued behind it (the page still believes nothing changed) ...
    fireEvent.click(must(c, "save-argument"));
    // ... and someone else edits this very card; the page reads the newer file before the first PUT answers
    const other = structuredClone(srv.file)!;
    other.arguments.find((a) => a.id === "d-mech")!.qualifier = "Written elsewhere";
    srv.setFile(other);
    await waitFor(() => expect(q(c, '[data-ui="argument-save-conflict"]')).not.toBeNull());
    srv.holdPuts = false;
    await act(async () => srv.held.forEach((release) => release()));
    await waitFor(() => expect(q(c, '[data-ui="argument-save-conflict"]')).not.toBeNull());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(srv.puts).toHaveLength(1); // the queued Save never wrote
    expect(srv.file!.arguments.find((a) => a.id === "d-mech")!.qualifier).toBe("Written elsewhere");
    expect((must(c, "argument-title-input") as HTMLInputElement).value).toBe("My title");
  });
});

describe("delete and undo", () => {
  it("deletes without asking, with its edges, and Undo restores the file as it was", async () => {
    const { container: c } = mount();
    await ready(c);
    const before = structuredClone(srv.file);
    const notice = await deleteCard(c, "d-mech");
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(srv.puts).toHaveLength(1);
    expect(notice.textContent).toContain("Deleted “Tidal heating explains it” and its 3 edges");
    await act(async () => fireEvent.click(must(notice, "argument-notice-action")));
    await waitFor(() => expect(srv.puts).toHaveLength(2));
    await waitFor(() => expect(hasCard("d-mech")).toBe(true));
    expect(srv.file).toEqual(before);
  });

  it("if the file was changed meanwhile, Undo fails and says so; nothing is overwritten", async () => {
    const { container: c } = mount();
    await ready(c);
    await deleteCard(c, "d-mech");
    const other = structuredClone(srv.file)!;
    other.arguments.find((a) => a.id === "m-sim")!.title = "Changed elsewhere";
    srv.setFile(other);
    await act(async () => fireEvent.click(must(c, "argument-notice-action")));
    await waitFor(() => expect(within(c).getByText(/was changed in the meantime, so this cannot be undone/)).toBeTruthy());
    expect(hasCard("d-mech")).toBe(false);
    expect(titleOf("m-sim")).toBe("Changed elsewhere");
  });

  it("Undo shows the restored card when the only draft is one whose panel is closed (not an open form), and the draft stays", async () => {
    const { container: c } = mount();
    await ready(c);
    const notice = await deleteCard(c, "d-mech");
    await open(c, "r-width");
    fireEvent.click(must(c, "edit-argument"));
    fireEvent.change(must(c, "argument-title-input"), { target: { value: "Typed, then closed" } });
    fireEvent.click(must(c, "close-argument-detail"));
    await waitFor(() => expect(q(c, '[data-ui="argument-detail"]')).toBeNull());
    await act(async () => fireEvent.click(must(notice, "argument-notice-action")));
    await waitFor(() => expect(hasCard("d-mech")).toBe(true));
    await waitFor(() => expect(q(c, '[data-ui="argument-detail"]')?.getAttribute("data-ui-key")).toBe("d-mech"));
  });

  it("a later write of its own ends the chance to undo the delete before it", async () => {
    const { container: c } = mount();
    await ready(c);
    await deleteCard(c, "d-mech");
    await waitFor(() => expect(q(c, '[data-ui="argument-notice-action"]')).not.toBeNull());
    await open(c, "e-main");
    await act(async () => fireEvent.click(c.querySelector<HTMLElement>('[data-ui="remove-argument-link"]')!));
    await waitFor(() => expect(srv.puts).toHaveLength(2));
    await waitFor(() => expect(q(c, '[data-ui="argument-notice-action"]')).toBeNull());
  });

  it("Ctrl+Z undoes outside a text field and inside this view, and not in a field or outside the view", async () => {
    const { container: c } = mount();
    await ready(c);
    await deleteCard(c, "d-mech");
    // typing in a field: Ctrl+Z is the field's own
    await open(c, "m-sim");
    fireEvent.click(must(c, "edit-argument"));
    fireEvent.keyDown(must(c, "argument-title-input"), { key: "z", ctrlKey: true });
    expect(hasCard("d-mech")).toBe(false);
    // the keyboard outside this view (another pane, the page behind) is not ours
    await act(async () => fireEvent.keyDown(document.body, { key: "z", ctrlKey: true }));
    expect(hasCard("d-mech")).toBe(false);
    // Cmd+Z works as well as Ctrl+Z
    await act(async () => fireEvent.keyDown(must(c, "argument-main"), { key: "z", metaKey: true }));
    await waitFor(() => expect(hasCard("d-mech")).toBe(true));
  });
});
