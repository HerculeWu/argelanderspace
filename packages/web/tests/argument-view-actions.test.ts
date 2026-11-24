/** The open argument graph's selection as a pure decision: every answer, with no page rendered. */
import { describe, expect, it } from "vitest";
import { type ArgumentSelectDecision, type ArgumentSelectSnapshot, decideArgumentSelect } from "../src/argument/argument-view-actions";

const snap = (over: Partial<ArgumentSelectSnapshot> = {}): ArgumentSelectSnapshot => ({
  argumentIds: ["a1", "a2"],
  selectedId: "a1",
  creating: false,
  dirty: false,
  ...over,
});
const reject = (detail: "unavailable" | "not_found" | "leave_blocked"): ArgumentSelectDecision => ({ kind: "reject", outcome: { ok: false, detail } });
const select = (id: string | null): ArgumentSelectDecision => ({ kind: "select", id });
const noop: ArgumentSelectDecision = { kind: "noop" };

const rows: [string, string | null, Partial<ArgumentSelectSnapshot>, ArgumentSelectDecision][] = [
  ["the graph is not loaded", "a1", { argumentIds: null }, reject("unavailable")],
  ["closing the panel with no graph", null, { argumentIds: null }, reject("unavailable")],
  ["an unknown argument", "ghost", {}, reject("not_found")],
  ["another argument", "a2", {}, select("a2")],
  ["no argument closes the panel", null, {}, select(null)],
  ["the open argument again is a no-op, even with a draft", "a1", { dirty: true }, noop],
  ["the open argument again while the new-argument form is open", "a1", { creating: true }, select("a1")],
  ["a draft is never discarded", "a2", { dirty: true }, reject("leave_blocked")],
  ["a draft in the new-argument form is never discarded", null, { dirty: true, creating: true, selectedId: null }, reject("leave_blocked")],
  ["an unknown argument is not_found before the draft check", "ghost", { dirty: true }, reject("not_found")],
];

describe("decideArgumentSelect", () => {
  it.each(rows)("%s", (_name, id, over, expected) => {
    expect(decideArgumentSelect(id, snap(over))).toEqual(expected);
  });
});
