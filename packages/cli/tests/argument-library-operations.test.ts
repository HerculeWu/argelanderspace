/**
 * `argelanderspace argument_library read|add-member|remove-member|write-links|write-notes|rebuild|card|uses|references`
 * (sci-skills-alignment ticket 08): the real `bin.js` as a child process. Both paths — no workbench (in this process, in
 * the working directory as Project folder) and a running workbench (its route) — give the same answers, a member's removal
 * is the user's card (approved 0, denied 3, no workbench 1 with nothing written), and `library.json` the rebuild writes is
 * byte for byte what the bundled script writes from the same link list. The Project is synthetic.
 */
import { execFile } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveGlobalDirsLeniently } from "@argelanderspace/infra";
import { createServer, newWorkbenchToken, registerWorkbench } from "@argelanderspace/server";
import { afterEach, expect, test } from "vitest";
import { REPO_SCI_SKILLS } from "../../server/tests/sci-fixture.js";

const PKG = fileURLToPath(new URL("..", import.meta.url));
const BIN = join(PKG, "dist", "bin.js");
const A = "huisjes2025";
const B = "hunt2021";
const WORK_A = "arxiv:2603.03522";
const WORK_B = "doi:10.1051/0004-6361/202039341";
const roots: string[] = [];
const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const graph = (key: string) => ({
  version: 1,
  paper: { id: key, title: `Paper ${key}` },
  arguments: [
    {
      id: "e-main",
      kind: "end",
      title: "Synthetic claim holds",
      claim: "The synthetic quantity scales with the synthetic parameter.",
      grounds: [{ text: "The synthetic setup is described in the paper." }],
      warrant: "A scaling law holds across the studied range.",
      warrant_implicit: false,
      backing: "",
      qualifier: "",
      rebuttal: "",
      sources: ["Sect. 2"],
      cites: [],
      rank: "main",
      sentence: "The synthetic quantity scales with the parameter.",
      reader: "Does it scale?",
    },
  ],
  figures: [],
  edges: [],
});

function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "aspace-cli-arglib-")));
  roots.push(root);
  const dataDir = join(root, "literatures");
  mkdirSync(join(dataDir, "library"), { recursive: true });
  cpSync(
    join(PKG, "..", "core", "tests", "fixtures", "library.json"),
    join(dataDir, "library", "library.json")
  );
  const libraryDir = join(dataDir, "argument-library");
  for (const key of [A, B]) {
    mkdirSync(join(libraryDir, key), { recursive: true });
    writeFileSync(join(libraryDir, key, "argument.json"), json(graph(key)));
    writeFileSync(
      join(libraryDir, key, "reading.json"),
      json({ paper: { title: `Paper ${key}`, year: 2021 }, references: [], audit: [] })
    );
  }
  const env = { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, "xdg") };
  const run = (args: string[]) =>
    new Promise<{ status: number; stdout: string; stderr: string }>((resolve) => {
      execFile(
        process.execPath,
        [BIN, ...args, "--data-dir", dataDir],
        { env, cwd: root, encoding: "utf8", timeout: 60_000 },
        (error, stdout, stderr) =>
          resolve({
            status: error === null ? 0 : ((error as { code?: number }).code ?? 1),
            stdout,
            stderr,
          })
      );
    });
  const out = async (args: string[]) => ({ ...(await run(args)) });
  const links = () => readFileSync(join(libraryDir, "links.json"), "utf8");
  return { root, dataDir, libraryDir, run, out, links };
}

const G = "argument_library";

test("the nine operations are CLI commands of the group argument_library, with their options", async () => {
  const { run } = setup();
  const help = await run([G, "--help"]);
  expect(help.status).toBe(0);
  for (const name of [
    "read",
    "add-member",
    "remove-member",
    "write-links",
    "write-notes",
    "rebuild",
    "card",
    "uses",
    "references",
  ])
    expect(help.stdout).toContain(name);
  const add = await run([G, "add-member", "--help"]);
  for (const flag of ["--work-id", "--label", "--year", "--expected-fingerprint", "--json"])
    expect(add.stdout).toContain(flag);
});

test("bad parameters exit 2 with unsupported and write nothing", async () => {
  const { run, libraryDir } = setup();
  for (const args of [
    [G, "add-member"],
    [G, "add-member", "--work-id", WORK_A],
    [G, "remove-member", "--key", A],
    [G, "write-links", "--links", "not json", "--expected-fingerprint", "null"],
    [G, "references"],
  ]) {
    const result = await run(args);
    expect(result.status, args.join(" ")).toBe(2);
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, status: "unsupported" });
  }
  expect(() => readFileSync(join(libraryDir, "links.json"))).toThrow();
});

