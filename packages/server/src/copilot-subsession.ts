/**
 * The Copilot's `subsession` tool and what a sub-session keeps (sci-skills-alignment ticket 10; contracts「与 sci-skills 对齐」
 * clause 6, CONTEXT「子会话」).
 *
 * The tool hands one brief to a fresh context and waits for its final text, which comes back as the tool result: the
 * main conversation's history holds the brief (the call) and the report (the result) and nothing of what the
 * sub-session did in between. Running one is the host's job (`CopilotHost.runSubsession`: the same model, tools,
 * permission settings, confirmation cards, window admission and Stop as the conversation's own run); this file is the
 * model-facing tool, the two paragraphs of instruction it adds, and the sub-session's own record on disk.
 *
 * The record is one file per sub-session beside the conversation's history, not part of it: it is never sent to a
 * model, never an input of the conversation's compaction, and rewriting the history never rewrites it.
 */
import { lstatSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type CopilotOperation,
  SUBSESSION_TOOL_NAME,
  SubsessionFileSchema,
  type SubsessionStatus,
  type SubsessionSummary,
  type SubsessionTranscript,
} from "@argelanderspace/contracts";
import { Type } from "@earendil-works/pi-ai";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { atomicCopilotFile } from "./copilot-history.js";
import {
  done,
  record as recordFor,
  runOperation,
  type ToolHostContext,
} from "./copilot-tool-kit.js";

export { SUBSESSION_TOOL_NAME };
export const SUBSESSION_ACTIONS = ["run"] as const;
/** The longest brief taken (characters): a brief is what the sub-session starts from, not a document to hand over. */
export const BRIEF_MAX_CHARS = 20_000;
export const BRIEF_PATHS_MAX = 30;
/** The most characters of a report that go back into the conversation, however much room its window has. */
export const REPORT_MAX_CHARS = 40_000;
const REPORT_MIN_CHARS = 2_000;
/** The most characters of the writes list that go back (cut shorter when the window has less room), and one line's. */
const WRITES_MAX_CHARS = 8_000;
const WRITES_MIN_CHARS = 1_000;
const WRITES_LINE_MAX = 300;

/** The paragraph of the conversation's instruction that describes the tool (a switch of `basePrompt`). */
export const SUBSESSION_PROMPT =
  " The subsession tool (run) hands a self-contained brief to a sub-session, a fresh context with none of this conversation's history or page, and returns its final text as the report; only the brief and the report enter this conversation. Use it for work that needs a context of its own, such as reading one paper. The user answers every confirmation card of its calls (marked as from the sub-session); neither you nor it can approve one.";

/**
 * Added to the sub-session's instruction, after the same base instruction and skill list the conversation has (the
 * paragraph about the tool itself is left out: it has no such tool).
 */
export const SUBSESSION_BRIEF_PROMPT =
  " This is a SUB-SESSION: a fresh context that the main Copilot conversation started to carry out one brief. Your only user message is that brief, plain text and not a structured page message, followed by the vocabulary of the research method when the workbench has it (the brief itself says when it could not be added); there is no user to talk to and no page. The workspace tool's view actions, the navigation actions of the reader and library, and select_model are refused and show nothing, so do not operate the interface; the business tools, the file and command tools and the sci tool work as in the main conversation, under the same settings and the same confirmation cards, which the user answers. You cannot start another sub-session. Do the work the brief asks for, reading the files it names yourself, then end with ONE final message of plain text: the report. The main conversation reads only that last message and none of your steps, so put in it what the brief asked for, the ids, paths and files that matter, what you changed and what you could not do or check. Keep it short enough to read at once.";

/** The brief as the sub-session's first message carries it: the text, and the paths named, written in (never read for it). */
export function briefText(brief: string, paths: readonly string[] = []): string {
  return paths.length
    ? `${brief}\n\nFiles named in the brief (paths only; read them yourself):\n${paths.map((path) => `- ${path}`).join("\n")}`
    : brief;
}

/** What the tool needs of the host. Both refusals are the host's answer, never a throw. */
export type SubsessionOutcome =
  | { kind: "refused"; reason: "nested" | "busy" | "unavailable" | "storage" }
  | {
      kind: "ended";
      id: string;
      status: Exclude<SubsessionStatus, "running" | "waiting-for-user">;
      /** With `failed`: the code of what ended it. */
      code?: string;
      /** The report as the model reads it: the last text, or the plain statement of the fact that ended it. */
      report: string;
      /** Without `completed`: the writes it made before it ended, one line each (see {@link writesText}); for the model only. */
      writes?: { done: string[]; unknown: string[] };
    };

