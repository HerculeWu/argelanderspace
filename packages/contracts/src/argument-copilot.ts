/**
 * The Copilot's argument tool (ADR 0005, ADR 0017; sci-skills alignment ticket 05): the operations the model may ask for
 * on a Work's argument file in the shared schema, the view actions the browser performs, and the shapes of the requests.
 * The pure edits are `argument-library-edit.ts`'s; this file is only the shape of a request.
 *
 * Reading is bounded, and measured with the one ruler the host's window uses: UTF-8 bytes of the result as the history
 * holds it (the result text JSON-escaped once more, `historyCost`), never UTF-16 characters. One `read` result is never
 * larger than {@link argumentReadLimit} bytes (a ceiling that shrinks with the room the model's window has left), and
 * when the room cannot hold even the smallest part the result is an honest `rejected` gap saying so, never a result the
 * host would have to withdraw. The cards and the edges share the ceiling and each comes in parts, saying what is
 * delivered (`batch`, `edgesBatch`) and what is cut (`batch.clipped`). One protocol for every form: `offset` /
 * `edgeOffset` index the list being read (all cards, or the `ids` named, in the order given; the edges of the file, or
 * the edges touching the named cards), and a continuing call passes BOTH (a list that is already complete is passed its
 * total and returns nothing); `ids` fetches particular cards; a card too big for one result comes alone with its long
 * texts cut, and `field` (with one id and `offset` as a character offset) reads the rest of a cut text. Writes carry the
 * content `expectedFingerprint` of the model's latest read (`null`: the Work had no argument file then).
 */
import { z } from "zod";
import { ARGUMENT_GRAPH_LIMITS, ArgumentEdgeRoleSchema } from "./argument-graph.js";
import { OutlineImpactSchema } from "./papers.js";

const L = ARGUMENT_GRAPH_LIMITS;
const WorkId = z.string().min(1).max(500);
const CardId = z.string().min(1).max(L.idChars);
/**
 * What a write presents back: the SHA-256 of the exact bytes of `argument.json` (or of `reading.json`) it read, `null`
 * when there was no such file. A different current content is a conflict and nothing is written.
 */
const Fingerprint = z.string().min(1).max(200).nullable();

/** The most bytes (as the history counts them) of card JSON one `read` call returns (a larger file comes in parts). */
export const ARGUMENT_READ_MAX_BYTES = 60_000;
/** The most edges one `read` call returns. */
export const ARGUMENT_READ_MAX_EDGES = 800;
/** The longest `read` result (history bytes, whole payload) when the window has room to spare. */
export const ARGUMENT_READ_MAX_TOTAL = 70_000;
/** The shortest soft ceiling of a `read` result (history bytes); the room itself can still be smaller (then a gap). */
export const ARGUMENT_READ_MIN_TOTAL = 8_000;
/**
 * The soft ceiling on one `read` result, in the bytes the history holds it in (UTF-8, JSON-escaped): half the room the
 * model's window has left, between {@link ARGUMENT_READ_MIN_TOTAL} and {@link ARGUMENT_READ_MAX_TOTAL}. No room given:
 * the maximum. The host also never lets a result exceed the room itself (less the record that travels with it).
 */
export function argumentReadLimit(room?: number): number {
  const half = room === undefined ? Number.POSITIVE_INFINITY : Math.floor(Math.max(0, room) / 2);
  return Math.max(ARGUMENT_READ_MIN_TOTAL, Math.min(ARGUMENT_READ_MAX_TOTAL, half));
}
/**
 * What `field` may name: a text field of a card, `grounds.N` (the text of the N-th Grounds item, zero-based;
 * `grounds.N.text` is the same, `grounds.N.source` its source), `sources.N` (the N-th source string) or a figure's
 * `shows`.
 */
export const ARGUMENT_READ_FIELD =
  /^(claim|warrant|backing|qualifier|rebuttal|sentence|reader|shows|grounds\.\d{1,3}(\.(text|source))?|sources\.\d{1,3})$/;
/** The most cards one `read` call may name by id. */
export const ARGUMENT_READ_MAX_IDS = 50;

