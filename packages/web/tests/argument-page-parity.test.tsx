/**
 * ADR 0005's protection, rebuilt for the shared schema (sci-skills-alignment ticket 06): every write the page makes is the
 * write the `argument` operation makes on the same data. The page's write is a PUT of the whole file; the operations are the
 * pure edits of contracts `argument-library-edit.ts` (what `argument create | update | delete | undo_delete | add_edge |
 * remove_edge` apply before they write; the server test `argument-edit-request-parity.test.ts` pins that the operation's own
 * `applyEditRequest` is exactly these). Each test performs one page action in the real view and compares the PUT body the page
 * sent with the file the edit makes from the same starting file, given what the person did (a patch, an edge), never what the
 * page sent. Changing the main End and changing a kind have no single operation: they are compared with what `replace` makes. (Ticket 05 deleted the old
 * `ARGUMENT_PAGE_WRITE_TOOL` parity, which had nothing to compare while the page wrote the old store and the tools the new.)
 */
import { addCardEdge, createArgumentCard, deleteCard, emptyArgumentFile, proposedFile, removeCardEdge, restoreCard, type SharedArgumentFile, updateCard } from "@argelanderspace/contracts";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n";
import i18n from "../src/i18n";
import { ArgumentGraphMode } from "../src/argument/ArgumentGraphMode";
import type { LibraryRef } from "../src/library/types";
import { KEY, readOf, sharedFile } from "./fixtures/argument-files";
import { chooseOption } from "./select-helpers";

vi.mock("../src/api/ws", async () => (await import("./fake-ws")).wsModule());
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const WORK_ID = "arxiv:0000.00001";
const WORK: LibraryRef = { id: WORK_ID, title: "合成星团论文", authors: "Zhang, Li & Wang", year: 2024, venue: "ApJ", type: "article", cite: "zhang2024", tags: [], pdf: false, read: false, star: false, doc_ids: [] };
const puts: { argument: SharedArgumentFile; expected_fingerprint: string | null; renames?: unknown }[] = [];
let served: SharedArgumentFile | null = null;

