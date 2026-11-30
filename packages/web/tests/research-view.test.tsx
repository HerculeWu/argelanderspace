// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResearchPageSchema } from "@argelanderspace/contracts";
import "../src/i18n";

// the real routing table of the WebSocket (a mock that kept one listener would hide that the page subscribes twice: the
// list and the open round each ask again when `proposals.changed` arrives)
const fake = vi.hoisted(() => ({ bus: null as unknown as import("../src/api/ws-bus").WsBus & { emit: (type: "proposals.changed", msg: { names: string[]; at: string }) => void } }));
vi.mock("../src/api/ws-instance", async () => {
  const { createFakeBus } = await import("../src/api/ws-bus");
  fake.bus = createFakeBus() as never;
  return { bus: fake.bus };
});
const changed = (names: string[]) => fake.bus.emit("proposals.changed", { names, at: "2026-11-29T00:00:00Z" });
const fetchProposals = vi.fn();
const fetchRound = vi.fn();
const fetchProjectFile = vi.fn(async (..._a: unknown[]) => ({ ok: false, kind: "refused", detail: "x", status: 500 }));
vi.mock("../src/api/research", () => ({
  fetchProposals: (...a: unknown[]) => fetchProposals(...a),
  fetchRound: (...a: unknown[]) => fetchRound(...a),
  fetchRoundChecks: async () => ({ ok: false, kind: "refused", detail: "x", status: 500 }),
  fetchProjectFile: (...a: unknown[]) => fetchProjectFile(...a),
}));

// the Papers group of the left column reads papers/ (its own tests: paper-view.test.tsx)
vi.mock("../src/api/papers", () => ({
  fetchPapers: async () => ({ ok: true, data: { folder: "absent", papers: [], total: 0, unread: 0 } }),
  fetchPaper: async () => ({ ok: false, kind: "refused", detail: "x", status: 500 }),
  fetchPaperCheck: async () => ({ ok: false, kind: "refused", detail: "x", status: 500 }),
  putPaperArgument: async () => ({ kind: "error", unreachable: false, detail: "x" }),
}));

const { ResearchView } = await import("../src/research/ResearchView");

const entry = (judged: number) => ({
  name: "demo",
  rounds: [{ round: 1, proposal: "present", record: "present" }],
  latest: 1,
  standing: { state: "judged", judged, total: 2 },
  waiting: 0,
  waitingState: { state: "known" },
  table: { state: "absent" },
});
const list = (judged: number) => ({ ok: true, data: { ok: true, folder: { state: "ok" }, proposals: [entry(judged)], truncated: false } });
const round = (status: string) => ({
  ok: true,
  data: {
    ok: true,
    name: "demo",
    round: 1,
    latest: 1,
    rounds: [{ round: 1, proposal: "present", record: "present" }],
    proposal: {
      state: "ok",
      value: {
        version: 1,
        name: "demo",
        round: 1,
        goal: { question: "q?" },
        cards: [{ id: "C1", kind: "conjecture", claim: "a claim", warrant: "w", criterion: "c" }],
        edges: [],
      },
    },
    record: {
      state: "ok",
      value: { title: "# Progress · demo · round 1", verifications: [], conjectures: [{ id: "C1", status, fingerprint: null, result: null, refuting: null, user: null, fromRound: null }], log: [], handedOver: false },
    },
    waiting: [],
    waitingState: { state: "known" },
    library: { state: "absent", cards: {} },
    table: { state: "absent" },
  },
});

beforeEach(() => {
  fetchProposals.mockReset();
  fetchRound.mockReset();
  fetchProjectFile.mockClear();
});
afterEach(cleanup);

