/**
 * The Copilot's sub-sessions (sci-skills-alignment ticket 10; contracts「与 sci-skills 对齐」clause 6), end to end on the
 * real seam: a real Pi session for the conversation and a real one for each sub-session, the real routes, the real
 * confirmation cards, journal and history files. Only the model is scripted; one script serves both because the
 * requests come one after the other.
 */
import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ConversationSnapshot,
  type PageContext,
  type PlansFile,
  type SubsessionTranscript,
  subsessionCallId,
} from "@argelanderspace/contracts";
import { plansPath } from "@argelanderspace/core";
import { bundledResearchSkillsDir, createLogger } from "@argelanderspace/infra";
import {
  getCurrentTools,
  getSystemMessageText,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createMemorySink } from "../../infra/tests/log-memory-sink.js";
import type { CopilotHost } from "../src/copilot.js";
import { OperationJournalLog } from "../src/copilot-journal.js";
import { SUBSESSION_BRIEF_PROMPT, SUBSESSION_PROMPT } from "../src/copilot-subsession.js";
import { fileToolsDefault } from "../src/file-tools-default.js";
import { SERVER_LOG_EVENTS } from "../src/log.js";
import { type CopilotFixture, openCopilotFixture } from "./copilot-host-fixture.js";

let fx: CopilotFixture;
const here = dirname(fileURLToPath(import.meta.url));
const RESEARCH = bundledResearchSkillsDir(join(here, "..", "..", "app", "dist", "bin.js"));
const VIEW = randomUUID();
const A = "p_0000000a";
let project: string;
let configPath: string;

const setPermission = (value: string) =>
  writeFileSync(
    configPath,
    `copilot_file_tools = "${value}"\nglobal_dir = ${JSON.stringify(join(fx.root, "global"))}\nglobal_cache_dir = ${JSON.stringify(join(fx.root, "cache-global"))}\n`
  );
const plansSeed = () => ({
  version: 1,
  rev: 7,
  plans: [
    {
      id: A,
      name: "Alpha",
      due: "2026-12-31",
      icon: "target",
      created_at: "2026-10-02T00:00:00.000Z",
      tasks: [],
    },
  ],
});

beforeEach(async () => {
  fx = await openCopilotFixture({
    tool: "subsession",
    plans: plansSeed(),
    dataDir: (base) => join(base, "project", "literatures"),
    tolerateCloseErrors: true,
    appOptions: (_host, f) => ({
      configPath: join(f.root, "cfg", "config.toml"),
      projectRoot: join(f.root, "project"),
    }),
    setupHost: (host) => host.useResearchSkillsDir(RESEARCH),
  });
  project = join(fx.root, "project");
  configPath = join(fx.root, "cfg", "config.toml");
  for (const dir of [
    project,
    fx.dataDir,
    join(fx.root, "cfg"),
    join(fx.root, "global"),
    join(fx.root, "cache-global"),
  ])
    mkdirSync(dir, { recursive: true });
  setPermission("ask");
});
afterEach(async () => {
  fileToolsDefault.value = "off";
  await fx.close();
  vi.restoreAllMocks();
  rmSync(fx.root, { recursive: true, force: true });
});

function page(): PageContext {
  const file = plansSeed() as unknown as PlansFile;
  return {
    version: 1,
    viewId: VIEW,
    revision: 1,
    paneId: 1,
    view: "plan",
    status: "complete",
    otherPanes: [],
    plan: {
      rev: 7,
      mode: "list",
      selectedPlanId: A,
      saveState: "saved",
      groups: [],
      detail: null,
      plans: file.plans,
    },
  };
}
const system = (context: TranscriptContext): string => {
  const message = context.messages.find((m) => m.role === "system");
  return message && message.role === "system" ? getSystemMessageText(message) : "";
};
const isSub = (context: TranscriptContext) => system(context).includes("This is a SUB-SESSION");
const toolNames = (context: TranscriptContext) =>
  getCurrentTools(context.messages).map((tool) => tool.name);
const json = (value: unknown) => JSON.stringify(value);
const historyText = () => {
  const dir = join(fx.dataDir, "copilot", "sessions");
  return readdirSync(dir)
    .map((name) => readFileSync(join(dir, name), "utf8"))
    .join("\n");
};
const snapshot = async (id: string) => (await fx.host.snapshot(id)) as ConversationSnapshot;
const subOf = async (id: string, subId: string) =>
  (await (
    await fx.request(`/conversations/${id}/subsessions/${subId}`)
  ).json()) as SubsessionTranscript;
const runBrief = (brief: string, extra: object = {}) => ({
  call: { action: "run", brief, ...extra },
});
const diskPlans = () => JSON.parse(readFileSync(plansPath(fx.statusDir), "utf8"));

