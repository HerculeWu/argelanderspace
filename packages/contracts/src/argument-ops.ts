/**
 * The argument graph view's page for the Copilot (argument graph ticket 04, ADR 0005; moved to the shared schema by
 * sci-skills-alignment ticket 06): the Work, the argument file as the view read it and the selected card. Like Discovery,
 * the view publishes what it shows; the service keeps no session of it. The Copilot's argument tools read and edit
 * through the same store the page writes to; this file is only the page and its summary.
 *
 * What the page shows is the Work's `argument.json` (a card list in the shared schema, `argument-library.ts`), identified
 * by its content fingerprint (there is no `rev`). A Work with no file is an `empty` page; one that has only an old-format
 * graph is a `legacy` page (the view shows it read only; `argument read_legacy` gives it). The checks (`argument check`)
 * are the tool's, not part of the page: the page carries no findings.
 *
 * Capacity. An argument file can hold hundreds of cards with long texts, far more than a page context should carry on every
 * message. So the page has two forms, told apart by `partial`:
 *  - `partial: false`: the whole file (`graph`), when its JSON is at most {@link ARGUMENT_PAGE_FULL_MAX} characters and
 *    the whole page at most {@link ARGUMENT_PAGE_MAX};
 *  - `partial: true`: a reduced page that lists instead of carrying (`outline`, `edges`, `figures`, `selected`) and says what
 *    it left out in `reduction`. Four levels, each smaller than the one before, and the smallest that fits is used:
 *      1. every card's id, short title, kind and which fields have text, every edge, the selected card in full;
 *      2. the selected card's fields cut to a given length (`reduction.truncated` names what);
 *      3. only the edges that touch the selected card (`counts.edges` stays the total);
 *      4. the outline keeps only id, short title, kind and rank (as many as fit).
 *    No page, whatever the file and the selection, is longer than {@link ARGUMENT_PAGE_MAX} JSON characters, and a reduced
 *    page is never longer than the whole page it replaces.
 *
 * Pages of the old graph format (written before ticket 06, still in saved conversations) are read back loosely
 * ({@link LegacyArgumentPageSchema}); nothing builds one any more.
 */
import { z } from "zod";
import {
  isSharedArgumentFile,
  type SharedArgument,
  type SharedArgumentFile,
  type SharedEdge,
  type SharedFigure,
} from "./argument-library.js";

/** The most JSON characters (UTF-16 code units) of `graph` a page carries whole; a bigger file is published reduced. */
export const ARGUMENT_PAGE_FULL_MAX = 100_000;
/** The hard ceiling for a whole page's JSON, in any form: outline, edges and the selected card included. */
export const ARGUMENT_PAGE_MAX = 150_000;

export const ARGUMENT_PAGE_PHASES = [
  "loading",
  "ready",
  "empty",
  "legacy",
  "not-found",
  "corrupt",
  "error",
] as const;
export const ArgumentPagePhaseSchema = z.enum(ARGUMENT_PAGE_PHASES);
export type ArgumentPagePhase = z.infer<typeof ArgumentPagePhaseSchema>;

/** The longest note any form of any phase can carry (a test holds every form to it). */
export const ARGUMENT_NOTE_MAX = 900;
const NOTE_MAX = ARGUMENT_NOTE_MAX;
const Count = z.number().int().nonnegative();
const Id = z.string().min(1).max(200);
/** The schema has no length limits; a page keeps every text within this many characters. */
const TEXT_MAX = 200_000;
const Text = z.string().max(TEXT_MAX);
/** Most cards, edges and figures a page can list (the file itself has no limit; a file past these cannot be a page). */
const PAGE_LIMITS = { arguments: 5000, edges: 20_000, figures: 2000, listed: 500 } as const;

const KindSchema = z.enum(["native", "intro", "method", "result", "discussion", "end"]);
const RankSchema = z.enum(["main", "secondary", "side"]);
const EdgeSchema = z
  .object({ from: Id, to: Id, role: z.enum(["grounds", "warrant", "backing", "rebuttal"]) })
  .strict();
const FigureSchema = z
  .object({ id: Id, kind: z.enum(["figure", "table"]), file: Text.nullable(), shows: Text })
  .strict();
