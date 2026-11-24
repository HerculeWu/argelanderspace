/**
 * A Writer pane holding unsaved edits keeps them when the workspace itself would replace it (architecture-deepening-2
 * ticket 07): the browser's Back/Forward and the Copilot's open_doc ask the Writer's guard, by that pane's view and id, as
 * they ask a Doc pane's or a Library page's. A refusal ("keep editing") changes nothing, history included: no entry is
 * pushed or rewritten, so the entries and the position are those the browser moved to. Real workspace state + pane
 * manager + in-memory browser; the Writer's guard is scripted (`no`, `late` answered by the test, `yes`/`none`: lets go).
 */
import { describe, expect, it } from "vitest";
import { exploreBus } from "../src/lib/explore-route";
import type { LeaveOrigin, LeaveVerdict } from "../src/argelander/workspace";
import { createWorkspaceState } from "../src/argelander/panes/workspace-state";
import { manualTimers, memoryBrowser } from "./memory-browser";

const flush = async (n = 30) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
type Mode = "no" | "late" | "none";
type Pane = { id: number; view: string; size: number };

function setup(url: string, panes: Pane[], mode: Mode, activeId = 1) {
  const browser = memoryBrowser(url);
  const timers = manualTimers();
  const asks: { view: string; paneId?: number; origin: LeaveOrigin }[] = [];
  const pending: ((ok: boolean) => void)[] = [];
  const port = {
    ask: (view?: string, paneId?: number, origin: LeaveOrigin = "user"): LeaveVerdict => {
      const v = view ?? "doc";
      asks.push({ view: v, paneId, origin });
      if (v !== "write" || mode === "none") return true;
      if (mode === "no") return false;
      pending.pop()?.(false); // a newer question supersedes the open one (useLeaveDialog)
      return new Promise<boolean>((resolve) => pending.push(resolve));
    },
  };
  const x = createWorkspaceState({
    initial: { panes, activeId }, pages: () => [], browser: browser.port, timers: timers.port, leave: port,
    fetchPapers: async () => ["d1", "d2"], docStatus: async () => 200, setTweak: (async () => true) as never,
  });
  x.subscribe(() => x.rendered(x.getState()));
  x.rendered(x.getState());
  let off: (() => void) | null = null;
  const sync = () => {
    const lib = x.getState().panes.find((p) => p.view === "library");
    if (lib && !off) off = exploreBus.register({ paneId: lib.id, isExploring: () => true, explore: () => {}, exit: () => {} });
    if (!lib && off) { off(); off = null; }
  };
  x.subscribe(sync); sync();
  x.start();
  const answer = async (yes: boolean) => { pending.splice(0).forEach((resolve) => resolve(yes)); await browser.settle(); await flush(); };
  return {
    x, browser, asks, pending, answer, timers,
    views: () => x.getState().panes.map((p) => p.view),
    writerAsks: () => asks.filter((a) => a.view === "write"),
    back: async () => { browser.port.back(); await browser.settle(); await flush(); },
    forward: async () => { browser.forward(); await browser.settle(); await flush(); },
    where: () => ({ entries: [...browser.entries], index: browser.index }),
  };
}
type T = ReturnType<typeof setup>;

const libraryPane: Pane[] = [{ id: 1, view: "library", size: 1 }];
const docPane: Pane[] = [{ id: 1, view: "doc", size: 1 }];

/** Library -> d1 -> d2 -> Writer (the pane switch writes no entry). */
async function docsThenWriter(mode: Mode): Promise<T> {
  const t = setup("/", libraryPane, mode);
  await flush();
  t.x.openDoc("d1"); await flush();
  t.x.openDoc("d2"); await flush();
  expect(t.x.setActiveView("write")).toBe(true);
  await flush();
  expect(t.views()).toEqual(["write"]);
  expect(t.where()).toEqual({ entries: ["/", "/doc/d1", "/doc/d2"], index: 2 });
  t.asks.length = 0;
  return t;
}
/** exploration -> Writer (the switch pushes "/" with a record of the pane it replaced). */
async function explorationThenWriter(mode: Mode): Promise<T> {
  const t = setup("/#explore/2020A", libraryPane, mode);
  await flush();
  expect(t.x.setActiveView("write")).toBe(true);
  await flush();
  expect(t.views()).toEqual(["write"]);
  expect(t.where()).toEqual({ entries: ["/#explore/2020A", "/"], index: 1 });
  t.asks.length = 0;
  return t;
}

