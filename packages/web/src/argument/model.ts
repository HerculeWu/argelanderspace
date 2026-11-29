/**
 * The argument view's pure rules over the shared-schema file (sci-skills-alignment ticket 06): layering, what a card's kind
 * says against what the graph says (Q29), the card form and the file a draft would make, and what the schema says about
 * that file. Nothing here touches the page, the network or React.
 *
 * Validation has one source: the file a draft would produce is put through the upstream validator
 * ({@link sharedArgumentProblems}), the same one the server runs before it writes. This module never restates the schema;
 * it only finds which card and which field a problem is about, and words the common ones in the page's language.
 */
import {
  CARD_ID_PREFIX,
  type SharedArgument,
  type SharedArgumentFile,
  type SharedArgumentKind,
  type SharedArgumentProblem,
  type SharedArgumentRank,
  type SharedEdge,
  type SharedEdgeRole,
  type SharedFigure,
  emptyArgumentFile,
  nextCardId,
  sharedArgumentProblems,
} from "@argelanderspace/contracts";
import { layeredLayout } from "../graph/layered/layout";
import { labelWidth } from "../graph/layered/text";

export const KINDS: readonly SharedArgumentKind[] = ["native", "intro", "method", "result", "discussion", "end"];
export const RANKS: readonly SharedArgumentRank[] = ["main", "secondary", "side"];
export const ROLES: readonly SharedEdgeRole[] = ["grounds", "warrant", "backing", "rebuttal"];
/** Toulmin element names stay in English in both languages (CONTEXT.md). */
export const ROLE_NAME: Record<SharedEdgeRole, string> = { grounds: "Grounds", warrant: "Warrant", backing: "Backing", rebuttal: "Rebuttal" };

/** The id an edge or a Ground's `source` uses for a card (`argument.json` cards and figures share one id space). */
export const edgeKey = (e: Pick<SharedEdge, "from" | "to" | "role">): string => JSON.stringify([e.from, e.to, e.role]);

// ---- layering ------------------------------------------------------------------------------------------------------ //

/**
 * The layer of every card (0 = bottom): Native cards on the bottom row, every other card at its longest chain from the
 * bottom, so an End sits where its own chain closes (above the cards it rests on), not on a shared top row. The canvas
 * runs the same layout, so a picker and the picture never disagree.
 */
export function cardLayers(file: Pick<SharedArgumentFile, "arguments" | "edges">): Record<string, number> {
  return layeredLayout({
    nodes: file.arguments.map((a) => ({ id: a.id, pin: a.kind === "native" ? ("first" as const) : undefined, labelWidth: labelWidth(a.title) })),
    edges: file.edges.map((e) => ({ id: edgeKey(e), from: e.from, to: e.to })),
  }).layerOf;
}

// ---- kind against graph ---------------------------------------------------------------------------------------------- //

/**
 * Where a card's kind and the graph disagree (Q29: End and Native are decided by the graph and recorded on the card's
 * kind; a disagreement is a check finding, never a refused save). Computed from the file alone, so it shows at once, before
 * (or without) the check script:
 *  - `unused_not_end`: no other card uses it (nothing is on the receiving end of its edges), yet its kind is not `end`: by
 *    the graph it is an End;
 *  - `native_fed`: its kind is `native` (support entirely from outside the paper) but other cards of the paper feed it.
 * (An End that another card uses cannot be written: the schema refuses an edge that starts at an End.)
 */
export type KindMismatch = { id: string; code: "unused_not_end" | "native_fed" };
export function kindMismatches(file: Pick<SharedArgumentFile, "arguments" | "edges">): KindMismatch[] {
  const used = new Set(file.edges.map((e) => e.from));
  const fed = new Set(file.edges.filter((e) => file.arguments.some((a) => a.id === e.from)).map((e) => e.to));
  const out: KindMismatch[] = [];
  for (const a of file.arguments) {
    if (a.kind !== "end" && !used.has(a.id)) out.push({ id: a.id, code: "unused_not_end" });
    if (a.kind === "native" && fed.has(a.id)) out.push({ id: a.id, code: "native_fed" });
  }
  return out;
}

