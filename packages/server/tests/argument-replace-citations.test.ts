/**
 * What the replace/clear confirmation card tells of the references of the argument library (sci-skills-alignment
 * ticket 05's `citations` field, filled by the library data layer): the command's own process (the local runtime) and
 * the running workbench's CLI route. The Copilot's card is `copilot-argument-replace-citations.test.ts`.
 *
 * For a replace only the references to cards the new graph no longer has break; a clear breaks all of them. A link list or a
 * reference file that cannot be read is never taken for zero, and the card is bound to every one of those references.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { libraryPaths, readArgumentFolder } from "@argelanderspace/core";
import { afterEach, expect, test } from "vitest";
import { ExternalRequestQueue } from "../src/external-requests.js";
import {
  createLocalOperationRuntime,
  createServer,
  newWorkbenchToken,
  type RunningServer,
  runCatalogOperation,
  runOnWorkbench,
} from "../src/index.js";
import {
  addReference,
  type CitationScenario,
  EXPECTED,
  setCitationScenario,
} from "./argument-citations-fixture.js";
import { isolatedGlobalDirs, stubSources } from "./helpers.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

const WORK = "arxiv:2603.03522";
const KEY = "huisjes2025";
const roots: string[] = [];
const servers: RunningServer[] = [];
afterEach(async () => {
  for (const srv of servers.splice(0)) await srv.close().catch(() => {});
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// biome-ignore lint/suspicious/noExplicitAny: answers are read by shape
type Answer = Record<string, any>;

function fixture(): { root: string; dir: string } {
  const root = mkdtempSync(join(tmpdir(), "aspace-citations-"));
  roots.push(root);
  const dir = join(root, "data");
  mkdirSync(join(dir, "library"), { recursive: true });
  writeFileSync(
    join(dir, "library", "library.json"),
    readFileSync(join(import.meta.dirname, "..", "..", "core", "tests", "fixtures", "library.json"))
  );
  return { root, dir };
}
const card = (id: string) => ({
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
    ? { rank: "main", sentence: `the line of ${id}`, reader: `for a reader: ${id}` }
    : {}),
});
/** `r-<ids>` in a chain feeding `e-top`. */
const body = (...ids: string[]) => ({
  arguments: [...ids.map((id) => card(`r-${id}`)), card("e-top")],
  edges: [...ids.map((id) => `r-${id}`), "e-top"]
    .slice(1)
    .map((to, i) => ({ from: `r-${ids[i]}`, to, role: "grounds" })),
});
const inProcess = (root: string, dir: string) =>
  createLocalOperationRuntime(
    libraryPaths(dir),
    {},
    { sciScripts: { researchSkillsDir: REPO_SCI_SKILLS, projectRoot: root } }
  );
const idsOf = (dir: string) =>
  readArgumentFolder(dir, KEY).argument?.file.arguments.map((a) => a.id) ?? [];
const seed = async (root: string, dir: string) =>
  (
    (await runCatalogOperation(inProcess(root, dir), "argument.replace", {
      workId: WORK,
      expectedFingerprint: null,
      graph: body("a", "b"),
    })) as Answer
  ).fingerprint as string;

