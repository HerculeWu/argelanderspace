/**
 * Proposals and their progress records, read-only (sci-skills-alignment ticket 12; contracts「与 sci-skills 对齐」第四款,
 * ADR 0016). `proposals/<name>/round-N.json`, `round-N.progress.md` and `table.md` are plain files in the Project folder
 * (outside the data directory) written by external agents with sci-skills; the workbench reads and watches them and never
 * writes them in this ticket. The formats are upstream's (`research-proposal/proposal-output.md`,
 * `implement-proposal/progress-format.md`); a file this build cannot take is reported by CATEGORY and is neither parsed,
 * repaired nor taken for absent.
 *
 * This file holds the vocabulary of the read: the limits, the categories, the shapes the HTTP routes answer with and the
 * WebSocket message that says `proposals/` changed. The card content of a round is upstream's and is kept loose (the
 * schema that decides it is the bundled `proposal.schema.json`, applied by the server).
 */
import { z } from "zod";
import { validate } from "./sci-skills/json-schema.mjs";

/** The folder inside the Project root that holds the proposals. */
export const PROPOSALS_DIR = "proposals";
/** `round-N.json` (the proposal), `round-N.progress.md` (its record), `round-N.canvas` (a round not yet converted). */
export const ROUND_FILE_PATTERN = /^round-(\d+)\.json$/;
export const PROGRESS_FILE_PATTERN = /^round-(\d+)\.progress\.md$/;
export const CANVAS_FILE_PATTERN = /^round-(\d+)\.canvas$/;
/** The overview of a proposal that `research-proposal` writes beside its rounds; the workbench lists it and can open it. */
export const TABLE_FILE = "table.md";

/**
 * Bounds of every read and of the watch of `proposals/` (documented in `docs/research.md`). Depth is two levels:
 * `proposals/<name>/<file>`; a folder inside a proposal's folder (`notes/`, ...) is not entered, a symbolic link is never
 * followed and a thing that is not a regular file is never opened (a pipe would block the process).
 */
export const RESEARCH_LIMITS = {
  /** Proposal folders listed; more are not read (the answer says so). */
  maxProposals: 200,
  /** Folder NAMES enumerated past the ones read (asked for by the operations only): a name is not a read of its folder. */
  maxProposalNames: 5000,
  /** Entries examined in one proposal's folder; more are not read (the answer says so). */
  maxEntries: 500,
  /** The most a round file, a record or the table may weigh to be read: 32 MiB, as the reference counter's. */
  fileMaxBytes: 32 * 1024 * 1024,
  /** The most a file opened from a pointer (`GET /api/research/file`) may weigh: 1 MiB, text only. */
  openMaxBytes: 1024 * 1024,
  /** Messages kept of a schema or format verdict. */
  maxMessages: 20,
} as const;

/** The research views a Proposal's round is read as: the five layers of upstream's viewer, bottom to top. */
export const PROPOSAL_CARD_KINDS = [
  "library",
  "motivation",
  "discussion",
  "benchmark",
  "result",
  "verification",
  "conjecture",
  "outlook",
] as const;
export type ProposalCardKind = (typeof PROPOSAL_CARD_KINDS)[number];

export const VERIFICATION_STATUSES = [
  "not started",
  "in progress",
  "waiting",
  "done",
  "dropped",
] as const;
export const CONJECTURE_STATUSES = ["open", "result in", "held", "failed", "not done"] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];
export type ConjectureStatus = (typeof CONJECTURE_STATUSES)[number];
export const JUDGED_STATUSES = ["held", "failed", "not done"] as const;

// ---- Why a file could not be taken --------------------------------------------------------------- //

