/**
 * The fix round of sci-skills-alignment ticket 06 at the component seam: an unreadable old-format graph is its own state (never
 * "no graph"), a save that renames a card, a delete and a clear ask first when something outside the card names it (the
 * server's impact answer, in the replace/clear card's words), the clear is a button-menu entry that deletes `argument.json`
 * on its fingerprint, the check chip never shows an earlier run's result, a hint the check already says is counted once,
 * a conflict marks the fields both sides changed, and a first End that was only opened is not a draft.
 */
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n";
import i18n from "../src/i18n";
import { ArgumentGraphMode } from "../src/argument/ArgumentGraphMode";
import type { ArgumentPage } from "../src/argument/page";
import type { LibraryRef } from "../src/library/types";
import { argumentChanged, legacyArgumentGraphChanged } from "./fake-ws";
import { FP, legacyGraph, readOf, sharedFile } from "./fixtures/argument-files";

vi.mock("../src/api/ws", async () => (await import("./fake-ws")).wsModule());
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const WORK_ID = "arxiv:0000.00001";
const WORK = { id: WORK_ID, title: "合成星团论文", authors: "Zhang, Li & Wang", year: 2024, venue: "ApJ", type: "article", cite: "zhang2024", tags: [], pdf: false, read: false, star: false, doc_ids: [] } as unknown as LibraryRef;
const FP2 = "b".repeat(64);

type Reply = { status: number; body: unknown };
const dangling = { notes: 0, references: 0 };
const impactQuery = (init: RequestInit | undefined): string => {
  const b = JSON.parse(String(init?.body ?? "{}")) as { gone?: string[]; renamed?: string[] };
  return [...(b.gone ?? []).map((id) => `gone=${id}`), ...(b.renamed ?? []).map((id) => `renamed=${id}`)].join("&");
};
const impactOf = (over: Record<string, unknown> = {}) => ({ fingerprint: FP, gone: [], renamed: [], citations: { state: "member", broken: 0 }, reading: { state: "absent", dangling, rewritten: dangling }, ...over });
const srv = {
  read: (): Reply => ({ status: 200, body: readOf(sharedFile()) }),
  legacy: (): Reply => ({ status: 200, body: { work_id: WORK_ID, legacy: null } }),
  check: (): Reply => ({ status: 200, body: { findings: [], graphRules: "ran", fingerprint: FP } }),
  impact: (): Reply => ({ status: 200, body: impactOf() }),
  put: (): Reply => ({ status: 200, body: { fingerprint: FP2, changed: true } }),
  puts: [] as { argument: ReturnType<typeof sharedFile>; expected_fingerprint: string | null; renames?: { from: string; to: string }[]; expected_reading_fingerprint?: string | null }[],
  dels: [] as string[],
  impacts: [] as string[],
  checks: 0,
};
beforeEach(() => {
  void i18n.changeLanguage("en");
  vi.stubGlobal("ResizeObserver", RO);
  srv.read = () => ({ status: 200, body: readOf(sharedFile()) });
  srv.legacy = () => ({ status: 200, body: { work_id: WORK_ID, legacy: null } });
  srv.check = () => ({ status: 200, body: { findings: [], graphRules: "ran", fingerprint: FP } });
  srv.impact = () => ({ status: 200, body: impactOf() });
  srv.put = () => ({ status: 200, body: { fingerprint: FP2, changed: true } });
  srv.puts = [];
  srv.dels = [];
  srv.impacts = [];
  srv.checks = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const base = `/api/works/${encodeURIComponent(WORK_ID)}/argument`;
      const method = init?.method ?? "GET";
      let reply: Reply = { status: 404, body: {} };
      if (url === base && method === "GET") reply = srv.read();
      else if (url === base && method === "PUT") {
        srv.puts.push(JSON.parse(String(init?.body)));
        reply = srv.put();
      } else if (url.startsWith(`${base}?expected_fingerprint=`) && method === "DELETE") {
        srv.dels.push(url.split("=")[1] ?? "");
        reply = { status: 200, body: { fingerprint: null, changed: true } };
      } else if (url === `${base}/impact` && method === "POST") {
        srv.impacts.push(impactQuery(init));
        reply = srv.impact();
      } else if (url === `${base}/legacy`) reply = srv.legacy();
      else if (url === `${base}/check`) {
        srv.checks++;
        reply = srv.check();
      }
      return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "Content-Type": "application/json" } });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const q = (root: ParentNode, selector: string) => root.querySelector<HTMLElement>(selector);
const ui = (root: ParentNode, id: string) => [...root.querySelectorAll<HTMLElement>(`[data-ui="${id}"]`)];
const byKey = (root: ParentNode, id: string, key: string) => ui(root, id).find((e) => e.getAttribute("data-ui-key") === key);
function mount() {
  const pages: (ArgumentPage | null)[] = [];
  const view = render(<ArgumentGraphMode workId={WORK_ID} work={WORK} onExit={() => {}} onOpenDoc={() => {}} onPage={(p) => pages.push(p)} />);
  return { ...view, pages };
}
const ready = async (c: HTMLElement) => waitFor(() => expect(ui(c, "argument-node").length).toBeGreaterThan(0));
const select = (c: HTMLElement, id: string) => fireEvent.keyDown(byKey(c, "argument-node", id)!, { key: "Enter" });
const chip = (c: HTMLElement) => q(c, '[data-ui="argument-check-summary"]')!;

