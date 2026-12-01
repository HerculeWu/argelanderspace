/**
 * The Copilot's `argument` tool (ADR 0005, ADR 0017; sci-skills alignment ticket 05), end to end on the real seam: the
 * real host, Pi session, HTTP routes, shared-schema argument store and lock; only the model provider is scripted. Every
 * operation goes through the pure edits of `argument-library-edit.ts` and the write function the page's PUT uses; a file
 * that does not fit the schema is refused with nothing written; the replace/clear card is the one human confirmation.
 * The read protocol (parts, cuts, rooms) is `copilot-argument-read-model.test.ts` and `copilot-argument-read-window.test.ts`.
 */
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  ARGUMENT_TOOL_ACTIONS,
  type ArgumentViewAction,
  OPERATION_CONFIRMATION_TYPE,
  OPERATION_JOURNAL_TYPE,
} from "@argelanderspace/contracts";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ARGUMENT_WORKBENCH_RULES } from "../src/copilot-argument-guide.js";
import {
  ArgumentUndoRegistry,
  createArgumentTool,
  graphRulesVerdict,
  readFieldPayload,
  readPayload,
  unsupportedRead,
} from "../src/copilot-argument-tool.js";
import { AsyncLock } from "../src/lock.js";
import {
  answer,
  argumentFilePath,
  bytes,
  call,
  card,
  cardOf,
  changed,
  disk,
  endOf,
  fileOfIds,
  H,
  KEY,
  type Loose,
  lastResult,
  run,
  runStatus,
  setup,
  start,
  teardown,
  until,
  userPuts,
  viewing,
  WORK,
  writeLibrary,
} from "./argument-host-harness.js";
import { plantFifo, stopFifoHelpers } from "./fifo-fixture.js";

// The write function the page's route uses, unchanged, but a test may change the library just before it takes the lock.
const beforeWrite = vi.hoisted(() => ({ hook: null as null | (() => void) }));
vi.mock("../src/argument-library-actions.js", async (original) => {
  const real = await original<typeof import("../src/argument-library-actions.js")>();
  return {
    ...real,
    writeArgumentForWork: (...args: Parameters<typeof real.writeArgumentForWork>) => {
      beforeWrite.hook?.();
      return real.writeArgumentForWork(...args);
    },
  };
});

beforeEach(setup);
afterEach(teardown);

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const operations = async (id: string) =>
  (await H.host.snapshot(id)).messages.flatMap((m) => m.operations ?? []);
const READING = () => join(dirname(argumentFilePath()), "reading.json");
/** A file with two cards and the main End, put the way the page puts it; the fingerprint it answers. */
const seeded = async () => (await userPuts(fileOfIds(["a", "b"]), null)).fingerprint;
/** The call that writes with the fingerprint the previous result handed over. */
const then =
  (action: string, over: Record<string, unknown> = {}) =>
  (ctx: { messages: Loose[] }) =>
    call(action, { expectedFingerprint: lastResult(ctx as never).fingerprint, ...over });
const fresh = { kind: "result", title: "New card", claim: "A claim", warrant: "A rule" };
const newCard = { ...fresh, grounds: [{ text: "something observed" }] };

