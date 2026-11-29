import { describe, expect, test } from "vitest";
import {
  ARGUMENT_READ_FIELD,
  ARGUMENT_TOOL_ACTIONS,
  ARGUMENT_TOOL_READ_ACTIONS,
  ARGUMENT_TOOL_WRITE_ACTIONS,
  ArgumentToolReadSchema,
  ArgumentToolWriteSchema,
  ArgumentViewActionSchema,
  CitationImpactSchema,
  isArgumentViewAction,
} from "../src/index.js";

const card = { kind: "result", title: "T", claim: "c", warrant: "w", grounds: [{ text: "g" }] };

describe("the argument tool's write schemas", () => {
  test("every write names the Work and the fingerprint it read (null: there was no file), nothing else", () => {
    const ok = { action: "create", workId: "w", expectedFingerprint: "abc", argument: card };
    expect(ArgumentToolWriteSchema.safeParse(ok).success).toBe(true);
    expect(ArgumentToolWriteSchema.safeParse({ ...ok, expectedFingerprint: null }).success).toBe(
      true
    );
    // the old optimistic lock is gone
    expect(ArgumentToolWriteSchema.safeParse({ ...ok, expectedRev: 3 }).success).toBe(false);
    expect(
      ArgumentToolWriteSchema.safeParse({ ...ok, expectedFingerprint: undefined }).success
    ).toBe(false);
    expect(ArgumentToolWriteSchema.safeParse({ ...ok, workId: undefined }).success).toBe(false);
    expect(ArgumentToolWriteSchema.safeParse({ ...ok, confirmed: true }).success).toBe(false);
    expect(
      ArgumentToolWriteSchema.safeParse({ action: "clear", workId: "w", expectedFingerprint: null })
        .success
    ).toBe(true);
  });

  test("a card draft names its kind; the fields are typed here and judged by the shared schema afterwards", () => {
    const create = (argument: unknown) =>
      ArgumentToolWriteSchema.safeParse({
        action: "create",
        workId: "w",
        expectedFingerprint: null,
        argument,
      }).success;
    expect(create(card)).toBe(true);
    expect(create({ kind: "end", rank: "main", sentence: "s", reader: "r" })).toBe(true);
    expect(create({ title: "no kind" })).toBe(false);
    expect(create({ kind: "huge" })).toBe(false);
    // grounds is a list of {text, source?}, sources a list of texts: the old shapes are not accepted
    expect(create({ ...card, grounds: "text" })).toBe(false);
    expect(create({ ...card, sources: [{ text: "Section 3" }] })).toBe(false);
    expect(create({ ...card, grounds: [{ text: "g", target: 1 }] })).toBe(false);
    // a missing Claim or a blank title is not a malformed request: the schema reports it as a problem
    expect(create({ kind: "result", title: " " })).toBe(true);
  });

  test("update takes a patch that can remove the End-only fields and set a figure's own", () => {
    const update = (patch: unknown) =>
      ArgumentToolWriteSchema.safeParse({
        action: "update",
        workId: "w",
        expectedFingerprint: "x",
        id: "r-a",
        patch,
      }).success;
    expect(update({ rank: null, sentence: null, reader: null })).toBe(true);
    expect(update({ file: null, shows: "a plot" })).toBe(true);
    expect(update({ id: "r-b" })).toBe(false);
    expect(update({ title: 3 })).toBe(false);
  });

  test("replace takes the file's own shape: paper, arguments, figures, edges", () => {
    const replace = (graph: unknown) =>
      ArgumentToolWriteSchema.safeParse({
        action: "replace",
        workId: "w",
        expectedFingerprint: null,
        graph,
      }).success;
    expect(replace({ arguments: [], edges: [] })).toBe(true);
    expect(replace({ paper: { title: "T" }, arguments: [{}], figures: [], edges: [] })).toBe(true);
    expect(replace({ version: 1, arguments: [], edges: [] })).toBe(false);
    expect(replace({ arguments: [] })).toBe(false);
  });

  test("write_reading takes an object and the fingerprint of reading.json", () => {
    expect(
      ArgumentToolWriteSchema.safeParse({
        action: "write_reading",
        workId: "w",
        expectedFingerprint: null,
        reading: { paper: { title: "T" } },
      }).success
    ).toBe(true);
    expect(
      ArgumentToolWriteSchema.safeParse({
        action: "write_reading",
        workId: "w",
        expectedFingerprint: null,
        reading: "text",
      }).success
    ).toBe(false);
  });
});