/** One card as the page carries it: the schema's shape, no more (the texts may be cut in a reduced page). */
const CardSchema = z
  .object({
    id: Id,
    kind: KindSchema,
    title: Text,
    claim: Text,
    grounds: z
      .array(z.object({ text: Text, source: Text.optional() }).strict())
      .max(PAGE_LIMITS.listed),
    warrant: Text,
    warrant_implicit: z.boolean(),
    backing: Text,
    qualifier: Text,
    rebuttal: Text,
    sources: z.array(Text).max(PAGE_LIMITS.listed),
    cites: z.array(Text).max(PAGE_LIMITS.listed),
    rank: RankSchema.optional(),
    sentence: Text.optional(),
    reader: Text.optional(),
  })
  .strict();

/**
 * One card as a reduced page lists it: no field text, only whether each field has any. At reduction level 4 only `id`,
 * `title`, `kind` and `rank` remain.
 */
export const ArgumentOutlineEntrySchema = z
  .object({
    id: Id,
    title: Text,
    kind: KindSchema,
    rank: RankSchema.optional(),
    filled: z
      .object({
        claim: z.boolean(),
        grounds: z.boolean(),
        warrant: z.boolean(),
        backing: z.boolean(),
        qualifier: z.boolean(),
        rebuttal: z.boolean(),
      })
      .strict()
      .optional(),
    warrantImplicit: z.boolean().optional(),
    sources: Count.optional(),
  })
  .strict();
export type ArgumentOutlineEntry = z.infer<typeof ArgumentOutlineEntrySchema>;

/** What a reduced page left out (see the file comment for the four levels). */
export const ArgumentReductionSchema = z
  .object({
    level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    /** Levels 2 and up: the most characters of a field of `selected`; longer ones are cut. */
    textLimit: z.object({ field: Count, source: Count }).strict().nullable(),
    /** What of `selected` was cut: `claim`, `grounds.<i>.text`, `sources.<i>`, ... */
    truncated: z.array(z.string().max(40)).max(80),
    /** Level 4: cards the outline does not list (the selected one is always listed). */
    outlineOmitted: Count,
    /** Level 4: trailing sources of `selected` not listed. */
    sourcesOmitted: Count,
  })
  .strict();
export type ArgumentReduction = z.infer<typeof ArgumentReductionSchema>;

const SELECTED_TEXTS = [
  "claim",
  "warrant",
  "backing",
  "qualifier",
  "rebuttal",
  "sentence",
  "reader",
] as const;

