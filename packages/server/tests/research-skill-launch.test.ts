/**
 * Starting a research skill from the Copilot's entry (sci-skills-alignment ticket 11), end to end on the real seam: a real
 * Copilot host (Pi session, routes, history files, the argument store) with a scripted model. A start puts the skill's text
 * into the message that starts it, writes nothing else, and a model that runs the method writes a graph through the
 * `argument` operation into the new store.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ConversationSnapshot, ResearchSkillListing } from "@argelanderspace/contracts";
import { bundledResearchSkillsDir } from "@argelanderspace/infra";
import type { TranscriptContext } from "@earendil-works/pi-ai";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fileToolsDefault } from "../src/file-tools-default.js";
import {
  argumentFilePath,
  disk,
  fileOfIds,
  H,
  KEY,
  lastResult,
  newConversation,
  setup,
  teardown,
  viewing,
  WORK,
} from "./argument-host-harness.js";

const here = dirname(fileURLToPath(import.meta.url));
const RESEARCH = bundledResearchSkillsDir(
  join(here, "..", "..", "app", "dist", "bin.js")
) as string;
let configPath: string;

const setPermission = (value: string) =>
  writeFileSync(
    configPath,
    `copilot_file_tools = "${value}"\nglobal_dir = ${JSON.stringify(join(H.root, "global"))}\nglobal_cache_dir = ${JSON.stringify(join(H.root, "cache-global"))}\n`
  );

beforeEach(async () => {
  await setup({
    dataDir: (base) => join(base, "project", "literatures"),
    appOptions: (_host, f) => ({
      configPath: join(f.root, "cfg", "config.toml"),
      projectRoot: join(f.root, "project"),
    }),
    setupHost: (host) => host.useResearchSkillsDir(RESEARCH),
  });
  configPath = join(H.root, "cfg", "config.toml");
  for (const dir of [join(H.root, "cfg"), join(H.root, "global"), join(H.root, "cache-global")])
    mkdirSync(dir, { recursive: true });
  setPermission("ask");
});
afterEach(async () => {
  fileToolsDefault.value = "off";
  await teardown();
  rmSync(H.root, { recursive: true, force: true });
});

const skillText = (name: string) =>
  readFileSync(join(RESEARCH, "skills", name, "SKILL.md"), "utf8");
const glossary = () => readFileSync(join(RESEARCH, "GLOSSARY.md"), "utf8").trim();
const historyText = () => {
  const dir = join(H.dataDir, "copilot", "sessions");
  return readdirSync(dir)
    .map((name) => readFileSync(join(dir, name), "utf8"))
    .join("\n");
};
/** The envelopes of the user messages a request carried, parsed (the text is what the model reads). */
const envelopes = (context: TranscriptContext) =>
  context.messages
    .filter((m) => m.role === "user")
    .map((m) => {
      const part =
        typeof m.content === "string" ? m.content : (m.content[0] as { text: string }).text;
      return JSON.parse(part) as {
        launch?: {
          skill: string;
          skillText: string;
          glossary: string;
          adaptation: string;
          objects?: { id: string }[];
        };
        text: string;
      };
    });

/** The message the entry sends: a new conversation and a start message that carries the skill's name and its objects. */
async function launch(
  skill: string,
  objects: object[] | undefined = [{ kind: "work", id: WORK, label: "Work number 1" }],
  text = "Start the research skill read-a-paper."
) {
  const created = await newConversation();
  const view = viewing();
  expect(
    (
      await H.app.request(`/api/copilot/views/${view.viewId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(view),
      })
    ).status
  ).toBe(200);
  const res = await H.app.request(`/api/copilot/conversations/${created}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientMessageId: randomUUID(),
      text,
      viewId: view.viewId,
      contextRevision: view.revision,
      launch: { skill, ...(objects ? { objects } : {}) },
    }),
  });
  return { id: created, res, view };
}
const snapshot = async (id: string) => (await H.host.snapshot(id)) as ConversationSnapshot;

test("the entry's list is the bundled folder: who starts each, and why one cannot start", async () => {
  const body = (await (
    await H.app.request("/api/copilot/research-skills")
  ).json()) as ResearchSkillListing;
  expect(body.fileTools).toBe("ask");
  expect(body.skills.map((s) => s.name).sort()).toEqual(
    readdirSync(join(RESEARCH, "skills")).sort()
  );
  expect(
    body.skills
      .filter((s) => s.userOnly)
      .map((s) => s.name)
      .sort()
  ).toEqual([
    "build-argument-library",
    "build-paper-argument",
    "calibrate-to-library",
    "implement-proposal",
    "research-proposal",
    "write-paper",
  ]);
  expect(body.skills.find((s) => s.name === "find-papers")?.unavailable).toBe("ads_pending");
  setPermission("off");
  const off = (await (
    await H.app.request("/api/copilot/research-skills")
  ).json()) as ResearchSkillListing;
  expect(off.fileTools).toBe("off");
  expect(off.skills.every((s) => s.unavailable === "file_tools_off")).toBe(true);
});

