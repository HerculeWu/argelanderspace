/**
 * What the Paper page and the replace/clear card tell before a card goes dangling in the Versions' outlines (sci-skills-alignment
 * ticket 22): the number of outline ENTRIES that list the cards that go, and from which Versions, in the three states (exact,
 * at least, not known); the question asked whenever the number is not a whole zero; the listed entries, bounded; the check at the
 * click against the same count read again. The Work's dialogs are the argument tests' and do not change.
 */
import type { OutlineImpact } from "@argelanderspace/contracts";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n";
import i18n from "../src/i18n";
import { ArgumentGraphMode } from "../src/argument/ArgumentGraphMode";
import { paperTarget } from "../src/argument/paper-target";
import { replaceArgumentGraph } from "../src/copilot/confirmations/replace-argument-graph";
import { KEY, sharedFile } from "./fixtures/argument-files";
import { chooseOption } from "./select-helpers";

vi.mock("../src/api/ws-instance", async () => {
  const { createFakeBus } = await import("../src/api/ws-bus");
  return { bus: createFakeBus() };
});
const FP0 = "a".repeat(64);
const asked: string[][] = [];
const puts: unknown[] = [];
const dels: string[] = [];
const exact = (count: number, extra: Partial<OutlineImpact> = {}): OutlineImpact => ({ state: "exact", count, versions: count === 0 ? [] : [{ version: "v2", count }], unread: [], entries: [], ...extra });
/** What each successive count answers (the last one repeats). */
let answers: OutlineImpact[] = [exact(0)];
/** The count's own request failing (the server unreachable). */
let countFails = false;
vi.mock("../src/api/papers", () => ({
  fetchPapers: async () => ({ ok: false, kind: "unreachable", detail: "", status: 0 }),
  fetchPaper: async (name: string) => ({
    ok: true,
    data: { ok: true, name, argument: { state: "ok", file: sharedFile(), fingerprint: FP0, bytes: 10 }, paperMd: { state: "absent" }, versions: ["v1", "v2"], final: { state: "absent" } },
  }),
  fetchPaperOutlineImpact: async (_name: string, ids: string[]) => {
    asked.push([...ids]);
    if (countFails) return { ok: false, kind: "unreachable", detail: "", status: 0 };
    const answer = answers[Math.min(asked.length - 1, answers.length - 1)] as OutlineImpact;
    return { ok: true, data: answer };
  },
  fetchPaperCheck: async () => ({ ok: true, data: { ok: true, name: "x", fingerprint: FP0, state: "pass", errors: [], faults: [], graphRules: "ran", library: "checked", note: "" } }),
  putPaperArgument: async (_name: string, argument: unknown) => {
    puts.push(argument);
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
  asked.length = 0;
  puts.length = 0;
  dels.length = 0;
  answers = [exact(0)];
  countFails = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "DELETE" && String(input).startsWith(`/api/research/papers/${KEY}/argument`)) {
        dels.push(String(input));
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
const dialog = () => document.querySelector<HTMLElement>('[data-ui="argument-impact-dialog"]');
const lines = () => ui(document, "argument-impact-line").map((l) => l.textContent);
const confirm = () => fireEvent.click(q(document, '[data-ui="confirm-argument-impact"]')!);
const deleteIt = (container: HTMLElement) => fireEvent.click(q(container, '[data-ui="delete-argument"]')!);

describe("deleting a card", () => {
  it("names the number of entries and the Versions they are in, asks the count for that one card, and writes after the person agrees", async () => {
    answers = [exact(3, { versions: [{ version: "final", count: 1 }, { version: "v2", count: 2 }] })];
    const container = await open("e-side");
    deleteIt(container);
    await waitFor(() => expect(dialog()).not.toBeNull());
    expect(lines().join("\n")).toContain("3 outline entries in this Paper's Versions list this card (final: 1, v2: 2)");
    expect(asked[0]).toEqual(["e-side"]);
    expect(puts).toEqual([]);
    confirm();
    await waitFor(() => expect(puts).toHaveLength(1));
  });

  it("one entry is said in the singular", async () => {
    answers = [exact(1)];
    const container = await open("e-side");
    deleteIt(container);
    await waitFor(() => expect(dialog()).not.toBeNull());
    expect(lines().join("\n")).toContain("1 outline entry in this Paper's Versions lists this card (v2: 1)");
  });

  it("a whole zero needs no question: the card is deleted at once", async () => {
    answers = [exact(0)];
    const container = await open("e-side");
    deleteIt(container);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(dialog()).toBeNull();
  });

  it("an expandable list names each entry's Version, section and id, and counts the ones not listed", async () => {
    answers = [
      exact(33, {
        versions: [{ version: "v2", count: 33 }],
        entries: [
          { version: "v2", id: "results.width", section: "Results", subsection: "Widths", cards: ["e-side"] },
          { version: "v2", id: "intro.stake", section: "Introduction", subsection: null, cards: ["e-side"] },
        ],
        entriesOmitted: 31,
      }),
    ];
    const container = await open("e-side");
    deleteIt(container);
    await waitFor(() => expect(dialog()).not.toBeNull());
    const details = q(document, '[data-ui="argument-impact-outline"]') as HTMLDetailsElement;
    expect(details.tagName).toBe("DETAILS");
    expect(details.open).toBe(false);
    expect(q(details, "summary")!.textContent).toBe("Show the entries (33)");
    expect(ui(details, "argument-impact-outline-entry").map((e) => e.textContent)).toEqual(["v2 · Results / Widths · results.width", "v2 · Introduction · intro.stake"]);
    expect(q(details, '[data-ui="argument-impact-outline-more"]')!.textContent).toBe("and 31 more entries");
  });

  it("at least N: a count that could not be made whole is said so, with the Versions not read, and asks", async () => {
    answers = [exact(2, { state: "at_least", unread: [{ version: "v1", reason: "not_utf8" }, { version: "v0", reason: "too_large" }], unreadOmitted: 3, olderOmitted: 4 })];
    const container = await open("e-side");
    deleteIt(container);
    await waitFor(() => expect(dialog()).not.toBeNull());
    const text = lines().join("\n");
    expect(text).toContain("At least 2 outline entries in this Paper's Versions list this card (v2: 2); not every outline could be read, so there may be more.");
    expect(text).toContain("Not read whole: v1 (outline.md is not text), v0 (outline.md is too large) and 3 more Versions.");
    expect(text).toContain("4 older Version folders were not examined.");
    expect(puts).toEqual([]);
  });

  it("at least with nothing found still asks, and does not say zero", async () => {
    answers = [{ state: "at_least", count: 0, versions: [], unread: [{ version: "v3", reason: "unreadable" }], entries: [] }];
    const container = await open("e-side");
    deleteIt(container);
    await waitFor(() => expect(dialog()).not.toBeNull());
    expect(lines().join("\n")).toContain("No outline entry that could be read lists this card, but not every outline could be read, so some may.");
  });

  it("not known: the folder could not be listed; it asks and never says zero", async () => {
    answers = [{ state: "unknown", versions: [], unread: [], entries: [] }];
    const container = await open("e-side");
    deleteIt(container);
    await waitFor(() => expect(dialog()).not.toBeNull());
    expect(lines().join("\n")).toContain("It is not known which outline entries of this Paper's Versions list this card: the Paper's folder could not be listed.");
    expect(puts).toEqual([]);
  });

  it("the count itself failing to arrive (the request failed) says so; it does not blame the Paper's folder, and it still asks and writes nothing", async () => {
    countFails = true;
    const container = await open("e-side");
    deleteIt(container);
    await waitFor(() => expect(dialog()).not.toBeNull());
    const said = lines().join("\n");
    expect(said).toContain("got no answer (the request to the workbench failed");
    expect(said).not.toContain("folder could not be listed");
    expect(puts).toEqual([]);
  });

  it("the same in Chinese: the request failure is not said as a folder that cannot be listed", async () => {
    await i18n.changeLanguage("zh-CN");
    try {
      countFails = true;
      const container = await open("e-side");
      deleteIt(container);
      await waitFor(() => expect(dialog()).not.toBeNull());
      const said = lines().join("\n");
      expect(said).toContain("没有得到答复");
      expect(said).not.toContain("列不出来");
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  it("the click is checked against the count read again: a changed number is not executed, the dialog shows the new one, a second confirm goes through", async () => {
    answers = [exact(2), exact(3), exact(3)];
    const container = await open("e-side");
    deleteIt(container);
    await waitFor(() => expect(dialog()).not.toBeNull());
    expect(lines().join("\n")).toContain("2 outline entries");
    confirm();
    await waitFor(() => expect(q(document, '[data-ui="argument-impact-changed"]')).not.toBeNull());
    expect(puts).toEqual([]);
    expect(lines().join("\n")).toContain("3 outline entries");
    confirm();
    await waitFor(() => expect(puts).toHaveLength(1));
  });

  it("a changed entry list with the same count is a change too", async () => {
    const entry = (id: string) => ({ version: "v2", id, section: "Results", subsection: null, cards: ["e-side"] });
    answers = [exact(1, { entries: [entry("a")] }), exact(1, { entries: [entry("b")] }), exact(1, { entries: [entry("b")] })];
    const container = await open("e-side");
    deleteIt(container);
    await waitFor(() => expect(dialog()).not.toBeNull());
    confirm();
    await waitFor(() => expect(q(document, '[data-ui="argument-impact-changed"]')).not.toBeNull());
    expect(puts).toEqual([]);
  });
});

describe("changing a card's kind", () => {
  it("counts the entries that list the OLD id and says so in the title's words", async () => {
    answers = [exact(2)];
    const container = await open("r-width");
    fireEvent.click(q(container, '[data-ui="edit-argument"]')!);
    await waitFor(() => expect(q(container, '[data-ui="argument-kind"]')).not.toBeNull());
    chooseOption(q(container, '[data-ui="argument-kind"]')!, "discussion");
    fireEvent.click(q(container, '[data-ui="save-argument"]')!);
    await waitFor(() => expect(dialog()).not.toBeNull());
    expect(asked[0]).toEqual(["r-width"]);
    expect(lines().join("\n")).toContain("2 outline entries in this Paper's Versions list this card (under its old id) (v2: 2)");
    expect(puts).toEqual([]);
    confirm();
    await waitFor(() => expect(puts).toHaveLength(1));
  });
});

describe("clearing the graph", () => {
  const openClear = async () => {
    const container = await open("e-side");
    fireEvent.click(q(container, '[data-ui="argument-more-menu"]')!);
    fireEvent.click(q(container, '[data-ui="clear-argument-graph"]')!);
    await waitFor(() => expect(dialog()).not.toBeNull());
  };
  it("always asks, names every card's id to the count, and a whole zero is said as zero", async () => {
    answers = [exact(0)];
    await openClear();
    expect(new Set(asked[0])).toEqual(new Set(sharedFile().arguments.map((a) => a.id).concat(sharedFile().figures.map((f) => f.id))));
    expect(lines().join("\n")).toContain("No outline entry in this Paper's Versions lists the cards of this graph.");
    expect(dels).toEqual([]);
    confirm();
    await waitFor(() => expect(dels).toHaveLength(1));
  });
  it("says the number and the Versions", async () => {
    answers = [exact(7, { versions: [{ version: "final", count: 3 }, { version: "v2", count: 4 }] })];
    await openClear();
    expect(lines().join("\n")).toContain("7 outline entries in this Paper's Versions list the cards of this graph (final: 3, v2: 4)");
  });
  it("a count that changed under the dialog is not executed: nothing is removed", async () => {
    answers = [exact(1), exact(2), exact(2)];
    await openClear();
    confirm();
    await waitFor(() => expect(q(document, '[data-ui="argument-impact-changed"]')).not.toBeNull());
    expect(dels).toEqual([]);
  });
  it("in Chinese the numbers and Versions are the same", async () => {
    await i18n.changeLanguage("zh-CN");
    answers = [exact(7, { versions: [{ version: "final", count: 3 }, { version: "v2", count: 4 }] })];
    const container = await open("e-side");
    fireEvent.click(q(container, '[data-ui="argument-more-menu"]')!);
    fireEvent.click(q(container, '[data-ui="clear-argument-graph"]')!);
    await waitFor(() => expect(dialog()).not.toBeNull());
    const text = lines().join("\n");
    expect(text).toContain("7 个条目引用");
    expect(text).toContain("final：3、v2：4");
    await i18n.changeLanguage("en");
  });
});

describe("the replace/clear card", () => {
  type Card = Parameters<NonNullable<typeof replaceArgumentGraph.Body>>[0]["card"];
  const card = (over: Record<string, unknown> = {}): Card =>
    ({
      id: "11111111-1111-4111-8111-111111111111",
      runId: "22222222-2222-4222-8222-222222222222",
      toolCallId: "t",
      baseRev: 0,
      action: "replace_argument_graph",
      object: { kind: "paper", id: "tail-width" },
      label: "tail-width",
      mode: "replace",
      current: { arguments: 4, figures: 1, edges: 5 },
      next: { arguments: 3, figures: 0, edges: 2 },
      versions: 2,
      versionsState: "exact",
      outline: { state: "exact", count: 3, versions: [{ version: "v2", count: 3 }], unread: [] },
      objectDigest: "d".repeat(64),
      ...over,
    }) as unknown as Card;
  const text = (c: Card) => {
    const Body = replaceArgumentGraph.Body;
    const view = render(<Body card={c} />);
    const out = ui(view.container, "copilot-confirmation-outline").map((e) => e.textContent);
    const versions = ui(view.container, "copilot-confirmation-versions").map((e) => e.textContent);
    view.unmount();
    return { out, versions };
  };
  it("replace says the entries that list the cards the new graph lacks, and keeps the Version folders line", () => {
    const shown = text(card());
    expect(shown.out).toEqual(["3 outline entries in this Paper's Versions list cards the new graph no longer has (v2: 3); after this they will name cards that are not in the graph."]);
    expect(shown.versions).toEqual(["This Paper has 2 Version folders."]);
  });
  it("clear says the cards of this graph; not known and at least are told, never zero", () => {
    expect(text(card({ mode: "clear" })).out[0]).toContain("list the cards of this graph");
    expect(text(card({ outline: { state: "unknown", versions: [], unread: [] } })).out).toEqual(["It is not known which outline entries of this Paper's Versions list cards the new graph no longer has: the Paper's folder could not be listed."]);
    const least = text(card({ outline: { state: "at_least", count: 1, versions: [{ version: "final", count: 1 }], unread: [{ version: "v1", reason: "folder" }], olderOmitted: 2 } }));
    expect(least.out[0]).toContain("At least 1 outline entry");
    expect(least.out[1]).toBe("Not read whole: v1 (its folder cannot be taken).");
    expect(least.out[2]).toBe("2 older Version folders were not examined.");
  });
  it("a card of before the outline was counted says what it always said", () => {
    const { outline: _outline, ...old } = card() as unknown as Record<string, unknown>;
    const shown = text(old as unknown as Card);
    expect(shown.out).toEqual([]);
    expect(shown.versions[0]).toContain("2 Version folders. Their outlines name cards by id and are not read here");
  });
  it("a count of zero is said as zero, exactly", () => {
    expect(text(card({ outline: { state: "exact", count: 0, versions: [], unread: [] } })).out).toEqual(["No outline entry in this Paper's Versions lists cards the new graph no longer has."]);
  });
});