export interface SubsessionToolContext extends ToolHostContext {
  /**
   * Runs one sub-session to its end. In a sub-session it refuses `nested`, and `busy` while another of this
   * conversation runs; the tool is not even offered inside one (the registry), this is the second lock.
   */
  start(input: {
    brief: string;
    paths: string[];
    toolCallId: string;
    signal?: AbortSignal;
  }): Promise<SubsessionOutcome>;
  /** Bytes one more tool result may take (what the model's window has left); absent: the character cap alone. */
  budget?: () => number;
}

const parameters = Type.Object(
  {
    action: Type.Unsafe<"run">({ type: "string", enum: [...SUBSESSION_ACTIONS] }),
    operationId: Type.Optional(
      Type.String({ minLength: 1, maxLength: 64, description: "Optional idempotency key." })
    ),
    brief: Type.String({
      minLength: 1,
      maxLength: BRIEF_MAX_CHARS,
    }),
    paths: Type.Optional(
      Type.Array(Type.String({ minLength: 1, maxLength: 500 }), {
        maxItems: BRIEF_PATHS_MAX,
      })
    ),
  },
  { additionalProperties: false }
);

const description = [
  "Hands a brief to a sub-session: a fresh context with this conversation's model, tools and permission settings, no history and no page. It works, and its final text comes back as the report; only the brief and the report enter this conversation. One at a time; the call returns when it ends. If it does not finish, the result says how it ended, gives what it had written last and lists the writes it made.",
  "brief: everything it needs (goal, ids, what the report must contain). paths: files for it to read (written into the brief, not read for it). It cannot start a sub-session or operate the page.",
].join(" ");

const record = (id: string, action: string, partial: Partial<CopilotOperation>) =>
  recordFor(SUBSESSION_TOOL_NAME, id, action, partial);

/** The report, shortened from the end to what the conversation's window has room for (never past the cap); true when cut. */
export function fitReport(
  report: string,
  room: number | undefined
): { text: string; cut: boolean } {
  // A JSON string is longer than its text (escapes, quotes): half the room in bytes is a safe count of characters.
  const limit = Math.max(
    REPORT_MIN_CHARS,
    Math.min(REPORT_MAX_CHARS, room === undefined ? REPORT_MAX_CHARS : Math.floor(room / 2) - 1_000)
  );
  if (report.length <= limit) return { text: report, cut: false };
  return {
    text: `${report.slice(0, limit)}\n[report cut here: it was longer than this conversation can take]`,
    cut: true,
  };
}

/**
 * The writes an unfinished sub-session made, as the model reads them (the wording of the resume request's two lists):
 * the ones with a recorded result, and the ones that started without a result (they may or may not have been applied).
 * File and command calls are listed by tool, target (a path, or the first line of a command) and how they ended, never
 * their content. Each list is cut to what the conversation's window has room for.
 */
export function writesText(
  done: readonly string[],
  unknown: readonly string[],
  room?: number
): string {
  const limit = Math.max(
    WRITES_MIN_CHARS,
    Math.min(WRITES_MAX_CHARS, room === undefined ? WRITES_MAX_CHARS : Math.floor(room / 4) - 500)
  );
  let left = limit;
  const take = (lines: readonly string[]): string => {
    const out: string[] = [];
    for (const raw of lines) {
      const line = raw.length > WRITES_LINE_MAX ? `${raw.slice(0, WRITES_LINE_MAX)}…` : raw;
      if (line.length + 1 > left) {
        out.push(
          `- […${lines.length - out.length} more not listed: the list was cut to fit this conversation]`
        );
        left = 0;
        break;
      }
      out.push(line);
      left -= line.length + 1;
    }
    return out.join("\n") || "none";
  };
  return [
    `Writes with a recorded result:\n${take(done)}`,
    `Writes that started without a recorded result (unknown, they may or may not have been applied):\n${take(unknown)}`,
    "Read the current objects again before repeating any of them; do not repeat an unknown write unless reading proves it was not applied.",
  ].join("\n\n");
}