export const ArgumentPageSchema = z
  .object({
    work: z.object({ id: z.string().min(1).max(500), title: z.string().max(2000) }).strict(),
    phase: ArgumentPagePhaseSchema,
    /** The SHA-256 (hex) of `argument.json` as read: what a write must name. Null while there is no file. */
    fingerprint: z.string().min(1).max(128).nullable(),
    counts: z.object({ arguments: Count, figures: Count, edges: Count }).strict(),
    /** The card the panel shows (it exists in the file). */
    selectedId: Id.nullable(),
    /** True: the page does not carry the field text of every card (see the file comment). */
    partial: z.boolean(),
    graph: z
      .custom<SharedArgumentFile>(
        (v) => isSharedArgumentFile(v),
        "not a shared-schema argument file"
      )
      .nullable(),
    outline: z.array(ArgumentOutlineEntrySchema).max(PAGE_LIMITS.arguments).nullable(),
    edges: z.array(EdgeSchema).max(PAGE_LIMITS.edges).nullable(),
    figures: z.array(FigureSchema).max(PAGE_LIMITS.figures).nullable(),
    selected: CardSchema.nullable(),
    /** Exactly the partial pages say what they left out. */
    reduction: ArgumentReductionSchema.nullable(),
    note: z.string().max(NOTE_MAX).optional(),
  })
  .strict()
  .superRefine((page, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: "custom", message });
    const hasGraph = page.phase === "ready";
    if (page.partial) {
      const reduction = page.reduction;
      if (page.phase !== "ready") bad("a partial page is a ready page");
      if (
        page.graph !== null ||
        page.outline === null ||
        page.edges === null ||
        page.figures === null
      )
        bad("a partial page lists, it carries no graph");
      if (!reduction) bad("a partial page says what it left out");
      if (
        page.outline &&
        page.outline.length + (reduction?.outlineOmitted ?? 0) !== page.counts.arguments
      )
        bad("outline does not match counts");
      if (page.edges && reduction) {
        if (
          reduction.level < 3
            ? page.edges.length !== page.counts.edges
            : page.edges.length > page.counts.edges
        )
          bad("edges do not match counts");
        if (
          reduction.level >= 3 &&
          page.edges.some(
            (e) =>
              page.selectedId === null || (e.from !== page.selectedId && e.to !== page.selectedId)
          )
        )
          bad("a reduced edge list holds only the selected card's edges");
      }
      if (page.figures && page.figures.length > page.counts.figures)
        bad("figures do not match counts");
      if ((page.selected?.id ?? null) !== page.selectedId)
        bad("selected does not match selectedId");
      if (page.selectedId !== null && !page.outline?.some((entry) => entry.id === page.selectedId))
        bad("selectedId is not in the outline");
      if (reduction) {
        const short = reduction.level === 4;
        if (
          page.outline?.some(
            (e) =>
              (e.filled === undefined) !== short ||
              (e.warrantImplicit === undefined) !== short ||
              (e.sources === undefined) !== short
          )
        )
          bad("the outline's detail does not match the reduction level");
        if (reduction.level >= 2 !== (reduction.textLimit !== null))
          bad("textLimit is set exactly from level 2");
        if (
          reduction.level === 1 &&
          (reduction.truncated.length > 0 ||
            reduction.outlineOmitted > 0 ||
            reduction.sourcesOmitted > 0)
        )
          bad("level 1 omits nothing more than the field text");
        if (reduction.level < 4 && (reduction.outlineOmitted > 0 || reduction.sourcesOmitted > 0))
          bad("only level 4 omits cards or sources");
        const limit = reduction.textLimit;
        if (limit && page.selected) {
          const card = page.selected;
          if (
            SELECTED_TEXTS.some((f) => (card[f]?.length ?? 0) > limit.field) ||
            card.grounds.some(
              (g) => g.text.length > limit.field || (g.source?.length ?? 0) > limit.source
            ) ||
            card.sources.some((s) => s.length > limit.source)
          )
            bad("selected is longer than the text limit");
        }
      }
    } else {
      if (
        page.outline !== null ||
        page.edges !== null ||
        page.figures !== null ||
        page.selected !== null
      )
        bad("a whole page carries the graph only");
      if (page.reduction !== null) bad("a whole page left nothing out");
      if ((page.graph !== null) !== hasGraph) bad("graph is present exactly for ready pages");
      if (
        page.graph &&
        (page.graph.arguments.length !== page.counts.arguments ||
          page.graph.figures.length !== page.counts.figures ||
          page.graph.edges.length !== page.counts.edges)
      )
        bad("graph does not match counts");
      if (page.selectedId !== null && !page.graph?.arguments.some((a) => a.id === page.selectedId))
        bad("selectedId is not in the graph");
    }
    if (hasGraph !== (page.fingerprint !== null))
      bad("fingerprint is present exactly for ready pages");
    if (!hasGraph && (page.counts.arguments !== 0 || page.selectedId !== null))
      bad("a page without a file has no cards");
  });
export type ArgumentPage = z.infer<typeof ArgumentPageSchema>;

/**
 * A page of the old graph format, as saved conversations hold them (an observation is read back strictly, record by
 * record, so a conversation that carried one must still load). Loose on purpose: nothing reads its content; the model is
 * only shown what was recorded. Told from a current page by its `rev` (a current page has `fingerprint` instead).
 */
export const LegacyArgumentPageSchema = z.looseObject({
  work: z.object({ id: z.string().min(1).max(500), title: z.string().max(2000) }).strict(),
  phase: z.enum(["loading", "ready", "empty", "not-found", "corrupt", "error"]),
  rev: Count.nullable(),
  counts: z.looseObject({ arguments: Count, edges: Count }),
  partial: z.boolean(),
  selectedId: z.string().nullable(),
  note: z.string().max(NOTE_MAX).optional(),
});
export type LegacyArgumentPage = z.infer<typeof LegacyArgumentPageSchema>;

/** What a context or an observation holds under `argument`: a current page, or a saved old-format one. */
export const ArgumentPageRecordSchema = z.union([ArgumentPageSchema, LegacyArgumentPageSchema]);
export type ArgumentPageRecord = z.infer<typeof ArgumentPageRecordSchema>;
/** Whether a recorded page is a current one (not an old-format page from a saved conversation). */
export const isCurrentArgumentPage = (page: ArgumentPageRecord): page is ArgumentPage =>
  "fingerprint" in page;