describe("Back to another Doc's address from a Writer pane (openDoc)", () => {
  it("keep editing: the Writer stays and the history is exactly what the browser moved to; Back again lands on the entry before", async () => {
    const t = await docsThenWriter("no");
    await t.back();
    expect(t.writerAsks()).toEqual([{ view: "write", paneId: 1, origin: "user" }]);
    expect(t.views()).toEqual(["write"]);
    expect(t.where()).toEqual({ entries: ["/", "/doc/d1", "/doc/d2"], index: 1 }); // nothing pushed, nothing rewritten
    await t.back(); // to "/": nothing there replaces the Writer pane, so nothing is asked and nothing moves but the position
    expect(t.writerAsks()).toHaveLength(1);
    expect(t.views()).toEqual(["write"]);
    expect(t.where()).toEqual({ entries: ["/", "/doc/d1", "/doc/d2"], index: 0 });
  });
  it("Forward after the refused Back is the entry it left, unchanged", async () => {
    const t = await docsThenWriter("no");
    await t.back();
    await t.forward();
    expect(t.where()).toEqual({ entries: ["/", "/doc/d1", "/doc/d2"], index: 2 });
    expect(t.views()).toEqual(["write"]);
  });
  it("a late keep editing is the same", async () => {
    const t = await docsThenWriter("late");
    await t.back();
    expect(t.views()).toEqual(["write"]);
    await t.answer(false);
    expect(t.views()).toEqual(["write"]);
    expect(t.where()).toEqual({ entries: ["/", "/doc/d1", "/doc/d2"], index: 1 });
  });
  it("discard (now or late): the Doc opens as before", async () => {
    const now = await docsThenWriter("none");
    await now.back();
    expect(now.views()).toEqual(["doc"]);
    expect(now.x.getState().currentDoc).toBe("d1");
    const late = await docsThenWriter("late");
    await late.back();
    await late.answer(true);
    expect(late.views()).toEqual(["doc"]);
    expect(late.x.getState().currentDoc).toBe("d1");
  });
  it("a late discard that arrives after the address moved on is void: nothing changes, no entry is rewritten (the Back-to-d1 question, then Back to /)", async () => {
    const t = await docsThenWriter("late");
    await t.back(); // question open for /doc/d1
    await t.back(); // the person goes on to "/" (nothing there replaces the Writer)
    expect(t.where()).toEqual({ entries: ["/", "/doc/d1", "/doc/d2"], index: 0 });
    await t.answer(true);
    expect(t.views()).toEqual(["write"]);
    expect(t.x.getState().currentDoc).toBe("d2");
    expect(t.where()).toEqual({ entries: ["/", "/doc/d1", "/doc/d2"], index: 0 });
  });
});

