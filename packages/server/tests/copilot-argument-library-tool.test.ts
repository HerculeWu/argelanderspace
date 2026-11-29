/**
 * The Copilot `argument_library` tool (sci-skills-alignment ticket 08): the nine actions run the cataloged operations over
 * a temporary Project with the real bundled script; a removal is the user's card (approved, declined, expired, no way to ask)
 * and nothing the model sends can approve it; writes are journaled and refused on a stale fingerprint; bad calls are
 * `unsupported` and run nothing.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { argumentLibraryDir, libraryPaths, readLinkList } from "@argelanderspace/core";
import { validateToolArguments } from "@earendil-works/pi-ai";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { ArgumentLibraryDeps } from "../src/argument-library-operations.js";
import {
  ARGUMENT_LIBRARY_TOOL_NAME,
  createArgumentLibraryTool,
} from "../src/copilot-argument-library-tool.js";
import type { ConfirmationOutcome } from "../src/copilot-tool-kit.js";
import { AsyncLock } from "../src/lock.js";
import { createSciScriptRunner } from "../src/sci-scripts.js";
import { KNOWN_WORK_ID, makeDataDir } from "./helpers.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

const A = "huisjes2025";
const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

let root: string;
let dataDir: string;
let deps: ArgumentLibraryDeps;
let requests: { action: string }[];
let outcome: ConfirmationOutcome | (() => ConfirmationOutcome);
let journal: {
  lookup: ReturnType<typeof vi.fn>;
  begin: ReturnType<typeof vi.fn>;
  done: ReturnType<typeof vi.fn>;
};

const tool = (opts: { confirm?: boolean } = {}) =>
  createArgumentLibraryTool({
    argumentLibrary: deps,
    admitting: () => true,
    runId: "run-1",
    journal: journal as never,
    ...(opts.confirm === false
      ? {}
      : {
          confirm: {
            request: async (entry) => {
              requests.push(entry);
              return typeof outcome === "function" ? outcome() : outcome;
            },
          },
        }),
  });
type Parsed = Record<string, unknown>;
async function call(t: ReturnType<typeof tool>, params: Parsed, id = `c${Math.random()}`) {
  const result = await (
    t as unknown as {
      execute: (
        id: string,
        p: Parsed,
        s?: AbortSignal
      ) => Promise<{ content: { text: string }[]; details: { status: string } }>;
    }
  ).execute(id, params);
  return {
    payload: JSON.parse(result.content[0]?.text ?? "{}") as Parsed,
    status: result.details.status,
  };
}
const fingerprint = (): string | null => {
  const read = readLinkList(dataDir);
  return read.state === "ok" ? read.fingerprint : null;
};

beforeEach(() => {
  dataDir = makeDataDir();
  root = dirname(dataDir);
  const lock = new AsyncLock();
  deps = {
    paths: libraryPaths(dataDir),
    projectRoot: root,
    lock,
    sci: createSciScriptRunner({
      researchSkillsDir: REPO_SCI_SKILLS,
      projectRoot: root,
      dataDir,
      libraryLock: lock,
    }),
  };
  requests = [];
  outcome = { outcome: "approved" };
  journal = { lookup: vi.fn(() => undefined), begin: vi.fn(), done: vi.fn() };
  mkdirSync(join(argumentLibraryDir(dataDir), A), { recursive: true });
  writeFileSync(
    join(argumentLibraryDir(dataDir), A, "argument.json"),
    json({
      version: 1,
      paper: { id: A, title: "P" },
      arguments: [
        {
          id: "e-main",
          kind: "end",
          title: "t",
          claim: "c",
          grounds: [{ text: "g" }],
          warrant: "w",
          warrant_implicit: false,
          backing: "",
          qualifier: "",
          rebuttal: "",
          sources: ["Sect. 2"],
          cites: [],
          rank: "main",
          sentence: "s",
          reader: "r",
        },
      ],
      figures: [],
      edges: [],
    })
  );
  writeFileSync(
    join(argumentLibraryDir(dataDir), A, "reading.json"),
    json({ paper: { title: "P", year: 2025 }, references: [], audit: [] })
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("the tool", () => {
  test("is named argument_library and its actions are the nine operations", () => {
    expect(ARGUMENT_LIBRARY_TOOL_NAME).toBe("argument_library");
    const parameters = JSON.stringify((tool() as unknown as { parameters: unknown }).parameters);
    for (const action of [
      "read",
      "add_member",
      "remove_member",
      "write_links",
      "write_notes",
      "rebuild",
      "card",
      "uses",
      "references",
    ])
      expect(parameters).toContain(`"${action}"`);
  });

  test("read, add_member, rebuild, card, references: run the operations and say ok", async () => {
    const t = tool();
    const read = await call(t, { action: "read" });
    expect(read).toMatchObject({
      status: "ok",
      payload: { ok: true, linkList: { state: "absent" } },
    });
    const added = await call(t, {
      action: "add_member",
      workId: KNOWN_WORK_ID,
      expectedFingerprint: null,
    });
    expect(added).toMatchObject({ status: "ok", payload: { ok: true, members: 1 } });
    expect(journal.begin).toHaveBeenCalledOnce();
    expect(journal.done).toHaveBeenCalledOnce();
    expect(await call(t, { action: "rebuild" })).toMatchObject({
      status: "ok",
      payload: { included: [A] },
    });
    const card = await call(t, { action: "card", id: `${A}:e-main` });
    expect(card.status).toBe("ok");
    expect(String(card.payload.text)).toContain(`# ${A}:e-main`);
    expect(await call(t, { action: "references", id: A })).toMatchObject({
      status: "ok",
      payload: { references: { known: 0, unknown: 0 } },
    });
    expect((await call(t, { action: "read" })).payload).toMatchObject({
      library: { state: "current" },
      stats: { members: 1, inLibrary: 1 },
    });
  });

  test("a write on a stale fingerprint is a conflict and writes nothing; an unknown action or an extra field is unsupported", async () => {
    const t = tool();
    await call(t, { action: "add_member", workId: KNOWN_WORK_ID, expectedFingerprint: null });
    const before = readFileSync(join(argumentLibraryDir(dataDir), "links.json"), "utf8");
    expect(
      await call(t, { action: "write_links", links: [], expectedFingerprint: null })
    ).toMatchObject({ status: "conflict" });
    expect(await call(t, { action: "dance" })).toMatchObject({ status: "unsupported" });
    expect(await call(t, { action: "rebuild", confirm: true })).toMatchObject({
      status: "unsupported",
    });
    expect(await call(t, { action: "add_member", workId: KNOWN_WORK_ID })).toMatchObject({
      status: "unsupported",
    });
    expect(readFileSync(join(argumentLibraryDir(dataDir), "links.json"), "utf8")).toBe(before);
  });
});

describe("what a person wrote by hand in the link list", () => {
  const params = () => (tool() as unknown as { parameters: never }).parameters;
  const valid = (args: Parsed) =>
    validateToolArguments(
      { name: "argument_library", description: "", parameters: params() },
      { type: "toolCall", id: "t", name: "argument_library", arguments: args as never }
    );

  test("a link and a note keep their unknown keys: read, then write them as read, leaves the file's bytes alone", async () => {
    const file = join(argumentLibraryDir(dataDir), "links.json");
    const list = {
      papers: [
        { key: A, dir: A },
        { key: "other2020", dir: "other2020", extra: 1 },
      ],
      links: [
        {
          from: { paper: A, card: "e-main", page: 3 },
          to: { paper: "other2020", card: "n-x" },
          role: "grounds",
          comment: "checked by hand",
        },
      ],
      notes: [{ paper: A, card: "e-main", note: "A note.", seen: true }],
      mine: "kept",
    };
    writeFileSync(file, json(list));
    const before = readFileSync(file);
    const t = tool();
    const read = (await call(t, { action: "read" })).payload as {
      links: unknown[];
      notes: unknown[];
    };
    expect(read.links).toEqual(list.links);
    expect(read.notes).toEqual(list.notes);
    // the tool's own parameter schema takes them as read
    expect(() =>
      valid({ action: "write_links", links: read.links, expectedFingerprint: null })
    ).not.toThrow();
    expect(() =>
      valid({ action: "write_notes", notes: read.notes, expectedFingerprint: null })
    ).not.toThrow();
    const links = await call(t, {
      action: "write_links",
      links: read.links,
      expectedFingerprint: fingerprint(),
    });
    const notes = await call(t, {
      action: "write_notes",
      notes: read.notes,
      expectedFingerprint: fingerprint(),
    });
    expect([links.status, notes.status]).toEqual(["noop", "noop"]);
    expect(readFileSync(file)).toEqual(before);
    // the papers are never written by these two
    const changed = await call(t, {
      action: "write_notes",
      notes: [],
      expectedFingerprint: fingerprint(),
    });
    expect(changed.status).toBe("ok");
    expect(JSON.parse(readFileSync(file, "utf8")).papers).toEqual(list.papers);
  });

  test("the hand-written schema has the bounds the catalog's zod has", () => {
    const ok = { action: "add_member", workId: "w", expectedFingerprint: null };
    expect(() => valid(ok)).not.toThrow();
    for (const bad of [
      { ...ok, label: "x".repeat(201) },
      { ...ok, label: "" },
      { ...ok, year: 3001 },
      { ...ok, year: -1 },
      { action: "remove_member", key: "", expectedFingerprint: null },
      { action: "card", id: "" },
      { action: "card", id: "x".repeat(601) },
      { action: "references", id: "" },
      {
        action: "write_notes",
        notes: [{ paper: "p", card: "c", note: "" }],
        expectedFingerprint: null,
      },
      {
        action: "write_notes",
        notes: [{ paper: "p", card: "c", note: "x".repeat(20001) }],
        expectedFingerprint: null,
      },
      { action: "write_links", links: new Array(5001).fill({}), expectedFingerprint: null },
      { action: "write_notes", notes: new Array(5001).fill({}), expectedFingerprint: null },
      {
        action: "write_links",
        links: [{ from: { paper: "", card: "c" }, to: { paper: "p", card: "c" }, role: "grounds" }],
        expectedFingerprint: null,
      },
    ])
      expect(() => valid(bad as Parsed), JSON.stringify(bad).slice(0, 80)).toThrow();
  });
});

describe("remove_member", () => {
  async function member() {
    const t = tool();
    await call(t, { action: "add_member", workId: KNOWN_WORK_ID, expectedFingerprint: null });
    return t;
  }

  test("waits for the card, which carries the numbers; approved: the member leaves; the model cannot approve it", async () => {
    const t = await member();
    mkdirSync(join(root, "proposals", "p"), { recursive: true });
    writeFileSync(
      join(root, "proposals", "p", "round-1.json"),
      json({ version: 1, cards: [{ id: `${A}:e-main`, kind: "library" }], edges: [] })
    );
    const result = await call(t, {
      action: "remove_member",
      key: A,
      expectedFingerprint: fingerprint(),
    });
    expect(result).toMatchObject({
      status: "ok",
      payload: {
        ok: true,
        members: 0,
        removed: { key: A, links: 0, notes: 0, references: { known: 1 } },
      },
    });
    expect(requests).toEqual([
      expect.objectContaining({
        action: "argument_library_remove_member",
        key: A,
        links: 0,
        references: expect.objectContaining({ known: 1 }),
      }),
    ]);
    expect(
      JSON.parse(readFileSync(join(argumentLibraryDir(dataDir), "links.json"), "utf8")).papers
    ).toEqual([]);
  });

  test("declined, expired and a system error leave the link list as it was; each is said", async () => {
    const t = await member();
    const before = readFileSync(join(argumentLibraryDir(dataDir), "links.json"), "utf8");
    outcome = { outcome: "declined" };
    expect(
      await call(t, { action: "remove_member", key: A, expectedFingerprint: fingerprint() })
    ).toMatchObject({ status: "declined" });
    outcome = { outcome: "expired", reason: "stale" };
    expect(
      await call(t, { action: "remove_member", key: A, expectedFingerprint: fingerprint() })
    ).toMatchObject({ status: "expired" });
    outcome = { outcome: "expired", reason: "error", detail: "EACCES" };
    expect(
      await call(t, { action: "remove_member", key: A, expectedFingerprint: fingerprint() })
    ).toMatchObject({ status: "error" });
    expect(readFileSync(join(argumentLibraryDir(dataDir), "links.json"), "utf8")).toBe(before);
  });

  test("not a member and a stale fingerprint are answered before any card; with no way to ask: unsupported, nothing removed", async () => {
    const t = await member();
    expect(
      await call(t, { action: "remove_member", key: "nobody", expectedFingerprint: fingerprint() })
    ).toMatchObject({ status: "not_found" });
    expect(
      await call(t, { action: "remove_member", key: A, expectedFingerprint: "0".repeat(64) })
    ).toMatchObject({ status: "conflict" });
    expect(requests).toEqual([]);
    const noPort = tool({ confirm: false });
    expect(
      await call(noPort, { action: "remove_member", key: A, expectedFingerprint: fingerprint() })
    ).toMatchObject({ status: "unsupported" });
    expect(readLinkList(dataDir)).toMatchObject({ state: "ok" });
  });
});