/**
 * The kind-against-graph hints the check has not already said. The check's own lines cover two of the same cases (the script's
 * "nothing uses <card>" for an unused card, the workbench's "<card> is a native card, but other cards of the paper feed it"),
 * and one case must be counted once, in the chip and on the card's mark alike: a local hint is dropped when the check's
 * result names the card with that line.
 */
export function dedupeMismatches(mismatches: readonly KindMismatch[], findings: readonly { message: string; cards: readonly string[] }[]): KindMismatch[] {
  const said = (m: KindMismatch) =>
    findings.some((f) => f.cards.includes(m.id) && (m.code === "unused_not_end" ? /^argument\.json: nothing uses |nothing uses /.test(f.message) : /is a native card, but other cards of the paper feed it/.test(f.message)));
  return mismatches.filter((m) => !said(m));
}

/** The figures a card shows inside itself: those a Ground names as its whole `source` (the upstream convention), once each. */
export function figuresOf(file: Pick<SharedArgumentFile, "figures">, card: Pick<SharedArgument, "grounds">): SharedFigure[] {
  const seen = new Set<string>();
  const out: SharedFigure[] = [];
  for (const g of card.grounds) {
    const figure = g.source ? file.figures.find((f) => f.id === g.source) : undefined;
    if (figure && !seen.has(figure.id)) {
      seen.add(figure.id);
      out.push(figure);
    }
  }
  return out;
}

// ---- the card form ----------------------------------------------------------------------------------------------------- //

/** What the edit panel holds: every field as the person types it. Lists are text (lines, words) until the card is made. */
export interface CardForm {
  kind: SharedArgumentKind;
  title: string;
  claim: string;
  grounds: { text: string; source: string }[];
  warrant: string;
  warrantImplicit: boolean;
  backing: string;
  qualifier: string;
  rebuttal: string;
  /** One source per line. */
  sources: string;
  /** ADS bibcodes separated by spaces or commas. */
  cites: string;
  rank: SharedArgumentRank;
  sentence: string;
  reader: string;
}

/** The form a new card starts from: a Work's first card is its main End (the schema wants exactly one), every other starts as a Result. */
export const startForm = (firstCard: boolean): CardForm => (firstCard ? { ...blankForm("end"), rank: "main" } : blankForm("result"));

export function blankForm(kind: SharedArgumentKind = "result"): CardForm {
  return { kind, title: "", claim: "", grounds: [{ text: "", source: "" }], warrant: "", warrantImplicit: false, backing: "", qualifier: "", rebuttal: "", sources: "", cites: "", rank: "side", sentence: "", reader: "" };
}

export function formOf(card: SharedArgument): CardForm {
  return {
    kind: card.kind,
    title: card.title,
    claim: card.claim,
    grounds: card.grounds.map((g) => ({ text: g.text, source: g.source ?? "" })),
    warrant: card.warrant,
    warrantImplicit: card.warrant_implicit,
    backing: card.backing,
    qualifier: card.qualifier,
    rebuttal: card.rebuttal,
    sources: card.sources.join("\n"),
    cites: card.cites.join(" "),
    rank: card.rank ?? "side",
    sentence: card.sentence ?? "",
    reader: card.reader ?? "",
  };
}

/** The card a form says. Nothing is trimmed or dropped but empty list lines; the schema decides what is acceptable. */
export function cardOfForm(form: CardForm, id: string): SharedArgument {
  const card: SharedArgument = {
    id,
    kind: form.kind,
    title: form.title,
    claim: form.claim,
    grounds: form.grounds.map((g) => (g.source.trim() === "" ? { text: g.text } : { text: g.text, source: g.source })),
    warrant: form.warrant,
    warrant_implicit: form.warrantImplicit,
    backing: form.backing,
    qualifier: form.qualifier,
    rebuttal: form.rebuttal,
    sources: form.sources.split("\n").map((s) => s.trim()).filter((s) => s !== ""),
    cites: form.cites.split(/[\s,]+/).filter((s) => s !== ""),
  };
  if (form.kind === "end") {
    card.rank = form.rank;
    card.sentence = form.sentence;
    card.reader = form.reader;
  }
  return card;
}

