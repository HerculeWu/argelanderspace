/**
 * `argelanderspace argument read|create|update|delete|undo-delete|add-edge|remove-edge|replace|clear|read-reading|
 * write-reading|check|read-legacy` (release-0.2 ticket 08; the shared schema, sci-skills alignment ticket 05): the real
 * `bin.js` as a child process. The catalog commands share the `argument` group with the retired `argument get` /
 * `argument put` (their one-line answer is `argument.test.ts`'s golden). Covers the two paths (no workbench: in this
 * process; a running workbench: its route) and the user's card on a replace or clear of a Work that has a graph -
 * approved (0), denied (3), no workbench (1, nothing written).
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { argumentFolderPath } from "@argelanderspace/core";
import { resolveGlobalDirsLeniently } from "@argelanderspace/infra";
import {
  createServer,
  newWorkbenchToken,
  type RunningServer,
  registerWorkbench,
} from "@argelanderspace/server";
import { afterEach, expect, test } from "vitest";

const PKG = fileURLToPath(new URL("..", import.meta.url));
const BIN = join(PKG, "dist", "bin.js");
const WORK = "arxiv:2603.03522";
const roots: string[] = [];
const closers: (() => unknown)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), "aspace-cli-argops-"));
  roots.push(root);
  const dataDir = join(root, "data");
  mkdirSync(join(dataDir, "library"), { recursive: true });
  cpSync(
    join(PKG, "..", "core", "tests", "fixtures", "library.json"),
    join(dataDir, "library", "library.json")
  );
  const env = { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, "xdg") };
  let n = 0;
  /** The parameters as a --json file (the only way to give an object). */
  const json = (value: unknown) => {
    const file = join(root, `params-${n++}.json`);
    writeFileSync(file, JSON.stringify(value));
    return file;
  };
  const cli = (args: string[]) => {
    const r = spawnSync(process.execPath, [BIN, ...args, "--data-dir", dataDir], {
      env,
      encoding: "utf8",
    });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  const cliAsync = (args: string[]) =>
    new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [BIN, ...args, "--data-dir", dataDir], { env });
      let stdout = "";
      let stderr = "";
      child.stdout?.on("data", (d) => (stdout += d));
      child.stderr?.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
  const file = () => {
    try {
      return readFileSync(
        join(argumentFolderPath(dataDir, "huisjes2025"), "argument.json"),
        "utf8"
      );
    } catch {
      return "";
    }
  };
  return { dataDir, cli, cliAsync, json, file };
}

async function startWorkbench(dataDir: string) {
  const token = newWorkbenchToken();
  const srv: RunningServer = createServer({
    globalDirs: resolveGlobalDirsLeniently({}).dirs,
    dataDir,
    port: 0,
    heartbeatMs: 0,
    webDist: null,
    operationToken: token,
  });
  closers.push(() => srv.close().catch(() => {}));
  const port = await srv.ready();
  const registration = await registerWorkbench(dataDir, { port, token });
  closers.push(() => registration.revoke());
  const api = `http://127.0.0.1:${port}/api/external-requests`;
  const waitForCard = async () => {
    for (let i = 0; i < 400; i++) {
      const list = (await (await fetch(api)).json()) as {
        requests: { id: string; card: Record<string, unknown> }[];
      };
      if (list.requests[0]) return list.requests[0];
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error("no card was shown");
  };
  const decide = (id: string, decision: "approve" | "deny") =>
    fetch(`${api}/${id}/decision`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: `http://127.0.0.1:${port}` },
      body: JSON.stringify({ decision }),
    });
  return { waitForCard, decide, close: () => srv.close() };
}

const card = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  kind: id.startsWith("e-") ? "end" : "result",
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
    ? { rank: "main", sentence: `line of ${id}`, reader: `reader of ${id}` }
    : {}),
  ...extra,
});
const draft = (id: string) => {
  const { id: _id, ...rest } = card(id);
  return rest;
};
/** Result cards `r-<ids>` each feeding the next, and the main End `e-top`. */
const body = (...ids: string[]) => ({
  arguments: [...ids.map((id) => card(`r-${id}`)), card("e-top")],
  edges: [...ids.map((id) => `r-${id}`), "e-top"]
    .slice(1)
    .map((to, i) => ({ from: `r-${ids[i]}`, to, role: "grounds" })),
});
const fingerprintOf = (stdout: string) => JSON.parse(stdout).fingerprint as string;