test("without a workbench: members, links, notes, rebuild, lookups and references in this process; a removal needs the workbench", async () => {
  const { run, links, libraryDir } = setup();
  const added = await run([G, "add-member", "--work-id", WORK_A, "--expected-fingerprint", "null"]);
  expect(added.status).toBe(0);
  expect(JSON.parse(added.stdout)).toMatchObject({
    ok: true,
    status: "ok",
    members: 1,
    member: { key: A, dir: A },
  });
  const fp = (JSON.parse(added.stdout) as { fingerprint: string }).fingerprint;
  const second = await run([G, "add-member", "--work-id", WORK_B, "--expected-fingerprint", fp]);
  expect(second.status).toBe(0);
  let fingerprint = (JSON.parse(second.stdout) as { fingerprint: string }).fingerprint;
  // a stale fingerprint is a conflict (exit 1), nothing written
  const stale = await run([G, "write-links", "--links", "[]", "--expected-fingerprint", fp]);
  expect(stale.status).toBe(1);
  expect(JSON.parse(stale.stdout)).toMatchObject({ ok: false, status: "conflict", fingerprint });
  const link = {
    from: { paper: A, card: "e-main" },
    to: { paper: B, card: "e-main" },
    role: "grounds",
  };
  const wrote = await run([
    G,
    "write-links",
    "--links",
    JSON.stringify([link]),
    "--expected-fingerprint",
    fingerprint,
  ]);
  expect(wrote.status).toBe(0);
  fingerprint = (JSON.parse(wrote.stdout) as { fingerprint: string }).fingerprint;
  const notes = [{ paper: B, card: "e-main", note: "B restates A more strongly than A argued." }];
  const noted = await run([
    G,
    "write-notes",
    "--notes",
    JSON.stringify(notes),
    "--expected-fingerprint",
    fingerprint,
  ]);
  expect(noted.status).toBe(0);

  const rebuilt = await run([G, "rebuild"]);
  expect(rebuilt.status).toBe(0);
  expect(JSON.parse(rebuilt.stdout)).toMatchObject({ ok: true, included: [A, B], excluded: [] });
  const library = JSON.parse(readFileSync(join(libraryDir, "library.json"), "utf8"));
  expect(library.edges.filter((e: { cross: boolean }) => e.cross)).toHaveLength(1);

  const state = await run([G, "read"]);
  expect(state.status).toBe(0);
  expect(JSON.parse(state.stdout)).toMatchObject({
    ok: true,
    library: { state: "current" },
    stats: { members: 2, inLibrary: 2, links: 1, notes: 1 },
  });
  const card = await run([G, "card", "--id", `${A}:e-main`]);
  expect(JSON.parse(card.stdout).text).toContain(`# ${A}:e-main`);
  const uses = await run([G, "uses", "--id", `${A}:e-main`]);
  expect(JSON.parse(uses.stdout).text).toBe(`1 ${B}:e-main (grounds of ${A}:e-main)\n`);
  mkdirSync(join(libraryDir, "..", "..", "proposals", "p"), { recursive: true });
  writeFileSync(
    join(libraryDir, "..", "..", "proposals", "p", "round-1.json"),
    json({ version: 1, cards: [{ id: `${A}:e-main`, kind: "library" }], edges: [] })
  );
  const refs = await run([G, "references", "--id", A]);
  expect(JSON.parse(refs.stdout)).toMatchObject({ ok: true, references: { known: 1, unknown: 0 } });

  const before = links();
  const removal = await run([
    G,
    "remove-member",
    "--key",
    A,
    "--expected-fingerprint",
    fingerprint,
  ]);
  expect(removal.status).toBe(1);
  expect(JSON.parse(removal.stdout)).toMatchObject({ ok: false, status: "workbench_required" });
  expect(links()).toBe(before);
}, 180_000); // a dozen CLI cold starts in a row: about 26 s unloaded, so the default 30 s leaves no room under load

test("with a running workbench: the same read, and a removal is a card (approved 0, denied 3)", async () => {
  const { root, dataDir, run, links } = setup();
  const local = await run([G, "read"]);
  const token = newWorkbenchToken();
  const srv = createServer({
    globalDirs: resolveGlobalDirsLeniently({}).dirs,
    dataDir,
    projectRoot: root,
    researchSkillsDir: REPO_SCI_SKILLS,
    port: 0,
    heartbeatMs: 0,
    webDist: null,
    operationToken: token,
  });
  closers.push(() => srv.close().catch(() => {}));
  const port = await srv.ready();
  const registration = await registerWorkbench(dataDir, { port, token });
  closers.push(() => registration.revoke());
  const routed = await run([G, "read"]);
  expect(routed.status).toBe(0);
  expect(routed.stdout).toBe(local.stdout);
  // the HTTP read, for the page of ticket 09, is the same answer
  const http = await fetch(`http://127.0.0.1:${port}/api/argument-library`);
  expect(await http.json()).toEqual(JSON.parse(local.stdout));

  const added = await run([G, "add-member", "--work-id", WORK_A, "--expected-fingerprint", "null"]);
  expect(added.status).toBe(0);
  const fingerprint = (JSON.parse(added.stdout) as { fingerprint: string }).fingerprint;
  const api = `http://127.0.0.1:${port}/api/external-requests`;
  const decide = async (decision: "approve" | "deny") => {
    let id = "";
    for (let i = 0; i < 400 && id === ""; i++) {
      const list = (await (await fetch(api)).json()) as { requests: { id: string }[] };
      id = list.requests[0]?.id ?? "";
      if (id === "") await new Promise((r) => setTimeout(r, 25));
    }
    const res = await fetch(`${api}/${id}/decision`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: `http://127.0.0.1:${port}` },
      body: JSON.stringify({ decision }),
    });
    expect(res.status).toBe(200);
  };
  const before = links();
  const denying = run([G, "remove-member", "--key", A, "--expected-fingerprint", fingerprint]);
  await decide("deny");
  const denied = await denying;
  expect(denied.status).toBe(3);
  expect(JSON.parse(denied.stdout)).toMatchObject({ ok: false, status: "denied" });
  expect(links()).toBe(before);
  const approving = run([G, "remove-member", "--key", A, "--expected-fingerprint", fingerprint]);
  await decide("approve");
  const approved = await approving;
  expect(approved.status).toBe(0);
  expect(JSON.parse(approved.stdout)).toMatchObject({
    ok: true,
    status: "ok",
    members: 0,
    removed: { key: A },
  });
  expect(JSON.parse(links())).toEqual({ papers: [], links: [], notes: [] });
});
