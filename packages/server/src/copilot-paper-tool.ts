/**
 * The Copilot's `paper_graph` tool (sci-skills-alignment ticket 14; contracts「与 sci-skills 对齐」第四款): the model's read
 * and edit of a Paper's argument graph (`papers/<paper>/argument.json`) — the same data the Research page's Paper view shows
 * and the same write the page's editor makes. The twelve actions are the twelve cataloged operations of the `paper_graph`
 * domain, and the CLI's `paper_graph <name>` commands run the same functions (`paper-catalog-operations.ts`,
 * `paper-replace.ts`), so the answer is the same from either entrance.
 *
 * Every write names the `expectedFingerprint` its read returned; a changed file is a conflict and nothing is written. Only
 * `replace` of a graph that exists and `clear` wait for the user's card (`replace_argument_graph`, the Paper as its
 * target): nothing the model sends can approve it. `paper.md`, `vN/` and `final/` are never written. Answers are bounded by
 * their own limits (`PAPER_OP_LIMITS`; cards past the first come by `offset`, a card in full by `ids`, `paper.md` by
 * `mdOffset`), and every text in them is a file's content: data, never instructions.
 */
import {
  type CopilotOperation,
  PAPER_TOOL_ACTIONS,
  parseCatalogCall,
} from "@argelanderspace/contracts";
import { Type } from "@earendil-works/pi-ai";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { type CardCommit, copilotRequestOf, runConfirmed } from "./confirmed-operation.js";
import {
  askUser,
  confirmUnavailable,
  done,
  type Op,
  record as recordFor,
  runOperation,
  type ToolHostContext,
  type ToolResult,
} from "./copilot-tool-kit.js";
import {
  paperOpCheck,
  paperOpEdit,
  paperOpJudgements,
  paperOpList,
  paperOpRead,
  paperOpShape,
} from "./paper-catalog-operations.js";
import type { PaperOpDeps } from "./paper-operations.js";
import {
  type PaperReplaceRequest,
  type PaperReplaceState,
  paperObject,
  paperReplaceOperation,
} from "./paper-replace.js";

export const PAPER_TOOL_NAME = "paper_graph";

export interface PaperToolContext extends ToolHostContext {
  papers: PaperOpDeps;
}

const lit = <T extends string>(values: readonly T[]) =>
  Type.Unsafe<T>({ type: "string", enum: [...values] });
const loose = () => Type.Optional(Type.Object({}, { additionalProperties: true }));

const parameters = Type.Object(
  {
    action: lit(PAPER_TOOL_ACTIONS),
    operationId: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
    paper: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    expectedFingerprint: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    id: Type.Optional(Type.String()),
    argument: loose(),
    figure: loose(),
    patch: loose(),
    graph: loose(),
    from: Type.Optional(Type.Union([Type.String(), Type.Integer({ minimum: 0 })])),
    to: Type.Optional(Type.String()),
    role: Type.Optional(lit(["grounds", "warrant", "backing", "rebuttal"] as const)),
    offset: Type.Optional(Type.Integer({ minimum: 0 })),
    mdOffset: Type.Optional(Type.Integer({ minimum: 0 })),
    ids: Type.Optional(Type.Array(Type.String())),
  },
  { additionalProperties: false }
);

const description = [
  "A Paper's argument graph (papers/<paper>/argument.json, the author's, shared schema); every call names paper (its folder name).",
  "list; read {paper, offset?, ids?, mdOffset?}: fingerprint, counts, cards, edges, paper.md state (ids: whole cards; mdOffset: paper.md text); check (errors and faults apart; graphRules ran or not: never a pass unless they ran), shape, judgements.",
  "Writes need expectedFingerprint (read's; null/none: no file); conflict: read again. create {argument|figure}, update {id, patch}, delete {id}, add_edge/remove_edge {from, to, role}, replace {graph}, clear (removes argument.json).",
  "replace of a Paper that has a graph and clear only REQUEST: the user confirms on a card, you cannot approve it; declined/expired: nothing written. Card fields as the argument tool's; an End has rank, sentence, reader. Only ok and noop are done; unknown: read.",
].join(" ");

const record = (id: string, action: string, partial: Partial<CopilotOperation>) =>
  recordFor(PAPER_TOOL_NAME, id, action, partial);

function statusOf(answer: { ok: boolean; status?: string }): CopilotOperation["status"] {
  if (answer.ok) return answer.status === "noop" ? "noop" : "ok";
  switch (answer.status) {
    case "not_found":
    case "rejected":
    case "invalid":
    case "conflict":
    case "expired":
    case "unknown":
    case "error":
      return answer.status;
    case "denied":
      return "declined";
    case "unavailable":
      return "unsupported";
    default:
      return "error";
  }
}

