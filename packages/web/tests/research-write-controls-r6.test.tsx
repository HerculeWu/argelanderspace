// @vitest-environment happy-dom
/**
 * Ticket 13, sixth repair round, web side: an open line that begins with `go` but is not exactly `go → open` (no decision button,
 * a note that says to edit by hand, the go entrance until the go is given, and only the note afterwards), the go dialog counts it
 * as undecided, and the "I know" tick is asked for again when the list it was given for changes.
 */
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../src/i18n";

const postResearchWrite = vi.fn();
vi.mock("../src/api/research", () => ({
  postResearchWrite: (...a: unknown[]) => postResearchWrite(...a),
}));

const { useGoDialog } = await import("../src/research/WriteControls");
const { WaitingList } = await import("../src/research/RoundPanels");

const LIKE = "go: which cluster, A or B → open";
const likeItem = { type: "decision", group: 1, verification: "V1", text: LIKE, field: "progress.decided.0" };
const state = { state: "known" } as never;

const preview = (over: Record<string, unknown> = {}) => ({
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
  ...over,
});
const answer = (data: unknown) => ({ ok: true, data });

function ListHarness({ items, goGiven }: { items: unknown[]; goGiven?: boolean }) {
  const [fp, setFp] = useState("fp-1");
  const base = {
    name: "demo",
    round: 1,
    fingerprint: fp,
    whyNot: null,
    latest: 1,
    refresh: () => setFp("fp-2"),
    costly: () => true,
    goGiven: () => goGiven === true,
  };
  const { ctx, dialog } = useGoDialog(base as never);
  return (
    <>
      <WaitingList items={items as never} state={state} onSelect={() => {}} write={ctx} />
      {dialog}
    </>
  );
}

beforeEach(async () => {
  postResearchWrite.mockReset();
  await i18n.changeLanguage("en");
});
afterEach(cleanup);

const q = (sel: string) => document.querySelector(`[data-ui=${sel}]`);

describe("a go-like open line under a costly Verification", () => {
  it("before the go: no decision button, the note, the go entrance and what writing the go does to the line", () => {
    render(<ListHarness items={[likeItem]} />);
    expect(q("research-decide-open")).toBeNull();
    expect(q("research-go-like-note")?.textContent).toMatch(/not exactly “go → open”/);
    expect(q("research-go-like-note")?.textContent).toMatch(/by hand/);
    expect(q("research-go-like-left")?.textContent).toMatch(/does not change this line/);
    expect(document.querySelectorAll("[data-ui=research-go-open]")).toHaveLength(1);
  });

  it("after the user's go: the note only, no button of either kind", () => {
    render(<ListHarness items={[likeItem]} goGiven />);
    expect(q("research-go-like-note")).toBeTruthy();
    expect(q("research-go-like-left")).toBeNull();
    expect(q("research-go-open")).toBeNull();
    expect(q("research-decide-open")).toBeNull();
  });

  it("the note is in Chinese too", async () => {
    await i18n.changeLanguage("zh-CN");
    render(<ListHarness items={[likeItem]} />);
    expect(q("research-go-like-note")?.textContent).toMatch(/手工编辑/);
    expect(q("research-go-like-left")?.textContent).toMatch(/不会改动这一行/);
  });

  it("a cheap Verification has none of this: the line is decided like any item", () => {
    const Cheap = () => {
      const base = { name: "demo", round: 1, fingerprint: "f", whyNot: null, latest: 1, refresh: () => {}, costly: () => false };
      const { ctx, dialog } = useGoDialog(base as never);
      return (
        <>
          <WaitingList items={[likeItem] as never} state={state} onSelect={() => {}} write={ctx} />
          {dialog}
        </>
      );
    };
    render(<Cheap />);
    expect(q("research-go-like")).toBeNull();
    expect(q("research-decide-open")).toBeTruthy();
  });

  it("the go dialog lists the line as undecided, with the note that the go leaves it as it is, and needs the tick", async () => {
    postResearchWrite.mockResolvedValue(answer(preview({ undecided: [{ field: "progress.decided.0", text: LIKE }] })));
    render(<ListHarness items={[likeItem]} />);
    await act(async () => {
      fireEvent.click(q("research-go-open") as Element);
    });
    await waitFor(() => expect(q("research-go-item")).toBeTruthy());
    expect(q("research-go-item")?.textContent).toContain(LIKE);
    expect(q("research-go-undecided")?.textContent).toMatch(/does not change this line/);
    expect(q("research-go-commit")?.hasAttribute("disabled")).toBe(true);
    await act(async () => {
      fireEvent.click(q("research-go-ack") as Element);
    });
    expect(q("research-go-commit")?.hasAttribute("disabled")).toBe(false);
  });
});

describe("the tick is asked for again when the undecided list changes", () => {
  it("1 item ticked, the write meets `changed`, the new preview lists 2: disabled until ticked again", async () => {
    const one = preview({ undecided: [{ field: "for_user.0", text: "which bins" }] });
    const two = preview({
      fingerprint: "fp-2",
      undecided: [
        { field: "for_user.0", text: "which bins" },
        { field: "progress.decided.0", text: LIKE },
      ],
    });
    postResearchWrite
      .mockResolvedValueOnce(answer(one)) // the first preview
      .mockResolvedValueOnce(answer({ ok: false, status: "changed", detail: "moved", fingerprint: "fp-2" })) // the write
      .mockResolvedValue(answer(two)); // every later preview
    render(<ListHarness items={[likeItem]} />);
    await act(async () => {
      fireEvent.click(q("research-go-open") as Element);
    });
    await waitFor(() => expect(q("research-go-ack")).toBeTruthy());
    await act(async () => {
      fireEvent.click(q("research-go-ack") as Element);
    });
    expect((q("research-go-ack") as HTMLInputElement).checked).toBe(true);
    await act(async () => {
      fireEvent.click(q("research-go-commit") as Element);
    });
    await waitFor(() => expect(document.querySelectorAll("[data-ui=research-go-item]")).toHaveLength(2));
    expect((q("research-go-ack") as HTMLInputElement).checked).toBe(false);
    expect(q("research-go-commit")?.hasAttribute("disabled")).toBe(true);
    await act(async () => {
      fireEvent.click(q("research-go-ack") as Element);
    });
    expect(q("research-go-commit")?.hasAttribute("disabled")).toBe(false);
  });

  it("the same list again keeps the tick", async () => {
    const same = preview({ undecided: [{ field: "for_user.0", text: "which bins" }] });
    postResearchWrite.mockResolvedValue(answer(same));
    render(<ListHarness items={[likeItem]} />);
    await act(async () => {
      fireEvent.click(q("research-go-open") as Element);
    });
    await waitFor(() => expect(q("research-go-ack")).toBeTruthy());
    await act(async () => {
      fireEvent.click(q("research-go-ack") as Element);
    });
    const words = q("research-go-words") as HTMLInputElement;
    await act(async () => {
      fireEvent.change(words, { target: { value: "ok" } });
    });
    await waitFor(() => expect(postResearchWrite.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 2000 });
    expect((q("research-go-ack") as HTMLInputElement).checked).toBe(true);
  });
});
