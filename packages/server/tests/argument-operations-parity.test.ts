/**
 * The Copilot `argument` tool and `argelanderspace argument <op>` give the same answers (release-0.2 ticket 08; the
 * shared schema, sci-skills alignment ticket 05): the same sequence of operations runs once through the real Copilot host
 * (scripted model, real Pi session and routes) and once through the catalog on a second data directory prepared the same
 * way; every answer and the stored file agree, and a replace asks the same card.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { OPERATION_CATALOG } from "@argelanderspace/contracts";
import { libraryPaths, writeArgumentFile } from "@argelanderspace/core";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { ExternalRequestQueue } from "../src/external-requests.js";
import { createLocalOperationRuntime, runCatalogOperation } from "../src/index.js";
import {
  answer,
  argumentFilePath,
  call,
  card,
  cardOf,
  disk,
  endOf,
  fileOfIds,
  H,
  KEY,
  lastResult,
  run,
  setup,
  start,
  teardown,
  until,
  userPuts,
  viewing,
  WORK,
} from "./argument-host-harness.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

let mirror: string;
afterEach(async () => {
  await teardown();
  rmSync(mirror, { recursive: true, force: true });
});

/** The second data directory: the same library, the same file. */
beforeEach(async () => {
  await setup();
  mirror = mkdtempSync(join(tmpdir(), "aspace-argparity-"));
  mkdirSync(join(mirror, "library"), { recursive: true });
  cpSync(H.paths.libraryJson, join(mirror, "library", "library.json"));
});

// as a real command runs: with the scripts' seam, which is also what tells it the Project folder (the card's citations)
const inProcess = () =>
  createLocalOperationRuntime(
    libraryPaths(mirror),
    {},
    { sciScripts: { researchSkillsDir: REPO_SCI_SKILLS, projectRoot: dirname(mirror) } }
  );
const stored = (dir: string) => {
  try {
    return readFileSync(join(dir, "argument-library", KEY, "argument.json"), "utf8");
  } catch {
    return "";
  }
};
const entry = (action: string) => OPERATION_CATALOG.find((op) => op.id === `argument.${action}`);
const draft = {
  kind: "result",
  title: "New one",
  claim: "c",
  warrant: "w",
  grounds: [{ text: "g" }],
};