export const ARGUMENT_TOOL_READ_ACTIONS = [
  "read",
  "guide",
  "read_reading",
  "read_legacy",
  "check",
  /** A Paper's graph only (ticket 14): the Papers, the shape beside the library, the judgements the graph cites. */
  "papers",
  "shape",
  "judgements",
] as const;
export const ARGUMENT_TOOL_WRITE_ACTIONS = [
  "create",
  "update",
  "delete",
  "undo_delete",
  "add_edge",
  "remove_edge",
  "replace",
  "clear",
  "write_reading",
] as const;
export const ARGUMENT_TOOL_VIEW_ACTIONS = ["open", "select", "exit"] as const;
export const ARGUMENT_TOOL_ACTIONS = [
  ...ARGUMENT_TOOL_READ_ACTIONS,
  ...ARGUMENT_TOOL_WRITE_ACTIONS,
  ...ARGUMENT_TOOL_VIEW_ACTIONS,
] as const;
export type ArgumentToolAction = (typeof ARGUMENT_TOOL_ACTIONS)[number];

const KindEnum = z.enum(["native", "intro", "method", "result", "discussion", "end"]);
const RankEnum = z.enum(["main", "secondary", "side"]);
const GroundItem = z.strictObject({ text: z.string(), source: z.string().optional() });
/**
 * The fields of a card a request may set. Only types are checked here: lengths, blank texts, the id prefix of a kind,
 * a Grounds item that states a number without a source and the End-only fields are the shared schema's to refuse (the
 * pure edits check every result against it), so they come back as the same readable problems `library check` words,
 * not as a malformed request.
 */
const CardFields = {
  title: z.string(),
  claim: z.string(),
  grounds: z.array(GroundItem),
  warrant: z.string(),
  warrant_implicit: z.boolean(),
  backing: z.string(),
  qualifier: z.string(),
  rebuttal: z.string(),
  sources: z.array(z.string()),
  cites: z.array(z.string()),
  rank: RankEnum,
  sentence: z.string(),
  reader: z.string(),
};
/** A new argument card: only the kind is required here (it names the id); the schema refuses what is missing. */
export const ArgumentToolCardDraftSchema = z
  .strictObject({ kind: KindEnum, ...CardFields })
  .partial()
  .required({ kind: true });
/** A new figure or table card. */
export const ArgumentToolFigureDraftSchema = z.strictObject({
  kind: z.enum(["figure", "table"]),
  file: z.string().nullable().optional(),
  shows: z.string().optional(),
});
/** Some fields of an existing card (an argument or a figure); the others stay. `null` removes rank, sentence or reader. */
export const ArgumentToolPatchSchema = z
  .strictObject({
    ...CardFields,
    kind: z.string(),
    rank: RankEnum.nullable(),
    sentence: z.string().nullable(),
    reader: z.string().nullable(),
    file: z.string().nullable(),
    shows: z.string(),
  })
  .partial();
/**
 * The whole body of a replacement: the file's own shape without `version`; `paper.id` (when given) must be the Work's
 * cite key, `paper.title` and `figures` default to the Work's title and none. The cards are checked by the shared schema
 * afterwards, so a missing Claim is reported as the same readable problem every write gets, not as a malformed request.
 */
export const ArgumentToolGraphBodySchema = z.strictObject({
  paper: z.strictObject({ id: z.string().optional(), title: z.string().optional() }).optional(),
  arguments: z.array(z.unknown()).max(L.arguments),
  figures: z.array(z.unknown()).max(L.arguments).optional(),
  edges: z.array(z.unknown()).max(L.edges),
});