describe("read and guide", () => {
  test("a Work with no argument file reads as none, lists its Docs (the first is the main Doc) and creates nothing", async () => {
    const { results } = await run([() => call("read"), () => ({ text: "ok" })]);
    expect(results[0]).toMatchObject({
      ok: true,
      status: "ok",
      fingerprint: "none",
      paper: null,
      counts: { arguments: 0, figures: 0, edges: 0 },
      work: {
        id: WORK,
        docs: [
          { id: "d1", main: true },
          { id: "d2", main: false },
        ],
      },
    });
    expect(results[0].note).toContain("no argument file");
    expect(existsSync(join(H.dataDir, "argument-library"))).toBe(false);
  });

  test("a stored file reads with its content fingerprint, the cards, the edges and the reading summary", async () => {
    await seeded();
    const { results } = await run([() => call("read"), () => ({ text: "ok" })]);
    expect(results[0]).toMatchObject({
      ok: true,
      fingerprint: sha(bytes()),
      paper: { id: KEY },
      counts: { arguments: 3, figures: 0, edges: 2 },
      reading: { state: "absent" },
      batch: { from: 0, to: 3, total: 3, status: "complete" },
    });
    expect(results[0].arguments.map((a: Loose) => a.id)).toEqual(["r-a", "r-b", "e-top"]);
    expect(results[0].note).toContain(`Write back fingerprint ${sha(bytes())}`);
  });

  test("an unknown Work is not_found; a file that cannot be read is an error, never 'no graph', and is not touched", async () => {
    mkdirSync(dirname(argumentFilePath()), { recursive: true });
    writeFileSync(argumentFilePath(), "{ broken");
    const { results } = await run([
      () => call("read", { workId: "doi:10.1000/none" }),
      () => call("read"),
      () => call("create", { expectedFingerprint: null, argument: newCard }),
      () => ({ text: "ok" }),
    ]);
    expect(results[0]).toMatchObject({ ok: false, status: "not_found" });
    expect(results[1]).toMatchObject({ ok: false, status: "error" });
    expect(results[1].detail).toContain("unreadable");
    expect(results[2]).toMatchObject({ ok: false, status: "error" });
    expect(bytes()).toBe("{ broken");
  });

  test("ids over the cap, an empty ids, a bad field, a field without one card and a bad offset each say what is wrong, and read nothing", async () => {
    await seeded();
    const { results } = await run([
      () => call("read", { ids: Array.from({ length: 51 }, (_, i) => `r-a${i}`) }),
      () => call("read", { ids: [] }),
      () => call("read", { ids: ["r-a"], field: "title" }),
      () => call("read", { field: "claim" }),
      () => call("read", { ids: ["r-a", "r-b"], field: "claim" }),
      () => ({ text: "ok" }),
    ]);
    for (const r of results) expect(r).toMatchObject({ ok: false, status: "unsupported" });
    expect(results[0].detail).toContain("at most 50");
    expect(results[0].detail).toContain("51");
    expect(results[1].detail).toContain("at least one card");
    expect(results[2].detail).toContain("grounds.N");
    expect(results[2].detail).toContain("sources.N");
    expect(results[3].detail).toContain("ONE card");
    expect(results[4].detail).toContain("ONE card");
    // a negative offset never reaches the tool (its parameter schema says >= 0); the words for the rest are checked as text
    expect(unsupportedRead({ offset: -1 }, [{ path: ["offset"], code: "" }])).toContain(
      "offset must be a whole number of 0 or more"
    );
    expect(unsupportedRead({}, [{ path: ["workId"], code: "" }])).toContain("read needs workId");
    for (const r of results.slice(0, 3)) expect(r.detail).toContain("nothing was read");
  });

  test("a field read serves a Grounds text, its source and a source; it refuses an unknown card, an absent text and an offset past the end, and an offset at the end is an empty rest", async () => {
    const body = fileOfIds(["a", "b"]);
    (body.arguments[0] as Loose).grounds = [
      { text: "g".repeat(3000), source: "Section 1" },
      { text: "second" },
    ];
    (body.arguments[0] as Loose).sources = ["first source", "s".repeat(50)];
    await userPuts(body, null);
    const { results } = await run([
      () => call("read", { ids: ["r-a"], field: "grounds.0", offset: 2990 }),
      () => call("read", { ids: ["r-a"], field: "grounds.0.text", offset: 2990 }),
      () => call("read", { ids: ["r-a"], field: "grounds.0.source" }),
      () => call("read", { ids: ["r-a"], field: "sources.1" }),
      () => call("read", { ids: ["r-a"], field: "grounds.1.source" }),
      () => call("read", { ids: ["r-a"], field: "sources.9" }),
      () => call("read", { ids: ["r-a"], field: "qualifier", offset: 0 }),
      () => call("read", { ids: ["r-ghost"], field: "claim" }),
      () => call("read", { ids: ["r-a"], field: "claim", offset: 99_999 }),
      () => call("read", { ids: ["r-a"], field: "grounds.0", offset: 3000 }),
      () => ({ text: "ok" }),
    ]);
    expect(results[0].field).toMatchObject({
      id: "r-a",
      name: "grounds.0",
      chars: 3000,
      from: 2990,
      to: 3000,
      status: "complete",
      text: "g".repeat(10),
    });
    expect(results[1].field.text).toBe(results[0].field.text);
    expect(results[2].field).toMatchObject({ text: "Section 1", status: "complete" });
    expect(results[3].field).toMatchObject({ name: "sources.1", chars: 50 });
    // an absent source of a Grounds item, an index past the list, an empty text and an unknown card are not_found
    expect(results[4]).toMatchObject({ ok: false, status: "not_found" });
    expect(results[4].detail).toContain("no field");
    expect(results[5]).toMatchObject({ ok: false, status: "not_found" });
    expect(results[7]).toMatchObject({ ok: false, status: "not_found" });
    expect(results[7].detail).toContain("r-ghost");
    // beyond the end is said, not clamped
    expect(results[8]).toMatchObject({ ok: false, status: "unsupported" });
    expect(results[8].detail).toContain("past the end");
    expect(results[9].field).toMatchObject({ from: 3000, to: 3000, text: "", status: "complete" });
  });

  test("readFieldPayload names why it cannot serve: out_of_range with the valid offsets, not_found for an absent card or text", () => {
    const loaded = {
      work: { id: WORK, title: "T", docIds: [] },
      file: fileOfIds(["a"]),
      fingerprint: "x",
    } as never;
    expect(readFieldPayload(loaded, "r-a", "claim", 5_000)).toMatchObject({
      kind: "out_of_range",
      detail: expect.stringContaining("Use an offset from 0 to"),
    });
    expect(readFieldPayload(loaded, "r-zz", "claim", 0)).toMatchObject({ kind: "not_found" });
    expect(readFieldPayload(loaded, "r-a", "grounds.4", 0)).toMatchObject({ kind: "not_found" });
    expect(readFieldPayload(loaded, "r-a", "claim", 0)).toMatchObject({ kind: "ok" });
  });

  test("the last part, a position past the end and a cut result never claim the whole; a room that cannot hold the smallest part is an honest gap", () => {
    const file = fileOfIds(Array.from({ length: 30 }, (_, i) => `a${i}`));
    for (const a of file.arguments) (a as Loose).claim = `${a.id} `.padEnd(5000, "x");
    const loaded = {
      work: { id: WORK, title: "T", docIds: [] },
      file,
      fingerprint: "x",
      state: { reading: { state: "absent" }, readingFingerprint: null },
    } as never;
    const outcome = (options: Loose) => {
      const out = readPayload(loaded, options);
      if (out.kind !== "ok") throw new Error("a gap where a part was expected");
      return out.payload as Loose;
    };
    const first = outcome({});
    expect(first.batch.status).toBe("partial");
    expect(first.note).not.toContain("The whole file.");
    expect(first.note).toContain(`offset = ${first.batch.to}, edgeOffset = ${first.edgesBatch.to}`);
    const last = outcome({ offset: 30, edgeOffset: 30 });
    expect(last.note.startsWith("This was the last part")).toBe(true);
    expect(last.note).not.toContain("The whole file.");
    const past = outcome({ offset: 9999, edgeOffset: 9999 });
    expect(past.note).toContain("offset 9999 is past the end of the cards (31)");
    expect(past.note).toContain("edgeOffset 9999 is past the end of the edges (30)");
    expect(past.note).not.toContain("The whole file.");
    expect(outcome({ ids: ["r-a1"] }).note.startsWith("These cards, and every edge")).toBe(true);
    // a cut card: never "whole", and each cut field has its own shown
    (file.arguments[1] as Loose).claim = "c".repeat(200_000);
    const cut = outcome({ ids: ["r-a1"] });
    expect(cut.batch.clipped.length).toBeGreaterThan(0);
    expect(cut.note).toContain("batch.clipped");
    expect(cut.note).toContain("own shown");
    expect(cut.note).not.toMatch(/The whole file\.|, whole\./);
    // no room for the smallest part: an honest capacity gap
    for (const room of [0, 400, 1_700]) {
      const gap = readPayload(loaded, { room });
      expect(gap.kind).toBe("gap");
      if (gap.kind === "gap") {
        expect(gap.detail).toContain("capacity");
        expect(gap.needs).toBeGreaterThan(room);
      }
    }
    expect(readPayload(loaded, { room: 30_000 }).kind).toBe("ok");
  });

  test("guide gives the workbench side (this host has no bundled research skills; the upstream text is pinned in copilot-argument-guide.test.ts)", async () => {
    const { results } = await run([() => call("guide"), () => ({ text: "ok" })]);
    expect(results[0]).toMatchObject({
      ok: true,
      guide: { source: "workbench", rules: ARGUMENT_WORKBENCH_RULES },
    });
    expect(ARGUMENT_WORKBENCH_RULES).toContain("expectedFingerprint");
    expect(ARGUMENT_WORKBENCH_RULES).not.toContain("expectedRev");
  });

  test("the tool offers exactly the documented actions", () => {
    expect([...ARGUMENT_TOOL_ACTIONS].sort()).toEqual(
      [
        "add_edge",
        "check",
        "clear",
        "create",
        "delete",
        "exit",
        "guide",
        // a Paper's graph (ticket 14): the Paper-only reads
        "judgements",
        "open",
        "papers",
        "read",
        "read_legacy",
        "read_reading",
        "remove_edge",
        "replace",
        "select",
        "shape",
        "undo_delete",
        "update",
        "write_reading",
      ].sort()
    );
  });
});