test("start read-a-paper from the entry, the model reads by the skill's method and writes one graph through the argument operation", async () => {
  const file = fileOfIds(["a", "b"]);
  H.script = [
    () => ({
      call: {
        action: "replace",
        workId: WORK,
        expectedFingerprint: null,
        graph: { arguments: file.arguments, edges: file.edges },
      },
    }),
    () => ({ text: "The graph is written." }),
  ];
  const { id, res } = await launch("read-a-paper");
  expect(res.status).toBe(202);
  await vi.waitFor(
    async () => expect((await snapshot(id)).conversation.run?.status).toBe("completed"),
    {
      timeout: 8000,
    }
  );
  // the first request carries the skill as shipped, the vocabulary and the adaptation, and the object as data
  const first = envelopes(H.seen[0] as TranscriptContext)[0];
  expect(first?.launch?.skillText).toBe(skillText("read-a-paper"));
  expect(first?.launch?.glossary).toBe(glossary());
  expect(first?.launch?.adaptation).toContain("reader read");
  expect(first?.launch?.objects?.[0]?.id).toBe(WORK);
  expect(first?.text).toBe("Start the research skill read-a-paper.");
  // the graph is in the new store, written by the operation, not by a file tool
  expect(lastResult(H.seen[1] as TranscriptContext).status).toBe("ok");
  expect(disk(KEY)).toMatchObject({ version: 1, paper: { id: KEY } });
  expect(argumentFilePath()).toContain(join("literatures", "argument-library", KEY));
  const ops = (await snapshot(id)).messages.flatMap((m) => m.operations ?? []);
  expect(ops.map((o) => `${o.tool}.${o.action}:${o.status}`)).toEqual(["argument.replace:ok"]);
  // what the user sees: the message and a launch mark with the pinned commit and the object, not the skill's text
  const shown = (await snapshot(id)).messages[0];
  expect(shown?.text).toBe("Start the research skill read-a-paper.");
  expect(shown?.launch).toMatchObject({
    skill: "read-a-paper",
    objects: [{ kind: "work", id: WORK }],
  });
  expect(JSON.stringify(shown)).not.toContain("Toulmin");
  // kept with the message: every later turn of the conversation has it too, and the history file holds it
  expect(envelopes(H.seen[1] as TranscriptContext)[0]?.launch?.skillText).toBe(
    skillText("read-a-paper")
  );
  expect(historyText()).toContain('\\"skill\\":\\"read-a-paper\\"');
});

test("a conversation that started a skill loads again from its history after a restart, and an older one without a launch still loads", async () => {
  H.script = [() => ({ text: "Ready." })];
  const { id } = await launch("read-a-paper");
  await vi.waitFor(
    async () => expect((await snapshot(id)).conversation.run?.status).toBe("completed"),
    { timeout: 8000 }
  );
  const plain = await newConversation();
  H.script = [() => ({ text: "Plain." })];
  const view = viewing();
  await H.app.request(`/api/copilot/views/${view.viewId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(view),
  });
  await H.app.request(`/api/copilot/conversations/${plain}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientMessageId: randomUUID(),
      text: "plain",
      viewId: view.viewId,
      contextRevision: view.revision,
    }),
  });
  await vi.waitFor(
    async () => expect((await snapshot(plain)).conversation.run?.status).toBe("completed"),
    { timeout: 8000 }
  );
  const before = (await snapshot(id)).messages.map((m) => [m.role, m.text, m.launch?.skill]);
  // a restarted host reads both from disk
  H.restart();
  const reopened = await H.host.snapshot(id);
  expect(reopened.messages.map((m) => [m.role, m.text, m.launch?.skill])).toEqual(before);
  expect(before[0]).toEqual(["user", "Start the research skill read-a-paper.", "read-a-paper"]);
  expect((await snapshot(plain)).messages[0]?.launch).toBeUndefined();
});