/**
 * The category of a file or folder the read could not take, reported as it is:
 * - `symbolic_link`, `not_regular_file` (a folder, a pipe, a device in a file's place): not opened;
 * - `unreadable`: the system refused (`code` names it: `EACCES`, `EIO`, ...);
 * - `too_large`: over `RESEARCH_LIMITS.fileMaxBytes`, not read;
 * - `not_utf8`, `not_json`: the bytes are not what the file's kind is;
 * - `unknown_version`: a round file whose `version` is not 1;
 * - `schema_invalid`: a round file that fails the bundled proposal schema (`messages` says where);
 * - `unchecked`: the bundled schema could not be applied (no bundled research skills, or a copy that is not the pinned
 *   one), so the file was not trusted;
 * - `bad_format`: a progress record that is not in upstream's layout (`messages` says how);
 * - `canvas_only`: a round that exists only as an Obsidian canvas (convert it with `proposal convert`);
 * - `too_many_entries`: a folder with more entries than the limit;
 * - `changed_while_reading`: the file was replaced while it was being read (an editor's write-a-temporary-then-rename save)
 *   and stayed so across the retries; it is not a link, try again.
 */
export const ReadProblemKindSchema = z.enum([
  "symbolic_link",
  "not_regular_file",
  "unreadable",
  "too_large",
  "not_utf8",
  "not_json",
  "unknown_version",
  "schema_invalid",
  "unchecked",
  "bad_format",
  "canvas_only",
  "too_many_entries",
  "changed_while_reading",
]);
export type ReadProblemKind = z.infer<typeof ReadProblemKindSchema>;

export const ReadProblemSchema = z
  .object({
    kind: ReadProblemKindSchema,
    /** The system's error code of an `unreadable` file. */
    code: z.string().optional(),
    /** What is wrong, in the checker's own words (the first `maxMessages`). */
    messages: z.array(z.string()).optional(),
    /** How many messages there were in all, when more than shown. */
    total: z.number().int().optional(),
  })
  .strict();
export type ReadProblem = z.infer<typeof ReadProblemSchema>;

/** A thing read from disk: its value, nothing there, or why it cannot be taken. `absent` is only ENOENT. */
export type ReadOutcome<T> =
  | { state: "ok"; value: T }
  | { state: "absent" }
  | { state: "problem"; problem: ReadProblem };
const outcome = <T extends z.ZodType>(value: T) =>
  z.discriminatedUnion("state", [
    z.object({ state: z.literal("ok"), value }).strict(),
    z.object({ state: z.literal("absent") }).strict(),
    z.object({ state: z.literal("problem"), problem: ReadProblemSchema }).strict(),
  ]);

// ---- The proposal round (upstream's `round-N.json`, kept loose) ------------------------------------ //

/** A card as upstream writes it; the fields beyond `id` and `kind` depend on the kind (proposal-output.md). */
export const ProposalCardSchema = z.object({ id: z.string(), kind: z.string() }).loose();
export type ProposalCard = z.infer<typeof ProposalCardSchema>;
export const ProposalEdgeSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    role: z.string(),
    outcome: z.string().optional(),
  })
  .loose();
export type ProposalEdge = z.infer<typeof ProposalEdgeSchema>;
export const ProposalRoundSchema = z
  .object({
    version: z.literal(1),
    name: z.string(),
    round: z.number().int(),
    goal: z.record(z.string(), z.unknown()),
    cards: z.array(ProposalCardSchema),
    edges: z.array(ProposalEdgeSchema),
  })
  .loose();
export type ProposalRound = z.infer<typeof ProposalRoundSchema>;

// ---- The progress record (upstream's `round-N.progress.md`) ------------------------------------------ //

/** One line under **Decided**: the decision as written, whether it is still `→ open`, whether it is the go. */
export const DecidedItemSchema = z
  .object({
    text: z.string(),
    open: z.boolean(),
    go: z.boolean(),
    /**
     * The indented or otherwise unmarked lines that follow the item (upstream's `listField` drops them). They are not
     * parsed: an item that has some is never taken for a letter-for-letter decision. Absent when there are none.
     */
    continuation: z.array(z.string()).optional(),
  })
  .strict();
export type DecidedItem = z.infer<typeof DecidedItemSchema>;

