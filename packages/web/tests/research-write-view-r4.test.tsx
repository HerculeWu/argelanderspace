// @vitest-environment happy-dom
/**
 * Ticket 13, second repair round, web side, through the real page: the go dialog survives the workbench's own re-read of the
 * round (the file watcher fires as soon as the go is written, and the go no longer waits), a cheap Verification's `go → open`
 * is an ordinary item, and a judgement can be changed from `not done` when the record still keeps the result.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n";
import i18n from "../src/i18n";

const fake = vi.hoisted(() => ({ bus: null as unknown as import("../src/api/ws-bus").WsBus & { emit: (type: "proposals.changed", msg: { names: string[]; at: string }) => void } }));
vi.mock("../src/api/ws-instance", async () => {
  const { createFakeBus } = await import("../src/api/ws-bus");
  fake.bus = createFakeBus() as never;
  return { bus: fake.bus };
});
const changed = (names: string[]) => fake.bus.emit("proposals.changed", { names, at: "2026-11-30T00:00:00Z" });
const fetchProposals = vi.fn();
const fetchRound = vi.fn();
const postResearchWrite = vi.fn();
// the Papers group of the left column reads papers/ (its own tests: paper-view.test.tsx)
vi.mock("../src/api/papers", () => ({
  fetchPapers: async () => ({ ok: true, data: { folder: "absent", papers: [], total: 0, unread: 0 } }),
  fetchPaper: async () => ({ ok: false, kind: "refused", detail: "x", status: 500 }),
  fetchPaperCheck: async () => ({ ok: false, kind: "refused", detail: "x", status: 500 }),
  putPaperArgument: async () => ({ kind: "error", unreachable: false, detail: "x" }),
}));
vi.mock("../src/api/research", () => ({
  fetchProposals: (...a: unknown[]) => fetchProposals(...a),
  fetchRound: (...a: unknown[]) => fetchRound(...a),
  fetchRoundChecks: async () => ({ ok: false, kind: "refused", detail: "x", status: 500 }),
  fetchProjectFile: async () => ({ ok: false, kind: "refused", detail: "x", status: 500 }),
  postResearchWrite: (...a: unknown[]) => postResearchWrite(...a),
}));

const { ResearchView } = await import("../src/research/ResearchView");

const entry = {
  name: "demo",
  rounds: [{ round: 1, proposal: "present", record: "present" }],
  latest: 1,
  standing: { state: "judged", judged: 0, total: 1 },
  waiting: 1,
  waitingState: { state: "known" },
  table: { state: "absent" },
};
const list = { ok: true, data: { ok: true, folder: { state: "ok" }, proposals: [entry], truncated: false } };
const round = (cost: "costly" | "cheap", decided: { text: string; open: boolean; go: boolean }[], waiting: unknown[], conj: Record<string, unknown> = {}) => ({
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
        cards: [
          { id: "V1", kind: "verification", cost, title: "Run", for_user: [], needs: [] },
          { id: "C1", kind: "conjecture", claim: "a claim", warrant: "w", criterion: "above 3 refutes it" },
        ],
        edges: [],
      },
    },
    record: {
      state: "ok",
      fingerprint: "fp-1",
      value: {
        title: "# Progress · demo · round 1",
        verifications: [{ id: "V1", status: "not started", on: null, design: null, decided, results: [], deviations: [] }],
        conjectures: [{ id: "C1", status: "open", fingerprint: null, result: null, refuting: null, user: null, fromRound: null, ...conj }],
        log: [],
        handedOver: false,
      },
    },
    waiting,
    waitingState: { state: "known" },
    library: { state: "absent", cards: {} },
    table: { state: "absent" },
  },
});
const preview = {
  ok: true,
  status: "preview",
  name: "demo",
  round: 1,
  record: "round-1.progress.md",
  target: "V1",
  changes: [{ line: 9, before: null, after: "- go — user, 2026-11-30" }],
  fingerprint: "fp-1",
  digest: "dg-1",
  alsoDecided: 0,
  goLooksRefused: false,
  existingFindings: [],
  undecided: [],
};
const written = { ok: true, status: "written", name: "demo", round: 1, record: "round-1.progress.md", target: "V1", changes: preview.changes, fingerprint: "fp-2", existingFindings: [], newFindings: 0 };

beforeEach(async () => {
  fetchProposals.mockReset();
  fetchRound.mockReset();
  postResearchWrite.mockReset();
  await i18n.changeLanguage("en");
});
afterEach(cleanup);

const openWaiting = async () => {
  await waitFor(() => expect(document.querySelector('[data-ui="research-card"]')).toBeTruthy());
  fireEvent.click(screen.getByRole("tab", { name: /waiting on you|Waiting/i }));
};

describe("B1: the go dialog stays after the go is written", () => {
  it("the watcher's re-read removes the go item; the dialog is still there, with the line that was written, until the user closes it", async () => {
    fetchProposals.mockResolvedValue(list);
    fetchRound.mockResolvedValue(round("costly", [], [{ type: "go", group: 1, verification: "V1" }]));
    postResearchWrite.mockImplementation((_n: string, _r: number, body: { preview?: boolean }) => Promise.resolve({ ok: true, data: body.preview ? preview : written }));
    render(<ResearchView paneId={1} />);
    await openWaiting();
    await act(async () => {
      fireEvent.click(await waitFor(() => document.querySelector("[data-ui=research-go-open]") as Element));
    });
    await waitFor(() => expect(document.querySelector("[data-ui=research-go-dialog]")).toBeTruthy());
    const commit = () => document.querySelector("[data-ui=research-go-commit]") as HTMLButtonElement;
    await waitFor(() => expect(commit().disabled).toBe(false));
    await act(async () => {
      fireEvent.click(commit());
    });
    await waitFor(() => expect(document.querySelector("[data-ui=research-write-done]")).toBeTruthy());
    // the workbench's watcher: the record has the go now, so no go item waits; the round is read again
    fetchRound.mockResolvedValue(round("costly", [{ text: "go — user, 2026-11-30", open: false, go: true }], []));
    await act(async () => changed(["demo"]));
    await waitFor(() => expect(document.querySelector("[data-ui=research-go-open]")).toBeNull());
    // the item is gone, the dialog is not
    expect(document.querySelector("[data-ui=research-go-dialog]")).toBeTruthy();
    expect(document.querySelector("[data-ui=research-write-done]")).toBeTruthy();
    expect(document.body.textContent).toContain("- go — user, 2026-11-30");
    await act(async () => {
      fireEvent.click(document.querySelector("[data-ui=research-go-close]") as Element);
    });
    expect(document.querySelector("[data-ui=research-go-dialog]")).toBeNull();
  });
});

describe("B3: `go → open` under a cheap Verification", () => {
  it("has no go button; it says go is only for a costly Verification and the line can be decided like any item", async () => {
    fetchProposals.mockResolvedValue(list);
    fetchRound.mockResolvedValue(round("cheap", [{ text: "go → open", open: true, go: false }], [{ type: "decision", group: 1, verification: "V1", text: "go → open", field: "progress.decided.0" }]));
    render(<ResearchView paneId={1} />);
    await openWaiting();
    await waitFor(() => expect(document.querySelector("[data-ui=research-decide-open]")).toBeTruthy());
    expect(document.querySelector("[data-ui=research-go-open]")).toBeNull();
    expect(document.querySelector("[data-ui=research-go-costly-only]")?.textContent).toMatch(/only for a costly Verification/);
  });
  it("a costly one still gets the go button for the agent's `go → open`, and not the decision", async () => {
    fetchProposals.mockResolvedValue(list);
    fetchRound.mockResolvedValue(round("costly", [{ text: "go → open", open: true, go: false }], [{ type: "decision", group: 1, verification: "V1", text: "go → open", field: "progress.decided.0" }]));
    render(<ResearchView paneId={1} />);
    await openWaiting();
    await waitFor(() => expect(document.querySelector("[data-ui=research-go-open]")).toBeTruthy());
    expect(document.querySelector("[data-ui=research-decide-open]")).toBeNull();
  });
});

describe("B6: changing a judgement from `not done`", () => {
  const open = async (conj: Record<string, unknown>) => {
    fetchProposals.mockResolvedValue(list);
    fetchRound.mockResolvedValue(round("cheap", [], [], conj));
    render(<ResearchView paneId={1} />);
    await waitFor(() => expect(document.querySelector('[data-ui="research-card"][data-ui-key="C1"]')).toBeTruthy());
    fireEvent.click(document.querySelector('[data-ui="research-card"][data-ui-key="C1"]') as Element);
    await waitFor(() => expect(document.querySelector("[data-ui=research-judge]")).toBeTruthy());
  };
  const choices = () => [...document.querySelectorAll("[data-ui=research-judge-choice]")].map((e) => e.getAttribute("data-ui-key"));
  it("offers held and failed when the record still keeps the fingerprint and the Result", async () => {
    await open({ status: "not done", fingerprint: "sha256:0f1d2428 (at result in, 2026-10-29)", result: "max 1.42", user: '2026-11-10: "skip"' });
    expect(choices()).toEqual(["held", "failed", "not done"]);
  });
  it("says why when it does not: only not done is offered", async () => {
    await open({ status: "not done", user: '2026-11-10: "skip"' });
    expect(choices()).toEqual(["not done"]);
    expect(document.querySelector("[data-ui=research-judge-only-not-done]")?.textContent).toMatch(/fingerprint and Result/);
  });
});