test("the group lists the catalog commands next to the retired get and put", () => {
  const { cli } = setup();
  const group = cli(["argument", "--help"]);
  expect(group.status).toBe(0);
  const commands = group.stdout.slice(group.stdout.indexOf("Commands:"));
  const listed = [...commands.matchAll(/^ {2}([a-z-]+)(?: \[options\]| \[args\.\.\.\])?/gm)].map(
    (m) => m[1]
  );
  expect(listed).toEqual([
    "get",
    "put",
    "read",
    "read-reading",
    "read-legacy",
    "check",
    "create",
    "update",
    "delete",
    "undo-delete",
    "add-edge",
    "remove-edge",
    "replace",
    "clear",
    "write-reading",
    // a Paper's own reads (ticket 14): the rest take --paper in place of --work-id
    "papers",
    "shape",
    "judgements",
    "help",
  ]);
  // object parameters are options that take JSON text (ticket 07), and --json still takes the whole object
  const create = cli(["argument", "create", "--help"]).stdout;
  expect(create).toContain("--work-id <string>");
  expect(create).toContain("--expected-fingerprint <string>");
  expect(create).toContain("--argument <json>");
  expect(create).toContain("--figure <json>");
  expect(create).toContain("--json <file|->");
  // the retired commands answer one line whatever they are asked, `--help` included
  expect(cli(["argument", "get", "--help"]).stderr).toMatch(/^error: "argument get" is retired/);
});

test("without a workbench: replace, create, read, update, edges and delete run in this process; the fingerprint chains", () => {
  const { cli, json, file } = setup();
  const first = cli([
    "argument",
    "replace",
    "--json",
    json({ workId: WORK, expectedFingerprint: null, graph: body("a", "b") }),
  ]);
  expect(first.status).toBe(0);
  const fp1 = fingerprintOf(first.stdout);
  expect(JSON.parse(first.stdout)).toEqual({
    ok: true,
    status: "ok",
    fingerprint: fp1,
    counts: { arguments: 3, figures: 0, edges: 2 },
  });
  const created = cli([
    "argument",
    "create",
    "--json",
    json({ workId: WORK, expectedFingerprint: fp1, id: "r-c", argument: draft("r-c") }),
  ]);
  expect(created.status).toBe(0);
  expect(JSON.parse(created.stdout)).toMatchObject({
    ok: true,
    id: "r-c",
    counts: { arguments: 4 },
  });
  const fp2 = fingerprintOf(created.stdout);
  const edge = cli([
    "argument",
    "add-edge",
    "--work-id",
    WORK,
    "--expected-fingerprint",
    fp2,
    "--from",
    "r-c",
    "--to",
    "r-a",
    "--role",
    "warrant",
  ]);
  expect(JSON.parse(edge.stdout)).toMatchObject({ ok: true, counts: { arguments: 4, edges: 3 } });
  const fp3 = fingerprintOf(edge.stdout);
  const updated = cli([
    "argument",
    "update",
    "--json",
    json({ workId: WORK, expectedFingerprint: fp3, id: "r-a", patch: { claim: "new" } }),
  ]);
  expect(JSON.parse(updated.stdout)).toMatchObject({ ok: true });
  const fp4 = fingerprintOf(updated.stdout);
  const read = cli(["argument", "read", "--work-id", WORK]);
  expect(read.status).toBe(0);
  const answer = JSON.parse(read.stdout);
  expect(answer).toMatchObject({
    ok: true,
    fingerprint: fp4,
    counts: { arguments: 4, figures: 0, edges: 3 },
  });
  expect(answer.arguments.find((a: { id: string }) => a.id === "r-a").claim).toBe("new");
  const removed = cli([
    "argument",
    "remove-edge",
    "--work-id",
    WORK,
    "--expected-fingerprint",
    fp4,
    "--from",
    "r-c",
    "--to",
    "r-a",
    "--role",
    "warrant",
  ]);
  expect(JSON.parse(removed.stdout)).toMatchObject({ ok: true, counts: { edges: 2 } });
  const deleted = cli([
    "argument",
    "delete",
    "--work-id",
    WORK,
    "--expected-fingerprint",
    fingerprintOf(removed.stdout),
    "--id",
    "r-c",
  ]);
  expect(JSON.parse(deleted.stdout)).toMatchObject({ ok: true, removed: { id: "r-c" } });
  expect(JSON.parse(file()).arguments.map((a: { id: string }) => a.id)).toEqual([
    "r-a",
    "r-b",
    "e-top",
  ]);
  // the file is the schema's, with the Work's cite key as paper.id
  expect(JSON.parse(file())).toMatchObject({ version: 1, paper: { id: "huisjes2025" } });
});

