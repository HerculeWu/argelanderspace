/**
 * Argument-domain entries of the operation catalog (release-0.2 ticket 08; moved to the shared schema by sci-skills
 * alignment ticket 05): the business operations on a Work's argument file (论证图) that the Copilot `argument` tool and
 * the CLI share: the read, the edits of one card or one edge, the whole-graph replace and clear, `reading.json` (Audit
 * Notes and reference entries), the argument check and the read-only view of an old-format graph. Their parameters are
 * the action schemas of `argument-copilot.ts`.
 *
 * Not here: the interface actions `select` and `exit` (they only change what one browser tab shows) and `guide` (the
 * Copilot's own method text, which speaks of the Copilot's reader tool; external agents get their method from the
 * skills). Opening a graph is `argument.open` of the navigation catalog (`argelanderspace open argument-graph`).
 *
 * The CLI commands `argument get` and `argument put` are not catalog entries and no longer read or write any graph: they
 * answer one fixed line pointing here (docs/contracts.md "CLI 论证图命令冻结契约" and "与 sci-skills 对齐" 第二款).
 */
import { z } from "zod";
import {
  ArgumentToolAddEdgeSchema,
  ArgumentToolCheckSchema,
  ArgumentToolClearSchema,
  ArgumentToolCreateSchema,
  ArgumentToolDeleteSchema,
  ArgumentToolReadLegacySchema,
  ArgumentToolReadReadingSchema,
  ArgumentToolReadSchema,
  ArgumentToolRemoveEdgeSchema,
  ArgumentToolReplaceSchema,
  ArgumentToolUndoDeleteSchema,
  ArgumentToolUpdateSchema,
  ArgumentToolWriteReadingSchema,
} from "./argument-copilot.js";
import { defineOperation } from "./operation-def.js";

const Count = z.number().int().nonnegative();

/**
 * Why an argument operation did not do what was asked; every one is an answer, not an exception. `conflict` carries the
 * stored file's `currentFingerprint` (`"none"`: there is no file) and a `latest` page to rebase on; `declined` is the
 * Copilot conversation's card refused, `denied` the workbench card refused for an external agent (the CLI exits 3);
 * `workbench_required` is the answer of a replace or clear that needs a card when no workbench runs; `expired` the file
 * changed after the card was shown; `interrupted` the asker left while the card waited. `invalid` carries the shared
 * schema's problems (`issues`), `rejected` a refusal that is not a schema problem (an edge onto itself, a `paper.id`
 * that is not the cite key).
 */
export const ArgumentFailureResultSchema = z
  .object({
    ok: z.literal(false),
    status: z.enum([
      "not_found",
      "rejected",
      "invalid",
      "conflict",
      "expired",
      "unsupported",
      "error",
      "unknown",
      "declined",
      "denied",
      "workbench_required",
      "interrupted",
    ]),
    detail: z.string(),
    currentFingerprint: z.string().optional(),
    issues: z.array(z.unknown()).optional(),
    latest: z.unknown().optional(),
    latestOmitted: z.string().optional(),
    gap: z.object({ bytes: Count }).passthrough().optional(),
  })
  .passthrough();

/** A read: the file (in parts) or one text of one card; `fingerprint` is what every write must name (`"none"`: no file). */
export const ArgumentReadResultSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      status: z.literal("ok"),
      fingerprint: z.string(),
      work: z.object({ id: z.string(), title: z.string() }).passthrough(),
      note: z.string(),
    })
    .passthrough(),
  ArgumentFailureResultSchema,
]);

/** An edit that was written: the new fingerprint and the counts (`create` adds `id`, `delete` adds `removed`). */
export const ArgumentWriteResultSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      status: z.enum(["ok", "noop"]),
      fingerprint: z.string(),
      counts: z.object({ arguments: Count, figures: Count, edges: Count }).strict(),
      id: z.string().optional(),
      removed: z.object({ id: z.string(), title: z.string(), edges: Count }).strict().optional(),
      note: z.string().optional(),
      detail: z.string().optional(),
    })
    .strict(),
  ArgumentFailureResultSchema,
]);

/** `reading.json`: absent, usable or present but unusable, with the fingerprint a write must name. */
export const ArgumentReadingResultSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      status: z.literal("ok"),
      fingerprint: z.string(),
      reading: z.unknown(),
      state: z.enum(["absent", "ok", "invalid"]),
      problems: z.array(z.string()).optional(),
      note: z.string(),
    })
    .passthrough(),
  ArgumentFailureResultSchema,
]);

export const ArgumentReadingWriteResultSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      status: z.enum(["ok", "noop"]),
      fingerprint: z.string(),
      note: z.string().optional(),
    })
    .strict(),
  ArgumentFailureResultSchema,
]);

/** One finding of the argument check. */
export const ArgumentFindingSchema = z
  .object({
    severity: z.enum(["error", "warning"]),
    /** `library check` (the bundled script's line) or `workbench` (what only the workbench can see). */
    source: z.enum(["library_check", "workbench"]),
    message: z.string(),
    /** Card ids the message names. */
    cards: z.array(z.string()),
  })
  .strict();
export type ArgumentFinding = z.infer<typeof ArgumentFindingSchema>;

export const ArgumentCheckResultSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      status: z.literal("ok"),
      fingerprint: z.string(),
      findings: z.array(ArgumentFindingSchema),
      counts: z.object({ errors: Count, warnings: Count }).strict(),
      /**
       * Whether the bundled script's graph rules (cycles, Ends, paths, Audit Notes) ran. Only `ran` says they were
       * checked. `partial`: the script stopped at an earlier finding (a dangling or repeated edge, a `reading.json`
       * problem, ...) and reported nothing of cycles, Ends or paths; the note names that finding. `not_run`: no argument
       * file, no script runner, an unreadable `reading.json`, a crash, a timeout or an interruption. In both the findings
       * are not "everything is fine".
       */
      graphRules: z.enum(["ran", "partial", "not_run"]),
      note: z.string(),
    })
    .strict(),
  ArgumentFailureResultSchema,
]);

/** The old-format graph of a Work, read only: never converted (Q9). */
export const ArgumentLegacyResultSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      status: z.literal("ok"),
      legacy: z.unknown().nullable(),
      note: z.string(),
    })
    .strict(),
  ArgumentFailureResultSchema,
]);

export const ARGUMENT_READ_OPERATION = defineOperation({
  domain: "argument",
  name: "read",
  summary:
    "Read a work's argument file (shared schema): fingerprint, counts, cards, figures and edges (big files come in parts; follow the note). --ids (with --json) reads particular cards; one id with --field and --offset reads the rest of a cut text.",
  effect: "read",
  confirm: "none",
  navigates: false,
  params: ArgumentToolReadSchema.omit({ action: true }),
  result: ArgumentReadResultSchema,
});

export const ARGUMENT_CREATE_OPERATION = defineOperation({
  domain: "argument",
  name: "create",
  summary:
    "Add a card ({argument: {kind, title, claim, grounds: [{text, source?}], warrant, ...}} or {figure: {kind, shows, file}} with --json); --expected-fingerprint is the fingerprint you read (null: there was no file). The file after the change must fit the schema, else nothing is written.",
  effect: "write",
  confirm: "none",
  navigates: false,
  params: ArgumentToolCreateSchema.omit({ action: true }),
  result: ArgumentWriteResultSchema,
});

export const ARGUMENT_UPDATE_OPERATION = defineOperation({
  domain: "argument",
  name: "update",
  summary:
    "Change some fields of a card ({id, patch: {...}} with --json); the other fields stay; null removes rank, sentence or reader. --expected-fingerprint is the fingerprint you read.",
  effect: "write",
  confirm: "none",
  navigates: false,
  params: ArgumentToolUpdateSchema.omit({ action: true }),
  result: ArgumentWriteResultSchema,
});

export const ARGUMENT_DELETE_OPERATION = defineOperation({
  domain: "argument",
  name: "delete",
  summary:
    "Delete a card (--id) with the edges that touch it; --expected-fingerprint is the fingerprint you read. undo-delete puts it back while the file is unchanged.",
  effect: "write",
  confirm: "none",
  navigates: false,
  params: ArgumentToolDeleteSchema.omit({ action: true }),
  result: ArgumentWriteResultSchema,
});

export const ARGUMENT_UNDO_DELETE_OPERATION = defineOperation({
  domain: "argument",
  name: "undo_delete",
  summary:
    "Put back a card deleted since the workbench started (--id) with its edges; --expected-fingerprint is the fingerprint the delete returned. Only works while that workbench runs and the file is unchanged.",
  effect: "write",
  confirm: "none",
  navigates: false,
  params: ArgumentToolUndoDeleteSchema.omit({ action: true }),
  result: ArgumentWriteResultSchema,
});