function withCards(root: string, dir: string) {
  const queue = new ExternalRequestQueue({ onChanged: () => {} });
  const runtime = { ...inProcess(root, dir), confirm: queue };
  const cardShown = async () => {
    for (let i = 0; i < 300; i++) {
      const front = queue.list()[0];
      if (front) return front;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("no card was shown");
  };
  return { queue, runtime, cardShown };
}

const OPS = { replace: body("x"), clear: undefined } as const;
const paramsOf = (action: "replace" | "clear", fingerprint: string) => ({
  workId: WORK,
  expectedFingerprint: fingerprint,
  ...(action === "replace" ? { graph: OPS.replace } : {}),
});

for (const [scenario, what, replaced, cleared] of EXPECTED) {
  for (const action of ["replace", "clear"] as const) {
    test(`the command's own process, ${action} with ${what}: the card says ${JSON.stringify(action === "replace" ? replaced : cleared)} and nothing is written until it is decided`, async () => {
      const { root, dir } = fixture();
      const fp = await seed(root, dir);
      setCitationScenario(root, dir, KEY, scenario);
      const { queue, runtime, cardShown } = withCards(root, dir);
      const waiting = runCatalogOperation(runtime, `argument.${action}`, paramsOf(action, fp));
      const request = await cardShown();
      expect(request.card).toMatchObject({
        action: "replace_argument_graph",
        mode: action,
        citations: action === "replace" ? replaced : cleared,
      });
      // `unreadable` is only ever present when a file could not be read
      if (scenario !== "file_unreadable")
        expect((request.card as Answer).citations).not.toHaveProperty("unreadable");
      expect(idsOf(dir)).toEqual(["r-a", "r-b", "e-top"]);
      await queue.decide(request.id, "deny");
      expect(await waiting).toMatchObject({ ok: false, status: "denied" });
      expect(idsOf(dir)).toEqual(["r-a", "r-b", "e-top"]);
    });
  }
}

test("a reference added after the card was shown expires it: the click writes nothing", async () => {
  const { root, dir } = fixture();
  const fp = await seed(root, dir);
  setCitationScenario(root, dir, KEY, "member");
  const { queue, runtime, cardShown } = withCards(root, dir);
  const waiting = runCatalogOperation(runtime, "argument.replace", paramsOf("replace", fp));
  const request = await cardShown();
  addReference(root, KEY);
  await queue.decide(request.id, "approve");
  expect(await waiting).toMatchObject({ ok: false, status: "expired" });
  expect(idsOf(dir)).toEqual(["r-a", "r-b", "e-top"]);
});

test("a reference file that goes away after the card was shown is a change of what it told: it expires", async () => {
  const { root, dir } = fixture();
  const fp = await seed(root, dir);
  setCitationScenario(root, dir, KEY, "member");
  const { queue, runtime, cardShown } = withCards(root, dir);
  const waiting = runCatalogOperation(runtime, "argument.replace", paramsOf("replace", fp));
  const request = await cardShown();
  rmSync(join(root, "papers"), { recursive: true });
  await queue.decide(request.id, "approve");
  expect(await waiting).toMatchObject({ ok: false, status: "expired" });
  expect(idsOf(dir)).toEqual(["r-a", "r-b", "e-top"]);
});

test("a reference file that turns unreadable after the card was shown is a change of what it told: expired, not written", async () => {
  const { root, dir } = fixture();
  const fp = await seed(root, dir);
  setCitationScenario(root, dir, KEY, "member");
  const { queue, runtime, cardShown } = withCards(root, dir);
  const waiting = runCatalogOperation(runtime, "argument.replace", paramsOf("replace", fp));
  const request = await cardShown();
  writeFileSync(join(root, "proposals", "p1", "round-1.json"), "garbled");
  await queue.decide(request.id, "approve");
  expect(await waiting).toMatchObject({ ok: false, status: "expired" });
  expect(idsOf(dir)).toEqual(["r-a", "r-b", "e-top"]);
});

test("a link list that cannot be read at the click, though the card knew it, is an error, not a change; nothing is written", async () => {
  const { root, dir } = fixture();
  const fp = await seed(root, dir);
  setCitationScenario(root, dir, KEY, "member");
  const { queue, runtime, cardShown } = withCards(root, dir);
  const waiting = runCatalogOperation(runtime, "argument.replace", paramsOf("replace", fp));
  const request = await cardShown();
  writeFileSync(join(dir, "argument-library", "links.json"), "{ broken");
  await queue.decide(request.id, "approve");
  const answer = (await waiting) as Answer;
  expect(answer.ok).toBe(false);
  expect(answer.status).not.toBe("expired");
  expect(JSON.stringify(answer)).toMatch(/link list could not be read|error/);
  expect(idsOf(dir)).toEqual(["r-a", "r-b", "e-top"]);
});

test("the workbench's CLI route draws the same card from the workbench's own data", async () => {
  for (const [scenario, , replaced] of EXPECTED) {
    const { root, dir } = fixture();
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
      projectRoot: root,
    });
    servers.push(srv);
    const port = await srv.ready();
    const put = await runOnWorkbench(
      { port, token },
      {
        id: "argument.replace",
        params: { workId: WORK, expectedFingerprint: null, graph: body("a", "b") },
      }
    );
    setCitationScenario(root, dir, KEY, scenario as CitationScenario);
    const waiting = runOnWorkbench(
      { port, token },
      {
        id: "argument.replace",
        params: {
          workId: WORK,
          expectedFingerprint: (put.body as Answer).fingerprint,
          graph: body("x"),
        },
      }
    );
    let front: { id: string; card: Answer } | undefined;
    for (let i = 0; i < 300 && !front; i++) {
      const list = (await (
        await fetch(`http://127.0.0.1:${port}/api/external-requests`)
      ).json()) as { requests: NonNullable<typeof front>[] };
      front = list.requests[0];
      if (!front) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(front?.card, scenario).toMatchObject({ citations: replaced });
    await fetch(`http://127.0.0.1:${port}/api/external-requests/${front?.id}/decision`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: `http://127.0.0.1:${port}` },
      body: JSON.stringify({ decision: "deny" }),
    });
    expect((await waiting).body).toMatchObject({ ok: false, status: "denied" });
    expect(idsOf(dir)).toEqual(["r-a", "r-b", "e-top"]);
    await srv.close();
  }
});

test("the operation catalog's card for a Work without the Project folder (no scripts seam) says unknown, never zero", async () => {
  const { root, dir } = fixture();
  const fp = await seed(root, dir);
  setCitationScenario(root, dir, KEY, "member");
  const queue = new ExternalRequestQueue({ onChanged: () => {} });
  const runtime = { ...createLocalOperationRuntime(libraryPaths(dir)), confirm: queue };
  const waiting = runCatalogOperation(runtime, "argument.replace", paramsOf("replace", fp));
  let front = queue.list()[0];
  for (let i = 0; i < 300 && !front; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    front = queue.list()[0];
  }
  expect(front?.card).toMatchObject({ citations: { state: "unknown" } });
  await queue.decide((front as { id: string }).id, "deny");
  await waiting;
});
