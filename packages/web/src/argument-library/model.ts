/**
 * The argument library mode's pure part (sci-skills-alignment ticket 09): what the page shows of a read, how a member
 * stands, and the three canvases (paper overview, one paper opened, every card) as layered-canvas specs. Nothing here
 * fetches or renders; the page owns that.
 */
import type {
  ArgumentLibraryGraphResult,
  ArgumentLibraryPage,
  ArgumentLibraryReadResult,
  LibraryGraphCard,
  LibraryMember,
  StaleReason,
} from "@argelanderspace/contracts";
import type { LayeredEdgeSpec, LayeredNodeSpec } from "../graph/LayeredGraphCanvas";
import { KIND_COLOR, ROLE_COLOR } from "../argument/canvasModel";

export type ReadOk = Extract<ArgumentLibraryReadResult, { ok: true }>;
export type GraphOk = Extract<ArgumentLibraryGraphResult, { state: "ok" }>;

/** The two ways the canvas shows the library: papers first (a paper opens into its cards), or every card at once. */
export type LibraryView = "overview" | "panorama";
/** The default is this one constant (spec, prototype item 7): change it, not the code. */
export const DEFAULT_LIBRARY_VIEW: LibraryView = "overview";

type T = (key: string, options?: Record<string, unknown>) => string;
/** The words for a card's kind and for an edge's role (the argument view's own); a name this build does not know is shown as it is. */
export const kindNameOf = (t: T, kind: string): string => (["native", "intro", "method", "result", "discussion", "end"].includes(kind) ? t(`argument.view.kind.${kind}`) : kind);
export const roleNameOf = (t: T, role: string): string => (["grounds", "warrant", "backing", "rebuttal"].includes(role) ? t(`argument.canvas.role${role[0]!.toUpperCase()}${role.slice(1)}`) : role);

/** A card id is `<key>:<card id>`; the key is everything before the first colon (a key never holds one). */
export const keyOfCard = (id: string): string => id.slice(0, Math.max(0, id.indexOf(":")));
export const localCardId = (id: string): string => id.slice(id.indexOf(":") + 1);

/** How one member stands against `library.json`: what the page says in words next to the member. */
export type MemberStanding =
  | { kind: "in" }
  | { kind: "not_rebuilt" }
  | { kind: "left_out"; reason: "upstream_key_rule" | "check_failed" | "check_unavailable" | "dir_outside_library" | "not_regular_file" | "too_large"; lines: string[] }
  /** No usable `library.json`: whether the member is in it is not known. */
  | { kind: "no_library" }
  /** A `library.json` of a version this build does not know is not read, so whether the member is in it is not known either. */
  | { kind: "unknown_version" };

export function standingOf(m: LibraryMember, library?: ReadOk["library"]): MemberStanding {
  // a reason the check gave stands whether or not library.json can be read: the check does not look at it
  if (m.leftOut && m.leftOut.reason !== "not_rebuilt") {
    return m.leftOut.reason === "check_failed"
      ? { kind: "left_out", reason: "check_failed", lines: m.leftOut.problems }
      : { kind: "left_out", reason: m.leftOut.reason, lines: [m.leftOut.detail] };
  }
  // no readable library.json: whether the member is in it is not known (not "not yet", not "built before it joined")
  if (m.inLibrary === null) return library?.state === "unknown" && library.problem === "unknown_version" ? { kind: "unknown_version" } : { kind: "no_library" };
  if (m.inLibrary === true) return { kind: "in" };
  // not in library.json, the check passed (or no reason was given): it was made before this member joined
  return { kind: "not_rebuilt" };
}

/** Stale reasons grouped for the sentence under the banner (a member can have several parts changed). */
export function staleSummary(reasons: readonly StaleReason[]): { keys: string[]; linksChanged: boolean; removed: string[]; missing: string[] } {
  const keys = new Set<string>();
  const removed: string[] = [];
  const missing: string[] = [];
  let linksChanged = false;
  for (const r of reasons) {
    if (r.kind === "member_changed") keys.add(r.key);
    else if (r.kind === "member_removed") removed.push(r.key);
    else if (r.kind === "member_missing") missing.push(r.key);
    else linksChanged = true;
  }
  return { keys: [...keys], linksChanged, removed, missing };
}

