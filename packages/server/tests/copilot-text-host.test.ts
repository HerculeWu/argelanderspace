/**
 * Copilot text Docs (copilot ticket 29): reader read and annotations of a text Doc, and the text tool with the real
 * confirmation card, end to end on the real seam: real Pi
 * session, real HTTP routes, real Doc/annotation files on disk, real /ws sockets as browser tabs. Only the model
 * provider is scripted; no network.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import {
  buildReaderReading,
  type ConversationSnapshot,
  type CopilotConfirmation,
  type PageContext,
  PageContextSchema,
  type ReaderPage,
} from "@argelanderspace/contracts";
import { readDocumentForReading } from "@argelanderspace/core";
import type { TranscriptContext } from "@earendil-works/pi-ai";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { WebSocket } from "ws";
import { DocMutationRegistry } from "../src/doc-mutations.js";
import { WsHub } from "../src/ws.js";
import { type CopilotFixture, openCopilotFixture } from "./copilot-host-fixture.js";

let fx: CopilotFixture;
let docMutations: DocMutationRegistry;
const _choice = { provider: "openai", model: "gpt-4.1", thinking: null };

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
const seedFile = () => ({
  version: 1,
  project: { name: "Synthetic", short: "S", field: "", x_project: "keep" },
  x_top: { nested: [1] },
  works: [
    work(1, { doc_ids: ["d1", "d2", "d3"], x_work: "keep-me", read: true, note: "Private note" }),
    work(2, { doc_ids: ["e1"], x_other: 7 }),
    work(3),
  ],
});
const writeLibrary = (file: object = seedFile()) =>
  writeFileSync(fx.paths.libraryJson, JSON.stringify(file, null, 2));
const W1 = "doi:10.1000/w1";
/** The request the scripted model saw at that point; a missing one is a test failure, not an undefined. */
const seenAt = (index: number): TranscriptContext => {
  const context = fx.seen[index];
  if (!context) throw new Error(`model request ${index} was never made`);
  return context;
};

beforeEach(async () => {
  docMutations = new DocMutationRegistry();
  fx = await openCopilotFixture({ tool: "reader", appOptions: () => ({ docMutations }) });
  writeLibrary();
});

// ---- fake browser tab over the real /ws hub ------------------------------------------------------- //
let server: Server | undefined;
let hub: WsHub | undefined;
const sockets: WebSocket[] = [];
afterEach(async () => {
  for (const ws of sockets.splice(0)) ws.terminate();
  hub?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  hub = undefined;
  server = undefined;
  await fx.close();
});
async function _openTab(
  viewId: string,
  conversationId: string,
  actions: Record<string, unknown>[],
  answer: (action: Record<string, unknown>) => { ok: boolean; detail?: string } = () => ({
    ok: true,
  })
) {
  server = createServer();
  hub = new WsHub(server, { heartbeatMs: 0, onViewSubscribed: (id) => fx.host.viewConnected(id) });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  fx.host.useViewDelivery((id, message) => hub?.sendToView(id, message) ?? false);
  const port = (server.address() as AddressInfo).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  sockets.push(ws);
  ws.on("message", (data) => {
    const message = JSON.parse(data.toString());
    if (message.type !== "copilot.view-action") return;
    actions.push(message.action);
    void fx.request(`/views/${viewId}/action-results`, "POST", {
      actionId: message.actionId,
      ...answer(message.action),
    });
  });
  await new Promise<void>((resolve, reject) => {
    ws.on("open", () => resolve());
    ws.on("error", reject);
  });
  const subscribed = new Promise<void>((resolve) =>
    ws.on("message", (data) => {
      if (JSON.parse(data.toString()).type === "copilot.subscribed") resolve();
    })
  );
  ws.send(JSON.stringify({ type: "copilot.subscribe", conversationId, viewId }));
  await subscribed;
}