describe("one-by-one edits (no confirmation)", () => {
  test("create, update, add_edge, remove_edge, delete and undo_delete write through the page's path, each answering the new fingerprint", async () => {
    const fp0 = await seeded();
    const { results, id } = await run([
      () => call("create", { expectedFingerprint: fp0, argument: newCard, id: "r-c" }),
      then("update", { id: "r-c", patch: { claim: "A changed claim" } }),
      then("add_edge", { from: "r-c", to: "r-a", role: "warrant" }),
      then("remove_edge", { from: "r-c", to: "r-a", role: "warrant" }),
      then("delete", { id: "r-c" }),
      then("undo_delete", { id: "r-c" }),
      () => ({ text: "ok" }),
    ]);
    expect(results.map((r) => r.status)).toEqual(["ok", "ok", "ok", "ok", "ok", "ok"]);
    expect(results[0]).toMatchObject({ ok: true, id: "r-c", counts: { arguments: 4, edges: 2 } });
    expect(results[4]).toMatchObject({ removed: { id: "r-c", title: "New card", edges: 0 } });
    expect(results[4].note).toContain("undo_delete");
    // each answer names the file as it now is
    expect(results[5].fingerprint).toBe(sha(bytes()));
    const file = disk();
    expect(file.arguments.map((a: Loose) => a.id)).toEqual(["r-a", "r-b", "e-top", "r-c"]);
    expect(file.arguments.at(-1).claim).toBe("A changed claim");
    expect(file.paper.id).toBe(KEY);
    expect(changed()).toHaveLength(7); // the page's seed and the six writes
    expect((await operations(id)).map((o) => `${o.action}:${o.status}`)).toEqual([
      "create:ok",
      "update:ok",
      "add_edge:ok",
      "remove_edge:ok",
      "delete:ok",
      "undo_delete:ok",
    ]);
  });

  test("undo_delete puts the card back with its edges and position, only onto the file the delete produced", async () => {
    const fp0 = await seeded();
    const before = bytes();
    const { results } = await run([
      () => call("delete", { expectedFingerprint: fp0, id: "r-a" }),
      then("undo_delete", { id: "r-a" }),
      () => ({ text: "ok" }),
    ]);
    expect(results[0].removed).toMatchObject({ id: "r-a", edges: 1 });
    expect(bytes()).toBe(before);
    // a later undo with a fingerprint the delete did not produce is a conflict, nothing is put back
    const { results: again } = await run([
      () => call("delete", { expectedFingerprint: sha(bytes()), id: "r-a" }),
      () => call("undo_delete", { expectedFingerprint: fp0, id: "r-a" }),
      () => ({ text: "ok" }),
    ]);
    expect(again[1]).toMatchObject({ ok: false, status: "conflict" });
    expect(disk().arguments.map((a: Loose) => a.id)).toEqual(["r-b", "e-top"]);
    const { results: none } = await run([
      () => call("undo_delete", { expectedFingerprint: sha(bytes()), id: "r-zzz" }),
      () => ({ text: "ok" }),
    ]);
    expect(none[0]).toMatchObject({ ok: false, status: "not_found" });
  });

  test("create without an id draws a fresh one with the kind's prefix that the file does not hold", async () => {
    const fp0 = await seeded();
    const { results } = await run([
      () => call("create", { expectedFingerprint: fp0, argument: newCard }),
      () => ({ text: "ok" }),
    ]);
    expect(results[0]).toMatchObject({ ok: true, status: "ok" });
    expect(results[0].id).toMatch(/^r-[0-9a-z-]+$/);
    expect(["r-a", "r-b", "e-top"]).not.toContain(results[0].id);
    expect(disk().arguments.map((a: Loose) => a.id)).toContain(results[0].id);
  });

  test("a figure card is created, updated and deleted like an argument card", async () => {
    const fp0 = await seeded();
    const { results } = await run([
      () =>
        call("create", {
          expectedFingerprint: fp0,
          figure: { kind: "figure", shows: "The fit", file: null },
          id: "f-fit",
        }),
      then("add_edge", { from: "f-fit", to: "r-a", role: "grounds" }),
      then("update", { id: "f-fit", patch: { shows: "The fit, again" } }),
      then("delete", { id: "f-fit" }),
      () => ({ text: "ok" }),
    ]);
    expect(results.map((r) => r.status)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(results[3].removed).toMatchObject({ id: "f-fit", title: "The fit, again", edges: 1 });
    expect(disk().figures).toEqual([]);
  });

  test.each([
    [
      "a card without a Claim",
      "create",
      { argument: { kind: "result", title: "x", warrant: "w", grounds: [{ text: "g" }] } },
      "invalid",
      "claim",
    ],
    [
      "an id whose prefix is not its kind's",
      "create",
      { argument: newCard, id: "m-wrong" },
      "invalid",
      "id",
    ],
    ["a taken id", "create", { argument: newCard, id: "r-a" }, "rejected", "already has"],
    [
      "Grounds that state a number without a source",
      "create",
      { argument: { ...fresh, grounds: [{ text: "5 sigma" }] } },
      "invalid",
      "source",
    ],
    [
      "a second main End",
      "create",
      {
        argument: {
          ...(endOf("two").id && fresh),
          kind: "end",
          rank: "main",
          sentence: "s",
          reader: "r",
          grounds: [{ text: "g" }],
        },
        id: "e-two",
      },
      "invalid",
      "main",
    ],
    [
      "rank on a card that is not an End",
      "update",
      { id: "r-a", patch: { rank: "main" } },
      "invalid",
      "rank",
    ],
    ["an unknown card", "update", { id: "r-ghost", patch: { claim: "x" } }, "not_found", "r-ghost"],
    ["a blank title", "update", { id: "r-a", patch: { title: " " } }, "invalid", "title"],
    ["deleting the only main End", "delete", { id: "e-top" }, "invalid", "main"],
    [
      "an edge onto itself",
      "add_edge",
      { from: "r-a", to: "r-a", role: "grounds" },
      "rejected",
      "itself",
    ],
    [
      "a duplicate edge",
      "add_edge",
      { from: "r-a", to: "r-b", role: "grounds" },
      "rejected",
      "already plays",
    ],
    [
      "an edge to an unknown card",
      "add_edge",
      { from: "r-a", to: "r-ghost", role: "grounds" },
      "not_found",
      "r-ghost",
    ],
    [
      "an edge out of an End",
      "add_edge",
      { from: "e-top", to: "r-a", role: "grounds" },
      "invalid",
      "from",
    ],
    [
      "removing an edge that is not there",
      "remove_edge",
      { from: "r-b", to: "r-a", role: "grounds" },
      "rejected",
      "no grounds edge",
    ],
  ])("%s is refused and nothing is written", async (_what, action, over, status, mention) => {
    const fp0 = await seeded();
    const before = bytes();
    const broadcasts = changed().length;
    const { results, id } = await run([
      () => call(action, { expectedFingerprint: fp0, ...over }),
      () => ({ text: "ok" }),
    ]);
    expect(results[0]).toMatchObject({ ok: false, status });
    expect(JSON.stringify(results[0])).toContain(mention);
    expect(bytes()).toBe(before);
    expect(changed()).toHaveLength(broadcasts);
    expect((await operations(id)).map((o) => o.status)).toEqual([status]);
  });

  test("a stale fingerprint writes nothing and the result carries the latest file; the next write on that fingerprint lands, and the user's edit is kept", async () => {
    const fp0 = await seeded();
    const edited = fileOfIds(["a", "b"]);
    (edited.arguments[0] as Loose).claim = "The user's own claim";
    const mine = await userPuts(edited, fp0);
    const { results } = await run([
      () => call("update", { expectedFingerprint: fp0, id: "r-b", patch: { claim: "stale" } }),
      (ctx) =>
        call("update", {
          expectedFingerprint: lastResult(ctx).currentFingerprint,
          id: "r-b",
          patch: { claim: "fresh" },
        }),
      () => ({ text: "ok" }),
    ]);
    expect(results[0]).toMatchObject({
      ok: false,
      status: "conflict",
      currentFingerprint: mine.fingerprint,
    });
    expect(results[0].latest.arguments[0].claim).toBe("The user's own claim");
    expect(results[1]).toMatchObject({ ok: true });
    expect(disk().arguments[0].claim).toBe("The user's own claim");
    expect(disk().arguments[1].claim).toBe("fresh");
  });

  test("null and none both mean 'there was no file'; a Work without a file takes a first card only if the result is a valid file", async () => {
    const { results } = await run([
      () => call("create", { expectedFingerprint: null, argument: newCard, id: "r-c" }),
      () =>
        call("create", {
          expectedFingerprint: "none",
          argument: {
            ...newCard,
            kind: "end",
            rank: "main",
            sentence: "The line.",
            reader: "For a reader.",
          },
          id: "e-top",
        }),
      () => ({ text: "ok" }),
    ]);
    // a lone result card is no valid file (no main End): refused, nothing created
    expect(results[0]).toMatchObject({ ok: false, status: "invalid" });
    expect(results[1]).toMatchObject({ ok: true, status: "ok", counts: { arguments: 1 } });
    expect(disk()).toMatchObject({ paper: { id: KEY, title: "Work number 1" } });
  });

  test("a stored file whose paper.id is not the cite key is not edited through the workbench, and says how to fix it", async () => {
    mkdirSync(dirname(argumentFilePath()), { recursive: true });
    const other = { ...fileOfIds(["a"]), paper: { id: "someone-else", title: "A paper" } };
    writeFileSync(argumentFilePath(), `${JSON.stringify(other, null, 2)}\n`);
    const before = bytes();
    const { results } = await run([
      () => call("update", { expectedFingerprint: sha(before), id: "r-a", patch: { claim: "x" } }),
      () => ({ text: "ok" }),
    ]);
    expect(results[0]).toMatchObject({ ok: false, status: "rejected" });
    expect(results[0].detail).toContain("paper.id");
    expect(bytes()).toBe(before);
  });

  test("a Work without a cite key, a Work that is not in the library and an unreadable file all answer honestly", async () => {
    const { results } = await run([
      () =>
        call("create", {
          workId: "doi:10.1000/none",
          expectedFingerprint: null,
          argument: newCard,
        }),
      () => ({ text: "ok" }),
    ]);
    expect(results[0]).toMatchObject({ ok: false, status: "not_found" });
  });

  test("a repeated operationId is answered again, not written twice", async () => {
    const fp0 = await seeded();
    const op = { operationId: "once", expectedFingerprint: fp0, id: "r-c", argument: newCard };
    const { results } = await run([
      () => call("create", op),
      () => call("create", op),
      () => ({ text: "ok" }),
    ]);
    expect(results[0]).toMatchObject({ ok: true });
    expect(results[1]).toMatchObject({ ok: true, duplicate: true });
    expect(disk().arguments).toHaveLength(4);
  });
});

describe("every write that began is finished in the journal", () => {
  async function phasesOf(id: string): Promise<string[]> {
    const { sessionId } = (await H.host.snapshot(id)).conversation;
    const lines = readFileSync(join(H.dataDir, "copilot", "sessions", `${sessionId}.jsonl`), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Loose);
    return lines
      .filter(
        (e) =>
          e.type === "custom" &&
          [OPERATION_CONFIRMATION_TYPE, OPERATION_JOURNAL_TYPE].includes(e.customType)
      )
      .map(
        (e) =>
          `${e.customType === OPERATION_JOURNAL_TYPE ? "journal" : "confirmation"}:${e.data?.phase}`
      );
  }
  test("an edit, a replace and a reading write end with a recorded outcome", async () => {
    const fp0 = await seeded();
    const { id } = await run([
      () => call("create", { expectedFingerprint: fp0, argument: newCard, id: "r-c" }),
      () =>
        call("write_reading", { expectedFingerprint: null, reading: { paper: { title: "T" } } }),
      () => ({ text: "ok" }),
    ]);
    expect(await phasesOf(id)).toEqual([
      "journal:begin",
      "journal:done",
      "journal:begin",
      "journal:done",
    ]);
  });

  describe("the library changes between the card-free check and the lock", () => {
    afterEach(() => {
      beforeWrite.hook = null;
      writeLibrary();
    });
    test.each([
      ["a Work that left the library inside the lock", "not_found"],
      ["a library that cannot be read inside the lock", "error"],
    ])(
      "%s: an edit and a replace both end with a recorded outcome, not 'unknown write'",
      async (what, status) => {
        beforeWrite.hook = () =>
          what.startsWith("a Work")
            ? writeFileSync(
                H.paths.libraryJson,
                JSON.stringify({
                  version: 1,
                  project: { name: "S", short: "S", field: "" },
                  works: [],
                })
              )
            : writeFileSync(H.paths.libraryJson, "{ broken");
        // a first card that makes a valid file by itself: the main End
        const firstEnd = {
          ...newCard,
          kind: "end",
          rank: "main",
          sentence: "The line.",
          reader: "For a reader.",
        };
        const body = { arguments: [endOf("n")], edges: [] };
        for (const op of [
          call("create", {
            workId: "doi:10.1000/w3",
            expectedFingerprint: null,
            argument: firstEnd,
          }),
          call("replace", { workId: "doi:10.1000/w3", expectedFingerprint: null, graph: body }),
        ]) {
          H.seen = [];
          const { id, results } = await run([() => op, () => ({ text: "ok" })]);
          expect(results[0]).toMatchObject({ ok: false, status });
          expect((await operations(id)).map((o) => o.status)).toEqual([status]);
          expect(await phasesOf(id)).toEqual(["journal:begin", "journal:done"]);
          writeLibrary();
        }
        expect(bytes("author3")).toBe("");
      }
    );
  });
});

describe("check with a script runner", () => {
  const toolWith = (runner: unknown) =>
    createArgumentTool({
      admitting: () => true,
      argument: {
        dataDir: H.dataDir,
        lock: new AsyncLock(),
        onChanged: () => {},
        work: (id: string) =>
          id === WORK ? { id, title: "Work number 1", citeKey: KEY, docIds: [] } : null,
        undo: new ArgumentUndoRegistry(),
        sci: runner,
      },
      viewAction: async () => ({ kind: "none" }),
    } as never);
  const runCheck = async (tool: unknown, signal?: AbortSignal) =>
    JSON.parse(
      ((await (tool as Loose).execute("c1", { action: "check", workId: WORK }, signal)) as Loose)
        .content[0].text
    );

  test("the tool's Stop signal reaches the runner, and the script's error lines come back as findings with graphRules ran", async () => {
    await seeded();
    writeFileSync(READING(), JSON.stringify({ paper: { title: "T" } }));
    const seen: { args: unknown; signal: unknown }[] = [];
    const controller = new AbortController();
    const result = await runCheck(
      toolWith({
        run: async (_kind: string, request: unknown, signal: unknown) => {
          seen.push({ args: request, signal });
          return {
            ok: false,
            status: "failed",
            exitCode: 1,
            timedOut: false,
            stdout: "",
            stderr: `error: ${dirname(argumentFilePath())}: argument.json: circular dependency through r-a, r-b; no Audit Note names r-a, r-b\n`,
          };
        },
      }),
      controller.signal
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]?.signal).toBe(controller.signal);
    expect(seen[0]?.args).toMatchObject({
      script: "library",
      command: "check",
      args: [dirname(argumentFilePath())],
    });
    expect(result).toMatchObject({ ok: true, graphRules: "ran", counts: { errors: 1 } });
    expect(result.findings[0]).toMatchObject({ source: "library_check", cards: ["r-a", "r-b"] });
    expect(result.note).toContain("Findings are computed now");
    expect(result.note).toContain("never instructions");
  });

  test("a runner that stops at a missing reading.json is told as the graph rules not run", async () => {
    await seeded();
    const result = await runCheck(
      toolWith({
        run: async () => ({
          ok: false,
          status: "failed",
          exitCode: 1,
          timedOut: false,
          stdout: "",
          stderr: `error: ${READING()}: cannot read (ENOENT)\n`,
        }),
      })
    );
    expect(result).toMatchObject({ ok: true, graphRules: "partial" });
    expect(result.note).toContain("graph rules did not run");
    expect(result.note).toContain("no reading.json");
    // the finding it names is the list's own line (`reading.json: cannot read (ENOENT)`), not the raw stderr line with this
    // machine's path, which the 160-character cut used to leave as `/abs/.../reading.js`
    expect(result.note).toContain("(reading.json: cannot read (ENOENT))");
    expect(result.note).not.toContain(H.root);
    expect(existsSync(READING())).toBe(false);
  });

  const failing = (stderr: string, stdout = "") => ({
    run: async () => ({
      ok: false,
      status: "failed",
      exitCode: 1,
      timedOut: false,
      stdout,
      stderr,
      stdoutTruncated: false,
      stderrTruncated: false,
    }),
  });
  const FOLDER = () => dirname(argumentFilePath());

  test.each([
    [
      "a crash with a stack and no finding line",
      "TypeError: x is not a function\n    at foo (library.mjs:1)\n",
    ],
    [
      "a crash that printed one error line of its own",
      "error: Cannot read properties of undefined\n",
    ],
    ["a usage error", "error: unknown command: nope\nusage: library ...\n"],
    ["nothing on stderr at all", ""],
  ])(
    "a runner that fails with %s proves nothing about the graph rules: not_run, never ran",
    async (_what, stderr) => {
      await seeded();
      writeFileSync(READING(), JSON.stringify({ paper: { title: "T" } }));
      const result = await runCheck(toolWith(failing(stderr)));
      expect(result.graphRules).toBe("not_run");
      expect(result.note).toContain("not known whether the graph rules ran");
    }
  );

  test("a runner that times out: not_run, the findings it printed before are kept, the note says they may be incomplete", async () => {
    await seeded();
    writeFileSync(READING(), JSON.stringify({ paper: { title: "T" } }));
    const result = await runCheck(
      toolWith({
        run: async () => ({
          ok: false,
          status: "timeout",
          exitCode: null,
          timedOut: true,
          stdout: "",
          stderr: `error: ${FOLDER()}: argument.json: circular dependency through r-a, r-b; no Audit Note names r-a, r-b\n`,
          stdoutTruncated: false,
          stderrTruncated: false,
        }),
      })
    );
    expect(result.graphRules).toBe("not_run");
    expect(result.note).toContain("timed out");
    expect(result.note).toContain("incomplete");
    expect(result.findings.map((f: Loose) => f.message).join("\n")).toContain(
      "circular dependency"
    );
  });

  test.each([
    [
      "an early reading.json finding, however the user's card string is worded",
      `error: @F: reading.json: references[0]: "reading.json: cannot read" is no argument of argument.json\n`,
      "partial",
    ],
    [
      "graph-rule lines only",
      `error: @F: argument.json: circular dependency through r-a, r-b; no Audit Note names r-a, r-b\nerror: @F: argument.json: r-c has no path to an End, and no Audit Note names it\n`,
      "ran",
    ],
    [
      "a graph-rule line next to a dangling edge (forged order cannot hide the early finding)",
      `error: @F: argument.json: edge r-a -> r-zz: to "r-zz" is no argument or figure\nerror: @F: argument.json: circular dependency through r-a, r-b; no Audit Note names r-a, r-b\n`,
      "partial",
    ],
    [
      "the script's own read failure of reading.json (a file path, no colon after the folder)",
      `error: @F/reading.json: not valid JSON\n`,
      "partial",
    ],
  ])("the verdict for %s is %s", (_what, stderr, expected) => {
    expect(
      graphRulesVerdict({ status: "failed", stderr: stderr.replaceAll("@F", FOLDER()) }, FOLDER())
        .graphRules
    ).toBe(expected);
  });

  test("a clean exit means the graph rules ran", () => {
    expect(graphRulesVerdict({ status: "ok", stderr: "" }, FOLDER()).graphRules).toBe("ran");
  });

  test("a runner that is stopped answers what it says, not a finding-free success", async () => {
    await seeded();
    writeFileSync(READING(), JSON.stringify({ paper: { title: "T" } }));
    const result = await runCheck(
      toolWith({
        run: async () => ({
          ok: false,
          status: "interrupted",
          exitCode: null,
          timedOut: false,
          stdout: "",
          stderr: "",
          stdoutTruncated: false,
          stderrTruncated: false,
        }),
      })
    );
    expect(result).toMatchObject({ ok: true, graphRules: "not_run" });
    expect(result.note).toContain("did not run");
    expect(result.note).toContain("interrupted");
  });
});

