// @vitest-environment happy-dom
/**
 * Ticket 13, repair round, web side: the go dialog's words field is never unmounted and never loses the focus (B2), the agent's
 * `go → open` gets the go button (B1), refusals with a code are worded in the page's language, a read-only round says why.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PROPOSAL_WRITE_REASONS } from "@argelanderspace/contracts";
import i18n from "../src/i18n";

const postResearchWrite = vi.fn();
vi.mock("../src/api/research", () => ({
  postResearchWrite: (...a: unknown[]) => postResearchWrite(...a),
}));

const { GoButton, useGoDialog, WriteBlocked, WriteProblem } = await import("../src/research/WriteControls");
const { WaitingList } = await import("../src/research/RoundPanels");

/** The go button / the waiting list with the dialog host the page puts above its lists. */
function GoHarness({ base, verification }: { base: Record<string, unknown>; verification: string }) {
  const { ctx: c, dialog } = useGoDialog(base as never);
  return (
    <>
      {c && <GoButton ctx={c} verification={verification} />}
      {dialog}
    </>
  );
}
function ListHarness({ items, state, base }: { items: unknown[]; state: unknown; base: Record<string, unknown> | null }) {
  const { ctx: c, dialog } = useGoDialog(base as never);
  return (
    <>
      <WaitingList items={items as never} state={state as never} onSelect={() => {}} write={c} />
      {dialog}
    </>
  );
}

const ctx = (over: Record<string, unknown> = {}) => ({
  name: "demo",
  round: 1,
  fingerprint: "fp-1",
  whyNot: null,
  latest: 1,
  refresh: vi.fn(),
  costly: () => true,
  openGo: vi.fn(),
  ...over,
});
const goPreview = (over: Record<string, unknown> = {}) => ({
  ok: true,
  status: "preview",
  name: "demo",
  round: 1,
  record: "round-1.progress.md",
  target: "V1",
  changes: [{ line: 9, before: "- go → open", after: "- go — user, 2026-11-30" }],
  fingerprint: "fp-1",
  digest: "dg-1",
  alsoDecided: 0,
  goLooksRefused: false,
  existingFindings: [],
  undecided: [],
  ...over,
});
const answer = (data: unknown) => ({ ok: true, data });

beforeEach(async () => {
  postResearchWrite.mockReset();
  await i18n.changeLanguage("en");
});
afterEach(cleanup);

const wordsInput = () => document.querySelector("[data-ui=research-go-words]") as HTMLInputElement;

describe("B2: the go dialog's words field", () => {
  const open = async () => {
    render(<GoHarness base={ctx()} verification="V1" />);
    await act(async () => {
      fireEvent.click(document.querySelector("[data-ui=research-go-open]") as Element);
    });
    await waitFor(() => expect(wordsInput()).toBeTruthy());
  };

  it("typing keeps every character, the same element and the focus, while previews are in flight and after they land", async () => {
    // fake timers pin the two moments: each preview answers 200 ms after it is asked, the page asks 350 ms after the last keystroke
    vi.useFakeTimers();
    try {
      postResearchWrite.mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve(answer(goPreview())), 200))
      );
      render(<GoHarness base={ctx()} verification="V1" />);
      await act(async () => {
        fireEvent.click(document.querySelector("[data-ui=research-go-open]") as Element);
      });
      const at = (ms: number) =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });
      await at(250); // the first preview (asked at once) has landed
      expect(wordsInput()).toBeTruthy();
      const input = wordsInput();
      input.focus();
      expect(document.activeElement).toBe(input);
      let typed = "";
      for (const ch of "Go V1") {
        typed += ch;
        fireEvent.change(input, { target: { value: typed } });
        const asked = postResearchWrite.mock.calls.length;
        // 349 ms after the keystroke the page has not asked yet; 351 ms after, the preview is in flight (it answers at 550 ms)
        await at(349);
        expect(postResearchWrite.mock.calls.length, `not asked yet after "${typed}"`).toBe(asked);
        await at(2);
        expect(postResearchWrite.mock.calls.length, `in flight after "${typed}"`).toBe(asked + 1);
        expect(wordsInput(), `in flight after "${typed}"`).toBe(input);
        expect(document.activeElement, `in flight after "${typed}"`).toBe(input);
        expect(input.value).toBe(typed);
        await at(200); // the preview has landed
        expect(wordsInput(), `landed after "${typed}"`).toBe(input);
        expect(document.activeElement, `landed after "${typed}"`).toBe(input);
        expect(input.value).toBe(typed);
      }
      expect(postResearchWrite.mock.calls[postResearchWrite.mock.calls.length - 1]?.[2]).toMatchObject({
        preview: true,
        write: { words: "Go V1" },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("a refused preview leaves the field in place with what was typed; correcting it and asking again works", async () => {
    postResearchWrite.mockImplementation((_n: string, _r: number, body: { write: { words?: string } }) =>
      Promise.resolve(
        body.write.words?.includes("BAD")
          ? answer({ ok: false, status: "invalid", detail: "it has a line break", reason: "line_break" })
          : answer(goPreview())
      )
    );
    await open();
    await waitFor(() => expect(document.querySelector("[data-ui=research-go-none]")).toBeTruthy());
    fireEvent.change(wordsInput(), { target: { value: "Go BAD now" } });
    await waitFor(() =>
      expect(document.querySelector("[data-ui=research-write-problem]")?.textContent).toMatch(/line break/)
    );
    // the field is still there with the user's text, not emptied, and the write cannot be given
    expect(wordsInput()).toBeTruthy();
    expect(wordsInput().value).toBe("Go BAD now");
    expect((document.querySelector("[data-ui=research-go-commit]") as HTMLButtonElement).disabled).toBe(true);
    // correct it: the next preview is accepted and the write is possible again
    fireEvent.change(wordsInput(), { target: { value: "Go now" } });
    await waitFor(() => expect(document.querySelector("[data-ui=research-write-problem]")).toBeNull());
    await waitFor(() =>
      expect((document.querySelector("[data-ui=research-go-commit]") as HTMLButtonElement).disabled).toBe(false)
    );
    expect(wordsInput().value).toBe("Go now");
  });
});

