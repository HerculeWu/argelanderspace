// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n";

// the real routing table of the WebSocket: the page subscribes to three message types, and a mock that kept one listener
// would hide that
const fake = vi.hoisted(() => ({ bus: null as unknown as import("../src/api/ws-bus").WsBus & { emit: (type: string, msg: unknown) => void } }));
vi.mock("../src/api/ws-instance", async () => {
  const { createFakeBus } = await import("../src/api/ws-bus");
  fake.bus = createFakeBus() as never;
  return { bus: fake.bus };
});

const read = vi.fn();
const graph = vi.fn();
const removal = vi.fn();
const removeMember = vi.fn();
const addMember = vi.fn();
vi.mock("../src/api/argument-library", () => ({
  fetchLibraryRead: (...a: unknown[]) => read(...a),
  fetchLibraryGraph: (...a: unknown[]) => graph(...a),
  fetchRemoval: (...a: unknown[]) => removal(...a),
  removeLibraryMember: (...a: unknown[]) => removeMember(...a),
  addLibraryMember: (...a: unknown[]) => addMember(...a),
  rebuildLibrary: async () => ({ kind: "ok", status: "ok", fingerprint: "", body: { included: [] } }),
  fetchLibraryFile: async () => ({ ok: false, reason: "not_found", detail: "" }),
}));

const { ArgumentLibraryMode } = await import("../src/argument-library/ArgumentLibraryMode");

const member = (key: string, extra: Record<string, unknown> = {}) => ({ key, dir: key, label: key.toUpperCase(), year: 2020, workId: `w-${key}`, title: key, workState: "found", inLibrary: true, ...extra });
const okRead = (over: Record<string, unknown> = {}) => ({
  ok: true,
  data: {
    ok: true,
    status: "ok",
    linkList: { state: "ok", fingerprint: "fp1" },
    members: [member("a"), member("b")],
    links: [],
    notes: [],
    library: { state: "current", fingerprint: "x" },
    stats: { members: 2, inLibrary: 2, leftOut: 0, links: 1, notes: 0, cards: 2, edges: 1, crossEdges: 1 },
    shorts: [],
    writing: [],
    ...over,
  },
});
const card = (id: string, paper: string, extra: Record<string, unknown> = {}) => ({ id, paper, kind: "end", title: `T ${id}`, claim: "c", grounds: [{ text: "g" }], warrant: "", backing: "", qualifier: "", rebuttal: "", references: [], audit: [], ...extra });
const okGraph = (over: Record<string, unknown> = {}) => ({
  ok: true,
  data: {
    ok: true,
    status: "ok",
    state: "ok",
    fingerprint: "lj",
    version: 1,
    papers: [{ key: "a", label: "A", year: 2020, title: "paper a" }, { key: "b", label: "B", year: 2021, title: "paper b" }],
    cards: [card("a:e", "a"), card("b:n", "b", { kind: "native" })],
    edges: [{ from: "b:n", to: "a:e", role: "grounds", cross: true }],
    skipped: 0,
    ...over,
  },
});

const mount = (props: Record<string, unknown> = {}) =>
  render(<ArgumentLibraryMode request={{ key: null, card: null, seq: 0 }} works={[]} onExit={() => undefined} onOpenWorkGraph={() => undefined} {...props} />);

beforeEach(() => {
  for (const m of [read, graph, removal, removeMember, addMember]) m.mockReset();
  read.mockResolvedValue(okRead());
  graph.mockResolvedValue(okGraph());
});
afterEach(cleanup);