test("two briefs one after the other: each sub-session starts fresh and reports, the main history keeps only brief and report", async () => {
  fx.script = [
    () => runBrief("Read paper A and report its main claim.", { paths: ["papers/alpha.md"] }),
    () => ({ tool: "plan", id: "SUBCALL-A", call: { action: "read" } }),
    () => ({ text: "REPORT-A: the claim of paper A" }),
    () => runBrief("Read paper B and report its main claim."),
    () => ({ text: "REPORT-B: the claim of paper B" }),
    () => ({ text: "Both papers are read." }),
  ];
  const id = await fx.start(page(), "Please read papers A and B, one brief each");
  await fx.until(id, ["completed"]);
  expect(fx.seen).toHaveLength(6);
  type Turn = TranscriptContext;
  const [main1, subA1, subA2, main2, subB, main3] = fx.seen as unknown as [
    Turn,
    Turn,
    Turn,
    Turn,
    Turn,
    Turn,
  ];
  expect([main1, subA1, subA2, main2, subB, main3].map(isSub)).toEqual([
    false,
    true,
    true,
    false,
    true,
    false,
  ]);
  // The sub-session's context: its instruction and the brief with the vocabulary, none of the conversation's history.
  expect((subA1 as TranscriptContext).messages.map((m) => m.role)).toEqual(["system", "user"]);
  const first = json(subA1?.messages);
  expect(first).toContain("Read paper A and report its main claim.");
  expect(first).toContain("papers/alpha.md");
  expect(first).toContain("<research_glossary");
  expect(first).toContain("Toulmin");
  expect(first).not.toContain("Please read papers A and B");
  // the user message is the brief and the vocabulary, not a page envelope
  const userText = json((subA1 as TranscriptContext).messages.filter((m) => m.role === "user"));
  expect(userText).not.toContain("contextId");
  expect(userText).not.toContain("messageId");
  // The second sub-session is as fresh as the first: nothing of the first reached it.
  const second = json(subB?.messages);
  expect(second).toContain("Read paper B and report its main claim.");
  expect(second).not.toContain("REPORT-A");
  expect(second).not.toContain("paper A");
  expect(second).not.toContain("SUBCALL-A");
  // The conversation sees the brief (its own call) and the report (the result) and none of the sub-session's steps.
  expect(json(main2?.messages)).toContain("REPORT-A: the claim of paper A");
  expect(json(main2?.messages)).not.toContain("SUBCALL-A");
  expect(json(main3?.messages)).toContain("REPORT-B: the claim of paper B");
  const history = historyText();
  expect(history).toContain("REPORT-A: the claim of paper A");
  expect(history).not.toContain("SUBCALL-A");
  expect(history).not.toContain("This is a SUB-SESSION");
  // The tools: the same set, without the tool that starts a sub-session.
  expect(toolNames(main1 as TranscriptContext)).toContain("subsession");
  const subTools = toolNames(subA1 as TranscriptContext);
  expect(subTools).not.toContain("subsession");
  expect(subTools).toEqual(toolNames(main1 as TranscriptContext).filter((n) => n !== "subsession"));
  // The same base instruction and skills list, plus the sub-session paragraph (and not the one about the tool).
  const main = system(main1 as TranscriptContext);
  expect(main).toContain(SUBSESSION_PROMPT);
  const marker = "\n\nThe research skills below";
  expect(main).toContain(marker);
  const [head, tail] = main.replace(SUBSESSION_PROMPT, "").split(marker);
  expect(system(subA1 as TranscriptContext)).toBe(
    `${head}${SUBSESSION_BRIEF_PROMPT}${marker}${tail}`
  );
  // What the page can open: the list in the snapshot, each one's own record.
  const shown = await snapshot(id);
  expect(shown.subsessions?.map((s) => [s.status, s.report])).toEqual([
    ["completed", "REPORT-A: the claim of paper A"],
    ["completed", "REPORT-B: the claim of paper B"],
  ]);
  const ops = shown.messages
    .flatMap((m) => m.operations ?? [])
    .filter((o) => o.tool === "subsession");
  expect(ops.map((o) => [o.action, o.status])).toEqual([
    ["run", "ok"],
    ["run", "ok"],
  ]);
  expect(shown.subsessions?.map((s) => s.toolCallId)).toEqual(ops.map((o) => o.id));
  // the files named are the record's own list, not words written into the brief the page shows
  expect(shown.subsessions?.[0]?.paths).toEqual(["papers/alpha.md"]);
  expect(shown.subsessions?.[0]?.brief).toBe("Read paper A and report its main claim.");
  const record = await subOf(id, shown.subsessions?.[0]?.id as string);
  expect(
    record.messages
      .flatMap((m) => m.operations ?? [])
      .map((o) => `${o.tool}.${o.action}:${o.status}`)
  ).toEqual(["plan.read:ok"]);
  expect(record.messages.at(-1)?.text).toBe("REPORT-A: the claim of paper A");
  expect(record.status).toBe("completed");
});

test("a vocabulary that fails its check is said, not left out silently: the brief says it and so does the result the conversation reads", async () => {
  const copy = join(fx.root, "research-copy");
  cpSync(RESEARCH as string, copy, { recursive: true });
  appendFileSync(join(copy, "GLOSSARY.md"), "\nextra words\n");
  fx.host.useResearchSkillsDir(copy);
  fx.script = [
    () => runBrief("Read paper A and report its main claim."),
    () => ({ text: "REPORT-A: the claim of paper A" }),
    () => ({ text: "Done." }),
  ];
  const id = await fx.start(page(), "Please read paper A");
  await fx.until(id, ["completed"]);
  const sub = json(fx.seen[1]?.messages);
  expect(sub).not.toContain("<research_glossary");
  expect(sub).toContain(
    "The research method's vocabulary was not added: its file differs from the pinned copy."
  );
  expect(json(fx.seen[2]?.messages)).toContain(
    "The sub-session did not get the research method's vocabulary: its file differs from the pinned copy."
  );
});