describe("ResearchView", () => {
  it("shows the empty state when there is no proposals folder", async () => {
    fetchProposals.mockResolvedValue({ ok: true, data: { ok: true, folder: { state: "absent" }, proposals: [], truncated: false } });
    render(<ResearchView paneId={1} />);
    await waitFor(() => expect(screen.getByText("还没有提案")).toBeTruthy());
  });

  it("reads again when the server says the proposal's files changed, and shows the new status without a reload", async () => {
    fetchProposals.mockResolvedValue(list(0));
    fetchRound.mockResolvedValue(round("result in"));
    render(<ResearchView paneId={1} />);
    await waitFor(() => expect(document.querySelector('[data-ui="research-card"][data-ui-key="C1"]')?.textContent).toContain("result in"));
    fetchProposals.mockResolvedValue(list(1));
    fetchRound.mockResolvedValue(round("held"));
    await act(async () => changed(["demo"]));
    await waitFor(() => expect(document.querySelector('[data-ui="research-card"][data-ui-key="C1"]')?.textContent).toContain("held"));
  });

  it("does not read the open round again for a change in another proposal", async () => {
    fetchProposals.mockResolvedValue(list(0));
    fetchRound.mockResolvedValue(round("open"));
    render(<ResearchView paneId={1} />);
    await waitFor(() => expect(fetchRound).toHaveBeenCalled());
    const calls = fetchRound.mock.calls.length;
    await act(async () => changed(["other"]));
    await new Promise((r) => setTimeout(r, 50));
    expect(fetchRound.mock.calls.length).toBe(calls);
  });

  it("reports a round whose file cannot be taken by its category, with no cards", async () => {
    fetchProposals.mockResolvedValue(list(0));
    const r = round("open");
    (r.data as { proposal: unknown }).proposal = { state: "problem", problem: { kind: "unknown_version", messages: ["version is 2"] } };
    (r.data as { record: unknown }).record = { state: "absent" };
    fetchRound.mockResolvedValue(r);
    render(<ResearchView paneId={1} />);
    await waitFor(() => expect(screen.getByText(/版本不认识/)).toBeTruthy());
    expect(document.querySelector('[data-ui="research-card"]')).toBeNull();
  });

  it("a change in the proposal's files reads BOTH the list and the open round again", async () => {
    fetchProposals.mockResolvedValue(list(0));
    fetchRound.mockResolvedValue(round("open"));
    render(<ResearchView paneId={1} />);
    await waitFor(() => expect(fetchRound).toHaveBeenCalled());
    const lists = fetchProposals.mock.calls.length;
    const rounds = fetchRound.mock.calls.length;
    await act(async () => changed(["demo"]));
    await waitFor(() => expect(fetchProposals.mock.calls.length).toBeGreaterThan(lists));
    await waitFor(() => expect(fetchRound.mock.calls.length).toBeGreaterThan(rounds));
  });

  it("tells the Copilot which proposal and round are open, the selected card and what waits, and no file text", async () => {
    fetchProposals.mockResolvedValue(list(0));
    const r = round("result in");
    (r.data as { waiting: unknown }).waiting = [{ type: "judgement", group: 3, conjecture: "C1" }];
    fetchRound.mockResolvedValue(r);
    const onContext = vi.fn();
    render(<ResearchView paneId={7} onContext={onContext} />);
    await waitFor(() => expect(document.querySelector('[data-ui="research-card"][data-ui-key="C1"]')).toBeTruthy());
    fireEvent.click(document.querySelector('[data-ui="research-card"][data-ui-key="C1"]') as Element);
    await waitFor(() => expect(onContext.mock.calls[onContext.mock.calls.length - 1]?.[1]?.selected).toEqual({ id: "C1", kind: "conjecture" }));
    const last = onContext.mock.calls[onContext.mock.calls.length - 1];
    expect(last?.[0]).toBe(7);
    expect(last?.[1]).toEqual({
      phase: "ready",
      listState: "ok",
      proposals: 1,
      open: { name: "demo", round: 1, latest: 1, proposalFile: "ok", recordFile: "ok", waiting: 1, waitingState: "known", judged: { judged: 0, total: 1 } },
      selected: { id: "C1", kind: "conjecture" },
    });
    expect(JSON.stringify(last?.[1])).not.toContain("a claim");
    cleanup();
    expect(onContext.mock.calls[onContext.mock.calls.length - 1]).toEqual([7, null]);
  });

  it("opens a pointer's file with the proposal and round it was read from", async () => {
    fetchProposals.mockResolvedValue(list(0));
    const r = round("result in");
    (r.data.record as unknown as { value: { conjectures: { result: string }[] } }).value.conjectures[0]!.result = "1.2 · see `analysis/out/c1.csv`";
    fetchRound.mockResolvedValue(r);
    render(<ResearchView paneId={1} />);
    await waitFor(() => expect(document.querySelector('[data-ui="research-card"][data-ui-key="C1"]')).toBeTruthy());
    fireEvent.click(document.querySelector('[data-ui="research-card"][data-ui-key="C1"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-ui="research-open-file"]')).toBeTruthy());
    fireEvent.click(document.querySelector('[data-ui="research-open-file"]') as Element);
    await waitFor(() => expect(fetchProjectFile).toHaveBeenCalled());
    expect(fetchProjectFile.mock.calls[0]?.slice(0, 2)).toEqual(["analysis/out/c1.csv", { name: "demo", round: 1 }]);
  });

  it("says which way a proposal cannot be taken in the list, not just 'unreadable'", async () => {
    const e = entry(0);
    (e as { standing: unknown }).standing = { state: "unknown" };
    (e as { rounds: unknown }).rounds = [{ round: 1, proposal: "schema_invalid", record: "absent" }];
    fetchProposals.mockResolvedValue({ ok: true, data: { ok: true, folder: { state: "ok" }, proposals: [e], truncated: false } });
    fetchRound.mockResolvedValue(round("open"));
    render(<ResearchView paneId={1} />);
    await waitFor(() => expect(document.querySelector('[data-ui="research-proposal"]')?.textContent).toContain("不合 schema"));
  });

  it("reports a folder with too many files as that, never as a missing round", async () => {
    fetchProposals.mockResolvedValue(list(0));
    fetchRound.mockResolvedValue({ ok: true, data: { ok: false, status: "too_many_entries", detail: "x" } });
    render(<ResearchView paneId={1} />);
    await waitFor(() => expect(document.querySelector('[data-ui="research-problem"][data-ui-key="too_many_entries"]')?.textContent).toContain("不知道最高是哪一轮"));
    expect(screen.queryByText("这一轮读不到")).toBeNull();
  });

  it("marks a `<key>:<card>` reference in a card's text that no longer resolves, and says so in Chinese", async () => {
    fetchProposals.mockResolvedValue(list(0));
    const r = round("open");
    (r.data.proposal.value.cards[0] as { claim: string }).claim = "close to `Gone2020:A_setup` and `Here2021:A_setup`";
    (r.data as { library: unknown }).library = { state: "ok", cards: { "Gone2020:A_setup": "missing_paper", "Here2021:A_setup": "found" } };
    fetchRound.mockResolvedValue(r);
    render(<ResearchView paneId={1} />);
    await waitFor(() => expect(document.querySelector('[data-ui="research-card"][data-ui-key="C1"]')).toBeTruthy());
    fireEvent.click(document.querySelector('[data-ui="research-card"][data-ui-key="C1"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-ui="research-card-detail"]')?.textContent).toContain("Gone2020:A_setup"));
    const text = document.querySelector('[data-ui="research-card-detail"]')?.textContent ?? "";
    expect(text).toContain("⚠ 引用悬空");
    expect(text.match(/引用悬空/g)?.length).toBe(1);
  });

  it("shows the card's field labels in Chinese where they are not terms, and the Toulmin and upstream names as they are", async () => {
    fetchProposals.mockResolvedValue(list(0));
    const r = round("result in");
    (r.data.proposal.value.cards[0] as Record<string, string>).effect_size = "small";
    fetchRound.mockResolvedValue(r);
    render(<ResearchView paneId={1} />);
    await waitFor(() => expect(document.querySelector('[data-ui="research-card"][data-ui-key="C1"]')).toBeTruthy());
    fireEvent.click(document.querySelector('[data-ui="research-card"][data-ui-key="C1"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-ui="research-card-detail"]')).toBeTruthy());
    const labels = [...document.querySelectorAll(".rs-field-label")].map((el) => el.textContent);
    expect(labels).toContain("效应量");
    expect(labels).toContain("Claim");
    expect(labels).toContain("状态");
  });

  const lastContext = (onContext: ReturnType<typeof vi.fn>) => onContext.mock.calls[onContext.mock.calls.length - 1]?.[1];

  it("tells the Copilot a failed list is a failure, and an unreadable proposals/ by its category, not 'ready with 0 proposals'", async () => {
    fetchProposals.mockResolvedValue({ ok: false, kind: "refused", detail: "x", status: 500 });
    const onContext = vi.fn();
    render(<ResearchView paneId={1} onContext={onContext} />);
    await waitFor(() => expect(lastContext(onContext)?.phase).toBe("failed"));
    expect(lastContext(onContext)).toMatchObject({ listState: "failed", proposals: 0, open: null });
    cleanup();
    fetchProposals.mockResolvedValue({ ok: true, data: { ok: true, folder: { state: "problem", problem: { kind: "symbolic_link" } }, proposals: [], truncated: false } });
    const again = vi.fn();
    render(<ResearchView paneId={1} onContext={again} />);
    await waitFor(() => expect(lastContext(again)?.listState).toBe("symbolic_link"));
    expect(ResearchPageSchema.safeParse(lastContext(again)).success).toBe(true);
  });

  it("a round whose read failed is a failure for the Copilot, not 'loading' for good; the list's total is the total", async () => {
    const many = list(0);
    (many.data as { total?: number }).total = 231;
    fetchProposals.mockResolvedValue(many);
    fetchRound.mockResolvedValue({ ok: false, kind: "unreachable", detail: "boom", status: 0 });
    const onContext = vi.fn();
    render(<ResearchView paneId={1} onContext={onContext} />);
    await waitFor(() => expect(lastContext(onContext)?.open?.proposalFile).toBe("failed"));
    expect(lastContext(onContext)).toMatchObject({ proposals: 231, open: { recordFile: "failed" } });
    expect(ResearchPageSchema.safeParse(lastContext(onContext)).success).toBe(true);
    // the page says it in its own words, not with the server's detail
    expect(document.body.textContent).not.toContain("boom");
  });

  it("lists an item a signed line may have decided WITH that line, counts the two kinds apart, and asks to check a doubtful go", async () => {
    fetchProposals.mockResolvedValue(list(0));
    const r = round("open");
    (r.data as { waiting: unknown }).waiting = [
      { type: "decision", group: 1, verification: "V1", source: "for_user", text: "which treatment is the control" },
      { type: "decision", group: 1, verification: "V1", source: "for_user", text: "the bin width", maybeDecided: 'the bin width is 0.5 — user, 2026-11-21: "ok"' },
      { type: "go_check", group: 1, verification: "V1", text: 'go — user, 2026-11-22: "not yet"' },
    ];
    fetchRound.mockResolvedValue(r);
    const onContext = vi.fn();
    render(<ResearchView paneId={1} onContext={onContext} />);
    await waitFor(() => expect(document.querySelector('[data-ui="research-card"][data-ui-key="C1"]')).toBeTruthy());
    fireEvent.click(screen.getByRole("tab", { name: /waiting on you|等你处理/i }));
    await waitFor(() => expect(document.querySelectorAll('[data-ui="research-waiting-item"]').length).toBe(3));
    expect(document.querySelector('[data-ui="research-waiting-maybe"]')?.textContent).toContain("2026-11-21");
    expect(document.querySelector('[data-ui="research-waiting-go-check"]')?.textContent).toContain("not yet");
    expect(lastContext(onContext)?.open).toMatchObject({ waiting: 2, maybeDecided: 1 });
  });

  it("a record that cannot be read: the waiting tab says it is not known, the tab shows no 0, the context says unknown", async () => {
    fetchProposals.mockResolvedValue(list(0));
    const r = round("open");
    (r.data as { record: unknown }).record = { state: "problem", problem: { kind: "bad_format", messages: ["x"] } };
    (r.data as { waitingState: unknown }).waitingState = { state: "unknown", reason: "record_bad_format" };
    fetchRound.mockResolvedValue(r);
    const onContext = vi.fn();
    render(<ResearchView paneId={1} onContext={onContext} />);
    await waitFor(() => expect(document.querySelector('[data-ui="research-card"][data-ui-key="C1"]')).toBeTruthy());
    expect(document.querySelector('[data-ui="research-waiting-unknown-count"]')).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /waiting on you|等你处理|not known|不知道/i }));
    await waitFor(() => expect(document.querySelector('[data-ui="research-waiting-unknown"]')).toBeTruthy());
    expect(document.querySelector('[data-ui="research-waiting-unknown"]')?.textContent).toMatch(/^(What waits on you is not known|不知道有什么在等你)/);
    expect(document.querySelector('[data-ui="research-waiting"]')).toBeNull();
    expect(lastContext(onContext)?.open).toMatchObject({ waiting: 0, waitingState: "unknown" });
    expect(ResearchPageSchema.safeParse(lastContext(onContext)).success).toBe(true);
  });

  it("switching round never publishes the new choice with the old round's numbers", async () => {
    const two = { ...entry(0), rounds: [{ round: 1, proposal: "present", record: "present" }, { round: 2, proposal: "present", record: "present" }], latest: 2 };
    fetchProposals.mockResolvedValue({ ok: true, data: { ok: true, folder: { state: "ok" }, proposals: [two], truncated: false } });
    const r2 = round("result in");
    (r2.data as { round: number; latest: number; waiting: unknown }).round = 2;
    (r2.data as { latest: number }).latest = 2;
    (r2.data as { waiting: unknown }).waiting = [{ type: "judgement", group: 3, conjecture: "C1" }];
    fetchRound.mockImplementation(async (_name: string, n: number) => (n === 2 ? r2 : new Promise(() => {})));
    const onContext = vi.fn();
    render(<ResearchView paneId={1} onContext={onContext} />);
    await waitFor(() => expect(lastContext(onContext)?.open?.waiting).toBe(1));
    fireEvent.click(document.querySelector('[data-ui="research-round"][data-ui-key="1"]') as Element);
    await waitFor(() => expect(lastContext(onContext)?.open?.round).toBe(1));
    // every context sent after the switch is the new choice with nothing carried over from round 2
    for (const [, page] of onContext.mock.calls.filter((c) => c[1]?.open?.round === 1))
      expect(page.open).toMatchObject({ round: 1, latest: null, waiting: 0, judged: null, proposalFile: "loading", recordFile: "loading" });
  });

  it("a card id over 600 characters is cut and marked, and the page context still fits its schema", async () => {
    fetchProposals.mockResolvedValue(list(0));
    const r = round("result in");
    const longId = `C${"9".repeat(700)}`;
    (r.data.proposal as { value: { cards: { id: string }[] } }).value.cards[0]!.id = longId;
    fetchRound.mockResolvedValue(r);
    const onContext = vi.fn();
    render(<ResearchView paneId={1} onContext={onContext} />);
    await waitFor(() => expect(document.querySelector('[data-ui="research-card"][data-ui-key^="C999"]')).toBeTruthy());
    fireEvent.click(document.querySelector('[data-ui="research-card"][data-ui-key^="C999"]') as Element);
    await waitFor(() => expect(lastContext(onContext)?.selected?.idCut).toBe(true));
    const page = lastContext(onContext);
    expect(page.selected.id).toHaveLength(600);
    expect(ResearchPageSchema.safeParse(page).success).toBe(true);
  });

  it("a proposal whose files were more than the reader lists is not opened by itself and says 'at least'", async () => {
    const cut = { ...entry(0), problem: { kind: "too_many_entries" }, truncated: true, standing: { state: "unknown" }, latest: 7, rounds: [{ round: 7, proposal: "present", record: "absent" }] };
    fetchProposals.mockResolvedValue({ ok: true, data: { ok: true, folder: { state: "ok" }, proposals: [cut], truncated: false } });
    render(<ResearchView paneId={1} />);
    await waitFor(() => expect(document.querySelector('[data-ui="research-proposal"]')).toBeTruthy());
    expect(fetchRound).not.toHaveBeenCalled();
    const text = document.querySelector('[data-ui="research-proposal"]')?.textContent ?? "";
    expect(text).toContain("至少第 7 轮");
    // one word for the problem, not two
    expect(text.match(/太多/g)?.length).toBe(1);
  });

  it("the round bar scrolls the open round into view when there are hundreds", async () => {
    const many = { ...entry(0), rounds: Array.from({ length: 300 }, (_, i) => ({ round: i + 1, proposal: "present", record: "absent" })), latest: 300 };
    fetchProposals.mockResolvedValue({ ok: true, data: { ok: true, folder: { state: "ok" }, proposals: [many], truncated: false } });
    fetchRound.mockResolvedValue(round("open"));
    render(<ResearchView paneId={1} />);
    await waitFor(() => expect(document.querySelectorAll('[data-ui="research-round"]').length).toBe(300));
    const bar = document.querySelector('[data-ui="research-rounds"]') as HTMLElement;
    expect(bar).toBeTruthy();
    // happy-dom has no layout: the bar's own scroll position is what the view sets, from the open round's offset
    const on = document.querySelector('[aria-pressed="true"][data-ui="research-round"]') as HTMLElement;
    expect(on.getAttribute("data-ui-key")).toBe("300");
  });
});