export const VerificationProgressSchema = z
  .object({
    id: z.string(),
    status: z.enum(VERIFICATION_STATUSES),
    /** **on**: the pointer, as written. */
    on: z.string().nullable(),
    /** **design**: the fingerprint line, as written. */
    design: z.string().nullable(),
    decided: z.array(DecidedItemSchema),
    results: z.array(z.string()),
    deviations: z.array(z.string()),
  })
  .strict();
export type VerificationProgress = z.infer<typeof VerificationProgressSchema>;

/** What the Result line says of the criterion, read off its letter: `met`, `not met`, `cannot be read`, or not said. */
export const REFUTING_CONDITIONS = ["met", "not met", "cannot be read"] as const;

export const ConjectureProgressSchema = z
  .object({
    id: z.string(),
    status: z.enum(CONJECTURE_STATUSES),
    /** **claim + criterion**: the fingerprint line, as written. */
    fingerprint: z.string().nullable(),
    /** **Result**: as written. */
    result: z.string().nullable(),
    refuting: z.enum(REFUTING_CONDITIONS).nullable(),
    /** **User**: the judgement as written (date and the user's words). */
    user: z.string().nullable(),
    /** **from round k**: the carried-over line (the round k and what follows the colon, as written). */
    fromRound: z.object({ round: z.number().int(), text: z.string() }).strict().nullable(),
  })
  .strict();
export type ConjectureProgress = z.infer<typeof ConjectureProgressSchema>;

export const ProgressRecordSchema = z
  .object({
    /** The first line, as written. */
    title: z.string(),
    verifications: z.array(VerificationProgressSchema),
    conjectures: z.array(ConjectureProgressSchema),
    /** The Log lines, as written, oldest first. */
    log: z.array(z.string()),
    /** Every `### C<n>` heading reads held, failed or not done (and there is at least one). */
    handedOver: z.boolean(),
    /**
     * The content fingerprint of the file's bytes as they were read (ticket 13): a write of the user's decision names it and is
     * refused when the file is not that any more. Absent on a record that was parsed from text rather than read from the file.
     */
    fingerprint: z.string().optional(),
  })
  .strict();
export type ProgressRecord = z.infer<typeof ProgressRecordSchema>;

/**
 * Whether what waits on the user is KNOWN for a round: `known` (the list, possibly empty, is read off the proposal and its
 * record, or the proposal alone when no record was started), or `unknown` with the reason: the round is not the highest
 * (`not_latest`), the folder was cut short (`truncated`), or one of its files cannot be taken (`proposal_<category>`,
 * `record_<category>`, `no_round`). An unknown state is never shown or told as "nothing is waiting".
 */
export const WaitingStateSchema = z.union([
  z.object({ state: z.literal("known") }).strict(),
  z.object({ state: z.literal("unknown"), reason: z.string() }).strict(),
]);
export type WaitingState = z.infer<typeof WaitingStateSchema>;

// ---- What waits on the user --------------------------------------------------------------------------- //

/**
 * What waits on the user, in the order `implement-proposal` gives (its "Waiting on you"): 1 decisions holding a Verification
 * (an item still `→ open`, a `for_user` item or an unmet Need of the card the record does not speak of, a go a costly
 * Verification has not got), 2 judgements other work depends on (a `benchmark`
 * Conjecture, one that feeds another Verification or Conjecture), 3 the other results that are in. The list is read off the
 * files as they are (core `research/waiting.ts` says how).
 */