test("Stop reaches the sub-session at once: it ends stopped, the run ends stopped, and the model is asked nothing more", async () => {
  let subSignal: AbortSignal | undefined;
  fx.script = [
    () => runBrief("Do a long job."),
    (_context, signal) => {
      subSignal = signal;
      return { hang: true };
    },
  ];
  const id = await fx.start(page(), "Start the long job");
  await vi.waitFor(async () =>
    expect((await snapshot(id)).subsessions?.[0]?.status).toBe("running")
  );
  await vi.waitFor(() => expect(fx.seen).toHaveLength(2));
  expect((await fx.request(`/conversations/${id}/stop`, "POST")).status).toBe(200);
  await fx.until(id, ["stopped"]);
  expect(subSignal?.aborted).toBe(true);
  const after = await snapshot(id);
  expect(after.subsessions?.[0]).toMatchObject({ status: "stopped" });
  // the page says how it ended in its own words: the record holds what the sub-session wrote and nothing of ours
  expect(after.subsessions?.[0]?.report ?? "").not.toContain("The user stopped");
  expect(fx.seen).toHaveLength(2);
  const ops = after.messages
    .flatMap((m) => m.operations ?? [])
    .filter((o) => o.tool === "subsession");
  expect(ops[0]?.status).toBe("interrupted");
});

test("a sub-session cannot start a sub-session: the tool does not exist in it, and the host refuses the call anyway", async () => {
  fx.script = [
    () => runBrief("Try to nest."),
    () => ({ tool: "subsession", id: "NEST-1", call: { action: "run", brief: "deeper" } }),
    (context) => ({ text: `nested said ${json(context.messages.at(-1))}`.slice(0, 200) }),
    () => ({ text: "done" }),
  ];
  const id = await fx.start(page(), "Nest please");
  await fx.until(id, ["completed"]);
  // the model of the sub-session was never offered the tool; the SDK answered its call as an unknown tool
  expect(toolNames(fx.seen[1] as TranscriptContext)).not.toContain("subsession");
  expect(fx.seen.filter(isSub)).toHaveLength(2);
  expect((await snapshot(id)).subsessions).toHaveLength(1);
  // the host's own lock: the deps of a sub-session answer nested
  const host = fx.host as unknown as {
    get(id: string): Promise<{ run?: unknown }>;
    runDeps(...args: unknown[]): { subsession(input: unknown): Promise<unknown> };
  };
  const loaded = await host.get(id);
  const deps = host.runDeps(loaded, { runId: randomUUID() }, {}, { id: randomUUID() });
  expect(await deps.subsession({ brief: "x", paths: [], toolCallId: "t" })).toEqual({
    kind: "refused",
    reason: "nested",
  });
});

test("one at a time: while one runs, a second start is refused, and two calls in one turn run one after the other", async () => {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  fx.script = [
    () => runBrief("First, slow."),
    async () => {
      await gate;
      return { text: "FIRST DONE" };
    },
    () => ({ text: "main done" }),
  ];
  const id = await fx.start(page(), "Go");
  await vi.waitFor(() => expect(fx.seen).toHaveLength(2));
  const host = fx.host as unknown as {
    get(id: string): Promise<{ run: unknown }>;
    runSubsession(loaded: unknown, state: unknown, input: unknown): Promise<unknown>;
  };
  const loaded = await host.get(id);
  expect(
    await host.runSubsession(loaded, loaded.run, { brief: "second", paths: [], toolCallId: "x" })
  ).toEqual({ kind: "refused", reason: "busy" });
  release?.();
  await fx.until(id, ["completed"]);
  // after it ended the slot is free again
  fx.script = [
    ...fx.script.slice(0, 0),
    () => ({
      calls: [
        { action: "run", brief: "one" },
        { action: "run", brief: "two" },
      ],
    }),
    () => ({ text: "REPORT-ONE" }),
    () => ({ text: "REPORT-TWO" }),
    () => ({ text: "both back" }),
  ];
  fx.seen = [];
  const again = await fx.start(page(), "Two at once");
  await fx.until(again, ["completed"]);
  const reports = (await snapshot(again)).subsessions?.map((s) => s.report);
  expect(reports).toEqual(["REPORT-ONE", "REPORT-TWO"]);
  // each was alone: the second one's context holds nothing of the first
  expect(json((fx.seen as TranscriptContext[])[2]?.messages)).not.toContain("REPORT-ONE");
});

test("a card of a sub-session reaches the user marked as coming from it; declined, the sub-session hears it and goes on", async () => {
  fx.script = [
    () => runBrief("Delete plan Alpha."),
    () => ({
      tool: "plan",
      id: "DEL-1",
      call: { action: "delete_plan", expectedRev: 7, planId: A },
    }),
    (context) => ({
      text: `the delete came back as ${json(context.messages.at(-1))}`.slice(0, 400),
    }),
    () => ({ text: "main done" }),
  ];
  const before = readFileSync(plansPath(fx.statusDir), "utf8");
  const id = await fx.start(page(), "Delete it through a sub-session");
  const card = await fx.card(id);
  const waiting = await snapshot(id);
  expect(card.action).toBe("delete_plan");
  expect(card.subsession).toBe(waiting.subsessions?.[0]?.id);
  expect(card.toolCallId).toBe(subsessionCallId(card.subsession as string, "DEL-1"));
  expect(waiting.conversation.run?.status).toBe("waiting-for-user");
  expect(waiting.subsessions?.[0]?.status).toBe("waiting-for-user");
  // nothing was written, and the model holds no way to answer: the card id is in no transcript
  expect(readFileSync(plansPath(fx.statusDir), "utf8")).toBe(before);
  expect(json(fx.seen)).not.toContain(card.id);
  expect((await fx.answer(card, VIEW, "decline")).status).toBe(200);
  await fx.until(id, ["completed"]);
  const seenBySub = json((fx.seen[2] as TranscriptContext).messages.at(-1));
  expect(seenBySub).toContain("declined");
  expect(readFileSync(plansPath(fx.statusDir), "utf8")).toBe(before);
  const record = await subOf(id, card.subsession as string);
  expect(record.messages[0]?.operations?.[0]).toMatchObject({
    tool: "plan",
    action: "delete_plan",
    status: "declined",
  });
  expect((await snapshot(id)).subsessions?.[0]?.status).toBe("completed");
});

