/**
 * Source strings resolved against a Doc IR (ADR 0017, spec Q10): the writings sci-skills uses, panel letters and
 * parentheses, the first place of several, and everything that must come back empty.
 */

import { describe, expect, it } from "vitest";
import { parseArgumentSourceText, resolveArgumentSource } from "../src/argument-source.js";
import type { DocIr, IrBlock, IrSection } from "../src/doc-ir.js";

const para = (id: string): IrBlock => ({ id, type: "paragraph", segments: [] });
const section = (id: string, over: Partial<IrSection> = {}): IrSection => ({
  id,
  level: 1,
  blocks: [],
  children: [],
  ...over,
});

const ir = (sections: IrSection[]): DocIr => ({
  docId: "d",
  sections,
  refsManifest: [],
  bib: [],
  citationsByBlock: {},
});

const doc = ir([
  section("sec-1", { number: "1", heading: "Introduction", blocks: [para("p-1")] }),
  section("sec-3", {
    number: "3",
    heading: "Method",
    blocks: [
      { id: "fig-1", type: "figure", number: "1" },
      { id: "eq-1", type: "equation", number: "1", latex: "a" },
    ],
    children: [
      section("sec-3-2", {
        level: 2,
        number: "3.2",
        heading: "Setup",
        blocks: [
          { id: "fig-4", type: "figure", number: "4" },
          { id: "tab-2", type: "table", number: "2" },
          { id: "eq-7", type: "equation", number: "7", latex: "x" },
          { id: "eq-7a", type: "equation", number: "7a", latex: "x" },
          { id: "eq-a3", type: "equation", number: "A3", latex: "x" },
          { id: "fig-s3", type: "figure", number: "S3" },
          { id: "tab-ii", type: "table", number: "II" },
        ],
      }),
    ],
  }),
  section("sec-app-a", { heading: "Appendix A: Derivations" }),
  section("sec-b", { number: "B", heading: "Extra" }),
]);

const target = (text: string) => resolveArgumentSource(text, doc)?.anchor ?? null;

describe("parseArgumentSourceText", () => {
  it("reads the kind and the number as printed", () => {
    expect(parseArgumentSourceText("Sect. 3.2")).toEqual({ kind: "section", number: "3.2" });
    expect(parseArgumentSourceText("Fig. 4")).toEqual({ kind: "figure", number: "4" });
    expect(parseArgumentSourceText("Eq. (7)")).toEqual({ kind: "equation", number: "7" });
    expect(parseArgumentSourceText("Table 2")).toEqual({ kind: "table", number: "2" });
  });

  it("returns null for text that names no place", () => {
    for (const text of [
      "",
      "   ",
      "f-widths",
      "r-width",
      "figures/r1-v1/c2_width.png",
      "tail-treatment-compare/round-1:C2",
      "lee2024:r-width",
      "the abstract",
      "Sect.",
      "Fig. x",
      "Figure",
      "Sections",
      "§",
    ]) {
      expect(parseArgumentSourceText(text)).toBeNull();
    }
  });
});

describe("resolveArgumentSource", () => {
  it("sections, in each common writing", () => {
    for (const t of [
      "Sect. 3.2",
      "Sec. 3.2",
      "Section 3.2",
      "sect 3.2",
      "§3.2",
      "§ 3.2",
      "Sect. 3.2.",
      "Sect. 3.2, p. 5",
      "Sects. 3.2 and 3",
    ]) {
      expect(target(t)).toBe("sec-3-2");
    }
    expect(target("Section 3")).toBe("sec-3");
  });

  it("appendices, by number and by heading", () => {
    expect(target("Appendix A")).toBe("sec-app-a");
    expect(target("App. A")).toBe("sec-app-a");
    expect(target("Sect. A")).toBe("sec-app-a");
    expect(target("Appendix B")).toBe("sec-b");
  });

  it("figures, with panel letters ignored and with letter numbers kept", () => {
    for (const t of [
      "Fig. 4",
      "Figure 4",
      "Fig 4",
      "Fig. 4a",
      "Fig. 4(b)",
      "Figs. 4 and 5",
      "Fig. (4)",
      "FIG. 4",
    ]) {
      expect(target(t)).toBe("fig-4");
    }
    expect(target("Fig. 1")).toBe("fig-1");
    expect(target("Fig. S3")).toBe("fig-s3");
  });

  it("tables, arabic and roman", () => {
    expect(target("Table 2")).toBe("tab-2");
    expect(target("Tab. 2")).toBe("tab-2");
    expect(target("Table II")).toBe("tab-ii");
  });

  it("equations, with or without parentheses, letters and panel suffixes", () => {
    for (const t of ["Eq. (7)", "Eq. 7", "Eq.(7)", "Equation (7)", "Eqs. (7)-(9)", "eq. (7)"]) {
      expect(target(t)).toBe("eq-7");
    }
    expect(target("Eq. (7a)")).toBe("eq-7a");
    expect(target("Eq. (7b)")).toBe("eq-7"); // no 7b: the base number
    expect(target("Eq. (A3)")).toBe("eq-a3");
    expect(target("Eq. (A.3)")).toBe("eq-a3");
    expect(target("Eq. (1)")).toBe("eq-1");
  });

  it("takes the first place when several are named", () => {
    expect(target("Sect. 3.2; Fig. 4")).toBe("sec-3-2");
    expect(target("Fig. 4, Table 2")).toBe("fig-4");
  });

  it("the same number of another kind does not match", () => {
    expect(target("Table 1")).toBeNull();
    expect(resolveArgumentSource("Fig. 1", doc)?.kind).toBe("figure");
    expect(resolveArgumentSource("Eq. (1)", doc)?.kind).toBe("equation");
  });

  it("is empty when the Doc has no such place, no numbering, or the text names none", () => {
    expect(target("Fig. 99")).toBeNull();
    expect(target("Sect. 9")).toBeNull();
    expect(target("Eq. (100)")).toBeNull();
    expect(target("Table 7")).toBeNull();
    expect(target("f-widths")).toBeNull();
    expect(target("")).toBeNull();
    const unnumbered = ir([
      section("s", {
        blocks: [
          { id: "f", type: "figure" },
          { id: "e", type: "equation", latex: "x" },
        ],
      }),
    ]);
    expect(resolveArgumentSource("Fig. 1", unnumbered)).toBeNull();
    expect(resolveArgumentSource("Eq. (1)", unnumbered)).toBeNull();
    expect(resolveArgumentSource("Sect. 1", ir([]))).toBeNull();
  });

  it("reports the number the Doc prints and the kind", () => {
    expect(resolveArgumentSource("Fig. 4a", doc)).toEqual({
      kind: "figure",
      anchor: "fig-4",
      number: "4",
    });
  });

  it("in a Doc that numbers twice, the first in reading order wins", () => {
    const twice = ir([
      section("a", { number: "1", blocks: [{ id: "f-first", type: "figure", number: "1" }] }),
      section("b", { number: "2", blocks: [{ id: "f-second", type: "figure", number: "1" }] }),
    ]);
    expect(resolveArgumentSource("Fig. 1", twice)?.anchor).toBe("f-first");
  });
});