beforeEach(() => {
  void i18n.changeLanguage("en");
  vi.stubGlobal("ResizeObserver", RO);
  puts.length = 0;
  served = sharedFile();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const base = `/api/works/${encodeURIComponent(WORK_ID)}/argument`;
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url === base && init?.method === "PUT") {
        puts.push(JSON.parse(String(init.body)));
        return json({ fingerprint: String(puts.length + 1).padStart(64, "0"), changed: true });
      }
      if (url === base) return json(readOf(served));
      if (url.startsWith(`${base}/impact?`)) return json({ fingerprint: "a".repeat(64), gone: [], renamed: [], citations: { state: "member", broken: 0 }, reading: { state: "absent", dangling: { notes: 0, references: 0 }, rewritten: { notes: 0, references: 0 } } });
      if (url === `${base}/legacy`) return json({ work_id: WORK_ID, legacy: null });
      if (url === `${base}/check`) return json({ findings: [], graphRules: "ran", fingerprint: "none" });
      return json({}, 404);
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const q = (root: ParentNode, selector: string) => root.querySelector<HTMLElement>(selector);
const ui = (root: ParentNode, id: string) => [...root.querySelectorAll<HTMLElement>(`[data-ui="${id}"]`)];
const byKey = (root: ParentNode, id: string, key: string) => ui(root, id).find((e) => e.getAttribute("data-ui-key") === key);
async function open(select: string) {
  const view = render(<ArgumentGraphMode workId={WORK_ID} work={WORK} onExit={() => {}} onOpenDoc={() => {}} />);
  await waitFor(() => expect(ui(view.container, "argument-node").length).toBe(6));
  fireEvent.keyDown(byKey(view.container, "argument-node", select)!, { key: "Enter" });
  await waitFor(() => expect(q(view.container, '[data-ui="argument-detail"]')).not.toBeNull());
  return view.container;
}
/** What an operation's edit makes (or fails at) from the same file: the file it would write. */
const made = (result: { ok: boolean; file?: SharedArgumentFile }) => {
  if (!result.ok || !result.file) throw new Error("the operation refused");
  return result.file;
};

describe("a page write is the operation's write on the same data", () => {
  it("saving an edited card = argument.update with the card's fields", async () => {
    const container = await open("r-width");
    fireEvent.click(q(container, '[data-ui="edit-argument"]')!);
    await waitFor(() => expect(q(container, '[data-ui="argument-field-input"][data-ui-key="claim"]')).not.toBeNull());
    fireEvent.change(byKey(container, "argument-field-input", "claim")!, { target: { value: "An edited claim." } });
    fireEvent.change(byKey(container, "argument-field-input", "backing")!, { target: { value: "Some backing." } });
    fireEvent.click(q(container, '[data-ui="save-argument"]')!);
    await waitFor(() => expect(puts).toHaveLength(1));
    const start = sharedFile();
    // the operation is given what the person changed (a patch), not the whole card
    expect(puts[0]!.argument).toEqual(made(updateCard(start, "r-width", { claim: "An edited claim.", backing: "Some backing." })));
  });

  it("saving a new card = argument.create (the page's fresh id is the operation's id)", async () => {
    const container = await open("r-width");
    fireEvent.click(q(container, '[data-ui="create-argument"]')!);
    await waitFor(() => expect(q(container, '[data-ui="argument-detail"][data-ui-key="new"]')).not.toBeNull());
    fireEvent.change(q(container, '[data-ui="argument-title-input"]')!, { target: { value: "A new method" } });
    fireEvent.change(byKey(container, "argument-field-input", "claim")!, { target: { value: "The method does X." } });
    fireEvent.change(byKey(container, "argument-field-input", "warrant")!, { target: { value: "Because Y." } });
    fireEvent.change(ui(container, "argument-ground-text")[0]!, { target: { value: "A ground, no number." } });
    fireEvent.click(q(container, '[data-ui="save-argument"]')!);
    await waitFor(() => expect(puts).toHaveLength(1));
    const sent = puts[0]!.argument;
    const added = sent.arguments[sent.arguments.length - 1]!;
    const { id, ...draft } = added;
    expect(draft.kind).toBe("result");
    expect(sent).toEqual(made(createArgumentCard(sharedFile(), draft, id)));
  });

  it("deleting a card, then undoing = argument.delete, then argument.undo_delete", async () => {
    const container = await open("e-side");
    fireEvent.click(q(container, '[data-ui="delete-argument"]')!);
    await waitFor(() => expect(puts).toHaveLength(1));
    const start = sharedFile();
    const deleted = deleteCard(start, "e-side");
    expect(deleted.ok).toBe(true);
    expect(puts[0]!.argument).toEqual(made(deleted));
    await waitFor(() => expect(q(container, '[data-ui="argument-notice-action"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="argument-notice-action"]')!);
    await waitFor(() => expect(puts).toHaveLength(2));
    const removed = (deleted as { removed: Parameters<typeof restoreCard>[1] }).removed;
    expect(puts[1]!.argument).toEqual(made(restoreCard(made(deleted), removed)));
    expect(puts[1]!.argument).toEqual(start);
  });

  it("removing a link = argument.remove_edge", async () => {
    const container = await open("d-mech");
    // d-mech is fed by r-width as Grounds: remove that relation
    fireEvent.click(byKey(container, "remove-argument-link", "r-width:grounds")!);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]!.argument).toEqual(made(removeCardEdge(sharedFile(), { from: "r-width", to: "d-mech", role: "grounds" })));
  });

  it("every write names the fingerprint of the file it was made from (the operations' expectedFingerprint)", async () => {
    const container = await open("e-side");
    fireEvent.click(q(container, '[data-ui="delete-argument"]')!);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]!.expected_fingerprint).toBe("a".repeat(64));
  });

  it("adding a relation from the panel = argument.add_edge", async () => {
    const container = await open("m-sim");
    fireEvent.click(q(container, '[data-ui="edit-argument"]')!);
    await waitFor(() => expect(byKey(container, "argument-field", "backing")).not.toBeUndefined());
    fireEvent.click(q(byKey(container, "argument-field", "backing")!, '[data-ui="add-argument-link"]')!);
    const picker = byKey(container, "argument-picker", "backing")!;
    chooseOption(q(picker, '[data-ui="argument-picker-select"]')!, "n-prior");
    fireEvent.click(q(picker, '[data-ui="add-picked-argument"]')!);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]!.argument).toEqual(made(addCardEdge(sharedFile(), { from: "n-prior", to: "m-sim", role: "backing" })));
  });

  it("the first card of a Work with no file = argument.create on the empty file, and it is the main End", async () => {
    served = null;
    const view = render(<ArgumentGraphMode workId={WORK_ID} work={WORK} onExit={() => {}} onOpenDoc={() => {}} />);
    await waitFor(() => expect(q(view.container, '[data-ui="create-first-argument"]')).not.toBeNull());
    fireEvent.click(q(view.container, '[data-ui="create-first-argument"]')!);
    await waitFor(() => expect(q(view.container, '[data-ui="argument-detail"][data-ui-key="new"]')).not.toBeNull());
    fireEvent.change(q(view.container, '[data-ui="argument-title-input"]')!, { target: { value: "The one claim" } });
    fireEvent.change(byKey(view.container, "argument-field-input", "claim")!, { target: { value: "We claim X." } });
    fireEvent.change(byKey(view.container, "argument-field-input", "warrant")!, { target: { value: "Because Y." } });
    fireEvent.change(ui(view.container, "argument-ground-text")[0]!, { target: { value: "A ground." } });
    fireEvent.change(byKey(view.container, "argument-sentence-input", "sentence") ?? q(view.container, '[data-ui="argument-sentence-input"]')!, { target: { value: "We show X." } });
    fireEvent.change(q(view.container, '[data-ui="argument-reader-input"]')!, { target: { value: "Everyone" } });
    fireEvent.click(q(view.container, '[data-ui="save-argument"]')!);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]!.expected_fingerprint).toBeNull();
    const sent = puts[0]!.argument;
    const { id, ...draft } = sent.arguments[0]!;
    expect(draft.kind).toBe("end");
    expect(draft.rank).toBe("main");
    expect(sent).toEqual(made(createArgumentCard({ ...emptyArgumentFile(KEY, sent.paper.title) }, draft, id)));
  });

  it("making another End main (no single operation) = the file `replace` makes of the same final cards", async () => {
    const container = await open("e-side");
    fireEvent.click(q(container, '[data-ui="edit-argument"]')!);
    await waitFor(() => expect(ui(container, "argument-rank-option").length).toBeGreaterThan(0));
    fireEvent.click(byKey(container, "argument-rank-option", "main")!);
    fireEvent.click(q(container, '[data-ui="save-argument"]')!);
    await waitFor(() => expect(puts).toHaveLength(1));
    const start = sharedFile();
    const cards = start.arguments.map((a) => (a.id === "e-main" ? { ...a, rank: "secondary" } : a.id === "e-side" ? { ...a, rank: "main" } : a));
    const replaced = proposedFile(KEY, start.paper.title, { arguments: cards, figures: start.figures, edges: start.edges });
    if (!replaced.ok) throw new Error("replace refused");
    expect(puts[0]!.argument).toEqual(replaced.file);
  });

  it("changing a card's kind (no single operation) = the file `replace` makes of the same cards with the new id and the edges followed", async () => {
    const container = await open("r-width");
    fireEvent.click(q(container, '[data-ui="edit-argument"]')!);
    await waitFor(() => expect(q(container, '[data-ui="argument-kind"]')).not.toBeNull());
    chooseOption(q(container, '[data-ui="argument-kind"]')!, "discussion");
    fireEvent.click(q(container, '[data-ui="save-argument"]')!);
    await waitFor(() => expect(puts).toHaveLength(1));
    const sent = puts[0]!.argument;
    const start = sharedFile();
    const renamed = sent.arguments.find((a) => !start.arguments.some((b) => b.id === a.id))!;
    expect(renamed.id.startsWith("d-")).toBe(true);
    const cards = start.arguments.map((a) => (a.id === "r-width" ? { ...a, id: renamed.id, kind: "discussion" } : a));
    const edges = start.edges.map((e) => ({ ...e, from: e.from === "r-width" ? renamed.id : e.from, to: e.to === "r-width" ? renamed.id : e.to }));
    const replaced = proposedFile(KEY, start.paper.title, { arguments: cards, figures: start.figures, edges });
    if (!replaced.ok) throw new Error("replace refused");
    expect(sent).toEqual(replaced.file);
  });
});