const outlineEntry = (a: SharedArgument): ArgumentOutlineEntry => ({
  id: a.id,
  title: a.title,
  kind: a.kind,
  ...(a.rank ? { rank: a.rank } : {}),
  filled: {
    claim: a.claim.trim() !== "",
    grounds: a.grounds.some((g) => g.text.trim() !== ""),
    warrant: a.warrant.trim() !== "",
    backing: a.backing.trim() !== "",
    qualifier: a.qualifier.trim() !== "",
    rebuttal: a.rebuttal.trim() !== "",
  },
  warrantImplicit: a.warrant_implicit,
  sources: a.sources.length,
});
const shortEntry = (a: SharedArgument): ArgumentOutlineEntry => ({
  id: a.id,
  title: a.title,
  kind: a.kind,
  ...(a.rank ? { rank: a.rank } : {}),
});

// ---- Notes: the page explains itself (the system prompt stays short) ------------------------------------------------ //

/** Every form of every phase says why a Library page action is refused while the view is open. */
export const ARGUMENT_ACTIONS_NOTE =
  "Library page actions (filters, selecting a Work, the exploration) are unavailable while the argument graph view is open; one that is refused is refused for that reason";
/** Appended when the last refresh of the file failed and the view still shows the file it had. */
export const ARGUMENT_STALE_NOTE = "The last refresh failed: this may be out of date.";
const WHICH = "this is the Library tab showing one Work's argument graph (its argument.json)";
const LATER = "Fetch missing text with the argument tool, read {workId}; never guess it.";
const HELD_LATER = "Fetch the text you need with argument read {workId}.";

/** What a whole page says of itself. */
export const ARGUMENT_WHOLE_NOTE = `${WHICH}: page.graph is the whole file and selectedId the card the user has open. ${ARGUMENT_ACTIONS_NOTE}.`;

const PHASE_NOTES: Record<
  "loading" | "empty" | "legacy" | "not-found" | "corrupt" | "error",
  string
> = {
  loading: "the argument graph of this Work is still loading; this page carries no graph yet",
  empty:
    "this Work has no argument file yet (an empty page, not an error); write one with argument replace or create",
  legacy:
    "this Work has no argument file, only an old-format graph that the page shows read only; argument read_legacy {workId} gives it, and it is never converted",
  "not-found": "the Work was not found in the library, so there is no argument graph to show",
  corrupt:
    "the Work's argument file is damaged or of a version this build cannot read; this is an error, never an empty graph",
  error:
    "the argument graph could not be read (a server or network failure); this page carries no graph",
};

/**
 * Why a page is an `error` page when the cause is not "the argument file could not be read": said in its note, so the model
 * never takes it for an empty Work. The Work has no argument file of its own in all three; `legacy_*` means its old-format
 * graph could not be read (the page then cannot say whether there is anything in it), `no_cite_key` that the Work cannot
 * have an argument folder yet.
 */
export type ArgumentPageDetail = "legacy_corrupt" | "legacy_unreachable" | "no_cite_key";
const DETAIL_NOTES: Record<ArgumentPageDetail, string> = {
  legacy_corrupt:
    "this Work has no argument file, but its old-format graph file is damaged or unreadable, so whether it holds a graph is not known; this is an error, not an empty Work (a new graph can still be started, it is a new file)",
  legacy_unreachable:
    "this Work has no argument file, but its old-format graph could not be read (a server or network failure), so whether it holds a graph is not known; this is an error, not an empty Work",
  no_cite_key:
    "this Work has no cite key (or one that cannot name a folder), so it cannot have an argument graph yet; this is not an empty graph and not a server failure",
};

type Reducing = { text: { field: number; source: number } | null; edges: number | null };
const SHAPES: Record<1 | 2 | 3 | 4, Reducing> = {
  1: { text: null, edges: null },
  2: { text: { field: 4000, source: 500 }, edges: null },
  3: { text: { field: 4000, source: 500 }, edges: 300 },
  4: { text: { field: 1000, source: 200 }, edges: 100 },
};
/** A partial page's figure list: at most this many, each `shows` cut to this many characters. */
const FIGURE_LIST = { count: 100, shows: 300 } as const;

