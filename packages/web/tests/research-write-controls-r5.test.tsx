// @vitest-environment happy-dom
/**
 * Ticket 13, third repair round, web side: a check that could not run is not "what else waits is unknown", a conflict in the go
 * dialog asks again by itself, the focus does not fall to the body when a written go takes its button away, and a refusal
 * for a text the reader would take as "not decided" names the word.
 */
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../src/i18n";

const postResearchWrite = vi.fn();
vi.mock("../src/api/research", () => ({
  postResearchWrite: (...a: unknown[]) => postResearchWrite(...a),
}));

const { GoButton, useGoDialog, WriteProblem } = await import("../src/research/WriteControls");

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

function Harness({ refresh }: { refresh?: () => void }) {
  const [fp, setFp] = useState("fp-1");
  const [shown, setShown] = useState(true);
  const base = {
    name: "demo",
    round: 1,
    fingerprint: fp,
    whyNot: null,
    latest: 1,
    refresh: () => {
      refresh?.();
      setFp("fp-2");
      setShown(false);
    },
    costly: () => true,
  };
  const { ctx, dialog } = useGoDialog(base as never);
  return (
    <aside data-ui="research-right" tabIndex={-1}>
      {ctx && shown && <GoButton ctx={ctx} verification="V1" />}
      {dialog}
    </aside>
  );
}

beforeEach(async () => {
  postResearchWrite.mockReset();
  await i18n.changeLanguage("en");
});
afterEach(cleanup);

const openDialog = async () => {
  await act(async () => {
    fireEvent.click(document.querySelector("[data-ui=research-go-open]") as Element);
  });
  await waitFor(() => expect(document.querySelector("[data-ui=research-go-words]")).toBeTruthy());
};

describe("the go dialog", () => {
  it("a check that could not run does not say that what else waits is unknown; a record that cannot be read does", async () => {
    postResearchWrite.mockResolvedValue(
      answer({ ok: false, status: "unavailable", reason: "check_unavailable", detail: "the check could not run" })
    );
    render(<Harness />);
    await openDialog();
    await waitFor(() => expect(document.querySelector("[data-ui=research-write-problem]")).toBeTruthy());
    expect(document.querySelector("[data-ui=research-go-unknown]")).toBeNull();
    expect(document.body.textContent).toMatch(/not known whether the new record would pass/);
    cleanup();
    postResearchWrite.mockResolvedValue(answer({ ok: false, status: "unreadable", detail: "x", kind: "not_utf8" }));
    render(<Harness />);
    await openDialog();
    await waitFor(() => expect(document.querySelector("[data-ui=research-go-unknown]")).toBeTruthy());
  });

  it("a conflict asks again with the fresh fingerprint, without the words being touched", async () => {
    postResearchWrite
      .mockResolvedValueOnce(answer({ ok: false, status: "changed", detail: "moved", fingerprint: "fp-2" }))
      .mockResolvedValue(answer(preview({ fingerprint: "fp-2" })));
    const refresh = vi.fn();
    render(<Harness refresh={refresh} />);
    await openDialog();
    await waitFor(() => expect(document.querySelector("[data-ui=research-go-commit]")).toBeTruthy());
    await waitFor(() => expect(postResearchWrite.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(refresh).toHaveBeenCalled();
    const second = postResearchWrite.mock.calls[1]?.[2] as { write: { expectedFingerprint?: string } };
    expect(second.write.expectedFingerprint).toBe("fp-2");
    await waitFor(() => expect(document.querySelector("[data-ui=research-go-commit]")?.hasAttribute("disabled")).toBe(false));
  });

  it("after the dialog closes and the button went away with the written go, the focus is on the list's column, not the body", async () => {
    postResearchWrite
      .mockResolvedValueOnce(answer(preview()))
      .mockResolvedValue(
        answer({ ok: true, status: "written", name: "demo", round: 1, record: "round-1.progress.md", target: "V1", changes: preview().changes, fingerprint: "fp-2", existingFindings: [], newFindings: 0 })
      );
    render(<Harness />);
    await openDialog();
    await waitFor(() => expect(document.querySelector("[data-ui=research-go-commit]")?.hasAttribute("disabled")).toBe(false));
    await act(async () => {
      fireEvent.click(document.querySelector("[data-ui=research-go-commit]") as Element);
    });
    await waitFor(() => expect(document.querySelector("[data-ui=research-go-close]")).toBeTruthy());
    await act(async () => {
      fireEvent.click(document.querySelector("[data-ui=research-go-close]") as Element);
    });
    await waitFor(() => expect(document.querySelector("[data-ui=research-go-dialog]")).toBeNull());
    expect(document.querySelector("[data-ui=research-go-open]")).toBeNull();
    expect(document.activeElement).toBe(document.querySelector("[data-ui=research-right]"));
  });
});

describe("a refusal for a text the reader would take as not decided", () => {
  const failure = { ok: false as const, status: "invalid" as const, reason: "not_a_decision" as const, trigger: "tbd", detail: "x" };
  it("names the word, in both languages", async () => {
    render(<WriteProblem failure={failure} />);
    expect(document.body.textContent).toMatch(/begins or ends with “tbd”/);
    cleanup();
    await i18n.changeLanguage("zh-CN");
    render(<WriteProblem failure={failure} />);
    expect(document.body.textContent).toMatch(/以“tbd”开头或结尾/);
  });
});
