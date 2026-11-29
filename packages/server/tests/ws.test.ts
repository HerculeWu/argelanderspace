/**
 * The `/ws` channel over a real socket (ephemeral port): hello snapshot, the
 * ordered job event stream, `library.changed` after a mutation, Stage 4's
 * `plan.changed` (after a PUT and after an external plans.json write), and
 * upgrade rejection off-path.
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { WsServerMessage } from "@argelanderspace/contracts";
import { argumentGraphDir, argumentGraphPath } from "@argelanderspace/core";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { WebSocket } from "ws";
import { statusDirFor } from "../src/deps.js";
import { createServer, type RunningServer } from "../src/server.js";
import { isolatedGlobalDirs, KNOWN_WORK_ID, makeDataDir, stubSources } from "./helpers.js";

let srv: RunningServer;
let port: number;
let dataDir: string;

beforeEach(async () => {
  dataDir = makeDataDir();
  srv = createServer({
    globalDirs: isolatedGlobalDirs(),
    dataDir,
    port: 0,
    heartbeatMs: 0,
    webDist: null,
    deps: { makeSources: () => stubSources() },
    watchIntervalMs: 50,
  });
  port = await srv.ready();
});

afterEach(async () => {
  await srv.close();
  rmSync(dirname(dataDir), { recursive: true, force: true }); // makeDataDir's temp root
});

/** Connect, collect messages until *pred* arrives; `ready` resolves on hello. */
function collectUntil(pred: (msg: WsServerMessage) => boolean): {
  ready: Promise<void>;
  done: Promise<WsServerMessage[]>;
} {
  let markReady: () => void = () => {};
  const ready = new Promise<void>((r) => {
    markReady = r;
  });
  const done = new Promise<WsServerMessage[]>((resolvePromise, rejectPromise) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const messages: WsServerMessage[] = [];
    ws.on("message", (data) => {
      const msg = JSON.parse(data.toString()) as WsServerMessage;
      messages.push(msg);
      if (msg.type === "hello") markReady();
      if (pred(msg)) {
        ws.close();
        resolvePromise(messages);
      }
    });
    ws.on("error", rejectPromise);
    setTimeout(() => rejectPromise(new Error("timed out waiting for WS messages")), 10_000);
  });
  return { ready, done };
}

describe("WS /ws", () => {
  test("hello snapshot carries the current job table", async () => {
    const { done } = collectUntil(() => true); // first message is enough
    const messages = await done;
    expect(messages[0]).toEqual({ type: "hello", jobs: [] });
  });

  test("job events stream in order with full job payloads", async () => {
    const { ready, done } = collectUntil((m) => m.type === "job.done");
    await ready; // socket live before the job fires
    // submit directly through the runner: kind "ingest" exercises the third kind
    srv.runner.submit("ingest", async (_job, report) => {
      report("step 1");
      report("step 2");
      return { ingested: 2 };
    });
    const messages = await done;
    const types = messages.map((m) => m.type);
    expect(types[0]).toBe("hello");
    expect(types.slice(1)).toEqual(["job.created", "job.progress", "job.progress", "job.done"]);
    const [, created, p1, p2, doneMsg] = messages;
    if (created?.type !== "job.created" || doneMsg?.type !== "job.done") {
      throw new Error("unexpected message shape");
    }
    expect(created.job).toMatchObject({ kind: "ingest", status: "queued", progress: [] });
    if (p1?.type === "job.progress") {
      expect(p1.job.progress.map((p) => p.message)).toEqual(["step 1"]);
    }
    if (p2?.type === "job.progress") {
      expect(p2.job.progress.map((p) => p.message)).toEqual(["step 1", "step 2"]);
    }
    expect(doneMsg.job).toMatchObject({ status: "done", result: { ingested: 2 }, error: null });
  });

  test("upgrade requests off /ws are refused", async () => {
    await expect(
      new Promise((resolvePromise, rejectPromise) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/not-ws`);
        ws.on("open", () => resolvePromise(ws.close()));
        ws.on("error", (err) => rejectPromise(err));
      })
    ).rejects.toThrow();
  });

  test("PUT /api/plans broadcasts plan.changed(put) right after the write", async () => {
    const { ready, done } = collectUntil((m) => m.type === "plan.changed");
    await ready; // socket live before the PUT fires
    const res = await fetch(`http://127.0.0.1:${port}/api/plans`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: 1, rev: 0, plans: [] }),
    });
    expect(res.status).toBe(200);
    const messages = await done;
    const changed = messages.find((m) => m.type === "plan.changed");
    // the in-request broadcast lands first; the watcher's external re-trigger
    // (accepted behavior) would follow ≥ one poll interval later
    expect(changed).toMatchObject({ type: "plan.changed", cause: "put" });
  });

  test("an external plans.json write broadcasts plan.changed(external)", async () => {
    const { ready, done } = collectUntil((m) => m.type === "plan.changed");
    await ready; // socket live + the baseline poll already done at server start
    const statusDir = statusDirFor(dataDir);
    mkdirSync(statusDir, { recursive: true });
    writeFileSync(join(statusDir, "plans.json"), '{"version":1,"rev":0,"plans":[]}');
    const messages = await done;
    const changed = messages.find((m) => m.type === "plan.changed");
    expect(changed).toMatchObject({ type: "plan.changed", cause: "external" });
  });

  test("PUT /api/works/:id/argument-graph is refused (old format is read only) and broadcasts nothing", async () => {
    const messages: { type: string }[] = [];
    const { ready, done } = collectUntil((m) => {
      messages.push(m);
      return m.type === "plan.changed";
    });
    await ready;
    const res = await fetch(
      `http://127.0.0.1:${port}/api/works/${encodeURIComponent(KNOWN_WORK_ID)}/argument-graph`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: 1,
          rev: 0,
          work_id: KNOWN_WORK_ID,
          arguments: [],
          edges: [],
        }),
      }
    );
    expect(res.status).toBe(410);
    // a marker that arrives after any broadcast the refused write could have made
    mkdirSync(statusDirFor(dataDir), { recursive: true });
    writeFileSync(join(statusDirFor(dataDir), "plans.json"), '{"version":1,"rev":0,"plans":[]}');
    await done;
    expect(messages.some((m) => m.type === "argument-graph.changed")).toBe(false);
  });

  test("an external write to a graph file broadcasts argument-graph.changed(external) with the decoded id", async () => {
    const { ready, done } = collectUntil((m) => m.type === "argument-graph.changed");
    await ready; // socket live + the baseline poll already done at server start
    mkdirSync(argumentGraphDir(dataDir), { recursive: true });
    const workId = "doi:10.1051/0004-6361/202453302";
    writeFileSync(argumentGraphPath(dataDir, workId), "{}");
    const changed = (await done).find((m) => m.type === "argument-graph.changed");
    expect(changed).toMatchObject({ cause: "external", work_id: workId });
  });
});
