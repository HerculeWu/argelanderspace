/**
 * ADR 0005's protection for the Paper page (sci-skills-alignment ticket 14, second round): every write the Paper page makes is
 * the write the `argument` operation (with `paper`) makes on the same data. The page is the argument page of ticket 06 on the Paper target
 * (`argument/paper-target.ts`); its write is a PUT of the whole file, and what the page ACTUALLY SENDS (`putPaperArgument`'s
 * arguments, captured here) is compared with the file the operation's pure edit makes from the same starting file given what
 * the person did (a patch, an edge): the pure edits of contracts `argument-library-edit.ts` are what `argument create | update |
 * delete | add_edge | remove_edge` apply before they write (server `paper-operations.test.ts` pins that the operation's file and
 * the page's PUT route write the same bytes). Changing the main End and changing a kind have no single operation: they are
 * compared with what `replace` makes. Clearing is the `DELETE` the page sends on the fingerprint it read (= `argument clear --paper`).
 */
import { addCardEdge, createArgumentCard, deleteCard, emptyArgumentFile, proposedFile, removeCardEdge, restoreCard, type SharedArgumentFile, updateCard } from "@argelanderspace/contracts";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n";
import i18n from "../src/i18n";
import { ArgumentGraphMode } from "../src/argument/ArgumentGraphMode";
import { paperTarget } from "../src/argument/paper-target";
import { KEY, sharedFile } from "./fixtures/argument-files";
import { chooseOption } from "./select-helpers";

