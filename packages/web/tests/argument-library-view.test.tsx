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
  putLibraryLinks: vi.fn(),
  putLibraryNotes: vi.fn(),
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
  render(<ArgumentLibraryMode initialKey={null} works={[]} onExit={() => undefined} onOpenWorkGraph={() => undefined} {...props} />);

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
    fireEvent.click(document.querySelector('[data-ui="remove-library-member"][data-ui-key="a"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-remove-references"]')?.textContent).toContain("没有对它的卡片的引用"));
    fireEvent.click(document.querySelector('[data-ui="confirm-remove-library-member"]') as Element);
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
    fireEvent.click(document.querySelector('[data-ui="remove-library-member"][data-ui-key="a"]') as Element);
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
    mount({ initialKey: "a", initialCard: "a:e" });
    await waitFor(() => expect(document.querySelector('[data-ui="argument-library-card"]')).not.toBeNull());
    const cross = document.querySelector('[data-ui="argument-library-neighbour"][data-ui-key="b:n"]');
    expect(cross?.getAttribute("data-cross")).toBe("true");
  });
});
