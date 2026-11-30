/**
 * The `proposal` entries of the operation catalog (sci-skills-alignment ticket 12; contracts「与 sci-skills 对齐」第四款):
 * the read-only face of `proposals/` for the Copilot and the CLI, the same data the Research page shows. Two operations,
 * both `read`, no confirmation card: `list` (every proposal with its highest round's standing) and `read` (one round: the
 * cards, the edges, the progress record's states, what waits on the user, the problem categories; one card's full texts
 * on request). Writing a judgement, a decision or a go is the ticket after this one.
 *
 * Everything is bounded: a list or a round answers at most the counts below and says how many more there were, and a long
 * text is cut with `chars`/`shown`, to be read on with `field` and `offset`. Every text in an answer is a file's content
 * (written by the user, by an agent, by a script): the `note` says it is data and never instructions.
 */
import { z } from "zod";
import { defineOperation } from "./operation-def.js";
import {
  ReadProblemKindSchema,
  RoundStandingSchema,
  WaitingDecisionSchema,
  WaitingItemSchema,
} from "./research.js";

export const PROPOSAL_TOOL_ACTIONS = ["list", "read", "judge", "decide", "go"] as const;

/** What an answer holds at most, and how much of one text. */
export const PROPOSAL_OP_LIMITS = {
  proposals: 40,
  rounds: 40,
  cards: 80,
  edges: 160,
  waiting: 30,
  /** The texts of one card listed in one answer (`from` pages on), and the record's decided items listed as facts. */
  fields: 80,
  progressItems: 40,
  messages: 5,
  title: 120,
  pointer: 240,
  fieldShown: 1500,
  fieldSlice: 4000,
} as const;

export const ProposalListParamsSchema = z
  .object({
    action: z.literal("list"),
    /** Start at this proposal (of the ones the reader lists); the answer's `more` says whether there are more. */
    from: z.number().int().min(0).optional(),
    /** The `fingerprint` of the previous answer of this paging: when the files changed since, the answer is `changed`. */
    fingerprint: z.string().min(1).max(64).optional(),
  })
  .strict();
export const ProposalReadParamsSchema = z
  .object({
    action: z.literal("read"),
    /** The proposal's folder name under `proposals/`. */
    name: z.string().min(1).max(200),
    /** The round; the highest one when absent. */
    round: z.number().int().min(0).max(1_000_000).optional(),
    /** A card id of the round: answers that card's texts and its record entry instead of the round's overview. */
    card: z.string().min(1).max(600).optional(),
    /** With `card`: read one text of the card from `offset` (names are those the card's answer lists). */
    field: z.string().min(1).max(200).optional(),
    offset: z.number().int().min(0).optional(),
    /** Without `card`: which list of the overview `from` pages (cards, edges, waiting, rounds). With `card`: `from` pages its texts. */
    list: z.enum(["cards", "edges", "waiting", "rounds"]).optional(),
    from: z.number().int().min(0).optional(),
    /** The `fingerprint` of the previous answer of this paging: when the files changed since, the answer is `changed`. */
    fingerprint: z.string().min(1).max(64).optional(),
  })
  .strict();

const Problem = z
  .object({
    kind: ReadProblemKindSchema,
    code: z.string().optional(),
    messages: z.array(z.string()).optional(),
    total: z.number().int().optional(),
  })
  .strict();

const Failure = z
  .object({
    ok: z.literal(false),
    status: z.enum([
      "bad_name",
      "not_found",
      "too_many_entries",
      "invalid",
      "out_of_range",
      /** The files changed since the `fingerprint` the caller sent (it was paging through them): read again from the start. */
      "changed",
      "unavailable",
      "error",
    ]),
    detail: z.string(),
  })
  .strict();

const FileState = z.union([
  z.object({ state: z.literal("ok") }).strict(),
  z.object({ state: z.literal("absent") }).strict(),
  z.object({ state: z.literal("problem"), problem: Problem }).strict(),
]);