describe("the read schema", () => {
  test("ids, field and offsets", () => {
    expect(
      ArgumentToolReadSchema.safeParse({
        action: "read",
        workId: "w",
        ids: ["r-a"],
        field: "grounds.0.source",
        offset: 2,
      }).success
    ).toBe(true);
    expect(
      ArgumentToolReadSchema.safeParse({ action: "read", workId: "w", offset: -1 }).success
    ).toBe(false);
    expect(ArgumentToolReadSchema.safeParse({ action: "read", workId: "w", ids: [] }).success).toBe(
      false
    );
    expect(
      ArgumentToolReadSchema.safeParse({ action: "read", workId: "w", field: "title" }).success
    ).toBe(false);
  });

  test.each([
    "claim",
    "warrant",
    "backing",
    "qualifier",
    "rebuttal",
    "sentence",
    "reader",
    "shows",
    "grounds.0",
    "grounds.12.text",
    "grounds.3.source",
    "sources.5",
  ])("field %s is readable", (field) => {
    expect(ARGUMENT_READ_FIELD.test(field)).toBe(true);
  });
  test.each(["grounds", "sources", "sources.1.text", "grounds.0.other", "id", "kind"])(
    "field %s is not",
    (field) => {
      expect(ARGUMENT_READ_FIELD.test(field)).toBe(false);
    }
  );
});

describe("the action lists", () => {
  test("the actions are the reads, the writes and the view actions, once each", () => {
    expect(new Set(ARGUMENT_TOOL_ACTIONS).size).toBe(ARGUMENT_TOOL_ACTIONS.length);
    expect([...ARGUMENT_TOOL_READ_ACTIONS, ...ARGUMENT_TOOL_WRITE_ACTIONS]).toEqual(
      expect.arrayContaining([
        "read",
        "read_reading",
        "check",
        "read_legacy",
        "write_reading",
        "clear",
      ])
    );
  });
});

describe("view actions", () => {
  test("open, select and exit", () => {
    expect(
      ArgumentViewActionSchema.safeParse({ action: "open_argument_graph", workId: "w" }).success
    ).toBe(true);
    expect(
      ArgumentViewActionSchema.safeParse({
        action: "select_argument",
        workId: "w",
        argumentId: null,
      }).success
    ).toBe(true);
    expect(ArgumentViewActionSchema.safeParse({ action: "exit_argument_graph" }).success).toBe(
      true
    );
    expect(
      ArgumentViewActionSchema.safeParse({ action: "exit_argument_graph", workId: "w" }).success
    ).toBe(false);
    expect(isArgumentViewAction({ action: "select_argument" })).toBe(true);
    expect(isArgumentViewAction({ action: "select_work" })).toBe(false);
  });
});

describe("the citation impact a replace card shows", () => {
  test("a Work outside the library, a member with a count, or not known", () => {
    expect(CitationImpactSchema.safeParse({ state: "not_member" }).success).toBe(true);
    expect(CitationImpactSchema.safeParse({ state: "member", broken: 0 }).success).toBe(true);
    expect(CitationImpactSchema.safeParse({ state: "unknown" }).success).toBe(true);
    expect(CitationImpactSchema.safeParse({ state: "member" }).success).toBe(false);
    expect(CitationImpactSchema.safeParse({ state: "member", broken: -1 }).success).toBe(false);
  });

  test("a member may say how many links and Audit Notes of the link list point at cards that will be gone", () => {
    const ok = (v: unknown) => CitationImpactSchema.safeParse(v).success;
    expect(ok({ state: "member", broken: 0, links: 2, notes: 1 })).toBe(true);
    expect(ok({ state: "member", broken: 0, links: 0 })).toBe(false);
    expect(ok({ state: "member", broken: 0, notes: -1 })).toBe(false);
  });

  test("a Work outside the link list may still be cited: the count is optional, and an old record without it still parses", () => {
    const ok = (v: unknown) => CitationImpactSchema.safeParse(v).success;
    expect(ok({ state: "not_member" })).toBe(true);
    expect(ok({ state: "not_member", broken: 3 })).toBe(true);
    expect(ok({ state: "not_member", unreadable: 1 })).toBe(true);
    expect(ok({ state: "not_member", broken: 0 })).toBe(false);
    expect(ok({ state: "not_member", links: 1 })).toBe(false);
  });
});
