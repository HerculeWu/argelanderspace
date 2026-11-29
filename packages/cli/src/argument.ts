/**
 * The agent-facing argument commands that are not catalog operations (论证图 ticket 07; ADR 0009, ADR 0017):
 *
 *   argument get / argument put   RETIRED (sci-skills alignment ticket 05, contracts "与 sci-skills 对齐" 第二款):
 *                                 they read and write no graph; stdout empty, stderr one fixed line that points at the
 *                                 new command, exit 1. The two lines are frozen (golden: `tests/argument.test.ts`).
 *   pdf-path <docId>              absolute path of a PDF Doc's original.pdf (frozen, unchanged)
 *
 * The argument graph itself is read and written by the catalog operations (`argument read | create | update | delete |
 * undo-delete | add-edge | remove-edge | replace | clear | read-reading | write-reading | check | read-legacy`,
 * `packages/cli/src/operations.ts`), in the shared sci-skills schema.
 *
 * Every message these commands print is worded HERE, in one line each: nothing of zod, commander (apart from the
 * unfrozen usage errors), V8 or Node leaks into a frozen text.
 */

import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { libraryPaths, readPdfMetadataIfPresent } from "@argelanderspace/core";
import { ConfigError } from "@argelanderspace/infra";
import type { Command } from "commander";
import { fail, resolveDataDir, withDataDir } from "./common.js";

/** An id longer than this is cut (with an ellipsis) where a message quotes it. */
const MAX_QUOTED_CHARS = 100;

// --------------------------------------------------------------------------- //
// Our own messages (one line each)
// --------------------------------------------------------------------------- //

/** An error whose message is already final: one line, our wording. */
class ArgumentCliError extends Error {}

/**
 * Characters `JSON.stringify` leaves as they are but that can start a new line or reorder text where a terminal or a
 * log viewer shows them: DEL, the C1 controls (U+0080–U+009F, NEL included), the line and paragraph separators, and
 * the bidirectional marks and controls.
 */