export const WaitingDecisionSchema = z
  .object({
    type: z.literal("decision"),
    group: z.literal(1),
    verification: z.string(),
    text: z.string(),
    /**
     * Where it comes from: the record's **Decided** (an item still `→ open`, the default), or the proposal card's
     * `for_user` list or an unmet `needs` item that the record does not speak of yet.
     */
    source: z.enum(["record", "for_user", "need"]).optional(),
    /** A Need that names other Verifications of the round (`V2`): the item is listed and says it may wait on them. */
    waitingOn: z.array(z.string()).optional(),
    /**
     * A line of the record's **Decided** that is signed by the user, has no open marker and mentions this item: it MAY have
     * decided it (the line, verbatim). The item stays listed; only a line that repeats the item letter for letter takes it
     * out of the list (core `research/waiting.ts`).
     */
    maybeDecided: z.string().optional(),
    /** The card field this item's text is read from (`for_user.0`, `needs.1.text`, `progress.decided.2`), to read it whole. */
    field: z.string().optional(),
    /** Where the line of `maybeDecided` is read whole: `progress.decided.N`. */
    maybeDecidedField: z.string().optional(),
    /** The line of `maybeDecided` has continuation lines that are not parsed: "this line has a continuation, not read". */
    maybeDecidedContinued: z.boolean().optional(),
  })
  .strict();
export const WaitingItemSchema = z.discriminatedUnion("type", [
  WaitingDecisionSchema,
  z.object({ type: z.literal("go"), group: z.literal(1), verification: z.string() }).strict(),
  /**
   * The record has the go (`go — user, <date>`), but the user's words in that line read like a refusal: a prompt to check
   * it. The line still counts as the go.
   */
  z
    .object({
      type: z.literal("go_check"),
      group: z.literal(1),
      verification: z.string(),
      text: z.string(),
      field: z.string().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("judgement"),
      group: z.union([z.literal(2), z.literal(3)]),
      conjecture: z.string(),
    })
    .strict(),
]);
export type WaitingItem = z.infer<typeof WaitingItemSchema>;

// ---- HTTP: the list ---------------------------------------------------------------------------------------- //

/** How far the highest round has come (`progress.mjs status`: no record, k of M judged, handed over). */
export const RoundStandingSchema = z.discriminatedUnion("state", [
  /** There is a round file and no record. */
  z.object({ state: z.literal("no_record") }).strict(),
  z
    .object({
      state: z.literal("judged"),
      judged: z.number().int(),
      total: z.number().int(),
    })
    .strict(),
  z.object({ state: z.literal("handed_over"), total: z.number().int() }).strict(),
  /** The round file or its record cannot be taken: see the entry's `problems`. */
  z.object({ state: z.literal("unknown") }).strict(),
  /** No round file at all. */
  z.object({ state: z.literal("no_round") }).strict(),
]);
export type RoundStanding = z.infer<typeof RoundStandingSchema>;

export const RoundEntrySchema = z
  .object({
    round: z.number().int(),
    /**
     * `round-N.json`: `present`, `absent`, or the category of a file that is not takeable (a link, a pipe in its place; a
     * canvas-only round says `canvas_only`). Only the highest round's files are read in full for the list, so a round
     * below it is `present` when a regular file is there, whatever its content.
     */
    proposal: z.enum(["present", "absent"]).or(ReadProblemKindSchema),
    /** `round-N.progress.md`, as `proposal`. */
    record: z.enum(["present", "absent"]).or(ReadProblemKindSchema),
  })
  .strict();
export type RoundEntry = z.infer<typeof RoundEntrySchema>;

export const ProposalEntrySchema = z
  .object({
    name: z.string(),
    /** The folder itself could not be taken (a link, unreadable): nothing below it was read. */
    problem: ReadProblemSchema.optional(),
    rounds: z.array(RoundEntrySchema),
    /** The highest round number, whatever state its files are in. */
    latest: z.number().int().nullable(),
    standing: RoundStandingSchema,
    /**
     * How many things wait on the user in the highest round and have no line of the record that may have decided them
     * (`maybeDecided` counts the ones that have: they are listed too; core `research/waiting.ts`).
     */
    waiting: z.number().int(),
    maybeDecided: z.number().int().optional(),
    /** Whether `waiting` is known at all: with `unknown` the number is 0 and means nothing. */
    waitingState: WaitingStateSchema,
    /** The highest round's conjectures by status (for a bar), when its record was taken. */
    conjectures: z.record(z.string(), z.number().int()).optional(),
    /** `table.md`: present (its size), absent, or why it is not taken. */
    table: z.union([
      z.object({ state: z.literal("present"), bytes: z.number().int() }).strict(),
      z.object({ state: z.literal("absent") }).strict(),
      z.object({ state: z.literal("problem"), problem: ReadProblemSchema }).strict(),
    ]),
    /** More entries than the limit: the rest of the folder was not read. */
    truncated: z.boolean().optional(),
  })
  .strict();