describe("B1: the agent's `go → open` in the waiting list", () => {
  const items = [
    { type: "decision", group: 1, verification: "V1", text: "go → open", field: "progress.decided.0" },
    { type: "decision", group: 1, verification: "V1", text: "which bins", source: "for_user", field: "for_user.0" },
  ];
  const state = { state: "known" } as never;
  it("offers the go for that line, and a decision only for the real item", async () => {
    postResearchWrite.mockResolvedValue(answer(goPreview()));
    render(<ListHarness items={items} state={state} base={ctx()} />);
    // the go button hangs from the `go → open` item; the decision button only from "which bins"
    expect(document.querySelectorAll("[data-ui=research-go-open]")).toHaveLength(1);
    expect(document.querySelectorAll("[data-ui=research-decide-open]")).toHaveLength(1);
    expect(document.querySelector("[data-ui=research-open-go] [data-ui=research-go-open]")).toBeTruthy();
    expect(document.querySelector("[data-ui=research-decide-open]")?.getAttribute("data-ui-key")).toBe("V1:for_user.0");
    await act(async () => {
      fireEvent.click(document.querySelector("[data-ui=research-go-open]") as Element);
    });
    await waitFor(() => expect(document.querySelector("[data-ui=research-go-dialog]")).toBeTruthy());
    expect(postResearchWrite.mock.calls[0]?.[2]).toMatchObject({ preview: true, write: { action: "go", verification: "V1" } });
  });

  it("a go the record asks with `go: open` or `go = open` is the same", () => {
    for (const text of ["go: open", "go = open", "Go -> open"]) {
      cleanup();
      render(
        <ListHarness items={[{ type: "decision", group: 1, verification: "V1", text, field: "progress.decided.0" }]} state={state} base={ctx()} />
      );
      expect(document.querySelector("[data-ui=research-go-open]"), text).toBeTruthy();
      expect(document.querySelector("[data-ui=research-decide-open]"), text).toBeNull();
    }
  });

  it("no write context (read-only page): neither button", () => {
    render(<ListHarness items={items} state={state} base={null} />);
    expect(document.querySelector("[data-ui=research-go-open]")).toBeNull();
    expect(document.querySelector("[data-ui=research-decide-open]")).toBeNull();
  });
});

describe("refusals with a code are worded in the page's language", () => {
  const codes = [...PROPOSAL_WRITE_REASONS];
  it("every code has an English and a Chinese sentence, neither the code nor the server's fallback", async () => {
    for (const lang of ["en", "zh-CN"]) {
      await i18n.changeLanguage(lang);
      for (const reason of codes) {
        cleanup();
        render(<WriteProblem failure={{ ok: false, status: "invalid", detail: "SERVER-ENGLISH", reason: reason as never }} />);
        const text = document.querySelector("[data-ui=research-write-problem]")?.textContent ?? "";
        expect(text, `${lang} ${reason}`).not.toBe("");
        expect(text).not.toContain("SERVER-ENGLISH");
        expect(text).not.toContain("research.write.reason");
        if (lang === "zh-CN") expect(text).toMatch(/[一-鿿]/);
      }
    }
  });
  it("an unknown code falls back to the server's detail", () => {
    render(<WriteProblem failure={{ ok: false, status: "invalid", detail: "the server says so", reason: "brand_new" as never }} />);
    expect(screen.getByText("the server says so")).toBeTruthy();
  });
});

describe("a read-only round says why", () => {
  it("names this round, the round whose proposal exists, and what to do", async () => {
    render(<WriteBlocked ctx={ctx({ round: 1, latest: 2, whyNot: "read_only" }) as never} />);
    const note = document.querySelector("[data-ui=research-write-blocked]")?.textContent ?? "";
    expect(note).toMatch(/round 1/);
    expect(note).toMatch(/round 2/);
    expect(note).toMatch(/next round starts from it/);
    cleanup();
    await i18n.changeLanguage("zh-CN");
    render(<WriteBlocked ctx={ctx({ round: 1, latest: 2, whyNot: "read_only" }) as never} />);
    const zh = document.querySelector("[data-ui=research-write-blocked]")?.textContent ?? "";
    expect(zh).toContain("第 1 轮");
    expect(zh).toContain("第 2 轮");
  });
});
