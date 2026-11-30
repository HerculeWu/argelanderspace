/**
 * A pending replace/clear card ends by itself when the argument graph it showed is changed from outside the Copilot
 * (argument graph ticket 09, review round A; the shared schema, sci-skills alignment ticket 05): the file watcher (a hand edit,
 * an outside tool) and a Work leaving the library announce the change, and each also rechecks the pending cards, as plans and the Writer do. The click
 * still decides (that is tested with the card); these tests are about the card going stale without anyone clicking.
 * Real server (watcher, routes, Copilot host), scripted provider, temporary data directory.
 */
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  buildArgumentPage,
  type ConversationSnapshot,
  type PageContext,
} from "@argelanderspace/contracts";
import {
  argumentFolderPath,
  emptyWork,
  LibraryStore,
  libraryPaths,
  writeArgumentFile,
} from "@argelanderspace/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ProviderSettings } from "../src/providers.js";
import { createServer, type RunningServer } from "../src/server.js";
import { installScriptedModel, type ScriptedModel } from "./copilot-host-fixture.js";
import { plantFifo, stopFifoHelpers } from "./fifo-fixture.js";
import { isolatedGlobalDirs, makeDataDir, stubPipelines, stubSources } from "./helpers.js";

const A = "doi:10.1/a";
const C = "doi:10.1/c";
const BRIDGE = "@article{b1,\n author={Ann},\n title={Gamma},\n year={2001},\n doi={10.1/a}\n}\n";
const choice = { provider: "openai", model: "gpt-4.1", thinking: null };

let dataDir: string;
let server: RunningServer;
let base: string;
let originalEnv: NodeJS.ProcessEnv;
let model: ScriptedModel;

const argument = (id: string, kind: string, extra: object = {}) => ({
  id,
  kind,
  title: `Title ${id}`,
  claim: `Claim ${id}`,
  grounds: [{ text: `Grounds ${id}`, source: "Section 1" }],
  warrant: `Warrant ${id}`,
  backing: "",
  qualifier: "",
  rebuttal: "",
  warrant_implicit: false,
  sources: [],
  cites: [],
  ...extra,
});
const KEYS: Record<string, string> = { [A]: "a2001", [C]: "c2001" };
/** The Work's argument file in the shared schema; the fingerprint a writer would present back. */
function putGraph(workId: string) {
  const out = writeArgumentFile(
    dataDir,
    KEYS[workId] as string,
    {
      version: 1,
      paper: { id: KEYS[workId], title: "A paper" },
      arguments: [
        argument("r-a1", "result"),
        argument("e-a2", "end", { rank: "main", sentence: "S.", reader: "R." }),
      ],
      figures: [],
      edges: [{ from: "r-a1", to: "e-a2", role: "grounds" }],
    },
    null
  );
  if (!("saved" in out)) throw new Error("fixture");
  return out.saved;
}
const fileOf = (workId: string) =>
  join(argumentFolderPath(dataDir, KEYS[workId] as string), "argument.json");

beforeEach(async () => {
  originalEnv = process.env;
  dataDir = makeDataDir();
  process.env = {
    PATH: originalEnv.PATH,
    HOME: dirname(dataDir),
    XDG_CONFIG_HOME: join(dirname(dataDir), "config"),
  };
  const paths = libraryPaths(dataDir);
  const store = LibraryStore.load(paths);
  store.works = [
    { ...emptyWork(A), title: "Alpha galaxies", doi: "10.1/a", cite_key: "a2001", year: 2001 },
    { ...emptyWork(C), title: "Gamma", doi: "10.1/c", cite_key: "c2001", year: 2001 },
  ];
  store.save(paths);
  const settings = new ProviderSettings();
  model = await installScriptedModel(settings, "argument");
  server = createServer({
    globalDirs: isolatedGlobalDirs(),
    dataDir,
    port: 0,
    heartbeatMs: 0,
    webDist: null,
    deps: { makeSources: () => stubSources(), pipelines: stubPipelines() },
    watchIntervalMs: 40,
    providerSettings: settings,
    // the Project folder the Papers live in (the default is the process's working directory)
    projectRoot: dirname(dataDir),
  });
  base = `http://127.0.0.1:${await server.ready()}`;
});
afterEach(async () => {
  await server.close();
  process.env = originalEnv;
  rmSync(dirname(dataDir), { recursive: true, force: true });
  stopFifoHelpers();
  vi.restoreAllMocks();
});

