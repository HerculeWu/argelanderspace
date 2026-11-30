// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n";

const postResearchWrite = vi.fn();
vi.mock("../src/api/research", () => ({
  postResearchWrite: (...a: unknown[]) => postResearchWrite(...a),
}));

const { DecideControls, GoButton, JudgeControls, useGoDialog, WriteProblem } = await import("../src/research/WriteControls");

/** The go button with the dialog host the page puts above its lists (the dialog is not mounted under the button). */
function GoHarness({ base, verification }: { base: Record<string, unknown>; verification: string }) {
  const { ctx: c, dialog } = useGoDialog(base as never);
  return (
    <>
      {c && <GoButton ctx={c} verification={verification} />}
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
const preview = (over: Record<string, unknown> = {}) => ({
  ok: true,
  status: "preview",
  name: "demo",
  round: 1,
  record: "round-1.progress.md",
  target: "C1",
  changes: [
    { line: 14, before: "### C1 · result in", after: "### C1 · held" },
    { line: 17, before: null, after: '**User**: 2026-11-30: "It holds."' },
  ],
  fingerprint: "fp-1",
  digest: "dg-1",
  alsoDecided: 0,
  goLooksRefused: false,
  existingFindings: [],
  undecided: [],
  ...over,
});
const answer = (data: unknown) => ({ ok: true, data });

beforeEach(() => {
  postResearchWrite.mockReset();
});
afterEach(cleanup);

describe("the inline judgement", () => {
  const mount = (c = ctx()) =>
    render(<JudgeControls ctx={c} conjecture="C1" status="result in" criterion="above 3 refutes it" result="max 1.4" refuting="not met" fingerprint="sha256:0f1d2428" />);

  it("shows the criterion beside the result, and previews the exact lines before anything is written", async () => {
    postResearchWrite.mockResolvedValueOnce(answer(preview()));
    mount();
    expect(screen.getByText("above 3 refutes it")).toBeTruthy();
    expect(screen.getByText("max 1.4")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "It holds." } });
    fireEvent.click(document.querySelector("[data-ui=research-judge-review]") as Element);
    await waitFor(() => expect(screen.getByText('**User**: 2026-11-30: "It holds."')).toBeTruthy());
    // a preview is a request with preview: true and the fingerprint the page last read; nothing is committed yet
    expect(postResearchWrite).toHaveBeenCalledTimes(1);
    expect(postResearchWrite.mock.calls[0]?.[2]).toMatchObject({ preview: true, write: { action: "judge", conjecture: "C1", judgement: "held", words: "It holds.", expectedFingerprint: "fp-1" } });
  });

  it("a conflict keeps what was typed and asks the page to read again", async () => {
    const c = ctx();
    postResearchWrite.mockResolvedValueOnce(answer({ ok: false, status: "changed", detail: "the record changed", fingerprint: "fp-2" }));
    mount(c);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "My own words." } });
    fireEvent.click(document.querySelector("[data-ui=research-judge-review]") as Element);
    await waitFor(() => expect(c.refresh).toHaveBeenCalled());
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("My own words.");
    expect(document.querySelector("[data-ui=research-write-problem]")).toBeTruthy();
  });

  it("the second click writes with the preview's fingerprint and digest, then clears the words", async () => {
    postResearchWrite
      .mockResolvedValueOnce(answer(preview()))
      .mockResolvedValueOnce(answer({ ok: true, status: "written", name: "demo", round: 1, record: "round-1.progress.md", target: "C1", changes: preview().changes, fingerprint: "fp-3", existingFindings: [], newFindings: 0 }));
    const c = ctx();
    mount(c);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "It holds." } });
    fireEvent.click(document.querySelector("[data-ui=research-judge-review]") as Element);
    await waitFor(() => expect(document.querySelector("[data-ui=research-write-commit]")).toBeTruthy());
    fireEvent.click(document.querySelector("[data-ui=research-write-commit]") as Element);
    await waitFor(() => expect(document.querySelector("[data-ui=research-write-done]")).toBeTruthy());
    expect(postResearchWrite.mock.calls[1]?.[2]).toMatchObject({ expectedDigest: "dg-1", write: { expectedFingerprint: "fp-1" } });
    expect(c.refresh).toHaveBeenCalled();
  });

  it("lists the findings the record already had, saying the write adds none", async () => {
    postResearchWrite.mockResolvedValueOnce(answer(preview({ existingFindings: ["line 12: V3 is waiting without **on**"] })));
    mount();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "It holds." } });
    fireEvent.click(document.querySelector("[data-ui=research-judge-review]") as Element);
    await waitFor(() => expect(document.querySelector("[data-ui=research-write-existing]")).toBeTruthy());
    expect(screen.getByText("line 12: V3 is waiting without **on**")).toBeTruthy();
  });

  it("a Conjecture without a result can only be recorded as not done; a blocked round shows why and has no form", () => {
    const { unmount } = render(<JudgeControls ctx={ctx()} conjecture="C2" status="open" criterion="c" result={null} refuting={null} />);
    expect(document.querySelectorAll("[data-ui=research-judge-choice]").length).toBe(1);
    unmount();
    render(<JudgeControls ctx={ctx({ whyNot: "read_only", latest: 2 })} conjecture="C1" status="result in" criterion="c" result="r" refuting={null} />);
    expect(document.querySelector("[data-ui=research-write-blocked]")).toBeTruthy();
    expect(document.querySelector("[data-ui=research-judge-review]")).toBeNull();
  });
});

