/**
 * The research file route guards the data directory with core's platform-folding `isInside` (the Copilot file tools' own
 * definition), not with a string prefix. This machine is case-sensitive, so the route is run with its `readProjectText`
 * told the platform is a case-insensitive one: `Data/…` must then be refused as the data directory, while on this very
 * platform (no folding) the same request is simply a file that is not there.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { libraryPaths } from "@argelanderspace/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "../src/app.js";
import { statusDirFor } from "../src/deps.js";
import { JobRunner } from "../src/jobs.js";
import { makeDataDir, stubPipelines, stubSources } from "./helpers.js";
import { SAMPLE, writeSampleProject } from "./research-fixture.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

const forced = vi.hoisted(() => ({ platform: undefined as NodeJS.Platform | undefined }));
vi.mock("@argelanderspace/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@argelanderspace/core")>();
  return {
    ...actual,
    readProjectText: (
      root: string,
      path: string,
      options: Parameters<typeof actual.readProjectText>[2]
    ) =>
      actual.readProjectText(root, path, {
        ...options,
        ...(forced.platform ? { platform: forced.platform } : {}),
      }),
  };
});

let dataDir: string;
let root: string;
beforeEach(() => {
  dataDir = makeDataDir();
  root = dirname(dataDir);
  writeSampleProject(root, { broken: false, dataDirName: "data" });
  mkdirSync(join(root, "proposals/leak"), { recursive: true });
  writeFileSync(
    join(root, "proposals/leak/round-1.json"),
    JSON.stringify({ ...SAMPLE.ROUND_1, name: "leak" })
  );
  writeFileSync(
    join(root, "proposals/leak/round-1.progress.md"),
    SAMPLE.RECORD_1.replace("# Progress · tail-widths", "# Progress · leak").replace(
      "## Log\n",
      "## Log\n\n- 2026-11-01 · see `Data/workbench.json`.\n"
    )
  );
  writeFileSync(join(root, "data/workbench.json"), '{"token":"secret"}');
});
afterEach(() => {
  forced.platform = undefined;
  rmSync(root, { recursive: true, force: true });
});

const ask = async () => {
  const app = createApp({
    paths: libraryPaths(dataDir),
    statusDir: statusDirFor(dataDir),
    makeSources: () => stubSources(),
    pipelines: stubPipelines(),
    runner: new JobRunner({ dir: join(dataDir, "jobs") }),
    broadcast: () => {},
    projectRoot: root,
    researchSkillsDir: REPO_SCI_SKILLS,
  });
  const res = await app.request(
    "/api/research/file?path=Data%2Fworkbench.json&proposal=leak&round=1"
  );
  return { status: res.status, body: (await res.json()) as { status: string; text?: string } };
};

test("on a case-insensitive platform a case variant of the data directory is the data directory", async () => {
  forced.platform = "win32";
  const res = await ask();
  expect(res.status).toBe(403);
  expect(res.body.status).toBe("outside_project");
});

test("on this platform the same request is a file that is not there, never the data directory's file", async () => {
  const res = await ask();
  expect(res.status).toBe(404);
  expect(res.body.text).toBeUndefined();
});
