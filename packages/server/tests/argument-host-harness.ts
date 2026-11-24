/**
 * The argument tests' view of the shared Copilot host fixture (`copilot-host-fixture.ts`): a real Copilot host (real Pi
 * session, HTTP routes and argument-graph store) with a scripted model provider, an isolated data directory and an
 * isolated HOME. `H` forwards to the fixture `setup()` opens; this file adds the argument suites' library seed, page and
 * conversation helpers on top.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import {
  type ArgumentGraph,
  buildArgumentPage,
  type CopilotConfirmation,
  type PageContext,
} from "@argelanderspace/contracts";
import { argumentGraphPath, loadArgumentGraph } from "@argelanderspace/core";
import type { TranscriptContext } from "@earendil-works/pi-ai";
import { expect, vi } from "vitest";
import {
  type CopilotFixture,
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
export async function setup() {
  fx = await openCopilotFixture({
    tool: "argument",
    library: seedLibrary(),
    tolerateCloseErrors: true,
  });
}
export async function teardown() {
  await fx.close();
  vi.restoreAllMocks();
}
export const arg = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: `Title ${id}`,
  claim: `Claim ${id}`,
  grounds: `Grounds ${id}`,
  warrant: `Warrant ${id}`,
  backing: "",
  qualifier: "",
  rebuttal: "",
  warrant_implicit: false,
  kind: "normal" as const,
  sources: [],
  ...extra,
});
export const graph = (ids: string[], rev = 0, workId = WORK): ArgumentGraph =>
  ({
    version: 1,
    rev,
    work_id: workId,
    arguments: ids.map((id) => arg(id)),
    edges: ids
      .slice(1)
      .map((id, i) => ({ from: id, to: ids[i] as string, role: "grounds" as const })),
  }) as ArgumentGraph;
export async function userPuts(next: ArgumentGraph, expectStatus = 200) {
  const res = await H.app.request(`/api/works/${encodeURIComponent(next.work_id)}/argument-graph`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(next),
  });
  expect(res.status).toBe(expectStatus);
  return (await res.json()) as ArgumentGraph;
}
export const disk = (workId = WORK) => loadArgumentGraph(H.dataDir, workId);
export const fileOf = (workId = WORK) => argumentGraphPath(H.dataDir, workId);
export const bytes = (workId = WORK) => {
  try {
    return readFileSync(fileOf(workId), "utf8");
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
export const changed = () => H.broadcasts.filter((m) => m.type === "argument-graph.changed");