test("a start that cannot start is refused with its reason and writes nothing", async () => {
  H.script = [() => ({ text: "never" })];
  const refused = async (skill: string) => {
    const { id, res } = await launch(skill);
    const body = (await res.json()) as { code: string; reason?: string };
    return { id, status: res.status, body };
  };
  const findPapers = await refused("find-papers");
  expect(findPapers.status).toBe(400);
  expect(findPapers.body).toMatchObject({ code: "capabilities", reason: "ads_pending" });
  setPermission("off");
  const off = await refused("read-a-paper");
  expect(off.body).toMatchObject({ code: "capabilities", reason: "file_tools_off" });
  setPermission("ask");
  const unknown = await refused("not-a-skill");
  expect(unknown.status).toBe(400);
  expect(unknown.body.code).toBe("invalid_input");
  // nothing started: no model request, no message in any of the conversations, no graph
  expect(H.seen).toHaveLength(0);
  for (const r of [findPapers, off, unknown]) expect((await snapshot(r.id)).messages).toEqual([]);
  expect(disk(KEY)).toBeNull();
});

test("a label or an object id that would carry control characters or a long text is refused or kept short, never made an instruction", async () => {
  const long = await launch("read-a-paper", [{ kind: "work", id: WORK, label: "x".repeat(121) }]);
  expect(long.res.status).toBe(400);
  const control = await launch("read-a-paper", [{ kind: "work", id: `${WORK}\n`, label: "t" }]);
  expect(control.res.status).toBe(400);
  const many = await launch(
    "read-a-paper",
    Array.from({ length: 6 }, (_, i) => ({ kind: "work", id: `w${i}` }))
  );
  expect(many.res.status).toBe(400);
});

test("a user-only skill cannot be loaded by the model in another conversation; the conversation that started it reads it", async () => {
  const path = join(RESEARCH, "skills", "build-paper-argument", "SKILL.md");
  H.script = [
    () => ({ tool: "read", call: { path } }),
    () => ({ tool: "read", call: { path: join(RESEARCH, "skills", "read-a-paper", "SKILL.md") } }),
    () => ({ text: "done" }),
  ];
  const plain = await newConversation();
  const view = viewing();
  await H.app.request(`/api/copilot/views/${view.viewId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(view),
  });
  await H.app.request(`/api/copilot/conversations/${plain}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientMessageId: randomUUID(),
      text: "load it",
      viewId: view.viewId,
      contextRevision: view.revision,
    }),
  });
  await vi.waitFor(
    async () => expect((await snapshot(plain)).conversation.run?.status).toBe("completed"),
    { timeout: 8000 }
  );
  const refused = JSON.stringify(
    (H.seen[1] as TranscriptContext).messages.filter((m) => m.role === "toolResult")
  );
  expect(refused).toContain("only the user starts");
  expect(refused).not.toContain("# build-paper-argument");
  // a model-invocable skill is read as before
  expect(
    JSON.stringify((H.seen[2] as TranscriptContext).messages.filter((m) => m.role === "toolResult"))
  ).toContain("# read-a-paper");
  // the conversation that the user started it in reads it (after a compaction the text may be gone; the file is still there)
  H.seen = [];
  H.script = [() => ({ tool: "read", call: { path } }), () => ({ text: "read it" })];
  const { id } = await launch("build-paper-argument", undefined, "Start build-paper-argument.");
  await vi.waitFor(
    async () => expect((await snapshot(id)).conversation.run?.status).toBe("completed"),
    { timeout: 8000 }
  );
  expect(
    JSON.stringify((H.seen[1] as TranscriptContext).messages.filter((m) => m.role === "toolResult"))
  ).toContain("# build-paper-argument");
});

test("a start the model's window cannot hold is refused as capacity, nothing is cut and nothing is written", async () => {
  const found = (await H.settings.getRuntime()).getModels("openai").find((m) => m.id === "gpt-4.1");
  if (!found) throw new Error("fixture model");
  const model = found;
  const original = { contextWindow: model.contextWindow, maxTokens: model.maxTokens };
  // a window that takes a plain message (the instruction, the tools and a few words) but not the skill's text beside it
  model.contextWindow = 54_000;
  model.maxTokens = 1024;
  try {
    H.script = [() => ({ text: "plain" })];
    const plain = await newConversation();
    const view = viewing();
    await H.app.request(`/api/copilot/views/${view.viewId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(view),
    });
    const sent = await H.app.request(`/api/copilot/conversations/${plain}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientMessageId: randomUUID(),
        text: "hi",
        viewId: view.viewId,
        contextRevision: view.revision,
      }),
    });
    expect(sent.status).toBe(202);
    await vi.waitFor(
      async () => expect((await snapshot(plain)).conversation.run?.status).toBe("completed"),
      { timeout: 8000 }
    );
    const seen = H.seen.length;
    const { id, res } = await launch("write-paper", undefined, "Start write-paper.");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe("capacity");
    expect((await snapshot(id)).messages).toEqual([]);
    expect(H.seen).toHaveLength(seen);
  } finally {
    Object.assign(model, original);
  }
});