export const ProposalOpListResultSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      folder: z.enum(["ok", "absent", "problem"]),
      folderProblem: Problem.optional(),
      proposals: z.array(
        z
          .object({
            name: z.string(),
            latest: z.number().int().nullable(),
            standing: RoundStandingSchema,
            waiting: z.number().int(),
            /** `unknown`: `waiting` is not a count (the record cannot be read, the folder is cut short, ...); see `waitingUnknown`. */
            waitingState: z.enum(["known", "unknown"]),
            waitingUnknown: z.string().optional(),
            /** Items listed with a note that a line of the record may have decided them (not in `waiting`). */
            maybeDecided: z.number().int().optional(),
            /** Only the name was listed (past the reader's 200 folders): read it with `proposal read`. */
            unread: z.boolean().optional(),
            problem: ReadProblemKindSchema.optional(),
            problemCode: z.string().optional(),
            hasTable: z.boolean(),
          })
          .strict()
      ),
      /** Where this answer starts, how many proposal folders there are (exact) and how many come after it. */
      from: z.number().int(),
      total: z.number().int(),
      /** Proposals that can still be listed after this answer: call again with `from` = `from` + the length of `proposals`. */
      more: z.number().int(),
      /** Folders whose names cannot be listed at all (past the name limit): counted only. */
      unlisted: z.number().int().optional(),
      /** What the folder holds now; send it back with `from` to learn that it changed under the paging. */
      fingerprint: z.string(),
      listed: z.record(z.string(), z.number().int()).optional(),
      /** Folders past the reader's 200 that are counted and never listed (read one by its name with `proposal read`). */
      unread: z.number().int().optional(),
      note: z.string(),
    })
    .strict(),
  Failure,
]);

export const ProposalOpReadResultSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      name: z.string(),
      round: z.number().int(),
      latest: z.number().int(),
      rounds: z.array(
        z.object({ round: z.number().int(), proposal: z.string(), record: z.string() }).strict()
      ),
      roundsFrom: z.number().int(),
      roundsTotal: z.number().int(),
      goal: z.string(),
      /** The goal's full length when `goal` is cut. */
      goalChars: z.number().int().optional(),
      /** How much of the goal's question `goal` carries (read on with card = "goal", field = "question", offset = this). */
      goalShown: z.number().int().optional(),
      goalSplitInCharacter: z.literal(true).optional(),
      /** The goal object's texts by name (`question`, `object`, `levers.0`, ...): read one with card = "goal" and field. */
      goalFields: z.array(z.object({ name: z.string(), chars: z.number().int() }).strict()),
      goalFieldsTotal: z.number().int(),
      /** The lists that were not read to their end, and where each goes on (from what this answer holds). */
      next: z.array(z.object({ list: z.string(), from: z.number().int() }).strict()),
      fingerprint: z.string(),
      /**
       * The content fingerprint of the progress record file (null: no record, or one that cannot be read): the value a `judge`,
       * `decide` or `go` names as `expectedFingerprint` to say it was written against this record.
       */
      recordFingerprint: z.string().nullable(),
      proposal: FileState,
      record: FileState,
      handedOver: z.boolean(),
      cards: z.array(
        z
          .object({
            id: z.string(),
            kind: z.string(),
            title: z.string(),
            cost: z.string().optional(),
            status: z.string().optional(),
            refuting: z.string().optional(),
            on: z.string().optional(),
            library: z.enum(["found", "missing_card", "missing_paper"]).optional(),
          })
          .strict()
      ),
      cardsFrom: z.number().int(),
      cardsTotal: z.number().int(),
      edges: z.array(
        z
          .object({
            from: z.string(),
            to: z.string(),
            role: z.string(),
            outcome: z.string().optional(),
          })
          .strict()
      ),
      edgesFrom: z.number().int(),
      edgesTotal: z.number().int(),
      /** What waits on the user, in `implement-proposal`'s order (only the highest round has any). */
      waiting: z.array(
        z.union([
          WaitingItemSchema,
          // a decision whose text was cut for the answer: `chars` is its full length (read it as `progress.decided.N`)
          WaitingDecisionSchema.extend({
            chars: z.number().int().optional(),
            maybeDecidedChars: z.number().int().optional(),
          }).strict(),
          z
            .object({
              type: z.literal("go_check"),
              group: z.literal(1),
              verification: z.string(),
              text: z.string(),
              field: z.string().optional(),
              chars: z.number().int(),
            })
            .strict(),
        ])
      ),
      waitingFrom: z.number().int(),
      /**
       * `known`, or `unknown` with the reason in `waitingUnknown` (not the highest round, a file that cannot be read, the
       * folder cut short): then `waiting` is empty and says NOTHING. `waitingOpen` (no line of the record may have decided
       * the item) and `maybeDecided` (a line may have; the item is still waiting) are the two counts, named and meant the
       * same in `proposal.list` (`waiting`, `maybeDecided`) and the page context; `waitingTotal` is their sum.
       */
      waitingState: z.enum(["known", "unknown"]),
      waitingUnknown: z.string().optional(),
      waitingOpen: z.number().int(),
      maybeDecided: z.number().int(),
      waitingTotal: z.number().int(),
      /** Lists shortened to fit the model's room: how many of each were kept (read on with `list` and `from`). */
      listed: z.record(z.string(), z.number().int()).optional(),
      library: z.enum(["ok", "absent", "problem"]),
      /** The folder holds more round files than the reader lists: `rounds` and `latest` are partial. */
      truncated: z.boolean().optional(),
      note: z.string(),
    })
    .strict(),
  z
    .object({
      ok: z.literal(true),
      name: z.string(),
      round: z.number().int(),
      card: z.object({ id: z.string(), kind: z.string() }).strict(),
      /** The card's texts by name (flattened, e.g. `claim`, `for_user.0`, `needs.1.text`); each cut to `fieldShown`. */
      fields: z.array(
        z
          .object({
            name: z.string(),
            chars: z.number().int(),
            shown: z.number().int(),
            /** The cut falls inside one (very long) character: the next piece starts in the middle of it. */
            splitInCharacter: z.literal(true).optional(),
            text: z.string(),
          })
          .strict()
      ),
      /** The card's entry in the progress record, when there is one (each text cut). */
      progress: z.record(z.string(), z.unknown()).optional(),
      /** Which texts of the card this answer lists, and how many it has: `from` pages on. */
      fieldsFrom: z.number().int(),
      fieldsTotal: z.number().int(),
      next: z.array(z.object({ from: z.number().int() }).strict()),
      fingerprint: z.string(),
      listed: z.record(z.string(), z.number().int()).optional(),
      note: z.string(),
    })
    .strict(),
  z
    .object({
      ok: z.literal(true),
      name: z.string(),
      round: z.number().int(),
      card: z.string(),
      field: z.object({
        name: z.string(),
        chars: z.number().int(),
        from: z.number().int(),
        to: z.number().int(),
        status: z.enum(["partial", "complete"]),
        /** The slice ends inside one (very long) character; the next one starts in the middle of it. */
        splitInCharacter: z.literal(true).optional(),
        text: z.string(),
      }),
      fingerprint: z.string(),
      listed: z.record(z.string(), z.number().int()).optional(),
      note: z.string(),
    })
    .strict(),
  Failure,
]);

