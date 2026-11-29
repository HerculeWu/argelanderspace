/**
 * The Copilot's `sci` tool (sci-skills-alignment ticket 03; ADR 0016, contracts「与 sci-skills 对齐」第七款): the way the
 * model runs a script of the bundled research skills. The desktop package's Node is not on `PATH` and the application does
 * not change it, so a skill's `node <skill-dir>/scripts/…` line cannot be run from `bash`; this tool runs the same script,
 * by name, with the Node that runs the workbench (`sci-scripts.ts` holds the rules: the table of scripts and commands, the
 * checks on paths, the pinned-file check, the limits).
 *
 * The two actions are the two cataloged operations of the `sci` domain, and the CLI's `sci run-script` and
 * `sci run-script-write` run the same function, so the answer is the same from either entrance. `run_script_write` is the
 * three commands that write a file; it asks no confirmation card (what they write can be rebuilt from their input), and
 * is journaled like any write of the tools.
 */
import {
  type CopilotFileToolsSetting,
  type CopilotOperation,
  parseCatalogCall,
  SCI_OUTPUT_MAX_BYTES,
  SCI_READ_COMMANDS,
  SCI_SCRIPT_NAMES,
  SCI_TIMEOUT_DEFAULT_SECONDS,
  SCI_TIMEOUT_MAX_SECONDS,
  SCI_TOOL_ACTIONS,
  SCI_WRITE_COMMANDS,
} from "@argelanderspace/contracts";
import { Type } from "@earendil-works/pi-ai";
import { defineTool } from "@earendil-works/pi-coding-agent";
import {
  done,
  record as recordFor,
  runOperation,
  type ToolHostContext,
} from "./copilot-tool-kit.js";
import { runSciOperation, type SciRunResult, type SciScriptRunner } from "./sci-scripts.js";

export const SCI_TOOL_NAME = "sci";

export interface SciToolContext extends ToolHostContext {
  /** The run of the bundled research skills' scripts (the CLI route's runner). */
  sci: SciScriptRunner;
  /**
   * The file and command permission, read at each call: the `sci` tool follows the same switch as the file tools (it runs
   * programs and writes files in the Project folder), so `off` refuses it. A host with no file tools is treated as off.
   * The CLI's `sci` commands are not Copilot calls and do not read this.
   */
  fileToolsPermission?: () => CopilotFileToolsSetting;
  /** Bytes one more tool result may take (what the model's window has left); absent: the stream limits alone. */
  budget?: () => number;
}

const lit = <T extends string>(values: readonly T[]) =>
  Type.Unsafe<T>({ type: "string", enum: [...values] });

const parameters = Type.Object(
  {
    action: lit(SCI_TOOL_ACTIONS),
    operationId: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 64,
        description: "Optional idempotency key (run_script_write).",
      })
    ),
    script: lit(SCI_SCRIPT_NAMES),
    command: lit([...new Set([...SCI_READ_COMMANDS, ...SCI_WRITE_COMMANDS])]),
    args: Type.Optional(
      Type.Array(Type.String(), { description: "Arguments after the command, one string each." })
    ),
    stdin: Type.Optional(Type.String({ description: "Text for standard input; rarely needed." })),
    timeoutSeconds: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: SCI_TIMEOUT_MAX_SECONDS,
        description: `default ${SCI_TIMEOUT_DEFAULT_SECONDS}`,
      })
    ),
  },
  { additionalProperties: false }
);

const description = [
  "Runs a script of the bundled research skills (sci-skills) with the workbench's own Node, in the Project folder: never run `node <skill-dir>/scripts/…` yourself, give the script's name (library, proposal, progress, paper-argument, paper) and its command, and the rest of the line as args.",
  "run_script is for commands that only read: library check|card|uses, proposal check, progress fingerprint|align|check|status, paper-argument judgements|shape|check, paper lint-outline|check|cites. run_script_write is for the three that write a file, each to one fixed place: library merge (only <data dir>/argument-library/library.json, from a link list in that folder), progress init and proposal convert (only on proposals/<name>/round-N.json or round-N.canvas, making the file beside it, which must not exist yet).",
  `Paths in args start at the Project folder, must not contain \`..\`, are resolved through symbolic links and must then lie in the Project folder (not in the data directory) or in the data directory's argument-library folder; the script is given, and prints, that absolute path. A folder argument with a symbolic link anywhere below it is refused (at most 5000 entries; paper folders 3 levels), and so is an option given twice. These read checks are a guard rail so internal JSON is not used as a literature interface, not a security boundary; the writes to the fixed places are the guarantee. Paths that a checked file names inside its content are read by the script as usual. The result has exitCode (0 is ok; the script's own errors are in stderr, as the skill describes), stdout, stderr (each cut at ${SCI_OUTPUT_MAX_BYTES / 1024} KiB, with stdoutTruncated / stderrTruncated) and timedOut; rejected means the script was not started (name, command or path argument not allowed), integrity_failed means the bundled copy is not the pinned one. The find-papers script ads.mjs is not here: search ADS with the library tool's search_ads.`,
].join(" ");