export function createSubsessionTool(context: SubsessionToolContext) {
  return defineTool({
    name: SUBSESSION_TOOL_NAME,
    label: "Sub-session",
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
      const brief = typeof rest.brief === "string" ? rest.brief.trim() : "";
      const paths = Array.isArray(rest.paths)
        ? rest.paths.filter((path): path is string => typeof path === "string" && path.length > 0)
        : [];
      if (action !== "run" || !brief)
        return done(record(toolCallId, action, { status: "unsupported" }), {
          ok: false,
          status: "unsupported",
          detail: "action run needs a non-empty brief",
        });
      return runOperation(
        context,
        {
          tool: SUBSESSION_TOOL_NAME,
          toolCallId,
          action,
          rest,
          requestedId,
          readBack:
            "the sub-session was running when the service ended and was not rerun; whatever it wrote is in the operation record, read what it was meant to change before deciding to start another",
        },
        async (op) => {
          if (!op.begin({ summary: "sub-session" })) return op.notSaved("started");
          let outcome: SubsessionOutcome;
          try {
            outcome = await context.start({
              brief,
              paths,
              toolCallId,
              ...(signal ? { signal } : {}),
            });
          } catch {
            return op.finish(
              done(record(toolCallId, action, { status: "unknown" }), {
                ok: false,
                status: "unknown",
                detail:
                  "unexpected failure while the sub-session ran; its outcome is not known, read what it was meant to change before retrying",
              })
            );
          }
          if (outcome.kind === "refused")
            return op.finish(
              done(
                record(toolCallId, action, {
                  status:
                    outcome.reason === "unavailable" || outcome.reason === "storage"
                      ? "error"
                      : "rejected",
                }),
                {
                  ok: false,
                  status:
                    outcome.reason === "unavailable" || outcome.reason === "storage"
                      ? "error"
                      : "rejected",
                  detail:
                    outcome.reason === "nested"
                      ? "a sub-session cannot start another sub-session; nothing was started"
                      : outcome.reason === "busy"
                        ? "another sub-session of this conversation is still running and only one runs at a time; nothing was started"
                        : outcome.reason === "storage"
                          ? "no sub-session could be started (its record could not be saved: a storage error); nothing was started"
                          : "no sub-session could be started (the model or its credentials are not available); nothing was started",
                }
              )
            );
          const fitted = fitReport(outcome.report, context.budget?.());
          const payload = {
            ok: outcome.status === "completed",
            status:
              outcome.status === "completed"
                ? "ok"
                : outcome.status === "failed"
                  ? "error"
                  : outcome.status === "truncated"
                    ? "truncated"
                    : "interrupted",
            subsession: outcome.id,
            report: fitted.text,
            ...(fitted.cut ? { reportCut: true } : {}),
            ...(outcome.code ? { code: outcome.code } : {}),
            ...(outcome.status === "truncated" ? { truncated: true } : {}),
            ...(outcome.status === "stopped"
              ? { detail: "the user stopped it; the report is what it had written, if anything" }
              : outcome.status === "truncated"
                ? {
                    detail:
                      "its last reply hit the model's output token limit and was cut off: the report is what it had written and is NOT a complete result; do not treat it as finished, writes lists what it changed",
                  }
                : outcome.status === "interrupted"
                  ? {
                      detail:
                        "the service ended while it ran; the report is what it had written, if anything",
                    }
                  : outcome.status === "failed"
                    ? {
                        detail:
                          "it ended with an error and did not finish its brief; the report is what it had written, if anything: it does not say how far the work got, writes lists what it changed",
                      }
                    : {}),
            ...(outcome.status !== "completed" && outcome.writes
              ? {
                  writes: writesText(
                    outcome.writes.done,
                    outcome.writes.unknown,
                    context.budget?.()
                  ),
                }
              : {}),
          };
          return op.finish(
            done(
              record(toolCallId, action, {
                status:
                  outcome.status === "completed"
                    ? "ok"
                    : outcome.status === "failed"
                      ? "error"
                      : "interrupted",
              }),
              payload
            )
          );
        }
      );
    },
  });
}

/** The sub-session records of one data directory: a file each, `<conversation id>.<sub-session id>.json`. */
export class SubsessionStore {
  constructor(private readonly dir: string) {}
  private path(conversationId: string, id: string): string {
    return join(this.dir, `${conversationId}.${id}.json`);
  }
  ensure(): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }
  write(transcript: SubsessionTranscript): void {
    this.ensure();
    atomicCopilotFile(
      this.path(transcript.conversationId, transcript.id),
      `${JSON.stringify(transcript)}\n`
    );
  }
  /** One record, or null when it is missing or not readable (a damaged file is never repaired or shown as another state). */
  read(conversationId: string, id: string): SubsessionTranscript | null {
    if (!/^[0-9a-f-]{36}$/.test(id)) return null;
    try {
      const file = this.path(conversationId, id);
      if (!lstatSync(file).isFile() || lstatSync(file).isSymbolicLink()) return null;
      const parsed = SubsessionFileSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
      if (!parsed.success || parsed.data.id !== id || parsed.data.conversationId !== conversationId)
        return null;
      return parsed.data as SubsessionTranscript;
    } catch {
      return null;
    }
  }
  /** The summaries of a conversation's sub-sessions, oldest first. */
  list(conversationId: string): SubsessionSummary[] {
    let names: string[];
    try {
      names = readdirSync(this.dir);
    } catch {
      return [];
    }
    const out: SubsessionSummary[] = [];
    for (const name of names) {
      if (!name.startsWith(`${conversationId}.`) || !name.endsWith(".json")) continue;
      const id = name.slice(conversationId.length + 1, -5);
      const found = this.read(conversationId, id);
      if (found) {
        const { messages: _messages, ...summary } = found;
        out.push(summary);
      }
    }
    return out.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  }
}
