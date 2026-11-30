/**
 * Starting a research skill from the Copilot's entry (sci-skills-alignment ticket 11), end to end on the real seam: a real
 * Copilot host (Pi session, routes, history files, the argument store) with a scripted model. A start puts the skill's text
 * into the message that starts it, writes nothing else, and a model that runs the method writes a graph through the
 * `argument` operation into the new store.
 */
import { randomUUID } from "node:crypto";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ConversationSnapshot, ResearchSkillListing } from "@argelanderspace/contracts";
import { bundledResearchSkillsDir } from "@argelanderspace/infra";
import type { TranscriptContext } from "@earendil-works/pi-ai";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fileToolsDefault } from "../src/file-tools-default.js";
import {
  argumentFilePath,
  choice,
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
/** The bundled copy the host uses: a test moves it to another place to look like an installed program that moved. */
let skillsDir = RESEARCH;

const setPermission = (value: string) =>
  writeFileSync(
    configPath,
    `copilot_file_tools = "${value}"\nglobal_dir = ${JSON.stringify(join(H.root, "global"))}\nglobal_cache_dir = ${JSON.stringify(join(H.root, "cache-global"))}\n`
  );

beforeEach(async () => {
  skillsDir = RESEARCH;
  await setup({
    dataDir: (base) => join(base, "project", "literatures"),
    appOptions: (_host, f) => ({
      configPath: join(f.root, "cfg", "config.toml"),
      projectRoot: join(f.root, "project"),
    }),
    setupHost: (host) => host.useResearchSkillsDir(skillsDir),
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
const glossary = () => readFileSync(join(RESEARCH, "GLOSSARY.md"), "utf8");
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
    .map((m) =>
      typeof m.content === "string" ? m.content : (m.content[0] as { text: string }).text
    )
    .filter((part) => part.startsWith("{"))
    .map((part) => {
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
  expect(body.skills.find((s) => s.name === "find-papers")?.unavailable).toBeUndefined();
  expect(body.skills.filter((s) => s.unavailable)).toEqual([]);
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
  setPermission("off");
  const off = await refused("read-a-paper");
  expect(off.status).toBe(400);
  // its own code: a client that does not know the reason still cannot show it as "the model lacks a capability"
  expect(off.body).toMatchObject({ code: "skill_unavailable", reason: "file_tools_off" });
  // find-papers is refused for the same reason and for no other (its ADS step is an operation, not its script)
  const offFind = await refused("find-papers");
  expect(offFind.body).toMatchObject({ code: "skill_unavailable", reason: "file_tools_off" });
  setPermission("ask");
  const unknown = await refused("not-a-skill");
  expect(unknown.status).toBe(400);
  expect(unknown.body.code).toBe("invalid_input");
  // nothing started: no model request, no message in any of the conversations, no graph
  expect(H.seen).toHaveLength(0);
  for (const r of [off, offFind, unknown]) expect((await snapshot(r.id)).messages).toEqual([]);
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
  // 54_000 + 1521: tickets 13 and 14 merged (footprint 94171 B, +2662 B over the 91509 B baseline, x 4/7 = +1521)
  model.contextWindow = 55_521;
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

const settled = (id: string) =>
  vi.waitFor(
    async () =>
      expect(["completed", "failed", "stopped"]).toContain(
        (await snapshot(id)).conversation.run?.status
      ),
    { timeout: 12000 }
  );
const resultsOf = (context: unknown) =>
  JSON.stringify((context as TranscriptContext).messages.filter((m) => m.role === "toolResult"));
const sendPlain = async (id: string, text: string, extra: object = {}) => {
  const view = viewing();
  await H.app.request(`/api/copilot/views/${view.viewId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(view),
  });
  return H.app.request(`/api/copilot/conversations/${id}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientMessageId: randomUUID(),
      text,
      viewId: view.viewId,
      contextRevision: view.revision,
      ...extra,
    }),
  });
};

const BLOCK = "launched_research_skills";
/** The folder block a request opens with (what the application says every turn), or "" when it has none. */
const blockOf = (context: unknown): string => {
  for (const m of (context as TranscriptContext).messages) {
    if (m.role !== "user") continue;
    const text =
      typeof m.content === "string" ? m.content : (m.content[0] as { text: string }).text;
    if (text.startsWith(`<${BLOCK}>`)) return text;
  }
  return "";
};
/** The folder a block names for a skill: the rest of its line. */
const folderIn = (context: unknown, name: string): string =>
  new RegExp(`^- ${name}: (.+)$`, "m").exec(blockOf(context))?.[1] ?? "NO-FOLDER";

test("every skill that can be started is given its folder every turn, and the model reads a file beside its SKILL.md by it", async () => {
  const listing = (await (
    await H.app.request("/api/copilot/research-skills")
  ).json()) as ResearchSkillListing;
  const startable = listing.skills.filter((skill) => !skill.unavailable).map((skill) => skill.name);
  expect(startable.sort()).toEqual(readdirSync(join(RESEARCH, "skills")).sort());
  for (const name of startable) {
    // a reference file the skill names by a relative path (the first one beside its SKILL.md)
    const attached = readdirSync(join(RESEARCH, "skills", name), { withFileTypes: true }).find(
      (entry) => entry.isFile() && entry.name !== "SKILL.md"
    )?.name;
    const reference =
      attached ??
      join("scripts", readdirSync(join(RESEARCH, "skills", name, "scripts"))[0] as string);
    H.seen = [];
    H.script = [
      (context) => ({
        tool: "read",
        call: { path: join(folderIn(context, name), reference) },
      }),
      () => ({ text: "read it" }),
    ];
    const { id, res } = await launch(name, undefined, `Start ${name}.`);
    expect(res.status, name).toBe(202);
    await settled(id);
    // the envelope no longer carries a path; it points at the block, which names the folder of the copy as it is now
    const first = envelopes(H.seen[0] as TranscriptContext)[0]?.launch as unknown as {
      skillFolder?: string;
      note: string;
    };
    expect(first.skillFolder, name).toBeUndefined();
    expect(first.note).toContain(`<${BLOCK}>`);
    expect(folderIn(H.seen[0], name), name).toBe(join(RESEARCH, "skills", name));
    expect(folderIn(H.seen[1], name), name).toBe(join(RESEARCH, "skills", name));
    // the file was read, not refused, and it is the file's own text
    const result = resultsOf(H.seen[1]);
    expect(result, name).not.toContain("only the user starts");
    expect(result, name).not.toContain("NO-FOLDER");
    const firstLine = readFileSync(join(RESEARCH, "skills", name, reference), "utf8").split(
      "\n"
    )[0] as string;
    expect(result, name).toContain(JSON.stringify(firstLine).slice(1, -1).slice(0, 30));
    // the folder is for the model, not for the panel or the history: the mark carries no path
    expect(JSON.stringify((await snapshot(id)).messages[0])).not.toContain(RESEARCH);
    expect(historyText(), name).not.toContain("skillFolder");
  }
});

test("a conversation that started no skill has no folder block", async () => {
  H.script = [() => ({ text: "hello back" })];
  const id = await newConversation();
  expect((await sendPlain(id, "hello")).status).toBe(202);
  await settled(id);
  for (const context of H.seen) expect(JSON.stringify(context)).not.toContain(BLOCK);
});

test("after a compaction the folder of a skill only the user starts is still given, and read by", async () => {
  const filler = (tag: string) => `${tag} ${"lorem ipsum ".repeat(4000)}`;
  H.script = [
    () => ({ text: "started" }),
    () => ({ text: "two" }),
    () => ({ text: "three" }),
    () => ({ text: "four" }),
    // the summary request
    () => ({ text: "SUMMARY of the earlier conversation." }),
    (context) => ({
      tool: "read",
      call: { path: join(folderIn(context, "implement-proposal"), "SKILL.md") },
    }),
    (context) => ({
      tool: "read",
      call: { path: join(folderIn(context, "implement-proposal"), "progress-format.md") },
    }),
    () => ({ text: "done" }),
  ];
  const { id } = await launch("implement-proposal", undefined, "Start implement-proposal.");
  await settled(id);
  for (const tag of ["B", "C", "D"]) {
    expect((await sendPlain(id, filler(tag))).status).toBe(202);
    await settled(id);
  }
  expect(
    (await H.app.request(`/api/copilot/conversations/${id}/compact`, { method: "POST" })).status
  ).toBe(200);
  expect((await sendPlain(id, "read the skill's files")).status).toBe(202);
  await settled(id);
  // after the compaction the text is gone from the history (only the summary's one-line mark), but the block is there
  const after = H.seen[5];
  expect(JSON.stringify(after)).not.toContain("Toulmin");
  expect(folderIn(after, "implement-proposal")).toBe(
    join(RESEARCH, "skills", "implement-proposal")
  );
  expect(resultsOf(H.seen[6])).toContain("implement-proposal");
  expect(resultsOf(H.seen[6])).not.toContain("only the user starts");
  expect(resultsOf(H.seen[7])).toContain("# Progress record");
});

test("the program moved: the model is given the new folder only, an older conversation still loads, and a changed commit is said", async () => {
  const moved = join(H.root, "installed-elsewhere", "sci-skills");
  H.script = [() => ({ text: "started" })];
  const { id } = await launch("implement-proposal", undefined, "Start implement-proposal.");
  await settled(id);
  // a conversation an older version stored: its envelope carries the folder it had then
  const sessions = join(H.dataDir, "copilot", "sessions");
  for (const name of readdirSync(sessions)) {
    const file = join(sessions, name);
    const text = readFileSync(file, "utf8");
    if (!text.includes('\\"adaptation\\":')) continue;
    writeFileSync(
      file,
      text.replace(
        '\\"adaptation\\":',
        '\\"skillFolder\\":\\"/old/place/skills/implement-proposal\\",\\"adaptation\\":'
      )
    );
  }
  cpSync(RESEARCH, moved, { recursive: true });
  skillsDir = moved;
  H.restart();
  H.seen = [];
  H.script = [
    (context) => ({
      tool: "read",
      call: { path: join(folderIn(context, "implement-proposal"), "progress-format.md") },
    }),
    () => ({ text: "read" }),
  ];
  // it loads (the stored field still parses), and shows the same messages
  expect((await snapshot(id)).messages[0]?.launch?.skill).toBe("implement-proposal");
  expect((await sendPlain(id, "go on")).status).toBe(202);
  await settled(id);
  // (the system entry the session stored when the conversation began still lists the two model-invocable skills where they
  // were then: the ticket 02 listing, not a started skill; the messages are what a started skill is given in)
  for (const context of H.seen) {
    const text = JSON.stringify((context as TranscriptContext).messages);
    expect(text).not.toContain("/old/place");
    expect(text).not.toContain(join(RESEARCH, "skills", "implement-proposal"));
    expect(text.split("- implement-proposal: ").length - 1).toBe(1);
  }
  expect(folderIn(H.seen[0], "implement-proposal")).toBe(
    join(moved, "skills", "implement-proposal")
  );
  expect(resultsOf(H.seen[1])).toContain("# Progress record");
  expect(blockOf(H.seen[0])).not.toContain("has changed since");
  // the copy moved again and is a later commit: the place is the current one, and the text's change is said
  const pinned = join(moved, "PINNED.json");
  writeFileSync(
    pinned,
    readFileSync(pinned, "utf8").replace(/("commit":\s*")[0-9a-f]{40}/, `$1${"a".repeat(40)}`)
  );
  H.script = [() => ({ text: "again" })];
  H.seen = [];
  expect((await sendPlain(id, "once more")).status).toBe(202);
  await settled(id);
  expect(blockOf(H.seen[0])).toContain("has changed since it was started");
  expect(folderIn(H.seen[0], "implement-proposal")).toBe(
    join(moved, "skills", "implement-proposal")
  );
});

test("a start never steers a running conversation (busy) and never joins a conversation that already has messages", async () => {
  H.script = [() => ({ hang: true })];
  const running = await newConversation();
  expect((await sendPlain(running, "work on this")).status).toBe(202);
  await vi.waitFor(
    async () => expect((await snapshot(running)).conversation.run?.status).toBe("running"),
    { timeout: 8000 }
  );
  const steered = await sendPlain(running, "now start it", { launch: { skill: "read-a-paper" } });
  expect(steered.status).toBe(409);
  expect(((await steered.json()) as { code: string }).code).toBe("busy");
  // nothing was queued as a steer or written
  expect((await snapshot(running)).messages.map((m) => m.text)).toEqual(["work on this"]);
  await H.app.request(`/api/copilot/conversations/${running}/stop`, { method: "POST" });
  await vi.waitFor(
    async () => expect((await snapshot(running)).conversation.run?.status).toBe("stopped"),
    { timeout: 8000 }
  );

  // an idle conversation with messages: refused with its own reason, nothing written, no model request
  H.seen = [];
  H.script = [() => ({ text: "first" })];
  const used = await newConversation();
  expect((await sendPlain(used, "hello")).status).toBe(202);
  await settled(used);
  const seen = H.seen.length;
  for (const skill of ["read-a-paper", "write-paper"]) {
    const late = await sendPlain(used, "start it", { launch: { skill } });
    expect(late.status).toBe(409);
    const body = (await late.json()) as { code: string; retryable: boolean };
    expect(body).toMatchObject({ code: "launch_not_first", retryable: false });
  }
  expect(H.seen).toHaveLength(seen);
  expect((await snapshot(used)).messages.map((m) => m.text)).toEqual(["hello", "first"]);
  // and a conversation that a skill started takes no second skill
  H.script = [() => ({ text: "started" })];
  const { id } = await launch("read-a-paper");
  await settled(id);
  const second = await sendPlain(id, "and this", { launch: { skill: "write-paper" } });
  expect(((await second.json()) as { code: string }).code).toBe("launch_not_first");
});

test("an empty conversation a refused start left can be discarded; one with messages never is", async () => {
  H.script = [() => ({ text: "never" })];
  setPermission("off");
  const { id, res } = await launch("read-a-paper");
  setPermission("ask");
  expect(res.status).toBe(400);
  expect((await snapshot(id)).messages).toEqual([]);
  const discard = (target: string) =>
    H.app.request(`/api/copilot/conversations/${target}/discard-empty`, { method: "POST" });
  expect((await discard(id)).status).toBe(200);
  expect((await H.app.request(`/api/copilot/conversations/${id}`)).status).toBe(404);
  expect(
    (
      (await (await H.app.request("/api/copilot/conversations")).json()) as {
        conversations: { id: string }[];
      }
    ).conversations.map((c) => c.id)
  ).not.toContain(id);
  // one that has a message stays, whatever the request says
  H.script = [() => ({ text: "answer" })];
  const kept = await newConversation();
  await sendPlain(kept, "hello");
  await settled(kept);
  const refused = await discard(kept);
  expect(refused.status).toBe(409);
  expect((await snapshot(kept)).messages.map((m) => m.text)).toEqual(["hello", "answer"]);
  // and a started skill's conversation too
  const started = await launch("read-a-paper");
  await settled(started.id);
  expect((await discard(started.id)).status).toBe(409);
  expect((await snapshot(started.id)).messages[0]?.launch?.skill).toBe("read-a-paper");
});

test("a sub-session shares the launching conversation's started skills: it reads that skill's SKILL.md, not another's", async () => {
  const own = join(RESEARCH, "skills", "build-paper-argument", "SKILL.md");
  const other = join(RESEARCH, "skills", "write-paper", "SKILL.md");
  H.script = [
    // the conversation delegates
    () => ({
      tool: "subsession",
      call: { action: "run", brief: "Read the skill and report its title." },
    }),
    // the sub-session reads the skill the conversation started, then one it did not
    () => ({ tool: "read", call: { path: own } }),
    () => ({ tool: "read", call: { path: other } }),
    () => ({ text: "REPORT: done" }),
    () => ({ text: "all done" }),
  ];
  const { id } = await launch("build-paper-argument", undefined, "Start build-paper-argument.");
  await settled(id);
  const subRequests = H.seen.slice(1, 4);
  // the sub-session is given the folder of the skill its conversation started, as the conversation is
  expect(folderIn(subRequests[0], "build-paper-argument")).toBe(
    join(RESEARCH, "skills", "build-paper-argument")
  );
  expect(resultsOf(subRequests[1])).toContain("# build-paper-argument");
  const refused = resultsOf(subRequests[2]);
  expect(refused).toContain("only the user starts");
  expect(refused).not.toContain("# write-paper");
});

test("after a compaction the conversation still reads the SKILL.md it started, and still not another's", async () => {
  const own = join(RESEARCH, "skills", "build-paper-argument", "SKILL.md");
  const other = join(RESEARCH, "skills", "write-paper", "SKILL.md");
  const filler = (tag: string) => `${tag} ${"lorem ipsum ".repeat(4000)}`;
  H.script = [
    () => ({ text: "started" }),
    () => ({ text: "two" }),
    () => ({ text: "three" }),
    () => ({ text: "four" }),
    // the summary request
    () => ({ text: "SUMMARY of the earlier conversation." }),
    () => ({ tool: "read", call: { path: own } }),
    () => ({ tool: "read", call: { path: other } }),
    () => ({ text: "done" }),
  ];
  const { id } = await launch(
    "build-paper-argument",
    [{ kind: "work", id: WORK }],
    "Start build-paper-argument."
  );
  await settled(id);
  for (const tag of ["B", "C", "D"]) {
    expect((await sendPlain(id, filler(tag))).status).toBe(202);
    await settled(id);
  }
  const compacted = await H.app.request(`/api/copilot/conversations/${id}/compact`, {
    method: "POST",
  });
  expect(compacted.status).toBe(200);
  const summaryInput = JSON.stringify(H.seen[4]);
  // the summary is told which skill was started and for which objects, not given the skill's text
  expect(summaryInput).toContain(
    `[research skill started: build-paper-argument; objects: work:${WORK}]`
  );
  expect(summaryInput).not.toContain("Toulmin");
  expect((await snapshot(id)).compactions).toHaveLength(1);
  expect((await sendPlain(id, "read the skill again")).status).toBe(202);
  await settled(id);
  expect(resultsOf(H.seen[6])).toContain("# build-paper-argument");
  const refused = resultsOf(H.seen[7]);
  expect(refused).toContain("only the user starts");
});

test("a label of 120 astral characters is accepted (counted in code points), a bidirectional or zero-width one reaches neither the model nor the panel", async () => {
  H.script = [() => ({ text: "ok" })];
  const astral = await launch("read-a-paper", [{ kind: "work", id: WORK, label: "𝒜".repeat(120) }]);
  expect(astral.res.status).toBe(202);
  await settled(astral.id);
  const tooLong = await launch("read-a-paper", [
    { kind: "work", id: WORK, label: "𝒜".repeat(121) },
  ]);
  expect(tooLong.res.status).toBe(400);
  H.seen = [];
  H.script = [() => ({ text: "ok" })];
  const hostile = await launch("read-a-paper", [
    { kind: "work", id: WORK, label: "a\u202Eb\u200Bc\u2028d" },
  ]);
  expect(hostile.res.status).toBe(202);
  await settled(hostile.id);
  expect(envelopes(H.seen[0] as TranscriptContext)[0]?.launch?.objects).toEqual([
    { kind: "work", id: WORK, label: "a b c d" },
  ]);
  expect(JSON.stringify((await snapshot(hostile.id)).messages[0]?.launch)).toContain(
    '"label":"a b c d"'
  );
});

/** The two files a conversation is made of, by the host's own folders. */
const stored = () => ({
  records: readdirSync(join(H.dataDir, "copilot", "conversations")),
  sessions: readdirSync(join(H.dataDir, "copilot", "sessions")),
});
const publishView = async () => {
  const view = viewing();
  await H.app.request(`/api/copilot/views/${view.viewId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(view),
  });
  return view;
};
const code = (promise: Promise<unknown>) =>
  promise.then(
    () => "ok",
    (error: { code?: string }) => error?.code ?? "threw"
  );

test("an operation queued behind a discard of the same empty conversation finds it gone and writes nothing", async () => {
  H.script = [() => ({ text: "never" })];
  const view = await publishView();
  // discard, then a send that already holds the conversation and waits for the lock
  const first = await newConversation();
  const discarding = code(H.host.discardEmpty(first));
  const sending = code(
    H.host.send(first, {
      clientMessageId: randomUUID(),
      text: "typed in another window",
      viewId: view.viewId,
      contextRevision: view.revision,
    } as never)
  );
  expect([await discarding, await sending]).toEqual(["ok", "not_found"]);
  // and a model choice queued the same way
  const second = await newConversation();
  const discardingToo = code(H.host.discardEmpty(second));
  const selecting = code(H.host.selectModel(second, { ...choice } as never));
  expect([await discardingToo, await selecting]).toEqual(["ok", "not_found"]);
  // nothing was left behind: no record, no history, no request, and the id answers "not found", not "storage"
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(stored()).toEqual({ records: [], sessions: [] });
  expect(H.seen).toHaveLength(0);
  for (const id of [first, second]) {
    expect((await H.app.request(`/api/copilot/conversations/${id}`)).status).toBe(404);
    expect(
      (await H.app.request(`/api/copilot/conversations/${id}/discard-empty`, { method: "POST" }))
        .status
    ).toBe(404);
  }
  H.restart();
  expect(stored()).toEqual({ records: [], sessions: [] });
});

test("a send that got the lock first keeps the conversation: the discard queued behind it is refused as busy", async () => {
  H.script = [() => ({ text: "answer" })];
  const view = await publishView();
  const id = await newConversation();
  const sending = code(
    H.host.send(id, {
      clientMessageId: randomUUID(),
      text: "hello",
      viewId: view.viewId,
      contextRevision: view.revision,
    } as never)
  );
  const discarding = code(H.host.discardEmpty(id));
  expect([await sending, await discarding]).toEqual(["ok", "busy"]);
  await settled(id);
  expect((await snapshot(id)).messages.map((m) => m.text)).toEqual(["hello", "answer"]);
  expect(stored().records).toHaveLength(1);
});

test("a label with nothing visible left is no label: nothing empty is stored, the panel shows the id", async () => {
  H.script = [() => ({ text: "ok" })];
  const tags = String.fromCodePoint(0xe0041, 0xe0042);
  const { id, res } = await launch("read-a-paper", [{ kind: "work", id: WORK, label: `​‮${tags}` }]);
  expect(res.status).toBe(202);
  await settled(id);
  expect(envelopes(H.seen[0] as TranscriptContext)[0]?.launch?.objects).toEqual([
    { kind: "work", id: WORK },
  ]);
  expect((await snapshot(id)).messages[0]?.launch?.objects).toEqual([{ kind: "work", id: WORK }]);
});

test("the listing of the skills the model may call gives their places as the program has them now: an older conversation's stored system message is not the source", async () => {
  H.script = [() => ({ text: "one" })];
  const id = await newConversation();
  expect((await sendPlain(id, "hello")).status).toBe(202);
  await settled(id);
  const locations = (context: unknown): string[] =>
    (context as TranscriptContext).messages
      .filter((m) => m.role === "system")
      .flatMap((m) => [...JSON.stringify(m).matchAll(/<location>([^<]+)<\/location>/g)])
      .map((found) => found[1] as string);
  // as the conversation began: the places in the copy it was begun with
  expect(locations(H.seen[0]).length).toBeGreaterThanOrEqual(2);
  expect(locations(H.seen[0]).every((place) => place.startsWith(join(RESEARCH, "skills")))).toBe(
    true
  );
  // the program moved (an installation elsewhere): the stored message still says the old place, the model is given the new
  const moved = join(H.root, "installed-elsewhere", "sci-skills");
  cpSync(RESEARCH, moved, { recursive: true });
  skillsDir = moved;
  H.restart();
  H.seen = [];
  H.script = [() => ({ text: "two" })];
  expect((await sendPlain(id, "again")).status).toBe(202);
  await settled(id);
  const seen = locations(H.seen[0]);
  expect(seen.length).toBeGreaterThanOrEqual(2);
  expect(seen.filter((place) => !place.startsWith(join(moved, "skills")))).toEqual([]);
  expect(JSON.stringify((H.seen[0] as TranscriptContext).messages)).not.toContain(
    join(RESEARCH, "skills")
  );
  // the stored history itself is not rewritten: the file keeps what it was begun with
  expect(historyText()).toContain(join(RESEARCH, "skills", "read-a-paper", "SKILL.md"));
  // and the user-only skills are listed nowhere in either (the guarantee of the explicit start)
  for (const name of ["build-argument-library", "write-paper", "research-proposal"])
    expect(JSON.stringify((H.seen[0] as TranscriptContext).messages)).not.toContain(
      `<name>${name}</name>`
    );
});
