/**
 * A run whose last reply reached the model's output limit (ticket 17 fix): the panel says so, in the user's language, and
 * offers Continue (the resume request); it is neither a finished run nor an error. The real Copilot component against a
 * scripted HTTP API.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ConversationSnapshot, CopilotProvider, PageContext } from "@argelanderspace/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Copilot } from "../src/copilot/Copilot";
import i18n from "../src/i18n";

vi.mock("../src/api/ws", () => ({ subscribeCopilot: (subscription: { ready: () => void }) => { queueMicrotask(subscription.ready); return () => {}; } }));
const ID = "00000000-0000-4000-8000-000000000002";
const RUN = "00000000-0000-4000-8000-0000000000aa";
const context: PageContext = { version: 1, viewId: "00000000-0000-4000-8000-000000000001", paneId: 1, revision: 1, view: "doc", status: "unavailable", otherPanes: [], plan: null };
const snap = (run: ConversationSnapshot["conversation"]["run"]): ConversationSnapshot => ({ version: 1, conversation: { version: 1, id: ID, sessionId: "00000000-0000-4000-8000-000000000003", title: "Cut", createdAt: "2026-10-02", updatedAt: "2026-10-02", model: { provider: "openai", model: "test", thinking: null }, run }, messages: [{ id: "u1", role: "user", text: "Write the outline", context: { contextId: "c1", view: "doc", status: "unavailable", revision: 1, objects: [] } }, { id: "a1", role: "assistant", text: "1. Introduction\n2. Meth" }], confirmations: [], stream: "", eventCursor: { instanceId: "00000000-0000-4000-8000-000000000004", seq: 1 } });
const provider: CopilotProvider = { id: "openai", name: "OpenAI", method: "api_key", credential: { configured: true, stored: true, source: "stored" }, catalogStatus: "ready", models: [{ id: "test", name: "Test", baseUrl: "https://example.invalid", contextWindow: 10000, maxTokens: 1000, tools: true, image: false, thinkingLevels: ["off", "low", "high"], capabilitiesKnown: true, defaultThinking: "high", defaultThinkingValid: true }] };
let fetchMock: ReturnType<typeof vi.fn>;
let current: ConversationSnapshot;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const calls = (suffix: string) => fetchMock.mock.calls.filter(([url]) => String(url).endsWith(suffix));
const ui = (name: string) => document.querySelector<HTMLElement>(`[data-ui="${name}"]`);
const cut = (extra: object = {}) => snap({ id: RUN, status: "truncated", error: null, ...extra });
beforeEach(async () => {
  await i18n.changeLanguage("en");
  current = cut();
  fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith("/providers")) return json({ version: 1, providers: [provider] });
    if (url.endsWith("/conversations")) return json({ version: 1, conversations: [current.conversation] });
    if (url.endsWith("/resume")) { current = snap({ id: RUN, status: "running", error: null }); return json({ messageId: "message", runId: "run" }, 202); }
    if (url.includes("/views/")) return json({ saved: true });
    return json(current);
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const open = async () => { render(<Copilot open context={context} onClose={vi.fn()} />); await screen.findByText("Copilot"); await waitFor(() => expect(ui("copilot-truncated")).not.toBeNull()); };

test("a truncated run says it reached the output limit and is not shown as done or failed; Continue sends the resume request", async () => {
  await open();
  expect(ui("copilot-run-result")?.getAttribute("data-status")).toBe("truncated");
  expect(ui("copilot-truncated")?.textContent).toContain("reached the model's output limit");
  expect(ui("copilot-truncated")?.getAttribute("data-cut-in")).toBe("text");
  expect(ui("copilot-run-error")).toBeNull();
  expect(ui("copilot-retry")).toBeNull();
  // what it wrote is still shown
  expect(screen.getByText(/Meth/)).toBeTruthy();
  fireEvent.click(ui("copilot-continue")!);
  await waitFor(() => expect(calls("/resume")).toHaveLength(1));
  expect(JSON.parse((calls("/resume")[0]![1] as RequestInit).body as string)).toMatchObject({ viewId: context.viewId, contextRevision: 1 });
});

test("a reply cut while the model was still thinking says so and points at the thinking level", async () => {
  current = cut({ thinkingOnly: true });
  await open();
  expect(ui("copilot-truncated")?.getAttribute("data-cut-in")).toBe("thinking");
  expect(ui("copilot-truncated")?.textContent).toContain("while the model was still thinking");
  expect(ui("copilot-truncated")?.textContent).toContain("lower thinking level");
  expect(ui("copilot-continue")).not.toBeNull();
});

test("the same notice in Chinese", async () => {
  await i18n.changeLanguage("zh-CN");
  await open();
  expect(ui("copilot-truncated")?.textContent).toContain("输出上限");
  expect(ui("copilot-continue")?.textContent).toBe("继续");
  cleanup();
  current = cut({ thinkingOnly: true });
  await open();
  expect(ui("copilot-truncated")?.textContent).toContain("思考阶段");
});

test("the conversation list marks a truncated conversation with its own badge", async () => {
  await open();
  fireEvent.click(document.querySelector('[data-ui="copilot-conversations"]')!);
  const row = await waitFor(() => { const found = document.querySelector('[data-ui="copilot-conversation"]'); expect(found).not.toBeNull(); return found!; });
  expect(row.getAttribute("data-status")).toBe("truncated");
  expect(row.textContent).toContain("Reached output limit");
});

test("the marker of a Continue after the output limit says so; the marker of an interruption keeps its own wording", async () => {
  const base = cut();
  current = { ...base, conversation: { ...base.conversation, run: { id: RUN, status: "completed", error: null } }, messages: [...base.messages, { id: "r1", role: "user", text: "resume", kind: "resume", after: "truncated" }, { id: "a2", role: "assistant", text: "done" }, { id: "r2", role: "user", text: "resume", kind: "resume" }, { id: "a3", role: "assistant", text: "again" }] };
  render(<Copilot open context={context} onClose={vi.fn()} />);
  await screen.findByText("Copilot");
  await waitFor(() => expect(document.querySelectorAll('[data-ui="copilot-resume-marker"]')).toHaveLength(2));
  const markers = [...document.querySelectorAll('[data-ui="copilot-resume-marker"]')].map((e) => e.textContent);
  expect(markers).toEqual(["Continued after the output limit", "Resumed after an interruption"]);
  await i18n.changeLanguage("zh-CN");
  await waitFor(() => expect([...document.querySelectorAll('[data-ui="copilot-resume-marker"]')].map((e) => e.textContent)).toEqual(["到达输出上限后继续", "中断后继续"]));
});
