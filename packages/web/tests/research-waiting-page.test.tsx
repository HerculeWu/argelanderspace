// @vitest-environment happy-dom
import type { ProgressRecord, ProposalRound, WaitingItem } from "@argelanderspace/contracts";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "../src/i18n";
import { CardDetail, WaitingList } from "../src/research/RoundPanels";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const known = { state: "known" } as const;
const decision = (field: string, text = "same words"): WaitingItem => ({ type: "decision", group: 1, verification: "V1", text, field, source: field.startsWith("needs") ? "need" : "for_user" });

describe("the waiting list", () => {
  it("renders three items with the same text (for_user twice and a Need), each once, without a key clash", async () => {
    await i18n.changeLanguage("en");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<WaitingList items={[decision("for_user.0"), decision("for_user.1"), decision("needs.0.text")]} state={known} onSelect={() => {}} />);
    expect(document.querySelectorAll('[data-ui="research-waiting-item"]')).toHaveLength(3);
    expect(error.mock.calls.filter((c) => String(c[0]).includes("same key"))).toEqual([]);
  });

  it("a state that is not known says so and does not say nothing is waiting", async () => {
    for (const lng of ["en", "zh-CN"]) {
      await i18n.changeLanguage(lng);
      render(<WaitingList items={[]} state={{ state: "unknown", reason: "record_bad_format" }} onSelect={() => {}} />);
      const text = document.querySelector('[data-ui="research-waiting-unknown"]')?.textContent ?? "";
      expect(text).toMatch(/not known|不知道/);
      expect(text).not.toMatch(/Nothing is waiting on you\.|^没有等你处理的事。/);
      cleanup();
    }
    await i18n.changeLanguage("en");
  });

  it("an empty known list is the only place that says nothing is waiting", async () => {
    await i18n.changeLanguage("en");
    render(<WaitingList items={[]} state={known} onSelect={() => {}} />);
    expect(document.body.textContent).toContain("Nothing is waiting on you.");
  });

  it("the count of listed-with-a-note items has a singular", async () => {
    const item = { ...decision("for_user.0"), maybeDecided: "x → y — user, 2026-11-21", maybeDecidedField: "progress.decided.0" } as WaitingItem;
    render(<WaitingList items={[item]} state={known} onSelect={() => {}} />);
    expect(document.querySelector('[data-ui="research-waiting-maybe-count"]')?.textContent).toMatch(/decided it$/);
    cleanup();
    await i18n.changeLanguage("zh-CN");
    render(<WaitingList items={[item]} state={known} onSelect={() => {}} />);
    const zh = document.querySelector('[data-ui="research-waiting-maybe-count"]')?.textContent ?? "";
    expect(zh).toMatch(/可能已决定它$/);
    await i18n.changeLanguage("en");
  });

  it("a continued line is noted as such", async () => {
    await i18n.changeLanguage("en");
    const item = { ...decision("for_user.0"), maybeDecided: "x = 1 — user, 2026-11-21", maybeDecidedField: "progress.decided.0", maybeDecidedContinued: true } as WaitingItem;
    render(<WaitingList items={[item]} state={known} onSelect={() => {}} />);
    expect(document.querySelector('[data-ui="research-waiting-maybe"]')?.textContent).toContain("continuation");
  });
});

describe("a Decided line's continuation is shown, not dropped", () => {
  it("as plain text under the item", () => {
    const record = {
      title: "# Progress · d · round 1",
      verifications: [{ id: "V1", status: "not started", on: null, design: null, decided: [{ text: "k = 5 — user, 2026-11-21", open: false, go: false, continuation: ["→ open (user withdrew)"] }], results: [], deviations: [] }],
      conjectures: [],
      log: [],
      handedOver: false,
    } as unknown as ProgressRecord;
    const round = { version: 1, name: "d", round: 1, goal: {}, cards: [{ id: "V1", kind: "verification", cost: "cheap", design: "d", needs: [], yields: "y" }], edges: [] } as unknown as ProposalRound;
    render(<CardDetail round={round} record={record} id="V1" library={{ state: "absent", cards: {} }} onSelect={() => {}} onOpen={() => {}} />);
    expect(document.querySelector('[data-ui="research-decided-continuation"]')?.textContent).toContain("→ open (user withdrew)");
  });
});