describe("the inline decision", () => {
  it("opens under its item, previews the line, and says when the line also takes a same-text item out", async () => {
    postResearchWrite.mockResolvedValueOnce(answer(preview({ target: "V1", alsoDecided: 1, changes: [{ line: 9, before: null, after: "- which bins → log bins — user, 2026-11-30" }] })));
    render(<DecideControls ctx={ctx()} verification="V1" field="for_user.0" text="which bins" />);
    fireEvent.click(document.querySelector("[data-ui=research-decide-open]") as Element);
    fireEvent.change(document.querySelector("[data-ui=research-decide-text]") as Element, { target: { value: "log bins" } });
    fireEvent.click(document.querySelector("[data-ui=research-decide-review]") as Element);
    await waitFor(() => expect(screen.getByText("- which bins → log bins — user, 2026-11-30")).toBeTruthy());
    expect(document.querySelector("[data-ui=research-write-also]")).toBeTruthy();
    expect(postResearchWrite.mock.calls[0]?.[2]).toMatchObject({ preview: true, write: { action: "decide", verification: "V1", field: "for_user.0", item: "which bins", decision: "log bins" } });
  });

  it("an item that changed under the page is refused and the typed decision stays", async () => {
    const c = ctx();
    postResearchWrite.mockResolvedValueOnce(answer({ ok: false, status: "item_changed", detail: "the item is not what you were shown" }));
    render(<DecideControls ctx={c} verification="V1" field="for_user.0" text="which bins" />);
    fireEvent.click(document.querySelector("[data-ui=research-decide-open]") as Element);
    fireEvent.change(document.querySelector("[data-ui=research-decide-text]") as Element, { target: { value: "log bins" } });
    fireEvent.click(document.querySelector("[data-ui=research-decide-review]") as Element);
    await waitFor(() => expect(c.refresh).toHaveBeenCalled());
    expect((document.querySelector("[data-ui=research-decide-text]") as HTMLTextAreaElement).value).toBe("log bins");
  });
});

