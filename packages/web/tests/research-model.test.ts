import type { ProposalRound } from "@argelanderspace/contracts";
import { describe, expect, it } from "vitest";
import { canvasLayout, cardsByLayer, conjecturesOf, looksLikePath, neighbours, pieces, shortTitle, toneOf, verificationsOf } from "../src/research/research-model";

const round: ProposalRound = {
  version: 1,
  name: "p",
  round: 1,
  goal: { question: "q" },
  cards: [
    { id: "A:x", kind: "library" },
    { id: "M1", kind: "motivation", claim: "a claim" },
    { id: "V1", kind: "verification", design: "do it" },
    { id: "C1", kind: "conjecture", claim: "c" },
    { id: "O1", kind: "outlook", text: "later" },
  ],
  edges: [
    { from: "A:x", to: "V1", role: "backing" },
    { from: "V1", to: "C1", role: "grounds" },
  ],
};

describe("research model", () => {
  it("sorts cards into upstream's layers", () => {
    const by = cardsByLayer(round);
    expect(by.library.map((c) => c.id)).toEqual(["A:x"]);
    expect(by.own.map((c) => c.id)).toEqual(["M1", "V1"]);
    expect(by.conjecture.map((c) => c.id)).toEqual(["C1"]);
    expect(by.outlook.map((c) => c.id)).toEqual(["O1"]);
  });
  it("relates verifications and conjectures by grounds edges, and lights neighbours", () => {
    expect(verificationsOf(round, "C1")).toEqual(["V1"]);
    expect(conjecturesOf(round, "V1")).toEqual(["C1"]);
    expect([...neighbours(round, "V1")].sort()).toEqual(["A:x", "C1", "V1"]);
  });
  it("tones: held ok, failed danger, result in accent, unknown none", () => {
    expect([toneOf("held"), toneOf("failed"), toneOf("result in"), toneOf("waiting"), toneOf(null)]).toEqual(["ok", "danger", "accent", "warn", "none"]);
  });
  it("finds project paths in backticks and leaves card names and urls as text", () => {
    expect(pieces("see `sims/a/status.json` and `Key:card` (`out.csv`)")).toEqual([
      { text: "see " },
      { path: "sims/a/status.json" },
      { text: " and `Key:card` (" },
      { path: "out.csv" },
      { text: ")" },
    ]);
    expect(looksLikePath("https://x.org/a.b")).toBe(false);
    expect(looksLikePath("V1 (snapshots)")).toBe(false);
  });
  it("lays out five rows, goal on top", () => {
    const { nodes } = canvasLayout(round);
    const y = (id: string) => nodes.find((n) => n.id === id)?.y ?? NaN;
    expect(y("goal")).toBeLessThan(y("O1"));
    expect(y("O1")).toBeLessThan(y("C1"));
    expect(y("C1")).toBeLessThan(y("V1"));
    expect(y("V1")).toBeLessThan(y("A:x"));
  });
  it("short titles prefer title, then claim", () => {
    expect(shortTitle({ id: "X", kind: "discussion", title: "t", claim: "c" })).toBe("t");
    expect(shortTitle({ id: "X", kind: "motivation", claim: "a ".repeat(40) }, 10)).toMatch(/…$/);
  });
});
