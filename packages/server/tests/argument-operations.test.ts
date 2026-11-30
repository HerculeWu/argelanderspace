/**
 * The argument graph in the operation catalog (release-0.2 ticket 08; the shared schema, sci-skills alignment ticket 05):
 * the business operations the Copilot `argument` tool and the CLI share. Both paths (the running workbench's route and
 * the command's own process) answer alike; a write on a stale fingerprint is a conflict that carries the latest file; a
 * file that does not fit the schema, or whose `paper.id` is not the cite key, writes nothing; replacing or clearing a
 * graph that exists waits for the user's card - approved, denied, withdrawn, expired - and with no workbench is refused
 * without writing. The Copilot side of the same operations is `argument-operations-parity.test.ts`.
 */
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OPERATION_CATALOG } from "@argelanderspace/contracts";
import { argumentGraphPath, libraryPaths, readArgumentFolder } from "@argelanderspace/core";
import { afterEach, expect, test } from "vitest";
import { ExternalRequestQueue } from "../src/external-requests.js";
import {
  createLocalOperationRuntime,
  createServer,
  newWorkbenchToken,
  type OperationRuntime,
  type RunningServer,
  runCatalogOperation,
  runOnWorkbench,
} from "../src/index.js";
import { isolatedGlobalDirs, stubSources } from "./helpers.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

/** The fixture library's `arxiv:2603.03522`; its cite key names the argument folder. */
const WORK = "arxiv:2603.03522";
const KEY = "huisjes2025";
const roots: string[] = [];
const servers: RunningServer[] = [];

afterEach(async () => {
  for (const srv of servers.splice(0)) await srv.close().catch(() => {});
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixtureDataDir(): string {
  const root = mkdtempSync(join(tmpdir(), "aspace-argops-"));
  roots.push(root);
  const dir = join(root, "data");
  mkdirSync(join(dir, "library"), { recursive: true });
  cpSync(
    join(import.meta.dirname, "..", "..", "core", "tests", "fixtures", "library.json"),
    join(dir, "library", "library.json")
  );
  return dir;
}
const rootOf = (dir: string) => join(dir, "..");

const card = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  kind: id.slice(0, 1) === "e" ? "end" : id.slice(0, 1) === "n" ? "native" : "result",
  title: `title of ${id}`,
  claim: `claim of ${id}`,
  grounds: [{ text: `grounds of ${id}`, source: "Section 1" }],
  warrant: `warrant of ${id}`,
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: [],
  cites: [],
  ...(id.startsWith("e-")
    ? { rank: "main", sentence: `the line of ${id}`, reader: `for a reader: ${id}` }
    : {}),
  ...extra,
});
/** A body for `replace`: result cards `r-<ids>`, each feeding the next, and the main End `e-top`. */
const body = (...ids: string[]) => ({
  arguments: [...ids.map((id) => card(`r-${id}`)), card("e-top")],
  edges: [...ids.map((id) => `r-${id}`), "e-top"]
    .slice(1)
    .map((to, i) => ({ from: `r-${ids[i]}`, to, role: "grounds" })),
});
const filePath = (dir: string) => join(dir, "argument-library", KEY, "argument.json");
const fileText = (dir: string) => {
  try {
    return readFileSync(filePath(dir), "utf8");
  } catch {
    return "";
  }
};
const idsOf = (dir: string) =>
  readArgumentFolder(dir, KEY).argument?.file.arguments.map((a) => a.id) ?? [];
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const resultOf = (id: string) => OPERATION_CATALOG.find((op) => op.id === id)?.result;
/** A CLI command has no memory of an earlier one: a runtime per call. */
const inProcess = (dir: string) =>
  createLocalOperationRuntime(
    libraryPaths(dir),
    {},
    {
      sciScripts: { researchSkillsDir: REPO_SCI_SKILLS, projectRoot: rootOf(dir) },
    }
  );
// biome-ignore lint/suspicious/noExplicitAny: answers are read by shape, field by field
type Answer = Record<string, any>;

async function run(
  dir: string,
  id: string,
  params: Record<string, unknown>,
  runtime: OperationRuntime = inProcess(dir)
) {
  const answer = (await runCatalogOperation(runtime, id as never, params)) as Answer;
  expect(resultOf(id)?.safeParse(answer).success, JSON.stringify(answer).slice(0, 400)).toBe(true);
  return answer;
}

async function workbench(dir: string) {
  const token = newWorkbenchToken();
  const srv = createServer({
    globalDirs: isolatedGlobalDirs(),
    dataDir: dir,
    port: 0,
    heartbeatMs: 0,
    webDist: null,
    deps: { makeSources: () => stubSources() },
    operationToken: token,
    researchSkillsDir: REPO_SCI_SKILLS,
    projectRoot: rootOf(dir),
  });
  servers.push(srv);
  const port = await srv.ready();
  return { port, token };
}

test("the catalog holds the argument operations, and not the interface actions or the Copilot's own guide", () => {
  const names = OPERATION_CATALOG.filter((op) => op.domain === "argument").map((op) => op.name);
  expect(names).toEqual([
    "open",
    "read",
    "read_reading",
    "read_legacy",
    "check",
    "create",
    "update",
    "delete",
    "undo_delete",
    "add_edge",
    "remove_edge",
    "replace",
    "clear",
    "write_reading",
    // a Paper's own reads (ticket 14)
    "papers",
    "shape",
    "judgements",
  ]);
  for (const ui of ["select", "exit", "guide", "select_argument", "exit_argument_graph"])
    expect(names).not.toContain(ui);
  const confirm = Object.fromEntries(
    OPERATION_CATALOG.filter((op) => op.domain === "argument").map((op) => [op.name, op.confirm])
  );
  expect(confirm).toMatchObject({ replace: "conditional", clear: "conditional", create: "none" });
});

