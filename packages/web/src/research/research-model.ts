/**
 * What the Research view derives from a read round (sci-skills-alignment ticket 12): the five layers of upstream's viewer,
 * how a card stands (its status in the record), which cards a selected one touches, the pointer paths a record names and the
 * canvas layout. Pure; the page holds no copy of the files (the files are the authority).
 */
import { isOpenGoText, looksLikePath, OPEN_GO_LIKE, type PointerPiece, pointerPieces } from "@argelanderspace/contracts";
import type {
  ConjectureProgress,
  ProgressRecord,
  ProposalCard,
  ProposalRound,
  VerificationProgress,
} from "@argelanderspace/contracts";

/**
 * The layers, bottom to top as upstream draws them (`proposal-output.md`, "Layout"): 0 library cards; 1 the proposal's own
 * arguments and the Verifications; 2 Conjectures; 3 outlook; 4 the goal.
 */
export const LAYERS = ["library", "own", "conjecture", "outlook", "goal"] as const;
export type Layer = (typeof LAYERS)[number];

export const GOAL_ID = "goal";

export function layerOf(card: ProposalCard): Layer {
  switch (card.kind) {
    case "library":
      return "library";
    case "conjecture":
      return "conjecture";
    case "outlook":
      return "outlook";
    default:
      return "own";
  }
}

/** The cards of each layer, in the file's order. */
export function cardsByLayer(round: ProposalRound): Record<Layer, ProposalCard[]> {
  const out: Record<Layer, ProposalCard[]> = { library: [], own: [], conjecture: [], outlook: [], goal: [] };
  for (const card of round.cards) out[layerOf(card)].push(card);
  return out;
}

export const str = (value: unknown): string => (typeof value === "string" ? value : "");
export const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

/** A card's short title: its `title`, else the start of its claim, summary, design or text. */
export function shortTitle(card: ProposalCard, max = 44): string {
  const raw = str(card.title) || str(card.claim) || str(card.summary) || str(card.design) || str(card.text) || card.id;
  const flat = raw.replace(/\s+/g, " ").replace(/[`*]/g, "").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/** How a card stands in the record: a Verification's or a Conjecture's status, or none (no record, or another kind). */
export type Standing =
  | { kind: "verification"; progress: VerificationProgress }
  | { kind: "conjecture"; progress: ConjectureProgress }
  | { kind: "none" };

export function standingOf(card: ProposalCard, record: ProgressRecord | null): Standing {
  if (!record) return { kind: "none" };
  if (card.kind === "verification") {
    const progress = record.verifications.find((v) => v.id === card.id);
    return progress ? { kind: "verification", progress } : { kind: "none" };
  }
  if (card.kind === "conjecture") {
    const progress = record.conjectures.find((c) => c.id === card.id);
    return progress ? { kind: "conjecture", progress } : { kind: "none" };
  }
  return { kind: "none" };
}

/** The CSS tone of a status word (a class suffix), shared by the chips, the canvas nodes and the badges. */
export function toneOf(status: string | null): string {
  switch (status) {
    case "held":
    case "done":
      return "ok";
    case "failed":
      return "danger";
    case "result in":
    case "in progress":
      return "accent";
    case "waiting":
      return "warn";
    case "not done":
    case "dropped":
    case "not started":
    case "open":
      return "faint";
    default:
      return "none";
  }
}

/** The cards an edge joins to this one (either direction), for lighting the neighbourhood of a selection. */
export function neighbours(round: ProposalRound, id: string): Set<string> {
  const out = new Set<string>([id]);
  for (const edge of round.edges) {
    if (edge.from === id) out.add(edge.to);
    if (edge.to === id) out.add(edge.from);
  }
  return out;
}

/** Cards that hold a Conjecture's Grounds: the Verifications with a `grounds` edge into it. */
export function verificationsOf(round: ProposalRound, conjecture: string): string[] {
  return round.edges
    .filter((e) => e.to === conjecture && e.role === "grounds")
    .map((e) => e.from)
    .filter((id) => round.cards.some((c) => c.id === id && c.kind === "verification"));
}

/** The Conjectures a Verification feeds (a `grounds` edge out of it). */
export function conjecturesOf(round: ProposalRound, verification: string): string[] {
  return round.edges
    .filter((e) => e.from === verification && e.role === "grounds")
    .map((e) => e.to)
    .filter((id) => round.cards.some((c) => c.id === id && c.kind === "conjecture"));
}

// ---- pointers ---------------------------------------------------------------------------------------- //

export type Piece = PointerPiece;
/** A pointer or result line split into text and the project paths inside its backticks (contracts `pointerPieces`). */
export const pieces = pointerPieces;
export { looksLikePath };

/**
 * A text with the `<key>:<card>` references in its backticks that no longer resolve marked as such: the reference stays,
 * followed by the marker. Only the references in `dangling` are touched; everything else is text as written.
 */
export function refMarked(text: string, dangling: ReadonlySet<string>, mark: string): string {
  return text.replace(/`([^`]+)`/g, (whole, token: string) => (dangling.has(token) ? `${whole} (⚠ ${mark})` : whole));
}

// ---- the canvas ------------------------------------------------------------------------------------------ //

export const NODE_W = 150;
export const NODE_H = 46;
const GAP_X = 24;
const GAP_Y = 84;

export interface Placed {
  id: string;
  x: number;
  y: number;
}

/** Layers as rows, goal at the top, library at the bottom (upstream draws bottom to top); cards in file order. */
export function canvasLayout(round: ProposalRound): { nodes: Placed[]; width: number; height: number } {
  const rows: Layer[] = ["goal", "outlook", "conjecture", "own", "library"];
  const by = cardsByLayer(round);
  const ids: Record<Layer, string[]> = {
    library: by.library.map((c) => c.id),
    own: by.own.map((c) => c.id),
    conjecture: by.conjecture.map((c) => c.id),
    outlook: by.outlook.map((c) => c.id),
    goal: [GOAL_ID],
  };
  const widest = Math.max(1, ...rows.map((r) => ids[r].length));
  const width = widest * (NODE_W + GAP_X) - GAP_X;
  const nodes: Placed[] = [];
  rows.forEach((layer, row) => {
    const list = ids[layer];
    const rowWidth = list.length * (NODE_W + GAP_X) - GAP_X;
    const left = (width - rowWidth) / 2;
    list.forEach((id, i) => nodes.push({ id, x: left + i * (NODE_W + GAP_X), y: row * (NODE_H + GAP_Y) }));
  });
  return { nodes, width, height: rows.length * (NODE_H + GAP_Y) - GAP_Y };
}

/** Counts for the list and the round header. */
export function judgedCounts(record: ProgressRecord | null): { judged: number; total: number } | null {
  if (!record) return null;
  const judged = record.conjectures.filter((c) => ["held", "failed", "not done"].includes(c.status)).length;
  return { judged, total: record.conjectures.length };
}

/** A goal question without the trailing source marker upstream appends (`— *said by the user*`). */
export const plainQuestion = (value: unknown): string => str(value).replace(/\s*—\s*\*[^*]+\*\s*$/, "");

/** What the reader takes for the line an agent writes to ask for the go: an open item that begins with `go` and a separator (contracts `OPEN_GO_LIKE`, the rule core's waiting list uses). */
export const isOpenGo = (text: string): boolean => OPEN_GO_LIKE.test(text);

/** Exactly `go → open` (a note or path may follow): the line the go write replaces in place, so the go is what answers it. */
export const isOpenGoExact = (text: string): boolean => isOpenGoText(text);
