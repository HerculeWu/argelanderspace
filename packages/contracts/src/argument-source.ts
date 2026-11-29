/**
 * Resolving a Source string to a jump target (ADR 0017, spec Q10). The shared argument file keeps a place in the
 * paper as plain text (`Sect. 3.2`, `Fig. 4`, `Eq. (7)`, `Table 2`); the jump is worked out when it is shown, against
 * the Work's main Doc, and never saved. Resolution is a best effort: text that names no place, a number the Doc does
 * not have, a Doc without numbering (most PDF Docs) all give `null`, and the page then shows the text alone.
 *
 * Pure: a string and a Doc IR in, a target or `null` out. Only the first place named in the string is looked up
 * (`Figs. 4 and 5` → Fig. 4; `Sect. 3.2; Fig. 4` → Sect. 3.2); a panel letter (`Fig. 4a`, `Fig. 4(b)`) is ignored
 * unless the Doc numbers the float with it.
 */

import type { DocIr, IrBlock, IrSection } from "./doc-ir.js";

export type ArgumentSourceKind = "section" | "figure" | "table" | "equation";

/** A place named in a Source string, as printed (number kept as written, e.g. `3.2`, `4a`, `A3`). */
export interface ArgumentSourceReference {
  kind: ArgumentSourceKind;
  number: string;
}

/** Where a Source jumps to: the Doc's own structural id, as `Workspace.openDoc(docId, anchor)` takes it. */
export interface ArgumentSourceJump {
  kind: ArgumentSourceKind;
  /** The IR id of the section or block. */
  anchor: string;
  /** The number the Doc prints for it. */
  number: string;
}

// ---- Parsing the text ----------------------------------------------------------------------- //

/** `3`, `3.2`, `A3`, `A.3`, `S3`, `7a`: an optional capital, digits with optional `.digits`, an optional panel letter. */
const NUMBER = /^(?:[A-Z]\.?)?\d+(?:\.\d+)*[a-z]?(?![A-Za-z0-9])/;
/** Appendix letters: `A`, `B.1`. */
const LETTER_NUMBER = /^[A-Z](?:\.\d+)*(?![A-Za-z0-9])/;
/** Roman numerals, for tables only (`Table II`). */
const ROMAN = /^[IVX]+(?![A-Za-z0-9])/;

interface Prefix {
  kind: ArgumentSourceKind;
  pattern: RegExp;
  tokens: RegExp[];
}

const PREFIXES: Prefix[] = [
  {
    kind: "section",
    pattern: /^\s*(?:sections?|sects?|secs?)\.?\s*/i,
    tokens: [NUMBER, LETTER_NUMBER],
  },
  { kind: "section", pattern: /^\s*§§?\s*/, tokens: [NUMBER, LETTER_NUMBER] },
  { kind: "section", pattern: /^\s*(?:appendix|appendices|app)\.?\s*/i, tokens: [LETTER_NUMBER] },
  { kind: "figure", pattern: /^\s*(?:figures?|figs?)\.?\s*\(?/i, tokens: [NUMBER] },
  { kind: "table", pattern: /^\s*(?:tables?|tabs?)\.?\s*/i, tokens: [NUMBER, ROMAN] },
  { kind: "equation", pattern: /^\s*(?:equations?|eqs?)\.?\s*\(?/i, tokens: [NUMBER] },
];

/** The first place a Source string names, or `null` when it names none. */
export function parseArgumentSourceText(text: string): ArgumentSourceReference | null {
  for (const { kind, pattern, tokens } of PREFIXES) {
    const head = pattern.exec(text);
    if (head === null) continue;
    const rest = text.slice(head[0].length);
    for (const token of tokens) {
      const found = token.exec(rest);
      if (found !== null) return { kind, number: found[0] };
    }
  }
  return null;
}

// ---- Matching against the Doc ----------------------------------------------------------------- //

/** Compare numbers loosely: case, `(7)` against `7`, `A.3` against `A3`, a trailing dot. */
function normalizeNumber(n: string): string {
  return n
    .toLowerCase()
    .replace(/[()\s]/g, "")
    .replace(/\.+$/, "")
    .replace(/^([a-z])\./, "$1");
}

/** The exact number first; then without a trailing panel letter (`4a` → `4`). */
function candidates(n: string): string[] {
  const full = normalizeNumber(n);
  const base = full.replace(/(?<=\d)[a-z]$/, "");
  return base === full ? [full] : [full, base];
}

interface Landmark {
  kind: ArgumentSourceKind;
  id: string;
  /** As the Doc prints it. */
  number: string;
  /** Normalized for comparison. */
  key: string;
}

function* sectionLandmarks(sections: IrSection[]): Generator<Landmark> {
  for (const section of sections) {
    if (section.number !== undefined && section.number !== "") {
      yield {
        kind: "section",
        id: section.id,
        number: section.number,
        key: normalizeNumber(section.number),
      };
    } else {
      // An appendix is often unnumbered and only headed `Appendix A`.
      const appendix = /^appendix\s+([A-Z])(?![A-Za-z0-9])/i.exec(section.heading ?? "");
      if (appendix?.[1] !== undefined) {
        yield {
          kind: "section",
          id: section.id,
          number: appendix[1],
          key: normalizeNumber(appendix[1]),
        };
      }
    }
    for (const block of section.blocks) {
      const landmark = blockLandmark(block);
      if (landmark !== null) yield landmark;
    }
    yield* sectionLandmarks(section.children);
  }
}

function blockLandmark(block: IrBlock): Landmark | null {
  if (block.type !== "figure" && block.type !== "table" && block.type !== "equation") return null;
  if (block.number === undefined || block.number === "") return null;
  return {
    kind: block.type,
    id: block.id,
    number: block.number,
    key: normalizeNumber(block.number),
  };
}

/**
 * The jump target of a Source string in `ir`, or `null`. A Doc is walked in reading order and the first landmark of
 * the named kind with that number wins.
 */
export function resolveArgumentSource(text: string, ir: DocIr): ArgumentSourceJump | null {
  const reference = parseArgumentSourceText(text);
  if (reference === null) return null;
  const wanted = candidates(reference.number);
  const landmarks = [...sectionLandmarks(ir.sections)].filter((l) => l.kind === reference.kind);
  for (const key of wanted) {
    const hit = landmarks.find((l) => l.key === key);
    if (hit !== undefined) return { kind: hit.kind, anchor: hit.id, number: hit.number };
  }
  return null;
}