test("a delete or a write in a sub-session is not done until the user approves, and an approval is recorded in the one journal with the sub-session marked", async () => {
  fx.script = [
    () => runBrief("Delete plan Alpha, then write a note."),
    () => ({
      tool: "plan",
      id: "DEL-1",
      call: { action: "delete_plan", expectedRev: 7, planId: A },
    }),
    () => ({
      tool: "write",
      id: "W-1",
      call: { path: "sub-note.txt", content: "from the sub-session" },
    }),
    () => ({ text: "sub done" }),
    () => ({ text: "main done" }),
  ];
  const id = await fx.start(page(), "Delete and write via a sub-session");
  const deleteCard = await fx.card(id);
  expect(deleteCard.action).toBe("delete_plan");
  expect(diskPlans().plans).toHaveLength(1);
  expect((await fx.answer(deleteCard, VIEW, "approve")).status).toBe(200);
  const writeCard = await vi.waitFor(async () => {
    const found = (await snapshot(id)).confirmations.find((c) => c.action === "write_file");
    expect(found).toBeDefined();
    return found;
  });
  // the file tool is under the same rules as in the conversation: it asks, and nothing is written before the click
  expect(existsSync(join(project, "sub-note.txt"))).toBe(false);
  expect(diskPlans().plans).toHaveLength(0);
  expect(writeCard?.subsession).toBeDefined();
  expect((await fx.answer(writeCard as never, VIEW, "approve")).status).toBe(200);
  await fx.until(id, ["completed"]);
  expect(readFileSync(join(project, "sub-note.txt"), "utf8")).toBe("from the sub-session");
  // the journal: the sub-session's delete is in the conversation's journal, marked and scoped
  const lines = historyText()
    .split("\n")
    .filter((line) => line.includes("argelander.operation.v1"))
    .map((line) => JSON.parse(line).data);
  const subId = (await snapshot(id)).subsessions?.[0]?.id as string;
  const marked = lines.filter((entry) => entry.subsession === subId);
  expect(marked.length).toBeGreaterThan(0);
  expect(marked.every((entry) => entry.toolCallId.startsWith(`sub:${subId}:`))).toBe(true);
  expect(marked.some((entry) => entry.action === "delete_plan" && entry.phase === "done")).toBe(
    true
  );
  // the conversation's own call is in the journal too, unmarked
  expect(lines.some((entry) => entry.action === "run" && entry.subsession === undefined)).toBe(
    true
  );
});

test("with the file tools off the sub-session has none either, and with them automatic it runs without a card as the conversation would", async () => {
  setPermission("off");
  fx.script = [
    () => runBrief("List what you can use."),
    () => ({ text: "no files" }),
    () => ({ text: "main done" }),
  ];
  const off = await fx.start(page(), "off");
  await fx.until(off, ["completed"]);
  expect(toolNames(fx.seen[1] as TranscriptContext)).not.toContain("write");
  expect(toolNames(fx.seen[0] as TranscriptContext)).not.toContain("write");
  setPermission("auto");
  fx.seen = [];
  fx.script = [
    () => runBrief("Write a file."),
    () => ({ tool: "write", id: "W-AUTO", call: { path: "auto.txt", content: "auto" } }),
    () => ({ text: "sub done" }),
    () => ({ text: "main done" }),
  ];
  const auto = await fx.start(page(), "auto");
  await fx.until(auto, ["completed"]);
  expect(readFileSync(join(project, "auto.txt"), "utf8")).toBe("auto");
  expect((await snapshot(auto)).confirmations).toEqual([]);
});

