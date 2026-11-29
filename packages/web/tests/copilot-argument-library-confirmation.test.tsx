/**
 * The argument library's remove-member card (sci-skills-alignment ticket 08) at the component seam: the real Copilot
 * component against a scripted HTTP API. It shows the member, what leaves with it and how many references will dangle (a
 * count that includes unreadable files is "at least N", never 0; only unknown files say so), the Work when it is not
 * known, and a stale or unreadable answer is worded for the library. Layout is not proven here (happy-dom): the real
 * browser is.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ConversationSnapshot, CopilotConfirmation, CopilotProvider, PageContext, WsCopilotEvent } from "@argelanderspace/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Copilot } from "../src/copilot/Copilot";
import i18n from "../src/i18n";

const callbacks = vi.hoisted(() => ({ subscription: null as null | { event: (event: WsCopilotEvent) => void; ready: () => void; connection: (value: boolean) => void }, planChanged: new Set<() => void>() }));
vi.mock("../src/api/ws", () => ({ onPlanChanged: (cb: () => void) => { callbacks.planChanged.add(cb); return () => callbacks.planChanged.delete(cb); }, subscribeCopilot: (subscription: NonNullable<typeof callbacks.subscription>) => { callbacks.subscription = subscription; queueMicrotask(subscription.ready); return () => { callbacks.subscription = null; }; } }));
const ID = "00000000-0000-4000-8000-000000000002";
const RUN = "00000000-0000-4000-8000-0000000000aa";
const CARD = "00000000-0000-4000-8000-0000000000cc";
const context: PageContext = { version: 1, viewId: "00000000-0000-4000-8000-000000000001", paneId: 1, revision: 1, view: "doc", status: "unavailable", otherPanes: [], plan: null };
const conversation = (status: "waiting-for-user" | "completed") => ({ version: 1 as const, id: ID, sessionId: "00000000-0000-4000-8000-000000000003", title: "Test conversation", createdAt: "2026-10-02", updatedAt: "2026-10-02", model: { provider: "openai", model: "test", thinking: null }, run: { id: RUN, status, error: null } });
const snap = (status: "waiting-for-user" | "completed", extra: Partial<ConversationSnapshot> = {}): ConversationSnapshot => ({ version: 1, conversation: conversation(status), messages: [], confirmations: [], stream: "", eventCursor: { instanceId: "00000000-0000-4000-8000-000000000004", seq: 1 }, ...extra });
const provider: CopilotProvider = { id: "openai", name: "OpenAI", method: "api_key", credential: { configured: true, stored: true, source: "stored" }, catalogStatus: "ready", models: [{ id: "test", name: "Test", baseUrl: "https://example.invalid", contextWindow: 10000, maxTokens: 1000, tools: true, image: false, thinkingLevels: ["off", "low", "high"], capabilitiesKnown: true, defaultThinking: "high", defaultThinkingValid: true }] };
let fetchMock: ReturnType<typeof vi.fn>;
let current: ConversationSnapshot;
let decisionStatus = 200;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const calls = (part: string) => fetchMock.mock.calls.filter(([url]) => String(url).includes(part));
const memory = new Map<string, string>();
let plansUndo: object | null = null;
beforeEach(async () => {
  await i18n.changeLanguage("en"); callbacks.subscription = null; callbacks.planChanged.clear(); plansUndo = null; memory.clear(); decisionStatus = 200;
  vi.stubGlobal("localStorage", { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => { memory.set(key, value); }, removeItem: (key: string) => { memory.delete(key); } });
  current = snap("waiting-for-user", { confirmations: [libCard()] });
  fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith("/providers")) return json({ version: 1, providers: [provider] });
    if (url.endsWith("/conversations")) return options?.method === "POST" ? json(current, 201) : json({ version: 1, conversations: [current.conversation], unreadable: [] });
    if (url.includes("/confirmations/")) return decisionStatus === 200 ? json({ status: JSON.parse(String(options?.body)).decision === "approve" ? "approved" : "declined" }) : json({ code: decisionStatus === 409 ? "stale" : "storage" }, decisionStatus);
    if (url === "/api/plans/undo") return plansUndo ? json(plansUndo) : json({ status: "ok", rev: 9 });
    if (url.includes("/undo")) return json({ status: "ok", rev: 9 });
    if (url.includes("/views/")) return json({ saved: true });
    return json(current);
  }); vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const open = async () => { const view = render(<Copilot open context={context} onClose={vi.fn()} />); await screen.findByText("Copilot"); return view; };

const ui = (name: string) => document.querySelector(`[data-ui="${name}"]`) as HTMLElement | null;
type LibCard = Extract<CopilotConfirmation, { action: "argument_library_remove_member" }>;
const refs = (known: number, unknown: number): LibCard["references"] => ({ target: { key: "Smith2021", card: null }, known, unknown, files: [] });
const libCard = (over: Partial<LibCard> = {}): CopilotConfirmation => ({ id: CARD, runId: RUN, toolCallId: "call_1", action: "argument_library_remove_member", object: { kind: "library_member", id: "Smith2021" }, label: "Smith et al. <b>2021</b>", work: { id: "doi:10.1000/s", title: "A paper" }, workUnknown: false, links: 2, notes: 1, references: refs(3, 0), baseRev: 0, objectDigest: "d".repeat(64), ...over });
const show = async (card: CopilotConfirmation) => { cleanup(); current = snap("waiting-for-user", { confirmations: [card] }); await open(); await waitFor(() => expect(ui("copilot-confirmation")).not.toBeNull()); };

test("a waiting removal shows the member, the Work, what leaves with it and the references that will stop resolving; confirm is the danger action", async () => {
  await open();
  await waitFor(() => expect(ui("copilot-confirmation")).not.toBeNull());
  const shown = ui("copilot-confirmation") as HTMLElement;
  expect(shown.getAttribute("data-action")).toBe("argument_library_remove_member");
  expect(shown.querySelector("h3")?.textContent).toBe("Remove “Smith et al. <b>2021</b>” from the argument library");
  expect(shown.querySelector("b")).toBeNull(); // the label is user data: text, never markup
  expect(ui("copilot-confirmation-work")?.textContent).toBe("Work: A paper");
  expect(ui("copilot-confirmation-scope")?.textContent).toContain("together with its 2 links and 1 Audit Note.");
  expect(ui("copilot-confirmation-count")?.textContent).toBe("3 references in proposals and Papers to its cards will stop resolving.");
  expect(ui("copilot-confirmation-confirm")?.textContent).toBe("Remove");
  expect(ui("copilot-confirmation-confirm")?.className).toContain("danger");
  expect(ui("copilot-confirmation-work-unknown")).toBeNull();
});

test("the counts are singular and plural in English", async () => {
  await show(libCard({ links: 1, notes: 2, references: refs(1, 0) }));
  expect(ui("copilot-confirmation-scope")?.textContent).toContain("its 1 link and 2 Audit Notes.");
  expect(ui("copilot-confirmation-count")?.textContent).toBe("1 reference in proposals and Papers to its cards will stop resolving.");
  await show(libCard({ references: refs(0, 0) }));
  expect(ui("copilot-confirmation-count")?.textContent).toBe("0 references in proposals and Papers to its cards will stop resolving.");
});

test("some files could not be read: at least N, with the number of files that could not be read, never a plain count", async () => {
  await show(libCard({ references: refs(3, 2) }));
  expect(ui("copilot-confirmation-count")?.textContent).toBe("At least 3 references in proposals and Papers to its cards will stop resolving; 2 files could not be read, so the real number may be higher.");
  await show(libCard({ references: refs(1, 1) }));
  expect(ui("copilot-confirmation-count")?.textContent).toBe("At least 1 reference in proposals and Papers to its cards will stop resolving; 1 file could not be read, so the real number may be higher.");
});

test("only unknown files: it says the number is not known, and does not say 0", async () => {
  await show(libCard({ references: refs(0, 4) }));
  const text = ui("copilot-confirmation-count")?.textContent ?? "";
  expect(text).toBe("4 files among the proposals and Papers could not be read, so how many references to its cards will stop resolving is not known.");
  expect(text).not.toMatch(/\b0 references/);
});

test("a Work that is not known (the literature library could not be read) is said so, not shown as no Work", async () => {
  await show(libCard({ work: null, workUnknown: true }));
  expect(ui("copilot-confirmation-work")).toBeNull();
  expect(ui("copilot-confirmation-work-unknown")?.textContent).toBe("Work: not known, because the literature library could not be read.");
  await show(libCard({ work: null }));
  expect(ui("copilot-confirmation-work")).toBeNull();
  expect(ui("copilot-confirmation-work-unknown")).toBeNull();
});

test("Confirm posts the member and the card's own action; Cancel posts the decline", async () => {
  await open();
  await waitFor(() => expect(ui("copilot-confirmation-confirm")).not.toBeNull());
  fireEvent.click(ui("copilot-confirmation-confirm")!);
  await waitFor(() => expect(calls("/confirmations/")).toHaveLength(1));
  const [url, options] = calls("/confirmations/")[0] as [string, RequestInit];
  expect(url).toContain(CARD);
  expect(JSON.parse(String(options.body))).toEqual({ decision: "approve", viewId: context.viewId, action: "argument_library_remove_member", objectId: "Smith2021", baseRev: 0 });
  await show(libCard());
  fireEvent.click(ui("copilot-confirmation-cancel")!);
  await waitFor(() => expect(calls("/confirmations/")).toHaveLength(2));
  expect(JSON.parse(String((calls("/confirmations/")[1] as [string, RequestInit])[1].body))).toMatchObject({ decision: "decline", objectId: "Smith2021" });
});

test("a stale answer says the link list or the citing files changed; a failed one says nothing changed; an unreadable check is not a change", async () => {
  decisionStatus = 409;
  await open();
  await waitFor(() => expect(ui("copilot-confirmation-confirm")).not.toBeNull());
  fireEvent.click(ui("copilot-confirmation-confirm")!);
  await waitFor(() => expect(ui("copilot-confirmation-problem")?.textContent).toContain("The link list or the files that cite this member changed before your decision. Nothing was removed."));
  const base = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (url: string, options?: RequestInit) => url.includes("/confirmations/") ? json({ code: "storage" }, 500) : base(url, options));
  await show(libCard());
  fireEvent.click(ui("copilot-confirmation-confirm")!);
  await waitFor(() => expect(ui("copilot-confirmation-problem")?.textContent).toContain("Your decision could not be saved. Nothing was changed; try again."));
  fetchMock.mockImplementation(async (url: string, options?: RequestInit) => url.includes("/confirmations/") ? json({ code: "unreadable" }, 500) : base(url, options));
  await show(libCard());
  fireEvent.click(ui("copilot-confirmation-confirm")!);
  await waitFor(() => expect(ui("copilot-confirmation-problem")?.textContent).toContain("The check made when you confirmed could not read the link list or the literature library. This is not a change you made, and nothing was removed. Try again."));
});

test("the card is worded in Chinese too, with 链接清单 for the list and 连接 for its links", async () => {
  await i18n.changeLanguage("zh-CN");
  await show(libCard({ references: refs(3, 2) }));
  expect(ui("copilot-confirmation-scope")?.textContent).toBe("该成员连同它的 2 条连接、1 条 Audit Note 一起从链接清单里移除。不会重建 library.json，这篇文献自己的文件夹也不动。");
  expect(ui("copilot-confirmation-count")?.textContent).toBe("提案和论文中至少有 3 处对它的卡片的引用将不再能解析；另有 2 个文件读不了，实际数目可能更多。");
  expect(ui("copilot-confirmation-confirm")?.textContent).toBe("移出");
  await show(libCard({ references: refs(0, 4), work: null, workUnknown: true }));
  expect(ui("copilot-confirmation-count")?.textContent).toBe("提案和论文中有 4 个文件读不了，所以不知道有多少处对它的卡片的引用将不再能解析。");
  expect(ui("copilot-confirmation-work-unknown")?.textContent).toBe("文献：不知道，因为文献库读不了。");
  decisionStatus = 409;
  fireEvent.click(ui("copilot-confirmation-confirm")!);
  await waitFor(() => expect(ui("copilot-confirmation-problem")?.textContent).toContain("你做决定前链接清单或引用该成员的文件已变化，未移出任何内容。"));
});