function levelText(level: 1 | 2 | 3 | 4): string {
  const text = SHAPES[level].text;
  const cut = text
    ? `selected: the selected card, fields cut to ${text.field} characters and sources to ${text.source} (reduction.truncated says which)`
    : "selected is the selected card in full";
  const others = "other cards' text is not in this page";
  if (level < 3)
    return `${others}; ${cut}; outline lists every card and which fields have text; edges lists every edge.`;
  if (level === 3)
    return `${others}; ${cut}; outline lists every card and which fields have text; edges lists only the selected card's edges (counts.edges is the total).`;
  return `${others}; ${cut}; outline has id, title, kind, rank of the cards that fit (reduction.outlineOmitted counts the rest; read lists them all); edges has only the selected card's (counts.edges is the total).`;
}

/**
 * The note of a partial page. `heldFingerprint` set: that version of the file was carried whole earlier in this
 * conversation, so its text may already be in the context but is not in this page. The note makes no claim beyond that.
 * Every form of every phase stays well under {@link ARGUMENT_NOTE_MAX} (a test holds each one to it).
 */
export function argumentPartialNote(
  level: 1 | 2 | 3 | 4,
  heldFingerprint: string | null,
  stale: boolean
): string {
  const intro =
    heldFingerprint === null
      ? `${WHICH}. Partial (too large to carry whole):`
      : `${WHICH}. Partial, a version carried earlier (its text is not repeated):`;
  const tail = heldFingerprint === null ? LATER : HELD_LATER;
  return `${intro} ${levelText(level)} ${tail} ${ARGUMENT_ACTIONS_NOTE}.${stale ? ` ${ARGUMENT_STALE_NOTE}` : ""}`;
}
/** The level-1 partial note, for the callers that only need to recognise one. */
export const ARGUMENT_PARTIAL_NOTE = argumentPartialNote(1, null, false);

// ---- Reduction ------------------------------------------------------------------------------------------------------- //

type WholePage = ArgumentPage & { graph: SharedArgumentFile; fingerprint: string };
const size = (value: unknown): number => JSON.stringify(value).length;

/**
 * The file's JSON length, or just over `cap` as soon as it is known to exceed it. A file with hundreds of long cards is
 * measured piece by piece rather than built as one string.
 */
function graphLength(graph: SharedArgumentFile, cap: number): number {
  let total = size({ ...graph, arguments: [], figures: [], edges: [] });
  for (const list of [graph.arguments, graph.figures, graph.edges] as unknown[][])
    for (const item of list) {
      total += size(item) + 1;
      if (total > cap) return cap + 1;
    }
  return total;
}

/** Cut to `n` UTF-16 units without leaving half a surrogate pair. */
function cut(text: string, n: number): string {
  if (text.length <= n) return text;
  const last = text.charCodeAt(n - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? n - 1 : n);
}

function truncateCard(
  a: SharedArgument,
  limit: { field: number; source: number }
): { card: SharedArgument; truncated: string[] } {
  const truncated: string[] = [];
  const out = { ...a } as SharedArgument;
  for (const name of SELECTED_TEXTS) {
    const value = a[name];
    if (value !== undefined && value.length > limit.field) {
      out[name] = cut(value, limit.field);
      truncated.push(name);
    }
  }
  out.grounds = a.grounds.map((g, i) => {
    let next = g;
    if (g.text.length > limit.field) {
      next = { ...next, text: cut(g.text, limit.field) };
      truncated.push(`grounds.${i}.text`);
    }
    if (g.source !== undefined && g.source.length > limit.source) {
      next = { ...next, source: cut(g.source, limit.source) };
      truncated.push(`grounds.${i}.source`);
    }
    return next;
  });
  out.sources = a.sources.map((s, i) => {
    if (s.length <= limit.source) return s;
    truncated.push(`sources.${i}`);
    return cut(s, limit.source);
  });
  return { card: out, truncated: truncated.slice(0, 80) };
}

const figureList = (graph: SharedArgumentFile): SharedFigure[] =>
  graph.figures
    .slice(0, FIGURE_LIST.count)
    .map((f) => ({ ...f, shows: cut(f.shows, FIGURE_LIST.shows) }));

/**
 * The reduced form of a whole page at `level`. `heldFingerprint` set: the whole file of that version is already in the
 * task's context (a later observation), which the note says. The result is never longer than {@link ARGUMENT_PAGE_MAX}.
 */
