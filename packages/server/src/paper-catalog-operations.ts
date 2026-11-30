/**
 * The catalog operations of the `paper` domain (contracts `paper-catalog.ts`; sci-skills-alignment ticket 14): the Copilot's
 * `paper` tool and the CLI's `paper` group run these. The reading, the checks and the write are `paper-operations.ts`'s and
 * core's; this file shapes bounded answers and applies the argument domain's pure card edits (`argument-library-edit.ts`) to
 * a Paper's graph. A write names the `expectedFingerprint` it read; a changed file is a conflict and nothing is written; a
 * graph that cannot be taken is never overwritten and no fingerprint of it is offered; no write reaches `paper.md`, `vN/` or
 * `final/`. Replacing a graph that exists needs a confirmation card this release does not draw: it answers `unsupported`.
 */
import {
  type ArgumentToolWrite,
  addCardEdge,
  type CardEditResult,
  type CardPatch,
  createArgumentCard,
  createFigureCard,
  deleteCard,
  emptyArgumentFile,
  PAPER_OP_LIMITS,
  type PaperCheckResult,
  type PaperReadResult,
  proposedFile,
  type RemovedCard,
  removeCardEdge,
  type SharedArgumentFile,
  type SharedEdge,
  sizeOfFile,
  updateCard,
} from "@argelanderspace/contracts";
import { listPapers, readPaper, type WritePaperOutcome } from "@argelanderspace/core";
import { refusedAnswer } from "./copilot-argument-tool.js";
import {
  PAPER_UNTRUSTED,
  type PaperOpDeps,
  paperCheck,
  paperJudgements,
  paperShape,
  paperWrite,
} from "./paper-operations.js";

const FAIL_UNKNOWN = {
  ok: false,
  status: "unknown",
  detail: "unexpected failure; the outcome is not known, read the Paper before retrying",
} as const;

const NONE = "none";

const failureOf = (read: Extract<PaperReadResult, { ok: false }>) => ({
  ok: false as const,
  status:
    read.status === "problem"
      ? ("error" as const)
      : read.status === "bad_name" || read.status === "name_collision"
        ? ("rejected" as const)
        : read.status,
  detail: read.detail,
  ...(read.problem ? { problem: read.problem } : {}),
});

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

/** `paper.list`: the Papers, at most `PAPER_OP_LIMITS.papers` per answer (`from` goes on). */
export function paperOpList(deps: PaperOpDeps, params: { from?: number | undefined } = {}) {
  const list = listPapers(deps.projectRoot);
  const from = params.from ?? 0;
  const shown = list.papers.slice(from, from + PAPER_OP_LIMITS.papers);
  return {
    ok: true as const,
    status: "ok" as const,
    folder: list.folder,
    ...(list.folderProblem ? { folderProblem: list.folderProblem } : {}),
    papers: shown,
    from,
    total: list.total,
    ...(list.totalIsLowerBound ? { totalIsLowerBound: true } : {}),
    more: Math.max(0, list.papers.length - from - shown.length),
    unread: list.unread,
    note: `argument is "present", "absent" or the category of why argument.json cannot be taken (never "absent" for anything but a missing file); a Paper past the first ${PAPER_OP_LIMITS.papers} listed is read by its name. ${PAPER_UNTRUSTED}`,
  };
}

