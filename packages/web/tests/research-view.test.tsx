// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n";

const changed: { cb: ((names: readonly string[]) => void) | null } = { cb: null };
const fetchProposals = vi.fn();
const fetchRound = vi.fn();
vi.mock("../src/api/ws", () => ({
  onProposalsChanged: (cb: (names: readonly string[]) => void) => {
    changed.cb = cb;
    return () => {
      changed.cb = null;
    };
  },
}));
vi.mock("../src/api/research", () => ({
  fetchProposals: (...a: unknown[]) => fetchProposals(...a),
  fetchRound: (...a: unknown[]) => fetchRound(...a),
  fetchRoundChecks: async () => ({ ok: false, kind: "refused", detail: "x", status: 500 }),
  fetchProjectFile: async () => ({ ok: false, kind: "refused", detail: "x", status: 500 }),
}));

const { ResearchView } = await import("../src/research/ResearchView");

const entry = (judged: number) => ({
  name: "demo",
  rounds: [{ round: 1, proposal: "present", record: "present" }],
  latest: 1,
  standing: { state: "judged", judged, total: 2 },
  waiting: 0,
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
    library: { state: "absent", cards: {} },
    table: { state: "absent" },
  },
});

beforeEach(() => {
  fetchProposals.mockReset();
  fetchRound.mockReset();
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
    await act(async () => changed.cb?.(["demo"]));
    await waitFor(() => expect(document.querySelector('[data-ui="research-card"][data-ui-key="C1"]')?.textContent).toContain("held"));
  });

  it("does not read the open round again for a change in another proposal", async () => {
    fetchProposals.mockResolvedValue(list(0));
    fetchRound.mockResolvedValue(round("open"));
    render(<ResearchView paneId={1} />);
    await waitFor(() => expect(fetchRound).toHaveBeenCalled());
    const calls = fetchRound.mock.calls.length;
    await act(async () => changed.cb?.(["other"]));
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
});