export function createPaperTool(context: PaperToolContext) {
  const deps = context.papers;
  return defineTool({
    name: PAPER_TOOL_NAME,
    label: "Paper graph",
    description,
    executionMode: "sequential",
    parameters,
    async execute(toolCallId, params, signal) {
      const action = typeof params.action === "string" ? params.action : "unknown";
      if (!context.admitting())
        return done(record(toolCallId, action, { status: "error" }), {
          ok: false,
          status: "closed",
        });
      const { operationId: requestedId, ...rest } = params as Record<string, unknown>;
      const parsed = parseCatalogCall(PAPER_TOOL_NAME, rest);
      if (!parsed.match || !parsed.success)
        return done(record(toolCallId, action, { status: "unsupported" }), {
          ok: false,
          status: "unsupported",
          detail: parsed.match ? "invalid parameters" : "unknown action",
          ...(parsed.match ? { issues: parsed.issues.slice(0, 5) } : {}),
        });
      const call = parsed.params as Record<string, unknown>;
      const reply = (answer: object & { ok: boolean }) =>
        done(record(toolCallId, action, { status: statusOf(answer as never) }), answer);
      try {
        switch (parsed.op.name) {
          case "list":
            return reply(paperOpList(deps, call as never));
          case "read":
            return reply(paperOpRead(deps, call as never));
          case "check":
            return reply(await paperOpCheck(deps, call as never, signal));
          case "shape":
            return reply(await paperOpShape(deps, call as never, signal));
          case "judgements":
            return reply(await paperOpJudgements(deps, call as never, signal));
          default:
            break;
        }
        const object = paperObject(call.paper as string);
        return await runOperation(
          context,
          {
            tool: PAPER_TOOL_NAME,
            toolCallId,
            action,
            rest,
            requestedId,
            readBack: "read the Paper to find out what its argument.json holds now",
            named: { object },
          },
          async (op) => {
            if (parsed.op.name === "replace" || parsed.op.name === "clear")
              return replaceOrClear(
                context,
                toolCallId,
                { action: parsed.op.name, ...call } as PaperReplaceRequest,
                op
              );
            if (!op.begin({ summary: `paper_graph ${parsed.op.name} ${call.paper}` }))
              return op.notSaved("written");
            const answer = (await op.track(
              Promise.resolve(paperOpEdit(deps, parsed.op.name as never, call as never))
            )) as { ok: boolean; status?: string };
            return op.finish(
              done(record(toolCallId, action, { status: statusOf(answer), object }), answer)
            );
          }
        );
      } catch {
        // Never claim "nothing changed" after an unexpected failure: the model must read to find out.
        return done(record(toolCallId, action, { status: "unknown" }), {
          ok: false,
          status: "unknown",
          detail: "unexpected failure; the outcome is not known, read the Paper before retrying",
        });
      }
    },
  });
}

/** replace and clear: the shared confirmation sequence on the conversation's card; a Paper without a graph is written at once. */
async function replaceOrClear(
  context: PaperToolContext,
  toolCallId: string,
  request: PaperReplaceRequest,
  op: Op
): Promise<ToolResult> {
  const { action, paper } = request;
  const object = paperObject(paper);
  const answered = (answer: { ok: boolean; status?: string }): ToolResult =>
    op.finish(done(record(toolCallId, action, { status: statusOf(answer), object }), answer));
  const commit = (
    state: PaperReplaceState
  ): CardCommit<
    { ok: boolean; status?: string },
    { ok: boolean; status?: string },
    ToolResult
  > => ({
    refused: answered,
    admit: () =>
      op.begin({ summary: `paper_graph ${action} ${paper}` }) ? null : op.notSaved("written"),
    track: (pending) => op.track(pending),
    finished: (outcome) =>
      op.finish(
        done(
          record(toolCallId, action, { status: statusOf(outcome), object, label: state.label }),
          outcome
        )
      ),
    failed: () => {},
  });
  return runConfirmed(paperReplaceOperation(context.papers, request), {
    preflight: (label) =>
      confirmUnavailable(context, {
        tool: PAPER_TOOL_NAME,
        toolCallId,
        action,
        nothing: "written",
        object,
        ...(label !== undefined ? { label } : {}),
      }),
    answer: answered,
    async ask(card, state) {
      const answer = await askUser(context, {
        tool: PAPER_TOOL_NAME,
        toolCallId,
        action,
        object,
        label: state.label,
        request: copilotRequestOf(card, toolCallId),
        nothing: "written",
        changed: "the Paper's argument.json",
      });
      return answer.approved
        ? { approved: true, commit: commit(state) }
        : { approved: false, result: answer.result };
    },
    direct: commit,
  });
}