test("a stale fingerprint is exit 1 with the latest file, a file that does not fit the schema is exit 1 with the problems, a bad parameter is exit 2, and none writes", () => {
  const { cli, json, file } = setup();
  const first = cli([
    "argument",
    "replace",
    "--json",
    json({ workId: WORK, expectedFingerprint: null, graph: body("a") }),
  ]);
  const before = file();
  const stale = cli([
    "argument",
    "update",
    "--json",
    json({ workId: WORK, expectedFingerprint: null, id: "r-a", patch: { claim: "x" } }),
  ]);
  expect(stale.status).toBe(1);
  const conflict = JSON.parse(stale.stdout);
  expect(conflict).toMatchObject({
    ok: false,
    status: "conflict",
    currentFingerprint: fingerprintOf(first.stdout),
  });
  expect(conflict.latest.arguments[0].id).toBe("r-a");
  expect(file()).toBe(before);
  const invalid = cli([
    "argument",
    "update",
    "--json",
    json({
      workId: WORK,
      expectedFingerprint: fingerprintOf(first.stdout),
      id: "r-a",
      patch: { claim: "" },
    }),
  ]);
  expect(invalid.status).toBe(1);
  expect(JSON.parse(invalid.stdout)).toMatchObject({ ok: false, status: "invalid" });
  const wrongPaper = cli([
    "argument",
    "replace",
    "--json",
    json({
      workId: WORK,
      expectedFingerprint: fingerprintOf(first.stdout),
      graph: { ...body("z"), paper: { id: "not-the-key", title: "T" } },
    }),
  ]);
  expect(JSON.parse(wrongPaper.stdout)).toMatchObject({ ok: false });
  const bad = cli(["argument", "delete", "--work-id", WORK, "--expected-fingerprint", "x"]); // no --id
  expect(bad.status).toBe(2);
  expect(JSON.parse(bad.stdout)).toMatchObject({ ok: false, status: "unsupported" });
  const mixed = cli(["argument", "delete", "--work-id", WORK, "--json", json({})]);
  expect(mixed.status).toBe(2);
  const unknownWork = cli(["argument", "read", "--work-id", "no-such"]);
  expect(unknownWork.status).toBe(1);
  expect(JSON.parse(unknownWork.stdout)).toMatchObject({ ok: false, status: "not_found" });
  expect(file()).toBe(before);
});

test("replace into a Work without a graph needs no card; with a graph and no workbench it is refused and nothing is written", () => {
  const { cli, json, file } = setup();
  const first = cli([
    "argument",
    "replace",
    "--json",
    json({ workId: WORK, expectedFingerprint: null, graph: body("a", "b") }),
  ]);
  expect(first.status).toBe(0);
  const fp = fingerprintOf(first.stdout);
  const before = file();
  for (const args of [
    [
      "argument",
      "replace",
      "--json",
      json({ workId: WORK, expectedFingerprint: fp, graph: body("z") }),
    ],
    ["argument", "clear", "--work-id", WORK, "--expected-fingerprint", fp],
  ]) {
    const refused = cli(args);
    expect(refused.status).toBe(1);
    expect(JSON.parse(refused.stdout)).toMatchObject({ ok: false, status: "workbench_required" });
    expect(file()).toBe(before);
  }
});

test("reading.json, the check and the old-format graph: read-reading, write-reading, check, read-legacy", () => {
  const { cli, json, dataDir } = setup();
  const absent = JSON.parse(cli(["argument", "read-reading", "--work-id", WORK]).stdout);
  expect(absent).toMatchObject({ ok: true, fingerprint: "none", state: "absent" });
  const reading = { paper: { title: "A paper" } };
  const written = cli([
    "argument",
    "write-reading",
    "--json",
    json({ workId: WORK, expectedFingerprint: null, reading }),
  ]);
  expect(written.status).toBe(0);
  const stale = cli([
    "argument",
    "write-reading",
    "--json",
    json({ workId: WORK, expectedFingerprint: null, reading }),
  ]);
  expect(stale.status).toBe(1);
  expect(JSON.parse(stale.stdout)).toMatchObject({ ok: false, status: "conflict" });
  const replaced = cli([
    "argument",
    "replace",
    "--json",
    json({ workId: WORK, expectedFingerprint: null, graph: body("a") }),
  ]);
  expect(replaced.status).toBe(0);
  const check = cli(["argument", "check", "--work-id", WORK]);
  expect(check.status).toBe(0);
  const checked = JSON.parse(check.stdout);
  expect(checked).toMatchObject({ ok: true, fingerprint: fingerprintOf(replaced.stdout) });
  expect(checked.counts.errors, JSON.stringify(checked.findings)).toBe(0);
  // no old-format graph: null, and nothing is made
  const legacy = JSON.parse(cli(["argument", "read-legacy", "--work-id", WORK]).stdout);
  expect(legacy).toMatchObject({ ok: true, legacy: null });
  expect(readFileSync(join(dataDir, "library", "library.json"), "utf8").length).toBeGreaterThan(0);
});

