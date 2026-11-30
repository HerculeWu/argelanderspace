/**
 * `papers/` (sci-skills-alignment ticket 14; contracts「与 sci-skills 对齐」第四款): the Project folder's
 * `papers/<paper>/argument.json`, `paper.md`, `vN/` and `final/`, as plain files that external agents write and that the
 * page's Paper view reads and (for `argument.json` only) edits. This file holds the shapes the reader (core
 * `research/papers.ts`), the routes, the operations and the page share.
 *
 * A thing read from disk is its value, nothing there, or why it cannot be taken (`ReadOutcome`, research.ts). `absent` is
 * only ENOENT. A Paper's `argument.json` additionally comes with the content fingerprint a writer presents back.
 */
import { z } from "zod";
import { type ReadProblem, ReadProblemSchema } from "./research.js";

export const PAPERS_DIR = "papers";
export const PAPER_ARGUMENT_FILE = "argument.json";
export const PAPER_MD_FILE = "paper.md";
export const PAPER_FINAL_DIR = "final";
/** `v1`, `v2`, ...: a Version folder (upstream `write-paper`). */
export const PAPER_VERSION_PATTERN = /^v(\d+)$/;

/** What the Paper reader examines at most; beyond these the answer says it was cut and never answers "absent". */
export const PAPER_LIMITS = {
  /** Paper folders read in one listing. */
  maxPapers: 200,
  /** Folder NAMES counted past the ones read. */
  maxPaperNames: 5000,
  /** Entries examined in one Paper's folder (only the first level is looked at). */
  maxEntries: 500,
  /** `argument.json` read at most this big. */
  argumentMaxBytes: 16 * 1024 * 1024,
  /** `paper.md` read at most this big. */
  paperMdMaxBytes: 4 * 1024 * 1024,
  /** Version folders named in one answer. */
  maxVersions: 100,
} as const;

/**
 * Why a Paper's file cannot be taken: the research page's categories (`ReadProblemKind`). A folder of `papers/` that
 * differs from the asked name only by case or Unicode form is reported apart (`name_collision`), not as a file problem.
 */
export const PaperProblemSchema = ReadProblemSchema;
export type PaperProblem = ReadProblem;

const FileState = z.discriminatedUnion("state", [
  z.object({ state: z.literal("ok"), bytes: z.number().int() }).strict(),
  z.object({ state: z.literal("absent") }).strict(),
  z.object({ state: z.literal("problem"), problem: ReadProblemSchema }).strict(),
]);

export const PaperListEntrySchema = z
  .object({
    name: z.string(),
    /** The folder itself cannot be taken (a link, unreadable, not a folder): nothing below it was read. */
    problem: ReadProblemSchema.optional(),
    /** Other folders of `papers/` that differ from this name only by case or Unicode form. */
    lookalikes: z.array(z.string()).optional(),
    /** `argument.json`: present, absent, or why it cannot be taken. Never `absent` for anything but ENOENT. */
    argument: z.enum(["present", "absent"]).or(z.string()),
    /** `paper.md`. */
    paperMd: z.enum(["present", "absent"]).or(z.string()),
    versions: z.number().int(),
    final: z.boolean(),
    /** The folder holds more entries than the reader examines: `versions` and `final` are "at least". */
    truncated: z.boolean().optional(),
    /** The folder could not be listed (the system's code): `versions` is NOT KNOWN (it says 0 only because nothing was seen). */
    versionsUnreadable: z.string().optional(),
  })
  .strict();
export type PaperListEntry = z.infer<typeof PaperListEntrySchema>;

export const PaperListResultSchema = z
  .object({
    /** `papers/` itself: a folder, not there, or why it cannot be taken. */
    folder: z.enum(["ok", "absent"]).or(z.string()),
    folderProblem: ReadProblemSchema.optional(),
    papers: z.array(PaperListEntrySchema),
    /** Folders counted in all (exact up to `maxPaperNames`; `totalIsLowerBound` says it is "at least"). */
    total: z.number().int(),
    totalIsLowerBound: z.boolean().optional(),
    /** Paper folders past `maxPapers`: counted, not read. */
    unread: z.number().int(),
  })
  .strict();