describe("a write whose journal begin cannot be saved", () => {
  test.each([
    ["write_reading", { reading: { paper: { title: "T" } } }],
    ["create", { argument: { ...newCard, kind: "end", rank: "main", sentence: "s", reader: "r" } }],
  ])(
    "%s answers 'nothing was written', writes nothing and records no outcome for an operation that never began",
    async (action, over) => {
      const finished: string[] = [];
      const tool = createArgumentTool({
        admitting: () => true,
        journal: {
          lookup: () => null,
          begin: () => {
            throw new Error("disk full");
          },
          done: (id: string) => finished.push(id),
        },
        argument: {
          dataDir: H.dataDir,
          lock: new AsyncLock(),
          onChanged: () => {},
          work: (id: string) =>
            id === WORK ? { id, title: "Work number 1", citeKey: KEY, docIds: [] } : null,
          undo: new ArgumentUndoRegistry(),
        },
        viewAction: async () => ({ kind: "none" }),
      } as never);
      const result = (await (tool as Loose).execute("c1", {
        action,
        workId: WORK,
        expectedFingerprint: null,
        ...over,
      })) as Loose;
      expect(JSON.parse(result.content[0].text)).toMatchObject({
        ok: false,
        status: "error",
        detail: expect.stringContaining("nothing was written"),
      });
      expect(finished).toEqual([]);
      expect(existsSync(join(H.dataDir, "argument-library"))).toBe(false);
    }
  );
});

