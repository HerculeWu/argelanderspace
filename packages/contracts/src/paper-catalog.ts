/**
 * The `paper` entries of the operation catalog (sci-skills-alignment ticket 14; contracts「与 sci-skills 对齐」第四款): the
 * Project's Papers (`papers/<paper>/argument.json`), for the Copilot tool and the CLI group `paper_graph`. The same
 * data the Research page's Paper view shows, and the same write of `argument.json` the page's editor makes.
 *
 * Why a domain of its own and not a `paper` parameter on `argument`: a Work's graph lives in the data directory, keyed by
 * the Work's id; a Paper's lives in the Project, keyed by its folder name, and the answers differ (no Work, no `reading.json`,
 * no undo, the checks are `paper-argument`'s). The edit actions keep the argument domain's shapes and parameter names except
 * the target: `--paper <folder name>` where `argument` has `--work-id`. The existing `argument` commands are untouched.
 *
 * Reads: `list`, `read`, `check` (`error:` and `fault:` apart, and whether the graph rules ran), `shape` (beside the
 * library's median), `judgements` (which held and failed Conjectures the graph cites). Writes: `create`, `update`, `delete`,
 * `add_edge`, `remove_edge` and `replace`. Every write names the `expectedFingerprint` it read (`"none"`/null: no file); a
 * changed file is a conflict and nothing is written; `vN/`, `final/` and `paper.md` are never written. `replace` of a graph
 * that exists and `clear` (which removes `argument.json`) need the user's confirmation card (`replace_argument_graph`, the
 * Paper as its target) in the running workbench: without one the answer is `workbench_required` and nothing is written; a Paper
 * without a graph takes `replace` at once and answers `noop` to `clear`.
 */
import { z } from "zod";
import {
  ArgumentToolAddEdgeSchema,
  ArgumentToolClearSchema,
  ArgumentToolCreateSchema,
  ArgumentToolDeleteSchema,
  ArgumentToolRemoveEdgeSchema,
  ArgumentToolReplaceSchema,
  ArgumentToolUpdateSchema,
} from "./argument-copilot.js";
import { defineOperation } from "./operation-def.js";

export const PAPER_TOOL_ACTIONS = [
  "list",
  "read",
  "check",
  "shape",
  "judgements",
  "create",
  "update",
  "delete",
  "add_edge",
  "remove_edge",
  "replace",
  "clear",
] as const;

export const PAPER_OP_LIMITS = {
  papers: 100,
  cards: 150,
  edges: 800,
  ids: 20,
  /** Bytes of full cards (JSON) one `read --ids` answer carries; further cards are named in `omitted`. */
  idsBytes: 60_000,
  title: 160,
  mdChars: 20_000,
} as const;

const Name = z.string().min(1).max(200);

/** The argument domain's parameters with the Paper's folder name in place of the Work's id, one by one so the types stay exact. */
const { action: _c, workId: _cw, ...createRest } = ArgumentToolCreateSchema.shape;
const { action: _u, workId: _uw, ...updateRest } = ArgumentToolUpdateSchema.shape;
const { action: _d, workId: _dw, ...deleteRest } = ArgumentToolDeleteSchema.shape;
const { action: _a, workId: _aw, ...addEdgeRest } = ArgumentToolAddEdgeSchema.shape;
const { action: _r, workId: _rw, ...removeEdgeRest } = ArgumentToolRemoveEdgeSchema.shape;
const { action: _p, workId: _pw, ...replaceRest } = ArgumentToolReplaceSchema.shape;
const { action: _k, workId: _kw, ...clearRest } = ArgumentToolClearSchema.shape;

export const PaperListParamsSchema = z.strictObject({
  from: z.number().int().min(0).optional(),
});
export const PaperReadParamsSchema = z.strictObject({
  paper: Name,
  /** Start the card list at this card (of the graph's order). */
  offset: z.number().int().min(0).optional(),
  /** Read these cards in full instead of the overview. */
  ids: z.array(z.string().min(1).max(200)).min(1).max(PAPER_OP_LIMITS.ids).optional(),
  /** Also give `paper.md` as text from this character offset (cut at a bound; read on with the offset it names). */
  mdOffset: z.number().int().min(0).optional(),
});
export const PaperNameParamsSchema = z.strictObject({ paper: Name });

/** An answer that is a result or a refusal; the exact fields are in the docs. */
export const PaperResultSchema = z.object({ ok: z.boolean() }).passthrough();

const DOMAIN = "paper_graph" as const;

export const PAPER_LIST_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "list",
  summary:
    "List the Papers under the Project's papers/ folder: each one's argument.json and paper.md state (present, absent, or the category of why it cannot be taken), Versions and final/",
  effect: "read",
  confirm: "none",
  navigates: false,
  params: PaperListParamsSchema,
  result: PaperResultSchema,
});

export const PAPER_READ_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "read",
  summary:
    "Read one Paper (--paper <folder name>): its graph's fingerprint (what a write must name), counts, cards (id, kind, title, Rank of an End), edges, paper.md's state and the Versions; --ids (with --json) reads particular cards in full, --md-offset reads paper.md as text",
  effect: "read",
  confirm: "none",
  navigates: false,
  params: PaperReadParamsSchema,
  result: PaperResultSchema,
});