export const sameForm = (a: CardForm, b: CardForm): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The form after the card moved on under it (a conflict, re-applied): each field the person did not touch takes the card's new
 * value, each field they did change keeps their text. Nothing the other writer changed is overwritten by an old copy of it.
 * A field both changed to different values keeps the person's text and is returned in `clashes` with what the other writer
 * wrote, so the panel can show it (the person decides; nothing the other writer wrote vanishes unseen).
 */
export type Clashes = Partial<{ [K in keyof CardForm]: CardForm[K] }>;
export function rebaseForm(form: CardForm, before: SharedArgument | null, now: SharedArgument | null): { form: CardForm; clashes: Clashes } {
  if (!before || !now) return { form, clashes: {} };
  const was = formOf(before);
  const fresh = formOf(now);
  const out: Record<string, unknown> = { ...form };
  const clashes: Record<string, unknown> = {};
  for (const key of Object.keys(form) as (keyof CardForm)[]) {
    const mine = JSON.stringify(form[key]) !== JSON.stringify(was[key]);
    const theirs = JSON.stringify(fresh[key]) !== JSON.stringify(was[key]);
    if (!mine) out[key] = fresh[key];
    else if (theirs && JSON.stringify(form[key]) !== JSON.stringify(fresh[key])) clashes[key] = fresh[key];
  }
  return { form: out as unknown as CardForm, clashes: clashes as Clashes };
}

// ---- the file a draft would make --------------------------------------------------------------------------------------- //

export interface DraftFile {
  file: SharedArgumentFile;
  /** The card's id in `file` (a new card's fresh id; a card whose kind changed gets one with the new kind's prefix). */
  id: string;
  /** The other main End that became `secondary` so that this one can be main. */
  demoted: string[];
  /** The id the card had before (a kind change renames it, and the edges with it). */
  renamedFrom: string | null;
  /** The renames this file makes (a kind change): the Work's own reading.json follows them. */
  renames: { from: string; to: string }[];
}

/**
 * The file that saving `form` would write, over `file` (null: the Work has no file yet, so it starts from an empty one with
 * the Work's cite key and title). `baseId` is the card the form edits, null for a new card. Two things beyond the card
 * itself, both one whole-file write (the page's write is the whole file with its fingerprint, as `replace` is for a tool):
 *  - a card whose kind changed takes a new id with that kind's prefix, and its edges follow it (the schema ties id to kind);
 *  - an End made `main` demotes the End that was main to `secondary` (the schema wants exactly one, and one-by-one edits
 *    cannot swap them: the intermediate file would not fit it).
 * `random` pins the fresh id in a test. `reservedId` is the id the draft announced for a new card or a card whose kind changed
 * (what the panel told is what is saved); it is used when it is still free in the file, else a fresh one is drawn.
 */
export function draftFile(file: SharedArgumentFile | null, key: string, workTitle: string, form: CardForm, baseId: string | null, random?: () => number, reservedId?: string | null): DraftFile {
  const base = file ?? emptyArgumentFile(key, workTitle);
  const at = baseId === null ? -1 : base.arguments.findIndex((a) => a.id === baseId);
  const existing = at >= 0 ? (base.arguments[at] as SharedArgument) : null;
  const rest: SharedArgumentFile = existing ? { ...base, arguments: base.arguments.filter((a) => a.id !== existing.id) } : base;
  const keepsId = existing !== null && existing.kind === form.kind;
  const takenIds = new Set([...rest.arguments.map((a) => a.id), ...rest.figures.map((f) => f.id)]);
  const reservedOk = !!reservedId && !takenIds.has(reservedId) && reservedId.startsWith(`${CARD_ID_PREFIX[form.kind]}-`);
  const id = keepsId ? existing.id : reservedOk ? (reservedId as string) : nextCardId(rest, form.kind, random);
  const card = cardOfForm(form, id);
  const demoted: string[] = [];
  const others = base.arguments.map((a) => {
    if (existing && a.id === existing.id) return card;
    if (form.kind === "end" && form.rank === "main" && a.kind === "end" && a.rank === "main") {
      demoted.push(a.id);
      return { ...a, rank: "secondary" as const };
    }
    return a;
  });
  const arguments_ = existing ? others : [...others, card];
  const renamed = existing !== null && existing.id !== id;
  const edges = renamed ? base.edges.map((e) => ({ ...e, from: e.from === existing.id ? id : e.from, to: e.to === existing.id ? id : e.to })) : base.edges;
  return { file: { ...base, arguments: arguments_, edges }, id, demoted, renamedFrom: renamed ? existing.id : null, renames: renamed ? [{ from: existing.id, to: id }] : [] };
}