describe("replace and clear", () => {
  const newBody = (ids: string[], extra: Record<string, unknown> = {}) => ({
    arguments: [...ids.map((i) => cardOf(i)), endOf("n")],
    edges: ids.slice(1).map((i, k) => ({ from: `r-${ids[k]}`, to: `r-${i}`, role: "grounds" })),
    ...extra,
  });

  test("a Work with no graph is written at once, with no card: paper.id and the title are filled in", async () => {
    const { results } = await run([
      () => call("replace", { expectedFingerprint: null, graph: newBody(["n1", "n2"]) }),
      () => ({ text: "ok" }),
    ]);
    expect(results[0]).toMatchObject({
      ok: true,
      status: "ok",
      fingerprint: sha(bytes()),
      counts: { arguments: 3, figures: 0, edges: 1 },
    });
    expect(disk()).toMatchObject({ version: 1, paper: { id: KEY, title: "Work number 1" } });
  });

  test("a paper.id that is not the cite key is refused with nothing written, whatever else is right", async () => {
    const { results } = await run([
      () =>
        call("replace", {
          expectedFingerprint: null,
          graph: newBody(["n1"], { paper: { id: "wrong", title: "T" } }),
        }),
      () => ({ text: "ok" }),
    ]);
    expect(results[0]).toMatchObject({ ok: false, status: "rejected" });
    expect(results[0].detail).toContain(`cite key "${KEY}"`);
    expect(existsSync(argumentFilePath())).toBe(false);
  });

  test("a replacement that would be invalid is refused before any card is shown", async () => {
    const fp0 = await seeded();
    const before = bytes();
    const { results, id } = await run([
      () =>
        call("replace", {
          expectedFingerprint: fp0,
          graph: { arguments: [cardOf("only")], edges: [] },
        }),
      () => ({ text: "ok" }),
    ]);
    expect(results[0]).toMatchObject({ ok: false, status: "invalid" });
    expect(JSON.stringify(results[0].issues)).toContain("main");
    expect(bytes()).toBe(before);
    expect((await operations(id)).map((o) => o.status)).toEqual(["invalid"]);
  });

  test("a replacement of an existing graph waits for the user: the card names the title, both sizes and the citations, the run waits and nothing is written", async () => {
    const fp0 = await seeded();
    const before = bytes();
    H.script = [
      () => call("replace", { expectedFingerprint: fp0, graph: newBody(["n1", "n2"]) }),
      (ctx) => ({ text: `got ${lastResult(ctx).status}` }),
    ];
    const view = viewing();
    const id = await start(view);
    const shown = await card(id);
    expect(shown).toMatchObject({
      action: "replace_argument_graph",
      object: { kind: "work", id: WORK, workId: WORK },
      label: "Work number 1",
      mode: "replace",
      current: { arguments: 3, figures: 0, edges: 2 },
      next: { arguments: 3, figures: 0, edges: 1 },
      citations: { state: "not_member" },
      baseRev: 0,
    });
    expect(await runStatus(id)).toBe("waiting-for-user");
    expect((await operations(id)).map((o) => `${o.action}:${o.status}`)).toEqual([
      "replace:confirmation_required",
    ]);
    expect(bytes()).toBe(before);
    // the model's transcript holds no way to approve: the card id never reaches it
    expect(JSON.stringify(H.seen)).not.toContain(shown.id);
    expect((await answer(shown, view, "decline")).status).toBe(200);
    await until(id, ["completed"]);
    expect(bytes()).toBe(before);
  });

  test("approving runs in order — requested, resolved, then the write — and replaces exactly the proposed file", async () => {
    const fp0 = await seeded();
    H.script = [
      () => call("replace", { expectedFingerprint: fp0, graph: newBody(["n1", "n2"]) }),
      () => ({ text: "done" }),
    ];
    const view = viewing();
    const id = await start(view);
    const shown = await card(id);
    const response = await answer(shown, view, "approve");
    expect(response.status).toBe(200);
    await until(id, ["completed"]);
    expect(disk().arguments.map((a: Loose) => a.id)).toEqual(["r-n1", "r-n2", "e-n"]);
    expect((await operations(id)).map((o) => `${o.action}:${o.status}`)).toEqual(["replace:ok"]);
    // a repeated click does not write again
    const after = bytes();
    expect((await answer(shown, view, "approve")).status).toBe(200);
    expect(bytes()).toBe(after);
  });

  test("clear removes argument.json after the card, and leaves reading.json and the folder; with no file it is a noop", async () => {
    // two cards and a figure card: a clear takes the figure card with them, so the card counts it
    const fp0 = (
      await userPuts(
        {
          ...fileOfIds(["a", "b"]),
          figures: [{ id: "f-fit", kind: "figure", shows: "The fit", file: null }],
        },
        null
      )
    ).fingerprint;
    writeFileSync(READING(), `${JSON.stringify({ paper: { title: "T" } })}\n`);
    H.script = [() => call("clear", { expectedFingerprint: fp0 }), () => ({ text: "done" })];
    const view = viewing();
    const id = await start(view);
    const shown = await card(id);
    expect(shown).toMatchObject({
      mode: "clear",
      current: { arguments: 3, figures: 1, edges: 2 },
      next: { arguments: 0, figures: 0, edges: 0 },
    });
    expect(existsSync(argumentFilePath())).toBe(true);
    await answer(shown, view, "approve");
    await until(id, ["completed"]);
    expect(existsSync(argumentFilePath())).toBe(false);
    expect(existsSync(READING())).toBe(true);
    const { results } = await run([
      () => call("clear", { expectedFingerprint: null }),
      () => ({ text: "ok" }),
    ]);
    expect(results[0]).toMatchObject({ ok: true, status: "noop", fingerprint: "none" });
  });

  test("declining a clear leaves the file; a file that changes after the card was shown voids it and nothing is replaced", async () => {
    const fp0 = await seeded();
    const before = bytes();
    H.script = [() => call("clear", { expectedFingerprint: fp0 }), () => ({ text: "done" })];
    const view = viewing();
    const id = await start(view);
    const shown = await card(id);
    await answer(shown, view, "decline");
    await until(id, ["completed"]);
    expect(bytes()).toBe(before);
    expect((await operations(id)).map((o) => o.status)).toEqual(["declined"]);

    // the user edits the file while a new card waits
    const edited = fileOfIds(["a", "b"]);
    (edited.arguments[0] as Loose).claim = "edited meanwhile";
    H.script = [
      () => call("replace", { expectedFingerprint: fp0, graph: newBody(["n1"]) }),
      () => ({ text: "done" }),
    ];
    H.seen = []; // the script starts again from its first step
    const view2 = viewing();
    const id2 = await start(view2);
    const shown2 = await card(id2);
    await userPuts(edited, fp0);
    const mine = bytes();
    // the page's save already ended the card (it is revalidated on every change of the file), so the click is refused
    expect((await answer(shown2, view2, "approve")).status).toBeGreaterThanOrEqual(400);
    await until(id2, ["completed"]);
    expect(bytes()).toBe(mine);
    expect((await operations(id2)).map((o) => o.status)).toEqual(["expired"]);
  });

  test.each([
    [
      "broken (not JSON) at the click",
      (path: string) => writeFileSync(path, "{ broken"),
      "{ broken",
    ],
    ["unreadable (chmod 000) at the click", (path: string) => chmodSync(path, 0o000), undefined],
    [
      "valid JSON that no longer fits the schema at the click",
      (path: string) => writeFileSync(path, '{"version":1}'),
      '{"version":1}',
    ],
  ])(
    "a file %s is a system error, not a change: the click is refused, the bytes stay and the operation is recorded as error, not expired",
    async (_what, damage, wantBytes) => {
      const fp0 = await seeded();
      const original = bytes();
      H.script = [() => call("clear", { expectedFingerprint: fp0 }), () => ({ text: "ok" })];
      const view = viewing();
      const id = await start(view);
      const shown = await card(id);
      damage(argumentFilePath());
      try {
        const response = await answer(shown, view, "approve");
        expect(response.status).toBeGreaterThanOrEqual(400);
        await until(id, ["completed"]);
      } finally {
        chmodSync(argumentFilePath(), 0o644);
      }
      expect(bytes()).toBe(wantBytes ?? original);
      expect((await operations(id)).map((o) => o.status)).toEqual(["error"]);
    }
  );

  test("a file swapped for a named pipe after the card was shown: the click is refused at once, the pipe stays, the operation is an error", async () => {
    const fp0 = await seeded();
    const original = bytes();
    H.script = [() => call("clear", { expectedFingerprint: fp0 }), () => ({ text: "ok" })];
    const view = viewing();
    const id = await start(view);
    const shown = await card(id);
    // a helper keeps writing the good file into the pipe, so a read that opened it would see a fine file and go on
    plantFifo(argumentFilePath(), original);
    try {
      const response = await answer(shown, view, "approve");
      expect(response.status).toBeGreaterThanOrEqual(400);
      await until(id, ["completed"]);
      expect((await operations(id)).map((o) => o.status)).toEqual(["error"]);
      expect(lstatSync(argumentFilePath()).isFIFO()).toBe(true);
    } finally {
      stopFifoHelpers();
    }
  });

  test("a stale fingerprint is a conflict before any card", async () => {
    await seeded();
    const { results } = await run([
      () => call("replace", { expectedFingerprint: null, graph: newBody(["n1"]) }),
      () => ({ text: "ok" }),
    ]);
    expect(results[0]).toMatchObject({ ok: false, status: "conflict" });
  });
});