const Write = { workId: WorkId, expectedFingerprint: Fingerprint };
export const ArgumentToolReadSchema = z.strictObject({
  action: z.literal("read"),
  workId: WorkId,
  offset: z.number().int().nonnegative().optional(),
  edgeOffset: z.number().int().nonnegative().optional(),
  ids: z.array(CardId).min(1).max(ARGUMENT_READ_MAX_IDS).optional(),
  field: z.string().regex(ARGUMENT_READ_FIELD).optional(),
});
/** The write actions one by one: each is also the parameter schema of a catalog entry (`argument-catalog.ts`). */
export const ArgumentToolCreateSchema = z.strictObject({
  action: z.literal("create"),
  ...Write,
  argument: ArgumentToolCardDraftSchema.optional(),
  figure: ArgumentToolFigureDraftSchema.optional(),
  id: CardId.optional(),
});
export const ArgumentToolUpdateSchema = z.strictObject({
  action: z.literal("update"),
  ...Write,
  id: CardId,
  patch: ArgumentToolPatchSchema,
});
export const ArgumentToolDeleteSchema = z.strictObject({
  action: z.literal("delete"),
  ...Write,
  id: CardId,
});
export const ArgumentToolUndoDeleteSchema = z.strictObject({
  action: z.literal("undo_delete"),
  ...Write,
  id: CardId,
});
export const ArgumentToolAddEdgeSchema = z.strictObject({
  action: z.literal("add_edge"),
  ...Write,
  from: CardId,
  to: CardId,
  role: ArgumentEdgeRoleSchema,
});
export const ArgumentToolRemoveEdgeSchema = z.strictObject({
  action: z.literal("remove_edge"),
  ...Write,
  from: CardId,
  to: CardId,
  role: ArgumentEdgeRoleSchema,
});
export const ArgumentToolReplaceSchema = z.strictObject({
  action: z.literal("replace"),
  ...Write,
  graph: ArgumentToolGraphBodySchema,
});
export const ArgumentToolClearSchema = z.strictObject({ action: z.literal("clear"), ...Write });
export const ArgumentToolReadReadingSchema = z.strictObject({
  action: z.literal("read_reading"),
  workId: WorkId,
});
/** `reading.json` is checked by `ReadingFileSchema` (and by `library check` against the cards); only its type is asked here. */
export const ArgumentToolWriteReadingSchema = z.strictObject({
  action: z.literal("write_reading"),
  ...Write,
  reading: z.record(z.string(), z.unknown()),
});
export const ArgumentToolCheckSchema = z.strictObject({
  action: z.literal("check"),
  workId: WorkId,
});
export const ArgumentToolReadLegacySchema = z.strictObject({
  action: z.literal("read_legacy"),
  workId: WorkId,
});
export const ArgumentToolWriteSchema = z.discriminatedUnion("action", [
  ArgumentToolCreateSchema,
  ArgumentToolUpdateSchema,
  ArgumentToolDeleteSchema,
  ArgumentToolUndoDeleteSchema,
  ArgumentToolAddEdgeSchema,
  ArgumentToolRemoveEdgeSchema,
  ArgumentToolReplaceSchema,
  ArgumentToolClearSchema,
  ArgumentToolWriteReadingSchema,
]);
export type ArgumentToolWrite = z.infer<typeof ArgumentToolWriteSchema>;
export type ArgumentToolRead = z.infer<typeof ArgumentToolReadSchema>;

/** Show a Work's argument graph (cataloged as `argument.open_argument_graph`, release-0.2 ticket 05). */
export const ArgumentOpenGraphSchema = z.strictObject({
  action: z.literal("open_argument_graph"),
  workId: WorkId,
});

/** What the browser does for the model (ADR 0005: opening, selecting and leaving the view are visible navigation). */
export const ArgumentViewActionSchema = z.discriminatedUnion("action", [
  ArgumentOpenGraphSchema,
  z.strictObject({
    action: z.literal("select_argument"),
    workId: WorkId,
    argumentId: CardId.nullable(),
  }),
  z.strictObject({ action: z.literal("exit_argument_graph") }),
]);
export type ArgumentViewAction = z.infer<typeof ArgumentViewActionSchema>;

/** The counts a replacement card shows: argument cards, figure cards (figures and tables) and edges, all of which a clear removes. */
export const ArgumentGraphSizeSchema = z.strictObject({
  arguments: z.number().int().nonnegative(),
  figures: z.number().int().nonnegative(),
  edges: z.number().int().nonnegative(),
});
export type ArgumentGraphSize = z.infer<typeof ArgumentGraphSizeSchema>;

export const ARGUMENT_VIEW_ACTIONS = [
  "open_argument_graph",
  "select_argument",
  "exit_argument_graph",
] as const;
export function isArgumentViewAction(action: { action: string }): action is ArgumentViewAction {
  return (ARGUMENT_VIEW_ACTIONS as readonly string[]).includes(action.action);
}

