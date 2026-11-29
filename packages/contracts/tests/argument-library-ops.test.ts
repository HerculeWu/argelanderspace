/**
 * The argument library's catalog entries and shapes (sci-skills-alignment ticket 08): the `argument_library` domain, which
 * operation needs a card, the parameters (strict, a fingerprint on every write of the link list), the CLI options they
 * derive, the upstream key rule and the WebSocket message.
 */
import { describe, expect, it } from "vitest";
import {
  ARGUMENT_LIBRARY_TOOL_ACTIONS,
  keyAcceptedUpstream,
  OPERATION_CATALOG,
  operationOptions,
  operationsOfCliGroup,
  operationsOfDomain,
  parseCatalogCall,
  WsArgumentLibraryChangedSchema,
  WsServerMessageSchema,
} from "../src/index.js";

describe("the argument_library domain", () => {
  const ops = operationsOfDomain("argument_library");

  it("has the nine operations, one Copilot action each, in the CLI group of its own name", () => {
    expect(ops.map((op) => op.name)).toEqual([...ARGUMENT_LIBRARY_TOOL_ACTIONS]);
    expect(operationsOfCliGroup("argument_library")).toHaveLength(9);
    expect(new Set(OPERATION_CATALOG.map((op) => op.id)).size).toBe(OPERATION_CATALOG.length);
  });

  it("only remove_member waits for a card; the reads are reads", () => {
    const byName = Object.fromEntries(ops.map((op) => [op.name, [op.effect, op.confirm]]));
    expect(byName).toEqual({
      read: ["read", "none"],
      add_member: ["write", "none"],
      remove_member: ["write", "card"],
      write_links: ["write", "none"],
      write_notes: ["write", "none"],
      rebuild: ["write", "none"],
      card: ["read", "none"],
      uses: ["read", "none"],
      references: ["read", "none"],
    });
    for (const op of ops) expect(op.navigates).toBe(false);
  });

  it("every write of the link list names the fingerprint it read (null: there was no file)", () => {
    const call = (action: string, extra: Record<string, unknown>) =>
      parseCatalogCall("argument_library", { action, ...extra });
    expect(call("add_member", { workId: "w" })).toMatchObject({ match: true, success: false });
    expect(call("add_member", { workId: "w", expectedFingerprint: null })).toMatchObject({
      success: true,
    });
    expect(call("remove_member", { key: "k", expectedFingerprint: "a".repeat(64) })).toMatchObject({
      success: true,
    });
    expect(call("write_links", { links: [], expectedFingerprint: null })).toMatchObject({
      success: true,
    });
    expect(call("write_notes", { notes: [], expectedFingerprint: null })).toMatchObject({
      success: true,
    });
    // no confirm or digest field exists to approve the card with
    expect(
      call("remove_member", { key: "k", expectedFingerprint: null, confirm: true })
    ).toMatchObject({ success: false });
    expect(call("rebuild", {})).toMatchObject({ success: true });
    expect(call("rebuild", { force: true })).toMatchObject({ success: false });
  });

  it("links and notes are validated: a role of the four, both ends named, a non-empty note", () => {
    const link = {
      from: { paper: "a", card: "e-x" },
      to: { paper: "b", card: "n-y" },
      role: "grounds",
    };
    const call = (extra: Record<string, unknown>) =>
      parseCatalogCall("argument_library", {
        action: "write_links",
        expectedFingerprint: null,
        ...extra,
      });
    expect(call({ links: [link] })).toMatchObject({ success: true });
    expect(call({ links: [{ ...link, role: "claim" }] })).toMatchObject({ success: false });
    expect(call({ links: [{ ...link, to: { paper: "b" } }] })).toMatchObject({ success: false });
    expect(
      parseCatalogCall("argument_library", {
        action: "write_notes",
        expectedFingerprint: null,
        notes: [{ paper: "a", card: "c", note: "" }],
      })
    ).toMatchObject({ success: false });
  });

  it("a link, an end and a note keep the keys a person added: what read hands back is accepted as it is", () => {
    const link = {
      from: { paper: "a", card: "e-x", page: 3 },
      to: { paper: "b", card: "n-y" },
      role: "grounds",
      comment: "by hand",
    };
    const note = { paper: "a", card: "c", note: "text", seen: true };
    const links = parseCatalogCall("argument_library", {
      action: "write_links",
      expectedFingerprint: null,
      links: [link],
    });
    const notes = parseCatalogCall("argument_library", {
      action: "write_notes",
      expectedFingerprint: null,
      notes: [note],
    });
    expect(links).toMatchObject({ success: true, params: { links: [link] } });
    expect(notes).toMatchObject({ success: true, params: { notes: [note] } });
  });

  it("derives flat CLI options; arrays take JSON text", () => {
    const op = (name: string) => ops.find((o) => o.name === name);
    expect(
      operationOptions(op("add_member") as never).map((o) => [
        o.flag,
        o.kind,
        o.required,
        o.nullable,
      ])
    ).toEqual([
      ["--work-id", "string", true, false],
      ["--label", "string", false, false],
      ["--year", "integer", false, false],
      ["--expected-fingerprint", "string", true, true],
    ]);
    expect(operationOptions(op("write_links") as never).map((o) => [o.flag, o.kind])).toEqual([
      ["--links", "json"],
      ["--expected-fingerprint", "string"],
    ]);
  });
});

describe("the upstream key rule", () => {
  it("accepts letters, digits, '.', '_' and '-' only: bibcodes with & or +, a non-ASCII letter and a colon are not accepted yet", () => {
    for (const ok of ["huisjes2025", "2010MNRAS.401..105K", "a_b-c.d"])
      expect(keyAcceptedUpstream(ok)).toBe(true);
    for (const no of ["2003A&A...400..903K", "2012ApJ...751...5+", "Küpper2010", "a:b", "", "a b"])
      expect(keyAcceptedUpstream(no)).toBe(false);
  });
});

describe("argument-library.changed", () => {
  it("is a server message naming the parts that changed", () => {
    const msg = {
      type: "argument-library.changed",
      parts: ["library", "links", "shorts", "writing"],
      at: "2026-11-29T00:00:00Z",
    };
    expect(WsArgumentLibraryChangedSchema.safeParse(msg).success).toBe(true);
    expect(WsServerMessageSchema.safeParse(msg).success).toBe(true);
    expect(WsArgumentLibraryChangedSchema.safeParse({ ...msg, parts: [] }).success).toBe(false);
    expect(WsArgumentLibraryChangedSchema.safeParse({ ...msg, parts: ["proposals"] }).success).toBe(
      false
    );
  });
});
