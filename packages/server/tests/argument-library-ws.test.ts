/**
 * `argument.changed` over a real socket (ADR 0017): after a PUT of a Work's argument file, and when a paper folder is
 * written from outside — then the Work that carries the cite key is named, or `work_id` is null for a stray folder.
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { WsServerMessage } from "@argelanderspace/contracts";
import { argumentFolderPath } from "@argelanderspace/core";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { WebSocket } from "ws";
import { createServer, type RunningServer } from "../src/server.js";
import { isolatedGlobalDirs, KNOWN_WORK_ID, makeDataDir, stubSources } from "./helpers.js";

const KEY = "huisjes2025"; // KNOWN_WORK_ID's cite key in the fixture library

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
  rmSync(dirname(dataDir), { recursive: true, force: true });
});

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
    setTimeout(() => rejectPromise(new Error("timed out waiting for the message")), 8000);
  });
  return { ready, done };
}

const card = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: id.startsWith("e-") ? "end" : "result",
  title: id,
  claim: "c",
  grounds: [{ text: "g" }],
  warrant: "w",
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: [],
  cites: [],
  ...(id.startsWith("e-") ? { rank: "main", sentence: "s", reader: "r" } : {}),
  ...over,
});
const graph = {
  version: 1,
  paper: { id: KEY, title: "T" },
  arguments: [card("e-main")],
  figures: [],
  edges: [],
};

describe("argument.changed", () => {
  test("a PUT broadcasts it as put, naming the Work and the cite key", async () => {
    const { ready, done } = collectUntil((m) => m.type === "argument.changed");
    await ready;
    const res = await fetch(
      `http://127.0.0.1:${port}/api/works/${encodeURIComponent(KNOWN_WORK_ID)}/argument`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ argument: graph, expected_fingerprint: null }),
      }
    );
    expect(res.status).toBe(200);
    const changed = (await done).find((m) => m.type === "argument.changed");
    expect(changed).toMatchObject({ cause: "put", work_id: KNOWN_WORK_ID, key: KEY });
  });

  test("an external write to the folder broadcasts it as external, naming the Work that carries the key", async () => {
    const { ready, done } = collectUntil((m) => m.type === "argument.changed");
    await ready;
    const dir = argumentFolderPath(dataDir, KEY);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "argument.json"), JSON.stringify(graph));
    const changed = (await done).find((m) => m.type === "argument.changed");
    expect(changed).toMatchObject({ cause: "external", work_id: KNOWN_WORK_ID, key: KEY });
  });

  test("a folder no Work carries is announced with work_id null", async () => {
    const { ready, done } = collectUntil((m) => m.type === "argument.changed");
    await ready;
    const dir = argumentFolderPath(dataDir, "stray1999");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "reading.json"), "{}");
    const changed = (await done).find((m) => m.type === "argument.changed");
    expect(changed).toMatchObject({ cause: "external", work_id: null, key: "stray1999" });
  });
});