describe("the go dialog", () => {
  let current = ctx();
  const open = async () => {
    current = ctx();
    render(<GoHarness base={current} verification="V1" />);
    await act(async () => {
      fireEvent.click(document.querySelector("[data-ui=research-go-open]") as Element);
    });
  };
  const goPreview = (over: Record<string, unknown> = {}) => preview({ target: "V1", changes: [{ line: 9, before: null, after: "- go — user, 2026-11-30" }], ...over });

  it("with undecided items: lists them, and the go cannot be written until the user ticks that they know", async () => {
    postResearchWrite.mockResolvedValue(answer(goPreview({ undecided: [{ field: "for_user.0", text: "which bins" }, { field: "needs.0.text", text: "✗ storage allocation", maybeDecided: "- storage → maybe — user, 2026-11-29" }] })));
    await open();
    await waitFor(() => expect(document.querySelector("[data-ui=research-go-undecided]")).toBeTruthy());
    expect(document.querySelectorAll("[data-ui=research-go-item]").length).toBe(2);
    expect(document.querySelector("[data-ui=research-go-maybe]")).toBeTruthy();
    const commit = () => document.querySelector("[data-ui=research-go-commit]") as HTMLButtonElement;
    await waitFor(() => expect(commit().disabled).toBe(true));
    fireEvent.click(document.querySelector("[data-ui=research-go-ack]") as Element);
    await waitFor(() => expect(commit().disabled).toBe(false));
  });

  it("with nothing undecided: says so and the go can be written at once, without the acknowledgement", async () => {
    postResearchWrite
      .mockResolvedValueOnce(answer(goPreview()))
      .mockResolvedValueOnce(answer({ ok: true, status: "written", name: "demo", round: 1, record: "round-1.progress.md", target: "V1", changes: goPreview().changes, fingerprint: "fp-9", existingFindings: [], newFindings: 0 }));
    await open();
    await waitFor(() => expect(document.querySelector("[data-ui=research-go-none]")).toBeTruthy());
    expect(document.querySelector("[data-ui=research-go-ack]")).toBeNull();
    const commit = document.querySelector("[data-ui=research-go-commit]") as HTMLButtonElement;
    await waitFor(() => expect(commit.disabled).toBe(false));
    fireEvent.click(commit);
    await waitFor(() => expect(document.querySelector("[data-ui=research-write-done]")).toBeTruthy());
    expect(postResearchWrite.mock.calls[1]?.[2]).toMatchObject({ write: { action: "go", verification: "V1" }, expectedDigest: "dg-1" });
    expect(postResearchWrite.mock.calls[1]?.[2]).not.toHaveProperty("acknowledgeUndecided");
    // the page reads the round again only when the dialog is closed (the go no longer waits, and the button the dialog hangs from goes with it)
    expect(current.refresh).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector("[data-ui=research-go-close]") as Element);
    expect(current.refresh).toHaveBeenCalledTimes(1);
  });

  it("a record that cannot be read: says what waits is not known and offers no write", async () => {
    postResearchWrite.mockResolvedValue(answer({ ok: false, status: "unreadable", detail: "the record cannot be read", kind: "symbolic_link" }));
    await open();
    await waitFor(() => expect(document.querySelector("[data-ui=research-go-unknown]")).toBeTruthy());
    expect(document.querySelector("[data-ui=research-go-none]")).toBeNull();
    expect((document.querySelector("[data-ui=research-go-commit]") as HTMLButtonElement).disabled).toBe(true);
  });

  it("words that read like a refusal are flagged on the dialog", async () => {
    postResearchWrite.mockResolvedValue(answer(goPreview({ goLooksRefused: true })));
    await open();
    await waitFor(() => expect(document.querySelector("[data-ui=research-go-refused]")).toBeTruthy());
  });
});

describe("a write the check refused", () => {
  it("lists the script's own lines and says nothing was written", () => {
    render(<WriteProblem failure={{ ok: false, status: "check_failed", detail: "the bundled progress check would not pass on the new record; nothing was written", findings: ["line 9: C1 is held but has no **User** line"] }} />);
    expect(screen.getByText("line 9: C1 is held but has no **User** line")).toBeTruthy();
    expect(document.querySelector("[data-ui-key=check_failed]")).toBeTruthy();
  });
});