export type ProposalEntry = z.infer<typeof ProposalEntrySchema>;

export const ProposalListResultSchema = z
  .object({
    ok: z.literal(true),
    /** `proposals/` itself: absent, not takeable, or listed. */
    folder: z.union([
      z.object({ state: z.literal("absent") }).strict(),
      z.object({ state: z.literal("problem"), problem: ReadProblemSchema }).strict(),
      z.object({ state: z.literal("ok") }).strict(),
    ]),
    proposals: z.array(ProposalEntrySchema),
    /** More folders than the limit: the rest were not listed. */
    truncated: z.boolean(),
    /** How many proposal folders `proposals/` holds (exact; listed or not). Absent when it could not be listed. */
    total: z.number().int().optional(),
    /**
     * Only when asked for (`ResearchReadOptions.listUnread`): the names of the folders past the ones read, in order, at
     * most `RESEARCH_LIMITS.maxProposalNames` of them (`total` says whether the list is the whole rest).
     */
    unreadNames: z.array(z.string()).optional(),
  })
  .strict();
export type ProposalListResult = z.infer<typeof ProposalListResultSchema>;

// ---- HTTP: one round ----------------------------------------------------------------------------------------- //

/**
 * Where each `library` card of a round stands against the Project's `library.json` (resolved at read time, never stored):
 * `found`, `missing_card` (the paper is a member and has no such card), `missing_paper` (no such paper in the library).
 * `state` says whether `library.json` could be used at all: `absent` and `problem` leave every card unresolved, which is not
 * the same as dangling.
 */
export const LibraryResolutionSchema = z
  .object({
    state: z.enum(["ok", "absent", "problem"]),
    problem: ReadProblemSchema.optional(),
    cards: z.record(z.string(), z.enum(["found", "missing_card", "missing_paper"])),
  })
  .strict();
export type LibraryResolution = z.infer<typeof LibraryResolutionSchema>;

export const RoundResultSchema = z
  .object({
    ok: z.literal(true),
    name: z.string(),
    round: z.number().int(),
    /** The highest round number of the proposal; only that round has things waiting on the user. */
    latest: z.number().int(),
    rounds: z.array(RoundEntrySchema),
    proposal: outcome(ProposalRoundSchema),
    record: outcome(ProgressRecordSchema),
    /** Empty unless `waitingState` is `known`: with `unknown` the list says nothing (it is not "nothing waits"). */
    waiting: z.array(WaitingItemSchema),
    /** Whether `waiting` is known: only the highest round, its proposal taken, its record taken or not yet started. */
    waitingState: WaitingStateSchema,
    /** The round's library cards looked up in the argument library (empty `cards` when the proposal was not taken). */
    library: LibraryResolutionSchema,
    table: z.union([
      z.object({ state: z.literal("present"), bytes: z.number().int() }).strict(),
      z.object({ state: z.literal("absent") }).strict(),
      z.object({ state: z.literal("problem"), problem: ReadProblemSchema }).strict(),
    ]),
    /**
     * The folder holds more files that matter than `RESEARCH_LIMITS.maxEntries`: the list of rounds is partial, `latest` is
     * only the highest known, and nothing is listed as waiting.
     */
    truncated: z.boolean().optional(),
  })
  .strict();
export type RoundResult = z.infer<typeof RoundResultSchema>;

export const ResearchFailureSchema = z
  .object({
    ok: z.literal(false),
    status: z.enum(["bad_name", "not_found", "error", "too_many_entries"]),
    detail: z.string(),
  })
  .strict();
