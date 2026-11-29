/**
 * ADR 0005's page <-> tool parity for the one write the page makes that is a delete: the page's Clear (`DELETE
 * .../argument`) and the `argument.clear` operation (the Copilot tool and the CLI run it, after the user's card), side by
 * side on two copies of the same starting folder. Both leave the disk the same, file for file and byte for byte: `argument.json`
 * is gone; `reading.json` and `figures/` stay. A change to one path's `writeFile` that the other does not follow fails here.
 */
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { argumentFingerprint, argumentFolderPath, libraryPaths } from "@argelanderspace/core";
import { afterEach, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { statusDirFor } from "../src/deps.js";
import { ExternalRequestQueue } from "../src/external-requests.js";
import { createLocalOperationRuntime, runCatalogOperation } from "../src/index.js";
import { JobRunner } from "../src/jobs.js";
import {
  collectBroadcasts,
  KNOWN_WORK_ID,
  makeDataDir,
  stubPipelines,
  stubSources,
} from "./helpers.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

const KEY = "huisjes2025";
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const card = (id: string) => ({
  id,
  kind: id.startsWith("e-") ? "end" : "result",
  title: `title ${id}`,
  claim: `claim ${id}`,
  grounds: [{ text: "a measured quantity", source: "Sect. 3.2" }],
  warrant: "warrant",
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: [],
  cites: [],
  ...(id.startsWith("e-")
    ? { rank: "main", sentence: "The one sentence.", reader: "Readers." }
    : {}),
});
const graph = {
  version: 1,
  paper: { id: KEY, title: "A paper" },
  arguments: [card("r-a"), card("r-b"), card("e-top")],
  figures: [],
  edges: [
    { from: "r-a", to: "e-top", role: "grounds" },
    { from: "r-b", to: "e-top", role: "grounds" },
  ],
};
const argumentText = `${JSON.stringify(graph, null, 2)}\n`;

function seeded(): string {
  const dataDir = makeDataDir();
  roots.push(dirname(dataDir));
  const folder = argumentFolderPath(dataDir, KEY);
  mkdirSync(join(folder, "figures"), { recursive: true });
  writeFileSync(join(folder, "argument.json"), argumentText);
  writeFileSync(join(folder, "figures", "f.png"), "png");
  writeFileSync(
    join(folder, "reading.json"),
    `${JSON.stringify({ paper: { title: "A paper" }, audit: [], references: [] }, null, 2)}\n`
  );
  return dataDir;
}
/** Every file under the data directory (except the job runner's own and logs) with its bytes: the "disk result". */
function tree(dataDir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of readdirSync(dataDir, { recursive: true }).map(String).sort()) {
    if (/^(jobs|logs?)(\/|$)/.test(entry)) continue;
    const full = join(dataDir, entry);
    out[entry] = statSync(full).isDirectory() ? "<dir>" : readFileSync(full).toString("base64");
  }
  return out;
}

test("the page's Clear and the argument.clear operation leave the same disk", async () => {
  const a = seeded();
  // the second copy is a byte-for-byte copy of the first, made before either path runs
  const second = makeDataDir();
  roots.push(dirname(second));
  rmSync(second, { recursive: true, force: true });
  cpSync(a, second, { recursive: true });
  expect(tree(second)).toEqual(tree(a));
  const fingerprint = argumentFingerprint(
    readFileSync(join(argumentFolderPath(a, KEY), "argument.json"))
  );

  // path 1: the page, DELETE on the fingerprint it read
  const collector = collectBroadcasts();
  const app = createApp({
    paths: libraryPaths(a),
    statusDir: statusDirFor(a),
    projectRoot: dirname(a),
    makeSources: () => stubSources(),
    pipelines: stubPipelines(),
    runner: new JobRunner({ dir: join(a, "jobs") }),
    broadcast: collector.broadcast,
  });
  const res = await app.request(
    `/api/works/${encodeURIComponent(KNOWN_WORK_ID)}/argument?expected_fingerprint=${fingerprint}`,
    { method: "DELETE" }
  );
  expect(res.status).toBe(200);

  // path 2: the operation, with the user's card approved
  const queue = new ExternalRequestQueue({ onChanged: () => {} });
  const runtime = {
    ...createLocalOperationRuntime(
      libraryPaths(second),
      {},
      { sciScripts: { researchSkillsDir: REPO_SCI_SKILLS, projectRoot: dirname(second) } }
    ),
    confirm: queue,
  };
  const waiting = runCatalogOperation(runtime, "argument.clear", {
    workId: KNOWN_WORK_ID,
    expectedFingerprint: fingerprint,
  });
  for (let i = 0; i < 200 && queue.list().length === 0; i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  const request = queue.list()[0];
  if (!request) throw new Error("the operation did not ask the user's card first");
  await queue.decide(request.id, "approve");
  expect(await waiting).toMatchObject({ ok: true, status: "ok" });

  const pageDisk = tree(a);
  const toolDisk = tree(second);
  expect(Object.keys(pageDisk).some((p) => p.endsWith("argument.json"))).toBe(false);
  expect(Object.keys(pageDisk).some((p) => p.endsWith("reading.json"))).toBe(true);
  expect(Object.keys(pageDisk).some((p) => p.endsWith("figures/f.png"))).toBe(true);
  // the same files with the same bytes (the two data directories differ only by their root)
  expect(toolDisk).toEqual(pageDisk);
});
