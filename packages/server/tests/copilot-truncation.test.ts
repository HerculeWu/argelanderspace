/**
 * A reply that ends at the model's output limit (`stopReason: "length"`) is not a finished run, and the maximum output a
 * request asks for is what the window leaves, not the budget's small reserve. End to end on the real seam: a real Pi
 * session, the real routes and history files; only the model is scripted.
 */
import { randomUUID } from "node:crypto";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ConversationSnapshot,
  CopilotRunSchema,
  type PageContext,
  type PlansFile,
  type SubsessionTranscript,
} from "@argelanderspace/contracts";
import { bundledResearchSkillsDir } from "@argelanderspace/infra";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { outputReserve, REPLY_CEILING_TOKENS } from "../src/copilot-window.js";
import { fileToolsDefault } from "../src/file-tools-default.js";
import { type CopilotFixture, openCopilotFixture } from "./copilot-host-fixture.js";

let fx: CopilotFixture;
const here = dirname(fileURLToPath(import.meta.url));
const RESEARCH = bundledResearchSkillsDir(join(here, "..", "..", "app", "dist", "bin.js"));
const VIEW = randomUUID();
const A = "p_0000000a";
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
const page = (revision = 1): PageContext => {
  const file = plansSeed() as unknown as PlansFile;
  return {
    version: 1,
    viewId: VIEW,
    revision,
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
};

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
  for (const dir of [join(fx.root, "project"), fx.dataDir, join(fx.root, "cfg")])
    mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(fx.root, "cfg", "config.toml"),
    `copilot_file_tools = "ask"\nglobal_dir = ${JSON.stringify(join(fx.root, "global"))}\nglobal_cache_dir = ${JSON.stringify(join(fx.root, "cache-global"))}\n`
  );
  mkdirSync(join(fx.root, "global"), { recursive: true });
  mkdirSync(join(fx.root, "cache-global"), { recursive: true });
});
afterEach(async () => {
  fileToolsDefault.value = "off";
  await fx.close();
  vi.restoreAllMocks();
  rmSync(fx.root, { recursive: true, force: true });
});

const snapshot = async (id: string) => (await fx.host.snapshot(id)) as ConversationSnapshot;
const runOf = async (id: string) => (await snapshot(id)).conversation.run;
const json = (value: unknown) => JSON.stringify(value);
const resume = (id: string, revision = 1) =>
  fx.request(`/conversations/${id}/resume`, "POST", {
    clientMessageId: randomUUID(),
    viewId: VIEW,
    contextRevision: revision,
  });

test("a reply cut at the output limit with text and no tool call is a truncated run, not a completed one, and Continue goes on from there", async () => {
  fx.script = [
    () => ({ text: "The plan has three parts: first, the", length: true }),
    () => ({ text: "second and third parts." }),
  ];
  const id = await fx.start(page(), "Describe the plan");
  await fx.until(id, ["truncated", "completed"]);
  const run = await runOf(id);
  expect(run?.status).toBe("truncated");
  expect(run?.error).toBeNull();
  expect(run?.thinkingOnly).toBeUndefined();
  // the reply that was cut is kept as written
  expect((await snapshot(id)).messages.at(-1)?.text).toContain("first, the");
  // nothing continues on its own
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(fx.seen).toHaveLength(1);

  expect((await resume(id)).status).toBe(202);
  await fx.until(id, ["completed"]);
  const asked = json(fx.seen[1]?.messages);
  expect(asked).toContain("output token limit");
  expect(asked).toContain("Continue");
  expect(asked).not.toContain("ended as truncated");
  expect((await snapshot(id)).messages.at(-1)?.text).toBe("second and third parts.");
  // the resume marker says where it came from: the output limit, not an interruption
  const markers = (await snapshot(id)).messages.filter((m) => m.kind === "resume");
  expect(markers).toHaveLength(1);
  expect(markers[0]?.after).toBe("truncated");
});

test("a reply that is only reasoning when it hits the limit says so (thinkingOnly), and the resume asks for the answer", async () => {
  fx.script = [
    () => ({ thinking: "Let me think about the plan at length...", text: "", length: true }),
    () => ({ text: "Here is the answer." }),
  ];
  const id = await fx.start(page(), "Describe the plan");
  await fx.until(id, ["truncated", "completed"]);
  const run = await runOf(id);
  expect(run).toMatchObject({ status: "truncated", error: null, thinkingOnly: true });
  expect((await resume(id)).status).toBe(202);
  await fx.until(id, ["completed"]);
  expect(json(fx.seen[1]?.messages)).toContain("while you were still reasoning");
  // the flag is the truncated run's: the next run does not carry it
  expect((await runOf(id))?.thinkingOnly).toBeUndefined();
});