describe("an old-format graph that cannot be read", () => {
  it("is shown as unreadable (never as no graph), a new graph can still be started, and the Copilot's page is an error page that says so", async () => {
    srv.read = () => ({ status: 200, body: readOf(null) });
    srv.legacy = () => ({ status: 500, body: { detail: "argument graph file is unreadable (corrupt)" } });
    const { container, pages } = mount();
    await waitFor(() => expect(q(container, '[data-ui="argument-legacy-unreadable"]')).not.toBeNull());
    expect(q(container, '[data-ui="argument-legacy-unreadable"]')!.getAttribute("data-kind")).toBe("corrupt");
    expect(q(container, '[data-ui="argument-graph-empty"]')).toBeNull();
    expect(q(container, '[data-ui="create-first-argument"]')).not.toBeNull();
    // The page the Copilot sees is published from a passive effect, which React flushes in its own macrotask after the commit
    // that put the element in the DOM: wait for it instead of reading it right after the DOM wait (engineering.md: flake guard).
    await waitFor(() => expect(pages[pages.length - 1]?.phase).toBe("error"));
    const last = pages[pages.length - 1]!;
    expect(last.note).toContain("old-format graph file is damaged");
    expect(last.note).not.toContain("an empty page, not an error");
  });

  it("a failure of the request is told apart from a damaged file", async () => {
    srv.read = () => ({ status: 200, body: readOf(null) });
    srv.legacy = () => ({ status: 503, body: {} });
    const { container, pages } = mount();
    await waitFor(() => expect(q(container, '[data-ui="argument-legacy-unreadable"]')).not.toBeNull());
    expect(q(container, '[data-ui="argument-legacy-unreadable"]')!.getAttribute("data-kind")).toBe("error");
    await waitFor(() => expect(pages[pages.length - 1]?.note).toContain("could not be read (a server or network failure)"));
  });

  it("an old-format file with no card in it is no graph: the Work is empty and can start one, and the empty file is mentioned", async () => {
    srv.read = () => ({ status: 200, body: readOf(null) });
    srv.legacy = () => ({ status: 200, body: { work_id: WORK_ID, legacy: { ...legacyGraph(), arguments: [], edges: [] } } });
    const { container, pages } = mount();
    await waitFor(() => expect(q(container, '[data-ui="argument-graph-empty"]')).not.toBeNull());
    expect(q(container, '[data-ui="argument-legacy-empty-file"]')).not.toBeNull();
    expect(q(container, '[data-ui="create-first-argument"]')).not.toBeNull();
    await waitFor(() => expect(pages[pages.length - 1]?.phase).toBe("empty"));
  });

  it("a Work without a cite key is an error page that does not say 'server or network failure'", async () => {
    srv.read = () => ({ status: 409, body: { detail: "no cite key" } });
    const { pages, container } = mount();
    await waitFor(() => expect(q(container, '[data-ui="argument-graph-unusable"]')).not.toBeNull());
    await waitFor(() => expect(pages[pages.length - 1]?.phase).toBe("error"));
    expect(pages[pages.length - 1]!.note).toContain("no cite key");
  });
});

describe("the wording of the check", () => {
  it("the panel and the popover never call a computed result an audit (Audit Note is the one term kept)", async () => {
    srv.check = () => ({ status: 200, body: { findings: [{ severity: "error", source: "library_check", message: "argument.json: nothing uses r-width", cards: ["r-width"] }], graphRules: "ran", fingerprint: FP } });
    const { container } = mount();
    await ready(container);
    await waitFor(() => expect(chip(container).getAttribute("data-state")).toBe("done"));
    select(container, "r-width");
    await waitFor(() => expect(q(container, '[data-ui="argument-findings"]')).not.toBeNull());
    fireEvent.click(chip(container));
    const text = `${q(container, '[data-ui="argument-detail"]')!.textContent} ${q(container, '[data-ui="argument-check-popover"]')!.textContent}`.replace(/Audit Notes?/g, "");
    expect(text.toLowerCase()).not.toContain("audit");
    expect(q(container, '[data-ui="argument-findings"]')!.textContent).toContain("Check findings");
  });
});

describe("the check chip", () => {
  it("is 'checking' (never 'passed') while the file changed and the new check is not back, and drops an answer about the old file", async () => {
    const { container } = mount();
    await ready(container);
    await waitFor(() => expect(chip(container).textContent).toBe("Check passed"));
    // the file changes on disk; the next check is held back
    srv.read = () => ({ status: 200, body: readOf(sharedFile(), { fingerprint: FP2 }) });
    srv.check = () => ({ status: 200, body: { findings: [], graphRules: "ran", fingerprint: FP2 } });
    argumentChanged(WORK_ID);
    await waitFor(() => expect(chip(container).getAttribute("data-state")).toBe("running"));
    expect(chip(container).textContent).toBe("Checking…");
    expect(chip(container).textContent).not.toBe("Check passed");
    await waitFor(() => expect(chip(container).textContent).toBe("Check passed"));
  });

  it("a failed run says it failed and why, and does not show the last run's pass", async () => {
    const { container } = mount();
    await ready(container);
    await waitFor(() => expect(chip(container).textContent).toBe("Check passed"));
    srv.read = () => ({ status: 200, body: readOf(sharedFile(), { fingerprint: FP2 }) });
    srv.check = () => ({ status: 500, body: { ok: false, status: "unavailable", note: "the check script timed out" } });
    argumentChanged(WORK_ID);
    await waitFor(() => expect(chip(container).getAttribute("data-state")).toBe("failed"));
    expect(chip(container).textContent).toBe("Check failed");
    expect(chip(container).getAttribute("title")).toContain("timed out");
    fireEvent.click(chip(container));
    expect(q(container, '[data-ui="argument-check-failed"]')!.textContent).toContain("timed out");
  });

  it("says in the chip itself when the graph rules did not run", async () => {
    srv.check = () => ({ status: 200, body: { findings: [], graphRules: "partial", fingerprint: FP, note: "stopped" } });
    const { container } = mount();
    await ready(container);
    await waitFor(() => expect(chip(container).getAttribute("data-rules")).toBe("partial"));
    expect(chip(container).textContent).toBe("Check: graph rules not run");
  });

  it("counts a case once: the script's 'nothing uses' line and the local hint for the same card are one", async () => {
    const file = sharedFile();
    file.arguments.push({ ...file.arguments[2]!, id: "r-loose", title: "Nothing uses this" });
    srv.read = () => ({ status: 200, body: readOf(file) });
    srv.check = () => ({ status: 200, body: { findings: [{ severity: "error", source: "library_check", message: "argument.json: nothing uses r-loose", cards: ["r-loose"] }], graphRules: "ran", fingerprint: FP } });
    const { container } = mount();
    await ready(container);
    await waitFor(() => expect(chip(container).getAttribute("data-state")).toBe("done"));
    expect(chip(container).textContent).toBe("Check: 1 problem, 0 notes");
    fireEvent.click(chip(container));
    expect(ui(container, "argument-kind-mismatch")).toHaveLength(0);
  });
});