/** `paper.read`: one Paper in parts; a graph that cannot be taken is reported by category and no fingerprint is offered. */
export function paperOpRead(
  deps: PaperOpDeps,
  params: {
    paper: string;
    offset?: number | undefined;
    ids?: string[] | undefined;
    mdOffset?: number | undefined;
  }
) {
  const read = readPaper(deps.projectRoot, params.paper);
  if (!read.ok) return failureOf(read);
  const base = {
    ok: true as const,
    status: "ok" as const,
    paper: params.paper,
    versions: read.versions,
    final: read.final.state,
    ...(read.truncated ? { versionsPartial: true } : {}),
  };
  const mdFrom = params.mdOffset;
  const paperMd =
    read.paperMd.state === "ok"
      ? mdFrom === undefined
        ? { state: "ok", chars: read.paperMd.text.length }
        : (() => {
            const text = read.paperMd.text;
            const end = Math.min(text.length, mdFrom + PAPER_OP_LIMITS.mdChars);
            return {
              state: "ok",
              chars: text.length,
              from: mdFrom,
              to: end,
              text: text.slice(mdFrom, end),
              ...(end < text.length ? { next: end } : {}),
            };
          })()
      : read.paperMd;
  if (read.argument.state !== "ok")
    return {
      ...base,
      argument: read.argument,
      paperMd,
      note:
        read.argument.state === "absent"
          ? `This Paper has no argument.json yet: a write names expectedFingerprint null (a first graph is given with replace). ${PAPER_UNTRUSTED}`
          : `argument.json cannot be taken (${read.argument.problem.kind}): no fingerprint is offered and no write is accepted until it is fixed outside the workbench; nothing was changed.`,
    };
  const file = read.argument.file as SharedArgumentFile;
  if (params.ids) {
    const wanted = new Set(params.ids);
    const nodes = [...file.arguments, ...file.figures].filter((n) => wanted.has(n.id));
    const cards: unknown[] = [];
    const omitted: string[] = [];
    let used = 0;
    for (const n of nodes) {
      const size = JSON.stringify(n).length;
      if (used + size > PAPER_OP_LIMITS.idsBytes && cards.length > 0) omitted.push(n.id);
      else {
        cards.push(n);
        used += size;
      }
    }
    return {
      ...base,
      fingerprint: read.argument.fingerprint,
      cards,
      ...(omitted.length > 0 ? { omitted } : {}),
      notFound: params.ids.filter((id) => !nodes.some((n) => n.id === id)),
      note: `Cards in full. ${omitted.length > 0 ? `${omitted.length} did not fit: read them with ids. ` : ""}${PAPER_UNTRUSTED}`,
    };
  }
  const from = params.offset ?? 0;
  const nodes = [...file.arguments, ...file.figures];
  const shown = nodes.slice(from, from + PAPER_OP_LIMITS.cards);
  return {
    ...base,
    fingerprint: read.argument.fingerprint,
    paperInfo: { id: file.paper.id, title: clip(file.paper.title, PAPER_OP_LIMITS.title) },
    counts: sizeOfFile(file),
    cards: shown.map((n) =>
      "title" in n
        ? {
            id: n.id,
            kind: n.kind,
            title: clip(n.title, PAPER_OP_LIMITS.title),
            ...(n.rank ? { rank: n.rank } : {}),
          }
        : { id: n.id, kind: n.kind, shows: clip(n.shows, PAPER_OP_LIMITS.title) }
    ),
    cardsFrom: from,
    cardsTotal: nodes.length,
    edges: file.edges.slice(0, PAPER_OP_LIMITS.edges),
    edgesTotal: file.edges.length,
    paperMd,
    note: `Overview: read cards in full with ids (at most ${PAPER_OP_LIMITS.ids}); ${from + shown.length < nodes.length ? `more cards: offset ${from + shown.length}. ` : ""}${file.edges.length > PAPER_OP_LIMITS.edges ? "Only the first edges are listed. " : ""}Every write names this fingerprint as expectedFingerprint. ${PAPER_UNTRUSTED}`,
  };
}

const answerOfCheck = (r: PaperCheckResult) =>
  r.ok ? { ...r, status: "ok" as const, note: `${r.note} ${PAPER_UNTRUSTED}` } : r;