describe("the argument library mode", () => {
  it("papers first: one node per paper, the cross links counted on the edge; the whole library is the switch", async () => {
    const page = vi.fn();
    mount({ onPage: page });
    await waitFor(() => expect(document.querySelectorAll('[data-ui="argument-library-node"]').length).toBe(2));
    expect(screen.getByRole("group", { name: /显示方式/ })).toBeTruthy();
    fireEvent.click(document.querySelector('[data-ui="argument-library-view-option"][data-ui-key="panorama"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-view"]')?.getAttribute("data-view")).toBe("panorama"));
    await waitFor(() => expect(page).toHaveBeenLastCalledWith(expect.objectContaining({ phase: "ready", mode: "panorama", members: 2, libraryState: "current" })));
  });

  it("a library.json that is stale or unknown says so; a missing or unreadable one is not an empty library", async () => {
    read.mockResolvedValue(okRead({ library: { state: "stale", fingerprint: "x", reasons: [{ kind: "links_changed" }] } }));
    mount();
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-stale"]')).not.toBeNull());
    cleanup();
    read.mockResolvedValue(okRead({ library: { state: "unknown", fingerprint: "x", unreadable: ["a"], reasons: [] } }));
    mount();
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-unknown"]')).not.toBeNull());
    cleanup();
    graph.mockResolvedValue({ ok: true, data: { ok: true, status: "ok", state: "unreadable", reason: "not_json" } });
    read.mockResolvedValue(okRead({ library: { state: "unreadable", reason: "not_json" } }));
    mount();
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-graph-unreadable"]')).not.toBeNull());
    expect(document.querySelector('[data-ui="argument-library-empty"]')).toBeNull();
  });

  it("members not in library.json show their reason by category", async () => {
    read.mockResolvedValue(okRead({ members: [member("a", { inLibrary: false, leftOut: { reason: "upstream_key_rule", detail: "x" } }), member("b", { inLibrary: false, leftOut: { reason: "check_failed", problems: ["p"] } }), member("c", { workId: null, workState: "unreadable", inLibrary: false, leftOut: { reason: "not_rebuilt" } })] }));
    mount();
    await waitFor(() => expect(document.querySelectorAll('[data-ui="argument-library-member"]').length).toBe(3));
    const standing = (k: string) => document.querySelector(`[data-ui="argument-library-member"][data-ui-key="${k}"]`)?.getAttribute("data-standing");
    expect([standing("a"), standing("b"), standing("c")]).toEqual(["upstream_key_rule", "check_failed", "not_rebuilt"]);
    // a Work the literature library could not be read for is "not known", never "none"
    expect(document.querySelector('[data-ui="argument-library-member"][data-ui-key="c"]')?.textContent).toContain("不知道对应的是哪篇文献");
  });

  it("removal: the dialog shows the numbers read now; when the files changed nothing is removed and the new numbers are shown", async () => {
    const impact = (known: number, digest: string) => ({ ok: true, data: { ok: true, status: "ok", impact: { key: "a", label: "A", work: { id: "w-a", title: "paper a" }, workUnreadable: false, links: 1, notes: 0, references: { target: { key: "a", card: null }, known, unknown: 0, files: [] }, fingerprint: "fp1", digest } } });
    removal.mockResolvedValueOnce(impact(0, "d0")).mockResolvedValue(impact(2, "d2"));
    removeMember.mockResolvedValueOnce({ kind: "expired", detail: "x" });
    mount();
    await waitFor(() => expect(document.querySelectorAll('[data-ui="argument-library-member"]').length).toBe(2));
    fireEvent.click(document.querySelector('[data-ui="remove-argument-library-member"][data-ui-key="a"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-remove-references"]')?.textContent).toContain("0 处"));
    fireEvent.click(document.querySelector('[data-ui="confirm-remove-argument-library-member"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-remove-note"]')).not.toBeNull());
    // the digest of the numbers the dialog had shown was sent, and the dialog now shows the new ones
    expect(removeMember).toHaveBeenCalledWith("a", { expectedFingerprint: "fp1", digest: "d0", workUnreadable: false });
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-remove-references"]')?.textContent).toContain("2 处"));
    expect(document.querySelector('[data-ui="argument-library-remove-dialog"]')).not.toBeNull();
  });

  it("an unreadable count is said as at least, never as zero", async () => {
    removal.mockResolvedValue({ ok: true, data: { ok: true, status: "ok", impact: { key: "a", label: "A", work: null, workUnreadable: true, links: 0, notes: 0, references: { target: { key: "a", card: null }, known: 0, unknown: 1, files: [] }, fingerprint: "fp1", digest: "d" } } });
    mount();
    await waitFor(() => expect(document.querySelectorAll('[data-ui="argument-library-member"]').length).toBe(2));
    fireEvent.click(document.querySelector('[data-ui="remove-argument-library-member"][data-ui-key="a"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-remove-references"]')?.textContent).toContain("不知道"));
    expect(document.querySelector('[data-ui="argument-library-remove-work"]')?.textContent).toContain("不知道");
  });

  it("an external write refreshes the page; both subscriptions answer (library change and paper change)", async () => {
    mount();
    await waitFor(() => expect(document.querySelectorAll('[data-ui="argument-library-member"]').length).toBe(2));
    read.mockResolvedValue(okRead({ members: [member("a"), member("b"), member("c")] }));
    act(() => fake.bus.emit("argument-library.changed", { type: "argument-library.changed", parts: ["links"], at: "t" }));
    await waitFor(() => expect(document.querySelectorAll('[data-ui="argument-library-member"]').length).toBe(3));
    read.mockResolvedValue(okRead({ members: [member("a")] }));
    act(() => fake.bus.emit("argument.changed", { type: "argument.changed", work_id: null, key: "a", at: "t" }));
    await waitFor(() => expect(document.querySelectorAll('[data-ui="argument-library-member"]').length).toBe(1));
  });

  it("a failed refresh keeps what was read and says it is old", async () => {
    mount();
    await waitFor(() => expect(document.querySelectorAll('[data-ui="argument-library-member"]').length).toBe(2));
    read.mockResolvedValue({ ok: false, kind: "unreachable", detail: "down", status: 0 });
    act(() => fake.bus.emit("argument-library.changed", { type: "argument-library.changed", parts: ["library"], at: "t" }));
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-read-problem"]')).not.toBeNull());
    expect(document.querySelectorAll('[data-ui="argument-library-member"]').length).toBe(2);
  });

  it("a link list that cannot be used is reported, and members cannot be added over it", async () => {
    read.mockResolvedValue(okRead({ linkList: { state: "invalid", fingerprint: null, reason: "not_json", problems: ["bad"] } }));
    mount();
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-links-invalid"]')).not.toBeNull());
    expect((document.querySelector('[data-ui="argument-library-add-member"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it("an empty library offers the first member; a conflict on add writes nothing and keeps the dialog open", async () => {
    read.mockResolvedValue(okRead({ linkList: { state: "absent", fingerprint: null }, members: [], library: { state: "absent" }, stats: { members: 0, inLibrary: 0, leftOut: 0, links: 0, notes: 0, cards: null, edges: null, crossEdges: null } }));
    graph.mockResolvedValue({ ok: true, data: { ok: true, status: "ok", state: "absent" } });
    addMember.mockResolvedValue({ kind: "conflict", fingerprint: "other" });
    mount({ works: [{ id: "w1", title: "Some work", authors: "X", year: 2020, cite: "x2020", venue: "", type: "article", tags: [], pdf: false, read: false, star: false }] });
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-empty"]')).not.toBeNull());
    fireEvent.click(document.querySelector('[data-ui="argument-library-empty-add"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-ui="add-library-member"]')).not.toBeNull());
    fireEvent.click(document.querySelector('[data-ui="add-library-member"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-add-message"]')).not.toBeNull());
    expect(addMember).toHaveBeenCalledWith({ workId: "w1", expectedFingerprint: null });
    expect(document.querySelector('[data-ui="argument-library-add-dialog"]')).not.toBeNull();
  });

  it("a card named from elsewhere opens selected, with what it stands on across the paper boundary", async () => {
    mount({ request: { key: "a", card: "a:e", seq: 0 } });
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-card"]')).not.toBeNull());
    const cross = document.querySelector('[data-ui="argument-library-neighbour"][data-ui-key="b:n"]');
    expect(cross?.getAttribute("data-cross")).toBe("true");
  });

  // ---- ticket 09 fix round ---------------------------------------------------------------------------------------- //

  const nodes = () => document.querySelectorAll('[data-ui="argument-library-node"]').length;
  const openMemberA = () => fireEvent.click(document.querySelector('[data-ui="argument-library-member"][data-ui-key="a"] .side-ref') as Element);

  describe("opening a paper and getting back to the overview", () => {
    beforeEach(() => window.history.replaceState(null, "", "/#argument-library"));

    it("opening a paper from the overview is its own history entry, the address names it, and the return is the browser's Back", async () => {
      mount();
      await waitFor(() => expect(nodes()).toBe(2));
      const before = window.history.length;
      openMemberA();
      await waitFor(() => expect(window.location.hash).toBe("#argument-library/a"));
      expect(window.history.length).toBe(before + 1);
      // the paper opened: its card and the card of the other paper that feeds it
      await waitFor(() => expect(nodes()).toBe(2));
      fireEvent.click(document.querySelector('[data-ui="library-all-papers"]') as Element);
      await waitFor(() => expect(window.location.hash).toBe("#argument-library"));
      expect(document.querySelector('[data-ui="library-all-papers"]')).toBeNull();
      expect(window.history.length).toBe(before + 1);
    });

    it.each([
      ["the Papers option", () => fireEvent.click(document.querySelector('[data-ui="argument-library-view-option"][data-ui-key="overview"]') as Element)],
      ["Escape with no panel and no dialog", () => fireEvent.keyDown(document, { key: "Escape" })],
    ])("%s returns from an opened paper to the overview", async (_n, act) => {
      mount({ request: { key: "a", card: null, seq: 0 } });
      await waitFor(() => expect(document.querySelector('[data-ui="library-all-papers"]')).not.toBeNull());
      act();
      await waitFor(() => expect(document.querySelector('[data-ui="library-all-papers"]')).toBeNull());
      // a deep link has no entry of ours behind it: the entry is replaced by the overview's address
      expect(window.location.hash).toBe("#argument-library");
    });

    it("Escape closes an open card first (and gives the keyboard back to its node), and only the next one leaves the paper", async () => {
      mount({ request: { key: "a", card: "a:e", seq: 0 } });
      await waitFor(() => expect(document.querySelector('[data-ui="argument-library-card"]')).not.toBeNull());
      fireEvent.keyDown(document, { key: "Escape" });
      await waitFor(() => expect(document.querySelector('[data-ui="argument-library-card"]')).toBeNull());
      expect(document.querySelector('[data-ui="library-all-papers"]')).not.toBeNull();
      fireEvent.keyDown(document, { key: "Escape" });
      await waitFor(() => expect(document.querySelector('[data-ui="library-all-papers"]')).toBeNull());
    });

    it("a member that is not in library.json opens its panel with the reason and a way back, never an empty canvas", async () => {
      read.mockResolvedValue(okRead({ members: [member("a"), member("b"), member("x", { inLibrary: false, leftOut: { reason: "check_failed", problems: ["no reading.json"] } })] }));
      window.history.replaceState(null, "", "/#argument-library/x");
      mount({ request: { key: "x", card: null, seq: 0 } });
      await waitFor(() => expect(document.querySelector('[data-ui="argument-library-undrawn"]')).not.toBeNull());
      expect(document.querySelector('[data-ui="argument-library-member-problems"]')?.textContent).toContain("no reading.json");
      expect(window.location.hash).toBe("#argument-library/x");
      fireEvent.click(document.querySelector('[data-ui="library-all-papers-empty"]') as Element);
      await waitFor(() => expect(nodes()).toBe(2));
      expect(window.location.hash).toBe("#argument-library");
    });

    it("a key that is no member at all falls back to the overview, and the address says so", async () => {
      window.history.replaceState(null, "", "/#argument-library/nope");
      mount({ request: { key: "nope", card: null, seq: 0 } });
      await waitFor(() => expect(window.location.hash).toBe("#argument-library"));
      await waitFor(() => expect(nodes()).toBe(2));
    });
  });

  it("a new request while the mode is open opens that paper and selects that card, every time (also the same card again)", async () => {
    const { rerender } = mount();
    await waitFor(() => expect(nodes()).toBe(2));
    const withRequest = (r: { key: string | null; card: string | null; seq: number }) => rerender(<ArgumentLibraryMode request={r} works={[]} onExit={() => undefined} onOpenWorkGraph={() => undefined} />);
    withRequest({ key: "a", card: "a:e", seq: 1 });
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-card"]')?.getAttribute("data-ui-key")).toBe("a:e"));
    // the panel is closed by hand; the same jump again selects it again
    fireEvent.click(document.querySelector('[data-ui="close-argument-library-card"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-card"]')).toBeNull());
    withRequest({ key: "a", card: "a:e", seq: 2 });
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-card"]')?.getAttribute("data-ui-key")).toBe("a:e"));
    // another card of another paper
    withRequest({ key: "b", card: "b:n", seq: 3 });
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-card"]')?.getAttribute("data-ui-key")).toBe("b:n"));
    // the overview again (a hash without a key)
    withRequest({ key: null, card: null, seq: 4 });
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-card"]')).toBeNull());
    expect(document.querySelector('[data-ui="library-all-papers"]')).toBeNull();
  });

  describe("a link list that cannot be read is not an empty library", () => {
    const invalid = { linkList: { state: "invalid", fingerprint: null, reason: "not_json", problems: ["bad"] }, members: [], library: { state: "absent" }, stats: { members: 0, inLibrary: 0, leftOut: 0, links: 0, notes: 0, cards: null, edges: null, crossEdges: null } };
    it("no count, no 'no members', and the Copilot is told null, not 0", async () => {
      read.mockResolvedValue(okRead(invalid));
      graph.mockResolvedValue({ ok: true, data: { ok: true, status: "ok", state: "absent" } });
      const page = vi.fn();
      mount({ onPage: page });
      await waitFor(() => expect(document.querySelector('[data-ui="argument-library-links-unknown"]')).not.toBeNull());
      const text = document.body.textContent ?? "";
      expect(document.querySelector('[data-ui="argument-library-title"]')?.textContent).not.toMatch(/0/);
      expect(document.querySelector('[data-ui="argument-library-counts"]')).toBeNull();
      expect(document.querySelector('[data-ui="argument-library-empty"]')).toBeNull();
      expect(document.querySelector('[data-ui="argument-library-members-unknown"]')).not.toBeNull();
      expect(text).not.toContain("没有成员");
      await waitFor(() => expect(page).toHaveBeenLastCalledWith(expect.objectContaining({ phase: "ready", members: null, leftOut: null, auditNotes: null, linkListState: "invalid:not_json" })));
    });
  });

  it("with no usable library.json a member is 'not known', whatever the check found", async () => {
    read.mockResolvedValue(okRead({ library: { state: "absent" }, members: [member("a", { inLibrary: null, leftOut: { reason: "not_rebuilt" } }), member("b", { inLibrary: null })] }));
    graph.mockResolvedValue({ ok: true, data: { ok: true, status: "ok", state: "absent" } });
    mount();
    await waitFor(() => expect(document.querySelectorAll('[data-ui="argument-library-member"]').length).toBe(2));
    expect([...document.querySelectorAll('[data-ui="argument-library-member"]')].map((m) => m.getAttribute("data-standing"))).toEqual(["no_library", "no_library"]);
  });

  it("a library.json of a version this build does not know is reported and not drawn", async () => {
    graph.mockResolvedValue({ ok: true, data: { ok: true, status: "ok", state: "unknown_version", version: "2" } });
    mount();
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-graph-unknown-version"]')).not.toBeNull());
    expect(nodes()).toBe(0);
    expect(document.querySelector('[data-ui="argument-library-graph-unknown-version"]')?.textContent).toContain("2");
  });

  describe("a refresh is one pair of reads", () => {
    const bigRead = (members: string[]) => okRead({ members: members.map((k) => member(k)) });
    const members = () => [...document.querySelectorAll('[data-ui="argument-library-member"]')].map((m) => m.getAttribute("data-ui-key"));
    const refresh = () => act(() => fake.bus.emit("argument-library.changed", { type: "argument-library.changed", parts: ["library"], at: "t" }));
    const fail = { ok: false, kind: "unreachable", detail: "down", status: 0 };
    const cards = (...ids: string[]) => okGraph({ papers: ids.map((k) => ({ key: k, label: k.toUpperCase(), year: 2020, title: k })), cards: ids.map((k) => card(`${k}:e`, k)), edges: [] });

    it.each([
      ["read ok, graph failed", bigRead(["a", "b", "c"]), fail],
      ["read failed, graph ok", fail, cards("a", "b", "c")],
      ["both failed", fail, fail],
    ])("%s: both stay as they were and the banner says the refresh failed", async (_n, r, g) => {
      const page = vi.fn();
      mount({ onPage: page });
      await waitFor(() => expect(nodes()).toBe(2));
      read.mockResolvedValue(r);
      graph.mockResolvedValue(g);
      refresh();
      await waitFor(() => expect(document.querySelector('[data-ui="argument-library-read-problem"]')).not.toBeNull());
      expect(members()).toEqual(["a", "b"]);
      expect(nodes()).toBe(2);
      // the Copilot is told it is the last read, and the states are that read's, not "failed"
      await waitFor(() => expect(page).toHaveBeenLastCalledWith(expect.objectContaining({ phase: "ready", refreshFailed: true, linkListState: "ok", libraryState: "current", members: 2 })));
    });

    it("both answered: both are replaced together", async () => {
      mount();
      await waitFor(() => expect(nodes()).toBe(2));
      read.mockResolvedValue(bigRead(["a", "b", "c"]));
      graph.mockResolvedValue(cards("a", "b", "c"));
      refresh();
      await waitFor(() => expect(members()).toEqual(["a", "b", "c"]));
      expect(nodes()).toBe(3);
      expect(document.querySelector('[data-ui="argument-library-read-problem"]')).toBeNull();
    });
  });

  it("a library too large to draw its cards shows the papers only, says so, and gives no panorama", async () => {
    graph.mockResolvedValue(okGraph({ cards: [], edges: [], tooLarge: { cards: 5000, links: [{ from: "b", to: "a", count: 3 }] } }));
    mount();
    await waitFor(() => expect(nodes()).toBe(2));
    expect(document.querySelector('[data-ui="argument-library-too-large"]')).not.toBeNull();
    expect(document.querySelector('[data-ui="argument-library-view-switch"]')).toBeNull();
    expect(document.querySelector('[data-ui="argument-library-edge"]')?.getAttribute("data-edge-tag")).toBe("cross");
    expect(document.querySelector('[data-ui="argument-library-audit-count"]')).toBeNull();
  });

  it("an End card has its Sentence labelled, with its reader", async () => {
    graph.mockResolvedValue(okGraph({ cards: [card("a:e", "a", { sentence: "We find X.", reader: "Astronomers" }), card("b:n", "b", { kind: "native" })] }));
    mount({ request: { key: "a", card: "a:e", seq: 0 } });
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-card-sentence"]')).not.toBeNull());
    expect(document.querySelector('[data-ui="argument-library-card-sentence"] h4')?.textContent).toBe("Sentence");
    expect(document.querySelector('[data-ui="argument-library-card-reader"]')?.textContent).toBe("Astronomers");
  });

  it("Audit Notes of the link list are across papers, a paper's own are within one; the badge and the Copilot count the same", async () => {
    read.mockResolvedValue(okRead({ notes: [{ paper: "a", card: "e", note: "a cites b, and they disagree" }] }));
    graph.mockResolvedValue(okGraph({ cards: [card("a:e", "a", { audit: ["a cites b, and they disagree", "own loop"] }), card("b:n", "b", { kind: "native", audit: ["own note of b"] })] }));
    const page = vi.fn();
    mount({ onPage: page });
    await waitFor(() => expect(document.querySelectorAll('[data-ui="argument-library-audit-note"]').length).toBe(3));
    const across = [...document.querySelectorAll('[data-ui="argument-library-audit-note"]')].map((n) => `${n.querySelector(".al-note-text")?.textContent}:${n.getAttribute("data-across")}`);
    expect(across).toEqual(["a cites b, and they disagree:true", "own loop:false", "own note of b:false"]);
    expect(document.querySelector('[data-ui="argument-library-audit-count"]')?.getAttribute("data-count")).toBe("3");
    await waitFor(() => expect(page).toHaveBeenLastCalledWith(expect.objectContaining({ auditNotes: 3 })));
  });
});