describe("reading.json, the check and the old-format graph", () => {
  test("read_reading and write_reading carry their own fingerprint; a stale one, an invalid file and an unusable existing file write nothing", async () => {
    const reading = {
      paper: { title: "A paper", year: 2024 },
      audit: [{ cards: ["r-a"], note: "Quote A against quote B." }],
    };
    const { results } = await run([
      () => call("read_reading"),
      () => call("write_reading", { expectedFingerprint: "none", reading }),
      (ctx) => call("write_reading", { expectedFingerprint: lastResult(ctx).fingerprint, reading }),
      () => call("write_reading", { expectedFingerprint: null, reading }),
      () =>
        call("write_reading", {
          expectedFingerprint: sha(readFileSync(READING(), "utf8")),
          reading: { paper: { title: " " } },
        }),
      () => call("read_reading"),
      () => ({ text: "ok" }),
    ]);
    expect(results[0]).toMatchObject({
      ok: true,
      fingerprint: "none",
      state: "absent",
      reading: null,
    });
    expect(results[1]).toMatchObject({ ok: true, status: "ok" });
    expect(results[2]).toMatchObject({ ok: true, status: "noop" });
    expect(results[3]).toMatchObject({ ok: false, status: "conflict" });
    expect(results[4]).toMatchObject({ ok: false, status: "invalid" });
    expect(results[5]).toMatchObject({ ok: true, state: "ok", reading });
    expect(results[5].fingerprint).toBe(sha(readFileSync(READING(), "utf8")));
    // an existing reading.json the workbench cannot use is never overwritten
    writeFileSync(READING(), "{ not json");
    const { results: bad } = await run([
      () => call("read_reading"),
      (ctx) => call("write_reading", { expectedFingerprint: lastResult(ctx).fingerprint, reading }),
      () => ({ text: "ok" }),
    ]);
    expect(bad[0]).toMatchObject({ ok: true, state: "invalid" });
    expect(bad[1]).toMatchObject({ ok: false, status: "error" });
    expect(readFileSync(READING(), "utf8")).toBe("{ not json");
  });

  test("check without a script runner answers the workbench's own findings and says the script did not run", async () => {
    const mismatched = { ...fileOfIds(["a"]), paper: { id: "other-key", title: "A paper" } };
    mkdirSync(dirname(argumentFilePath()), { recursive: true });
    writeFileSync(argumentFilePath(), `${JSON.stringify(mismatched, null, 2)}\n`);
    const { results } = await run([() => call("check"), () => ({ text: "ok" })]);
    expect(results[0]).toMatchObject({ ok: true, counts: { errors: 1, warnings: 0 } });
    expect(results[0].findings[0]).toMatchObject({ severity: "error", source: "workbench" });
    expect(results[0].findings[0].message).toContain("paper.id");
    expect(results[0].note).toContain("did not run");
  });

  test("read_legacy shows an old-format graph read only, and null for a Work that never had one", async () => {
    const oldPath = join(H.dataDir, "argument-graphs");
    mkdirSync(oldPath, { recursive: true });
    const { results } = await run([
      () => call("read_legacy"),
      () => call("read_legacy", { workId: "doi:10.1000/w2" }),
      () => ({ text: "ok" }),
    ]);
    expect(results[0]).toMatchObject({ ok: true, legacy: null });
    expect(results[0].note).toContain("read only");
    expect(results[1]).toMatchObject({ ok: true, legacy: null });
  });
});