export const PAPER_CHECK_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "check",
  summary:
    "Run the bundled paper-argument check on a Paper (--paper): errors (the graph is not acceptable) and faults (cards to put to the element tests again) apart, and whether the graph rules ran; never a pass unless they did",
  effect: "read",
  confirm: "none",
  navigates: false,
  params: PaperNameParamsSchema,
  result: PaperResultSchema,
});

export const PAPER_SHAPE_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "shape",
  summary:
    "The Paper's cards, depth and cards per level beside the argument library's median (paper-argument shape; testimony of how the field builds a paper, never a target). Needs the library's library.json",
  effect: "read",
  confirm: "none",
  navigates: false,
  params: PaperNameParamsSchema,
  result: PaperResultSchema,
});

export const PAPER_JUDGEMENTS_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "judgements",
  summary:
    "The held and failed Conjectures of the handed-over rounds, each marked as already cited by this Paper's graph or new (paper-argument judgements)",
  effect: "read",
  confirm: "none",
  navigates: false,
  params: PaperNameParamsSchema,
  result: PaperResultSchema,
});

export const PAPER_CREATE_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "create",
  summary:
    "Add a card to a Paper's graph ({argument: {kind, title, claim, grounds: [{text, source?}], warrant, ...}} or {figure: {kind, shows, file}} with --json; an End also takes rank, sentence, reader); --expected-fingerprint is the fingerprint you read. The file after the change must fit the schema, else nothing is written",
  effect: "write",
  confirm: "none",
  navigates: false,
  params: z.strictObject({ paper: Name, ...createRest }),
  result: PaperResultSchema,
});

export const PAPER_UPDATE_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "update",
  summary:
    "Change some fields of a Paper's card ({id, patch: {...}} with --json); the others stay; null removes rank, sentence or reader. --expected-fingerprint is the fingerprint you read",
  effect: "write",
  confirm: "none",
  navigates: false,
  params: z.strictObject({ paper: Name, ...updateRest }),
  result: PaperResultSchema,
});

export const PAPER_DELETE_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "delete",
  summary:
    "Delete a card (--id) of a Paper's graph with the edges that touch it; --expected-fingerprint is the fingerprint you read. There is no undo here",
  effect: "write",
  confirm: "none",
  navigates: false,
  params: z.strictObject({ paper: Name, ...deleteRest }),
  result: PaperResultSchema,
});

export const PAPER_ADD_EDGE_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "add_edge",
  summary:
    "Make the Claim of --from play --role (grounds|warrant|backing|rebuttal) in --to; --expected-fingerprint is the fingerprint you read",
  effect: "write",
  confirm: "none",
  navigates: false,
  params: z.strictObject({ paper: Name, ...addEdgeRest }),
  result: PaperResultSchema,
});

export const PAPER_REMOVE_EDGE_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "remove_edge",
  summary:
    "Remove the edge --from --to --role of a Paper's graph; --expected-fingerprint is the fingerprint you read",
  effect: "write",
  confirm: "none",
  navigates: false,
  params: z.strictObject({ paper: Name, ...removeEdgeRest }),
  result: PaperResultSchema,
});

/**
 * `conditional`: a Paper without an argument.json takes its graph at once; one that has a graph is replaced only after the
 * user's card (the `replace_argument_graph` card, target a Paper) in the running workbench, so with no workbench running the
 * answer is `workbench_required` and nothing is written.
 */
export const PAPER_REPLACE_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "replace",
  summary:
    "Give a Paper its whole graph ({paper, expectedFingerprint, graph: {paper?, arguments, figures?, edges}} with --json; paper.id, when given, must be the folder name). A Paper that already has an argument.json is replaced only after the user confirms on a card in the running workbench; one without takes it at once",
  effect: "write",
  confirm: "conditional",
  navigates: false,
  params: z.strictObject({ paper: Name, ...replaceRest }),
  result: PaperResultSchema,
});

/** `clear` removes the Paper's `argument.json` (`paper.md`, `vN/` and `final/` stay); conditional like replace. */
export const PAPER_CLEAR_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "clear",
  summary:
    "Remove the Paper's argument.json (the graph is then 'none'; paper.md, the Versions and final/ stay). Only after the user confirms on a card in the running workbench; a Paper without a graph answers noop",
  effect: "write",
  confirm: "conditional",
  navigates: false,
  params: z.strictObject({ paper: Name, ...clearRest }),
  result: PaperResultSchema,
});

export const PAPER_OPERATIONS = [
  PAPER_LIST_OPERATION,
  PAPER_READ_OPERATION,
  PAPER_CHECK_OPERATION,
  PAPER_SHAPE_OPERATION,
  PAPER_JUDGEMENTS_OPERATION,
  PAPER_CREATE_OPERATION,
  PAPER_UPDATE_OPERATION,
  PAPER_DELETE_OPERATION,
  PAPER_ADD_EDGE_OPERATION,
  PAPER_REMOVE_EDGE_OPERATION,
  PAPER_REPLACE_OPERATION,
  PAPER_CLEAR_OPERATION,
] as const;