// ---- what the schema says ---------------------------------------------------------------------------------------------- //

export type ProblemField =
  | { field: "file" }
  | { field: "title" | "claim" | "warrant" | "backing" | "qualifier" | "rebuttal" | "sentence" | "reader" | "rank" | "kind" | "id" | "grounds" | "cites" | "sources" }
  | { field: "ground"; index: number; part: "text" | "source" | "item" }
  | { field: "cite"; index: number }
  | { field: "other" };

/** Which field of the card a problem's JSON pointer is about (`/arguments/3/grounds/1/source` is Grounds item 2, its source). */
export function locateProblem(problem: Pick<SharedArgumentProblem, "path">): ProblemField {
  const parts = problem.path.split("/").slice(1);
  if (parts[0] !== "arguments" || parts.length === 1) return { field: parts.length === 0 || parts[0] === "arguments" ? "file" : "other" };
  const name = parts[2];
  if (name === undefined) return { field: "other" };
  if (name === "grounds") {
    if (parts[3] === undefined) return { field: "grounds" };
    const index = Number(parts[3]);
    return { field: "ground", index, part: parts[4] === "text" || parts[4] === "source" ? parts[4] : "item" };
  }
  if (name === "cites") return parts[3] === undefined ? { field: "cites" } : { field: "cite", index: Number(parts[3]) };
  if (name === "sources") return { field: "sources" };
  if (["title", "claim", "warrant", "backing", "qualifier", "rebuttal", "sentence", "reader", "rank", "kind", "id"].includes(name)) return { field: name as "title" };
  return { field: "other" };
}

/** What the schema finds wrong with `file`, none when it fits. */
export const fileProblems = (file: SharedArgumentFile): SharedArgumentProblem[] => sharedArgumentProblems(file);

/**
 * The kind of fault a validator message states, for the ones a person meets most; the rest keep the validator's own words
 * (shown as written: it is upstream's text). The validator's `rule` is not used: it is the description of the nearest
 * schema branch and often names another rule than the one that failed.
 */
export type ProblemKind = "empty" | "needs_source" | "title_long" | "bad_bibcode" | "needs_end_field" | "main_count" | "id_prefix" | "edge_end" | "raw";
export function problemKind(problem: Pick<SharedArgumentProblem, "message" | "path">): ProblemKind {
  const m = problem.message;
  if (/^is empty$|does not match \\S$/.test(m)) return "empty";
  if (m === "has no source") return "needs_source";
  if (/^has \d+ characters, more than \d+$/.test(m)) return "title_long";
  if (/\[0-9\]\{4\}\[A-Za-z0-9&\.\+\]\{14\}/.test(m)) return "bad_bibcode";
  if (/^has no (rank|sentence|reader)$/.test(m)) return "needs_end_field";
  if (problem.path === "/arguments" && /matching items?; exactly 1 must match/.test(m)) return "main_count";
  if (/^"[^"]*" does not match \^[a-z]-?/.test(m) && /\/id$/.test(problem.path)) return "id_prefix";
  if (/\/edges\/\d+\/from$/.test(problem.path)) return "edge_end";
  return "raw";
}

/** One page of the "can this be saved" rule: a valid file, a changed draft, nothing waiting, no conflict. */
export function canSave(input: { problems: readonly unknown[]; dirty: boolean; busy: boolean; conflicted: boolean; unavailable: boolean }): boolean {
  return input.problems.length === 0 && input.dirty && !input.busy && !input.conflicted && !input.unavailable;
}