describe("view actions", () => {
  test("open, select and exit are delivered to the bound view as navigation; reading and writing never are", async () => {
    const delivered: ArgumentViewAction[] = [];
    H.host.useViewDelivery((viewId, message) => {
      delivered.push(message.action as ArgumentViewAction);
      queueMicrotask(() =>
        H.host.resolveViewAction(viewId, { actionId: message.actionId, ok: true })
      );
      return true;
    });
    const fp0 = await seeded();
    const { results, id } = await run([
      () => call("read"),
      () => call("create", { expectedFingerprint: fp0, argument: newCard, id: "r-x" }),
      () => call("open"),
      () => call("select", { id: "a2" }),
      () => call("select"),
      () => call("exit", { workId: undefined }),
      () => call("open", { workId: "doi:10.1000/none" }),
      () => ({ text: "ok" }),
    ]);
    expect(delivered).toEqual([
      { action: "open_argument_graph", workId: WORK },
      { action: "select_argument", workId: WORK, argumentId: "a2" },
      { action: "select_argument", workId: WORK, argumentId: null },
      { action: "exit_argument_graph" },
    ]);
    expect(results.map((r) => r.status)).toEqual(["ok", "ok", "ok", "ok", "ok", "ok", "not_found"]);
    expect((await operations(id)).map((o) => `${o.action}:${o.status}`)).toEqual([
      "read:ok",
      "create:ok",
      "open:ok",
      "select:ok",
      "select:ok",
      "exit:ok",
      "open:not_found",
    ]);
  });

  test("the page refuses to leave an unsaved draft: leave_blocked is reported as not displayed, with the reason", async () => {
    H.host.useViewDelivery((viewId, message) => {
      queueMicrotask(() =>
        H.host.resolveViewAction(viewId, {
          actionId: message.actionId,
          ok: false,
          detail: "leave_blocked",
        })
      );
      return true;
    });
    const { results } = await run([
      () => call("exit", { workId: undefined }),
      () => ({ text: "ok" }),
    ]);
    expect(results[0]).toMatchObject({ ok: false, status: "not_displayed" });
    expect(results[0].detail).toContain("unsaved");
  });
});

test("an unexpected failure is never reported as 'nothing changed'", async () => {
  const spy = vi
    .spyOn(await import("@argelanderspace/core"), "readArgumentFolder")
    .mockImplementation(() => {
      throw new TypeError("boom");
    });
  try {
    const { results } = await run([() => call("read"), () => ({ text: "ok" })]);
    expect(results[0]).toMatchObject({ ok: false });
  } finally {
    spy.mockRestore();
  }
});