/** How `library.json` reads, as one word the Copilot page and the header both use. */
export function libraryWord(read: ReadOk | null): string {
  if (!read) return "loading";
  return read.library.state;
}

/** A name from a file, cut at `max` characters; `cut` says it was. */
export function cutText(text: string, max: number): { text: string; cut: boolean } {
  return text.length <= max ? { text, cut: false } : { text: text.slice(0, max), cut: true };
}

/**
 * What the Library page tells the Copilot (small: no card text, ids cut and marked). A number the page could not read is
 * `null`, never 0; after a refresh that failed the fields are the last read's and `refreshFailed` says so; the states never
 * contradict the phase (`failed` only when nothing was ever read).
 */
export function libraryPage(input: {
  phase: ArgumentLibraryPage["phase"];
  view: LibraryView;
  read: ReadOk | null;
  /** The latest refresh failed (what is held is from before it). */
  refreshFailed: boolean;
  /** Audit Notes as `auditNotesOf(graph)` counts them; null when `library.json` is not drawn. */
  auditNotes: number | null;
  openMember: string | null;
  selectedCard: string | null;
}): ArgumentLibraryPage {
  const { read } = input;
  const member = input.openMember === null ? null : cutText(input.openMember, 200);
  const card = input.selectedCard === null ? null : cutText(input.selectedCard, 600);
  const listKnown = read !== null && read.linkList.state !== "invalid";
  return {
    phase: input.phase,
    ...(input.phase === "ready" && input.refreshFailed ? { refreshFailed: true } : {}),
    mode: input.view,
    members: listKnown ? read.members.length : null,
    linkListState: read ? (read.linkList.state === "invalid" ? `invalid:${read.linkList.reason}` : read.linkList.state) : input.phase === "failed" ? "failed" : "loading",
    libraryState: read ? libraryWord(read) : input.phase === "failed" ? "failed" : "loading",
    leftOut: listKnown ? read.members.filter((m) => m.leftOut !== undefined && m.leftOut.reason !== "not_rebuilt").length : null,
    auditNotes: input.auditNotes,
    openMember: member === null ? null : { key: member.text, ...(member.cut ? { cut: true } : {}) },
    selectedCard: card === null ? null : { id: card.text, ...(card.cut ? { cut: true } : {}) },
  };
}

// ---- the canvases ------------------------------------------------------------------------------------------ //

export const CROSS_COLOR = "var(--ag-cross)";
const MEMBER_COLOR = "var(--accent)";
const WARN = "var(--warn)";
const WARN_TEXT = "var(--ag-mark-fg)";

export interface CanvasText {
  roleName: (role: string) => string;
  kindName: (kind: string) => string;
  auditMark: string;
  links: (n: number) => string;
  cards: (n: number) => string;
}

const colorOfKind = (kind: string): string => (KIND_COLOR as Record<string, string>)[kind] ?? "var(--ag-normal)";
const colorOfRole = (role: string): string => (ROLE_COLOR as Record<string, string>)[role] ?? "var(--ag-grounds)";

/** Which cards carry at least one Audit Note, by paper. */
export function auditedPapers(graph: GraphOk): Set<string> {
  return new Set(graph.cards.filter((c) => c.audit.length > 0).map((c) => c.paper));
}

/**
 * The overview: one node per paper, one edge per ordered pair of papers a link joins, labelled with how many links. The
 * connections are the "link across papers" of the legend: that colour at rest and when lit, that thickness (`heavy`).
 */