describe("Copilot and catalog answer alike", () => {
  test("reads and edits, refusals and conflicts: same JSON, same file", async () => {
    const seeded = await userPuts(fileOfIds(["a", "b"]), null);
    writeArgumentFile(mirror, KEY, fileOfIds(["a", "b"]), null);
    const fp0 = seeded.fingerprint;
    // "$fp": the fingerprint of the latest answer that had one (the model reads it from the result)
    const ops: [string, Record<string, unknown>][] = [
      ["read", {}],
      ["create", { expectedFingerprint: "$fp", id: "r-n1", argument: draft }],
      ["update", { expectedFingerprint: "$fp", id: "r-a", patch: { claim: "changed" } }],
      ["add_edge", { expectedFingerprint: "$fp", from: "r-n1", to: "r-a", role: "warrant" }],
      ["add_edge", { expectedFingerprint: "$fp", from: "r-n1", to: "r-a", role: "warrant" }],
      ["add_edge", { expectedFingerprint: "$fp", from: "r-a", to: "r-a", role: "grounds" }],
      ["update", { expectedFingerprint: fp0, id: "r-a", patch: { claim: "stale" } }],
      ["update", { expectedFingerprint: "$fp", id: "r-a", patch: { title: " " } }],
      ["update", { expectedFingerprint: "$fp", id: "r-ghost", patch: { claim: "x" } }],
      ["create", { expectedFingerprint: "$fp", argument: { kind: "result", title: "no claim" } }],
      ["delete", { expectedFingerprint: "$fp", id: "r-b" }],
      ["delete", { expectedFingerprint: "$fp", id: "e-top" }],
      ["remove_edge", { expectedFingerprint: "$fp", from: "r-b", to: "e-top", role: "grounds" }],
      ["read", { ids: ["r-a", "r-ghost"] }],
      ["read", { ids: ["r-a"], field: "claim", offset: 2 }],
      ["read", { ids: ["r-a"], field: "grounds.0.source" }],
      ["read", { workId: "doi:10.1000/none" }],
      ["create", { workId: "doi:10.1000/none", expectedFingerprint: null, argument: draft }],
      ["clear", { workId: "doi:10.1000/w2", expectedFingerprint: null }],
      ["read_reading", {}],
      ["write_reading", { expectedFingerprint: null, reading: { paper: { title: "T" } } }],
      ["write_reading", { expectedFingerprint: null, reading: { paper: { title: "T" } } }],
      ["write_reading", { expectedFingerprint: "$reading", reading: { paper: { title: " " } } }],
      ["read_reading", {}],
      ["read_legacy", {}],
    ];
    let latest = fp0;
    let latestReading: string | null = null;
    const fill = (over: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(over).map(([k, v]) => [
          k,
          v === "$fp" ? latest : v === "$reading" ? latestReading : v,
        ])
      );
    const remember = (result: Record<string, unknown>, action: string) => {
      if (result.ok === true && typeof result.fingerprint === "string") {
        if (action.endsWith("reading")) latestReading = result.fingerprint;
        else latest = result.fingerprint;
      }
    };
    const steps = ops.map(([action, over], i) => (ctx: { messages: unknown[] }) => {
      if (i > 0) remember(lastResult(ctx as never), (ops[i - 1] as [string, unknown])[0]);
      return call(action, fill(over));
    });
    const { results } = await run([...steps, () => ({ text: "ok" })]);
    expect(results).toHaveLength(ops.length);
    // replay on the mirror with the same chain of fingerprints
    latest = fp0;
    latestReading = null;
    for (const [i, [action, over]] of ops.entries()) {
      const params = { workId: WORK, ...fill(over) };
      const answered = JSON.parse(
        JSON.stringify(
          await runCatalogOperation(inProcess(), `argument.${action}` as never, params)
        )
      );
      remember(answered, action);
      expect(results[i], `${i} ${action}`).toEqual(answered);
      expect(entry(action)?.result.safeParse(answered).success, `${i} ${action}`).toBe(true);
    }
    expect(stored(mirror)).toBe(stored(H.dataDir));
  });

  test("a replace of an existing graph asks the same card and ends the same way when approved", async () => {
    const seeded = await userPuts(fileOfIds(["a", "b", "c"]), null);
    writeArgumentFile(mirror, KEY, fileOfIds(["a", "b", "c"]), null);
    const next = {
      arguments: [cardOf("n1"), cardOf("n2"), endOf("n")],
      edges: [{ from: "r-n2", to: "r-n1", role: "grounds" }],
    };
    // The Copilot's card.
    H.script = [
      () => call("replace", { expectedFingerprint: seeded.fingerprint, graph: next }),
      () => ({ text: "done" }),
    ];
    const view = viewing();
    const id = await start(view);
    const shown = await card(id);
    // The external card for the same request.
    const queue = new ExternalRequestQueue({ onChanged: () => {} });
    const waiting = runCatalogOperation({ ...inProcess(), confirm: queue }, "argument.replace", {
      workId: WORK,
      expectedFingerprint: seeded.fingerprint,
      graph: next,
    });
    let external = queue.list()[0];
    for (let i = 0; i < 200 && !external; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      external = queue.list()[0];
    }
    const fields = [
      "action",
      "object",
      "label",
      "mode",
      "current",
      "next",
      "citations",
      "baseRev",
      "objectDigest",
    ] as const;
    for (const field of fields)
      expect(external?.card[field as keyof typeof external.card], field).toEqual(
        shown[field as keyof typeof shown]
      );
    expect((await answer(shown, view, "approve")).status).toBe(200);
    await until(id, ["completed"]);
    await queue.decide(external?.id as string, "approve");
    const done = (await waiting) as Record<string, unknown>;
    expect(done).toMatchObject({ ok: true, status: "ok", counts: { arguments: 3, edges: 1 } });
    expect(disk().arguments.map((a: { id: string }) => a.id)).toEqual(["r-n1", "r-n2", "e-n"]);
    expect(stored(mirror)).toBe(stored(H.dataDir));
    expect(argumentFilePath()).toContain(KEY);
  });
});