test("with a workbench: reads and writes go through it and answer as the process alone does", async () => {
  const alone = setup();
  const via = setup();
  const wb = await startWorkbench(via.dataDir);
  void wb;
  const first = alone.cli([
    "argument",
    "replace",
    "--json",
    alone.json({ workId: WORK, expectedFingerprint: null, graph: body("a") }),
  ]);
  const second = await via.cliAsync([
    "argument",
    "replace",
    "--json",
    via.json({ workId: WORK, expectedFingerprint: null, graph: body("a") }),
  ]);
  expect(second.status).toBe(first.status);
  expect(JSON.parse(second.stdout)).toEqual(JSON.parse(first.stdout));
  const fp = fingerprintOf(first.stdout);
  const steps = (s: ReturnType<typeof setup>) => [
    ["argument", "read", "--work-id", WORK],
    [
      "argument",
      "create",
      "--json",
      s.json({ workId: WORK, expectedFingerprint: fp, id: "r-c", argument: draft("r-c") }),
    ],
    [
      "argument",
      "update",
      "--json",
      s.json({ workId: WORK, expectedFingerprint: fp, id: "r-a", patch: { claim: "x" } }),
    ],
    ["argument", "read", "--work-id", WORK],
  ];
  const left = steps(alone);
  const right = steps(via);
  for (let i = 0; i < left.length; i++) {
    const a = alone.cli(left[i] as string[]);
    const b = await via.cliAsync(right[i] as string[]);
    expect(b.status, String(i)).toBe(a.status);
    expect(JSON.parse(b.stdout), String(i)).toEqual(JSON.parse(a.stdout));
  }
});

test("replace of a Work that has a graph: the card, then approved writes (0) or denied leaves it (3)", {
  timeout: 90_000,
}, async () => {
  const s = setup();
  const first = s.cli([
    "argument",
    "replace",
    "--json",
    s.json({ workId: WORK, expectedFingerprint: null, graph: body("a", "b") }),
  ]);
  const fp = fingerprintOf(first.stdout);
  const before = s.file();
  const wb = await startWorkbench(s.dataDir);

  const denied = s.cliAsync([
    "argument",
    "replace",
    "--json",
    s.json({ workId: WORK, expectedFingerprint: fp, graph: body("x") }),
  ]);
  const firstCard = await wb.waitForCard();
  expect(firstCard.card).toMatchObject({
    action: "replace_argument_graph",
    mode: "replace",
    current: { arguments: 3, figures: 0, edges: 2 },
    next: { arguments: 2, figures: 0, edges: 1 },
    citations: { state: "not_member" },
  });
  await wb.decide(firstCard.id, "deny");
  const refused = await denied;
  expect(refused.status).toBe(3);
  expect(JSON.parse(refused.stdout)).toMatchObject({ ok: false, status: "denied" });
  expect(s.file()).toBe(before);

  const approved = s.cliAsync([
    "argument",
    "clear",
    "--work-id",
    WORK,
    "--expected-fingerprint",
    fp,
  ]);
  const second = await wb.waitForCard();
  expect(second.card).toMatchObject({
    mode: "clear",
    next: { arguments: 0, figures: 0, edges: 0 },
  });
  await wb.decide(second.id, "approve");
  const done = await approved;
  expect(done.status).toBe(0);
  expect(JSON.parse(done.stdout)).toMatchObject({
    ok: true,
    fingerprint: "none",
    counts: { arguments: 0, edges: 0 },
  });
  expect(s.file()).toBe("");
});

test("a conditional operation losing the workbench: exit 1 saying it may have run (not the card-pending exit 4)", {
  timeout: 90_000,
}, async () => {
  const s = setup();
  const first = s.cli([
    "argument",
    "replace",
    "--json",
    s.json({ workId: WORK, expectedFingerprint: null, graph: body("a", "b") }),
  ]);
  const wb = await startWorkbench(s.dataDir);
  const waiting = s.cliAsync([
    "argument",
    "clear",
    "--work-id",
    WORK,
    "--expected-fingerprint",
    fingerprintOf(first.stdout),
  ]);
  await wb.waitForCard();
  await wb.close();
  const result = await waiting;
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toMatch(/may or may not have run/);
  expect(result.stderr).toMatch(/library read-jobs/);
  expect(result.stderr).not.toMatch(/Nothing was done/);
});