export function buildOverview(graph: GraphOk, text: CanvasText): { nodes: LayeredNodeSpec[]; edges: LayeredEdgeSpec[] } {
  const audited = auditedPapers(graph);
  const count = new Map<string, number>();
  if (graph.tooLarge) {
    for (const l of graph.tooLarge.links) count.set(`${l.from}\u0000${l.to}`, l.count);
  } else {
    for (const e of graph.edges)
      if (e.cross) {
        const k = `${keyOfCard(e.from)}\u0000${keyOfCard(e.to)}`;
        count.set(k, (count.get(k) ?? 0) + 1);
      }
  }
  const perPaper = new Map<string, number>();
  for (const c of graph.cards) perPaper.set(c.paper, (perPaper.get(c.paper) ?? 0) + 1);
  const known = new Set(graph.papers.map((p) => p.key));
  const nodes = graph.papers.map(
    (p): LayeredNodeSpec => ({
      id: p.key,
      label: p.label,
      name: graph.tooLarge ? p.label : [p.label, text.cards(perPaper.get(p.key) ?? 0), ...(audited.has(p.key) ? [text.auditMark] : [])].join(", "),
      color: MEMBER_COLOR,
      ringed: false,
      mark: audited.has(p.key) ? { text: "!", label: text.auditMark, color: WARN, textColor: WARN_TEXT } : undefined,
    })
  );
  const edges: LayeredEdgeSpec[] = [];
  for (const [k, n] of count) {
    const [from, to] = k.split("\u0000") as [string, string];
    if (!known.has(from) || !known.has(to)) continue;
    edges.push({ id: `${from}>${to}`, from, to, color: CROSS_COLOR, restingColor: CROSS_COLOR, label: text.links(n), showLabel: true, heavy: true, tag: "cross" });
  }
  return { nodes, edges };
}

function cardNode(c: LibraryGraphCard, paperLabel: Map<string, string>, text: CanvasText, ghost: boolean): LayeredNodeSpec {
  const flagged = c.audit.length > 0;
  return {
    id: c.id,
    label: ghost ? `${paperLabel.get(c.paper) ?? c.paper}: ${c.title}` : c.title,
    name: [c.title, paperLabel.get(c.paper) ?? c.paper, text.kindName(c.kind), ...(c.rank ? [c.rank] : []), ...(flagged ? [text.auditMark] : [])].join(", "),
    color: colorOfKind(c.kind),
    ringed: c.kind === "end",
    pin: c.kind === "native" ? "first" : undefined,
    mark: flagged ? { text: "!", label: text.auditMark, color: WARN, textColor: WARN_TEXT } : undefined,
  };
}

function edgeSpec(e: GraphOk["edges"][number], text: CanvasText): LayeredEdgeSpec {
  return {
    id: `${e.from}>${e.to}:${e.role}`,
    from: e.from,
    to: e.to,
    // a link across papers is told from an edge inside one by thickness and colour, and named on the edge
    color: e.cross ? CROSS_COLOR : colorOfRole(e.role),
    restingColor: e.cross ? CROSS_COLOR : undefined,
    dash: e.role === "backing" ? "dashed" : e.role === "rebuttal" ? "dotted" : undefined,
    label: e.cross ? `${text.roleName(e.role)} · ${"↔"}` : text.roleName(e.role),
    showLabel: false,
    heavy: e.cross,
    tag: e.cross ? "cross" : e.role,
  };
}

/** Every card of the library and every edge. */
export function buildPanorama(graph: GraphOk, text: CanvasText): { nodes: LayeredNodeSpec[]; edges: LayeredEdgeSpec[] } {
  const label = new Map(graph.papers.map((p) => [p.key, p.label]));
  const ids = new Set(graph.cards.map((c) => c.id));
  return {
    nodes: graph.cards.map((c) => cardNode(c, label, text, false)),
    edges: graph.edges.filter((e) => ids.has(e.from) && ids.has(e.to)).map((e) => edgeSpec(e, text)),
  };
}

