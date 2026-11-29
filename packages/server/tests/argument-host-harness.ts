/**
 * The argument tests' view of the shared Copilot host fixture (`copilot-host-fixture.ts`): a real Copilot host (real Pi
 * session, HTTP routes and argument-graph store) with a scripted model provider, an isolated data directory and an
 * isolated HOME. `H` forwards to the fixture `setup()` opens; this file adds the argument suites' library seed, page and
 * conversation helpers on top.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildArgumentPage,
  type CopilotConfirmation,
  type PageContext,
} from "@argelanderspace/contracts";
import type { TranscriptContext } from "@earendil-works/pi-ai";
import { expect, vi } from "vitest";
import {
  type CopilotFixture,
  type CopilotFixtureOptions,
  openCopilotFixture,
  type ScriptStep,
} from "./copilot-host-fixture.js";

// biome-ignore lint: probe
export type Loose = Record<string, any>;
export const WORK = "doi:10.1000/w1";
export const OTHER = "doi:10.1000/w2";
export const choice = { provider: "openai", model: "gpt-4.1", thinking: null };

let fx: CopilotFixture;
/** Forwards to the open fixture, so a suite writes `H.script = [...]` and reads `H.host`. */
export const H = {
  get root() {
    return fx.root;
  },
  get dataDir() {
    return fx.dataDir;
  },
  get statusDir() {
    return fx.statusDir;
  },
  get host() {
    return fx.host;
  },
  get app() {
    return fx.app;
  },
  get settings() {
    return fx.settings;
  },
  get paths() {
    return fx.paths;
  },
  get broadcasts() {
    return fx.broadcasts;
  },
  get script() {
    return fx.script;
  },
  set script(steps: ScriptStep[]) {
    fx.script = steps;
  },
  /** A new host over the same data folder, as after a restart: what it knows is only what is on disk. */
  restart: () => fx.restart(),
  get seen() {
    return fx.seen;
  },
  set seen(contexts: TranscriptContext[]) {
    fx.seen = contexts;
  },
};
const work = (n: number, extra: object = {}) => ({
  id: `doi:10.1000/w${n}`,
  title: `Work number ${n}`,
  authors: [`Author${n}`],
  year: 2000 + n,
  venue: "MNRAS",
  type: "article",
  doi: `10.1000/w${n}`,
  cite_key: `author${n}`,
  doc_ids: [],
  ...extra,
});
const seedLibrary = () => ({
  version: 1,
  project: { name: "Synthetic", short: "S", field: "" },
  works: [work(1, { doc_ids: ["d1", "d2"] }), work(2), work(3, { doc_ids: ["e1"] })],
});
export const writeLibrary = () =>
  writeFileSync(H.paths.libraryJson, JSON.stringify(seedLibrary(), null, 2));
export const request = (path: string, method = "GET", body?: unknown) =>
  fx.request(path, method, body);
export const lastResult = (context: TranscriptContext) => {
  const last = context.messages.filter((m) => m.role === "toolResult").at(-1);
  if (last?.role !== "toolResult") throw new Error("no tool result yet");
  const part = last.content[0];
  const text = part && part.type === "text" ? part.text : "{}";
  try {
    return JSON.parse(text);
  } catch {
    return { status: "RAW", detail: text.slice(0, 300) };
  }
};
export async function setup(extra: Partial<CopilotFixtureOptions> = {}) {
  fx = await openCopilotFixture({
    tool: "argument",
    library: seedLibrary(),
    tolerateCloseErrors: true,
    ...extra,
  });
}
export async function teardown() {
  await fx.close();
  vi.restoreAllMocks();
}
/** The cite key of `WORK` (the argument library's folder name). */
export const KEY = "author1";
/** A valid card of the shared schema (kind `result`, id `r-<id>`) with texts that carry their id. */
export const cardOf = (id: string, extra: Record<string, unknown> = {}) => ({
  id: `r-${id}`,
  kind: "result",
  title: `Title ${id}`,
  claim: `Claim ${id}`,
  grounds: [{ text: `Grounds ${id}`, source: "Section 1" }],
  warrant: `Warrant ${id}`,
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: [],
  cites: [],
  ...extra,
});
/** The one main End every valid file needs. */
export const endOf = (id = "top", extra: Record<string, unknown> = {}) => ({
  ...cardOf(id, { kind: "end", rank: "main", sentence: `Sentence ${id}`, reader: `Reader ${id}` }),
  id: `e-${id}`,
  ...extra,
});
/** A valid file: a chain of `result` cards `r-<id>` each feeding the next, the last feeding the main End `e-top`. */
export const fileOfIds = (
  ids: string[],
  key = KEY
): {
  version: 1;
  paper: { id: string; title: string };
  arguments: Record<string, unknown>[];
  figures: never[];
  edges: { from: string; to: string; role: "grounds" }[];
} => ({
  version: 1,
  paper: { id: key, title: "A paper" },
  arguments: [...ids.map((id) => cardOf(id)), endOf()],
  figures: [],
  edges: [...ids, "top"].slice(1).map((id, i) => ({
    from: `r-${ids[i]}`,
    to: id === "top" ? "e-top" : `r-${id}`,
    role: "grounds" as const,
  })),
});
export const argumentFilePath = (key = KEY) =>
  join(H.dataDir, "argument-library", key, "argument.json");