export type ResearchFailure = z.infer<typeof ResearchFailureSchema>;
export const RoundReadResultSchema = z.union([RoundResultSchema, ResearchFailureSchema]);

// ---- HTTP: the bundled scripts' findings ------------------------------------------------------------------------ //

/**
 * One run of an upstream check, as it ended (the findings are the script's own lines):
 * - `ok`: it ran and found nothing (`lines` is its output, `ok <path>`);
 * - `findings`: it ran and reported problems (its error lines; for a warning-only run, `warnings` too);
 * - `not_run`: it could not be run, and `reason` says why (no library.json for `proposal check`, no bundled copy, ...);
 * - `failed`: it ended abnormally (timeout, crash); the lines are what it said.
 */
export const CheckRunSchema = z
  .object({
    state: z.enum(["ok", "findings", "not_run", "failed"]),
    lines: z.array(z.string()),
    warnings: z.array(z.string()),
    reason: z.string().optional(),
  })
  .strict();
export type CheckRun = z.infer<typeof CheckRunSchema>;

export const RoundChecksResultSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      name: z.string(),
      round: z.number().int(),
      /** `proposal.mjs check round-N.json library.json`. */
      proposal: CheckRunSchema,
      /** `progress.mjs check round-N.progress.md`. */
      record: CheckRunSchema,
      /** `progress.mjs align round-N.json round-N.progress.md`. */
      align: CheckRunSchema,
    })
    .strict(),
  ResearchFailureSchema,
]);
export type RoundChecksResult = z.infer<typeof RoundChecksResultSchema>;

// ---- HTTP: open a file a pointer names ----------------------------------------------------------------------------- //

/** `GET /api/research/file?path=…`: the text of a file of the Project, for a pointer or `table.md`. */
export const ResearchFileResultSchema = z.union([
  z
    .object({ ok: z.literal(true), path: z.string(), text: z.string(), bytes: z.number().int() })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      status: z.enum([
        "bad_path",
        "outside_project",
        "not_allowed",
        /** The file has several hard links: another name of it may lie outside the Project, so it is not opened. */
        "multiple_links",
        "not_found",
        "binary",
        "problem",
      ]),
      detail: z.string(),
      problem: ReadProblemSchema.optional(),
    })
    .strict(),
]);
export type ResearchFileResult = z.infer<typeof ResearchFileResultSchema>;

// ---- The Copilot's page context ------------------------------------------------------------------------------------ //

/**
 * What the Research page tells the Copilot (small and bounded, no text of a file): which proposal and round are open, how
 * many things wait on the user there, which card is selected (its id and kind), and whether the round's two files could be
 * taken (`ok`, `absent` or a problem category). The texts are for the `proposal` tool to read on demand. `phase` is
 * `ready` once the list has loaded.
 */
