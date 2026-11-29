/**
 * The argument graph view on the shared schema (ticket 06) at the component seam in happy-dom: the six kinds on the canvas
 * (figures are not nodes), the card panel (Grounds with sources, figures inside the card, an End's rank and Sentence), the
 * check popover with its three graph-rule states and the Audit Notes kept apart, kind against graph, the draft rules (Save only
 * when the file fits the schema and says which item does not; the draft survives closing and selecting; leaving asks once),
 * the fingerprint conflict that keeps the text, delete and undo, the old-format graph read only, and the states. The server
 * is a stubbed global fetch (the real `api/` module runs); the WebSocket is the real routing table the test fires.
 */
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n";
import i18n from "../src/i18n";
import { ArgumentGraphMode } from "../src/argument/ArgumentGraphMode";
import type { ArgumentPage } from "../src/argument/page";
import type { LibraryRef } from "../src/library/types";
import { FP, KEY, legacyGraph, readOf, sharedFile, withKindMismatches } from "./fixtures/argument-files";
import { argumentChanged } from "./fake-ws";

vi.mock("../src/api/ws", async () => (await import("./fake-ws")).wsModule());

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const WORK_ID = "arxiv:0000.00001";
const DOC = "arxiv-0000.00001";
const WORK: LibraryRef = { id: WORK_ID, title: "合成星团论文", authors: "Zhang, Li & Wang", year: 2024, venue: "ApJ", type: "article", cite: "zhang2024", tags: [], pdf: false, read: false, star: false, doc_ids: [DOC] };
const FP2 = "b".repeat(64);
const FP3 = "c".repeat(64);

type Reply = { status: number; body: unknown };
const impactQuery = (init: RequestInit | undefined): string => {
  const b = JSON.parse(String(init?.body ?? "{}")) as { gone?: string[]; renamed?: string[] };
  return [...(b.gone ?? []).map((id) => `gone=${id}`), ...(b.renamed ?? []).map((id) => `renamed=${id}`)].join("&");
};
/** What `POST .../argument/impact` answers when nothing outside the card names it. */
const ZERO_IMPACT = { fingerprint: FP, gone: [], renamed: [], citations: { state: "member", broken: 0 }, reading: { state: "absent", dangling: { notes: 0, references: 0 }, rewritten: { notes: 0, references: 0 } } };
/** What the stubbed server answers. Tests replace the members they care about. */
const srv = {
  read: (): Reply => ({ status: 200, body: readOf(sharedFile()) }),
  legacy: (): Reply => ({ status: 200, body: { work_id: WORK_ID, legacy: null } }),
  check: (): Reply => ({ status: 200, body: { findings: [], graphRules: "ran", fingerprint: FP } }),
  impact: (_query: string): Reply => ({ status: 200, body: ZERO_IMPACT }),
  del: (): Reply => ({ status: 200, body: { fingerprint: null, changed: true } }),
  dels: [] as string[],
  put: (_body: { argument: { arguments: { id: string; title: string }[] }; expected_fingerprint: string | null }): Reply => ({ status: 200, body: { fingerprint: FP2, changed: true } }),
  puts: [] as { argument: ReturnType<typeof sharedFile>; expected_fingerprint: string | null }[],
  requests: [] as string[],
};
const reset = () => {
  srv.read = () => ({ status: 200, body: readOf(sharedFile()) });
  srv.legacy = () => ({ status: 200, body: { work_id: WORK_ID, legacy: null } });
  srv.check = () => ({ status: 200, body: { findings: [], graphRules: "ran", fingerprint: FP } });
  srv.impact = () => ({ status: 200, body: ZERO_IMPACT });
  srv.del = () => ({ status: 200, body: { fingerprint: null, changed: true } });
  srv.dels = [];
  srv.put = () => ({ status: 200, body: { fingerprint: FP2, changed: true } });
  srv.puts = [];
  srv.requests = [];
};
const IR = {
  docId: DOC,
  sections: [{ id: "sec-3-2", level: 2, number: "3.2", heading: "Setup", blocks: [{ id: "fig-4", type: "figure", number: "4" }], children: [] }],
  refsManifest: [],
  bib: [],
  citationsByBlock: {},
};