export type PaperListResult = z.infer<typeof PaperListResultSchema>;

export const PaperReadResultSchema = z.discriminatedUnion("ok", [
  z
    .object({
      ok: z.literal(true),
      name: z.string(),
      /** `argument.json` as read: the file (as the shared schema's JSON, not typed here) and its fingerprint, absent, or why not. */
      argument: z.discriminatedUnion("state", [
        z
          .object({
            state: z.literal("ok"),
            file: z.unknown(),
            fingerprint: z.string(),
            bytes: z.number().int(),
          })
          .strict(),
        z.object({ state: z.literal("absent") }).strict(),
        z.object({ state: z.literal("problem"), problem: ReadProblemSchema }).strict(),
      ]),
      paperMd: z.discriminatedUnion("state", [
        z.object({ state: z.literal("ok"), text: z.string(), bytes: z.number().int() }).strict(),
        z.object({ state: z.literal("absent") }).strict(),
        z.object({ state: z.literal("problem"), problem: ReadProblemSchema }).strict(),
      ]),
      versions: z.array(z.string()),
      final: FileState.or(z.object({ state: z.literal("dir") }).strict()),
      truncated: z.boolean().optional(),
      /** The folder could not be listed (the system's code): the Versions are NOT KNOWN, `versions` is empty. */
      versionsUnreadable: z.string().optional(),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      status: z.enum(["bad_name", "not_found", "name_collision", "problem", "error"]),
      detail: z.string(),
      problem: ReadProblemSchema.optional(),
    })
    .strict(),
]);
export type PaperReadResult = z.infer<typeof PaperReadResultSchema>;

/**
 * How many Version folders a Paper has, as well as the read knows: an exact number, "at least N" (the folder holds more
 * entries than are examined), or not known (the folder cannot be listed). Never 0 for what was not seen.
 */
export type VersionStanding =
  | { state: "exact"; count: number }
  | { state: "at_least"; count: number }
  | { state: "unknown" };

export function versionStanding(read: {
  versions: number | readonly unknown[];
  truncated?: boolean | undefined;
  versionsUnreadable?: string | undefined;
}): VersionStanding {
  if (read.versionsUnreadable !== undefined) return { state: "unknown" };
  const count = typeof read.versions === "number" ? read.versions : read.versions.length;
  return { state: read.truncated ? "at_least" : "exact", count };
}

/** `papers/` changed (an external agent, a hand edit, or this workbench's own write): the page reads again. */
export const WsPapersChangedSchema = z.object({
  type: z.literal("papers.changed"),
  /** The Paper folders that changed; empty when `papers/` itself appeared, vanished or changed shape. */
  names: z.array(z.string()),
  /** ISO-8601 timestamp. */
  at: z.string(),
});
export type WsPapersChanged = z.infer<typeof WsPapersChangedSchema>;

/** A Paper name the routes and operations take: one path segment, no separator, no dot start, no control character. */
export function validPaperName(name: string): boolean {
  return (
    name !== "" &&
    name !== "." &&
    name !== ".." &&
    !name.startsWith(".") &&
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
    !/[/\\\u0000-\u001f]/.test(name) &&
    name.length <= 200
  );
}

// ---- What a Ground's source names ------------------------------------------------------------------------------------ //

/**
 * The four things a Paper's Ground (or `sources` entry) can name, classified as upstream's `paper-argument.mjs` `classify`
 * does, in its order: a judgement (`<proposal>/round-<k>:C<n>`), a card or figure of this graph (a bare id of the graph), a
 * card of the argument library (`<paper key>:<card id>`), or else a file of the Project. The page jumps only where the
 * target resolves; otherwise it shows the text.
 */
export type PaperSourceRef =
  | { type: "judgement"; ref: string; name: string; round: number; id: string }
  | { type: "node"; ref: string }
  | { type: "library"; ref: string; paper: string; card: string }
  | { type: "file"; ref: string };