describe("Back to the exploration a switch to the Writer left (leaveDocPane)", () => {
  it("keep editing: the Writer stays, no entry is pushed or rewritten, a later Back to the same address asks again (nothing is remembered about the refusal)", async () => {
    const t = await explorationThenWriter("no");
    await t.back();
    expect(t.writerAsks()[0]).toEqual({ view: "write", paneId: 1, origin: "user" });
    expect(t.views()).toEqual(["write"]);
    expect(t.where()).toEqual({ entries: ["/#explore/2020A", "/"], index: 0 });
    await t.forward();
    expect(t.where()).toEqual({ entries: ["/#explore/2020A", "/"], index: 1 });
    const asked = t.writerAsks().length;
    await t.back(); // a later, separate Back to the same address
    expect(t.writerAsks().length).toBeGreaterThan(asked);
    expect(t.views()).toEqual(["write"]);
    expect(t.where()).toEqual({ entries: ["/#explore/2020A", "/"], index: 0 });
  });
  it("a late keep editing is the same; a late discard brings the Library page back", async () => {
    const no = await explorationThenWriter("late");
    await no.back();
    expect(no.views()).toEqual(["write"]);
    await no.answer(false);
    expect(no.views()).toEqual(["write"]);
    expect(no.where()).toEqual({ entries: ["/#explore/2020A", "/"], index: 0 });
    const yes = await explorationThenWriter("late");
    await yes.back();
    await yes.answer(true);
    expect(yes.views()).toEqual(["library"]);
    expect(yes.where()).toEqual({ entries: ["/#explore/2020A", "/"], index: 0 });
  });
  it("discard / no unsaved declaration: the Library page with the exploration comes back as before", async () => {
    const t = await explorationThenWriter("none");
    await t.back();
    expect(t.views()).toEqual(["library"]);
    expect(t.where()).toEqual({ entries: ["/#explore/2020A", "/"], index: 0 });
  });
  it("a late discard that arrives after a Forward moved the address on is void: the Writer stays, no exploration request", async () => {
    const t = await explorationThenWriter("late");
    await t.back(); // question open for #explore/2020A
    await t.forward(); // the person goes Forward to "/" again
    expect(t.where()).toEqual({ entries: ["/#explore/2020A", "/"], index: 1 });
    await t.answer(true);
    expect(t.views()).toEqual(["write"]);
    expect(t.where()).toEqual({ entries: ["/#explore/2020A", "/"], index: 1 });
  });
  it("go(-2) over several entries to a Doc address is refused the same way", async () => {
    const t = setup("/doc/d1", docPane, "no");
    await flush();
    t.x.setActiveView("library"); await flush();
    t.browser.editHash("/#explore/2020A"); await flush();
    t.x.setActiveView("write"); await flush();
    const before = t.where();
    t.browser.go(-2); await t.browser.settle(); await flush();
    expect(t.views()).toEqual(["write"]);
    expect(t.where()).toEqual({ entries: before.entries, index: before.index - 2 });
  });
  it("a question still open when more navigations arrive: the earlier one is void, nothing is pushed or rewritten, the last decides", async () => {
    const t = setup("/#explore/2020A", libraryPane, "late");
    await flush();
    t.browser.editHash("/#explore/2020B"); await flush();
    t.x.setActiveView("write"); await flush();
    const entries = t.where().entries;
    await t.back();
    await t.back();
    await t.back();
    expect(t.where().entries).toEqual(entries);
    await t.answer(false);
    expect(t.views()).toEqual(["write"]);
    expect(t.where().entries).toEqual(entries);
  });
});

describe("addresses the exploration bus wrote itself (not through the workspace's port)", () => {
  it("Back refused after the bus pushed another exploration address: the history is what the browser moved to", async () => {
    const t = setup("/#explore/2020A", [{ id: 1, view: "library", size: 1 }, { id: 2, view: "write", size: 1 }], "no");
    await flush();
    t.browser.port.push("/#explore/2020B"); // the bus's own pushState
    t.x.select(2);
    t.x.close(1); await flush();
    const entries = t.where().entries;
    await t.back();
    expect(t.views()).toEqual(["write"]);
    expect(t.where()).toEqual({ entries, index: entries.length - 2 });
  });
  it("the same with the bus's exit entry ('/') and a late keep editing", async () => {
    const t = setup("/#explore/2020A", [{ id: 1, view: "library", size: 1 }, { id: 2, view: "write", size: 1 }], "late");
    await flush();
    t.browser.port.push("/#explore/2020B");
    t.x.select(2);
    t.x.close(1); await flush();
    t.browser.port.push("/");
    const entries = t.where().entries;
    await t.back();
    await t.answer(false);
    expect(t.views()).toEqual(["write"]);
    expect(t.where()).toEqual({ entries, index: entries.length - 2 });
  });
});

describe("the Copilot's open_doc with a Writer pane that would be replaced", () => {
  const run = async (mode: Mode) => {
    const t = setup("/", [{ id: 1, view: "write", size: 1 }], mode);
    await flush();
    t.asks.length = 0;
    const out = await t.x.runWorkspaceAction({ action: "open_doc", docId: "d1" } as never);
    return { ...t, out };
  };
  it("unsaved edits: leave_blocked, asked as the agent (the guard shows no dialog), the Writer and the history stay", async () => {
    const t = await run("no");
    expect(t.out).toEqual({ ok: false, detail: "leave_blocked" });
    expect(t.writerAsks()).toEqual([{ view: "write", paneId: 1, origin: "agent" }]);
    expect(t.views()).toEqual(["write"]);
    expect(t.where()).toEqual({ entries: ["/"], index: 0 });
  });
  it("nothing unsaved: the Doc opens as before", async () => {
    const t = await run("none");
    expect(t.out).toEqual({ ok: true });
    expect(t.views()).toEqual(["doc"]);
  });
});