beforeEach(() => {
  void i18n.changeLanguage("en");
  vi.stubGlobal("ResizeObserver", RO);
  reset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      srv.requests.push(`${init?.method ?? "GET"} ${url}`);
      const base = `/api/works/${encodeURIComponent(WORK_ID)}/argument`;
      let reply: Reply = { status: 404, body: {} };
      if (url === base && (init?.method ?? "GET") === "GET") reply = srv.read();
      else if (url === base && init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        srv.puts.push(body);
        reply = srv.put(body);
      } else if (url.startsWith(`${base}?expected_fingerprint=`) && init?.method === "DELETE") {
        srv.dels.push(decodeURIComponent(url.split("=")[1] ?? ""));
        reply = srv.del();
      } else if (url === `${base}/impact` && init?.method === "POST") reply = srv.impact(impactQuery(init));
      else if (url === `${base}/legacy`) reply = srv.legacy();
      else if (url === `${base}/check`) reply = srv.check();
      else if (url === `/api/paper/${DOC}/ir`) reply = { status: 200, body: IR };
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

function mount(props: Partial<Parameters<typeof ArgumentGraphMode>[0]> = {}) {
  const onExit = vi.fn();
  const onOpenDoc = vi.fn();
  const pages: (ArgumentPage | null)[] = [];
  const onPage = (p: ArgumentPage | null) => pages.push(p);
  const view = render(<ArgumentGraphMode workId={WORK_ID} work={WORK} onExit={onExit} onOpenDoc={onOpenDoc} onPage={onPage} {...props} />);
  return { ...view, onExit, onOpenDoc, pages };
}
const ready = async (c: HTMLElement) => waitFor(() => expect(ui(c, "argument-node").length).toBeGreaterThan(0));
const select = (c: HTMLElement, id: string) => fireEvent.keyDown(byKey(c, "argument-node", id)!, { key: "Enter" });
const panel = (c: HTMLElement) => q(c, '[data-ui="argument-detail"]');
const type = (el: Element, value: string) => fireEvent.change(el, { target: { value } });
const field = (c: HTMLElement, key: string) => byKey(c, "argument-field-input", key) as HTMLTextAreaElement;

describe("the canvas", () => {
  it("draws the cards only: six nodes for six cards, the figure and the table are not nodes", async () => {
    const { container } = mount();
    await ready(container);
    expect(ui(container, "argument-node")).toHaveLength(6);
    expect(byKey(container, "argument-node", "f-width")).toBeUndefined();
    expect(ui(container, "argument-edge")).toHaveLength(7);
    expect(q(container, '[data-ui="argument-graph-view"]')!.getAttribute("data-format")).toBe("shared");
    expect(q(container, '[data-ui="argument-graph-counts"]')!.textContent).toContain("6");
  });

  it("has no card list on the left (prototype decision 10): the canvas and the check are all there is", async () => {
    const { container } = mount();
    await ready(container);
    expect(q(container, '[data-ui="argument-side"]')).toBeNull();
    expect(q(container, '[data-ui="argument-outline"]')).toBeNull();
    expect(q(container, '[data-ui="argument-check-summary"]')).not.toBeNull();
  });

  it("the legend names the six kinds", async () => {
    const { container } = mount();
    await ready(container);
    const legend = q(container, '[data-ui="graph-legend"]')!;
    for (const name of ["Native", "Intro", "Method", "Result", "Discussion", "End"]) expect(legend.textContent).toContain(name);
  });
});

describe("the card panel", () => {
  it("shows a Result's Grounds one by one with their sources, and the figure a Ground names inside the card", async () => {
    const { container } = mount();
    await ready(container);
    select(container, "r-width");
    await waitFor(() => expect(panel(container)).not.toBeNull());
    expect(panel(container)!.getAttribute("data-mode")).toBe("read");
    expect(ui(panel(container)!, "argument-ground")).toHaveLength(2);
    const figure = byKey(panel(container)!, "card-figure", "f-width")!;
    expect(figure.querySelector("img")!.getAttribute("src")).toBe(`/api/works/${encodeURIComponent(WORK_ID)}/argument/figure?file=${encodeURIComponent(`figures/${KEY}-f-width.png`)}`);
    expect(figure.textContent).toContain("Fig. 4: tail width against age");
    // a figure is shown only where a Ground names it; a table whose `file` is only a label shows its caption, no image request
    expect(byKey(panel(container)!, "card-figure", "t-runs")).toBeUndefined();
    expect(q(panel(container)!, '[data-ui="argument-warrant-implicit"]')).not.toBeNull();
  });

  it("a Source that resolves against the main Doc opens it at that place; one that does not stays text", async () => {
    const { container, onOpenDoc } = mount();
    await ready(container);
    select(container, "r-width");
    await waitFor(() => expect(ui(panel(container)!, "open-argument-source").length).toBeGreaterThan(0));
    // the Ground's source "Sect. 3.2" and the card's sources "Fig. 4" and "Sect. 3.2" resolve; "f-width" is a figure id, not a place
    const links = ui(panel(container)!, "open-argument-source").map((b) => b.textContent);
    expect(links).toEqual(expect.arrayContaining(["Sect. 3.2", "Fig. 4"]));
    fireEvent.click(ui(panel(container)!, "open-argument-source").find((b) => b.textContent === "Fig. 4")!);
    expect(onOpenDoc).toHaveBeenCalledWith(DOC, "fig-4");
    expect(ui(panel(container)!, "argument-source-text").map((e) => e.textContent)).toContain("f-width");
  });

  it("an End shows its rank, reader and Sentence", async () => {
    const { container } = mount();
    await ready(container);
    select(container, "e-main");
    await waitFor(() => expect(panel(container)).not.toBeNull());
    expect(q(panel(container)!, '[data-ui="argument-rank"]')!.textContent).toBe("main");
    expect(q(panel(container)!, '[data-ui="argument-reader"]')!.textContent).toBe("Cluster dynamicists");
    expect(q(panel(container)!, '[data-ui="argument-sentence"]')!.textContent).toContain("tidal tails widen as clusters age");
    select(container, "m-sim");
    await waitFor(() => expect(q(panel(container)!, '[data-ui="end-fields"]')).toBeNull());
  });

  it("lists what feeds each element and what uses the card", async () => {
    const { container } = mount();
    await ready(container);
    select(container, "d-mech");
    await waitFor(() => expect(panel(container)).not.toBeNull());
    expect(ui(panel(container)!, "argument-link").length).toBeGreaterThanOrEqual(3); // r-width (Grounds), n-prior (Rebuttal), e-main (used by)
  });
});

describe("the check and its three graph-rule states", () => {
  const open = async (c: HTMLElement) => {
    await waitFor(() => expect(q(c, '[data-ui="argument-check-summary"]')!.getAttribute("data-state")).toBe("done"));
    fireEvent.click(q(c, '[data-ui="argument-check-summary"]')!);
    return q(c, '[data-ui="argument-check-popover"]')!;
  };
  it("ran: a clean result says the graph rules ran and that there are no findings", async () => {
    const { container } = mount();
    const pop = await open(container);
    expect(q(pop, '[data-ui="argument-check-rules"]')!.getAttribute("data-rules")).toBe("ran");
    expect(q(pop, '[data-ui="argument-check-clean"]')).not.toBeNull();
    expect(q(container, '[data-ui="argument-check-summary"]')!.textContent).toBe("Check passed");
  });
  it("partial: not a clean result, and with no reading.json it says why", async () => {
    srv.check = () => ({ status: 200, body: { findings: [{ severity: "error", source: "library_check", message: "reading.json: cannot read (ENOENT)", cards: [] }], graphRules: "partial", fingerprint: FP } });
    const { container } = mount();
    const pop = await open(container);
    const rules = q(pop, '[data-ui="argument-check-rules"]')!;
    expect(rules.getAttribute("data-rules")).toBe("partial");
    expect(rules.textContent).toContain("did not run");
    expect(rules.textContent).toContain("no reading.json");
    expect(q(pop, '[data-ui="argument-check-clean"]')).toBeNull();
    expect(ui(pop, "argument-audit-finding")[0]!.textContent).toContain("ENOENT");
    expect(q(container, '[data-ui="argument-check-summary"]')!.getAttribute("data-rules")).toBe("partial");
  });
  it("not_run: says the graph rules did not run and is not a result", async () => {
    srv.check = () => ({ status: 200, body: { findings: [], graphRules: "not_run", fingerprint: FP } });
    const { container } = mount();
    const pop = await open(container);
    expect(q(pop, '[data-ui="argument-check-rules"]')!.getAttribute("data-rules")).toBe("not_run");
    expect(q(pop, '[data-ui="argument-check-clean"]')).toBeNull();
    expect(q(container, '[data-ui="argument-check-summary"]')!.textContent).not.toBe("Check passed");
  });
  it("partial / not_run: the page gives its own localized reason; the server's English note (written for the agent) is not shown", async () => {
    srv.check = () => ({ status: 200, body: { findings: [], graphRules: "not_run", fingerprint: FP, note: "The graph rules did not run: the script timed out after 60 s. Treat findings as incomplete." } });
    const { container } = mount();
    const pop = await open(container);
    const rules = q(pop, '[data-ui="argument-check-rules"]')!;
    expect(rules.textContent).toContain("did not run");
    expect(pop.textContent).not.toContain("timed out after 60 s");
    expect(pop.textContent).not.toContain("Treat findings as incomplete");
  });
  it("a finding that names a card selects it on the canvas", async () => {
    srv.check = () => ({ status: 200, body: { findings: [{ severity: "error", source: "library_check", message: "argument.json: nothing uses r-width", cards: ["r-width"] }], graphRules: "ran", fingerprint: FP } });
    const { container } = mount();
    const pop = await open(container);
    fireEvent.click(ui(pop, "argument-audit-finding")[0]!);
    await waitFor(() => expect(panel(container)).not.toBeNull());
    expect(panel(container)!.getAttribute("data-ui-key")).toBe("r-width");
    expect(q(panel(container)!, '[data-ui="argument-findings"]')!.textContent).toContain("nothing uses r-width");
  });
  it("keeps the author's Audit Notes (reading.json) apart from the check's findings", async () => {
    srv.read = () => ({ status: 200, body: readOf(sharedFile(), { reading: { state: "ok", reading: { paper: { title: "T" }, audit: [{ cards: ["d-mech"], note: "The abstract departs from the body here." }] } } }) });
    srv.check = () => ({ status: 200, body: { findings: [{ severity: "warning", source: "library_check", message: "a warning from the script", cards: [] }], graphRules: "ran", fingerprint: FP } });
    const { container } = mount();
    const pop = await open(container);
    expect(ui(pop, "argument-audit-finding").map((e) => e.textContent)).toEqual(["a warning from the script"]);
    expect(ui(pop, "argument-audit-note")).toHaveLength(1);
    expect(q(pop, '[data-ui="argument-audit-notes"]')!.textContent).toContain("Audit Notes");
    // the same note is on the card that it names
    fireEvent.click(ui(pop, "argument-audit-note")[0]!);
    await waitFor(() => expect(q(panel(container)!, '[data-ui="audit-note"]')).not.toBeNull());
    expect(q(panel(container)!, '[data-ui="audit-note"]')!.textContent).toContain("departs from the body");
  });
  it("no 'audit' wording for a computed result (the check is called the check)", async () => {
    const { container } = mount();
    await open(container);
    expect(q(container, '[data-ui="argument-check-summary"]')!.textContent!.toLowerCase()).not.toContain("audit");
  });
  it("a check that could not run says so and keeps nothing stale", async () => {
    srv.check = () => ({ status: 500, body: {} });
    const { container } = mount();
    await waitFor(() => expect(q(container, '[data-ui="argument-check-summary"]')!.getAttribute("data-state")).toBe("failed"));
    fireEvent.click(q(container, '[data-ui="argument-check-summary"]')!);
    expect(q(container, '[data-ui="argument-check-failed"]')).not.toBeNull();
  });
});

describe("kind against graph", () => {
  it("lists a card nothing uses that is not an End, and a Native that is fed, in the popover and on the card", async () => {
    srv.read = () => ({ status: 200, body: readOf(withKindMismatches()) });
    const { container } = mount();
    await waitFor(() => expect(q(container, '[data-ui="argument-check-summary"]')!.getAttribute("data-state")).toBe("done"));
    fireEvent.click(q(container, '[data-ui="argument-check-summary"]')!);
    const rows = ui(container, "argument-kind-mismatch");
    expect(rows.map((r) => r.getAttribute("data-ui-key")).sort()).toEqual(["n-prior", "r-loose"]);
    fireEvent.click(byKey(container, "argument-kind-mismatch", "r-loose")!);
    await waitFor(() => expect(panel(container)).not.toBeNull());
    expect(q(panel(container)!, '[data-ui="argument-findings"]')!.textContent).toContain("its kind is not End");
  });
});

describe("editing: a draft stays until it is discarded, and Save needs a file that fits the schema", () => {
  const edit = async (c: HTMLElement, id: string) => {
    await ready(c);
    select(c, id);
    await waitFor(() => expect(panel(c)).not.toBeNull());
    fireEvent.click(q(c, '[data-ui="edit-argument"]')!);
    await waitFor(() => expect(panel(c)!.getAttribute("data-mode")).toBe("edit"));
  };
  const saveButton = (c: HTMLElement) => q(c, '[data-ui="save-argument"]') as HTMLButtonElement;

  it("Save is off until something changes, off while the schema is broken (naming the item), on again when it fits", async () => {
    const { container } = mount();
    await edit(container, "m-sim");
    expect(saveButton(container).disabled).toBe(true);
    type(field(container, "warrant"), "");
    expect(saveButton(container).disabled).toBe(true);
    const problems = q(container, '[data-ui="argument-schema-problems"]')!;
    expect(problems.textContent).toContain("Warrant: cannot be empty");
    type(field(container, "warrant"), "A new warrant.");
    expect(saveButton(container).disabled).toBe(false);
    expect(q(container, '[data-ui="argument-schema-ok"]')).not.toBeNull();
    // a Ground that states a number needs its source: Grounds item 1
    fireEvent.change(ui(container, "argument-ground-text")[0]!, { target: { value: "It is 29 pc." } });
    expect(saveButton(container).disabled).toBe(true);
    expect(q(container, '[data-ui="argument-schema-problems"]')!.textContent).toContain("Grounds item 1: states a number, so it needs a source");
    fireEvent.change(ui(container, "argument-ground-source")[0]!, { target: { value: "Sect. 3.2" } });
    expect(saveButton(container).disabled).toBe(false);
  });

  it("the draft survives closing the panel and selecting another card; leaving the page asks once", async () => {
    const { container, onExit } = mount();
    await edit(container, "m-sim");
    type(field(container, "claim"), "A changed claim.");
    expect(q(container, '[data-ui="argument-draft-count"]')!.getAttribute("data-count")).toBe("1");
    // close the panel: no question, the draft stays
    fireEvent.click(q(container, '[data-ui="close-argument-detail"]')!);
    await waitFor(() => expect(panel(container)).toBeNull());
    expect(q(container, '[data-ui="argument-leave-dialog"]')).toBeNull();
    expect(q(container, '[data-ui="argument-draft-count"]')!.getAttribute("data-count")).toBe("1");
    // another card, then back: the text is still in the draft
    select(container, "r-width");
    await waitFor(() => expect(panel(container)!.getAttribute("data-ui-key")).toBe("r-width"));
    expect(panel(container)!.getAttribute("data-mode")).toBe("read");
    select(container, "m-sim");
    await waitFor(() => expect(panel(container)!.getAttribute("data-ui-key")).toBe("m-sim"));
    expect(panel(container)!.getAttribute("data-mode")).toBe("edit");
    expect(field(container, "claim").value).toBe("A changed claim.");
    // leaving the page asks; staying keeps the draft, discarding goes
    fireEvent.click(q(container, '[data-ui="argument-return-to-library"]')!);
    await waitFor(() => expect(q(document.body, '[data-ui="argument-leave-dialog"]')).not.toBeNull());
    fireEvent.click(q(document.body, '[data-ui="keep-editing-argument"]')!);
    expect(onExit).not.toHaveBeenCalled();
    expect(field(container, "claim").value).toBe("A changed claim.");
    fireEvent.click(q(container, '[data-ui="argument-return-to-library"]')!);
    await waitFor(() => expect(q(document.body, '[data-ui="discard-argument-drafts"]')).not.toBeNull());
    fireEvent.click(q(document.body, '[data-ui="discard-argument-drafts"]')!);
    await waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
  });

  it("an opened-but-untouched form leaves without a question; 'discard draft' drops a typed one", async () => {
    const { container, onExit } = mount();
    await edit(container, "m-sim");
    fireEvent.click(q(container, '[data-ui="argument-return-to-library"]')!);
    await waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
    expect(q(document.body, '[data-ui="argument-leave-dialog"]')).toBeNull();
    type(field(container, "claim"), "typed");
    fireEvent.click(q(container, '[data-ui="discard-argument-draft"]')!);
    await waitFor(() => expect(q(container, '[data-ui="argument-draft-count"]')).toBeNull());
    expect(panel(container)!.getAttribute("data-mode")).toBe("read");
  });

  it("Save writes the whole file naming the fingerprint that was read, then the card reads again", async () => {
    const { container } = mount();
    await edit(container, "m-sim");
    type(byKey(container, "argument-field-input", "claim")!, "A changed claim.");
    fireEvent.click(saveButton(container));
    await waitFor(() => expect(srv.puts).toHaveLength(1));
    expect(srv.puts[0]!.expected_fingerprint).toBe(FP);
    expect(srv.puts[0]!.argument.arguments.find((a) => a.id === "m-sim")).toMatchObject({ claim: "A changed claim." });
    expect(srv.puts[0]!.argument.arguments).toHaveLength(6);
    await waitFor(() => expect(panel(container)!.getAttribute("data-mode")).toBe("read"));
    expect(q(container, '[data-ui="argument-draft-count"]')).toBeNull();
    expect(q(panel(container)!, '[data-ui="argument-detail-title"]')!.textContent).toBe("N-body runs follow the cluster");
    // the next write names the fingerprint the server answered with
    srv.put = () => ({ status: 200, body: { fingerprint: FP3, changed: true } });
    fireEvent.click(q(container, '[data-ui="edit-argument"]')!);
    type(byKey(container, "argument-field-input", "claim")!, "Again.");
    fireEvent.click(saveButton(container));
    await waitFor(() => expect(srv.puts).toHaveLength(2));
    expect(srv.puts[1]!.expected_fingerprint).toBe(FP2);
  });

  it("a fingerprint conflict keeps the person's text and re-applies it onto the card as it is now", async () => {
    const { container } = mount();
    await edit(container, "m-sim");
    type(field(container, "claim"), "My changed claim.");
    // somebody else changed the same card, and the file moved on
    const theirs = sharedFile();
    theirs.arguments.find((a) => a.id === "m-sim")!.title = "Their title";
    srv.put = () => ({ status: 409, body: { detail: "fingerprint mismatch", fingerprint: FP3 } });
    srv.read = () => ({ status: 200, body: readOf(theirs, { fingerprint: FP3 }) });
    fireEvent.click(saveButton(container));
    await waitFor(() => expect(q(container, '[data-ui="argument-save-conflict"]')).not.toBeNull());
    expect(field(container, "claim").value).toBe("My changed claim.");
    expect(saveButton(container).disabled).toBe(true);
    // re-apply: the file is read again, the text stays, saving works against the new version
    fireEvent.click(q(container, '[data-ui="reload-argument-graph"]')!);
    await waitFor(() => expect(q(container, '[data-ui="argument-save-conflict"]')).toBeNull());
    expect(field(container, "claim").value).toBe("My changed claim.");
    expect(saveButton(container).disabled).toBe(false);
    srv.put = () => ({ status: 200, body: { fingerprint: FP2, changed: true } });
    fireEvent.click(saveButton(container));
    await waitFor(() => expect(srv.puts).toHaveLength(2));
    expect(srv.puts[1]!.expected_fingerprint).toBe(FP3);
    expect(srv.puts[1]!.argument.arguments.find((a) => a.id === "m-sim")).toMatchObject({ claim: "My changed claim.", title: "Their title" });
  });

  it("a card changed elsewhere while its draft is open shows the conflict at once and keeps the draft", async () => {
    const { container } = mount();
    await edit(container, "m-sim");
    type(field(container, "claim"), "Mine");
    const theirs = sharedFile();
    theirs.arguments.find((a) => a.id === "m-sim")!.claim = "Theirs";
    srv.read = () => ({ status: 200, body: readOf(theirs, { fingerprint: FP3 }) });
    act(() => argumentChanged(WORK_ID));
    await waitFor(() => expect(q(container, '[data-ui="argument-save-conflict"]')).not.toBeNull());
    expect(field(container, "claim").value).toBe("Mine");
  });

  it("a Result that breaks the schema on the server (400) keeps the draft and says which item", async () => {
    const { container } = mount();
    await edit(container, "m-sim");
    type(field(container, "claim"), "x");
    srv.put = () => ({ status: 400, body: { detail: "request body is not a valid argument file", problems: [{ path: "/arguments/1/warrant", message: "is empty" }], more: 0 } });
    fireEvent.click(saveButton(container));
    await waitFor(() => expect(q(container, '[data-ui="argument-save-invalid"]')).not.toBeNull());
    expect(q(container, '[data-ui="argument-save-invalid"]')!.textContent).toContain("Warrant: cannot be empty");
    expect(field(container, "claim").value).toBe("x");
  });

  it("a new card in a Work that has a file is a Result with a fresh id; the id is not typed", async () => {
    const { container } = mount();
    await ready(container);
    fireEvent.click(q(container, '[data-ui="create-argument"]')!);
    await waitFor(() => expect(panel(container)!.getAttribute("data-ui-key")).toBe("new"));
    type(q(panel(container)!, '[data-ui="argument-title-input"]')!, "A new result");
    type(field(container, "claim"), "New claim");
    type(field(container, "warrant"), "Because");
    fireEvent.change(ui(container, "argument-ground-text")[0]!, { target: { value: "No digits" } });
    fireEvent.click(saveButton(container));
    await waitFor(() => expect(srv.puts).toHaveLength(1));
    const added = srv.puts[0]!.argument.arguments[srv.puts[0]!.argument.arguments.length - 1]!;
    expect(added.id).toMatch(/^r-[a-z0-9]{5}$/);
    await waitFor(() => expect(panel(container)!.getAttribute("data-ui-key")).toBe(added.id));
  });

  it("making another End main demotes the old main in the same write and says so before saving", async () => {
    const { container } = mount();
    await edit(container, "e-side");
    fireEvent.click(byKey(container, "argument-rank-option", "main")!);
    expect(q(container, '[data-ui="argument-demote-note"]')!.textContent).toContain("Tails widen as clusters age");
    fireEvent.click(saveButton(container));
    await waitFor(() => expect(srv.puts).toHaveLength(1));
    const ranks = Object.fromEntries(srv.puts[0]!.argument.arguments.filter((a: { id: string }) => a.id.startsWith("e-")).map((a: { id: string; rank?: string }) => [a.id, a.rank]));
    expect(ranks).toEqual({ "e-main": "secondary", "e-side": "main" });
  });
});

describe("delete and undo", () => {
  it("deletes a card with its edges in one write and can undo it onto the file the delete produced", async () => {
    const { container } = mount();
    await ready(container);
    select(container, "e-side");
    await waitFor(() => expect(panel(container)).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="delete-argument"]')!);
    await waitFor(() => expect(srv.puts).toHaveLength(1));
    expect(srv.puts[0]!.argument.arguments.some((a) => a.id === "e-side")).toBe(false);
    expect(srv.puts[0]!.argument.edges.some((e) => e.to === "e-side")).toBe(false);
    await waitFor(() => expect(q(container, '[data-ui="argument-notice-action"]')).not.toBeNull());
    srv.put = () => ({ status: 200, body: { fingerprint: FP3, changed: true } });
    fireEvent.click(q(container, '[data-ui="argument-notice-action"]')!);
    await waitFor(() => expect(srv.puts).toHaveLength(2));
    expect(srv.puts[1]!.expected_fingerprint).toBe(FP2);
    expect(srv.puts[1]!.argument.arguments.map((a) => a.id)).toEqual(sharedFile().arguments.map((a) => a.id));
    expect(srv.puts[1]!.argument.edges).toEqual(sharedFile().edges);
  });

  it("the only main End cannot be deleted: the schema refuses and nothing is sent that would break the file", async () => {
    const { container } = mount();
    await ready(container);
    select(container, "e-main");
    await waitFor(() => expect(panel(container)).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="delete-argument"]')!);
    await waitFor(() => expect(q(container, '[data-ui="argument-notice"]')).not.toBeNull());
    expect(srv.puts).toHaveLength(0);
  });
});

describe("what the file does while the view is open", () => {
  it("a change on disk (an agent wrote the file) refreshes the canvas and keeps the selection", async () => {
    const { container } = mount();
    await ready(container);
    select(container, "r-width");
    await waitFor(() => expect(panel(container)).not.toBeNull());
    const next = sharedFile();
    next.arguments.find((a) => a.id === "r-width")!.title = "A title an agent wrote";
    next.arguments.push({ ...next.arguments[1]!, id: "m-new", title: "Added by an agent" });
    next.edges.push({ from: "m-new", to: "e-side", role: "grounds" });
    srv.read = () => ({ status: 200, body: readOf(next, { fingerprint: FP3 }) });
    act(() => argumentChanged(WORK_ID));
    await waitFor(() => expect(ui(container, "argument-node")).toHaveLength(7));
    expect(panel(container)!.getAttribute("data-ui-key")).toBe("r-width");
    await waitFor(() => expect(q(panel(container)!, '[data-ui="argument-detail-title"]')!.textContent).toBe("A title an agent wrote"));
  });

  it("a failed refresh keeps the file on screen and says it may be out of date", async () => {
    const { container } = mount();
    await ready(container);
    srv.read = () => ({ status: 503, body: {} });
    act(() => argumentChanged(WORK_ID));
    await waitFor(() => expect(q(container, '[data-ui="argument-graph-refresh-failed"]')).not.toBeNull());
    expect(ui(container, "argument-node")).toHaveLength(6);
  });
});

describe("a Work with only an old-format graph", () => {
  beforeEach(() => {
    srv.read = () => ({ status: 200, body: readOf(null) });
    srv.legacy = () => ({ status: 200, body: { work_id: WORK_ID, legacy: legacyGraph() } });
  });
  it("shows it read only on the canvas, marked as the old format, with no way to edit it", async () => {
    const { container } = mount();
    await waitFor(() => expect(q(container, '[data-ui="argument-legacy-banner"]')).not.toBeNull());
    expect(q(container, '[data-ui="argument-graph-view"]')!.getAttribute("data-format")).toBe("legacy");
    expect(q(container, '[data-ui="argument-legacy-banner"]')!.textContent).toContain("Old format, read only");
    expect(q(container, '[data-ui="argument-legacy-banner"]')!.textContent).toContain("read the paper again");
    expect(ui(container, "argument-node")).toHaveLength(3);
    expect(q(container, '[data-ui="create-argument"]')).toBeNull();
    select(container, "a2");
    await waitFor(() => expect(q(container, '[data-ui="argument-detail-legacy"]')).not.toBeNull());
    expect(q(container, '[data-ui="edit-argument"]')).toBeNull();
    expect(q(container, '[data-ui="delete-argument"]')).toBeNull();
    expect(srv.requests.some((r) => r.startsWith("PUT"))).toBe(false);
  });
  it("offers 're-read this paper' as the page button of ticket 11: it asks the Copilot to start read-a-paper on this Work, with its title as data", async () => {
    const onStartSkill = vi.fn();
    const { container } = mount({ onStartSkill });
    await waitFor(() => expect(q(container, '[data-ui="argument-reread"]')).not.toBeNull());
    fireEvent.click(q(container, '[data-ui="argument-reread"]')!);
    expect(onStartSkill).toHaveBeenCalledTimes(1);
    expect(onStartSkill).toHaveBeenCalledWith("read-a-paper", [{ kind: "work", id: WORK_ID, label: WORK.title }]);
  });
  it("shows no such button where the workbench gives no way to start a skill", async () => {
    const { container } = mount();
    await waitFor(() => expect(q(container, '[data-ui="argument-legacy-banner"]')).not.toBeNull());
    expect(q(container, '[data-ui="argument-reread"]')).toBeNull();
  });
  it("publishes a legacy page to the Copilot", async () => {
    const { container, pages } = mount();
    await waitFor(() => expect(q(container, '[data-ui="argument-legacy-banner"]')).not.toBeNull());
    await waitFor(() => expect(pages[pages.length - 1]?.phase).toBe("legacy"));
  });
});

describe("the states", () => {
  it("a Work with no file and no old graph is empty, and the first card is its main End", async () => {
    srv.read = () => ({ status: 200, body: readOf(null) });
    const { container, pages } = mount();
    await waitFor(() => expect(q(container, '[data-ui="argument-graph-empty"]')).not.toBeNull());
    await waitFor(() => expect(pages[pages.length - 1]?.phase).toBe("empty"));
    fireEvent.click(q(container, '[data-ui="create-first-argument"]')!);
    await waitFor(() => expect(panel(container)!.getAttribute("data-ui-key")).toBe("new"));
    expect(q(panel(container)!, '[data-ui="argument-rank-input"]')).not.toBeNull();
    expect(byKey(container, "argument-rank-option", "main")!.getAttribute("aria-checked")).toBe("true");
  });
  it("a damaged file is an error, never an empty graph, and says the workbench will not change it", async () => {
    srv.read = () => ({ status: 500, body: { detail: "argument file is unreadable (corrupt)" } });
    const { container, pages } = mount();
    await waitFor(() => expect(q(container, '[data-ui="argument-graph-corrupt"]')).not.toBeNull());
    expect(q(container, '[data-ui="argument-graph-empty"]')).toBeNull();
    await waitFor(() => expect(pages[pages.length - 1]?.phase).toBe("corrupt"));
  });
  it("a Work with no cite key cannot have an argument file yet", async () => {
    srv.read = () => ({ status: 409, body: { detail: "work has no cite key yet" } });
    const { container } = mount();
    await waitFor(() => expect(q(container, '[data-ui="argument-graph-unusable"]')).not.toBeNull());
  });
  it("a missing Work", async () => {
    srv.read = () => ({ status: 404, body: { detail: "gone" } });
    const { container } = mount();
    await waitFor(() => expect(q(container, '[data-ui="argument-graph-not-found"]')).not.toBeNull());
  });
});

describe("the page the Copilot sees", () => {
  it("is the Work's file by fingerprint, follows the selection and a change on disk", async () => {
    const { container, pages } = mount();
    await ready(container);
    await waitFor(() => expect(pages[pages.length - 1]).toMatchObject({ phase: "ready", fingerprint: FP, selectedId: null, partial: false, counts: { arguments: 6, figures: 2, edges: 7 } }));
    select(container, "m-sim");
    await waitFor(() => expect(pages[pages.length - 1]?.selectedId).toBe("m-sim"));
    const changed = sharedFile();
    changed.arguments.find((a) => a.id === "m-sim")!.claim = "The claim an agent wrote in the meantime.";
    srv.read = () => ({ status: 200, body: readOf(changed, { fingerprint: FP3 }) });
    expect(within(container).queryByText("The claim an agent wrote in the meantime.")).toBeNull();
    act(() => argumentChanged(null));
    await waitFor(() => expect(pages[pages.length - 1]?.fingerprint).toBe(FP3));
    // the selected card's panel shows the new text, the old text is gone, and the selection is kept
    await waitFor(() => expect(within(container).queryByText("The claim an agent wrote in the meantime.")).not.toBeNull());
    expect(within(container).queryByText("Claim of N-body runs follow the cluster")).toBeNull();
    expect(pages[pages.length - 1]?.selectedId).toBe("m-sim");
  });
});
