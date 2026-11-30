/**
 * The Research page's context for the Copilot (sci-skills-alignment ticket 12): small and bounded, no file text, complete
 * only once the list has loaded; and the `proposal` catalog entries are read-only with no confirmation.
 */
import { describe, expect, test } from "vitest";
import {
  OPERATION_CATALOG,
  PageContextSchema,
  PROPOSAL_OPERATIONS,
  ProposalReadParamsSchema,
  ResearchPageSchema,
} from "../src/index.js";

const base = {
  version: 1 as const,
  viewId: "7b1e9a74-0f43-4b9a-9d58-9f4a3f2f8c11",
  revision: 1,
  paneId: 1,
  view: "research",
  otherPanes: [],
  plan: null,
};
const ready = {
  phase: "ready" as const,
  listState: "ok",
  proposals: 2,
  open: {
    name: "tail-widths",
    round: 2,
    latest: 2,
    proposalFile: "ok",
    recordFile: "bad_format",
    waiting: 5,
    waitingState: "known",
    judged: { judged: 1, total: 5 },
  },
  selected: { id: "C1", kind: "conjecture" },
};

describe("the research page context", () => {
  test("is complete when the list has loaded and carries the open round, the selected card and the waiting count", () => {
    expect(
      PageContextSchema.safeParse({ ...base, status: "complete", research: ready }).success
    ).toBe(true);
  });

  test("a page that is still loading is not complete, and a complete page needs its research field", () => {
    const loading = {
      phase: "loading",
      listState: "loading",
      proposals: 0,
      open: null,
      selected: null,
    };
    expect(
      PageContextSchema.safeParse({ ...base, status: "complete", research: loading }).success
    ).toBe(false);
    expect(
      PageContextSchema.safeParse({ ...base, status: "unavailable", research: loading }).success
    ).toBe(true);
    expect(PageContextSchema.safeParse({ ...base, status: "complete" }).success).toBe(false);
  });

  test("a failed list and a cut name or id are said, not hidden or refused", () => {
    const failed = {
      phase: "failed",
      listState: "failed",
      proposals: 0,
      open: null,
      selected: null,
    };
    expect(
      PageContextSchema.safeParse({ ...base, status: "unavailable", research: failed }).success
    ).toBe(true);
    // a failed list is not a complete page
    expect(
      PageContextSchema.safeParse({ ...base, status: "complete", research: failed }).success
    ).toBe(false);
    expect(
      ResearchPageSchema.safeParse({
        ...ready,
        listState: "symbolic_link",
        open: { ...ready.open, name: "n".repeat(200), nameCut: true, latest: null },
        selected: { id: "C".repeat(600), idCut: true, kind: "conjecture" },
      }).success
    ).toBe(true);
  });

  test("carries no text of a file: only ids, names, categories and counts, and nothing more", () => {
    expect(ResearchPageSchema.safeParse({ ...ready, body: "claim text" }).success).toBe(false);
    expect(
      ResearchPageSchema.safeParse({
        ...ready,
        selected: { id: "C1", kind: "conjecture", claim: "x" },
      }).success
    ).toBe(false);
  });
});

describe("the proposal operations", () => {
  test("are two read operations with no card and three writes that wait for one, all in the catalog", () => {
    expect(PROPOSAL_OPERATIONS.map((op) => `${op.id}:${op.effect}:${op.confirm}`)).toEqual([
      "proposal.list:read:none",
      "proposal.read:read:none",
      "proposal.judge:write:card",
      "proposal.decide:write:card",
      "proposal.go:write:card",
    ]);
    for (const op of PROPOSAL_OPERATIONS) expect(OPERATION_CATALOG).toContain(op);
  });

  test("read needs a name, takes a round, a card, a field and an offset, and nothing else", () => {
    expect(ProposalReadParamsSchema.safeParse({ action: "read" }).success).toBe(false);
    expect(
      ProposalReadParamsSchema.safeParse({
        action: "read",
        name: "p",
        round: 1,
        card: "V1",
        field: "design",
        offset: 10,
      }).success
    ).toBe(true);
    expect(
      ProposalReadParamsSchema.safeParse({ action: "read", name: "p", write: true }).success
    ).toBe(false);
  });
});