test("the workbench's route and the command's own process answer alike, answers of ok:false included", async () => {
  const viaRouteDir = fixtureDataDir();
  const localDir = fixtureDataDir();
  const { port, token } = await workbench(viaRouteDir);
  // A first replace on a Work without a file needs no card; the rest chain on the fingerprints it gives.
  const first = await run(localDir, "argument.replace", {
    workId: WORK,
    expectedFingerprint: null,
    graph: body("a", "b"),
  });
  await runOnWorkbench(
    { port, token },
    {
      id: "argument.replace",
      params: { workId: WORK, expectedFingerprint: null, graph: body("a", "b") },
    }
  );
  const fp0 = first.fingerprint as string;
  expect(fileText(viaRouteDir)).toBe(fileText(localDir));
  const fp: Record<string, string> = {};
  const steps: [string, (f: (n: string) => string) => Record<string, unknown>][] = [
    ["argument.read", () => ({ workId: WORK })],
    [
      "argument.create",
      (f) => ({
        workId: WORK,
        expectedFingerprint: f("0"),
        id: "r-c",
        argument: {
          kind: "result",
          title: "C",
          claim: "c",
          warrant: "w",
          grounds: [{ text: "g" }],
        },
      }),
    ],
    [
      "argument.add_edge",
      (f) => ({
        workId: WORK,
        expectedFingerprint: f("1"),
        from: "r-c",
        to: "r-a",
        role: "warrant",
      }),
    ],
    // refused edits: nothing written, same words
    [
      "argument.add_edge",
      (f) => ({
        workId: WORK,
        expectedFingerprint: f("2"),
        from: "r-c",
        to: "r-a",
        role: "warrant",
      }),
    ],
    [
      "argument.add_edge",
      (f) => ({
        workId: WORK,
        expectedFingerprint: f("2"),
        from: "r-a",
        to: "r-a",
        role: "warrant",
      }),
    ],
    [
      "argument.update",
      (f) => ({ workId: WORK, expectedFingerprint: f("2"), id: "ghost", patch: { claim: "x" } }),
    ],
    [
      "argument.update",
      (f) => ({ workId: WORK, expectedFingerprint: f("2"), id: "r-a", patch: { title: "   " } }),
    ],
    ["argument.delete", (f) => ({ workId: WORK, expectedFingerprint: f("2"), id: "e-top" })],
    // a stale fingerprint is a conflict that carries the latest file
    [
      "argument.update",
      () => ({ workId: WORK, expectedFingerprint: fp0, id: "r-a", patch: { claim: "x" } }),
    ],
    [
      "argument.update",
      (f) => ({
        workId: WORK,
        expectedFingerprint: f("2"),
        id: "r-a",
        patch: { claim: "new claim" },
      }),
    ],
    ["argument.read", () => ({ workId: WORK })],
    ["argument.read", () => ({ workId: WORK, ids: ["r-a", "ghost"] })],
    ["argument.read", () => ({ workId: WORK, ids: ["r-a"], field: "claim", offset: 4 })],
    ["argument.read", () => ({ workId: WORK, ids: ["r-a"], field: "grounds.0.source" })],
    ["argument.read", () => ({ workId: WORK, ids: ["r-a"], field: "claim", offset: 9999 })],
    ["argument.read", () => ({ workId: WORK, field: "claim" })],
    ["argument.read_reading", () => ({ workId: WORK })],
    [
      "argument.write_reading",
      () => ({ workId: WORK, expectedFingerprint: null, reading: { paper: { title: "A paper" } } }),
    ],
    [
      "argument.write_reading",
      () => ({ workId: WORK, expectedFingerprint: null, reading: { paper: { title: "A paper" } } }),
    ],
    ["argument.read_reading", () => ({ workId: WORK })],
    ["argument.check", () => ({ workId: WORK })],
    ["argument.read_legacy", () => ({ workId: WORK })],
    [
      "argument.remove_edge",
      (f) => ({
        workId: WORK,
        expectedFingerprint: f("last"),
        from: "r-a",
        to: "r-b",
        role: "grounds",
      }),
    ],
    ["argument.delete", (f) => ({ workId: WORK, expectedFingerprint: f("last"), id: "r-b" })],
    ["argument.read", () => ({ workId: "no-such-work" })],
    [
      "argument.create",
      () => ({
        workId: "no-such-work",
        expectedFingerprint: null,
        argument: { kind: "result", title: "Z" },
      }),
    ],
  ];
  fp["0"] = fp0;
  const f = (n: string) => fp[n] as string;
  for (const [i, [id, params]] of steps.entries()) {
    const given = params(f);
    const viaRoute = await runOnWorkbench({ port, token }, { id, params: given });
    const alone = await run(localDir, id, given);
    expect(viaRoute.status, id).toBe(200);
    expect(viaRoute.body, `${i} ${id} ${JSON.stringify(given)}`).toEqual(
      JSON.parse(JSON.stringify(alone))
    );
    expect(resultOf(id)?.safeParse(viaRoute.body).success).toBe(true);
    // the fingerprint a write answers is the next write's; "last" is whatever the latest write answered
    if (
      alone.ok === true &&
      typeof alone.fingerprint === "string" &&
      id !== "argument.read_reading" &&
      id !== "argument.write_reading" &&
      id !== "argument.check"
    ) {
      if (id === "argument.create") fp["1"] = alone.fingerprint;
      if (id === "argument.add_edge" && i === 2) fp["2"] = alone.fingerprint;
      fp.last = alone.fingerprint;
    }
  }
  // Both ended on the same files.
  expect(fileText(viaRouteDir)).toBe(fileText(localDir));
  expect(idsOf(localDir)).toEqual(["r-a", "e-top", "r-c"]);
});

test("a stale fingerprint is a conflict: nothing written, the latest file in the answer; a fresh one then succeeds", async () => {
  const dir = fixtureDataDir();
  const first = await run(dir, "argument.replace", {
    workId: WORK,
    expectedFingerprint: null,
    graph: body("a"),
  });
  const before = fileText(dir);
  const stale = await run(dir, "argument.create", {
    workId: WORK,
    expectedFingerprint: null,
    id: "r-b",
    argument: { kind: "result", title: "B", claim: "b", warrant: "w", grounds: [{ text: "g" }] },
  });
  expect(stale).toMatchObject({
    ok: false,
    status: "conflict",
    currentFingerprint: first.fingerprint,
  });
  expect(stale.latest.arguments.map((a: { id: string }) => a.id)).toEqual(["r-a", "e-top"]);
  expect(fileText(dir)).toBe(before);
  const fresh = await run(dir, "argument.create", {
    workId: WORK,
    expectedFingerprint: stale.currentFingerprint,
    id: "r-b",
    argument: { kind: "result", title: "B", claim: "b", warrant: "w", grounds: [{ text: "g" }] },
  });
  expect(fresh).toMatchObject({ ok: true, status: "ok", id: "r-b", counts: { arguments: 3 } });
});