const UNSAFE_TO_SHOW = /[\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/**
 * The characters of `s` as they appear between JSON quotes: the escapes JSON makes (newline, quote, backslash, the
 * C0 controls, lone surrogates) plus `\uXXXX` for everything in {@link UNSAFE_TO_SHOW}.
 */
function escaped(s: string): string {
  return JSON.stringify(s)
    .slice(1, -1)
    .replace(UNSAFE_TO_SHOW, (c) => `\\u${(c.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`);
}

/** `s` in double quotes with {@link escaped} inside (a path, a file name): never a raw line break. */
function q(s: string): string {
  return `"${escaped(s)}"`;
}

/** Like {@link q}, cut to {@link MAX_QUOTED_CHARS} characters (ids): `"abc…"`. */
function quote(s: string): string {
  const chars = [...s];
  if (chars.length <= MAX_QUOTED_CHARS) return q(s);
  return `"${escaped(chars.slice(0, MAX_QUOTED_CHARS).join(""))}…"`;
}

function errnoCode(e: unknown): string {
  const code = (e as NodeJS.ErrnoException | null)?.code;
  return typeof code === "string" ? code : "UNKNOWN";
}

function isMissing(e: unknown): boolean {
  return (e as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

/** How many candidates are listed in an "unknown id" message (as `note` does). */
const MAX_CANDIDATES = 12;

/**
 * `unknown <kind> "<id>" — closest matches: … | available: … (N total) | <none>`, the shape of `note`'s. Same
 * wording, but built here: an empty id is matched against nothing (it would match every candidate as a "close"
 * one), and the "none" text says where we looked.
 */
function unknownMessage(
  kind: string,
  noneText: string,
  query: string,
  candidates: readonly string[]
) {
  const head = `unknown ${kind} "${escaped(query)}" — `;
  if (candidates.length === 0) return `${head}${noneText}`;
  const shown = candidates.map(escaped);
  const lower = query.toLowerCase();
  const close =
    query === ""
      ? []
      : candidates.filter((c) => {
          const cl = c.toLowerCase();
          return cl.includes(lower) || (lower.length >= 4 && lower.includes(cl));
        });
  if (close.length > 0) {
    return `${head}closest matches: ${close.slice(0, MAX_CANDIDATES).map(escaped).join(", ")}`;
  }
  const more = shown.length > MAX_CANDIDATES ? ` … (${shown.length} total)` : "";
  return `${head}available: ${shown.slice(0, MAX_CANDIDATES).join(", ")}${more}`;
}

/** Any error that is not already one of ours becomes one fixed line (the exception's own text is not printed). */
function asCliError(e: unknown): unknown {
  if (e instanceof ArgumentCliError) return e;
  // This repository's own sentence (`<path>/config.toml: "port" must be …`), printed as `note` prints it.
  if (e instanceof ConfigError) return new ArgumentCliError(e.message);
  const code = (e as NodeJS.ErrnoException | null)?.code;
  if (typeof code === "string") return new ArgumentCliError(`file system error (${code})`);
  return new ArgumentCliError(`unexpected failure (${e instanceof Error ? e.name : typeof e})`);
}

// --------------------------------------------------------------------------- //
// pdf-path
// --------------------------------------------------------------------------- //

/**
 * Doc ids under `output/` that are PDF Docs. Only a missing directory is "no docs"; one that cannot be listed is a
 * system error. A single Doc whose files cannot be read is skipped (this only feeds the candidates).
 */
function pdfDocIds(paths: ReturnType<typeof libraryPaths>): string[] {
  let names: string[];
  try {
    names = readdirSync(paths.outputDir);
  } catch (e) {
    if (isMissing(e)) return [];
    throw outputDirError(paths, e);
  }
  return names
    .filter((id) => {
      try {
        return (
          lstatSync(join(paths.outputDir, id, `${id}.json`)).isFile() &&
          readPdfMetadataIfPresent(paths, id) !== null
        );
      } catch {
        return false;
      }
    })
    .sort();
}

function outputDirError(paths: ReturnType<typeof libraryPaths>, e: unknown): ArgumentCliError {
  return new ArgumentCliError(
    `the output directory ${q(paths.outputDir)} could not be read (${errnoCode(e)})`
  );
}

/** The core's fixed messages for a PDF Doc whose files are not what they should be, in our wording. */
const PDF_METADATA_REASONS: Record<string, string> = {
  "invalid output directory": "the output directory is not a plain directory",
  "unsafe PDF Doc directory": "its folder is not a plain directory",
  "unsafe PDF Doc file": "its metadata file is not a regular file",
  "PDF metadata missing": "its metadata file is missing",
  "PDF metadata format is invalid": "its metadata is not marked as a PDF doc",
  "PDF metadata identity mismatch": "its metadata belongs to another doc",
  "invalid Doc metadata": "its metadata is not a JSON object",
};

function describePdfMetadataError(e: unknown): string {
  if (e instanceof SyntaxError) return "its metadata is not valid JSON";
  if (e instanceof Error && e.name === "ZodError")
    return "its metadata does not match the PDF doc format";
  const code = (e as NodeJS.ErrnoException | null)?.code;
  if (typeof code === "string") return `its files could not be read (${code})`;
  if (e instanceof Error && PDF_METADATA_REASONS[e.message] !== undefined) {
    return PDF_METADATA_REASONS[e.message] as string;
  }
  return "its metadata could not be read";
}

function runPdfPath(docId: string, dataDir: string): void {
  const paths = libraryPaths(dataDir);
  const unknown = (): ArgumentCliError =>
    new ArgumentCliError(
      unknownMessage(
        "PDF doc",
        `there are no PDF docs in ${q(paths.outputDir)}`,
        docId,
        pdfDocIds(paths)
      )
    );
  const unreadable = (e: unknown): ArgumentCliError =>
    new ArgumentCliError(`doc ${quote(docId)}: its files could not be read (${errnoCode(e)})`);

  // Only "there is no such file or directory" means "no such doc": a path we may not search, or an I/O error, says
  // so (the stored-graph reader makes the same distinction).
  try {
    if (!lstatSync(paths.outputDir).isDirectory()) {
      throw new ArgumentCliError(
        `doc ${quote(docId)}: ${PDF_METADATA_REASONS["invalid output directory"]}`
      );
    }
  } catch (e) {
    if (e instanceof ArgumentCliError) throw e;
    if (isMissing(e)) throw unknown();
    throw outputDirError(paths, e);
  }
  const plainName = docId !== "" && !/[/\\]/.test(docId) && !docId.startsWith(".");
  if (!plainName) throw unknown();
  const docDir = join(paths.outputDir, docId);
  let json: "present" | "absent" | "not-probed" = "not-probed";
  let docIsDirectory = false;
  try {
    docIsDirectory = lstatSync(docDir).isDirectory(); // failing to reach the entry is about output/ itself
  } catch (e) {
    if (isMissing(e)) throw unknown();
    throw outputDirError(paths, e);
  }
  if (docIsDirectory) {
    try {
      lstatSync(join(docDir, `${docId}.json`));
      json = "present";
    } catch (e) {
      if (!isMissing(e)) throw unreadable(e);
      json = "absent";
    }
  }
  let metadata: ReturnType<typeof readPdfMetadataIfPresent>;
  try {
    metadata = readPdfMetadataIfPresent(paths, docId);
  } catch (e) {
    throw new ArgumentCliError(`doc ${quote(docId)}: ${describePdfMetadataError(e)}`);
  }
  if (metadata === null) {
    if (json === "present") throw new ArgumentCliError(`doc ${quote(docId)} is not a PDF doc`);
    throw unknown();
  }
  let original: string;
  try {
    original = join(realpathSync(paths.outputDir), docId, "original.pdf");
  } catch (e) {
    throw unreadable(e);
  }
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(original);
  } catch (e) {
    if (isMissing(e))
      throw new ArgumentCliError(`the original PDF of doc ${quote(docId)} is missing`);
    throw unreadable(e);
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new ArgumentCliError(`the original PDF of doc ${quote(docId)} is not a regular file`);
  }
  console.log(original);
}

// --------------------------------------------------------------------------- //
// Registration
// --------------------------------------------------------------------------- //

/** Run a command body; every failure is printed as one `error: …` line of ours, exit 1. */
function guarded(body: () => void): void {
  try {
    body();
  } catch (e) {
    fail(asCliError(e));
  }
}

/**
 * The fixed lines of the two retired commands (contracts "与 sci-skills 对齐" 第二款; frozen from this wording on).
 * One line each, no trailing detail, nothing of the arguments the caller gave.
 */
export const RETIRED_ARGUMENT_GET =
  'error: "argument get" is retired and no longer reads any graph; use "argelanderspace argument read" instead';
export const RETIRED_ARGUMENT_PUT =
  'error: "argument put" is retired and no longer writes any graph; use "argelanderspace argument replace" instead';

/** A retired command: whatever it is given, stdout stays empty, one fixed line goes to stderr, exit 1. */
function retire(command: Command, line: string, description: string): void {
  command
    .description(description)
    .argument("[args...]", "ignored")
    .allowUnknownOption()
    .allowExcessArguments()
    .helpOption(false)
    .action(() => {
      console.error(line);
      process.exitCode = 1;
    });
}

export function registerArgumentCommands(program: Command): void {
  // `argument` is also the group of the catalog operations (`argument read`, ...): `registerOperationCommands` adds them
  // to this group.
  const argument = program
    .command("argument")
    .description("A work's argument graph (论证图) in the shared sci-skills schema.");

  retire(
    argument.command("get"),
    RETIRED_ARGUMENT_GET,
    'Retired: prints one error line and exits 1; use "argument read".'
  );
  retire(
    argument.command("put"),
    RETIRED_ARGUMENT_PUT,
    'Retired: prints one error line and exits 1; use "argument replace".'
  );

  withDataDir(program.command("pdf-path"))
    .description(
      "Print the absolute path of a PDF doc's original file (read-only; the PDF itself is not read)."
    )
    .argument("<docId>", "PDF doc id (pdf-…, see `search` doc_ids)")
    .action((docId: string, _opts: { dataDir?: string }, cmd: Command) => {
      guarded(() => runPdfPath(docId, resolveDataDir(cmd.optsWithGlobals())));
    });
}
