/**
 * Argument file -> layered canvas specs (pure). This is where the domain lives: what the six kinds look like, which colour
 * and line style each edge role gets, which edges are on a cycle and which cards carry a mark. Figures are never nodes: a
 * figure is shown inside the card that cites it, so the canvas holds cards only. The renderer sees only colours, dashes and
 * badges.
 */
import type { SharedArgument, SharedArgumentFile, SharedArgumentKind, SharedEdge, SharedEdgeRole } from "@argelanderspace/contracts";
import type { LayeredEdgeSpec, LayeredNodeSpec } from "../graph/LayeredGraphCanvas";
import { ROLES, edgeKey } from "./model";

export const ARGUMENT_ROLES: readonly SharedEdgeRole[] = ROLES;

/** Colour tokens live in argelander.css (`--ag-*`). */
export const KIND_COLOR: Record<SharedArgumentKind, string> = {
  native: "var(--ag-native)",
  intro: "var(--ag-intro)",
  method: "var(--ag-method)",
  result: "var(--ag-result)",
  discussion: "var(--ag-discussion)",
  end: "var(--ag-end)",
};
export const KIND_GLYPH: Record<SharedArgumentKind, string> = { native: "N", intro: "I", method: "M", result: "R", discussion: "D", end: "E" };
export const ROLE_COLOR: Record<SharedEdgeRole, string> = {
  grounds: "var(--ag-grounds)",
  warrant: "var(--ag-warrant)",
  backing: "var(--ag-backing)",
  rebuttal: "var(--ag-rebuttal)",
};
const CYCLE_COLOR = "var(--danger)";
const MARK_COLOR = "var(--warn)";
const MARK_TEXT_COLOR = "var(--ag-mark-fg)";
const DRAFT_COLOR = "var(--accent)";
const OUTLINE_COLOR = "var(--text-dim)";

/** The edge keys inside a cycle: both ends in one strongly connected component of two or more cards. */
export function cycleEdgeKeys(file: Pick<SharedArgumentFile, "arguments" | "edges">): Set<string> {
  const ids = new Set(file.arguments.map((a) => a.id));
  const out = new Map<string, string[]>(file.arguments.map((a) => [a.id, []]));
  for (const e of file.edges) if (ids.has(e.from) && ids.has(e.to)) out.get(e.from)!.push(e.to);
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const component = new Map<string, number>();
  const sizes: number[] = [];
  let counter = 0;
  const visit = (v: string) => {
    index.set(v, counter);
    low.set(v, counter);
    counter++;
    stack.push(v);
    onStack.add(v);
    for (const w of out.get(v) ?? []) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) === index.get(v)) {
      const id = sizes.length;
      let size = 0;
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        component.set(w, id);
        size++;
      } while (w !== v);
      sizes.push(size);
    }
  };
  for (const a of file.arguments) if (!index.has(a.id)) visit(a.id);
  return new Set(file.edges.filter((e) => component.has(e.from) && component.get(e.from) === component.get(e.to) && sizes[component.get(e.from)!]! > 1).map(edgeKey));
}

export interface ArgumentCanvasText {
  roleName: (role: SharedEdgeRole) => string;
  kindName: (kind: SharedArgumentKind) => string;
  /** Names the finding mark ("has check findings"); also part of the accessible name of a flagged card. */
  findingMark: string;
  /** Names the draft mark ("unsaved draft"). */
  draftMark: string;
  /** Names the outline mark for a card listed by `n` entries of a Version's outline (ticket 15); absent: no outline marks. */
  outlineMark?: (entries: readonly string[]) => string;
}

export interface ArgumentCanvasMarks {
  /** How many findings (check, and kind against graph) name each card. */
  findings: ReadonlyMap<string, number>;
  /** The cards that have an unsaved draft. */
  drafts: ReadonlySet<string>;
  /** How many entries of the shown Version's outline list each card (a Paper only; absent: none shown). */
  outline?: ReadonlyMap<string, readonly string[]>;
}

export function buildArgumentCanvas(
  file: Pick<SharedArgumentFile, "arguments" | "edges">,
  marks: ArgumentCanvasMarks,
  text: ArgumentCanvasText,
  /** Edge keys whose role label stays on even when the edge is not lit. */
  labelled: ReadonlySet<string> = new Set()
): { nodes: LayeredNodeSpec[]; edges: LayeredEdgeSpec[] } {
  const onCycle = cycleEdgeKeys(file);
  const nodes = file.arguments.map((a: SharedArgument): LayeredNodeSpec => {
    const drafted = marks.drafts.has(a.id);
    const flagged = (marks.findings.get(a.id) ?? 0) > 0;
    const listedBy = text.outlineMark ? (marks.outline?.get(a.id) ?? []) : [];
    const listed = listedBy.length;
    return {
      id: a.id,
      label: a.title,
      // kind, rank and the marks are said in words too, not only by colour and badge
      name: [a.title, text.kindName(a.kind), ...(a.rank ? [a.rank] : []), ...(drafted ? [text.draftMark] : []), ...(flagged ? [text.findingMark] : []), ...(listed > 0 && text.outlineMark ? [text.outlineMark(listedBy)] : [])].join(", "),
      color: KIND_COLOR[a.kind],
      ringed: a.kind === "end",
      // Natives sit on the bottom row; an End is where its own chain closes, so it is not pinned to the top
      pin: a.kind === "native" ? "first" : undefined,
      mark: drafted ? { text: "✎", label: text.draftMark, color: DRAFT_COLOR, textColor: "var(--bg-deep)" } : flagged ? { text: "!", label: text.findingMark, color: MARK_COLOR, textColor: MARK_TEXT_COLOR } : undefined,
      ...(listed > 0 && text.outlineMark ? { secondaryMark: { text: "¶", label: text.outlineMark(listedBy), color: OUTLINE_COLOR, textColor: "var(--bg-deep)" } } : {}),
    };
  });
  const edges = file.edges.map((e: SharedEdge): LayeredEdgeSpec => {
    const id = edgeKey(e);
    const cyc = onCycle.has(id);
    return {
      id,
      from: e.from,
      to: e.to,
      color: cyc ? CYCLE_COLOR : ROLE_COLOR[e.role],
      restingColor: cyc ? CYCLE_COLOR : undefined,
      dash: e.role === "backing" ? "dashed" : e.role === "rebuttal" ? "dotted" : undefined,
      label: text.roleName(e.role),
      showLabel: labelled.has(id),
      labelColor: cyc || e.role === "rebuttal" ? CYCLE_COLOR : undefined,
      heavy: cyc,
      tag: e.role,
    };
  });
  return { nodes, edges };
}