/** What the page does to save: a whole-file PUT carrying the fingerprint it read (null: it read no file). */
export async function userPuts(
  next: unknown,
  expectedFingerprint: string | null,
  expectStatus = 200,
  workId = WORK
) {
  const res = await H.app.request(`/api/works/${encodeURIComponent(workId)}/argument`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ argument: next, expected_fingerprint: expectedFingerprint }),
  });
  expect(res.status).toBe(expectStatus);
  return (await res.json()) as { fingerprint: string; changed: boolean };
}
/** The stored `argument.json` as a value, `null` when there is none. */
export const disk = (key = KEY) => {
  try {
    return JSON.parse(readFileSync(argumentFilePath(key), "utf8"));
  } catch {
    return null;
  }
};
export const bytes = (key = KEY) => {
  try {
    return readFileSync(argumentFilePath(key), "utf8");
  } catch {
    return "";
  }
};
export function viewing(
  viewId: string = randomUUID(),
  revision = 1,
  page?: PageContext["argument"]
): PageContext {
  const argument =
    page ??
    buildArgumentPage({
      workId: WORK,
      title: "Work number 1",
      phase: "loading",
      graph: null,
      selectedId: null,
    });
  return {
    version: 1,
    viewId,
    revision,
    paneId: 1,
    view: "library",
    status: page && (page.phase === "ready" || page.phase === "empty") ? "complete" : "unavailable",
    otherPanes: [],
    plan: null,
    library: null,
    argument,
  } as PageContext;
}
export const newConversation = () => fx.newConversation();
export async function send(id: string, view: PageContext, text = "do it") {
  expect((await request(`/views/${view.viewId}`, "PUT", view)).status).toBe(200);
  return request(`/conversations/${id}/messages`, "POST", {
    clientMessageId: randomUUID(),
    text,
    viewId: view.viewId,
    contextRevision: view.revision,
  });
}
export const start = (view: PageContext, text = "Organize the argument graph of this paper") =>
  fx.start(view, text);
export const runStatus = async (id: string) => (await H.host.snapshot(id)).conversation.run?.status;
export const until = (id: string, wanted: string[]) => fx.until(id, wanted);
export async function run(steps: ScriptStep[], view: PageContext = viewing()) {
  H.script = steps;
  H.seen = [];
  const id = await start(view);
  await until(id, ["completed", "failed", "stopped"]);
  const results = H.seen.slice(1).map((context) => lastResult(context));
  return { id, results, view };
}
export const card = (id: string) => fx.card(id);
export const answer = (
  confirmation: CopilotConfirmation,
  view: PageContext,
  decision: "approve" | "decline",
  over: Record<string, unknown> = {}
) => fx.answer(confirmation, view.viewId, decision, over);
export const call = (action: string, over: Record<string, unknown> = {}) => ({
  call: { action, workId: WORK, ...over },
});
export const changed = () => H.broadcasts.filter((m) => m.type === "argument.changed");
