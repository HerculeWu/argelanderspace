/**
 * A research skill started from the menu or a page button starts the new conversation on the model AND the thinking level the
 * composer shows (Off is a choice like any other); a panel that never chose one starts on the model's default level (null).
 */
import type { ConversationSnapshot, CopilotProvider, PageContext, ResearchSkillListing } from "@argelanderspace/contracts";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Copilot } from "../src/copilot/Copilot";
import type { SkillRequest } from "../src/copilot/skill-launch";
import i18n from "../src/i18n";
import { chooseOption, selectIsDisabled } from "./select-helpers";

vi.mock("../src/api/ws", () => ({ subscribeCopilot: (subscription: { ready: () => void }) => { queueMicrotask(subscription.ready); return () => {}; } }));
const context: PageContext = { version: 1, viewId: "00000000-0000-4000-8000-000000000001", paneId: 1, revision: 1, view: "library", status: "unavailable", otherPanes: [], plan: null };
const fresh = (id: string): ConversationSnapshot => ({ version: 1, conversation: { version: 1, id, sessionId: "00000000-0000-4000-8000-000000000003", title: "", createdAt: "2026-10-27", updatedAt: "2026-10-27", model: { provider: "openai", model: "test", thinking: null }, run: null }, messages: [], confirmations: [], stream: "", eventCursor: { instanceId: "00000000-0000-4000-8000-000000000004", seq: 1 } });
const existing = fresh("00000000-0000-4000-8000-0000000000e0");
const ready: CopilotProvider = { id: "openai", name: "OpenAI", method: "api_key", credential: { configured: true, stored: true, source: "stored" }, catalogStatus: "ready", models: [{ id: "test", name: "Test", baseUrl: "https://example.invalid", contextWindow: 10000, maxTokens: 1000, tools: true, image: false, thinkingLevels: ["off", "low", "high"], capabilitiesKnown: true, defaultThinking: "high", defaultThinkingValid: true }] };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

let created: { model: { provider: string; model: string; thinking: string | null } | null }[];
let shownThinking: string | null;
let fetchMock: ReturnType<typeof vi.fn>;
const shown = (): ConversationSnapshot => ({ ...existing, conversation: { ...existing.conversation, model: { provider: "openai", model: "test", thinking: shownThinking as never } } });
const calls = (suffix: string, method = "POST") => fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith(suffix) && (init?.method ?? "GET") === method);
const listing: ResearchSkillListing = { version: 1, commit: "46f4b764", fileTools: "ask", skills: [
  { name: "read-a-paper", description: "upstream", userOnly: false, bytes: 20000 }, { name: "build-argument-library", description: "upstream", userOnly: true, bytes: 20000 },
] };
beforeEach(async () => {
  await i18n.changeLanguage("en");
  created = []; shownThinking = null;
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const where = String(url);
    if (where.endsWith("/providers")) return json({ version: 1, providers: [ready] });
    if (where.endsWith("/research-skills")) return json(listing);
    if (where.endsWith("/model") && init?.method === "PUT") { shownThinking = JSON.parse(init.body as string).thinking; return json(shown()); }
    if (where.endsWith("/conversations") && init?.method === "POST") { created.push(JSON.parse(init.body as string)); return json(fresh("00000000-0000-4000-8000-0000000000c1"), 201); }
    if (where.endsWith("/conversations")) return json({ version: 1, conversations: [existing.conversation] });
    if (where.endsWith("/messages")) return json({ messageId: "m", runId: "r" }, 202);
    if (where.includes("/views/")) return json({ saved: true });
    return json(where.includes("0000000000c1") ? fresh("00000000-0000-4000-8000-0000000000c1") : shown());
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const panel = (skillAsked?: SkillRequest) => <Copilot open context={context} onClose={vi.fn()} fileTools="ask" {...(skillAsked ? { skillAsked } : {})} />;
const ready_ = async () => { await screen.findByText("Copilot"); await waitFor(() => expect(selectIsDisabled(document.querySelector('[data-ui="copilot-thinking"]')!)).toBe(false)); };
const chooseThinking = async (level: string) => {
  chooseOption(document.querySelector('[data-ui="copilot-thinking"]')!, level);
  await waitFor(() => expect(shownThinking).toBe(level));
  await waitFor(() => expect(calls("/model", "PUT")).toHaveLength(1));
};

test("a skill chosen from the menu starts on the thinking level the composer shows: Off stays Off", async () => {
  render(panel());
  await ready_();
  await chooseThinking("off");
  fireEvent.click(document.querySelector('[data-ui="copilot-skill-menu-button"]')!);
  const option = await waitFor(() => { const found = document.querySelector<HTMLElement>('[data-ui="copilot-skill-option"][data-ui-key="read-a-paper"]'); expect(found).not.toBeNull(); return found!; });
  fireEvent.click(option);
  await waitFor(() => expect(document.querySelector('[data-ui="copilot-skill-chip"]')).not.toBeNull());
  fireEvent.click(document.querySelector<HTMLButtonElement>('[data-ui="copilot-send"]')!);
  await waitFor(() => expect(created).toHaveLength(1));
  expect(created[0]!.model).toEqual({ provider: "openai", model: "test", thinking: "off" });
});

test("a page button's start uses the composer's level too, a named one as well as Off", async () => {
  const view = render(panel());
  await ready_();
  await chooseThinking("low");
  view.rerender(panel({ seq: 1, skill: "read-a-paper" }));
  await waitFor(() => expect(created).toHaveLength(1));
  expect(created[0]!.model).toEqual({ provider: "openai", model: "test", thinking: "low" });
});

test("a panel that never chose a level starts the skill on the model's default level", async () => {
  const view = render(panel());
  await ready_();
  view.rerender(panel({ seq: 1, skill: "read-a-paper" }));
  await waitFor(() => expect(created).toHaveLength(1));
  expect(created[0]!.model).toEqual({ provider: "openai", model: "test", thinking: null });
});