test("a file that does not fit the schema, or names another paper, writes nothing, on either path", async () => {
  const dir = fixtureDataDir();
  const { port, token } = await workbench(dir);
  for (const via of ["alone", "route"] as const) {
    const ask = (id: string, params: Record<string, unknown>) =>
      via === "alone"
        ? run(dir, id, params)
        : runOnWorkbench({ port, token }, { id, params }).then((r) => r.body as Answer);
    const noEnd = await ask("argument.replace", {
      workId: WORK,
      expectedFingerprint: null,
      graph: { arguments: [card("r-a")], edges: [] },
    });
    expect(noEnd).toMatchObject({ ok: false, status: "invalid" });
    expect(JSON.stringify(noEnd.issues)).toContain("main");
    const wrongPaper = await ask("argument.replace", {
      workId: WORK,
      expectedFingerprint: null,
      graph: { ...body("a"), paper: { id: "another-paper", title: "T" } },
    });
    expect(wrongPaper).toMatchObject({ ok: false, status: "rejected" });
    expect(wrongPaper.detail).toContain(KEY);
    expect(existsSync(filePath(dir))).toBe(false);
  }
  // an edit that would leave the file invalid, and an edit of a file that names another paper
  await run(dir, "argument.replace", { workId: WORK, expectedFingerprint: null, graph: body("a") });
  const before = fileText(dir);
  const noClaim = await run(dir, "argument.update", {
    workId: WORK,
    expectedFingerprint: sha(before),
    id: "r-a",
    patch: { claim: "" },
  });
  expect(noClaim).toMatchObject({ ok: false, status: "invalid" });
  expect(fileText(dir)).toBe(before);
  const other = `${JSON.stringify({ ...JSON.parse(before), paper: { id: "other", title: "T" } }, null, 2)}\n`;
  writeFileSync(filePath(dir), other);
  const refused = await run(dir, "argument.update", {
    workId: WORK,
    expectedFingerprint: sha(other),
    id: "r-a",
    patch: { claim: "x" },
  });
  expect(refused).toMatchObject({ ok: false, status: "rejected" });
  expect(refused.detail).toContain("paper.id");
  expect(fileText(dir)).toBe(other);
});

test("an existing file that cannot be used is never overwritten by any operation", async () => {
  const dir = fixtureDataDir();
  mkdirSync(join(dir, "argument-library", KEY), { recursive: true });
  writeFileSync(filePath(dir), "{ broken");
  for (const [id, params] of [
    ["argument.read", { workId: WORK }],
    ["argument.replace", { workId: WORK, expectedFingerprint: null, graph: body("a") }],
    ["argument.clear", { workId: WORK, expectedFingerprint: null }],
    [
      "argument.create",
      { workId: WORK, expectedFingerprint: null, argument: { kind: "result", title: "x" } },
    ],
  ] as const) {
    expect(await run(dir, id, params), id).toMatchObject({ ok: false, status: "error" });
    expect(fileText(dir)).toBe("{ broken");
  }
});

test("undo_delete: the workbench remembers a delete for the next command, a command alone does not", async () => {
  const dir = fixtureDataDir();
  const { port, token } = await workbench(dir);
  const via = (id: string, params: Record<string, unknown>) =>
    runOnWorkbench({ port, token }, { id, params }).then((r) => r.body as Answer);
  const put = await via("argument.replace", {
    workId: WORK,
    expectedFingerprint: null,
    graph: body("a", "b"),
  });
  const deleted = await via("argument.delete", {
    workId: WORK,
    expectedFingerprint: put.fingerprint,
    id: "r-b",
  });
  expect(deleted).toMatchObject({ ok: true, removed: { id: "r-b", edges: 2 } });
  const back = await via("argument.undo_delete", {
    workId: WORK,
    expectedFingerprint: deleted.fingerprint,
    id: "r-b",
  });
  expect(back).toMatchObject({ ok: true, status: "ok", counts: { arguments: 3, edges: 2 } });
  expect(back.fingerprint).toBe(put.fingerprint);
  // A command alone has no such memory.
  const alone = await run(fixtureDataDir(), "argument.undo_delete", {
    workId: WORK,
    expectedFingerprint: null,
    id: "r-b",
  });
  expect(alone).toMatchObject({ ok: false, status: "not_found" });
});

test("replace into a Work without a graph, and clear of one, need no card and no workbench", async () => {
  const dir = fixtureDataDir();
  expect(
    await run(dir, "argument.clear", { workId: WORK, expectedFingerprint: null })
  ).toMatchObject({
    ok: true,
    status: "noop",
  });
  const replaced = await run(dir, "argument.replace", {
    workId: WORK,
    expectedFingerprint: null,
    graph: body("a", "b"),
  });
  expect(replaced).toMatchObject({
    ok: true,
    status: "ok",
    counts: { arguments: 3, figures: 0, edges: 2 },
  });
  expect(replaced.fingerprint).toBe(sha(fileText(dir)));
  expect(readArgumentFolder(dir, KEY).argument?.file.paper).toEqual({
    id: KEY,
    title:
      "Most open clusters follow the radial acceleration relation (RAR) and the baryonic Tully-Fisher relation (BTFR)",
  });
});

test("a graph that exists is not replaced or cleared without a workbench to show the card", async () => {
  const dir = fixtureDataDir();
  const put = await run(dir, "argument.replace", {
    workId: WORK,
    expectedFingerprint: null,
    graph: body("a", "b"),
  });
  const before = fileText(dir);
  for (const [id, params] of [
    ["argument.replace", { workId: WORK, expectedFingerprint: put.fingerprint, graph: body("z") }],
    ["argument.clear", { workId: WORK, expectedFingerprint: put.fingerprint }],
  ] as const) {
    const answer = await run(dir, id, params);
    expect(answer).toMatchObject({ ok: false, status: "workbench_required" });
    expect(fileText(dir)).toBe(before);
  }
});