export const ResearchPageSchema = z
  .object({
    /** `loading` before the first answer; `failed`: the request for the list failed (nothing is known); `ready` once it answered. */
    phase: z.enum(["loading", "ready", "failed"]),
    /**
     * How `proposals/` itself reads: `ok`, `absent`, a problem category (`symbolic_link`, `unreadable`, ...), `failed`
     * (the request failed) or `loading`. A list of 0 proposals means "none" only when this is `ok` or `absent`.
     */
    listState: z.string().max(40),
    /** Proposal folders in the list. */
    proposals: z.number().int().nonnegative(),
    open: z
      .object({
        name: z.string().max(200),
        /** The name was longer than 200 characters and is cut here. */
        nameCut: z.boolean().optional(),
        round: z.number().int().nonnegative(),
        /** The highest round; null while this round has not been read or when the list could not say. */
        latest: z.number().int().nonnegative().nullable(),
        proposalFile: z.string().max(40),
        recordFile: z.string().max(40),
        /** Items with no line of the record that may have decided them; `maybeDecided` counts the listed others. */
        waiting: z.number().int().nonnegative(),
        maybeDecided: z.number().int().nonnegative().optional(),
        /** `unknown`: `waiting` is not a count (not read, not the highest round, a file that cannot be taken). */
        waitingState: z.enum(["known", "unknown"]),
        judged: z
          .object({ judged: z.number().int().nonnegative(), total: z.number().int().nonnegative() })
          .strict()
          .nullable(),
      })
      .strict()
      .nullable(),
    selected: z
      .object({
        id: z.string().max(600),
        /** The id was longer than 600 characters and is cut here (one long id must not void the whole page context). */
        idCut: z.boolean().optional(),
        kind: z.string().max(40),
      })
      .strict()
      .nullable(),
    /**
     * The Paper open in the page (sci-skills-alignment ticket 14), instead of a proposal round: its folder name, the card
     * selected (id and kind), the graph's fingerprint and counts, and how each file reads. No card text. A count the page
     * could not read is `null` (never 0); a name or id longer than its bound is cut and says so. `phase` is `ready` once the
     * Paper's read answered, `failed` when the request failed (nothing is known), `loading` before. Absent when no Paper is
     * open (and in a view of an older build).
     */
    paper: z
      .object({
        phase: z.enum(["loading", "ready", "failed"]),
        name: z.string().max(200),
        nameCut: z.boolean().optional(),
        /** `ok`, `absent`, a problem category (`schema_invalid`, `unknown_version`, `not_json`, ...), `failed` or `loading`. */
        argumentFile: z.string().max(40),
        paperMdFile: z.string().max(40),
        fingerprint: z
          .string()
          .regex(/^[0-9a-f]{64}$/)
          .nullable(),
        cards: z.number().int().nonnegative().nullable(),
        edges: z.number().int().nonnegative().nullable(),
        versions: z.number().int().nonnegative().nullable(),
        selected: z
          .object({
            id: z.string().max(600),
            idCut: z.boolean().optional(),
            kind: z.string().max(40),
          })
          .strict()
          .nullable(),
      })
      .strict()
      .nullable()
      .optional(),
  })
  .strict();
export type ResearchPage = z.infer<typeof ResearchPageSchema>;
/** The Paper part of the page context (ticket 14). */
export type ResearchPaperPage = NonNullable<ResearchPage["paper"]>;

// ---- WebSocket ------------------------------------------------------------------------------------------------------ //

/**
 * A file under `proposals/` changed (an external agent, a hand edit): the page reads the list and the open round again.
 * `names` are the proposal folders that changed; empty when `proposals/` itself appeared, vanished or changed shape.
 */
export const WsProposalsChangedSchema = z.object({
  type: z.literal("proposals.changed"),
  names: z.array(z.string()),
  /** ISO-8601 timestamp. */
  at: z.string(),
});
export type WsProposalsChanged = z.infer<typeof WsProposalsChangedSchema>;

// ---- Validation ------------------------------------------------------------------------------------------------------ //

/**
 * The problems of `value` against a JSON Schema, one line each, worded exactly as upstream's `proposal.mjs`
 * `schemaProblems` words them (`card "V1": needs.0.met must be …`, `cards.2 …` for a card without an id, `the file …`), on
 * the same verbatim validator the argument files use. The SCHEMA is not carried here: the server takes it from the
 * bundled, hash-checked `research-proposal/schema/proposal.schema.json`, so a later pinned commit cannot drift from what
 * this validates with.
 */
export function schemaProblemLines(schema: unknown, value: unknown): string[] {
  const cards = (value as { cards?: unknown } | null)?.cards;
  return validate(schema, value).map((e) => {
    const [top, index, ...rest] = e.path;
    const item =
      top === "cards" && typeof index === "number" && Array.isArray(cards)
        ? (cards[index] as { id?: unknown } | undefined)
        : undefined;
    const where = item?.id
      ? `card ${JSON.stringify(item.id)}${rest.length ? `: ${rest.join(".")}` : ""}`
      : e.path.length
        ? e.path.join(".")
        : "the file";
    return `${where} ${e.message}${e.rule ? ` (${e.rule})` : ""}`;
  });
}