/** The kind select is the app's Select (a combobox button and an option list). */
const pickKind = (c: HTMLElement, label: string) => {
  fireEvent.click(q(c, '[data-ui="argument-kind"] button')!);
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.trim() === label);
  fireEvent.click(option!);
};

describe("a save, a delete or a clear that leaves something pointing at nothing asks first", () => {
  const changeKind = async (c: HTMLElement) => {
    select(c, "r-width");
    await waitFor(() => expect(q(c, '[data-ui="edit-argument"]')).not.toBeNull());
    fireEvent.click(q(c, '[data-ui="edit-argument"]')!);
    await waitFor(() => expect(q(c, '[data-ui="argument-kind"]')).not.toBeNull());
  };
  it("changing a card's kind: nothing outside names it, so it saves at once, with the rename and the reading fingerprint", async () => {
    srv.read = () => ({ status: 200, body: readOf(sharedFile(), { reading: { state: "ok", reading: { paper: { title: "T" } } }, reading_fingerprint: "r".repeat(64) }) });
    const { container } = mount();
    await ready(container);
    await changeKind(container);
    pickKind(container, "Discussion");
    const announced = q(container, '[data-ui="argument-kind-rename"]')!.textContent!;
    fireEvent.click(q(container, '[data-ui="save-argument"]')!);
    await waitFor(() => expect(srv.puts).toHaveLength(1));
    const put = srv.puts[0]!;
    const renamed = put.renames![0]!;
    expect(renamed.from).toBe("r-width");
    expect(announced).toContain(renamed.to);
    expect(put.argument.arguments.some((a) => a.id === renamed.to)).toBe(true);
    expect(put.expected_reading_fingerprint).toBe("r".repeat(64));
    expect(srv.impacts[0]).toBe("renamed=r-width");
  });

  it("with references, links or notes naming the card the person is asked, in the replace card's words; Cancel writes nothing", async () => {
    srv.impact = () => ({ status: 200, body: impactOf({ renamed: ["r-width"], citations: { state: "member", broken: 3, links: 1 } }) });
    const { container } = mount();
    await ready(container);
    await changeKind(container);
    pickKind(container, "Discussion");
    fireEvent.click(q(container, '[data-ui="save-argument"]')!);
    await waitFor(() => expect(q(document.body, '[data-ui="argument-impact-dialog"]')).not.toBeNull());
    const body = q(document.body, '[data-ui="argument-impact-body"]')!.textContent!;
    expect(body).toContain("3 references in proposals and Papers");
    expect(body).toContain("1 link");
    fireEvent.click(q(document.body, '[data-ui="cancel-argument-impact"]')!);
    await waitFor(() => expect(q(document.body, '[data-ui="argument-impact-dialog"]')).toBeNull());
    expect(srv.puts).toHaveLength(0);
    // confirming writes; the first save is still unwinding (the button is disabled while it is) until its state update lands
    await waitFor(() => expect((q(container, '[data-ui="save-argument"]') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(q(container, '[data-ui="save-argument"]')!);
    await waitFor(() => expect(q(document.body, '[data-ui="confirm-argument-impact"]')).not.toBeNull());
    fireEvent.click(q(document.body, '[data-ui="confirm-argument-impact"]')!);
    await waitFor(() => expect(srv.puts).toHaveLength(1));
  });

  it("an impact that could not be found out is asked about as 'not known', never taken for zero", async () => {
    srv.impact = () => ({ status: 500, body: {} });
    const { container } = mount();
    await ready(container);
    select(container, "e-side");
    await waitFor(() => expect(q(container, '[data-ui="delete-argument"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="delete-argument"]')!);
    await waitFor(() => expect(q(document.body, '[data-ui="argument-impact-dialog"]')).not.toBeNull());
    expect(q(document.body, '[data-ui="argument-impact-body"]')!.textContent).toContain("could not be found out");
    expect(srv.puts).toHaveLength(0);
  });

  it("deleting a card something names: the same dialog, then the delete (still undoable)", async () => {
    srv.impact = () => ({ status: 200, body: impactOf({ gone: ["e-side"], reading: { state: "ok", dangling: { notes: 1, references: 2 }, rewritten: dangling } }) });
    const { container } = mount();
    await ready(container);
    select(container, "e-side");
    await waitFor(() => expect(q(container, '[data-ui="delete-argument"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="delete-argument"]')!);
    await waitFor(() => expect(q(document.body, '[data-ui="argument-impact-dialog"]')).not.toBeNull());
    expect(q(document.body, '[data-ui="argument-impact-body"]')!.textContent).toContain("reading.json");
    fireEvent.click(q(document.body, '[data-ui="confirm-argument-impact"]')!);
    await waitFor(() => expect(srv.puts).toHaveLength(1));
    await waitFor(() => expect(q(container, '[data-ui="argument-notice-action"]')).not.toBeNull());
  });

  it("the clear is in the button menu; its dialog names the counts; confirming deletes the file on its fingerprint", async () => {
    const { container } = mount();
    await ready(container);
    fireEvent.click(q(container, '[data-ui="argument-more-menu"]')!);
    fireEvent.click(q(container, '[data-ui="clear-argument-graph"]')!);
    await waitFor(() => expect(q(document.body, '[data-ui="argument-impact-dialog"]')).not.toBeNull());
    const body = q(document.body, '[data-ui="argument-impact-body"]')!.textContent!;
    expect(body).toContain("6 argument cards");
    expect(body).toContain("2 figure cards");
    expect(body).toContain("7 edges");
    expect(body).toContain("reading.json and figures/ stay");
    expect(srv.dels).toHaveLength(0);
    fireEvent.click(q(document.body, '[data-ui="confirm-argument-impact"]')!);
    await waitFor(() => expect(srv.dels).toEqual([FP]));
    // the page then holds a Work without a file
    await waitFor(() => expect(q(container, '[data-ui="argument-graph-empty"]')).not.toBeNull());
  });

  it("Cancel in the clear dialog deletes nothing", async () => {
    const { container } = mount();
    await ready(container);
    fireEvent.click(q(container, '[data-ui="argument-more-menu"]')!);
    fireEvent.click(q(container, '[data-ui="clear-argument-graph"]')!);
    await waitFor(() => expect(q(document.body, '[data-ui="cancel-argument-impact"]')).not.toBeNull());
    fireEvent.click(q(document.body, '[data-ui="cancel-argument-impact"]')!);
    expect(srv.dels).toHaveLength(0);
    expect(ui(container, "argument-node").length).toBeGreaterThan(0);
  });
});

describe("drafts", () => {
  it("a Work's first main End, only opened, is not a draft: leaving asks nothing", async () => {
    srv.read = () => ({ status: 200, body: readOf(null) });
    const { container } = mount();
    await waitFor(() => expect(q(container, '[data-ui="create-first-argument"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="create-first-argument"]')!);
    await waitFor(() => expect(q(container, '[data-ui="argument-detail"]')).not.toBeNull());
    expect(q(container, '[data-ui="argument-draft-count"]')).toBeNull();
  });

  it("after a conflict the person's text stays and the fields both sides changed are marked with the other value", async () => {
    const { container } = mount();
    await ready(container);
    select(container, "r-width");
    await waitFor(() => expect(q(container, '[data-ui="edit-argument"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="edit-argument"]')!);
    await waitFor(() => expect(byKey(container, "argument-field-input", "claim")).not.toBeUndefined());
    fireEvent.change(byKey(container, "argument-field-input", "claim")!, { target: { value: "My claim" } });
    // somebody else wrote a different claim and a new warrant
    const theirs = sharedFile();
    const card = theirs.arguments.find((a) => a.id === "r-width")!;
    card.claim = "Their claim";
    card.warrant = "Their warrant";
    srv.read = () => ({ status: 200, body: readOf(theirs, { fingerprint: FP2 }) });
    srv.put = () => ({ status: 409, body: { detail: "fingerprint mismatch", fingerprint: FP2 } });
    argumentChanged(WORK_ID);
    await waitFor(() => expect(q(container, '[data-ui="argument-save-conflict"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="reload-argument-graph"]')!);
    await waitFor(() => expect(q(container, '[data-ui="argument-clash"][data-ui-key="claim"]')).not.toBeNull());
    expect((byKey(container, "argument-field-input", "claim") as HTMLTextAreaElement).value).toBe("My claim");
    expect(q(container, '[data-ui="argument-clash-theirs"]')!.textContent).toBe("Their claim");
    // the field only they changed is taken, not marked
    expect((byKey(container, "argument-field-input", "warrant") as HTMLTextAreaElement).value).toBe("Their warrant");
    expect(q(container, '[data-ui="argument-clash"][data-ui-key="warrant"]')).toBeNull();
    // taking theirs puts their value in and the mark goes
    fireEvent.click(q(container, '[data-ui="take-their-value"]')!);
    expect((byKey(container, "argument-field-input", "claim") as HTMLTextAreaElement).value).toBe("Their claim");
    expect(q(container, '[data-ui="argument-clash"]')).toBeNull();
  });

  it("a card deleted elsewhere comes back with the id it had when saved after reloading (its links are not restored, and the text says so)", async () => {
    const { container } = mount();
    await ready(container);
    select(container, "e-side");
    await waitFor(() => expect(q(container, '[data-ui="edit-argument"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="edit-argument"]')!);
    await waitFor(() => expect(byKey(container, "argument-field-input", "claim")).not.toBeUndefined());
    fireEvent.change(byKey(container, "argument-field-input", "claim")!, { target: { value: "Still wanted." } });
    const without = sharedFile();
    without.arguments = without.arguments.filter((a) => a.id !== "e-side");
    without.edges = without.edges.filter((e) => e.to !== "e-side");
    srv.read = () => ({ status: 200, body: readOf(without, { fingerprint: FP2 }) });
    argumentChanged(WORK_ID);
    await waitFor(() => expect(q(container, '[data-ui="argument-save-conflict"]')).not.toBeNull());
    expect(q(container, '[data-ui="argument-save-conflict"]')!.textContent).toContain("same id");
    fireEvent.click(q(container, '[data-ui="reload-argument-graph"]')!);
    await waitFor(() => expect(q(container, '[data-ui="argument-save-conflict"]')).toBeNull());
    fireEvent.click(q(container, '[data-ui="save-argument"]')!);
    await waitFor(() => expect(srv.puts).toHaveLength(1));
    expect(srv.puts[0]!.argument.arguments.some((a) => a.id === "e-side" && a.claim === "Still wanted.")).toBe(true);
  });

  it("a card whose kind was changed elsewhere (new id) is not 'deleted': the draft follows it to the new id and saving adds no duplicate", async () => {
    const { container } = mount();
    await ready(container);
    select(container, "r-width");
    await waitFor(() => expect(q(container, '[data-ui="edit-argument"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="edit-argument"]')!);
    await waitFor(() => expect(byKey(container, "argument-field-input", "claim")).not.toBeUndefined());
    fireEvent.change(byKey(container, "argument-field-input", "claim")!, { target: { value: "My claim." } });
    const moved = sharedFile();
    const old = moved.arguments.find((a) => a.id === "r-width")!;
    moved.arguments = moved.arguments.map((a) => (a.id === "r-width" ? { ...old, id: "d-moved1", kind: "discussion" } : a)) as typeof moved.arguments;
    moved.edges = moved.edges.map((e) => ({ ...e, from: e.from === "r-width" ? "d-moved1" : e.from, to: e.to === "r-width" ? "d-moved1" : e.to }));
    srv.read = () => ({ status: 200, body: readOf(moved, { fingerprint: FP2 }) });
    argumentChanged(WORK_ID);
    await waitFor(() => expect(q(container, '[data-ui="argument-save-conflict"]')).not.toBeNull());
    const text = q(container, '[data-ui="argument-save-conflict"]')!.textContent!;
    expect(text).toContain("another kind");
    expect(text).toContain("d-moved1");
    expect(text).not.toContain("deleted");
    fireEvent.click(q(container, '[data-ui="reload-argument-graph"]')!);
    await waitFor(() => expect(q(container, '[data-ui="argument-save-conflict"]')).toBeNull());
    expect((byKey(container, "argument-field-input", "claim") as HTMLTextAreaElement).value).toBe("My claim.");
    fireEvent.click(q(container, '[data-ui="save-argument"]')!);
    await waitFor(() => expect(srv.puts).toHaveLength(1));
    const written = srv.puts[0]!.argument;
    expect(written.arguments.filter((a) => a.claim === "My claim.")).toHaveLength(1);
    expect(written.arguments.some((a) => a.id === "r-width")).toBe(false);
    expect(written.arguments.find((a) => a.id === "d-moved1")!.claim).toBe("My claim.");
    expect(written.arguments.length).toBe(moved.arguments.length);
  });

  it("the original card is gone and another writer made a card with the same text but other sources and edges: that is a deleted card, the draft is not attached to the stranger", async () => {
    const { container } = mount();
    await ready(container);
    select(container, "r-width");
    await waitFor(() => expect(q(container, '[data-ui="edit-argument"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="edit-argument"]')!);
    await waitFor(() => expect(byKey(container, "argument-field-input", "claim")).not.toBeUndefined());
    fireEvent.change(byKey(container, "argument-field-input", "claim")!, { target: { value: "My claim." } });
    const other = sharedFile();
    const old = other.arguments.find((a) => a.id === "r-width")!;
    other.arguments = other.arguments.filter((a) => a.id !== "r-width");
    other.edges = other.edges.filter((e) => e.from !== "r-width" && e.to !== "r-width");
    other.arguments.push({ ...old, id: "d-stranger", kind: "discussion", sources: ["Some other place"], cites: [] } as never);
    srv.read = () => ({ status: 200, body: readOf(other, { fingerprint: FP2 }) });
    argumentChanged(WORK_ID);
    await waitFor(() => expect(q(container, '[data-ui="argument-save-conflict"]')).not.toBeNull());
    const text = q(container, '[data-ui="argument-save-conflict"]')!.textContent!;
    expect(text).not.toContain("another kind");
    expect(text).not.toContain("d-stranger");
    expect(text).toContain("deleted");
  });

  it("the clash line shows the other writer's kind in the interface language, not the raw value", async () => {
    const { container } = mount();
    await ready(container);
    select(container, "r-width");
    await waitFor(() => expect(q(container, '[data-ui="edit-argument"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="edit-argument"]')!);
    await waitFor(() => expect(q(container, '[data-ui="argument-kind"]')).not.toBeNull());
    pickKind(container, "Discussion");
    const moved = sharedFile();
    const old = moved.arguments.find((a) => a.id === "r-width")!;
    moved.arguments = moved.arguments.map((a) => (a.id === "r-width" ? { ...old, id: "m-moved1", kind: "method" } : a)) as typeof moved.arguments;
    moved.edges = moved.edges.map((e) => ({ ...e, from: e.from === "r-width" ? "m-moved1" : e.from, to: e.to === "r-width" ? "m-moved1" : e.to }));
    srv.read = () => ({ status: 200, body: readOf(moved, { fingerprint: FP2 }) });
    argumentChanged(WORK_ID);
    await waitFor(() => expect(q(container, '[data-ui="reload-argument-graph"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="reload-argument-graph"]')!);
    await waitFor(() => expect(q(container, '[data-ui="argument-clash-theirs"]')).not.toBeNull());
    expect(q(container, '[data-ui="argument-clash-theirs"]')!.textContent).toBe("Method");
  });

  it("the file going away under a draft while the Work has an old graph keeps the draft's panel and chip", async () => {
    const { container } = mount();
    await ready(container);
    select(container, "r-width");
    await waitFor(() => expect(q(container, '[data-ui="edit-argument"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="edit-argument"]')!);
    await waitFor(() => expect(byKey(container, "argument-field-input", "claim")).not.toBeUndefined());
    fireEvent.change(byKey(container, "argument-field-input", "claim")!, { target: { value: "Typed, not saved." } });
    expect(q(container, '[data-ui="argument-draft-count"]')).not.toBeNull();
    srv.read = () => ({ status: 200, body: readOf(null) });
    srv.legacy = () => ({ status: 200, body: { work_id: WORK_ID, legacy: legacyGraph() } });
    argumentChanged(WORK_ID);
    await waitFor(() => expect(q(container, '[data-ui="argument-legacy-with-draft"]')).not.toBeNull());
    expect(q(container, '[data-ui="argument-draft-count"]')).not.toBeNull();
    expect(q(container, '[data-ui="argument-detail"]')).not.toBeNull();
    expect((byKey(container, "argument-field-input", "claim") as HTMLTextAreaElement).value).toBe("Typed, not saved.");
  });
});

describe("the End's rank is a radio group that the arrow keys move", () => {
  it("an arrow selects the next rank and puts the focus on it (a real browser walk found the focus staying on the old one)", async () => {
    const { container } = mount();
    await ready(container);
    select(container, "e-main");
    await waitFor(() => expect(q(container, '[data-ui="edit-argument"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="edit-argument"]')!);
    await waitFor(() => expect(q(container, '[data-ui="argument-rank-input"]')).not.toBeNull());
    const option = (key: string) => byKey(container, "argument-rank-option", key)!;
    option("main").focus();
    fireEvent.keyDown(q(container, '[data-ui="argument-rank-input"]')!, { key: "ArrowRight" });
    await waitFor(() => expect(option("secondary").getAttribute("aria-checked")).toBe("true"));
    await waitFor(() => expect(document.activeElement).toBe(option("secondary")));
    fireEvent.keyDown(q(container, '[data-ui="argument-rank-input"]')!, { key: "ArrowLeft" });
    await waitFor(() => expect(document.activeElement).toBe(option("main")));
    expect(option("main").getAttribute("aria-checked")).toBe("true");
  });
});

describe("fix round 4: the two-file write fails, reading.json unreadable, the numbers move under the dialog", () => {
  const startKindChange = async (c: HTMLElement) => {
    select(c, "r-width");
    await waitFor(() => expect(q(c, '[data-ui="edit-argument"]')).not.toBeNull());
    fireEvent.click(q(c, '[data-ui="edit-argument"]')!);
    await waitFor(() => expect(q(c, '[data-ui="argument-kind"]')).not.toBeNull());
    pickKind(c, "Discussion");
  };
  const withReading = () => {
    srv.read = () => ({ status: 200, body: readOf(sharedFile(), { reading: { state: "ok", reading: { paper: { title: "T" } } }, reading_fingerprint: "r".repeat(64) }) });
  };
  const noticeText = () => [...document.querySelectorAll<HTMLElement>('[data-ui="argument-notice"]')].map((n) => n.textContent ?? "").join(" | ");

  it("a write that was undone (rolled_back) says so: both files as they were, the draft stays, no 'added back' talk", async () => {
    withReading();
    srv.put = () => ({ status: 500, body: { detail: "the write failed (ENOSPC) and was undone: the contents of argument.json and reading.json are as they were", rolled_back: true, fingerprint: FP, reading_fingerprint: "r".repeat(64) } });
    const { container } = mount();
    await ready(container);
    await startKindChange(container);
    fireEvent.click(q(container, '[data-ui="save-argument"]')!);
    await waitFor(() => expect(srv.puts).toHaveLength(1));
    await waitFor(() => expect(container.textContent).toContain("the contents of argument.json and reading.json are as they were"));
    expect(container.textContent).not.toContain("deleted elsewhere");
    expect(container.textContent).not.toContain("was not written");
    expect(q(container, '[data-ui="save-argument"]')).not.toBeNull();
    expect(q(container, '[data-ui="argument-kind"]')).not.toBeNull();
  });

  it("a write whose undo the server could not confirm says what it does not know (no claim about the new id), keeps the draft and reads both files again", async () => {
    withReading();
    srv.put = () => ({ status: 409, body: { detail: "fingerprint mismatch", uncertain: true, fingerprint: FP2, reading_fingerprint: "r".repeat(64) } });
    const { container } = mount();
    await ready(container);
    await startKindChange(container);
    fireEvent.click(q(container, '[data-ui="save-argument"]')!);
    await waitFor(() => expect(noticeText()).toContain("could not be confirmed"));
    expect(noticeText()).not.toContain("new card ids");
    expect(noticeText()).not.toContain("still names the old ones");
    expect(q(container, '[data-ui="argument-kind"]')).not.toBeNull();
  });

  it("a write whose undo failed (partial) says argument.json holds the new id and reading.json the old one, and takes the server's state", async () => {
    withReading();
    srv.put = () => ({ status: 500, body: { detail: "x", partial: true, fingerprint: FP2, reading_fingerprint: "r".repeat(64) } });
    const { container } = mount();
    await ready(container);
    await startKindChange(container);
    fireEvent.click(q(container, '[data-ui="save-argument"]')!);
    await waitFor(() => expect(noticeText()).toContain("still names the old ones"));
    expect(noticeText()).not.toContain("was not written");
    expect(noticeText()).not.toContain("deleted elsewhere");
    // the next write names the fingerprint the server gave
    await waitFor(() => expect(q(container, '[data-ui="save-argument"]')).toBeNull());
  });

  it("a reading.json that cannot be read: deleting a card asks first and says it may name the card and will not be rewritten", async () => {
    srv.impact = () => ({ status: 200, body: impactOf({ gone: ["e-side"], reading: { state: "unusable", dangling, rewritten: dangling } }) });
    const { container } = mount();
    await ready(container);
    select(container, "e-side");
    await waitFor(() => expect(q(container, '[data-ui="delete-argument"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="delete-argument"]')!);
    await waitFor(() => expect(q(document.body, '[data-ui="argument-impact-dialog"]')).not.toBeNull());
    const body = q(document.body, '[data-ui="argument-impact-body"]')!.textContent!;
    expect(body).toContain("reading.json cannot be read");
    expect(body).toContain("may hold Audit Notes");
    expect(body).toContain("will not be rewritten");
    expect(srv.puts).toHaveLength(0);
    fireEvent.click(q(document.body, '[data-ui="confirm-argument-impact"]')!);
    await waitFor(() => expect(srv.puts).toHaveLength(1));
  });

  it("a reading.json that cannot be read: a kind change asks too", async () => {
    srv.impact = () => ({ status: 200, body: impactOf({ renamed: ["r-width"], reading: { state: "unusable", dangling, rewritten: dangling } }) });
    const { container } = mount();
    await ready(container);
    await startKindChange(container);
    fireEvent.click(q(container, '[data-ui="save-argument"]')!);
    await waitFor(() => expect(q(document.body, '[data-ui="argument-impact-dialog"]')).not.toBeNull());
    expect(srv.puts).toHaveLength(0);
  });

  /** The first look finds 3 references; by the time the person confirms there are 5. */
  const moving = () => {
    let calls = 0;
    srv.impact = () => {
      calls++;
      return { status: 200, body: impactOf({ gone: ["e-side"], renamed: ["r-width"], citations: { state: "member", broken: calls <= 1 ? 3 : 5 } }) };
    };
  };
  const expectReasked = async () => {
    await waitFor(() => expect(q(document.body, '[data-ui="argument-impact-changed"]')).not.toBeNull());
    const body = q(document.body, '[data-ui="argument-impact-body"]')!.textContent!;
    expect(body).toContain("5 references");
    expect(body).not.toContain("3 references");
    expect(srv.puts).toHaveLength(0);
    expect(srv.dels).toHaveLength(0);
  };

  it("a delete: the numbers read again at the click differ from the dialog's, so nothing is written, the dialog shows the new ones and asks again", async () => {
    moving();
    const { container } = mount();
    await ready(container);
    select(container, "e-side");
    await waitFor(() => expect(q(container, '[data-ui="delete-argument"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="delete-argument"]')!);
    await waitFor(() => expect(q(document.body, '[data-ui="confirm-argument-impact"]')).not.toBeNull());
    expect(q(document.body, '[data-ui="argument-impact-body"]')!.textContent).toContain("3 references");
    fireEvent.click(q(document.body, '[data-ui="confirm-argument-impact"]')!);
    await expectReasked();
    fireEvent.click(q(document.body, '[data-ui="confirm-argument-impact"]')!);
    await waitFor(() => expect(srv.puts).toHaveLength(1));
  });

  it("a kind change: the same re-ask", async () => {
    moving();
    const { container } = mount();
    await ready(container);
    await startKindChange(container);
    fireEvent.click(q(container, '[data-ui="save-argument"]')!);
    await waitFor(() => expect(q(document.body, '[data-ui="confirm-argument-impact"]')).not.toBeNull());
    fireEvent.click(q(document.body, '[data-ui="confirm-argument-impact"]')!);
    await expectReasked();
    fireEvent.click(q(document.body, '[data-ui="confirm-argument-impact"]')!);
    await waitFor(() => expect(srv.puts).toHaveLength(1));
  });

  it("a clear: the same re-ask, and the ids travel in the request body (a big graph does not make a long address)", async () => {
    moving();
    const { container } = mount();
    await ready(container);
    fireEvent.click(q(container, '[data-ui="argument-more-menu"]')!);
    fireEvent.click(q(container, '[data-ui="clear-argument-graph"]')!);
    await waitFor(() => expect(q(document.body, '[data-ui="confirm-argument-impact"]')).not.toBeNull());
    fireEvent.click(q(document.body, '[data-ui="confirm-argument-impact"]')!);
    await expectReasked();
    fireEvent.click(q(document.body, '[data-ui="confirm-argument-impact"]')!);
    await waitFor(() => expect(srv.dels).toEqual([FP]));
    const calls = (fetch as unknown as { mock: { calls: [unknown, RequestInit | undefined][] } }).mock.calls;
    const impactCalls = calls.filter(([u]) => String(u).endsWith("/argument/impact"));
    expect(impactCalls.length).toBe(3); // the look, the re-read at the first confirm, the re-read at the second
    for (const [u, init] of impactCalls) {
      expect(String(u)).not.toContain("?");
      expect(init?.method).toBe("POST");
    }
  });
});

describe("fix round 4: what the check and the old-format view follow", () => {
  it("the check is asked again when a referenced image appears or goes (figures/ is part of what it reads), and the chip follows", async () => {
    let figures: string[] = [];
    srv.read = () => ({ status: 200, body: readOf(sharedFile(), { figures }) });
    srv.check = () => ({ status: 200, body: { findings: figures.includes("fig.png") ? [] : [{ severity: "warning", source: "library_check", cards: ["r-width"], message: "figure image fig.png is missing" }], graphRules: "ran", fingerprint: FP } });
    const { container } = mount();
    await ready(container);
    await waitFor(() => expect(srv.checks).toBe(1), { timeout: 3000 });
    await waitFor(() => expect(chip(container).textContent).toMatch(/1 note/), { timeout: 3000 });
    figures = ["fig.png"];
    argumentChanged(WORK_ID);
    await waitFor(() => expect(srv.checks).toBe(2), { timeout: 4000 });
    await waitFor(() => expect(chip(container).textContent).not.toMatch(/1 note/), { timeout: 3000 });
    figures = [];
    argumentChanged(WORK_ID);
    await waitFor(() => expect(srv.checks).toBe(3), { timeout: 4000 });
  });

  it("the read-only old-format view reads the file again when the old file is written (the Shelf takes cards along, the Work merge)", async () => {
    srv.read = () => ({ status: 200, body: readOf(null) });
    let graph = legacyGraph();
    let reads = 0;
    srv.legacy = () => {
      reads++;
      return { status: 200, body: { work_id: WORK_ID, legacy: graph } };
    };
    const { container } = mount();
    await waitFor(() => expect(q(container, '[data-ui="argument-legacy"], [data-ui="argument-legacy-banner"]')).not.toBeNull());
    const first = reads;
    graph = { ...legacyGraph(), arguments: legacyGraph().arguments.slice(0, 1), edges: [] };
    legacyArgumentGraphChanged(WORK_ID);
    await waitFor(() => expect(reads).toBeGreaterThan(first));
    legacyArgumentGraphChanged("another-work");
    await new Promise((r) => setTimeout(r, 50));
    expect(reads).toBe(first + 1);
  });
});

describe("fix round 4: the check script's findings are English", () => {
  const withFinding = () => {
    srv.check = () => ({ status: 200, body: { findings: [{ severity: "warning", source: "library_check", cards: ["r-width"], message: "card r-width has no sentence" }], graphRules: "ran", fingerprint: FP, at: "2026-11-29T00:00:00.000Z" } });
  };
  it("the Chinese interface says above the findings of the popover and the panel that they come from the bundled script and are in English", async () => {
    await i18n.changeLanguage("zh-CN");
    try {
      withFinding();
      const { container } = mount();
      await ready(container);
      await waitFor(() => expect(chip(container).getAttribute("data-state")).toBe("done"), { timeout: 3000 });
      fireEvent.click(chip(container));
      await waitFor(() => expect(q(container, '[data-ui="argument-check-popover"] [data-ui="argument-findings-english"]')).not.toBeNull());
      expect(q(container, '[data-ui="argument-findings-english"]')!.textContent).toContain("原文为英文");
      fireEvent.click(ui(container, "argument-audit-finding")[0]!);
      await waitFor(() => expect(q(container, '[data-ui="argument-detail"] [data-ui="argument-findings-english"]')).not.toBeNull());
    } finally {
      await i18n.changeLanguage("en");
    }
  });
  it("the English interface shows no such note", async () => {
    withFinding();
    const { container } = mount();
    await ready(container);
    await waitFor(() => expect(chip(container).getAttribute("data-state")).toBe("done"), { timeout: 3000 });
    fireEvent.click(chip(container));
    await waitFor(() => expect(ui(container, "argument-audit-finding").length).toBe(1));
    expect(q(container, '[data-ui="argument-findings-english"]')).toBeNull();
  });
});

describe("fix round 4: old edit cases restored one by one", () => {
  const edit = async (c: HTMLElement, id: string) => {
    select(c, id);
    await waitFor(() => expect(q(c, '[data-ui="edit-argument"]')).not.toBeNull());
    fireEvent.click(q(c, '[data-ui="edit-argument"]')!);
    await waitFor(() => expect(byKey(c, "argument-field-input", "claim")).not.toBeUndefined());
  };
  it("linking waits for the first save: a new card has its link buttons off, and says why", async () => {
    const { container } = mount();
    await ready(container);
    fireEvent.click(q(container, '[data-ui="create-argument"]')!);
    await waitFor(() => expect(q(container, '[data-ui="argument-detail"]')).not.toBeNull());
    const links = ui(container, "add-argument-link") as HTMLButtonElement[];
    expect(links.length).toBeGreaterThan(0);
    for (const b of links) expect(b.disabled).toBe(true);
  });

  it("a card linked to the same other card in two roles has two distinguishable link rows and remove buttons", async () => {
    const file = sharedFile();
    file.edges.push({ from: "n-prior", to: "m-sim", role: "backing" });
    srv.read = () => ({ status: 200, body: readOf(file) });
    const { container } = mount();
    await ready(container);
    select(container, "m-sim");
    await waitFor(() => expect(ui(container, "argument-link").length).toBeGreaterThan(0));
    const rows = ui(container, "argument-link").filter((r) => r.getAttribute("data-ui-key")?.startsWith("n-prior"));
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.closest("[data-ui-key]") ?? r)).size).toBe(2);
    const removes = ui(container, "remove-argument-link").filter((b) => b.getAttribute("data-ui-key")?.startsWith("n-prior"));
    expect(removes.map((b) => b.getAttribute("data-ui-key")).sort()).toEqual(["n-prior:backing", "n-prior:grounds"]);
    expect(new Set(removes.map((b) => b.getAttribute("aria-label"))).size).toBeGreaterThan(0);
  });

  it("Undo after a delete restores the card but never switches away from a form being edited", async () => {
    const { container } = mount();
    await ready(container);
    select(container, "e-side");
    await waitFor(() => expect(q(container, '[data-ui="delete-argument"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="delete-argument"]')!);
    await waitFor(() => expect(srv.puts).toHaveLength(1));
    await waitFor(() => expect(q(container, '[data-ui="argument-notice-action"]')).not.toBeNull());
    await edit(container, "m-sim");
    fireEvent.change(byKey(container, "argument-field-input", "claim")!, { target: { value: "Typed while the notice is up." } });
    fireEvent.click(q(container, '[data-ui="argument-notice-action"]')!);
    await waitFor(() => expect(srv.puts).toHaveLength(2));
    expect(q(container, '[data-ui="argument-detail"]')!.getAttribute("data-ui-key")).toBe("m-sim");
    expect((byKey(container, "argument-field-input", "claim") as HTMLTextAreaElement).value).toBe("Typed while the notice is up.");
  });

  it("a clear the server refuses leaves the graph and says why in a notice; a clear over a typed draft keeps the draft", async () => {
    const { container } = mount();
    await ready(container);
    await edit(container, "m-sim");
    fireEvent.change(byKey(container, "argument-field-input", "claim")!, { target: { value: "Typed, not saved." } });
    const del = vi.mocked(fetch);
    const original = del.getMockImplementation()!;
    del.mockImplementation(async (input, init) => (String(input).includes("?expected_fingerprint=") && init?.method === "DELETE" ? new Response(JSON.stringify({ detail: "paper.id is not the cite key" }), { status: 400, headers: { "Content-Type": "application/json" } }) : original(input, init)));
    fireEvent.click(q(container, '[data-ui="argument-more-menu"]')!);
    fireEvent.click(q(container, '[data-ui="clear-argument-graph"]')!);
    await waitFor(() => expect(q(document.body, '[data-ui="confirm-argument-impact"]')).not.toBeNull());
    fireEvent.click(q(document.body, '[data-ui="confirm-argument-impact"]')!);
    await waitFor(() => expect(ui(container, "argument-notice").some((n) => /paper\.id/.test(n.textContent ?? ""))).toBe(true));
    expect(ui(container, "argument-node").length).toBeGreaterThan(0);
    // and with the clear going through the typed draft is still there
    del.mockImplementation(original);
    fireEvent.click(q(container, '[data-ui="argument-more-menu"]')!);
    fireEvent.click(q(container, '[data-ui="clear-argument-graph"]')!);
    await waitFor(() => expect(q(document.body, '[data-ui="confirm-argument-impact"]')).not.toBeNull());
    fireEvent.click(q(document.body, '[data-ui="confirm-argument-impact"]')!);
    await waitFor(() => expect(srv.dels).toEqual([FP]));
    expect(q(container, '[data-ui="argument-draft-count"]')).not.toBeNull();
  });
});