function withCards(dir: string) {
  const queue = new ExternalRequestQueue({ onChanged: () => {} });
  const runtime = { ...inProcess(dir), confirm: queue };
  const cardShown = async () => {
    for (let i = 0; i < 200; i++) {
      const front = queue.list()[0];
      if (front) return front;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("no card was shown");
  };
  return { queue, runtime, cardShown };
}
const seed = async (dir: string, ...ids: string[]) =>
  (
    await run(dir, "argument.replace", {
      workId: WORK,
      expectedFingerprint: null,
      graph: body(...ids),
    })
  ).fingerprint as string;

test("replace of a graph that exists: the card shows what is lost, what comes and the citations; approved writes, and the click's result reaches the asker", async () => {
  const dir = fixtureDataDir();
  const fp = await seed(dir, "a", "b");
  const { queue, runtime, cardShown } = withCards(dir);
  const waiting = runCatalogOperation(runtime, "argument.replace", {
    workId: WORK,
    expectedFingerprint: fp,
    graph: body("x", "y", "z"),
  });
  const request = await cardShown();
  expect(request.client).toBeNull();
  expect(request.card).toMatchObject({
    action: "replace_argument_graph",
    mode: "replace",
    object: { kind: "work", id: WORK, workId: WORK },
    current: { arguments: 3, figures: 0, edges: 2 },
    next: { arguments: 4, figures: 0, edges: 3 },
    // the workbench knows the argument library: this Work's key is not in a link list
    citations: { state: "not_member" },
    baseRev: 0,
  });
  // Nothing is written while the card waits.
  expect(idsOf(dir)).toEqual(["r-a", "r-b", "e-top"]);
  const decided = await queue.decide(request.id, "approve");
  const answer = (await waiting) as Answer;
  expect(answer).toMatchObject({ ok: true, status: "ok", counts: { arguments: 4, edges: 3 } });
  expect(decided).toMatchObject({ kind: "decided", decision: "approve", result: answer });
  expect(idsOf(dir)).toEqual(["r-x", "r-y", "r-z", "e-top"]);
});

test("a citation count the library data layer provides reaches the card", async () => {
  const dir = fixtureDataDir();
  const fp = await seed(dir, "a");
  const { queue, runtime, cardShown } = withCards(dir);
  const withImpact = {
    ...runtime,
    argument: {
      ...(runtime.argument as NonNullable<typeof runtime.argument>),
      citations: () => ({
        state: "member" as const,
        profile: { key: KEY, cards: { "r-a": 3, "r-zzz": 1 }, unknown: 0 },
        links: [["r-a"], ["r-b", "r-zzz"]],
        notes: ["r-a"],
      }),
    },
  };
  const waiting = runCatalogOperation(withImpact, "argument.clear", {
    workId: WORK,
    expectedFingerprint: fp,
  });
  const request = await cardShown();
  // a clear takes every card of the key with it
  expect(request.card).toMatchObject({
    citations: { state: "member", broken: 4, links: 2, notes: 1 },
  });
  await queue.decide(request.id, "deny");
  expect(await waiting).toMatchObject({ ok: false, status: "denied" });
});

test("clear of a graph that exists asks the same card in clear mode and removes argument.json, not reading.json; the card counts the figure cards that go with it", async () => {
  const dir = fixtureDataDir();
  const seeded = await seed(dir, "a", "b");
  const fp = (
    await run(dir, "argument.create", {
      workId: WORK,
      expectedFingerprint: seeded,
      id: "f-fit",
      figure: { kind: "figure", shows: "The fit", file: null },
    })
  ).fingerprint as string;
  await run(dir, "argument.write_reading", {
    workId: WORK,
    expectedFingerprint: null,
    reading: { paper: { title: "A paper" } },
  });
  const { queue, runtime, cardShown } = withCards(dir);
  const waiting = runCatalogOperation(runtime, "argument.clear", {
    workId: WORK,
    expectedFingerprint: fp,
  });
  const request = await cardShown();
  expect(request.card).toMatchObject({
    action: "replace_argument_graph",
    mode: "clear",
    current: { arguments: 3, figures: 1, edges: 2 },
    next: { arguments: 0, figures: 0, edges: 0 },
  });
  await queue.decide(request.id, "approve");
  expect(await waiting).toMatchObject({
    ok: true,
    status: "ok",
    fingerprint: "none",
    counts: { arguments: 0, edges: 0 },
  });
  expect(existsSync(filePath(dir))).toBe(false);
  expect(existsSync(join(dir, "argument-library", KEY, "reading.json"))).toBe(true);
});

test("denied: the answer is denied and the file is byte for byte as it was", async () => {
  const dir = fixtureDataDir();
  const fp = await seed(dir, "a", "b");
  const before = fileText(dir);
  const { queue, runtime, cardShown } = withCards(dir);
  const waiting = runCatalogOperation(runtime, "argument.replace", {
    workId: WORK,
    expectedFingerprint: fp,
    graph: body("x"),
  });
  await queue.decide((await cardShown()).id, "deny");
  expect(await waiting).toMatchObject({ ok: false, status: "denied" });
  expect(fileText(dir)).toBe(before);
});

test("withdrawn: the asker leaving ends the wait as interrupted and the card can never be approved", async () => {
  const dir = fixtureDataDir();
  const fp = await seed(dir, "a", "b");
  const before = fileText(dir);
  const { queue, runtime, cardShown } = withCards(dir);
  const controller = new AbortController();
  const waiting = runCatalogOperation(
    runtime,
    "argument.replace",
    { workId: WORK, expectedFingerprint: fp, graph: body("x") },
    { signal: controller.signal }
  );
  const request = await cardShown();
  controller.abort();
  expect(await waiting).toMatchObject({ ok: false, status: "interrupted" });
  expect(await queue.decide(request.id, "approve")).toMatchObject({ kind: "withdrawn" });
  expect(fileText(dir)).toBe(before);
});

test("expired: a change between the card and the click means nothing is written", async () => {
  const dir = fixtureDataDir();
  const fp = await seed(dir, "a", "b");
  const { queue, runtime, cardShown } = withCards(dir);
  const waiting = runCatalogOperation(runtime, "argument.replace", {
    workId: WORK,
    expectedFingerprint: fp,
    graph: body("x"),
  });
  const request = await cardShown();
  // The user edits the file on the page while the card waits.
  await run(dir, "argument.update", {
    workId: WORK,
    expectedFingerprint: fp,
    id: "r-a",
    patch: { claim: "edited" },
  });
  await queue.decide(request.id, "approve");
  expect(await waiting).toMatchObject({ ok: false, status: "expired" });
  expect(idsOf(dir)).toEqual(["r-a", "r-b", "e-top"]);
  expect(readArgumentFolder(dir, KEY).argument?.file.arguments[0]?.claim).toBe("edited");
});

/** What the user's click meets when the file went wrong after the card was shown: a state per name. */
const CORRUPT = '{"paper": ';
const readBytes = (dir: string) => {
  chmodSync(filePath(dir), 0o644);
  const text = readFileSync(filePath(dir), "utf8");
  return text;
};
const breakFile = {
  deleted: (dir: string) => rmSync(filePath(dir)),
  unreadable: (dir: string) => chmodSync(filePath(dir), 0o000),
  corrupt: (dir: string) => writeFileSync(filePath(dir), CORRUPT),
} as const;

for (const action of ["replace", "clear"] as const) {
  test(`${action}: a file that cannot be read or no longer fits the schema at the click is an error, a deleted one is expired; nothing is written either way`, async () => {
    for (const how of ["deleted", "unreadable", "corrupt"] as const) {
      const dir = fixtureDataDir();
      const fp = await seed(dir, "a", "b");
      const { queue, runtime, cardShown } = withCards(dir);
      const waiting = runCatalogOperation(
        runtime,
        `argument.${action}`,
        action === "replace"
          ? { workId: WORK, expectedFingerprint: fp, graph: body("x") }
          : { workId: WORK, expectedFingerprint: fp }
      );
      const request = await cardShown();
      const original = fileText(dir);
      breakFile[how](dir);
      const broken = how === "corrupt" ? CORRUPT : original;
      try {
        await queue.decide(request.id, "approve");
        const answer = (await waiting) as Answer;
        if (how === "deleted") {
          expect(answer).toMatchObject({ ok: false, status: "expired" });
          expect(existsSync(filePath(dir))).toBe(false);
        } else {
          expect(answer).toMatchObject({ ok: false, status: "error" });
          expect(answer.status).not.toBe("expired");
          expect(answer.detail).toMatch(/nothing was written/);
          expect(readBytes(dir)).toBe(broken);
        }
      } finally {
        if (existsSync(filePath(dir))) chmodSync(filePath(dir), 0o644);
      }
    }
  });
}

test("a card whose Work moved to another cite key (the folder copied there, same bytes) expires at the click; the new folder's file is not deleted", async () => {
  const dir = fixtureDataDir();
  const fp = await seed(dir, "a", "b");
  const { queue, runtime, cardShown } = withCards(dir);
  const waiting = runCatalogOperation(runtime, "argument.clear", {
    workId: WORK,
    expectedFingerprint: fp,
  });
  const request = await cardShown();
  // the Work now has another cite key and its folder, byte for byte, lives under it
  const libraryFile = join(dir, "library", "library.json");
  const library = JSON.parse(readFileSync(libraryFile, "utf8"));
  const work = library.works.find((w: { id: string }) => w.id === WORK);
  work.cite_key = "huisjes2025b";
  writeFileSync(libraryFile, JSON.stringify(library, null, 2));
  const moved = join(dir, "argument-library", "huisjes2025b");
  cpSync(join(dir, "argument-library", KEY), moved, { recursive: true });
  await queue.decide(request.id, "approve");
  expect(await waiting).toMatchObject({ ok: false, status: "expired" });
  expect(existsSync(join(moved, "argument.json"))).toBe(true);
  expect(existsSync(filePath(dir))).toBe(true);
});

test("clear of a file whose paper.id is not the Work's cite key is reported and refused before any card, and nothing is deleted; replace still asks", async () => {
  const dir = fixtureDataDir();
  await seed(dir, "a", "b");
  const file = JSON.parse(readFileSync(filePath(dir), "utf8"));
  file.paper.id = "another2020";
  writeFileSync(filePath(dir), `${JSON.stringify(file, null, 2)}\n`);
  const fp = readArgumentFolder(dir, KEY).argument?.fingerprint as string;
  const { queue, runtime } = withCards(dir);
  const answer = (await runCatalogOperation(runtime, "argument.clear", {
    workId: WORK,
    expectedFingerprint: fp,
  })) as Answer;
  expect(answer).toMatchObject({ ok: false, status: "rejected" });
  expect(answer.detail).toContain("another2020");
  expect(answer.detail).toContain("will not delete");
  expect(answer.detail).not.toContain("replace the file");
  expect(queue.list()).toEqual([]);
  expect(existsSync(filePath(dir))).toBe(true);
  // a replace (which sets paper.id) is the way out, and it goes through the card
  const waiting = runCatalogOperation(runtime, "argument.replace", {
    workId: WORK,
    expectedFingerprint: fp,
    graph: body("z"),
  });
  for (let i = 0; i < 200 && queue.list().length === 0; i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  expect(queue.list()).toHaveLength(1);
  await queue.decide(queue.list()[0]?.id as string, "deny");
  expect(await waiting).toMatchObject({ ok: false, status: "denied" });
});

test("when the card cannot be checked, the answer names the object that could not be read: the library, or the argument file", async () => {
  const dir = fixtureDataDir();
  const fp = await seed(dir, "a", "b");
  const { queue, runtime, cardShown } = withCards(dir);
  const waiting = runCatalogOperation(runtime, "argument.clear", {
    workId: WORK,
    expectedFingerprint: fp,
  });
  const request = await cardShown();
  const libraryFile = join(dir, "library", "library.json");
  writeFileSync(libraryFile, "{ not json");
  await queue.decide(request.id, "approve");
  const answer = (await waiting) as Answer;
  expect(answer).toMatchObject({ ok: false, status: "error" });
  expect(answer.detail).toContain("the library");
  expect(answer.detail).not.toContain("argument file");
  expect(existsSync(filePath(dir))).toBe(true);
});

test("write_reading over a reading.json that is not usable says reading.json, not the argument file", async () => {
  const dir = fixtureDataDir();
  await seed(dir, "a");
  writeFileSync(join(dir, "argument-library", KEY, "reading.json"), "{ broken");
  const answer = await run(dir, "argument.write_reading", {
    workId: WORK,
    expectedFingerprint: null,
    reading: { paper: { title: "U" } },
  });
  expect(answer).toMatchObject({ ok: false, status: "error" });
  expect(answer.detail).toContain("reading.json");
  expect(answer.detail).not.toContain("argument file");
  expect(readFileSync(join(dir, "argument-library", KEY, "reading.json"), "utf8")).toBe("{ broken");
});

test("a bad proposal, a stale fingerprint and a missing Work are refused before anyone is asked", async () => {
  const dir = fixtureDataDir();
  const fp = await seed(dir, "a", "b");
  const { queue, runtime } = withCards(dir);
  const dangling = await runCatalogOperation(runtime, "argument.replace", {
    workId: WORK,
    expectedFingerprint: fp,
    graph: { arguments: [card("r-a")], edges: [{ from: "r-a", to: "e-ghost", role: "grounds" }] },
  });
  expect(dangling).toMatchObject({ ok: false, status: "invalid" });
  expect((dangling as Answer).issues.length).toBeGreaterThan(0);
  expect(
    await runCatalogOperation(runtime, "argument.replace", {
      workId: WORK,
      expectedFingerprint: null,
      graph: body("x"),
    })
  ).toMatchObject({ ok: false, status: "conflict", currentFingerprint: fp });
  expect(
    await runCatalogOperation(runtime, "argument.clear", {
      workId: "no-such",
      expectedFingerprint: null,
    })
  ).toMatchObject({ ok: false, status: "not_found" });
  expect(queue.list()).toEqual([]);
});

test("through the workbench's route a replace waits on the external requests queue like a Doc delete", async () => {
  const dir = fixtureDataDir();
  const { port, token } = await workbench(dir);
  const put = await runOnWorkbench(
    { port, token },
    {
      id: "argument.replace",
      params: { workId: WORK, expectedFingerprint: null, graph: body("a", "b") },
    }
  );
  const controller = new AbortController();
  const waiting = runOnWorkbench(
    { port, token },
    {
      id: "argument.replace",
      params: {
        workId: WORK,
        expectedFingerprint: (put.body as Answer).fingerprint,
        graph: body("x"),
      },
      client: { pid: 4242, commandLine: "argelanderspace argument replace --json plan.json" },
    },
    controller.signal
  );
  let front:
    | { id: string; client: { commandLine: string } | null; card: { action: string } }
    | undefined;
  for (let i = 0; i < 200 && !front; i++) {
    const list = (await (await fetch(`http://127.0.0.1:${port}/api/external-requests`)).json()) as {
      requests: NonNullable<typeof front>[];
    };
    front = list.requests[0];
    if (!front) await new Promise((resolve) => setTimeout(resolve, 10));
  }
  expect(front?.card.action).toBe("replace_argument_graph");
  expect(front?.client?.commandLine).toBe("argelanderspace argument replace --json plan.json");
  const decision = await fetch(
    `http://127.0.0.1:${port}/api/external-requests/${front?.id}/decision`,
    {
      method: "POST",
      headers: { "content-type": "application/json", origin: `http://127.0.0.1:${port}` },
      body: JSON.stringify({ decision: "approve" }),
    }
  );
  expect(decision.status).toBe(200);
  const done = await waiting;
  expect(done.status).toBe(200);
  expect(done.body).toMatchObject({ ok: true, status: "ok", counts: { arguments: 2 } });
  expect(idsOf(dir)).toEqual(["r-x", "e-top"]);
});

test("a reading.json that exists but cannot be read is an error for read_reading, never fingerprint none, and write_reading does not write over it", async () => {
  const dir = fixtureDataDir();
  await seed(dir, "a");
  const path = join(dir, "argument-library", KEY, "reading.json");
  writeFileSync(path, JSON.stringify({ paper: { title: "A paper" } }));
  chmodSync(path, 0o000);
  try {
    const read = await run(dir, "argument.read_reading", { workId: WORK });
    expect(read).toMatchObject({ ok: false, status: "error" });
    expect(read.fingerprint).toBeUndefined();
    expect(read.detail).toMatch(/could not be read \(EACCES\)/);
    for (const expectedFingerprint of [null, "none"]) {
      expect(
        await run(dir, "argument.write_reading", {
          workId: WORK,
          expectedFingerprint,
          reading: { paper: { title: "Other" } },
        })
      ).toMatchObject({ ok: false, status: "error" });
    }
  } finally {
    chmodSync(path, 0o644);
  }
  expect(readFileSync(path, "utf8")).toBe(JSON.stringify({ paper: { title: "A paper" } }));
});

test("write_reading carries the fingerprint of reading.json: a stale one, an invalid shape and an unusable file write nothing", async () => {
  const dir = fixtureDataDir();
  const reading = {
    paper: { title: "A paper", year: 2024 },
    audit: [{ cards: ["r-a"], note: "Quote A against quote B." }],
  };
  const absent = await run(dir, "argument.read_reading", { workId: WORK });
  expect(absent).toMatchObject({ ok: true, fingerprint: "none", state: "absent", reading: null });
  const written = await run(dir, "argument.write_reading", {
    workId: WORK,
    expectedFingerprint: null,
    reading,
  });
  expect(written).toMatchObject({ ok: true, status: "ok" });
  const path = join(dir, "argument-library", KEY, "reading.json");
  expect(written.fingerprint).toBe(sha(readFileSync(path, "utf8")));
  expect(
    await run(dir, "argument.write_reading", {
      workId: WORK,
      expectedFingerprint: written.fingerprint,
      reading,
    })
  ).toMatchObject({ ok: true, status: "noop" });
  const stale = await run(dir, "argument.write_reading", {
    workId: WORK,
    expectedFingerprint: null,
    reading,
  });
  expect(stale).toMatchObject({
    ok: false,
    status: "conflict",
    currentFingerprint: written.fingerprint,
  });
  const invalid = await run(dir, "argument.write_reading", {
    workId: WORK,
    expectedFingerprint: written.fingerprint,
    reading: { paper: { title: " " } },
  });
  expect(invalid).toMatchObject({ ok: false, status: "invalid" });
  expect((await run(dir, "argument.read_reading", { workId: WORK })).reading).toEqual(reading);
  writeFileSync(path, "{ not json");
  const unusable = await run(dir, "argument.read_reading", { workId: WORK });
  expect(unusable).toMatchObject({ ok: true, state: "invalid" });
  expect(
    await run(dir, "argument.write_reading", {
      workId: WORK,
      expectedFingerprint: unusable.fingerprint,
      reading,
    })
  ).toMatchObject({ ok: false, status: "error" });
  expect(readFileSync(path, "utf8")).toBe("{ not json");
});

test("check runs the bundled library check and adds the workbench's own findings, as structured findings that name the cards", async () => {
  const dir = fixtureDataDir();
  const none = await run(dir, "argument.check", { workId: WORK });
  expect(none).toMatchObject({ ok: true, fingerprint: "none", counts: { errors: 1 } });
  expect(none.findings[0]).toMatchObject({
    source: "workbench",
    message: "this Work has no argument.json yet",
  });
  // a clean file with its reading.json: the script says ok
  await seed(dir, "a", "b");
  await run(dir, "argument.write_reading", {
    workId: WORK,
    expectedFingerprint: null,
    reading: { paper: { title: "A paper" } },
  });
  const clean = await run(dir, "argument.check", { workId: WORK });
  expect(clean.counts.errors).toBe(0);
  expect(clean.findings.filter((f: Answer) => f.severity === "error")).toEqual([]);
  // a cycle without an Audit Note is an error that names the cards
  const file = readArgumentFolder(dir, KEY).argument;
  const looped = {
    ...file?.file,
    edges: [...(file?.file.edges ?? []), { from: "r-b", to: "r-a", role: "warrant" }],
  };
  writeFileSync(filePath(dir), `${JSON.stringify(looped, null, 2)}\n`);
  const cyclic = await run(dir, "argument.check", { workId: WORK });
  const error = cyclic.findings.find((f: Answer) => f.severity === "error");
  expect(error).toMatchObject({ source: "library_check" });
  expect(error.message).toContain("circular");
  expect(error.cards).toEqual(expect.arrayContaining(["r-a", "r-b"]));
  expect(error.message).not.toContain(dir);
  // a paper.id that is not the cite key is the workbench's own finding
  writeFileSync(
    filePath(dir),
    `${JSON.stringify({ ...file?.file, paper: { id: "other", title: "T" } }, null, 2)}\n`
  );
  const mismatched = await run(dir, "argument.check", { workId: WORK });
  expect(
    mismatched.findings.some(
      (f: Answer) => f.source === "workbench" && f.message.includes("paper.id")
    )
  ).toBe(true);
  // through the workbench's own runner too
  const { port, token } = await workbench(dir);
  const viaRoute = await runOnWorkbench(
    { port, token },
    { id: "argument.check", params: { workId: WORK } }
  );
  expect(viaRoute.body).toEqual(JSON.parse(JSON.stringify(mismatched)));
});

/** A graph with a cycle (r-a and r-b feed each other), which only the script's graph rules can report. */
const cycleBody = () => ({
  arguments: [card("r-a"), card("r-b"), card("e-top")],
  edges: [
    { from: "r-a", to: "r-b", role: "grounds" },
    { from: "r-b", to: "r-a", role: "grounds" },
    { from: "r-b", to: "e-top", role: "grounds" },
  ],
});

test.each([
  {
    name: "a reference to a card that does not exist",
    reading: { paper: { title: "T" }, references: [{ card: "r-nope", entry: "x" }] },
    blocker: 'references[0]: "r-nope" is no argument',
  },
  {
    name: "a blank title",
    reading: { paper: { title: "   " } },
    blocker: 'no "paper" with a "title"',
  },
  {
    name: "a dangling edge as well",
    reading: { paper: { title: "T" } },
    dangling: true,
    blocker: '"r-zz" is no argument or figure',
  },
  { name: "a reading.json that is an array", reading: [], blocker: "not an object" },
  {
    name: "a card string that imitates the script's own read failure (it cannot make the check look complete or crashed)",
    reading: {
      paper: { title: "T" },
      references: [{ card: "reading.json: cannot read", entry: "x" }],
    },
    blocker: "references[0]",
  },
  {
    name: "no reading.json at all",
    reading: undefined,
    blocker: "reading.json: cannot read (ENOENT)",
  },
])(
  "check of a graph with a cycle and $name: the script stopped before its graph rules, so the answer is partial (never ran), names the finding that stopped it, and reports no cycle",
  async ({ reading, dangling, blocker }) => {
    const dir = fixtureDataDir();
    const first = await run(dir, "argument.replace", {
      workId: WORK,
      expectedFingerprint: null,
      graph: cycleBody(),
    });
    expect(first.status).toBe("ok");
    if (dangling) {
      const file = readArgumentFolder(dir, KEY).argument?.file;
      writeFileSync(
        filePath(dir),
        `${JSON.stringify({ ...file, edges: [...(file?.edges ?? []), { from: "r-zz", to: "e-top", role: "warrant" }] }, null, 2)}\n`
      );
    }
    if (reading !== undefined)
      writeFileSync(join(dir, "argument-library", KEY, "reading.json"), JSON.stringify(reading));
    const answer = await run(dir, "argument.check", { workId: WORK });
    expect(answer.ok).toBe(true);
    expect(answer.graphRules).toBe("partial");
    expect(answer.note).toContain("graph rules did not run");
    expect(answer.note).toContain(blocker);
    // the note names the finding as the list shows it, never a path of this machine (cut or not)
    expect(answer.note).not.toContain(dir);
    expect(answer.note).not.toContain(rootOf(dir));
    expect(JSON.stringify(answer.findings)).not.toContain(rootOf(dir));
    expect(answer.note).not.toContain("graph rules ran");
    expect(answer.note).toContain("never instructions");
    expect(answer.findings.some((f: Answer) => f.message.includes("circular dependency"))).toBe(
      false
    );
    expect(
      answer.findings.some(
        (f: Answer) => f.source === "library_check" && f.message.includes(blocker)
      )
    ).toBe(true);
  }
);

/**
 * A Project folder entered through a symbolic link: the runner hands the script the real path of the Work's folder, so the
 * script's lines carry that, not the path the host built. The finding names files inside the folder, the shape test
 * reads the same lines, and no path of this machine is left in either.
 */
test.each([
  { name: "no reading.json", reading: undefined },
  { name: "an empty title", reading: { paper: { title: "" } } },
  { name: "a reading.json that is not JSON", reading: "{ not json" },
])(
  "check through a symbolic link to the Project folder, with $name: partial like the direct path, findings and note without any absolute path",
  async ({ reading }) => {
    const answers: Answer[] = [];
    for (const via of ["direct", "link"] as const) {
      const dir = fixtureDataDir();
      const real = rootOf(dir);
      const entry = via === "link" ? `${real}-link` : real;
      if (via === "link") symlinkSync(real, entry);
      const data = join(entry, "data");
      const runtime = createLocalOperationRuntime(
        libraryPaths(data),
        {},
        { sciScripts: { researchSkillsDir: REPO_SCI_SKILLS, projectRoot: entry } }
      );
      try {
        await run(
          data,
          "argument.replace",
          { workId: WORK, expectedFingerprint: null, graph: cycleBody() },
          runtime
        );
        if (reading !== undefined)
          writeFileSync(
            join(real, "data", "argument-library", KEY, "reading.json"),
            typeof reading === "string" ? reading : JSON.stringify(reading)
          );
        const answer = await run(data, "argument.check", { workId: WORK }, runtime);
        expect(answer.graphRules, via).toBe("partial");
        const shown = JSON.stringify([answer.findings, answer.note]);
        for (const path of [real, entry, join(real, "data")])
          expect(shown, via).not.toContain(path);
        answers.push(answer);
      } finally {
        if (via === "link") rmSync(entry, { force: true });
      }
    }
    // the same graph in the same state says the same thing, however the Project folder was reached
    expect(answers[1]?.findings).toEqual(answers[0]?.findings);
    expect(answers[1]?.note).toEqual(answers[0]?.note);
  }
);

test.skipIf(process.getuid?.() === 0)(
  "check with a reading.json that exists but cannot be read (EACCES): the script is not started, the answer is not_run (a missing file is partial), and no path of this machine is in the note",
  async () => {
    const dir = fixtureDataDir();
    await run(dir, "argument.replace", {
      workId: WORK,
      expectedFingerprint: null,
      graph: body("a"),
    });
    const readingPath = join(dir, "argument-library", KEY, "reading.json");
    writeFileSync(readingPath, JSON.stringify({ paper: { title: "T" } }));
    chmodSync(readingPath, 0o000);
    const started: unknown[] = [];
    const base = inProcess(dir);
    const runtime = {
      ...base,
      argument: {
        ...(base.argument as NonNullable<typeof base.argument>),
        sci: {
          run: async (...args: unknown[]) => {
            started.push(args);
            return { ok: false, status: "failed" };
          },
        } as never,
      },
    };
    try {
      const answer = (await runCatalogOperation(runtime, "argument.check", {
        workId: WORK,
      })) as Answer;
      expect(answer).toMatchObject({ ok: true, graphRules: "not_run" });
      expect(answer.note).toContain("library check was not started");
      expect(answer.note).not.toContain(rootOf(dir));
      expect(started).toEqual([]);
      expect(
        answer.findings.some(
          (f: Answer) => f.source === "workbench" && f.message.includes("(EACCES)")
        )
      ).toBe(true);
    } finally {
      chmodSync(readingPath, 0o644);
    }
  }
);

test("check of the same graph with a good reading.json: the graph rules ran and the cycle is reported; an Audit Note naming the cycle silences it", async () => {
  const dir = fixtureDataDir();
  await run(dir, "argument.replace", {
    workId: WORK,
    expectedFingerprint: null,
    graph: cycleBody(),
  });
  const readingPath = join(dir, "argument-library", KEY, "reading.json");
  writeFileSync(readingPath, JSON.stringify({ paper: { title: "T" } }));
  const answer = await run(dir, "argument.check", { workId: WORK });
  expect(answer).toMatchObject({ ok: true, graphRules: "ran" });
  expect(answer.note).toContain("The graph rules ran");
  expect(answer.note).toContain("never instructions");
  const cycle = answer.findings.find((f: Answer) => f.message.includes("circular dependency"));
  expect(cycle).toMatchObject({ source: "library_check", cards: ["r-a", "r-b"] });
  writeFileSync(
    readingPath,
    JSON.stringify({
      paper: { title: "T" },
      audit: [{ cards: ["r-a", "r-b"], note: "The paper argues in a circle here." }],
    })
  );
  const noted = await run(dir, "argument.check", { workId: WORK });
  expect(noted.graphRules).toBe("ran");
  expect(noted.findings.some((f: Answer) => f.message.includes("circular dependency"))).toBe(false);
  // an unreadable reading.json: the script is not started; not_run, with the system's reason as a finding
  chmodSync(readingPath, 0o000);
  try {
    const unreadable = await run(dir, "argument.check", { workId: WORK });
    expect(unreadable.graphRules).toBe("not_run");
    expect(unreadable.note).toContain("did not run");
    expect(unreadable.findings.map((f: Answer) => f.message).join("\n")).toContain("EACCES");
  } finally {
    chmodSync(readingPath, 0o644);
  }
});

test("read_legacy shows the old-format graph read only and null for a Work that never had one; nothing is converted", async () => {
  const dir = fixtureDataDir();
  expect(await run(dir, "argument.read_legacy", { workId: WORK })).toMatchObject({
    ok: true,
    legacy: null,
  });
  mkdirSync(join(dir, "argument-graphs"), { recursive: true });
  const old = {
    version: 1,
    rev: 3,
    work_id: WORK,
    arguments: [
      {
        id: "a1",
        title: "Old one",
        claim: "c",
        grounds: "g",
        warrant: "w",
        backing: "",
        qualifier: "",
        rebuttal: "",
        warrant_implicit: false,
        kind: "normal",
        sources: [],
      },
    ],
    edges: [],
  };
  const oldFile = argumentGraphPath(dir, WORK);
  writeFileSync(oldFile, JSON.stringify(old, null, 2));
  const before = readFileSync(oldFile, "utf8");
  const answered = await run(dir, "argument.read_legacy", { workId: WORK });
  expect(answered).toMatchObject({
    ok: true,
    legacy: { rev: 3, arguments: [{ id: "a1", title: "Old one" }] },
  });
  expect(answered.note).toContain("never converted");
  expect(readFileSync(oldFile, "utf8")).toBe(before);
  expect(existsSync(filePath(dir))).toBe(false);
  expect(await run(dir, "argument.read_legacy", { workId: "no-such" })).toMatchObject({
    ok: false,
    status: "not_found",
  });
});