/**
 * How many references of an argument library would stop resolving if a Work's argument file is replaced or removed
 * (sci-skills alignment Q32: told before the action, never repaired). The source of membership and citation counts is the
 * argument-library data layer (ticket 08); until it answers, `unknown` is what the card says. `member.broken` counts the
 * citations of cards the graph will no longer have (all of them for a clear; for a replace, the cards the new graph keeps
 * stay resolvable), and a file that cannot be read is told as `unreadable`, never counted as zero.
 *
 * A Work that is not in the link list can still be cited (an agent's own list, a member just removed, a reference written
 * ahead of the membership), so `not_member` carries the same optional count: absent means nothing was found and nothing
 * could not be read. A member also tells how many **links** (cross-paper connections, either end) and **Audit Notes** of the
 * link list point at cards that will be gone (absent: none): they would dangle in the link list, and a `rebuild` refuses it.
 */
export const CitationImpactSchema = z.discriminatedUnion("state", [
  z.strictObject({
    state: z.literal("not_member"),
    /** The places of proposals and Papers found to cite a card that will no longer exist (absent: none). */
    broken: z.number().int().positive().optional(),
    /** How many proposal and Paper files could not be read (absent: none). */
    unreadable: z.number().int().positive().optional(),
  }),
  z.strictObject({
    state: z.literal("member"),
    /** The places of proposals and Papers known to cite a card that will no longer exist. */
    broken: z.number().int().nonnegative(),
    /** How many proposal and Paper files could not be read (absent: none): the real number is at least `broken`. */
    unreadable: z.number().int().positive().optional(),
    /** Links of the link list with an end on a card that will be gone (absent: none); a link counts once. */
    links: z.number().int().positive().optional(),
    /** Audit Notes of the link list on a card that will be gone (absent: none). */
    notes: z.number().int().positive().optional(),
  }),
  z.strictObject({ state: z.literal("unknown") }),
]);
export type CitationImpact = z.infer<typeof CitationImpactSchema>;

/**
 * `GET /api/works/:workId/argument/impact?gone=<id>&renamed=<id>`: what a save that removes (`gone`) or gives a new id to
 * (`renamed`) cards leaves dangling. `citations` is the replace/clear card's own count (only what this save adds); `reading`
 * is the Work's own `reading.json`: entries naming a removed card dangle, those naming a renamed one are rewritten with the
 * save. `unusable`: it exists but cannot be read or does not fit its shape, and is left alone.
 */
export const ArgumentImpactSchema = z.object({
  fingerprint: z.string().nullable(),
  gone: z.array(z.string()),
  renamed: z.array(z.string()),
  citations: CitationImpactSchema,
  /**
   * A Paper's graph only (sci-skills-alignment ticket 14): how many Version folders (`vN/`) the Paper has, as far as known. Their outlines
   * name cards by id and no Version is read here, so the page says "N Versions are not looked into" and asks before a card
   * goes; absent on a Work's impact.
   */
  versions: z.number().int().nonnegative().optional(),
  /**
   * A Paper's graph only: whether `versions` is exact, "at least" (the folder holds more entries than are examined) or not
   * known (the folder cannot be listed; then there is no `versions`). Anything but `exact` is a reason to ask first.
   */
  versionsState: z.enum(["exact", "at_least", "unknown"]).optional(),
  /**
   * A Paper's graph only (ticket 22): how many outline entries of the Versions list the cards that go (or get a new id), and
   * from which Versions; absent on a Work's impact. When present it, not `versions`, decides whether to ask first.
   */
  outline: OutlineImpactSchema.optional(),
  reading: z.object({
    state: z.enum(["absent", "ok", "unusable"]),
    dangling: z.object({
      notes: z.number().int().nonnegative(),
      references: z.number().int().nonnegative(),
    }),
    rewritten: z.object({
      notes: z.number().int().nonnegative(),
      references: z.number().int().nonnegative(),
    }),
  }),
});
export type ArgumentImpact = z.infer<typeof ArgumentImpactSchema>;