const JUDGEMENT = /^([A-Za-z0-9._-]+)\/round-(\d+):(C\d+)$/;
const LIBRARY = /^([A-Za-z0-9._-]+):([^\s/]\S*)$/;

export function classifyPaperSource(source: string, ids: ReadonlySet<string>): PaperSourceRef {
  const s = source.trim();
  const j = JUDGEMENT.exec(s);
  if (j)
    return {
      type: "judgement",
      ref: s,
      name: j[1] as string,
      round: Number(j[2]),
      id: j[3] as string,
    };
  if (ids.has(s)) return { type: "node", ref: s };
  const l = LIBRARY.exec(s);
  if (l) return { type: "library", ref: s, paper: l[1] as string, card: l[2] as string };
  return { type: "file", ref: s };
}

/**
 * Every project file a Paper's graph names, normalized: the `file` sources of its Grounds and of `sources`, and the figures'
 * `file` paths. This is the list the file route accepts for a Paper (it re-reads the graph and builds it itself, so a path
 * the page offers is exactly a path the server opens). A bare source that is a judgement, a card of the graph or a library
 * card is not a file.
 */
export function paperFilePaths(file: {
  arguments: readonly {
    id: string;
    grounds: readonly { source?: string | null }[];
    sources: readonly string[];
  }[];
  figures: readonly { id: string; file?: string | null }[];
}): Set<string> {
  const ids = new Set<string>([
    ...file.arguments.map((a) => a.id),
    ...file.figures.map((f) => f.id),
  ]);
  const out = new Set<string>();
  const add = (text: string | null | undefined) => {
    if (typeof text !== "string" || text.trim() === "") return;
    const ref = classifyPaperSource(text, ids);
    if (ref.type === "file") out.add(normalizePaperPath(ref.ref));
  };
  for (const a of file.arguments) {
    for (const g of a.grounds) add(g.source);
    for (const s of a.sources) add(s);
  }
  for (const f of file.figures) add(f.file);
  out.delete("");
  return out;
}

/** The path as the file route normalizes it: forward slashes, no empty or `.` parts. */
export function normalizePaperPath(path: string): string {
  return path
    .replaceAll("\\", "/")
    .split("/")
    .filter((part) => part !== "" && part !== ".")
    .join("/");
}

// ---- The upstream checks, as the operations and the page answer them ------------------------------------------------- //

/**
 * `paper-argument check` on a Paper. `errors` are its `error:` lines (the graph is not acceptable), `faults` its `fault:`
 * lines (card faults to look at again: they never fail the check and are listed apart). `graphRules`: `ran` only when the
 * script is known to have reached its graph rules (exit 0, or every error line one of the post-schema kinds); `partial` when it
 * stopped at an earlier finding (`blocker`), `not_run` when it did not run or ended without an error line it could be read
 * from. Only `ran` with no `errors` is a pass; the page never shows anything else as one.
 */
export const PaperCheckResultSchema = z.discriminatedUnion("ok", [
  z
    .object({
      ok: z.literal(true),
      name: z.string(),
      /** The fingerprint of the `argument.json` that was checked. */
      fingerprint: z.string(),
      state: z.enum(["pass", "errors", "incomplete"]),
      errors: z.array(z.string()),
      faults: z.array(z.string()),
      graphRules: z.enum(["ran", "partial", "not_run"]),
      blocker: z.string().optional(),
      /** The runner cut the script's output: the lists are "at least" what it found, and the answer is never a pass. */
      truncated: z.boolean().optional(),
      /** The library check part: `library.json` was given to the script (the `names … is not a card of the library` rule ran). */
      library: z.enum(["checked", "absent", "unreadable"]),
      note: z.string(),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      status: z.enum([
        "bad_name",
        "not_found",
        "name_collision",
        "problem",
        "unavailable",
        "error",
      ]),
      detail: z.string(),
      problem: ReadProblemSchema.optional(),
    })
    .strict(),
]);
export type PaperCheckResult = z.infer<typeof PaperCheckResultSchema>;
