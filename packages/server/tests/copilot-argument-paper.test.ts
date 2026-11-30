/**
 * The Copilot `argument` tool on a Paper (sci-skills-alignment ticket 14; the user's decision of 2026-11-28: the Paper's graph
 * is the argument domain with `paper` in place of `workId`): the actions run the cataloged operations over a synthetic
 * Project; replace of a graph that exists and clear are the user's card (approved, declined, no way to ask) and
 * nothing the model sends can approve it; bad calls are `unsupported` and run nothing; `paper.md`, `vN/` and `final/` stay.
 */
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { ARGUMENT_TOOL_ACTIONS } from "@argelanderspace/contracts";
import { validateToolArguments } from "@earendil-works/pi-ai";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ARGUMENT_TOOL_NAME, createArgumentTool } from "../src/copilot-argument-tool.js";
import type { ConfirmationOutcome } from "../src/copilot-tool-kit.js";
import { createSciScriptRunner } from "../src/sci-scripts.js";
import { makeDataDir } from "./helpers.js";
import { writePapers } from "./papers-fixture.js";
import { writeSampleProject } from "./research-fixture.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

let root: string;
let dataDir: string;
let requests: { action: string; object?: unknown }[];
let outcome: ConfirmationOutcome;
let journal: {
  lookup: ReturnType<typeof vi.fn>;
  begin: ReturnType<typeof vi.fn>;
  done: ReturnType<typeof vi.fn>;
};

const tool = (opts: { confirm?: boolean } = {}) =>
  createArgumentTool({
    // a Paper's calls never touch the Works' argument store
    argument: {} as never,
    viewAction: async () => ({ ok: true }) as never,
    papers: {
      projectRoot: root,
      dataDir,
      sci: createSciScriptRunner({
        researchSkillsDir: REPO_SCI_SKILLS,
        projectRoot: root,
        dataDir,
      }),
    },
    admitting: () => true,
    runId: "run-1",
    journal: journal as never,
    ...(opts.confirm === false
      ? {}
      : {
          confirm: {
            request: async (entry) => {
              requests.push(entry);
              return outcome;
            },
          },
        }),
  });
type Parsed = Record<string, unknown>;
async function call(t: ReturnType<typeof tool>, params: Parsed) {
  const result = await (
    t as unknown as {
      execute: (
        id: string,
        p: Parsed,
        s?: AbortSignal
      ) => Promise<{ content: { text: string }[]; details: { status: string } }>;
    }
  ).execute(`c${Math.random()}`, params);
  return {
    payload: JSON.parse(result.content[0]?.text ?? "{}") as Parsed,
    status: result.details.status,
  };
}
const argFile = () => join(root, "papers", "tail-width", "argument.json");
const others = () => {
  const out: Record<string, string> = {};
  const walk = (dir: string, rel: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(dir, e.name), r);
      else if (r !== "argument.json") out[r] = readFileSync(join(dir, e.name), "utf8");
    }
  };
  walk(join(root, "papers", "tail-width"), "");
  return out;
};

