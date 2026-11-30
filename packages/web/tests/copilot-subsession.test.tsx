/**
 * A sub-session in the Copilot panel (sci-skills-alignment ticket 10): its block in the conversation, the states it shows,
 * the steps read when it is opened, the report, and a card of its own waiting inside it. The real Copilot component
 * against a scripted HTTP API. Layout is not proven here (happy-dom): the real browser is.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useLayoutEffect } from "react";
import type { ConversationSnapshot, CopilotConfirmation, CopilotMessage, CopilotProvider, PageContext, SubsessionSummary, SubsessionTranscript, WsCopilotEvent } from "@argelanderspace/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Copilot } from "../src/copilot/Copilot";
import { SubsessionBlock } from "../src/copilot/Subsession";
import i18n from "../src/i18n";

const callbacks = vi.hoisted(() => ({ subscription: null as null | { event: (event: WsCopilotEvent) => void; ready: () => void; connection: (value: boolean) => void } }));
vi.mock("../src/api/ws", () => ({ onPlanChanged: () => () => undefined, subscribeCopilot: (subscription: NonNullable<typeof callbacks.subscription>) => { callbacks.subscription = subscription; queueMicrotask(subscription.ready); return () => { callbacks.subscription = null; }; } }));
const ID = "00000000-0000-4000-8000-000000000002";
const RUN = "00000000-0000-4000-8000-0000000000aa";
const SUB = "00000000-0000-4000-8000-0000000000bb";
const CARD = "00000000-0000-4000-8000-0000000000cc";
const context: PageContext = { version: 1, viewId: "00000000-0000-4000-8000-000000000001", paneId: 1, revision: 1, view: "doc", status: "unavailable", otherPanes: [], plan: null };
const conversation = (status: "waiting-for-user" | "completed" | "running" | "interrupted") => ({ version: 1 as const, id: ID, sessionId: "00000000-0000-4000-8000-000000000003", title: "Test conversation", createdAt: "2026-10-02", updatedAt: "2026-10-02", model: { provider: "openai", model: "test", thinking: null }, run: { id: RUN, status, error: null } });
const summary = (over: Partial<SubsessionSummary> = {}): SubsessionSummary => ({ version: 1, id: SUB, conversationId: ID, toolCallId: "call_sub", runId: RUN, status: "completed", brief: "Read paper A and report its claim.\n\nFiles named in the brief (paths only; read them yourself):\n- papers/a.md", report: "The claim of A is **X**.", startedAt: "2026-11-28T10:00:00.000Z", endedAt: "2026-11-28T10:01:00.000Z", steps: 2, ...over });
const messages = (): CopilotMessage[] => [
  { id: "u1", role: "user", text: "Read the papers", context: { contextId: "c1", view: "doc", status: "unavailable", revision: 1, objects: [] } },
  { id: "a1", role: "assistant", text: "Reading.", operations: [{ id: "call_sub", tool: "subsession", action: "run", status: "ok" }] },
];
const transcript = (over: Partial<SubsessionTranscript> = {}): SubsessionTranscript => ({ ...summary(), messages: [
  { id: "s1", role: "assistant", text: "", operations: [{ id: `sub:${SUB}:c1`, tool: "plan", action: "read", status: "ok" }] },
  { id: "s2", role: "assistant", text: "The claim of A is **X**." },
], ...over });
const card = (over: object = {}): CopilotConfirmation => ({ id: CARD, runId: RUN, toolCallId: `sub:${SUB}:c9`, subsession: SUB, action: "delete_plan", object: { kind: "plan", id: "p_0000000a", planId: "p_0000000a" }, label: "Alpha", planName: "Alpha", impact: { tasks: 3, openTasks: 2 }, baseRev: 7, objectDigest: "d".repeat(64), ...over } as CopilotConfirmation);
const snap = (extra: Partial<ConversationSnapshot> = {}): ConversationSnapshot => ({ version: 1, conversation: conversation("completed"), messages: messages(), confirmations: [], subsessions: [summary()], stream: "", eventCursor: { instanceId: "00000000-0000-4000-8000-000000000004", seq: 1 }, ...extra });
const provider: CopilotProvider = { id: "openai", name: "OpenAI", method: "api_key", credential: { configured: true, stored: true, source: "stored" }, catalogStatus: "ready", models: [{ id: "test", name: "Test", baseUrl: "https://example.invalid", contextWindow: 10000, maxTokens: 1000, tools: true, image: false, thinkingLevels: ["off", "low", "high"], capabilitiesKnown: true, defaultThinking: "high", defaultThinkingValid: true }] };
let fetchMock: ReturnType<typeof vi.fn>;
let current: ConversationSnapshot;
let record: SubsessionTranscript | null;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const calls = (part: string) => fetchMock.mock.calls.filter(([url]) => String(url).includes(part));
const memory = new Map<string, string>();
beforeEach(async () => {
  await i18n.changeLanguage("en"); callbacks.subscription = null; memory.clear(); record = transcript();
  vi.stubGlobal("localStorage", { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => { memory.set(key, value); }, removeItem: (key: string) => { memory.delete(key); } });
  current = snap();
  fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith("/providers")) return json({ version: 1, providers: [provider] });
    if (url.endsWith("/conversations")) return options?.method === "POST" ? json(current, 201) : json({ version: 1, conversations: [current.conversation], unreadable: [] });
    if (url.includes("/subsessions/")) return record ? json(record) : json({ code: "not_found" }, 404);
    if (url.includes("/confirmations/")) return json({ status: "declined" });
    if (url.includes("/views/")) return json({ saved: true });
    return json(current);
  }); vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const open = async () => { const view = render(<Copilot open context={context} onClose={vi.fn()} />); await screen.findByText("Copilot"); await waitFor(() => expect(ui("copilot-subsession")).not.toBeNull()); return view; };
const ui = (name: string) => document.querySelector(`[data-ui="${name}"]`) as HTMLElement | null;

test("the call is one collapsed block: sub-session, its state and its steps; nothing is read until it is opened", async () => {
  await open();
  const block = ui("copilot-subsession") as HTMLDetailsElement;
  expect(block.getAttribute("data-ui-key")).toBe("call_sub");
  expect(block.getAttribute("data-status")).toBe("completed");
  expect(block.open).toBe(false);
  expect(ui("copilot-subsession-title")?.textContent).toBe("Sub-session");
  expect(ui("copilot-subsession-status")?.textContent).toBe("Done");
  expect(ui("copilot-subsession-steps")?.textContent).toBe("2 steps");
  expect(calls("/subsessions/")).toHaveLength(0);
  // it is not also a plain operation row
  expect(document.querySelectorAll('[data-ui="copilot-operation"]')).toHaveLength(0);
});

test("opened, it shows the brief, the steps with their operation records and the report that went back", async () => {
  await open();
  fireEvent.click(ui("copilot-subsession")!.querySelector("summary")!);
  await waitFor(() => expect(ui("copilot-subsession-step")).not.toBeNull());
  expect(String((calls("/subsessions/")[0] as [string])[0])).toBe(`/api/copilot/conversations/${ID}/subsessions/${SUB}`);
  expect(ui("copilot-subsession-brief")?.textContent).toContain("Read paper A and report its claim.");
  expect(ui("copilot-subsession-brief")?.textContent).toContain("papers/a.md");
  const steps = document.querySelectorAll('[data-ui="copilot-subsession-step"]');
  expect(steps).toHaveLength(2);
  expect(steps[0]?.querySelector('[data-ui="copilot-operation-item"]')?.getAttribute("data-status")).toBe("ok");
  const report = ui("copilot-subsession-report") as HTMLElement;
  expect(report.querySelector("strong")?.textContent).toBe("X");
  expect(report.textContent).toContain("Report");
});

test("each state has its own words: running, stopped, failed with its reason, interrupted by a restart, and cut off at the output limit", async () => {
  for (const [status, label] of [["running", "Running"], ["stopped", "Stopped"], ["failed", "Failed"], ["interrupted", "Interrupted"], ["truncated", "Cut off"]] as const) {
    cleanup();
    current = snap({ subsessions: [summary({ status, ...(status === "failed" ? { error: "capacity" } : {}), ...(status === "running" ? { report: undefined } : {}) })] });
    await open();
    expect(ui("copilot-subsession")?.getAttribute("data-status")).toBe(status);
    expect(ui("copilot-subsession-status")?.textContent).toBe(label);
    if (status === "failed" || status === "interrupted" || status === "truncated") {
      fireEvent.click(ui("copilot-subsession")!.querySelector("summary")!);
      await waitFor(() => expect(ui(status === "failed" ? "copilot-subsession-failure" : `copilot-subsession-${status}`)).not.toBeNull());
    }
    // a cut-off report is never presented as the finished one: its heading is what it had written last
    if (status === "truncated") expect(ui("copilot-subsession-report")?.querySelector("h4")?.textContent).toBe("What it had written last");
  }
});

test("a card of the sub-session waits inside its block, which opens by itself and says it waits for the user; the card says where it comes from and is shown once", async () => {
  record = transcript({ status: "running", messages: [{ id: "s1", role: "assistant", text: "", operations: [{ id: `sub:${SUB}:c9`, tool: "plan", action: "delete_plan", status: "confirmation_required" }] }] });
  current = snap({ conversation: conversation("waiting-for-user"), subsessions: [summary({ status: "running", report: undefined, steps: 1 })], confirmations: [card()] });
  await open();
  const block = ui("copilot-subsession") as HTMLDetailsElement;
  await waitFor(() => expect(block.open).toBe(true));
  expect(ui("copilot-subsession-status")?.textContent).toBe("Waiting for you");
  expect(block.getAttribute("data-status")).toBe("waiting-for-user");
  await waitFor(() => expect(document.querySelectorAll('[data-ui="copilot-confirmation"]')).toHaveLength(1));
  const shown = ui("copilot-confirmation") as HTMLElement;
  expect(block.contains(shown)).toBe(true);
  expect(shown.querySelector('[data-ui="copilot-confirmation-subsession"]')?.textContent).toBe("From the sub-session");
  // the user answers it as any card: the click posts the card's own action, object and version
  fireEvent.click(ui("copilot-confirmation-cancel")!);
  await waitFor(() => expect(calls("/confirmations/")).toHaveLength(1));
  expect(JSON.parse(String((calls("/confirmations/")[0] as [string, RequestInit])[1].body))).toMatchObject({ decision: "decline", action: "delete_plan", objectId: "p_0000000a", baseRev: 7 });
});

test("a call that never started a sub-session (refused) stays an ordinary operation row", async () => {
  current = snap({ subsessions: [], messages: [messages()[0] as CopilotMessage, { id: "a1", role: "assistant", text: "", operations: [{ id: "call_sub", tool: "subsession", action: "run", status: "rejected" }] }] });
  render(<Copilot open context={context} onClose={vi.fn()} />);
  await waitFor(() => expect(ui("copilot-operation")).not.toBeNull());
  expect(ui("copilot-subsession")).toBeNull();
  expect(ui("copilot-operation")?.textContent).toContain("Sub-session");
});

test("the block speaks the interface language", async () => {
  await i18n.changeLanguage("zh-CN");
  await open();
  expect(ui("copilot-subsession-title")?.textContent).toBe("子会话");
  expect(ui("copilot-subsession-status")?.textContent).toBe("已完成");
  expect(ui("copilot-subsession-steps")?.textContent).toBe("2 步");
});

const deliver = (event: Partial<WsCopilotEvent> & { eventCursor: WsCopilotEvent["eventCursor"]; kind: WsCopilotEvent["kind"] }) => act(() => callbacks.subscription!.event({ type: "copilot.event", conversationId: ID, runId: RUN, ...event } as WsCopilotEvent));
const runningWith = (extra: Partial<ConversationSnapshot> = {}, over: Partial<SubsessionSummary> = {}) => snap({ conversation: conversation("running"), subsessions: [summary({ status: "running", report: undefined, steps: 1, rev: 2, ...over })], ...extra });
const cursor = (seq: number) => ({ instanceId: "00000000-0000-4000-8000-000000000004", seq });

test("the steps are read again when the sub-session changes, never for what the conversation streams", async () => {
  current = runningWith();
  await open();
  fireEvent.click(ui("copilot-subsession")!.querySelector("summary")!);
  await waitFor(() => expect(calls("/subsessions/")).toHaveLength(1));
  // forty tokens of the main conversation's own reply: a stream event each, the cursor moving every time
  for (let n = 2; n < 42; n++) deliver({ eventCursor: cursor(n), kind: "stream", text: `token ${n}`, live: null });
  await screen.findByText("token 41");
  expect(calls("/subsessions/")).toHaveLength(1);
  // a change of the sub-session itself (one more message saved) reads it once
  current = runningWith({}, { rev: 3, steps: 2 });
  deliver({ eventCursor: cursor(42), kind: "changed" });
  await waitFor(() => expect(calls("/subsessions/")).toHaveLength(2));
  // and a changed event that leaves it as it was reads nothing
  deliver({ eventCursor: cursor(43), kind: "changed" });
  await waitFor(() => expect(calls("/conversations/")).not.toHaveLength(0));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(calls("/subsessions/")).toHaveLength(2);
});

test("a card opens the block once; folded by hand it stays folded until the next new card, which opens it again", async () => {
  current = runningWith({ conversation: conversation("waiting-for-user"), confirmations: [card()] });
  await open();
  const block = ui("copilot-subsession") as HTMLDetailsElement;
  await waitFor(() => expect(block.open).toBe(true));
  fireEvent.click(block.querySelector("summary")!);
  await waitFor(() => expect(block.open).toBe(false));
  // the conversation changes while the same card waits: the fold is the user's and stays
  current = runningWith({ conversation: conversation("waiting-for-user"), confirmations: [card()] }, { rev: 3 });
  deliver({ eventCursor: cursor(2), kind: "changed" });
  await waitFor(() => expect(calls("/conversations/").length).toBeGreaterThan(0));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(block.open).toBe(false);
  // the card is answered and gone: still the user's fold
  current = runningWith({}, { rev: 4 });
  deliver({ eventCursor: cursor(3), kind: "changed" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(block.open).toBe(false);
  // a second, new card opens it once more
  current = runningWith({ conversation: conversation("waiting-for-user"), confirmations: [card({ id: "00000000-0000-4000-8000-0000000000dd", toolCallId: `sub:${SUB}:c10` })] }, { rev: 5 });
  deliver({ eventCursor: cursor(4), kind: "changed" });
  await waitFor(() => expect(block.open).toBe(true));
});

test("a fold the user makes in the very frame the card shows is not put back", async () => {
  const waitingCard = card();
  const Probe = ({ cards }: { cards: CopilotConfirmation[] }) => {
    // after the block's own commit (it comes first in the tree): the user's click lands before any passive effect
    useLayoutEffect(() => { if (cards.length > 0) document.querySelector<HTMLElement>('[data-ui="copilot-subsession"] summary')?.click(); }, [cards.length]);
    return null;
  };
  const props = { conversationId: ID, summary: summary({ status: "running", report: undefined, steps: 1 }), operation: { id: "call_sub", tool: "subsession", action: "run", status: "ok" as const }, renderOperations: () => null, renderConfirmation: () => <span />, errorCopy: () => "" };
  const view = render(<><SubsessionBlock {...props} confirmations={[]} /><Probe cards={[]} /></>);
  const block = ui("copilot-subsession") as HTMLDetailsElement;
  expect(block.open).toBe(false);
  view.rerender(<><SubsessionBlock {...props} confirmations={[waitingCard]} /><Probe cards={[waitingCard]} /></>);
  // opened by the card, then folded by the click that landed in the same frame
  await waitFor(() => expect(block.open).toBe(false));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(block.open).toBe(false);
});

const blockProps = (onGrow: () => void) => ({ conversationId: ID, summary: summary({ status: "running", report: undefined, steps: 1 }), operation: { id: "call_sub", tool: "subsession", action: "run", status: "ok" as const }, renderOperations: () => null, renderConfirmation: () => <span />, errorCopy: () => "", onGrow });

test("the reader opening the block by hand is not told of growth, even with a card waiting in it", async () => {
  const onGrow = vi.fn();
  render(<SubsessionBlock {...blockProps(onGrow)} confirmations={[card()]} />);
  const block = ui("copilot-subsession") as HTMLDetailsElement;
  // opened by the card: that is growth, once its steps are read
  await waitFor(() => expect(block.open).toBe(true));
  await waitFor(() => expect(calls("/subsessions/")).toHaveLength(1));
  await waitFor(() => expect(onGrow).toHaveBeenCalled());
  fireEvent.click(block.querySelector("summary")!);
  await waitFor(() => expect(block.open).toBe(false));
  onGrow.mockClear();
  const reads = calls("/subsessions/").length;
  // unfolded by hand while the card still waits: the steps are read again, and none of it is growth to follow
  fireEvent.click(block.querySelector("summary")!);
  await waitFor(() => expect(block.open).toBe(true));
  await waitFor(() => expect(calls("/subsessions/").length).toBeGreaterThan(reads));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(onGrow).not.toHaveBeenCalled();
});

test("a failed read after the reader's own unfold does not swallow the next real growth", async () => {
  const onGrow = vi.fn();
  const props = blockProps(onGrow);
  const view = render(<SubsessionBlock {...props} confirmations={[]} />);
  const block = ui("copilot-subsession") as HTMLDetailsElement;
  record = null; // the read fails
  fireEvent.click(block.querySelector("summary")!);
  await waitFor(() => expect(ui("copilot-subsession-unavailable")).not.toBeNull());
  expect(onGrow).not.toHaveBeenCalled();
  // the steps can be read now, and the sub-session has changed: that is growth
  record = transcript({ status: "running" });
  view.rerender(<SubsessionBlock {...props} summary={summary({ status: "running", report: undefined, steps: 2, rev: 5 })} confirmations={[]} />);
  await waitFor(() => expect(ui("copilot-subsession-step")).not.toBeNull());
  await waitFor(() => expect(onGrow).toHaveBeenCalledTimes(1));
});

test("a card that arrives while the reader is at the bottom is scrolled into view; while the reader is above, a notice says there is new content and nothing moves", async () => {
  current = snap();
  await open();
  const pane = document.querySelector('[data-ui="copilot-messages"]') as HTMLDivElement;
  Object.defineProperties(pane, { scrollHeight: { configurable: true, value: 1000 }, clientHeight: { configurable: true, value: 300 } });
  const arrive = (seq: number) => {
    record = transcript({ status: "running", messages: [{ id: "s1", role: "assistant", text: "", operations: [{ id: `sub:${SUB}:c${seq}`, tool: "plan", action: "delete_plan", status: "confirmation_required" }] }] });
    current = runningWith({ conversation: conversation("waiting-for-user"), confirmations: [card({ id: `00000000-0000-4000-8000-0000000000${seq}0`.slice(0, 36), toolCallId: `sub:${SUB}:c${seq}` })] });
    deliver({ eventCursor: cursor(seq), kind: "changed" });
  };
  // at the bottom: it follows (the block opened by itself, its steps read, none of it a new message)
  pane.scrollTop = 700; fireEvent.scroll(pane);
  arrive(2);
  await waitFor(() => expect((ui("copilot-subsession") as HTMLDetailsElement).open).toBe(true));
  await waitFor(() => expect(ui("copilot-subsession-step")).not.toBeNull());
  expect(pane.scrollTop).toBe(1000);
  expect(ui("copilot-new-content")).toBeNull();
  // above: it stays where it is and says so
  fireEvent.click(ui("copilot-confirmation-cancel")!);
  current = snap();
  deliver({ eventCursor: cursor(3), kind: "changed" });
  await waitFor(() => expect(ui("copilot-confirmation")).toBeNull());
  pane.scrollTop = 100; fireEvent.scroll(pane);
  arrive(4);
  await waitFor(() => expect(ui("copilot-new-content")).not.toBeNull());
  expect(pane.scrollTop).toBe(100);
});

test("a task delete of a sub-session is offered in the panel with its undo while the block is folded", async () => {
  const until = new Date(Date.now() + 6000).toISOString();
  current = snap({ subsessionUndo: [{ id: `sub:${SUB}:call_del`, tool: "plan", action: "delete_task", status: "ok", label: "Temporary", undo: { until } }] });
  await open();
  await waitFor(() => expect(ui("copilot-undo")).not.toBeNull());
  expect((ui("copilot-subsession") as HTMLDetailsElement).open).toBe(false);
  expect(ui("copilot-undo")?.textContent).toContain("Temporary");
  fireEvent.click(ui("copilot-undo-delete")!);
  await waitFor(() => expect(calls("/operations/").some(([url]) => String(url).includes(encodeURIComponent(`sub:${SUB}:call_del`)) || String(url).includes(`sub:${SUB}:call_del`))).toBe(true));
});

test("a sub-session's earlier task delete and the conversation's later one both keep an undo, each reaching its own delete, the newer one last", async () => {
  const now = Date.now();
  const iso = (offset: number) => new Date(now + offset).toISOString();
  current = snap({
    messages: [...messages(), { id: "a2", role: "assistant", text: "Deleted.", operations: [{ id: "call_main_del", tool: "plan", action: "delete_task", status: "ok", label: "Main task", undo: { until: iso(5000), startedAt: iso(-1000) } }] }],
    subsessionUndo: [{ id: `sub:${SUB}:call_del`, tool: "plan", action: "delete_task", status: "ok", label: "Sub task", undo: { until: iso(3000), startedAt: iso(-3000) } }],
  });
  await open();
  await waitFor(() => expect(document.querySelectorAll('[data-ui="copilot-undo"]')).toHaveLength(2));
  const bars = [...document.querySelectorAll('[data-ui="copilot-undo"]')];
  expect(bars[0]?.textContent).toContain("Sub task");
  expect(bars[1]?.textContent).toContain("Main task");
  fireEvent.click(bars[1]!.querySelector('[data-ui="copilot-undo-delete"]')!);
  await waitFor(() => expect(calls("/operations/").some(([url]) => String(url).includes("call_main_del"))).toBe(true));
  expect(calls("/operations/").some(([url]) => String(url).includes("call_del/"))).toBe(false);
  await waitFor(() => expect(document.querySelectorAll('[data-ui="copilot-undo"]')).toHaveLength(1));
  fireEvent.click(document.querySelector('[data-ui="copilot-undo-delete"]')!);
  await waitFor(() => expect(calls("/operations/").some(([url]) => String(url).includes(`sub:${SUB}:call_del`) || String(url).includes(encodeURIComponent(`sub:${SUB}:call_del`)))).toBe(true));
});

test("how it ended is said in the interface language; the record's words are the sub-session's own text, never a sentence of the server's", async () => {
  const text = "Read half of paper A: the claim looks like X.";
  for (const [language, status, note, heading] of [
    ["en", "stopped", "You stopped it before it finished.", "What it had written last"],
    ["zh-CN", "stopped", "你停止了它，它没有做完。", "它最后写下的文字"],
    ["en", "interrupted", "The service ended while it ran, so its result is unknown. It was not run again.", "What it had written last"],
  ] as const) {
    cleanup();
    await i18n.changeLanguage(language);
    current = snap({ subsessions: [summary({ status, report: text, paths: ["papers/a.md"], brief: "Read paper A." })] });
    record = transcript({ status, messages: [{ id: "s1", role: "assistant", text }] });
    await open();
    fireEvent.click(ui("copilot-subsession")!.querySelector("summary")!);
    await waitFor(() => expect(ui("copilot-subsession-report")).not.toBeNull());
    const report = ui("copilot-subsession-report") as HTMLElement;
    expect(report.textContent).toContain(note);
    expect(report.querySelector("h4")?.textContent).toBe(heading);
    expect(report.textContent).toContain(text);
    // shown once: the last step is the text, not repeated in the steps
    expect(ui("copilot-subsession-process")?.textContent).not.toContain(text);
    expect(ui("copilot-subsession-body")?.textContent).not.toMatch(/The user stopped|The service ended while the sub-session ran|Files named in the brief \(paths only/);
    expect(ui("copilot-subsession-paths")?.textContent).toContain("papers/a.md");
  }
  await i18n.changeLanguage("en");
});

test("a stopped sub-session that wrote nothing says so; a finished one without a report says that, not a sentence of the server's", async () => {
  current = snap({ subsessions: [summary({ status: "stopped", report: undefined })] });
  record = transcript({ status: "stopped", messages: [] });
  await open();
  fireEvent.click(ui("copilot-subsession")!.querySelector("summary")!);
  await waitFor(() => expect(ui("copilot-subsession-no-report")?.textContent).toBe("It had written nothing."));
  cleanup();
  current = snap({ subsessions: [summary({ status: "completed", report: undefined })] });
  await open();
  fireEvent.click(ui("copilot-subsession")!.querySelector("summary")!);
  await waitFor(() => expect(ui("copilot-subsession-no-report")?.textContent).toBe("It finished without writing a report."));
});

test("a file-tool card of the sub-session says its 'allow this session' reaches the whole Copilot session, the main conversation's later runs included", async () => {
  const command = { id: CARD, runId: RUN, toolCallId: `sub:${SUB}:call_cmd`, subsession: SUB, baseRev: 0, action: "run_command", object: { kind: "command", id: `sub:${SUB}:call_cmd` }, shell: "bash", command: "ls", cwd: "~/project" } as unknown as CopilotConfirmation;
  record = transcript({ status: "running", messages: [{ id: "s1", role: "assistant", text: "", operations: [{ id: `sub:${SUB}:call_cmd`, tool: "bash", action: "command", status: "confirmation_required", fileTool: { kind: "command", target: "ls", command: "ls", cwd: "~/project", shell: "bash" } }] }] });
  current = runningWith({ conversation: conversation("waiting-for-user"), confirmations: [command] });
  await open();
  await waitFor(() => expect(ui("copilot-confirmation-allow-session")).not.toBeNull());
  expect(ui("copilot-confirmation-subsession-scope")?.textContent).toContain("whole Copilot session, including the main conversation's later runs");
  // the main conversation's own card carries no such line (it is not about a sub-session)
  cleanup();
  current = snap({ conversation: conversation("waiting-for-user"), confirmations: [{ ...command, subsession: undefined } as unknown as CopilotConfirmation] });
  await open();
  await waitFor(() => expect(ui("copilot-confirmation-allow-session")).not.toBeNull());
  expect(ui("copilot-confirmation-subsession-scope")).toBeNull();
});
