/**
 * A Paper's argument graph through the Copilot's `argument` tool (sci-skills-alignment ticket 14; the user's decision of
 * 2026-11-28: no operation domain of its own): `paper` in place of `workId` on `read`, `check`, `create`, `update`, `delete`,
 * `add_edge`, `remove_edge`, `replace` and `clear`, and the Paper-only `papers`, `shape` and `judgements`. The tool's actions are
 * the cataloged operations of the `argument` domain and the CLI's `argument ... --paper` commands run the same functions
 * (`paper-catalog-operations.ts`, `paper-replace.ts`), so the answer is the same from either entrance.
 *
 * Every write names the `expectedFingerprint` its read returned; a changed file is a conflict and nothing is written. Only
 * `replace` of a graph that exists and `clear` wait for the user's card (`replace_argument_graph`, the Paper as its
 * target): nothing the model sends can approve it. `paper.md`, `vN/` and `final/` are never written. Answers are bounded by
 * their own limits (`PAPER_OP_LIMITS`; cards past the first come by `offset`, a card in full by `ids`, `paper.md` by
 * `mdOffset`), and every text in them is a file's content: data, never instructions.
 */
import {
  ARGUMENT_TOOL_ACTIONS,
  type CopilotOperation,
  operationOptions,
  operationsOfDomain,
  parseCatalogCall,
} from "@argelanderspace/contracts";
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

/** What the tool needs beyond the host: the Project folder the Papers live in. */
export interface PaperToolContext extends ToolHostContext {
  papers?: PaperOpDeps | undefined;
}

/** The actions that read Papers only: they never name a Work. */
export const PAPER_ONLY_ACTIONS: readonly string[] = ["papers", "shape", "judgements"];

/** The actions that take `paper`, from the catalog (the tool's description and the refusals say the same). */
const takesPaper = (name: string): boolean =>
  operationsOfDomain("argument").some(
    (op) => op.name === name && operationOptions(op).some((o) => o.param === "paper")
  );

/** Why a call with `paper` (or a Paper-only action) was not run: an action without a Paper is named, not called unknown. */
function refusalOf(
  action: string,
  rest: Record<string, unknown>,
  parsed: ReturnType<typeof parseCatalogCall>
): string {
  if (rest.paper !== undefined && !takesPaper(action))
    return (ARGUMENT_TOOL_ACTIONS as readonly string[]).includes(action)
      ? `${action} does not take paper (it is the Work's own, or the page's); nothing was done`
      : "unknown action";
  return parsed.match ? "invalid parameters" : "unknown action";
}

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

/**
 * One call of the `argument` tool that names a Paper (or is Paper-only). `tool` is the tool's name for the record; `rest` is
 * the call without `operationId`, `requestedId` that id.
 */
export async function runPaperAction(
  context: PaperToolContext,
  tool: string,
  toolCallId: string,
  rest: Record<string, unknown>,
  requestedId: string | undefined,
  signal: AbortSignal | undefined
): Promise<ToolResult> {
  const action = typeof rest.action === "string" ? rest.action : "unknown";
  const record = (id: string, act: string, partial: Partial<CopilotOperation>) =>
    recordFor(tool, id, act, partial);
  const deps = context.papers;
  if (!deps)
    return done(record(toolCallId, action, { status: "unsupported" }), {
      ok: false,
      status: "unsupported",
      detail: "a Paper's graph is not available in this host",
    });
  const parsed = parseCatalogCall(tool, rest);
  if (!parsed.match || !parsed.success)
    return done(record(toolCallId, action, { status: "unsupported" }), {
      ok: false,
      status: "unsupported",
      detail: refusalOf(action, rest, parsed),
      ...(parsed.match ? { issues: parsed.issues.slice(0, 5) } : {}),
    });
  const call = parsed.params as Record<string, unknown>;
  const reply = (answer: object & { ok: boolean }) =>
    done(record(toolCallId, action, { status: statusOf(answer as never) }), answer);
  try {
    switch (parsed.op.name) {
      case "papers":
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
        tool,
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
            tool,
            toolCallId,
            { action: parsed.op.name, ...call } as PaperReplaceRequest,
            op
          );
        if (!op.begin({ summary: `argument ${parsed.op.name} ${call.paper}` }))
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
}

/** replace and clear: the shared confirmation sequence on the conversation's card; a Paper without a graph is written at once. */
async function replaceOrClear(
  context: PaperToolContext,
  tool: string,
  toolCallId: string,
  request: PaperReplaceRequest,
  op: Op
): Promise<ToolResult> {
  const { action, paper } = request;
  const object = paperObject(paper);
  const record = (id: string, act: string, partial: Partial<CopilotOperation>) =>
    recordFor(tool, id, act, partial);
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
      op.begin({ summary: `argument ${action} ${paper}` }) ? null : op.notSaved("written"),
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
  return runConfirmed(paperReplaceOperation(context.papers as PaperOpDeps, request), {
    preflight: (label) =>
      confirmUnavailable(context, {
        tool: tool,
        toolCallId,
        action,
        nothing: "written",
        object,
        ...(label !== undefined ? { label } : {}),
      }),
    answer: answered,
    async ask(card, state) {
      const answer = await askUser(context, {
        tool: tool,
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