function partialAt(
  page: WholePage,
  level: 1 | 2 | 3 | 4,
  heldFingerprint: string | null
): ArgumentPage {
  const graph = page.graph;
  const shape = SHAPES[level];
  const picked = graph.arguments.find((a) => a.id === page.selectedId) ?? null;
  let selected = picked;
  let truncated: string[] = [];
  if (picked && shape.text) ({ card: selected, truncated } = truncateCard(picked, shape.text));
  let edges: SharedEdge[] =
    shape.edges === null
      ? graph.edges
      : picked
        ? graph.edges
            .filter((e) => e.from === picked.id || e.to === picked.id)
            .slice(0, shape.edges)
        : [];
  const note = argumentPartialNote(
    level,
    heldFingerprint,
    !!page.note?.includes(ARGUMENT_STALE_NOTE)
  );
  const make = (outline: ArgumentOutlineEntry[], omittedSources: number): ArgumentPage => ({
    ...page,
    partial: true,
    graph: null,
    outline,
    edges,
    figures: figureList(graph),
    selected:
      selected && omittedSources
        ? {
            ...selected,
            sources: selected.sources.slice(0, selected.sources.length - omittedSources),
          }
        : selected,
    reduction: {
      level,
      textLimit: shape.text,
      truncated,
      outlineOmitted: graph.arguments.length - outline.length,
      sourcesOmitted: omittedSources,
    },
    note,
  });
  if (level < 4) return make(graph.arguments.map(outlineEntry), 0);
  // Level 4 is the one that must fit whatever the file is: the parts of the page that are not the outline come first,
  // then as many outline entries as the room left allows (the selected one always).
  let omittedSources = 0;
  let base = make([], 0);
  while (size(base) > ARGUMENT_PAGE_MAX - 64) {
    if (selected && selected.sources.length > omittedSources) omittedSources++;
    else if (edges.length) edges = edges.slice(0, -1);
    else break;
    base = make([], omittedSources);
  }
  let room = ARGUMENT_PAGE_MAX - size(base) - 64;
  const chosen = new Set<number>();
  const selectedAt = graph.arguments.findIndex((a) => a.id === page.selectedId);
  if (selectedAt >= 0) {
    chosen.add(selectedAt);
    room -= size(shortEntry(graph.arguments[selectedAt] as SharedArgument)) + 1;
  }
  for (let i = 0; i < graph.arguments.length; i++) {
    if (chosen.has(i)) continue;
    const cost = size(shortEntry(graph.arguments[i] as SharedArgument)) + 1;
    if (cost > room) break;
    room -= cost;
    chosen.add(i);
  }
  return make(
    [...chosen].sort((a, b) => a - b).map((i) => shortEntry(graph.arguments[i] as SharedArgument)),
    omittedSources
  );
}

/**
 * The smallest reduction of `page` that is within {@link ARGUMENT_PAGE_MAX} and strictly shorter than `ceiling` (the
 * whole page, when that is itself within the ceiling), or null when none is.
 */
function smallestFit(
  page: WholePage,
  heldFingerprint: string | null,
  ceiling: number
): ArgumentPage | null {
  for (const level of [1, 2, 3, 4] as const) {
    const candidate = partialAt(page, level, heldFingerprint);
    const length = size(candidate);
    if (length <= ARGUMENT_PAGE_MAX && length < ceiling) return candidate;
  }
  return null;
}

/**
 * The page for what the view shows. A file whose JSON is within {@link ARGUMENT_PAGE_FULL_MAX} goes whole, as does any
 * file whose whole page fits {@link ARGUMENT_PAGE_MAX} and that no reduction makes shorter; every other file goes as the
 * smallest reduction within the ceiling. Pure: the same input gives the same page.
 */