test("a sub-session that does not fit its window ends as capacity and says so as its report; nothing is compacted for it", async () => {
  const run = async (window: number | null) => {
    const model = (await fx.settings.getRuntime())
      .getModels("openai")
      .find((candidate) => candidate.id === "gpt-4.1");
    if (!model) throw new Error("fixture model");
    const original = { contextWindow: model.contextWindow, maxTokens: model.maxTokens };
    if (window !== null) {
      model.contextWindow = window;
      model.maxTokens = 1024;
    }
    try {
      fx.seen = [];
      fx.script = [
        () => runBrief("Z".repeat(15_000)),
        () => ({ text: "fits" }),
        () => ({ text: "main done" }),
      ];
      const id = await fx.start(page(), "tiny window");
      await fx.until(id, ["completed", "failed"]);
      return id;
    } finally {
      Object.assign(model, original);
    }
  };
  // calibrate: the same job with room to spare, then a window between what the sub-session and the conversation need
  await run(null);
  const size = (context: TranscriptContext) => Buffer.byteLength(json(context.messages));
  const sub = size(fx.seen[1] as TranscriptContext);
  const main = size(fx.seen[2] as TranscriptContext);
  expect(sub).toBeGreaterThan(main);
  const limit = Math.floor((sub + main) / 2);
  // windowBytes = (window - maxTokens - 2048) * 2
  const window = Math.ceil(limit / 2) + 1024 + 2048;
  const id = await run(window);
  const done = await snapshot(id);
  expect(done.subsessions?.[0]).toMatchObject({ status: "failed", error: "capacity" });
  expect(done.subsessions?.[0]?.report).toBeUndefined();
  expect(
    done.messages.flatMap((m) => m.operations ?? []).find((o) => o.tool === "subsession")?.status
  ).toBe("error");
  // the sub-session's request was never sent, and there is no compaction in either history
  expect(fx.seen.filter(isSub)).toHaveLength(0);
  expect(done.compactions ?? []).toEqual([]);
  expect(historyText()).not.toContain('"type":"compaction"');
  // the conversation was told the fact, in words for the model, and may go on
  const told = json((fx.seen as TranscriptContext[]).at(-1)?.messages);
  expect(told).toContain("capacity");
  expect(told).toContain("context window was full");
});

test("a restart while a sub-session runs: it shows as interrupted, nothing reruns it, and the model is told its result is unknown", async () => {
  fx.script = [() => runBrief("Run forever."), () => ({ hang: true })];
  const id = await fx.start(page(), "start");
  await vi.waitFor(async () =>
    expect((await snapshot(id)).subsessions?.[0]?.status).toBe("running")
  );
  await vi.waitFor(() => expect(fx.seen).toHaveLength(2));
  const subId = (await snapshot(id)).subsessions?.[0]?.id as string;
  fx.restart();
  fx.script = [() => ({ text: "resumed" })];
  fx.seen = [];
  const seenModels = fx.modelsSeen.length;
  const reopened = await snapshot(id);
  expect(reopened.conversation.run?.status).toBe("interrupted");
  expect(reopened.subsessions?.[0]).toMatchObject({ id: subId, status: "interrupted" });
  const record = await subOf(id, subId);
  expect(record.status).toBe("interrupted");
  // the call row says unknown / interrupted, never ok
  const call = reopened.messages
    .flatMap((m) => m.operations ?? [])
    .find((o) => o.tool === "subsession");
  expect(["unknown", "interrupted"]).toContain(call?.status);
  // nothing ran again by itself
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(fx.seen).toHaveLength(0);
  expect(fx.modelsSeen.length).toBe(seenModels);
  // an explicit resume tells the model what became of it: unknown, never rerun
  expect((await fx.request(`/views/${VIEW}`, "PUT", page())).status).toBe(200);
  const resumed = await fx.request(`/conversations/${id}/resume`, "POST", {
    clientMessageId: randomUUID(),
    viewId: VIEW,
    contextRevision: 1,
  });
  expect(resumed.status).toBe(202);
  await fx.until(id, ["completed"]);
  const toldBy = json((fx.seen as TranscriptContext[])[0]?.messages);
  expect(toldBy).toContain("the service ended while this sub-session ran");
  expect(toldBy).toContain("run sub-session");
  expect(toldBy).toContain("unknown");
  expect(fx.seen.filter(isSub)).toHaveLength(0);
  expect((await snapshot(id)).subsessions?.[0]?.status).toBe("interrupted");
});

test("the user log records the start and the end of a sub-session by identifiers and numbers, never the brief or the report", async () => {
  const sink = createMemorySink();
  const log = createLogger({ events: SERVER_LOG_EVENTS, sink, level: "debug" });
  fx.host.useLog(log as never);
  fx.script = [
    () => runBrief("BRIEF-SECRET-xyz do the thing"),
    () => ({ tool: "plan", id: "SUBCALL-L", call: { action: "read" } }),
    () => ({ text: "REPORT-SECRET-xyz" }),
    () => ({ text: "main done" }),
  ];
  const id = await fx.start(page(), "log it");
  await fx.until(id, ["completed"]);
  const records = sink.records();
  const events = records.map((record) => record.event);
  expect(events).toContain("copilot.subsession_started");
  expect(events).toContain("copilot.subsession_finished");
  const finished = records.find((record) => record.event === "copilot.subsession_finished");
  expect(Object.keys(finished ?? {}).sort()).toEqual(
    expect.arrayContaining(["conversation", "run", "subsession", "status", "duration_ms"])
  );
  expect(finished).toMatchObject({ status: "completed" });
  const text = sink.lines.join("\n");
  expect(text).not.toContain("BRIEF-SECRET");
  expect(text).not.toContain("REPORT-SECRET");
  // the sub-session's own tool calls are tool_called records marked by it
  expect(
    records.some(
      (record) =>
        record.event === "copilot.tool_called" && record.tool === "plan" && "subsession" in record
    )
  ).toBe(true);
});

test("the host that is closed while a sub-session runs ends it as interrupted and leaves its record", async () => {
  fx.script = [() => runBrief("Run forever."), () => ({ hang: true })];
  const id = await fx.start(page(), "start");
  await vi.waitFor(() => expect(fx.seen).toHaveLength(2));
  const subId = (await snapshot(id)).subsessions?.[0]?.id as string;
  await (fx.host as CopilotHost).close();
  const saved = JSON.parse(
    readFileSync(join(fx.dataDir, "copilot", "subsessions", `${id}.${subId}.json`), "utf8")
  );
  expect(saved.status).toBe("interrupted");
});