/** One paper opened: its cards, and the cards of other papers that a link joins to them (their paper named in the label). */
export function buildDrill(graph: GraphOk, key: string, text: CanvasText): { nodes: LayeredNodeSpec[]; edges: LayeredEdgeSpec[] } {
  const label = new Map(graph.papers.map((p) => [p.key, p.label]));
  const own = new Set(graph.cards.filter((c) => c.paper === key).map((c) => c.id));
  const shown = new Set(own);
  for (const e of graph.edges)
    if (e.cross) {
      if (own.has(e.from)) shown.add(e.to);
      if (own.has(e.to)) shown.add(e.from);
    }
  const cards = graph.cards.filter((c) => shown.has(c.id));
  const ids = new Set(cards.map((c) => c.id));
  return {
    nodes: cards.map((c) => cardNode(c, label, text, !own.has(c.id))),
    // inside the paper every edge; across, only the links that touch it
    edges: graph.edges.filter((e) => ids.has(e.from) && ids.has(e.to) && (own.has(e.from) || own.has(e.to))).map((e) => edgeSpec(e, text)),
  };
}

/** What a card stands on and what stands on it, one step each way, with whether the step crosses a paper boundary. */
export function neighboursOf(graph: GraphOk, id: string): { standsOn: { id: string; role: string; cross: boolean }[]; usedBy: { id: string; role: string; cross: boolean }[] } {
  const known = new Set(graph.cards.map((c) => c.id));
  return {
    standsOn: graph.edges.filter((e) => e.to === id && known.has(e.from)).map((e) => ({ id: e.from, role: e.role, cross: e.cross })),
    usedBy: graph.edges.filter((e) => e.from === id && known.has(e.to)).map((e) => ({ id: e.to, role: e.role, cross: e.cross })),
  };
}

/**
 * Audit Notes of the library as the page counts and lists them. `library.json` keeps a note only as text on the cards it
 * names, so the identity of a note is rebuilt from where it came from and which cards carry it, never from the words alone:
 *  - a note of the link list (`linkNotes`: `links.json`'s `notes`, each naming one card) is `across` and is one note per
 *    (card, words) the list has;
 *  - a loop across papers (`library.mjs` writes "Circular dependency across papers, through: ...", naming every card of the
 *    loop) is `across` and one note;
 *  - any other text is a paper's own (its `reading.json`): `within`, one note per (paper, words) naming the cards of that
 *    paper that carry it. Two papers that wrote the same sentence are two notes. (A paper that wrote the same words as two
 *    separate notes cannot be told from one note naming both cards: `library.json` does not keep the boundary.)
 * With `linkNotes` null (the link list is not there, cannot be read, or has changed since `library.json` was built) a note on
 * one paper may come from it or from the paper: its source is not known (`across: null`). Only `library.json`'s cards are
 * counted, so the number is `null` where they are not drawn.
 */
export interface AuditNote {
  note: string;
  cards: string[];
  across: boolean | null;
}
const LOOP_NOTE = /^Circular dependency across papers, through:/;
export function auditNotesOf(graph: GraphOk, linkNotes: readonly { paper: string; card: string; note: string }[] | null = []): AuditNote[] {
  const fromList = new Set((linkNotes ?? []).map((n) => `${n.paper}:${n.card}\u0000${n.note.trim()}`));
  const notes = new Map<string, AuditNote>();
  for (const c of graph.cards)
    for (const text of new Set(c.audit)) {
      let id: string;
      let across: boolean | null;
      if (LOOP_NOTE.test(text)) [id, across] = [`loop\u0000${text}`, true];
      else if (linkNotes !== null && fromList.has(`${c.id}\u0000${text.trim()}`)) [id, across] = [`list\u0000${c.id}\u0000${text}`, true];
      else [id, across] = [`paper\u0000${c.paper}\u0000${text}`, linkNotes === null ? null : false];
      const have = notes.get(id);
      if (have) have.cards.push(c.id);
      else notes.set(id, { note: text, cards: [c.id], across });
    }
  return [...notes.values()];
}

/** What the page can say of the Audit Notes: the list, or that they are not available (library.json not drawn, or too large). */
export const auditAvailable = (graph: GraphOk | null): graph is GraphOk => graph !== null && graph.tooLarge === undefined;