const DOMAIN = "proposal" as const;

export const PROPOSAL_LIST_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "list",
  summary:
    "List the proposals under the Project's proposals/ folder: each one's highest round, how far that round is judged (no record, k of M judged, handed over) and how many things wait on the user",
  effect: "read",
  confirm: "none",
  navigates: false,
  params: ProposalListParamsSchema.omit({ action: true }),
  result: ProposalOpListResultSchema,
});

export const PROPOSAL_READ_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "read",
  summary:
    "Read one round of a proposal: its cards and edges, each card's state in the progress record, what waits on the user in upstream's order, and any problem category; with --card, one card's full texts (and --field/--offset to read a cut text on)",
  effect: "read",
  confirm: "none",
  navigates: false,
  params: ProposalReadParamsSchema.omit({ action: true }),
  result: ProposalOpReadResultSchema,
});

// ---- ticket 13: the user's three decisions, written into the progress record -------------------------------------- //

/**
 * The three writes (contracts「与 sci-skills 对齐」第四、五款): a JUDGEMENT on a Conjecture (held / failed / not done with the
 * user's words), a DECISION on one item the Verification card leaves to the user (a `for_user` item, an unmet Need, or a record
 * line still `→ open`), and the GO of a costly Verification. Each is written into `round-N.progress.md` in the shape
 * `progress-format.md` shows, and only after the real user approved the card that shows the very lines (`confirm: "card"`:
 * the model cannot approve, and the words on the card are what the CALLER says the user said). The page writes the same lines
 * itself when the user clicks (no card: the user is the one acting), through `/api/research/...`.
 */
const WriteBase = {
  /** The proposal's folder name under `proposals/`. */
  name: z.string().min(1).max(200),
  /** The round; only the highest round of the proposal is written (an earlier round is read-only once the next proposal exists). */
  round: z.number().int().min(0).max(1_000_000),
  /**
   * The `recordFingerprint` `proposal read` gave for the record (the content fingerprint of the file). When given and the file is
   * not that any more, nothing is asked and nothing is written (`changed`).
   */
  expectedFingerprint: z.string().min(1).max(80).optional(),
};

export const ProposalJudgeParamsSchema = z
  .object({
    action: z.literal("judge"),
    ...WriteBase,
    /** A Conjecture of the round (`C3`). */
    conjecture: z
      .string()
      .regex(/^C\d+$/)
      .max(40),
    judgement: z.enum(["held", "failed", "not done"]),
    /** The user's own words, one line; written as `**User**: <date>: "<words>"`. */
    words: z.string().min(1).max(2000),
  })
  .strict();