test("a sub-session has no page: a view action is refused and shows nothing, select_model changes nothing, and the page is not in its context", async () => {
  const deliver = vi.fn(() => true);
  fx.host.useViewDelivery(deliver);
  fx.script = [
    () => runBrief("Show the library."),
    () => ({ tool: "workspace", id: "VIEW-1", call: { action: "switch_view", view: "library" } }),
    () => ({
      tool: "workspace",
      id: "MODEL-1",
      call: { action: "select_model", provider: "openai", model: "gpt-4.1" },
    }),
    (context) => ({ text: `last ${json(context.messages.at(-1))}`.slice(0, 300) }),
    () => ({ text: "main done" }),
  ];
  const id = await fx.start(page(), "show");
  await fx.until(id, ["completed"]);
  expect(deliver).not.toHaveBeenCalled();
  const record = await subOf(id, (await snapshot(id)).subsessions?.[0]?.id as string);
  expect(
    record.messages.flatMap((m) => m.operations ?? []).map((o) => `${o.action}:${o.status}`)
  ).toEqual(["switch_view:not_displayed", "select_model:rejected"]);
  expect(json((fx.seen[2] as TranscriptContext).messages.at(-1))).toContain(
    "sub-session has no page"
  );
  // no page envelope reached it
  expect(
    json((fx.seen[1] as TranscriptContext).messages.filter((m) => m.role === "user"))
  ).not.toContain('"view":"plan"');
});

// ---------------------------------------------------------------------------------------------- //
// The repair round (ticket 10): what an unfinished sub-session hands back, the page it shares, undo, Stop.
// ---------------------------------------------------------------------------------------------- //

const taskIdOf = (context: TranscriptContext): string => {
  const result = fx.lastResult(context);
  return String(result.object?.id);
};

test("a sub-session that ends as capacity after a business write and a file write hands both back to the conversation, and the page's record holds only what it wrote", async () => {
  setPermission("auto");
  const run = async (window: number | null) => {
    const model = (await fx.settings.getRuntime())
      .getModels("openai")
      .find((candidate) => candidate.id === "gpt-4.1");
    if (!model) throw new Error("fixture model");
    const original = { contextWindow: model.contextWindow, maxTokens: model.maxTokens };
    if (window !== null) {
      model.contextWindow = window;
      model.maxTokens = 1024;
    }
    try {
      fx.seen = [];
      fx.script = [
        () => runBrief("Add a task, then write a long note."),
        () => ({
          tool: "plan",
          id: "SUB-TASK",
          call: { action: "create_task", expectedRev: 7, planId: A, title: "Reproduce figure 3" },
        }),
        () => ({
          tool: "write",
          id: "SUB-WRITE",
          call: { path: "long-note.txt", content: "Q".repeat(20_000) },
        }),
        () => ({ text: "Wrote the note and added the task." }),
        () => ({ text: "main done" }),
      ];
      const id = await fx.start(page(), "Do it in a sub-session");
      await fx.until(id, ["completed", "failed"]);
      return id;
    } finally {
      Object.assign(model, original);
      rmSync(join(project, "long-note.txt"), { force: true });
      writeFileSync(plansPath(fx.statusDir), JSON.stringify(plansSeed(), null, 2));
    }
  };
  await run(null);
  const size = (context: TranscriptContext) => Buffer.byteLength(json(context.messages));
  const before = size(fx.seen[2] as TranscriptContext);
  const after = size(fx.seen[3] as TranscriptContext);
  expect(after).toBeGreaterThan(before + 15_000);
  const limit = Math.floor((before + after) / 2);
  const id = await run(Math.ceil(limit / 2) + 1024 + 2048);
  const done = await snapshot(id);
  expect(done.subsessions?.[0]).toMatchObject({ status: "failed", error: "capacity" });
  const told = fx.lastResult(fx.seen.at(-1) as TranscriptContext);
  expect(told).toMatchObject({ ok: false, status: "error", code: "capacity" });
  expect(told.writes).toContain("Writes with a recorded result");
  expect(told.writes).toContain("create_task");
  expect(told.writes).toMatch(/- write long-note\.txt: ok/);
  expect(told.writes).not.toContain("QQQQQQQQQQ");
  expect(told.detail).not.toContain("how far it got");
});

test("a sub-session whose model fails hands back the write that began and never got its result, listed as unknown with its operationId, and the file-tool call without a result likewise", async () => {
  // The real way a result goes missing is a crash between the write and its record: the write is applied, the journal
  // holds only its beginning. Here the record of the result is dropped for the sub-session's calls to make exactly that.
  const original = OperationJournalLog.prototype.port;
  vi.spyOn(OperationJournalLog.prototype, "port").mockImplementation(function (
    this: unknown,
    ...args
  ) {
    const port = original.apply(this as never, args as never);
    return args[2] ? { ...port, done: () => undefined } : port;
  });
  fx.script = [
    () => runBrief("Add a task."),
    () => ({
      tool: "plan",
      id: "SUB-TASK",
      call: { action: "create_task", expectedRev: 7, planId: A, title: "Reproduce figure 3" },
    }),
    () => ({ error: "provider exploded" }),
    () => ({ text: "main done" }),
  ];
  const id = await fx.start(page(), "Add a task through a sub-session");
  await fx.until(id, ["completed", "failed"]);
  expect((await snapshot(id)).subsessions?.[0]).toMatchObject({ status: "failed" });
  // the task really was written
  expect(diskPlans().plans[0].tasks.map((t: { title: string }) => t.title)).toEqual([
    "Reproduce figure 3",
  ]);
  const told = fx.lastResult(fx.seen.at(-1) as TranscriptContext);
  expect(told).toMatchObject({ ok: false, status: "error" });
  const [recorded, unknown] = String(told.writes)
    .split("Writes that started without a recorded result")
    .map((part) => part.split("\n").filter((line) => line.startsWith("- ")));
  expect(recorded).toEqual([]);
  expect(unknown).toHaveLength(1);
  expect(unknown?.[0]).toMatch(/^- create_task p_0000000a [^\n]*\(operationId [^)]+\)$/);
  // the page's record keeps no sentence of ours as the report
  expect((await snapshot(id)).subsessions?.[0]?.report ?? "").not.toContain(
    "ended without finishing"
  );
});

