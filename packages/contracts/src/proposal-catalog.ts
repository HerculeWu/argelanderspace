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

export const PROPOSAL_TOOL_ACTIONS = ["list", "read"] as const;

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

export const PROPOSAL_OPERATIONS = [PROPOSAL_LIST_OPERATION, PROPOSAL_READ_OPERATION] as const;