/** The tool's status for a run: only a script's own success is ok; a stopped write may have partly run. */
export function sciRunStatus(result: SciRunResult): CopilotOperation["status"] {
  switch (result.status) {
    case "ok":
      return "ok";
    case "rejected":
      return "rejected";
    case "timeout":
    case "interrupted":
      return "interrupted";
    default:
      return "error";
  }
}

/** What of a result is always kept when the window is nearly full: the rest of the answer is small. */
const ROOM_FLOOR = 2_000;

/**
 * The result, with its two output streams shortened (from the end) until it fits the room the model's window has left
 * (`budget()`, bytes of JSON), the way the reader and argument tools keep one call from filling a small window. A stream
 * that was shortened here is reported as truncated, like one cut at the stream limit. Without a room, or when it fits,
 * the result is returned as it is.
 */
export function fitSciResult(result: SciRunResult, room: number | undefined): SciRunResult {
  if (room === undefined || !("stdout" in result)) return result;
  const limit = Math.max(ROOM_FLOOR, Math.floor(room));
  const size = (r: SciRunResult) => Buffer.byteLength(JSON.stringify(r));
  if (size(result) <= limit) return result;
  const cut = (value: string, keep: number): string => {
    const bytes = Buffer.from(value, "utf8").subarray(0, Math.max(0, keep));
    const shown = bytes.toString("utf8");
    return shown.endsWith("�") ? shown.slice(0, -1) : shown;
  };
  const fixed = size({ ...result, stdout: "", stderr: "" });
  const available = Math.max(0, limit - fixed);
  // the error stream is what explains a failure: it keeps up to half of what is left, the output the rest
  const errBytes = Buffer.byteLength(result.stderr);
  const outBytes = Buffer.byteLength(result.stdout);
  const errKeep = Math.min(errBytes, Math.max(Math.floor(available / 2), available - outBytes));
  const outKeep = available - errKeep;
  // a JSON string is larger than its text (escapes): shrink until the whole fits
  let stdout = cut(result.stdout, outKeep);
  let stderr = cut(result.stderr, errKeep);
  let fitted: SciRunResult = {
    ...result,
    stdout,
    stderr,
    stdoutTruncated: result.stdoutTruncated || stdout !== result.stdout,
    stderrTruncated: result.stderrTruncated || stderr !== result.stderr,
  };
  for (let guard = 0; guard < 40 && size(fitted) > limit; guard++) {
    stdout = cut(stdout, Math.floor(Buffer.byteLength(stdout) * 0.8));
    stderr = cut(stderr, Math.floor(Buffer.byteLength(stderr) * 0.8));
    fitted = {
      ...result,
      stdout,
      stderr,
      stdoutTruncated: result.stdoutTruncated || stdout !== result.stdout,
      stderrTruncated: result.stderrTruncated || stderr !== result.stderr,
    };
  }
  return fitted;
}

const record = (id: string, action: string, partial: Partial<CopilotOperation>) =>
  recordFor(SCI_TOOL_NAME, id, action, partial);

export function createSciTool(context: SciToolContext) {
  return defineTool({
    name: SCI_TOOL_NAME,
    label: "Research scripts",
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
      const parsed = parseCatalogCall(SCI_TOOL_NAME, rest);
      if (!parsed.match || !parsed.success)
        return done(record(toolCallId, action, { status: "unsupported" }), {
          ok: false,
          status: "unsupported",
          detail: parsed.match ? "invalid parameters" : "unknown action",
          ...(parsed.match ? { issues: parsed.issues.slice(0, 5) } : {}),
        });
      // Same switch as the file tools, read at this call: `off` refuses (the CLI's sci commands are not asked).
      if ((context.fileToolsPermission?.() ?? "off") === "off")
        return done(record(toolCallId, action, { status: "rejected" }), {
          ok: false,
          status: "rejected",
          detail:
            "the user turned the file and command permission off, and this tool runs programs and writes files in the Project folder, so it is refused; nothing ran. Tell the user",
        });
      const kind = parsed.op.name === "run_script_write" ? "run_script_write" : "run_script";
      const request = parsed.params as {
        script: string;
        command: string;
        args?: string[];
        stdin?: string;
        timeoutSeconds?: number;
      };
      try {
        if (kind === "run_script") {
          const result = await runSciOperation(context.sci, kind, request, signal);
          return done(
            record(toolCallId, action, { status: sciRunStatus(result) }),
            fitSciResult(result, context.budget?.())
          );
        }
        return await runOperation(
          context,
          {
            tool: SCI_TOOL_NAME,
            toolCallId,
            action,
            rest,
            requestedId,
            readBack:
              "read the file the command writes (library merge: the library.json it names; progress init: the record next to the round; proposal convert: round-N.json next to the canvas) to find out",
          },
          async (op) => {
            if (!op.begin({ summary: `${request.script} ${request.command}` }))
              return op.notSaved("written");
            const result = await op.track(runSciOperation(context.sci, kind, request, signal));
            return op.finish(
              done(
                record(toolCallId, action, { status: sciRunStatus(result) }),
                fitSciResult(result, context.budget?.())
              )
            );
          }
        );
      } catch {
        return done(record(toolCallId, action, { status: "unknown" }), {
          ok: false,
          status: "unknown",
          detail:
            "unexpected failure; the outcome is not known, read the file the command writes before retrying",
        });
      }
    },
  });
}