const textReq = (path: string, method = "GET", body?: unknown) =>
  fx.app.request(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
async function makeTextDoc(): Promise<string> {
  const res = await textReq("/api/library/text-docs", "POST", {
    workId: W1,
    operationId: `op-${randomUUID()}`,
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { description: { doc_id: string } }).description.doc_id;
}
const SRC =
  "# Weak lensing\n\nFirst paragraph here. The UNIQUE-TEXT-LAST marker ends it.\n\n- alpha\n- beta\n";
async function generatedTextDoc(): Promise<string> {
  const docId = await makeTextDoc();
  expect(
    (await textReq(`/api/paper/${docId}/source`, "PUT", { expectedRev: 0, markdown: SRC })).status
  ).toBe(200);
  expect(
    (
      await textReq(`/api/paper/${docId}/source/generate`, "POST", {
        sourceRev: 1,
        operationId: "gen-seed-0001",
      })
    ).status
  ).toBe(200);
  return docId;
}
function textReaderPage(docId: string): ReaderPage {
  const { ir, file, assets } = readDocumentForReading(join(fx.root, "data"), docId);
  return {
    docId,
    format: "text",
    sync: { phase: "ready" },
    reading: buildReaderReading({ ir, file, assets }),
    position: null,
    selection: null,
    panels: { outlineCollapsed: false, rightCollapsed: false, rightTab: "references" },
    canGoBack: false,
  };
}
function textPage(docId: string, rev = 1): PageContext {
  return {
    version: 1,
    viewId: randomUUID(),
    revision: rev,
    paneId: 1,
    view: "doc",
    status: "complete",
    otherPanes: [],
    plan: null,
    reader: textReaderPage(docId),
  };
}
const runScript = (context: PageContext, text = "Work on this text") => fx.start(context, text);
const settledRun = (id: string) =>
  vi.waitFor(
    async () =>
      expect(["completed", "stopped", "failed"]).toContain(
        (await fx.host.snapshot(id)).conversation.run?.status
      ),
    { timeout: 10000 }
  );
const opsOf = (snapshot: ConversationSnapshot) =>
  snapshot.messages.flatMap((m) => m.operations ?? []);

test("reader read returns a text Doc's whole reading (format text) and the page context carries it complete", async () => {
  const docId = await generatedTextDoc();
  fx.script = [() => ({ call: { action: "read", docId } }), () => ({ text: "read" })];
  const context = textPage(docId);
  expect(PageContextSchema.safeParse(context).success).toBe(true);
  const id = await runScript(context);
  await settledRun(id);
  const reading = fx.lastResult(seenAt(1)).reading;
  expect(reading.format).toBe("text");
  expect(reading.text.publishedSourceRev).toBe(1);
  expect(JSON.stringify(reading)).toContain("UNIQUE-TEXT-LAST");
  expect(JSON.stringify(reading)).not.toContain("main_tex");
  // the message itself carried the whole text reading, tracked like any reading
  expect(JSON.stringify(seenAt(0))).toContain("UNIQUE-TEXT-LAST");
  expect(opsOf(await fx.host.snapshot(id))[0]).toMatchObject({
    tool: "reader",
    action: "read",
    status: "ok",
  });
});

test("create_annotation on a text Doc goes through the page's own commit: epoch and quote are checked, bytes saved", async () => {
  const docId = await generatedTextDoc();
  const created = (
    annotationsEpoch: { fingerprint: string; annotationsRev: number },
    quote: string
  ) => ({
    call: {
      action: "create_annotation",
      docId,
      fingerprint: annotationsEpoch.fingerprint,
      rev: annotationsEpoch.annotationsRev,
      target: {
        type: "text",
        block: "p-1",
        container: { type: "content" },
        start: 0,
        end: 5,
        quote,
      },
      body: "agent note",
    },
  });
  fx.script = [
    () => ({ call: { action: "read", docId } }),
    (context) => created(fx.lastResult(context).reading.epoch, "WRONG"),
    (_context) => created(fx.lastResult(seenAt(1)).reading.epoch, "First"),
    () => ({ text: "done" }),
  ];
  const id = await runScript(textPage(docId));
  await settledRun(id);
  const statuses = opsOf(await fx.host.snapshot(id)).map((o) => o.status);
  expect(statuses).toEqual(["ok", "invalid", "ok"]);
  const file = JSON.parse(
    readFileSync(join(fx.root, "data", "annotations", docId, "current.json"), "utf8")
  );
  expect(file.annotations).toHaveLength(1);
  expect(file.annotations[0]).toMatchObject({ body: "agent note", target: { quote: "First" } });
});

test("the text tool: a replacement of annotated text waits for the real user's card; the model cannot approve; click publishes", async () => {
  const docId = await generatedTextDoc();
  expect(
    (
      await textReq(`/api/paper/${docId}/annotations`, "PUT", {
        ...((await (await textReq(`/api/paper/${docId}/annotations`)).json()) as object),
        annotations: [
          {
            id: "a_0123abc0",
            target: { type: "document" },
            body: "keep",
            created_at: "2026-09-10T10:00:00.000Z",
            updated_at: "2026-09-10T10:00:00.000Z",
          },
        ],
      })
    ).status
  ).toBe(200);
  const irBefore = readFileSync(join(fx.root, "data", "output", docId, `${docId}.json`));
  fx.script = [
    () => ({ tool: "text", call: { action: "read_source", docId } }),
    (context) => ({
      tool: "text",
      call: {
        action: "save_source",
        docId,
        expectedRev: fx.lastResult(context).rev,
        markdown: "# New\n\nAll rewritten.\n",
      },
    }),
    () => ({ tool: "text", call: { action: "generate", docId, sourceRev: 2 } }),
    () => ({ text: "finished" }),
  ];
  const context = textPage(docId);
  const id = await runScript(context);
  let card: CopilotConfirmation | undefined;
  await vi.waitFor(
    async () => {
      card = (await fx.host.snapshot(id)).confirmations[0];
      expect(card).toBeDefined();
    },
    { timeout: 8000 }
  );
  const c = card as CopilotConfirmation;
  expect(c.action).toBe("replace_text_reading");
  expect(c).toMatchObject({
    object: { id: docId },
    impact: { annotations: 1, sourceRev: 2, publishedSourceRev: 1 },
  });
  // waiting: nothing published, the run waits for the user
  expect(
    readFileSync(join(fx.root, "data", "output", docId, `${docId}.json`)).equals(irBefore)
  ).toBe(true);
  expect((await fx.host.snapshot(id)).conversation.run?.status).toBe("waiting-for-user");
  // a click for another object or version is stale and does not publish
  const wrong = await fx.request(`/confirmations/${c.id}`, "POST", {
    decision: "approve",
    viewId: context.viewId,
    action: c.action,
    objectId: c.object.id,
    baseRev: c.baseRev + 1,
  });
  expect(wrong.status).toBe(409);
  // the real click publishes exactly what the card showed
  const ok = await fx.request(`/confirmations/${c.id}`, "POST", {
    decision: "approve",
    viewId: context.viewId,
    action: c.action,
    objectId: c.object.id,
    baseRev: c.baseRev,
  });
  expect(ok.status).toBe(200);
  await settledRun(id);
  const generate = opsOf(await fx.host.snapshot(id)).find((o) => o.action === "generate");
  expect(generate?.status).toBe("ok");
  expect(
    readFileSync(join(fx.root, "data", "output", docId, `${docId}.json`)).equals(irBefore)
  ).toBe(false);
  expect(JSON.stringify(fx.lastResult(seenAt(3)))).toContain("replacedAnnotations");
});

test("a pending card expires when the source is saved meanwhile; the click is refused and nothing is published", async () => {
  const docId = await generatedTextDoc();
  expect(
    (
      await textReq(`/api/paper/${docId}/annotations`, "PUT", {
        ...((await (await textReq(`/api/paper/${docId}/annotations`)).json()) as object),
        annotations: [
          {
            id: "a_0123abc0",
            target: { type: "document" },
            body: "keep",
            created_at: "2026-09-10T10:00:00.000Z",
            updated_at: "2026-09-10T10:00:00.000Z",
          },
        ],
      })
    ).status
  ).toBe(200);
  const irBefore = readFileSync(join(fx.root, "data", "output", docId, `${docId}.json`));
  fx.script = [
    () => ({ tool: "text", call: { action: "read_source", docId } }),
    (context) => ({
      tool: "text",
      call: {
        action: "save_source",
        docId,
        expectedRev: fx.lastResult(context).rev,
        markdown: "# New\n\nRewritten.\n",
      },
    }),
    () => ({ tool: "text", call: { action: "generate", docId, sourceRev: 2 } }),
    () => ({ text: "finished" }),
  ];
  const context = textPage(docId);
  const id = await runScript(context);
  let card: CopilotConfirmation | undefined;
  await vi.waitFor(
    async () => {
      card = (await fx.host.snapshot(id)).confirmations[0];
      expect(card).toBeDefined();
    },
    { timeout: 8000 }
  );
  const c = card as CopilotConfirmation;
  // the user types in another tab: the source moves to rev 3
  expect(
    (
      await textReq(`/api/paper/${docId}/source`, "PUT", {
        expectedRev: 2,
        markdown: "# User\n\ntyping\n",
      })
    ).status
  ).toBe(200);
  await settledRun(id);
  expect((await fx.host.snapshot(id)).confirmations).toHaveLength(0);
  const late = await fx.request(`/confirmations/${c.id}`, "POST", {
    decision: "approve",
    viewId: context.viewId,
    action: c.action,
    objectId: c.object.id,
    baseRev: c.baseRev,
  });
  expect([404, 409]).toContain(late.status);
  expect(
    readFileSync(join(fx.root, "data", "output", docId, `${docId}.json`)).equals(irBefore)
  ).toBe(true);
  expect(opsOf(await fx.host.snapshot(id)).find((o) => o.action === "generate")?.status).toBe(
    "expired"
  );
});

test("N2: an unreadable annotations file at the click is an error with its reason: the card is not expired as stale, the model hears error, nothing changes", async () => {
  const docId = await generatedTextDoc();
  expect(
    (
      await textReq(`/api/paper/${docId}/annotations`, "PUT", {
        ...((await (await textReq(`/api/paper/${docId}/annotations`)).json()) as object),
        annotations: [
          {
            id: "a_0123abc0",
            target: { type: "document" },
            body: "keep",
            created_at: "2026-09-10T10:00:00.000Z",
            updated_at: "2026-09-10T10:00:00.000Z",
          },
        ],
      })
    ).status
  ).toBe(200);
  const irBefore = readFileSync(join(fx.root, "data", "output", docId, `${docId}.json`));
  fx.script = [
    () => ({ tool: "text", call: { action: "read_source", docId } }),
    (context) => ({
      tool: "text",
      call: {
        action: "save_source",
        docId,
        expectedRev: fx.lastResult(context).rev,
        markdown: "# New\n\nRewritten.\n",
      },
    }),
    () => ({ tool: "text", call: { action: "generate", docId, sourceRev: 2 } }),
    () => ({ text: "finished" }),
  ];
  const context = textPage(docId);
  const id = await runScript(context);
  let card: CopilotConfirmation | undefined;
  await vi.waitFor(
    async () => {
      card = (await fx.host.snapshot(id)).confirmations[0];
      expect(card).toBeDefined();
    },
    { timeout: 8000 }
  );
  const c = card as CopilotConfirmation;
  const current = join(fx.root, "data", "annotations", docId, "current.json");
  writeFileSync(current, "{ damaged");
  // a background recheck meets the error and leaves the card alone: only a changed value ends a card
  await fx.host.revalidate("doc");
  expect((await fx.host.snapshot(id)).confirmations).toHaveLength(1);
  const click = await fx.request(`/confirmations/${c.id}`, "POST", {
    decision: "approve",
    viewId: context.viewId,
    action: c.action,
    objectId: c.object.id,
    baseRev: c.baseRev,
  });
  expect(click.status).toBe(500);
  expect(((await click.json()) as { code: string }).code).toBe("unreadable");
  await settledRun(id);
  const generate = opsOf(await fx.host.snapshot(id)).find((o) => o.action === "generate");
  expect(generate?.status).toBe("error");
  const payload = fx.lastResult(seenAt(3));
  expect(payload).toMatchObject({ ok: false, status: "error" });
  expect(payload.detail).toContain("annotations_unreadable");
  expect(payload.detail).toContain("not a change");
  expect(readFileSync(current, "utf8")).toBe("{ damaged");
  expect(
    readFileSync(join(fx.root, "data", "output", docId, `${docId}.json`)).equals(irBefore)
  ).toBe(true);
});

test("29b: an evicted text source part is replaced by a stand-in naming text read_source; following its own instruction reads that part again", async () => {
  const docId = await generatedTextDoc();
  const lines = Array.from({ length: 1800 }, (_, i) => `line ${i} ${"y".repeat(60)}`).join("\n");
  expect(
    (await textReq(`/api/paper/${docId}/source`, "PUT", { expectedRev: 1, markdown: lines })).status
  ).toBe(200);
  const model = (await fx.settings.getRuntime())
    .getModels("openai")
    .find((candidate) => candidate.id === "gpt-4.1");
  if (!model) throw new Error("fixture model");
  const original = { contextWindow: model.contextWindow, maxTokens: model.maxTokens };
  // 64_000 + 1_710: the same room after the shelf tool (shelf ticket 07, footprint +2991 B; see WINDOW_BIG_DOC in copilot-batching.test.ts)
  // + 1_631: attach_local_pdf (+556, project intake ticket 01), list_ads_libraries / read_ads_library (+839, ticket 02) and its repair round (+236); footprint +973/+1469/+412 B x 4/7
  // + 842: the subsession tool (ticket 10: footprint +1359 B, +777) and its repair round (+114 B, +65); final footprint 83422 B
  // + 1_715: the argument_library tool (sci-skills-alignment ticket 08: footprint +3002 B, final footprint 86424 B)
  // + 139: its repair round (the tool's parameter schema got the catalog's bounds: footprint +243 B, final footprint 86667 B); + 175: its second repair round (the tool description tells the new read fields: footprint +306 B, final footprint 86973 B)
  // + 328: sci-skills-alignment ticket 05 (the argument tool in the shared schema: footprint +574 B); final footprint 83996 B: 69611 -> 69939; + 19 for its fix round (footprint +34 B, final 84030 B): 69939 -> 69958
  // tickets 08 and 05 merged (+2029 + 347 tokens; final footprint 87581 B)
  // + 994 for sci-skills-alignment ticket 12 (the proposal tool, footprint 87581 -> 89321 B, +1740 B x 4/7; ticket 06 adds its own delta in parallel): 71987 -> 72981
  // second review of ticket 12: + 398 (footprint 89321 -> 90017 B; total delta over baseline 87581 B +2436 B x 4/7 = +1392): 72981 -> 73379
  // third review of ticket 12: + 369 (footprint 90017 -> 90662 B; total delta over baseline 87581 B is +3081 B x 4/7 = +1761): 73379 -> 73748
  // fourth review of ticket 12: + 228 (footprint 90662 -> 91062 B, the proposal tool's description says maybeDecided items are still undecided, what an unknown waitingState means and which counts are named alike; total delta over baseline 87581 B is +3481 B x 4/7 = +1989): 73748 -> 73976
  // tickets 12 and 06 merged: + 19 for ticket 06 (the argument prompt sentence, footprint +33 B) on top of ticket 12; footprint 91062 + 33 = 91095 B, total delta over the 87581 B baseline +3514 B x 4/7 = +2008: 73976 -> 73995
  model.contextWindow = 74_573; // ticket 14, cumulative over the c6003cf baseline: footprint 92106 B, +597 B over 91509, x 4/7 = +341; ticket 13 moves the same constants in parallel: add the deltas when merging; before it: 73_995 + 237: ticket 09 (footprint 91509 B, +414 B over the 91095 baseline, x 4/7); // + 512: release-0.2 ticket 09 search_ads (footprint +896 B); + 120: ticket 04 repair round 2 (footprint +210 B); + 44: ticket 04 repair round (footprint +77 B); - 3: ticket 03 closing touch-up (footprint -6 B); + 317: ticket 03 fix round (footprint +555 B); + 63: ticket 02 second repair round (footprint +110 B); + 375: project intake ticket 03 (footprint +657 B)
  model.maxTokens = 1024;
  try {
    type Batch = { from: number; to: number; total: number; status: string; version: string };
    type Result = { markdown?: string; batch?: Batch };
    const stand = (context: TranscriptContext): string | null => {
      for (const m of context.messages) {
        if (m.role !== "toolResult") continue;
        const part = m.content[0];
        try {
          const json = JSON.parse(part && part.type === "text" ? part.text : "{}");
          if (json.status === "evicted") return json.detail as string;
        } catch {
          // not a record
        }
      }
      return null;
    };
    let standIn: string | null = null;
    let rereadFrom = -1;
    let reread: Result | null = null;
    fx.script = Array.from({ length: 60 }, () => (context: TranscriptContext) => {
      let last: Result = {};
      try {
        last = fx.lastResult(context) as Result;
      } catch {
        // the first request: nothing was read yet
      }
      if (!last.batch) return { tool: "text", call: { action: "read_source", docId } };
      if (rereadFrom >= 0 && !reread) reread = last;
      if (last.batch.status !== "complete" && rereadFrom < 0)
        return {
          tool: "text",
          call: { action: "read_source", docId, from: last.batch.to, version: last.batch.version },
        };
      standIn ??= stand(context);
      if (rereadFrom < 0 && standIn) {
        const way =
          /(text read_source|reader read) \{docId, from: (\d+), version: "([^"]+)"\}/.exec(standIn);
        if (way?.[1] === "text read_source") {
          rereadFrom = Number(way[2]);
          return {
            tool: "text",
            call: { action: "read_source", docId, from: rereadFrom, version: way[3] },
          };
        }
      }
      return { text: "done" };
    });
    const id = await runScript(textPage(docId), "read the whole source");
    await settledRun(id);
    const done = opsOf(await fx.host.snapshot(id)).filter((o) => o.action === "read_source");
    expect(done.some((o) => o.batch?.status === "complete")).toBe(true);
    expect(standIn).not.toBeNull();
    expect(standIn).toContain("text read_source");
    expect(standIn).not.toContain("reader read");
    expect(rereadFrom).toBeGreaterThanOrEqual(0);
    const again = reread as Result | null;
    expect(again?.batch?.from).toBe(rereadFrom);
    expect(
      lines.startsWith(again?.markdown ?? "\u0000", rereadFrom) ||
        lines.slice(rereadFrom).startsWith(again?.markdown ?? "\u0000")
    ).toBe(true);
  } finally {
    Object.assign(model, original);
  }
}, 30000);

test("after a restart an expired text-replacement card reads as a replacement: nothing was published, not deleted", async () => {
  const docId = await generatedTextDoc();
  expect(
    (
      await textReq(`/api/paper/${docId}/annotations`, "PUT", {
        ...((await (await textReq(`/api/paper/${docId}/annotations`)).json()) as object),
        annotations: [
          {
            id: "a_0123abc0",
            target: { type: "document" },
            body: "keep",
            created_at: "2026-09-10T10:00:00.000Z",
            updated_at: "2026-09-10T10:00:00.000Z",
          },
        ],
      })
    ).status
  ).toBe(200);
  fx.script = [
    () => ({ tool: "text", call: { action: "read_source", docId } }),
    (context) => ({
      tool: "text",
      call: {
        action: "save_source",
        docId,
        expectedRev: fx.lastResult(context).rev,
        markdown: "# New\n\nRewritten.\n",
      },
    }),
    () => ({ tool: "text", call: { action: "generate", docId, sourceRev: 2 } }),
    () => ({ text: "after restart" }),
  ];
  const context = textPage(docId);
  const id = await runScript(context);
  await vi.waitFor(async () => expect((await fx.host.snapshot(id)).confirmations).toHaveLength(1), {
    timeout: 8000,
  });
  const crashed = fx.host;
  fx.restart();
  expect((await fx.host.snapshot(id)).conversation.run?.status).toBe("interrupted");
  expect((await fx.request(`/views/${context.viewId}`, "PUT", context)).status).toBe(200);
  const resumed = await fx.request(`/conversations/${id}/resume`, "POST", {
    clientMessageId: randomUUID(),
    viewId: context.viewId,
    contextRevision: context.revision,
  });
  expect(resumed.status).toBe(202);
  await settledRun(id);
  const transcript = JSON.stringify(fx.seen.at(-1)?.messages);
  expect(transcript).toContain("nothing was published and the request is no longer valid");
  expect(transcript).not.toContain("nothing was deleted and the request is no longer valid");
  await crashed.close();
});
