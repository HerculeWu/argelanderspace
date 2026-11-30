/**
 * The argument library mode inside the Library page (ticket 09, fix round): a request made while the mode is open (a hash
 * edit, Back, a research-page jump to a card) drives what is shown; a bad or unknown key is the overview and the address says
 * so; entering and leaving write the history entries the route says; the route is `createHashRoute` with an optional key.
 */
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n";
import i18n from "../src/i18n";
import { type Workspace, WorkspaceProvider } from "../src/argelander/workspace";
import { createHashRoute } from "../src/lib/hash-route";
import { argumentLibraryBus, parseArgumentLibraryHash } from "../src/lib/argument-library-route";
import { LibraryView } from "../src/library/LibraryView";
import type { LibraryData } from "../src/library/types";

vi.mock("../src/api/ws", async () => (await import("./fake-ws")).wsModule());
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const PAYLOAD: LibraryData = { project: { name: "T" }, refs: [], tags: [], graph: { nodes: [], links: [] } };
const WORKSPACE: Workspace = { papers: [], currentDoc: null, setCurrentDoc: () => {}, openDoc: vi.fn(), pendingAnchor: null, clearPendingAnchor: () => {}, docDeleted: () => {}, tweaks: { theme: "dark", accent: "azure", density: "regular", labels: true } };

const member = (key: string) => ({ key, dir: key, label: key.toUpperCase(), year: 2020, workId: `w-${key}`, title: key, workState: "found", inLibrary: true });
const READ = {
  ok: true,
  status: "ok",
  linkList: { state: "ok", fingerprint: "fp1" },
  members: [member("a"), member("b")],
  links: [],
  notes: [],
  library: { state: "current", fingerprint: "x" },
  stats: { members: 2, inLibrary: 2, leftOut: 0, links: 1, notes: 0, cards: 2, edges: 1, crossEdges: 1 },
  shorts: [],
  writing: [],
};
const card = (id: string, paper: string) => ({ id, paper, kind: "end", title: `T ${id}`, claim: "c", grounds: [{ text: "g" }], warrant: "", backing: "", qualifier: "", rebuttal: "", references: [], audit: [] });
const GRAPH = {
  ok: true,
  status: "ok",
  state: "ok",
  fingerprint: "lj",
  version: 1,
  papers: [{ key: "a", label: "A", year: 2020, title: "paper a" }, { key: "b", label: "B", year: 2021, title: "paper b" }],
  cards: [card("a:e", "a"), card("b:e", "b")],
  edges: [],
  skipped: 0,
};