export const ARGUMENT_ADD_EDGE_OPERATION = defineOperation({
  domain: "argument",
  name: "add_edge",
  summary:
    "Make the Claim of --from play --role (grounds|warrant|backing|rebuttal) in --to; --expected-fingerprint is the fingerprint you read.",
  effect: "write",
  confirm: "none",
  navigates: false,
  params: ArgumentToolAddEdgeSchema.omit({ action: true }),
  result: ArgumentWriteResultSchema,
});

export const ARGUMENT_REMOVE_EDGE_OPERATION = defineOperation({
  domain: "argument",
  name: "remove_edge",
  summary:
    "Remove the edge --from --to --role (grounds|warrant|backing|rebuttal); --expected-fingerprint is the fingerprint you read.",
  effect: "write",
  confirm: "none",
  navigates: false,
  params: ArgumentToolRemoveEdgeSchema.omit({ action: true }),
  result: ArgumentWriteResultSchema,
});

/**
 * `conditional`: a Work without an argument file is written at once; one that has a file only after the user's card in
 * the running workbench (the Copilot's `replace_argument_graph` card), so with no workbench running the answer is
 * `workbench_required` and nothing is written.
 */
export const ARGUMENT_REPLACE_OPERATION = defineOperation({
  domain: "argument",
  name: "replace",
  summary:
    "Replace the whole argument file ({workId, expectedFingerprint, graph: {paper?, arguments, figures?, edges}} with --json; paper.id, when given, must be the work's cite key). A work that already has a file is replaced only after the user confirms on a card in the running workbench.",
  effect: "write",
  confirm: "conditional",
  navigates: false,
  params: ArgumentToolReplaceSchema.omit({ action: true }),
  result: ArgumentWriteResultSchema,
});

/**
 * `clear` removes the Work's `argument.json`: an empty graph is not a valid argument file (exactly one main End is
 * required), so "no graph" is the file's absence. `reading.json` and `figures/` stay. Conditional like replace.
 */
export const ARGUMENT_CLEAR_OPERATION = defineOperation({
  domain: "argument",
  name: "clear",
  summary:
    "Remove the work's argument.json (the graph is then 'none'; reading.json and figures stay). Only after the user confirms on a card in the running workbench.",
  effect: "write",
  confirm: "conditional",
  navigates: false,
  params: ArgumentToolClearSchema.omit({ action: true }),
  result: ArgumentWriteResultSchema,
});

export const ARGUMENT_READ_READING_OPERATION = defineOperation({
  domain: "argument",
  name: "read_reading",
  summary:
    'Read a work\'s reading.json (Audit Notes and reference entries) with its fingerprint ("none" when there is no file; a file that exists but cannot be read is an error, never none).',
  effect: "read",
  confirm: "none",
  navigates: false,
  params: ArgumentToolReadReadingSchema.omit({ action: true }),
  result: ArgumentReadingResultSchema,
});

export const ARGUMENT_WRITE_READING_OPERATION = defineOperation({
  domain: "argument",
  name: "write_reading",
  summary:
    "Replace a work's reading.json ({reading: {paper, references?, audit?}} with --json); --expected-fingerprint is the fingerprint read_reading returned (null: there was no file). A file that cannot be used is never overwritten.",
  effect: "write",
  confirm: "none",
  navigates: false,
  params: ArgumentToolWriteReadingSchema.omit({ action: true }),
  result: ArgumentReadingWriteResultSchema,
});

export const ARGUMENT_CHECK_OPERATION = defineOperation({
  domain: "argument",
  name: "check",
  summary:
    "Check a work's argument folder with the bundled `library check` and the workbench's own checks (paper.id is the cite key; a native card has no in-edge); returns the findings, nothing is saved. graphRules says whether the script's graph rules (cycles, Ends, paths) ran: only `ran` means they were checked; `partial` means the script stopped at an earlier finding (the note names it), `not_run` that it did not run, crashed or timed out.",
  effect: "read",
  confirm: "none",
  navigates: false,
  params: ArgumentToolCheckSchema.omit({ action: true }),
  result: ArgumentCheckResultSchema,
});

export const ARGUMENT_READ_LEGACY_OPERATION = defineOperation({
  domain: "argument",
  name: "read_legacy",
  summary:
    "Read a work's old-format argument graph (argument-graphs/, version 1 with rev), read only, to look at it before re-reading the paper; it is never converted or changed.",
  effect: "read",
  confirm: "none",
  navigates: false,
  params: ArgumentToolReadLegacySchema.omit({ action: true }),
  result: ArgumentLegacyResultSchema,
});
