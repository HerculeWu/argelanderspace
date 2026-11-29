/**
 * Sci-domain entries of the operation catalog (sci-skills-alignment ticket 03; ADR 0016, contracts「与 sci-skills 对齐」
 * 第七款): the one door through which the workbench runs a script of the bundled research skills with the Node that runs
 * the workbench (the desktop package's Node is not on `PATH`, and the application does not change `PATH`).
 *
 * Two operations, because an entry has one effect (docs/operation-catalog.md): `run_script` runs a command that only
 * reads, `run_script_write` the three that write a file (`library merge`, `progress init`, `proposal convert`); the
 * writes ask no confirmation card (ticket 03 补定 (e): what they write can be rebuilt from their input). A script is
 * named, never given as a path; its commands and the scripts themselves are the fixed table of `sci-scripts.ts`.
 */
import { z } from "zod";
import { defineOperation } from "./operation-def.js";
import {
  SCI_OUTPUT_MAX_BYTES,
  SCI_READ_COMMANDS,
  SCI_SCRIPT_NAMES,
  SCI_STDIN_MAX_BYTES,
  SCI_TIMEOUT_DEFAULT_SECONDS,
  SCI_TIMEOUT_MAX_SECONDS,
  SCI_WRITE_COMMANDS,
  SCI_WRITE_SCRIPT_NAMES,
} from "./sci-scripts.js";

/** The actions of the Copilot `sci` tool: exactly the cataloged operations. */
export const SCI_TOOL_ACTIONS = ["run_script", "run_script_write"] as const;

const ARGUMENT = z
  .string()
  .max(4096)
  .regex(/^[^\0]*$/, "an argument cannot contain a NUL character");

/** What both operations share besides `script` and `command`. */
const RUN_SHAPE = {
  /** The arguments after the command, one string each; no shell reads them (the script gets the array as it is). */
  args: z.array(ARGUMENT).max(64).optional(),
  /** Text given to the script on standard input (none of the whitelisted commands reads it today). */
  stdin: z
    .string()
    .refine((text) => new TextEncoder().encode(text).length <= SCI_STDIN_MAX_BYTES, {
      message: `standard input is at most ${SCI_STDIN_MAX_BYTES} bytes (UTF-8)`,
    })
    .optional(),
  /** Seconds the script may run before it is stopped (1 to 300; default 60). */
  timeoutSeconds: z.number().int().min(1).max(SCI_TIMEOUT_MAX_SECONDS).optional(),
};

export const SciRunScriptParamsSchema = z
  .object({
    script: z.enum(SCI_SCRIPT_NAMES),
    command: z.enum(SCI_READ_COMMANDS),
    ...RUN_SHAPE,
  })
  .strict();

export const SciRunScriptWriteParamsSchema = z
  .object({
    script: z.enum(SCI_WRITE_SCRIPT_NAMES),
    command: z.enum(SCI_WRITE_COMMANDS),
    ...RUN_SHAPE,
  })
  .strict();

const Streams = {
  stdout: z.string(),
  stderr: z.string(),
  /** True when the script wrote more than {@link SCI_OUTPUT_MAX_BYTES} bytes to that stream: the text is its beginning. */
  stdoutTruncated: z.boolean(),
  stderrTruncated: z.boolean(),
};

/**
 * What a run answers. `ok` and `failed` are the script's own exit (0, or not); `timeout` and `interrupted` stopped it
 * (a script that writes may have written part); `rejected` is a call that was not run at all (a script, command or path
 * the entry does not allow); `integrity_failed` is a bundled file that is not the pinned one, `unavailable` is a
 * program with no bundled copy to run; `error` is a script that could not be started.
 */
export const SciRunResultSchema = z.union([
  z
    .object({ ok: z.literal(true), status: z.literal("ok"), exitCode: z.literal(0), ...Streams })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      status: z.enum(["failed", "timeout", "interrupted"]),
      /** The script's exit code; null when it was stopped by a signal (a timeout or an interruption). */
      exitCode: z.number().int().nullable(),
      timedOut: z.boolean(),
      ...Streams,
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      status: z.enum(["rejected", "integrity_failed", "unavailable", "error"]),
      detail: z.string(),
      /** For `integrity_failed`: the files that differ from the pinned record. */
      files: z.array(z.string()).optional(),
    })
    .strict(),
]);

const SCRIPT_NOTE = `the bundled scripts library, proposal, progress, paper-argument, paper (not find-papers' ads: use discovery search-ads); run with the Node of the workbench, in the Project folder, so a relative path in args starts there; a path argument has no \`..\`, is resolved through symbolic links, must lie in the Project folder (not in the data directory) or in the argument-library folder of the data directory, and is the absolute path the script is given and prints; a folder argument with a symbolic link below it, or an option given twice, is refused (read checks are a guard rail against using internal JSON as a literature interface, not a security boundary). Output is cut at ${SCI_OUTPUT_MAX_BYTES / 1024} KiB per stream; default ${SCI_TIMEOUT_DEFAULT_SECONDS} s, at most ${SCI_TIMEOUT_MAX_SECONDS} s.`;

export const SCI_RUN_SCRIPT_OPERATION = defineOperation({
  domain: "sci",
  name: "run_script",
  summary: `Run a read-only command of ${SCRIPT_NOTE} Returns exit code, stdout, stderr and whether it timed out.`,
  effect: "read",
  confirm: "none",
  navigates: false,
  params: SciRunScriptParamsSchema,
  result: SciRunResultSchema,
});

export const SCI_RUN_SCRIPT_WRITE_OPERATION = defineOperation({
  domain: "sci",
  name: "run_script_write",
  summary: `Run a command that writes a file (library merge, progress init, proposal convert) of ${SCRIPT_NOTE} It writes to one fixed place only (a guarantee): argument-library/library.json, or beside a round file in proposals/<name>/.`,
  effect: "write",
  confirm: "none",
  navigates: false,
  params: SciRunScriptWriteParamsSchema,
  result: SciRunResultSchema,
});