export async function paperOpCheck(
  deps: PaperOpDeps,
  params: { paper: string },
  signal?: AbortSignal | undefined
) {
  return answerOfCheck(await paperCheck(deps, params.paper, signal));
}
export async function paperOpShape(
  deps: PaperOpDeps,
  params: { paper: string },
  signal?: AbortSignal | undefined
) {
  const r = await paperShape(deps, params.paper, signal);
  return r.ok ? { ...r, status: "ok" as const } : r;
}
export async function paperOpJudgements(
  deps: PaperOpDeps,
  params: { paper: string },
  signal?: AbortSignal | undefined
) {
  const r = await paperJudgements(deps, params.paper, signal);
  return r.ok ? { ...r, status: "ok" as const } : r;
}

function writeFailure(
  outcome: WritePaperOutcome,
  name: string,
  deps: PaperOpDeps
): Record<string, unknown> | null {
  if ("saved" in outcome || "unchanged" in outcome) return null;
  if ("invalid" in outcome)
    return refusedAnswer({ code: "invalid", problems: outcome.invalid, more: outcome.more });
  if ("paper_id" in outcome)
    return {
      ok: false,
      status: "rejected",
      detail: `paper.id must be the Paper's folder name "${outcome.paper_id.expected}"`,
    };
  if ("folder_changed" in outcome)
    return {
      ok: false,
      status: "error",
      detail: "the Paper's folder changed while it was written; nothing was written",
    };
  if ("refused" in outcome)
    return {
      ok: false,
      status: "error",
      detail:
        outcome.refused.reason === "folder"
          ? `${outcome.refused.detail}; nothing was written`
          : `argument.json cannot be used (${outcome.refused.problem.kind}); it is never overwritten: fix or remove it outside the workbench. Nothing was written`,
    };
  const now = readPaper(deps.projectRoot, name);
  return {
    ok: false,
    status: "conflict",
    detail:
      "argument.json is not what you read; nothing was written. Read it again and redo the change on what is there",
    currentFingerprint: outcome.conflict.fingerprint ?? NONE,
    ...(now.ok && now.argument.state === "ok"
      ? { counts: sizeOfFile(now.argument.file as SharedArgumentFile) }
      : {}),
  };
}

const wrote = (
  outcome: WritePaperOutcome,
  file: SharedArgumentFile,
  extra: Record<string, unknown> = {}
) => ({
  ok: true as const,
  status: "unchanged" in outcome ? ("noop" as const) : ("ok" as const),
  fingerprint:
    "saved" in outcome
      ? outcome.saved.fingerprint
      : (outcome as { unchanged: { fingerprint: string } }).unchanged.fingerprint,
  counts: sizeOfFile(file),
  ...("unchanged" in outcome
    ? { detail: "the file already held exactly this content; nothing was written" }
    : {}),
  ...extra,
});

type EditRequest = { paper: string; expectedFingerprint: string | null } & Record<string, unknown>;