beforeEach(() => {
  void i18n.changeLanguage("zh-CN");
  vi.stubGlobal("ResizeObserver", RO);
  window.history.replaceState(null, "", "/");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/library") return new Response(JSON.stringify(PAYLOAD), { status: 200 });
      if (url === "/api/argument-library") return new Response(JSON.stringify(READ), { status: 200 });
      if (url === "/api/argument-library/graph") return new Response(JSON.stringify(GRAPH), { status: 200 });
      return new Response("{}", { status: 404 });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const mount = () =>
  render(
    <WorkspaceProvider value={WORKSPACE}>
      <LibraryView />
    </WorkspaceProvider>
  );
const open = (c: HTMLElement) => c.querySelector('[data-ui="argument-library-view"]');
const card_ = (c: HTMLElement) => c.querySelector('[data-ui="argument-library-card"]')?.getAttribute("data-ui-key") ?? null;
const paperOpen = (c: HTMLElement) => c.querySelector('[data-ui="library-all-papers"]') !== null;

describe("the route (createHashRoute with an optional key)", () => {
  const route = createHashRoute("argument-library", { optionalKey: true });
  it("names the mode with or without a key; a key that does not decode is the overview; another mode's hash is no match", () => {
    expect(route.match("#argument-library")).toEqual({ id: null });
    expect(route.match("#argument-library/Pang2023")).toEqual({ id: "Pang2023" });
    expect(route.match("#argument-library/a%2Fb")).toEqual({ id: "a/b" });
    expect(route.match("#argument-library/%E0%A4%A")).toEqual({ id: null });
    expect(route.match("#argument/x")).toBeNull();
    expect(route.match("#argument-library/a/b")).toBeNull();
    expect(parseArgumentLibraryHash("#argument-library/x")).toEqual({ key: "x" });
    expect(route.url(null)).toBe("/#argument-library");
    expect(route.url("a/b")).toBe("/#argument-library/a%2Fb");
  });
  it("the older routes still need their id", () => {
    const argument = createHashRoute("argument");
    expect(argument.parse("#argument")).toBeNull();
    expect(argument.parse("#argument/w1")).toBe("w1");
  });
});

describe("requests to a Library page", () => {
  it("a hash-driven request opens the paper; another one, while it is open, opens the other paper (Back, a hand edit)", async () => {
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('[data-ui="library-view"]')).not.toBeNull());
    window.history.replaceState(null, "", "/#argument-library/a");
    argumentLibraryBus.request("a");
    await waitFor(() => expect(paperOpen(container)).toBe(true));
    await waitFor(() => expect(container.querySelector('[data-ui="argument-library-member"][data-ui-key="a"]')?.className ?? "").toContain("sel"));
    window.history.replaceState(null, "", "/#argument-library/b");
    argumentLibraryBus.request("b");
    await waitFor(() => expect(container.querySelector('[data-ui="argument-library-member"][data-ui-key="b"]')?.className ?? "").toContain("sel"));
    window.history.replaceState(null, "", "/#argument-library");
    argumentLibraryBus.request(null);
    await waitFor(() => expect(paperOpen(container)).toBe(false));
    expect(open(container)).not.toBeNull();
  });

  it("a jump to a card (the research page) selects it, and the same jump again selects it again after the panel was closed", async () => {
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('[data-ui="library-view"]')).not.toBeNull());
    argumentLibraryBus.request("a", { push: true, card: "a:e" });
    await waitFor(() => expect(card_(container)).toBe("a:e"));
    expect(window.location.hash).toBe("#argument-library/a");
    fireEvent.click(container.querySelector('[data-ui="close-argument-library-card"]')!);
    await waitFor(() => expect(card_(container)).toBeNull());
    argumentLibraryBus.request("a", { push: true, card: "a:e" });
    await waitFor(() => expect(card_(container)).toBe("a:e"));
    argumentLibraryBus.request("b", { push: true, card: "b:e" });
    await waitFor(() => expect(card_(container)).toBe("b:e"));
    expect(window.location.hash).toBe("#argument-library/b");
  });

  it("a key that is not a member, or does not decode, is the overview and the address is made so", async () => {
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('[data-ui="library-view"]')).not.toBeNull());
    window.history.replaceState(null, "", "/#argument-library/nope");
    argumentLibraryBus.request("nope");
    await waitFor(() => expect(window.location.hash).toBe("#argument-library"));
    await waitFor(() => expect(container.querySelectorAll('[data-ui="argument-library-node"]').length).toBe(2));
    window.history.replaceState(null, "", "/#argument-library/%E0%A4%A");
    const parsed = parseArgumentLibraryHash(window.location.hash);
    expect(parsed).toEqual({ key: null });
    argumentLibraryBus.request(parsed!.key);
    await waitFor(() => expect(window.location.hash).toBe("#argument-library"));
  });

  it("entering from the overview, Back returns to the overview", async () => {
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('[data-ui="library-view"]')).not.toBeNull());
    window.history.replaceState(null, "", "/#argument-library");
    argumentLibraryBus.request(null);
    await waitFor(() => expect(container.querySelectorAll('[data-ui="argument-library-node"]').length).toBe(2));
    fireEvent.click(container.querySelector('[data-ui="argument-library-member"][data-ui-key="a"] .side-ref')!);
    await waitFor(() => expect(window.location.hash).toBe("#argument-library/a"));
    window.history.back();
    await waitFor(() => expect(window.location.hash).toBe("#argument-library"));
  });
});