vi.mock("../src/api/ws-instance", async () => {
  const { createFakeBus } = await import("../src/api/ws-bus");
  return { bus: createFakeBus() };
});
const puts: { argument: SharedArgumentFile; expected_fingerprint: string | null }[] = [];
let served: SharedArgumentFile | null = null;
const dels: string[] = [];
/** The Version folders the stubbed Paper has (none: a delete or a kind change needs no question). */
let versions: string[] = [];
/** What else the read says of the Versions: `truncated` (at least N) or `versionsUnreadable` (not known). */
let versionsExtra: Record<string, unknown> = {};
/** What the outline-entry count answers (ticket 22): by default no outline lists any card, exactly. */
let outlineNow: Record<string, unknown> = { state: "exact", count: 0, versions: [], unread: [], entries: [] };
const FP0 = "a".repeat(64);
vi.mock("../src/api/papers", () => ({
  fetchPapers: async () => ({ ok: false, kind: "unreachable", detail: "", status: 0 }),
  fetchPaper: async (name: string) => ({
    ok: true,
    data: {
      ok: true,
      name,
      argument: served ? { state: "ok", file: served, fingerprint: FP0, bytes: 10 } : { state: "absent" },
      paperMd: { state: "absent" },
      versions: versions,
      ...versionsExtra,
      final: { state: "absent" },
    },
  }),
  fetchPaperOutlineImpact: async () => ({ ok: true, data: outlineNow }),
  fetchPaperCheck: async () => ({ ok: true, data: { ok: true, name: "x", fingerprint: FP0, state: "pass", errors: [], faults: [], graphRules: "ran", library: "checked", note: "" } }),
  putPaperArgument: async (_name: string, argument: SharedArgumentFile, expected: string | null) => {
    puts.push({ argument, expected_fingerprint: expected });
    return { kind: "ok", fingerprint: String(puts.length + 1).padStart(64, "0"), unchanged: false };
  },
}));
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  void i18n.changeLanguage("en");
  vi.stubGlobal("ResizeObserver", RO);
  puts.length = 0;
  dels.length = 0;
  versions = [];
  versionsExtra = {};
  outlineNow = { state: "exact", count: 0, versions: [], unread: [], entries: [] };
  served = sharedFile();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "DELETE" && url.startsWith(`/api/research/papers/${KEY}/argument`)) {
        dels.push(url);
        return new Response(JSON.stringify({ ok: true, status: "cleared" }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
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
  const view = render(<ArgumentGraphMode workId={KEY} work={null} target={paperTarget(KEY)} onExit={() => {}} onOpenDoc={() => {}} />);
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

describe("a Paper page write is the argument operation's write on the same data", () => {
  it("saving an edited card = argument.update (paper) with the card's fields", async () => {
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

  it("saving a new card = argument.create (paper) (the page's fresh id is the operation's id)", async () => {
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

  it("deleting a card, then undoing = argument.delete (paper), then the page's undo", async () => {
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

  it("removing a link = argument.remove_edge (paper)", async () => {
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
    expect(puts[0]!.expected_fingerprint).toBe(FP0);
  });

  it("adding a relation from the panel = argument.add_edge (paper)", async () => {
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

  it("the first card of a Paper with no argument.json = argument.create (paper) on the empty file, and it is the main End", async () => {
    served = null;
    const view = render(<ArgumentGraphMode workId={KEY} work={null} target={paperTarget(KEY)} onExit={() => {}} onOpenDoc={() => {}} />);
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

describe("clearing and the first card", () => {
  it("Clear = argument.clear (paper): after the page's own dialog, a DELETE on the fingerprint the page read", async () => {
    const container = await open("e-side");
    fireEvent.click(q(container, '[data-ui="argument-more-menu"]')!);
    fireEvent.click(q(container, '[data-ui="clear-argument-graph"]')!);
    await waitFor(() => expect(document.querySelector('[data-ui="confirm-clear-argument"], [role="dialog"] button')).not.toBeNull());
    // nothing is removed before the person confirms
    expect(dels).toEqual([]);
    const confirm = [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => /clear|remove|delete/i.test(b.textContent ?? "") && !/cancel/i.test(b.textContent ?? ""));
    fireEvent.click(confirm!);
    await waitFor(() => expect(dels).toHaveLength(1));
    expect(dels[0]).toBe(`/api/research/papers/${KEY}/argument?expected_fingerprint=${FP0}`);
    expect(puts).toEqual([]);
  });
});

describe("a Paper with Versions", () => {
  it("deleting a card first says how many outline entries list it, and writes only after the person agrees", async () => {
    versions = ["v1", "v2"];
    outlineNow = { state: "exact", count: 3, versions: [{ version: "v2", count: 2 }, { version: "v1", count: 1 }], unread: [], entries: [] };
    const container = await open("e-side");
    fireEvent.click(q(container, '[data-ui="delete-argument"]')!);
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
    expect(document.querySelector('[role="dialog"]')!.textContent).toMatch(/3 outline entries in this Paper's Versions list this card \(v2: 2, v1: 1\)/);
    expect(puts).toEqual([]);
    const agree = [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => /delete|remove|save/i.test(b.textContent ?? "") && !/cancel/i.test(b.textContent ?? ""));
    fireEvent.click(agree!);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]!.argument).toEqual(made(deleteCard(sharedFile(), "e-side")));
  });

  it("a folder that could not be listed is NOT 'no Versions': deleting a card asks, and says it is not known", async () => {
    versions = [];
    versionsExtra = { versionsUnreadable: "EACCES" };
    outlineNow = { state: "unknown", versions: [], unread: [], entries: [] };
    const container = await open("e-side");
    fireEvent.click(q(container, '[data-ui="delete-argument"]')!);
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
    expect(document.querySelector('[role="dialog"]')!.textContent).toMatch(/not known which outline entries of this Paper's Versions list this card/);
    expect(puts).toEqual([]);
  });

  it("a count that could not be made whole says at least N, names what was not read, and asks", async () => {
    versions = ["v1", "v2"];
    versionsExtra = { truncated: true };
    outlineNow = { state: "at_least", count: 2, versions: [{ version: "v2", count: 2 }], unread: [{ version: "v1", reason: "too_large" }], entries: [] };
    const container = await open("e-side");
    fireEvent.click(q(container, '[data-ui="delete-argument"]')!);
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
    expect(document.querySelector('[role="dialog"]')!.textContent).toMatch(/At least 2 outline entries[\s\S]*Not read whole: v1 \(outline.md is too large\)/);
    expect(puts).toEqual([]);
  });
});
