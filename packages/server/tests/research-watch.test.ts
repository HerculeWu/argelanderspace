/**
 * The watcher over `proposals/` (sci-skills-alignment ticket 12): an external agent (sci-skills in Codex or Claude Code)
 * writes `round-N.json`, `round-N.progress.md` or `table.md` and the page must refresh. The watcher polls `lstat` stamps,
 * bounded, never following a link and never opening a pipe; its message reaches a socket as `proposals.changed`. Real
 * timers with a 50 ms interval against throwaway tmp dirs; "does not fire" assertions use a short quiet wait.
 */
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { WsServerMessage } from "@argelanderspace/contracts";
import { afterEach, describe, expect, test } from "vitest";
import { WebSocket } from "ws";
import { plantFifo, stopFifoHelpers } from "../../core/tests/fifo-fixture.js";
import { createServer, type RunningServer } from "../src/server.js";
import { startWatcher, type Watcher } from "../src/watch.js";
import { isolatedGlobalDirs, makeDataDir, stubSources } from "./helpers.js";
import { writeSampleProject } from "./research-fixture.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for the watcher");
    await sleep(20);
  }
}

let watcher: Watcher | undefined;
let srv: RunningServer | undefined;
const roots: string[] = [];
afterEach(async () => {
  watcher?.stop();
  watcher = undefined;
  await srv?.close();
  srv = undefined;
  stopFifoHelpers();
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), "aspace-proposals-watch-"));
  roots.push(root);
  const calls: string[][] = [];
  const start = () => {
    watcher = startWatcher({
      dataDir: join(root, "data"),
      statusDir: join(root, "status"),
      intervalMs: 50,
      projectRoot: root,
      onLibraryChange: () => {},
      onPlansChange: () => {},
      onAnnotationsChange: () => {},
      onProposalsChange: (names) => calls.push(names),
    });
  };
  const put = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  return { root, calls, start, put };
}

describe("proposals watcher", () => {
  test("existing content only baselines; a quiet proposals/ never fires", async () => {
    const { calls, start, put } = setup();
    put("proposals/a/round-1.json", "{}");
    start();
    await sleep(250);
    expect(calls).toEqual([]);
  });

  test("a record written, rewritten and a table added each fire once with the folder's name", async () => {
    const { calls, start, put } = setup();
    put("proposals/a/round-1.json", "{}");
    start();
    await sleep(150);
    put("proposals/a/round-1.progress.md", "# Progress\n");
    await waitFor(() => calls.length === 1);
    expect(calls[0]).toEqual(["a"]);
    put("proposals/a/round-1.progress.md", "# Progress, longer\n");
    await waitFor(() => calls.length === 2);
    put("proposals/a/table.md", "# t\n");
    await waitFor(() => calls.length === 3);
    expect(calls.every((c) => c.length === 1 && c[0] === "a")).toBe(true);
    await sleep(200);
    expect(calls).toHaveLength(3);
  });

  test("an atomic rename of a temporary file (the way agents write) is one change; the temporary dot file is silent", async () => {
    const { root, calls, start, put } = setup();
    put("proposals/a/round-1.json", "{}");
    start();
    await sleep(150);
    put("proposals/a/.round-1.progress.md.tmp", "# Progress\n");
    await sleep(200);
    expect(calls).toEqual([]);
    renameSync(
      join(root, "proposals/a/.round-1.progress.md.tmp"),
      join(root, "proposals/a/round-1.progress.md")
    );
    await waitFor(() => calls.length === 1);
    expect(calls[0]).toEqual(["a"]);
  });

  test("a new proposal folder, a deleted file and proposals/ appearing are changes; other files are not", async () => {
    const { root, calls, start, put } = setup();
    start();
    await sleep(150);
    put("proposals/a/round-1.json", "{}");
    await waitFor(() => calls.length >= 1);
    // proposals/ itself appeared, and the new folder: one poll, the folder named (the root's own key is not a name)
    expect(calls.flat()).toContain("a");
    const seen = calls.length;
    put("proposals/a/notes.txt", "x");
    await sleep(250);
    expect(calls).toHaveLength(seen);
    rmSync(join(root, "proposals/a/round-1.json"));
    await waitFor(() => calls.length === seen + 1);
    expect(calls[seen]).toEqual(["a"]);
  });

  test("never opens a pipe or follows a link: both are stamped, and a write behind a link is not seen", async () => {
    const { root, calls, start, put } = setup();
    put("proposals/a/round-1.json", "{}");
    put("elsewhere/round-9.json", "{}");
    mkdirSync(join(root, "proposals"), { recursive: true });
    start();
    await sleep(150);
    // a pipe where a progress record belongs: stamped as not-a-file, never opened (the helper would release an open)
    plantFifo(join(root, "proposals/a/round-1.progress.md"), "# Progress\n");
    await waitFor(() => calls.length === 1);
    // a folder that is a link: stamped as a link; what happens behind it is not watched
    symlinkSync(join(root, "elsewhere"), join(root, "proposals/linked"));
    await waitFor(() => calls.length === 2);
    expect(calls[1]).toEqual(["linked"]);
    put("elsewhere/round-1.progress.md", "# behind the link\n");
    await sleep(250);
    expect(calls).toHaveLength(2);
  });

  test("a bound: only the first maxProposals folders are watched (documented in docs/research.md)", async () => {
    const { calls, start, put } = setup();
    for (let i = 0; i < 205; i++)
      put(`proposals/p${String(i).padStart(4, "0")}/round-1.json`, "{}");
    start();
    await sleep(150);
    put("proposals/p0204/round-1.progress.md", "# x\n");
    await sleep(250);
    expect(calls).toEqual([]);
    put("proposals/p0001/round-1.progress.md", "# x\n");
    await waitFor(() => calls.length === 1);
    expect(calls[0]).toEqual(["p0001"]);
  });
});

describe("proposals.changed over a real socket", () => {
  test("a file written from outside reaches the page as one message naming the proposal", async () => {
    const dataDir = makeDataDir();
    const root = dirname(dataDir);
    roots.push(root);
    writeSampleProject(root, { dataDirName: "data" });
    srv = createServer({
      globalDirs: isolatedGlobalDirs(),
      dataDir,
      port: 0,
      heartbeatMs: 0,
      webDist: null,
      deps: { makeSources: () => stubSources() },
      watchIntervalMs: 50,
      projectRoot: root,
    });
    const port = await srv.ready();
    const messages: WsServerMessage[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise<void>((resolve, reject) => {
      ws.on("message", (data) => {
        const msg = JSON.parse(data.toString()) as WsServerMessage;
        messages.push(msg);
        if (msg.type === "hello") resolve();
      });
      ws.on("error", reject);
    });
    await sleep(150);
    writeFileSync(
      join(root, "proposals/tail-widths/round-2.progress.md"),
      "# Progress · tail-widths · round 2\n"
    );
    await waitFor(() => messages.some((m) => m.type === "proposals.changed"));
    ws.close();
    const changed = messages.filter((m) => m.type === "proposals.changed");
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ type: "proposals.changed", names: ["tail-widths"] });
  });
});