const copilot = (path: string, method = "GET", body?: unknown) =>
  fetch(`${base}/api/copilot${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

/** A conversation whose model asks to clear the Work's graph; resolves when the card is shown. */
async function cardOn(workId: string, fingerprint: string, paper?: string) {
  model.script.push(() => ({
    call: {
      action: "clear",
      ...(paper === undefined ? { workId } : { paper }),
      expectedFingerprint: fingerprint,
    },
  }));
  const view: PageContext = {
    version: 1,
    viewId: randomUUID(),
    revision: 1,
    paneId: 1,
    view: "library",
    status: "unavailable",
    otherPanes: [],
    plan: null,
    library: null,
    argument: buildArgumentPage({
      workId,
      title: "Work",
      phase: "loading",
      graph: null,
      selectedId: null,
    }),
  };
  const created = (await (
    await copilot("/conversations", "POST", { model: choice })
  ).json()) as ConversationSnapshot;
  const id = created.conversation.id;
  await copilot(`/views/${view.viewId}`, "PUT", view);
  const sent = await copilot(`/conversations/${id}/messages`, "POST", {
    clientMessageId: randomUUID(),
    text: "clear it",
    viewId: view.viewId,
    contextRevision: view.revision,
  });
  expect(sent.status).toBe(202);
  const snapshot = async () =>
    (await (await copilot(`/conversations/${id}`)).json()) as ConversationSnapshot;
  await vi.waitFor(async () => expect((await snapshot()).confirmations).toHaveLength(1), {
    timeout: 8000,
  });
  return { id, snapshot };
}

test("a hand edit or CLI write that the watcher notices ends the pending card without a click", async () => {
  const stored = putGraph(A);
  const { snapshot } = await cardOn(A, stored.fingerprint);
  // the content changed under the same fingerprint the card showed: only the file's own content can tell
  const edited = JSON.parse(readFileSync(fileOf(A), "utf8"));
  edited.arguments[0].claim = "edited from outside";
  writeFileSync(fileOf(A), JSON.stringify(edited, null, 2));
  await vi.waitFor(async () => expect((await snapshot()).confirmations).toEqual([]), {
    timeout: 4000,
  });
  const ended = await snapshot();
  expect(ended.messages.flatMap((m) => m.operations ?? []).map((o) => o.status)).toEqual([
    "expired",
  ]);
  // nothing was cleared
  expect(JSON.parse(readFileSync(fileOf(A), "utf8")).arguments).toHaveLength(2);
});

test("the file swapped for a named pipe is not read by the watcher's recheck: the server keeps answering and the card stays for the click to decide", async () => {
  const stored = putGraph(A);
  const original = readFileSync(fileOf(A), "utf8");
  const { snapshot } = await cardOn(A, stored.fingerprint);
  // what a read of the pipe would find is a different file: it would end the card as a change from outside
  plantFifo(fileOf(A), original.replace("Claim r-a1", "Claim edited"));
  // several watcher ticks (40 ms) over the pipe; a read of it would block this whole process
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect((await copilot("/conversations")).status).toBe(200);
  expect((await snapshot()).confirmations).toHaveLength(1);
  expect(lstatSync(fileOf(A)).isFIFO()).toBe(true);
});

test("a Work merge that takes the Work away announces the graph and ends its pending card", async () => {
  const stored = putGraph(C);
  const { snapshot } = await cardOn(C, stored.fingerprint);
  const merged = await fetch(`${base}/api/library/works`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "bib", bib: BRIDGE }),
  });
  expect(merged.status).toBe(200);
  await vi.waitFor(async () => expect((await snapshot()).confirmations).toEqual([]), {
    timeout: 4000,
  });
  expect(
    (await snapshot()).messages.flatMap((m) => m.operations ?? []).map((o) => o.status)
  ).toEqual(["expired"]);
});

test("a Paper's pending clear card ends without a click when the Paper's argument.json is changed from outside (the papers/ watcher)", async () => {
  const root = dirname(dataDir);
  const graph = {
    version: 1,
    paper: { id: "tail-width", title: "Tail widths" },
    arguments: [
      argument("r-a1", "result"),
      argument("e-a2", "end", { rank: "main", sentence: "S.", reader: "R." }),
    ],
    figures: [],
    edges: [{ from: "r-a1", to: "e-a2", role: "grounds" }],
  };
  const file = join(root, "papers", "tail-width", "argument.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(graph, null, 2)}\n`);
  const read = (await (
    await fetch(`${base}/api/research/papers/tail-width`)
  ).json()) as { argument: { fingerprint: string } };
  const { snapshot } = await cardOn(A, read.argument.fingerprint, "tail-width");
  const edited = structuredClone(graph);
  (edited.arguments[0] as { claim: string }).claim = "edited from outside";
  writeFileSync(file, `${JSON.stringify(edited, null, 2)}\n`);
  await vi.waitFor(async () => expect((await snapshot()).confirmations).toEqual([]), {
    timeout: 4000,
  });
  expect(
    (await snapshot()).messages.flatMap((m) => m.operations ?? []).map((o) => o.status)
  ).toEqual(["expired"]);
  expect(JSON.parse(readFileSync(file, "utf8")).arguments).toHaveLength(2);
});