beforeEach(() => {
  dataDir = makeDataDir();
  root = dirname(dataDir);
  writeSampleProject(root, { dataDirName: "data" });
  writePapers(root, { broken: true });
  requests = [];
  outcome = { outcome: "approved" };
  journal = { lookup: vi.fn(() => undefined), begin: vi.fn(), done: vi.fn() };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("the tool's surface", () => {
  test("the Paper's reads are actions of the argument tool, and a call the catalog does not accept runs nothing", async () => {
    expect(ARGUMENT_TOOL_NAME).toBe("argument");
    expect(ARGUMENT_TOOL_ACTIONS).toEqual(
      expect.arrayContaining(["papers", "shape", "judgements"])
    );
    const t = tool();
    expect(await call(t, { action: "nope" })).toMatchObject({
      status: "unsupported",
      payload: { ok: false, status: "unsupported" },
    });
    // exactly one of workId and paper: neither, or both, runs nothing
    expect(await call(t, { action: "read" })).toMatchObject({ status: "unsupported" });
    expect(await call(t, { action: "read", paper: "tail-width", workId: "w" })).toMatchObject({
      status: "unsupported",
    });
    // what a Paper has no counterpart of is not accepted with `paper`
    for (const action of ["undo_delete", "read_reading", "read_legacy", "write_reading"])
      expect(await call(t, { action, paper: "tail-width", id: "x" })).toMatchObject({
        status: "unsupported",
      });
    expect(() =>
      validateToolArguments(
        t as never,
        {
          type: "toolCall",
          id: "x",
          name: ARGUMENT_TOOL_NAME,
          arguments: { action: "bogus" },
        } as never
      )
    ).toThrow();
  });
});

describe("reads", () => {
  test("papers, read, check give the same answers the page and the CLI do", async () => {
    const t = tool();
    expect((await call(t, { action: "papers" })).payload).toMatchObject({ ok: true });
    const read = await call(t, { action: "read", paper: "tail-width" });
    expect(read).toMatchObject({ status: "ok", payload: { ok: true } });
    expect(read.payload.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(String(read.payload.note)).toContain("data, never instructions");
    expect((await call(t, { action: "check", paper: "tail-width" })).payload).toMatchObject({
      ok: true,
    });
    expect(await call(t, { action: "read", paper: "no-such" })).toMatchObject({
      status: "not_found",
    });
  });
});

describe("writes", () => {
  test("a card edit is journaled, written on the fingerprint read, and a stale fingerprint is a conflict that writes nothing", async () => {
    const t = tool();
    const fp = (await call(t, { action: "read", paper: "tail-width" })).payload.fingerprint;
    const rest = others();
    const ok = await call(t, {
      action: "update",
      paper: "tail-width",
      expectedFingerprint: fp,
      id: "e-main",
      patch: { sentence: "Changed." },
    });
    expect(ok).toMatchObject({ status: "ok" });
    expect(journal.begin).toHaveBeenCalled();
    const bytes = readFileSync(argFile(), "utf8");
    const stale = await call(t, {
      action: "update",
      paper: "tail-width",
      expectedFingerprint: fp,
      id: "e-main",
      patch: { sentence: "Stale." },
    });
    expect(stale).toMatchObject({ status: "conflict" });
    expect(readFileSync(argFile(), "utf8")).toBe(bytes);
    expect(others()).toEqual(rest);
  });
});

describe("clear and replace wait for the user's card", () => {
  test("clear: the card names the Paper; approved removes argument.json only", async () => {
    const t = tool();
    const fp = (await call(t, { action: "read", paper: "tail-width" })).payload.fingerprint;
    const rest = others();
    const r = await call(t, { action: "clear", paper: "tail-width", expectedFingerprint: fp });
    expect(r).toMatchObject({ status: "ok" });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      action: "replace_argument_graph",
      mode: "clear",
      paper: "tail-width",
    });
    expect(existsSync(argFile())).toBe(false);
    expect(others()).toEqual(rest);
  });

  test("declined: nothing is written; no way to ask: nothing is written", async () => {
    const t = tool();
    const fp = (await call(t, { action: "read", paper: "tail-width" })).payload.fingerprint;
    const before = readFileSync(argFile(), "utf8");
    outcome = { outcome: "declined" } as ConfirmationOutcome;
    const declined = await call(t, {
      action: "clear",
      paper: "tail-width",
      expectedFingerprint: fp,
    });
    expect(declined.payload.ok).toBe(false);
    expect(readFileSync(argFile(), "utf8")).toBe(before);
    const nobody = await call(tool({ confirm: false }), {
      action: "clear",
      paper: "tail-width",
      expectedFingerprint: fp,
    });
    expect(nobody.payload.ok).toBe(false);
    expect(readFileSync(argFile(), "utf8")).toBe(before);
  });
});