export function buildArgumentPage(input: {
  workId: string;
  title: string;
  phase: Exclude<ArgumentPagePhase, "ready"> | "ready";
  /** The Work's argument file; null when it has none (or while the phase is not `ready`). */
  graph: SharedArgumentFile | null;
  /** The fingerprint of `graph` as read. */
  fingerprint?: string | null;
  selectedId: string | null;
  /** The last refresh failed and `graph` is the one the view had before. */
  stale?: boolean;
  /** An `error` page whose cause is one of these (the note says so instead of "a server or network failure"). */
  detail?: ArgumentPageDetail;
}): ArgumentPage {
  const { graph } = input;
  const base = { work: { id: input.workId, title: input.title } };
  const stale = input.stale ? ` ${ARGUMENT_STALE_NOTE}` : "";
  const fingerprint = input.fingerprint ?? null;
  if (!graph || fingerprint === null || input.phase !== "ready") {
    const phase = input.phase === "ready" ? "loading" : input.phase;
    return {
      ...base,
      phase,
      fingerprint: null,
      counts: { arguments: 0, figures: 0, edges: 0 },
      selectedId: null,
      partial: false,
      graph: null,
      outline: null,
      edges: null,
      figures: null,
      selected: null,
      reduction: null,
      note: `${phase === "error" && input.detail ? DETAIL_NOTES[input.detail] : PHASE_NOTES[phase]}.${stale} ${ARGUMENT_ACTIONS_NOTE}.`,
    };
  }
  const selectedId = graph.arguments.some((a) => a.id === input.selectedId)
    ? input.selectedId
    : null;
  const whole: WholePage = {
    ...base,
    phase: "ready",
    fingerprint,
    counts: {
      arguments: graph.arguments.length,
      figures: graph.figures.length,
      edges: graph.edges.length,
    },
    selectedId,
    partial: false,
    graph,
    outline: null,
    edges: null,
    figures: null,
    selected: null,
    reduction: null,
    note: `${ARGUMENT_WHOLE_NOTE}${stale}`,
  };
  const measured = graphLength(graph, ARGUMENT_PAGE_MAX);
  // A file longer than the ceiling cannot make a whole page that fits; no need to measure the page then.
  const wholeLength = measured > ARGUMENT_PAGE_MAX ? Number.POSITIVE_INFINITY : size(whole);
  if (measured <= ARGUMENT_PAGE_FULL_MAX && wholeLength <= ARGUMENT_PAGE_MAX) return whole;
  const reduced = smallestFit(whole, null, wholeLength);
  return reduced ?? (wholeLength <= ARGUMENT_PAGE_MAX ? whole : partialAt(whole, 4, null));
}

/** The key under which a task's context holds a whole file at a fingerprint (like a Reader's reading key). */
export const argumentKey = (workId: string, fingerprint: string): string =>
  `argument:${fingerprint}:${workId}`;

/**
 * A page as a later observation shows it. A whole file the task's context already holds (same Work and fingerprint) is not
 * repeated: the observation is a reduced form, which still carries the selection with the selected card, so clicking
 * through cards does not resend the file. Only a ready page is reduced, and never into something longer than the whole
 * page it replaces. A file the task's context does not hold stays whole.
 */
export function observationArgumentPage<T extends { argument?: ArgumentPageRecord | null }>(
  source: T,
  held: ReadonlySet<string> = new Set()
): T {
  const page = source.argument;
  if (
    !page ||
    !isCurrentArgumentPage(page) ||
    page.partial ||
    page.phase !== "ready" ||
    !page.graph ||
    page.fingerprint === null ||
    !held.has(argumentKey(page.work.id, page.fingerprint))
  )
    return source;
  const reduced = smallestFit(page as WholePage, page.fingerprint, size(page));
  return reduced ? { ...source, argument: reduced } : source;
}

/**
 * What a message records of the argument graph page it carried. `rev` and `findings` belong to the old page format and are
 * only read back from conversations saved before it changed.
 */
export const ArgumentContextSummarySchema = z
  .object({
    state: z.enum(["loading", "ready", "empty", "legacy", "not-found", "corrupt", "error"]),
    rev: Count.nullable().optional(),
    fingerprint: z.string().max(128).nullable().optional(),
    arguments: Count,
    figures: Count.optional(),
    edges: Count,
    findings: Count.optional(),
    selectedId: Id.nullable(),
    /** The selected card's short title (what the user sees; the id is not). */
    selectedTitle: z.string().max(2000).nullable().optional(),
    partial: z.boolean(),
  })
  .strict();
export type ArgumentContextSummary = z.infer<typeof ArgumentContextSummarySchema>;
export function summarizeArgumentPage(page: ArgumentPageRecord): ArgumentContextSummary {
  if (!isCurrentArgumentPage(page))
    return {
      state: page.phase,
      rev: page.rev,
      arguments: page.counts.arguments,
      edges: page.counts.edges,
      selectedId: page.selectedId,
      partial: page.partial,
    };
  return {
    state: page.phase,
    fingerprint: page.fingerprint,
    arguments: page.counts.arguments,
    figures: page.counts.figures,
    edges: page.counts.edges,
    selectedId: page.selectedId,
    selectedTitle:
      page.selectedId === null
        ? null
        : (page.graph?.arguments.find((a) => a.id === page.selectedId)?.title ??
          page.selected?.title ??
          page.outline?.find((e) => e.id === page.selectedId)?.title ??
          null),
    partial: page.partial,
  };
}