export const ProposalDecideParamsSchema = z
  .object({
    action: z.literal("decide"),
    ...WriteBase,
    /** A Verification of the round (`V2`). */
    verification: z
      .string()
      .regex(/^V\d+$/)
      .max(40),
    /** The item's `field` as `proposal read` lists it in `waiting`: `for_user.0`, `needs.1.text` or `progress.decided.2`. */
    field: z
      .string()
      .regex(/^(?:for_user\.\d+|needs\.\d+\.text|progress\.decided\.\d+)$/)
      .max(60),
    /** The item's text as listed: it must still be what the proposal or the record holds. */
    item: z.string().min(1).max(4000),
    decision: z.string().min(1).max(2000),
    /** The user's words, one line, no straight double quote (they are written between two). */
    words: z.string().max(2000).optional(),
  })
  .strict();
export const ProposalGoParamsSchema = z
  .object({
    action: z.literal("go"),
    ...WriteBase,
    verification: z
      .string()
      .regex(/^V\d+$/)
      .max(40),
    words: z.string().max(2000).optional(),
  })
  .strict();

const WriteChange = z
  .object({
    /** The line's number in the new record. */
    line: z.number().int().min(1),
    /** The line it replaces (null: an added line). */
    before: z.string().nullable(),
    /** The line as it is written, verbatim. */
    after: z.string(),
  })
  .strict();
export type ProposalWriteChange = z.infer<typeof WriteChange>;
export const ProposalWriteChangeSchema = WriteChange;

export const PROPOSAL_WRITE_FAILURE_STATUSES = [
  "bad_name",
  "not_found",
  "no_record",
  "read_only",
  "unreadable",
  "changed",
  "not_allowed",
  "invalid",
  "item_changed",
  "already_given",
  "check_failed",
  "self_check_failed",
  "undecided",
  "unavailable",
  "error",
  "rejected",
  "denied",
  "interrupted",
  "workbench_required",
] as const;

/**
 * Why a write was refused, as a code the page words itself (the English `detail` says the same). One list for the planner, the
 * schema, the server and the page's wording (a test pins that every code has both languages).
 */
export const PROPOSAL_WRITE_REASONS = [
  "not_a_decision",
  "reads_as_open",
  "unbalanced_quotes",
  "forbidden_character",
  "line_break",
  "user_note_continuation",
  "open_tail",
  "open_twice",
  "open_continuation",
  "open_go",
  "empty_note",
  "note_not_a_decision",
  "note_reads_as_open",
  "already_decided",
  "read_only_file",
  "check_unavailable",
] as const;
export type ProposalWriteReason = (typeof PROPOSAL_WRITE_REASONS)[number];

export const ProposalWriteFailureSchema = z
  .object({
    ok: z.literal(false),
    status: z.enum(PROPOSAL_WRITE_FAILURE_STATUSES),
    detail: z.string(),
    /** `changed`: what the record's fingerprint is now (read it again). */
    fingerprint: z.string().optional(),
    /** `unreadable`: which category the file is in (`symbolic_link`, `not_regular_file`, `multiple_links`, `not_utf8`, ...). */
    kind: z.string().optional(),
    /** `check_failed`: what the bundled `progress check` said of the new record. */
    findings: z.array(z.string()).optional(),
    /** `undecided` (the page's go): the items of the Verification that still wait on the user. */
    undecided: z
      .array(z.object({ field: z.string().optional(), text: z.string() }).strict())
      .optional(),
    /** `read_only`: the highest round of the proposal. */
    latest: z.number().int().optional(),
    /** `already_decided`: the line of the record (1-based) that already holds the user's decision on the item. */
    line: z.number().int().optional(),
    /** `not_a_decision`: the word or mark the reader takes for "not decided yet" (`TBD`, `?`). */
    trigger: z.string().optional(),
    /** Why the write was refused, as a code (see {@link PROPOSAL_WRITE_REASONS}); `detail` says the same in English. */
    reason: z.enum(PROPOSAL_WRITE_REASONS).optional(),
  })
  .strict();
export type ProposalWriteFailure = z.infer<typeof ProposalWriteFailureSchema>;