test("a file or command call of the sub-session that has no result is listed as unknown, one with a result under its status", async () => {
  fx.script = [() => ({ text: "main done" })];
  const id = await fx.start(page(), "Say hi");
  await fx.until(id, ["completed"]);
  const host = fx.host as unknown as {
    get(id: string): Promise<unknown>;
    subsessionWrites(loaded: unknown, sub: unknown): { done: string[]; unknown: string[] };
  };
  const call = (toolCallId: string, name: string, args: object) => ({
    type: "message",
    id: `e-${toolCallId}`,
    message: {
      role: "assistant",
      content: [{ type: "toolCall", id: toolCallId, name, arguments: args }],
    },
  });
  const entries = [
    call("c1", "write", { path: "a.txt", content: "A" }),
    {
      type: "message",
      id: "r1",
      message: {
        role: "toolResult",
        toolCallId: "c1",
        toolName: "write",
        details: { id: "c1", tool: "write", action: "run", status: "ok" },
      },
    },
    call("c2", "bash", { command: "make all" }),
  ];
  const sub = { id: "sub-x", owner: { manager: { getEntries: () => entries } } };
  const { done, unknown } = host.subsessionWrites(await host.get(id), sub);
  expect(done).toHaveLength(1);
  expect(done[0]).toMatch(/^- write [^\n]*a\.txt: /);
  expect(unknown).toHaveLength(1);
  expect(unknown[0]).toMatch(
    /^- bash make all \(no recorded result: it may or may not have run\)$/
  );
});

test("the writes list is cut to the room the conversation has, with the cut said", async () => {
  const { writesText } = await import("../src/copilot-subsession.js");
  const many = Array.from({ length: 400 }, (_, index) => `- edit /some/long/path/${index}.md: ok`);
  const text = writesText(many, [], 2_000);
  expect(text.length).toBeLessThan(2_500);
  expect(text).toContain("more not listed");
  const small = writesText(["- one: ok"], ["- two (operationId x)"], 100_000);
  expect(small).toContain("- one: ok");
  expect(small).toContain("- two (operationId x)");
  expect(small).not.toContain("not listed");
});

test("a sub-session's task delete keeps its 6 second undo in the conversation's snapshot, and the undo restores the task", async () => {
  fx.script = [
    () => runBrief("Add a task and delete it."),
    () => ({
      tool: "plan",
      id: "SUB-ADD",
      call: { action: "create_task", expectedRev: 7, planId: A, title: "Temporary" },
    }),
    (context) => ({
      tool: "plan",
      id: "SUB-DEL",
      call: {
        action: "delete_task",
        expectedRev: fx.lastResult(context).rev,
        planId: A,
        taskId: taskIdOf(context),
      },
    }),
    () => ({ text: "added and removed" }),
    () => ({ text: "main done" }),
  ];
  const id = await fx.start(page(), "Delete through a sub-session");
  await fx.until(id, ["completed"]);
  const shown = await snapshot(id);
  const subId = shown.subsessions?.[0]?.id as string;
  // not among the conversation's own operations, but offered beside them whatever the block's fold
  expect(shown.messages.flatMap((m) => m.operations ?? []).filter((o) => o.undo)).toEqual([]);
  expect(shown.subsessionUndo).toHaveLength(1);
  const offered = shown.subsessionUndo?.[0];
  expect(offered?.id).toBe(subsessionCallId(subId, "SUB-DEL"));
  expect(Date.parse(offered?.undo?.until ?? "")).toBeGreaterThan(Date.now());
  expect(diskPlans().plans[0].tasks).toHaveLength(0);
  const undone = await fx.request(
    `/conversations/${id}/operations/${encodeURIComponent(offered?.id as string)}/undo`,
    "POST",
    { viewId: VIEW }
  );
  expect(undone.status).toBe(200);
  expect(diskPlans().plans[0].tasks).toHaveLength(1);
});