test("a truncated tool call is not executed and the model gets another turn; when that one is cut too the run is truncated", async () => {
  fx.script = [
    () => ({ tool: "plan", call: { action: "read" }, length: true }),
    () => ({ text: "No tool this time, but", length: true }),
  ];
  const id = await fx.start(page(), "Read the plans");
  await fx.until(id, ["truncated", "completed"]);
  expect((await runOf(id))?.status).toBe("truncated");
  expect(json(fx.seen[1]?.messages)).toContain("the response hit the output token limit");
  expect(
    (await snapshot(id)).messages.flatMap((m) => m.operations ?? []).map((o) => o.status)
  ).not.toContain("ok");

  // a truncated call after which the model finishes normally is a completed run
  const second = await fx.newConversation();
  fx.seen = [];
  fx.script = [
    () => ({ tool: "plan", call: { action: "read" }, length: true }),
    () => ({ text: "Done without it." }),
  ];
  const context = page(2);
  expect((await fx.request(`/views/${VIEW}`, "PUT", context)).status).toBe(200);
  const sent = await fx.request(`/conversations/${second}/messages`, "POST", {
    clientMessageId: randomUUID(),
    text: "Read the plans",
    viewId: VIEW,
    contextRevision: 2,
  });
  expect(sent.status).toBe(202);
  await fx.until(second, ["completed", "truncated"]);
  expect((await runOf(second))?.status).toBe("completed");
});

test("the truncated state survives a restart as it is (not interrupted), a new message starts an ordinary run, and Stop leaves it alone", async () => {
  fx.script = [
    () => ({ text: "A long answer that stops mid-", length: true }),
    () => ({ text: "A fresh answer." }),
  ];
  const id = await fx.start(page(), "Describe the plan");
  await fx.until(id, ["truncated"]);
  // Stop of a run that is not working changes nothing
  expect((await fx.host.stop(id)).conversation.run?.status).toBe("truncated");
  await fx.restart();
  expect((await runOf(id))?.status).toBe("truncated");
  // an ordinary message (not Continue) is a new task and ends as completed
  const context = page(3);
  await fx.request(`/views/${VIEW}`, "PUT", context);
  const sent = await fx.request(`/conversations/${id}/messages`, "POST", {
    clientMessageId: randomUUID(),
    text: "Forget that, give a short one",
    viewId: VIEW,
    contextRevision: 3,
  });
  expect(sent.status).toBe(202);
  await fx.until(id, ["completed"]);
});

test("the run record parses with the new state, and a record written before it still parses", () => {
  expect(
    CopilotRunSchema.parse({
      id: randomUUID(),
      status: "truncated",
      error: null,
      thinkingOnly: true,
    }).status
  ).toBe("truncated");
  expect(
    CopilotRunSchema.parse({ id: randomUUID(), status: "completed", error: null }).status
  ).toBe("completed");
});

test("the request's maximum output is what the window leaves: far above 4096 for a big window, the old reserve or more for a small one", async () => {
  fx.script = [() => ({ text: "ok" })];
  const id = await fx.start(page(), "Hello");
  await fx.until(id, ["completed"]);
  // gpt-4.1 of the test runtime: a window of about a million tokens and a 32 768 output limit
  const big = fx.maxTokens[0] as number;
  expect(big).toBeGreaterThan(4096);
  expect(big).toBeLessThanOrEqual(REPLY_CEILING_TOKENS);

  const runtime = await fx.settings.getRuntime();
  const model = runtime.getModels("openai").find((candidate) => candidate.id === "gpt-4.1");
  if (!model) throw new Error("fixture");
  const original = { contextWindow: model.contextWindow, maxTokens: model.maxTokens };
  try {
    model.contextWindow = 72_000;
    model.maxTokens = 72_000;
    const small = await fx.newConversation();
    fx.script = [() => ({ text: "ok" })];
    fx.seen = [];
    fx.maxTokens.length = 0;
    const context = page(4);
    await fx.request(`/views/${VIEW}`, "PUT", context);
    const sent = await fx.request(`/conversations/${small}/messages`, "POST", {
      clientMessageId: randomUUID(),
      text: "Hello",
      viewId: VIEW,
      contextRevision: 4,
    });
    expect(sent.status).toBe(202);
    await fx.until(small, ["completed"]);
    const asked = fx.maxTokens[0] as number;
    expect(asked).toBeGreaterThanOrEqual(outputReserve(model));
    // a window with this much already in it leaves less than the ceiling
    expect(asked).toBeLessThan(REPLY_CEILING_TOKENS);
    // input and output together stay inside the window (two bytes of JSON per token, 2048 tokens of framing)
    const inputBytes = Buffer.byteLength(json(fx.seen[0]?.messages));
    expect(Math.ceil(inputBytes / 2) + asked + 2048).toBeLessThanOrEqual(model.contextWindow);
  } finally {
    Object.assign(model, original);
  }
});

test("a sub-session whose reply is cut hands back a truncated result: marked in the record, the page's summary and the result the conversation reads", async () => {
  fx.script = [
    () => ({ call: { action: "run", brief: "Write the whole outline." } }),
    () => ({ text: "1. Introduction\n2. Meth", length: true }),
    () => ({ text: "I will do it in smaller steps." }),
  ];
  const id = await fx.start(page(), "Outline the paper");
  await fx.until(id, ["completed"]);
  const [sub] = (await snapshot(id)).subsessions ?? [];
  expect(sub?.status).toBe("truncated");
  expect(sub?.report).toContain("Meth");
  const result = json(fx.seen[2]?.messages);
  expect(result).toContain("output token limit");
  expect(result).toMatch(/truncated/);
  expect(result).toContain("1. Introduction");
  const full = (await (
    await fx.request(`/conversations/${id}/subsessions/${sub?.id}`)
  ).json()) as SubsessionTranscript;
  expect(full.status).toBe("truncated");
  // the operation row of the main conversation is not a success
  const rows = (await snapshot(id)).messages.flatMap((m) => m.operations ?? []);
  expect(rows.find((row) => row.action === "run")?.status).not.toBe("ok");
});

void cpSync;