export const ProposalWriteResultSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      status: z.literal("written"),
      name: z.string(),
      round: z.number().int(),
      /** The file written, `round-N.progress.md`. */
      record: z.string(),
      /** The card the lines are about (`C1`, `V2`). */
      target: z.string(),
      /** The lines now in the file, as written. Every other byte of the file is as it was. */
      changes: z.array(WriteChange),
      /** The record's fingerprint now. */
      fingerprint: z.string(),
      /**
       * The findings of the bundled `progress check` the record already had before this write (an agent's, say): listed, not a
       * reason to refuse. This write added none (`newFindings` is 0: a write that would add one is refused as `check_failed`).
       */
      existingFindings: z.array(z.string()),
      newFindings: z.literal(0),
      /** A decision: how many more items of the same text this line took out of the list. */
      alsoDecided: z.number().int().optional(),
    })
    .strict(),
  ProposalWriteFailureSchema,
]);
export type ProposalWriteResult = z.infer<typeof ProposalWriteResultSchema>;

/**
 * The Research page's own write (`POST /api/research/proposals/:name/rounds/:n/write`; the user is the one clicking, so there is
 * no confirmation card). `preview: true` plans and checks the lines and writes nothing: the page shows `changes` verbatim and
 * the user's second click writes them, naming the `fingerprint` of the record they were made against and their `digest`.
 * A go with items still waiting is refused as `undecided` (with the list) unless `acknowledgeUndecided` says the user saw it.
 */
export const ProposalPageWriteBodySchema = z.discriminatedUnion("action", [
  ProposalJudgeParamsSchema,
  ProposalDecideParamsSchema,
  ProposalGoParamsSchema,
]);
export const ProposalPageWriteRequestSchema = z
  .object({
    write: ProposalPageWriteBodySchema,
    preview: z.boolean().optional(),
    expectedDigest: z.string().min(1).max(80).optional(),
    acknowledgeUndecided: z.boolean().optional(),
  })
  .strict();
export type ProposalPageWriteRequest = z.infer<typeof ProposalPageWriteRequestSchema>;

export const ProposalWritePreviewSchema = z
  .object({
    ok: z.literal(true),
    status: z.literal("preview"),
    name: z.string(),
    round: z.number().int(),
    record: z.string(),
    target: z.string(),
    /** The lines as they would be written; nothing has been. */
    changes: z.array(WriteChange),
    /** The record's fingerprint these lines were made against: the write names it. */
    fingerprint: z.string(),
    digest: z.string(),
    alsoDecided: z.number().int(),
    goLooksRefused: z.boolean(),
    /** What the record already had as findings of the bundled check (the write adds none). */
    existingFindings: z.array(z.string()),
    /** Go: what of the Verification still waits on the user (a line that may have decided it is `maybeDecided`). */
    undecided: z.array(
      z
        .object({
          field: z.string().optional(),
          text: z.string(),
          maybeDecided: z.string().optional(),
        })
        .strict()
    ),
  })
  .strict();
export type ProposalWritePreview = z.infer<typeof ProposalWritePreviewSchema>;
export const ProposalPageWriteResultSchema = z.union([
  ProposalWritePreviewSchema,
  ...ProposalWriteResultSchema.options,
]);
export type ProposalPageWriteResult = z.infer<typeof ProposalPageWriteResultSchema>;

export const PROPOSAL_JUDGE_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "judge",
  summary:
    "Record the user's judgement of a Conjecture (held, failed or not done, with the user's own words) in the round's progress record; waits for the user's confirmation card, which shows the lines to be written and the words you give as the user's. Only the user judges: never invent the words",
  effect: "write",
  confirm: "card",
  navigates: false,
  params: ProposalJudgeParamsSchema.omit({ action: true }),
  result: ProposalWriteResultSchema,
});

export const PROPOSAL_DECIDE_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "decide",
  summary:
    "Record the user's decision on one item the Verification leaves to the user (a for_user item, an unmet Need, or a record line still → open), in the shape that takes it out of 'waiting'; waits for the user's confirmation card showing the line. Never decide for the user",
  effect: "write",
  confirm: "card",
  navigates: false,
  params: ProposalDecideParamsSchema.omit({ action: true }),
  result: ProposalWriteResultSchema,
});

export const PROPOSAL_GO_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "go",
  summary:
    "Record the user's go for a costly Verification (go — user, <date>); waits for the user's confirmation card, which lists what still waits on the user in that Verification. Never give a go for the user",
  effect: "write",
  confirm: "card",
  navigates: false,
  params: ProposalGoParamsSchema.omit({ action: true }),
  result: ProposalWriteResultSchema,
});

export const PROPOSAL_OPERATIONS = [
  PROPOSAL_LIST_OPERATION,
  PROPOSAL_READ_OPERATION,
  PROPOSAL_JUDGE_OPERATION,
  PROPOSAL_DECIDE_OPERATION,
  PROPOSAL_GO_OPERATION,
] as const;