test("a Doc deleted by a sub-session is synced to the page like the conversation's own (state, not navigation), while a view action is still refused and shows nothing", async () => {
  const deliver = vi.fn(() => true);
  fx.host.useViewDelivery(deliver);
  fx.script = [() => ({ text: "hello" })];
  const id = await fx.start(page(), "hello");
  await fx.until(id, ["completed"]);
  deliver.mockClear();
  const host = fx.host as unknown as {
    get(id: string): Promise<unknown>;
    runDeps(...args: unknown[]): {
      shellSync(action: unknown): void;
      viewAction(action: unknown): Promise<{ status: string; detail?: string }>;
    };
  };
  const loaded = await host.get(id);
  const state = { runId: randomUUID(), navViewId: VIEW };
  const model = { input: [] };
  const deps = host.runDeps(loaded, state, model, { id: randomUUID() });
  deps.shellSync({ action: "doc_deleted", docId: "d_1", remaining: [] });
  deps.shellSync({ action: "discovery_saved", bibcode: "2020ApJ...1....1A", workId: "w_1" });
  await vi.waitFor(() => expect(deliver).toHaveBeenCalledTimes(2));
  const kinds = deliver.mock.calls.map(
    (call) => (call as unknown as [string, { action: { action: string } }])[1].action.action
  );
  expect(kinds).toEqual(["doc_deleted", "discovery_saved"]);
  expect(await deps.viewAction({ action: "switch_view", view: "library" })).toEqual({
    status: "not_displayed",
    detail: "subsession",
  });
  expect(deliver).toHaveBeenCalledTimes(2);
});

test("Stop while the sub-session's card waits: the card ends, nothing was written, the sub-session and the run are stopped", async () => {
  fx.script = [
    () => runBrief("Delete plan Alpha."),
    () => ({
      tool: "plan",
      id: "DEL-1",
      call: { action: "delete_plan", expectedRev: 7, planId: A },
    }),
    () => ({ text: "must not be asked" }),
  ];
  const before = readFileSync(plansPath(fx.statusDir), "utf8");
  const id = await fx.start(page(), "Delete through a sub-session");
  await fx.card(id);
  expect((await fx.request(`/conversations/${id}/stop`, "POST")).status).toBe(200);
  await fx.until(id, ["stopped"]);
  const after = await snapshot(id);
  expect(after.confirmations).toEqual([]);
  expect(after.subsessions?.[0]).toMatchObject({ status: "stopped" });
  expect(readFileSync(plansPath(fx.statusDir), "utf8")).toBe(before);
  expect(fx.seen).toHaveLength(2);
});

test("Stop while the sub-session runs a command: the command and its child end, the sub-session and the run are stopped", async () => {
  setPermission("auto");
  fx.script = [
    () => runBrief("Run a long command."),
    () => ({
      tool: "bash",
      id: "SUB-BASH",
      call: { command: "sleep 300 & echo $! > child.pid; echo started; wait" },
    }),
    () => ({ text: "must not be asked" }),
  ];
  const id = await fx.start(page(), "Run it through a sub-session");
  const pidFile = join(project, "child.pid");
  await vi.waitFor(
    () => expect(existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== "").toBe(true),
    { timeout: 15_000 }
  );
  const pid = Number(readFileSync(pidFile, "utf8").trim());
  const alive = (n: number) => {
    try {
      process.kill(n, 0);
      return true;
    } catch {
      return false;
    }
  };
  expect(alive(pid)).toBe(true);
  expect((await fx.request(`/conversations/${id}/stop`, "POST")).status).toBe(200);
  await fx.until(id, ["stopped"]);
  await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 10_000 });
  expect((await snapshot(id)).subsessions?.[0]).toMatchObject({ status: "stopped" });
  const record = await subOf(id, (await snapshot(id)).subsessions?.[0]?.id as string);
  expect(
    record.messages.flatMap((m) => m.operations ?? []).map((o) => `${o.tool}:${o.status}`)
  ).toEqual(["bash:interrupted"]);
  expect(fx.seen).toHaveLength(2);
});

test("a command the standing 'allow this session' lets through without a card still shows as a step of the sub-session", async () => {
  fx.script = [
    () => runBrief("Run two commands."),
    () => ({ tool: "bash", id: "SUB-B1", call: { command: "echo one" } }),
    () => ({ tool: "bash", id: "SUB-B2", call: { command: "echo two" } }),
    () => ({ text: "both ran" }),
    () => ({ text: "main done" }),
  ];
  const id = await fx.start(page(), "Run through a sub-session");
  const first = await fx.card(id);
  // "allow for this session" (the real click): the second command asks nothing
  expect((await fx.answer(first, VIEW, "approve", { remember: true })).status).toBe(200);
  await fx.until(id, ["completed"]);
  const record = await subOf(id, (await snapshot(id)).subsessions?.[0]?.id as string);
  expect(
    record.messages
      .flatMap((m) => m.operations ?? [])
      .map((o) => `${o.tool}:${o.status}:${o.fileTool?.target}`)
  ).toEqual(["bash:ok:echo one", "bash:ok:echo two"]);
});

test("a sub-session whose record cannot be written is refused as a storage failure, not as missing credentials", async () => {
  const store = (fx.host as unknown as { subStore: { write(value: unknown): void } }).subStore;
  vi.spyOn(store, "write").mockImplementation(() => {
    throw new Error("disk full");
  });
  fx.script = [() => runBrief("Anything."), () => ({ text: "main done" })];
  const id = await fx.start(page(), "start one");
  await fx.until(id, ["completed"]);
  const told = fx.lastResult(fx.seen.at(-1) as TranscriptContext);
  expect(told).toMatchObject({ ok: false, status: "error" });
  expect(told.detail).toContain("storage error");
  expect(told.detail).not.toContain("credentials");
  // nothing of it started: the model of the sub-session was never asked
  expect(fx.seen.filter(isSub)).toHaveLength(0);
});