/** `paper.create|update|delete|add_edge|remove_edge`: one pure edit of the stored graph, written with the page's write. */
export function paperOpEdit(
  deps: PaperOpDeps,
  action: "create" | "update" | "delete" | "add_edge" | "remove_edge",
  request: EditRequest
): unknown {
  try {
    const name = request.paper;
    const expected = request.expectedFingerprint === NONE ? null : request.expectedFingerprint;
    const read = readPaper(deps.projectRoot, name);
    if (!read.ok) return failureOf(read);
    let base: SharedArgumentFile;
    let currentFingerprint: string | null;
    if (read.argument.state === "absent") {
      base = emptyArgumentFile(name, name);
      currentFingerprint = null;
    } else if (read.argument.state === "problem") {
      return {
        ok: false,
        status: "error",
        detail: `argument.json cannot be taken (${read.argument.problem.kind}); it is never overwritten: fix or remove it outside the workbench. Nothing was changed`,
      };
    } else {
      base = read.argument.file as SharedArgumentFile;
      currentFingerprint = read.argument.fingerprint;
    }
    if (currentFingerprint !== expected)
      return {
        ok: false,
        status: "conflict",
        detail:
          "argument.json is not what you read; nothing was written. Read it again and redo the change on what is there",
        currentFingerprint: currentFingerprint ?? NONE,
      };
    let deleted: RemovedCard | undefined;
    let result: CardEditResult<object>;
    switch (action) {
      case "create": {
        const r = request as { argument?: unknown; figure?: unknown; id?: string };
        result =
          (r.argument === undefined) === (r.figure === undefined)
            ? {
                ok: false,
                rejection: {
                  code: "invalid",
                  problems: [
                    {
                      path: "",
                      message: "create takes exactly one of argument (a card) and figure",
                    },
                  ],
                  more: 0,
                },
              }
            : r.argument
              ? createArgumentCard(base, r.argument as never, r.id)
              : createFigureCard(base, r.figure as never, r.id);
        break;
      }
      case "update":
        result = updateCard(base, request.id as string, request.patch as CardPatch);
        break;
      case "delete": {
        const d = deleteCard(base, request.id as string);
        if (d.ok) deleted = d.removed;
        result = d;
        break;
      }
      case "add_edge":
        result = addCardEdge(base, {
          from: request.from,
          to: request.to,
          role: request.role,
        } as SharedEdge);
        break;
      case "remove_edge":
        result = removeCardEdge(base, {
          from: request.from,
          to: request.to,
          role: request.role,
        } as SharedEdge);
        break;
    }
    if (!result.ok) return refusedAnswer(result.rejection);
    const outcome = paperWrite(deps, name, result.file, currentFingerprint);
    const failed = writeFailure(outcome, name, deps);
    if (failed) return failed;
    const extra: Record<string, unknown> = {};
    const created = (result as { id?: string }).id;
    if (action === "create" && created !== undefined) extra.id = created;
    if (deleted)
      extra.removed = {
        id: deleted.card.id,
        title:
          "title" in deleted.card ? deleted.card.title : (deleted.card as { shows: string }).shows,
        edges: deleted.edges.length,
      };
    return wrote(outcome, result.file, extra);
  } catch {
    return FAIL_UNKNOWN;
  }
}

/** `paper.replace`: a Paper with no graph takes one at once; one that has a graph needs a card this release does not draw. */
export function paperOpReplace(
  deps: PaperOpDeps,
  request: {
    paper: string;
    expectedFingerprint: string | null;
    graph: Parameters<typeof proposedFile>[2];
  }
): unknown {
  try {
    const name = request.paper;
    const expected = request.expectedFingerprint === NONE ? null : request.expectedFingerprint;
    const read = readPaper(deps.projectRoot, name);
    if (!read.ok) return failureOf(read);
    if (read.argument.state === "problem")
      return {
        ok: false,
        status: "error",
        detail: `argument.json cannot be taken (${read.argument.problem.kind}); it is never overwritten: fix or remove it outside the workbench. Nothing was changed`,
      };
    if (read.argument.state === "ok")
      return {
        ok: false,
        status: "unsupported",
        detail:
          "this Paper already has an argument.json, and replacing it needs the user's confirmation card, which this release does not draw: nothing was written. Edit it card by card (update, create, delete, add_edge, remove_edge) or let the user replace it on the Paper page",
      };
    if (expected !== null)
      return {
        ok: false,
        status: "conflict",
        detail: "this Paper has no argument.json (you named a fingerprint); nothing was written",
        currentFingerprint: NONE,
      };
    const proposed = proposedFile(name, name, request.graph);
    if (!proposed.ok) {
      if ("paperIdMismatch" in proposed)
        return {
          ok: false,
          status: "rejected",
          detail: `paper.id must be the Paper's folder name "${proposed.paperIdMismatch.expected}", not "${proposed.paperIdMismatch.got}"`,
        };
      return refusedAnswer(proposed.rejection);
    }
    const outcome = paperWrite(deps, name, proposed.file, null);
    return writeFailure(outcome, name, deps) ?? wrote(outcome, proposed.file);
  } catch {
    return FAIL_UNKNOWN;
  }
}

export type { ArgumentToolWrite };
