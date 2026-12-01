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
import { ReadProblemSchema } from "./research.js";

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
  /** Entries examined in one Version folder (and in its `build/` folder) when it is listed for its files and PDFs. */
  maxVersionEntries: 200,
  /** A report or `outline.md` of a Version read at most this big (bigger is `too_large`, not shown). */
  versionTextMaxBytes: 1024 * 1024,
  /** A Version's PDF read at most this big. */
  versionPdfMaxBytes: 64 * 1024 * 1024,
  /** `.tex` files of `sections/` read for the paragraph counts of one Version; more and the counts are not given. */
  maxSectionFiles: 40,
  /** Entries of any name examined in `sections/` (a folder holding more is not listed whole, so no count is given). */
  maxSectionEntries: 200,
  /** One section file read at most this big. */
  sectionFileMaxBytes: 512 * 1024,
  /** All the section files of one Version together, at most this big (more and the counts are not given). */
  sectionsTotalMaxBytes: 4 * 1024 * 1024,
  /** How long the counts of one Version may take to work out, in milliseconds (past it the worker is ended and no count is given). */
  textComputeMs: 2000,
  /** PDFs named for one Version. */
  maxVersionPdfs: 10,
  /** Outline entries returned for one Version (more is `truncated`). */
  maxOutlineEntries: 2000,
  /** Items of the referee's classification returned. */
  maxClassifiedItems: 500,
  /** Outline entries listed (id and section) in one outline-impact answer; the count itself is not cut by this. */
  maxImpactEntries: 30,
  /** Versions named as "not read" in one outline-impact answer (the rest are counted). */
  maxImpactUnread: 10,
  /** All the `outline.md` files of one outline-impact count together, at most this big (more: the Versions left are "not read"). */
  outlineImpactMaxBytes: 16 * 1024 * 1024,
  /** Card ids one outline-impact request may name (a graph of the largest `argument.json` has fewer cards than this). */
  maxImpactIds: 200000,
  /** The body of one outline-impact request, at most this big (an id has no length limit of its own: upstream has none). */
  maxImpactBodyBytes: 24 * 1024 * 1024,
} as const;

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
      /** `papers/` holds more entries than the name check lists: whether another folder differs from this name only by case was NOT checked. */
      collisionCheck: z.literal("not_run").optional(),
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

// ---- Versions (`papers/<paper>/vN/`, `final/`) and what is read from them (ticket 15) ------------------------------------ //

/**
 * The files of a Version the page reads as text, as upstream `write-paper` names them. The PDF is separate (`pdfs`): its name
 * is the build's, so a Version lists the PDFs it holds (`main.pdf`, `build/main.pdf`, any other `*.pdf` at those two places).
 */
export const PAPER_VERSION_FILES = [
  "outline.md",
  "OUTLINE-REPORT.md",
  "REPORT.md",
  "CALIBRATION.md",
  "REVIEW.md",
  "REFEREE.md",
] as const;
export type PaperVersionFile = (typeof PAPER_VERSION_FILES)[number];

/** `v3` or `final`: the only two names of a Version the routes take. */
export const validVersionName = (name: string): boolean =>
  name === PAPER_FINAL_DIR || PAPER_VERSION_PATTERN.test(name);

const VersionFileStatusSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("present"), bytes: z.number().int() }).strict(),
  z.object({ state: z.literal("absent") }).strict(),
  z.object({ state: z.literal("problem"), problem: ReadProblemSchema }).strict(),
]);
const versionFiles = <T extends z.ZodType>(value: T) =>
  z
    .object({
      "outline.md": value,
      "OUTLINE-REPORT.md": value,
      "REPORT.md": value,
      "CALIBRATION.md": value,
      "REVIEW.md": value,
      "REFEREE.md": value,
    })
    .strict();

/** A PDF a Version holds: its path in the Version folder (`main.pdf`, `build/main.pdf`), and why it cannot be opened (a link, not a regular file). */
export const VersionPdfSchema = z
  .object({ path: z.string(), problem: ReadProblemSchema.optional() })
  .strict();
export type VersionPdf = z.infer<typeof VersionPdfSchema>;

/** The path of a Version's PDF the route takes: `x.pdf` or `build/x.pdf`, one plain name, no dot start. */
export const validVersionPdfPath = (path: string): boolean =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
  /^(?:build\/)?[^/\\.\u0000-\u001f][^/\\\u0000-\u001f]{0,199}\.pdf$/i.test(path);

/** One Version folder as the listing sees it (`lstat` and names only: no file is opened). */
export const PaperVersionSummarySchema = z
  .object({
    /** `v3` or `final`. */
    name: z.string(),
    number: z.number().int().nullable(),
    /** The folder itself cannot be taken (a link, not a folder, unreadable): nothing below it was looked at. */
    problem: ReadProblemSchema.optional(),
    /** The folder could not be listed (the system's code): the files and PDFs below are NOT KNOWN. */
    unlisted: z.string().optional(),
    /** The folder holds more entries than are examined: a file or PDF not listed may still be there. */
    truncated: z.boolean().optional(),
    /**
     * A short stamp of what the page shows of this Version (the six files, the PDFs, `sections/`; `lstat` only, nothing opened):
     * it changes when any of it changes, so the page reads this Version again only then. Absent from an older server.
     */
    stamp: z.string().optional(),
    files: versionFiles(VersionFileStatusSchema),
    pdfs: z.array(VersionPdfSchema),
  })
  .strict();
export type PaperVersionSummary = z.infer<typeof PaperVersionSummarySchema>;

export const PaperVersionsResultSchema = z.discriminatedUnion("ok", [
  z
    .object({
      ok: z.literal(true),
      name: z.string(),
      versions: z.array(PaperVersionSummarySchema),
      final: PaperVersionSummarySchema.nullable(),
      /** The Paper's folder holds more entries than are examined: there may be Versions not listed. */
      truncated: z.boolean().optional(),
      /** The Paper's folder could not be listed (the system's code): the Versions are NOT KNOWN. */
      unlisted: z.string().optional(),
      /** How many older `vN` folders are left out because only the newest `PAPER_LIMITS.maxVersions` are listed. */
      olderOmitted: z.number().int().positive().optional(),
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
export type PaperVersionsResult = z.infer<typeof PaperVersionsResultSchema>;

const TextOutcomeSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("ok"), text: z.string(), bytes: z.number().int() }).strict(),
  z.object({ state: z.literal("absent") }).strict(),
  z.object({ state: z.literal("problem"), problem: ReadProblemSchema }).strict(),
]);

export const OutlineEntrySchema = z
  .object({
    id: z.string(),
    /** The `##` section's title and group (`Results · simulation`), the `###` subsection above the entry. */
    section: z.string().nullable(),
    group: z.string().nullable(),
    subsection: z.string().nullable(),
    line: z.number().int(),
    /** The fields in the order written (`cards`, `kind`, `role`, ...). */
    fields: z.array(z.object({ name: z.string(), value: z.string() }).strict()),
    instructions: z.array(z.string()),
    /** The `cards` field read as upstream does: `r-width (Claim, Grounds), e-dynamics` → ids with their parts. */
    cards: z.array(z.object({ id: z.string(), parts: z.array(z.string()) }).strict()),
  })
  .strict();
export type OutlineEntry = z.infer<typeof OutlineEntrySchema>;

export const PaperOutlineSchema = z
  .object({
    entries: z.array(OutlineEntrySchema),
    /** More entries than `maxOutlineEntries` are in the file; the rest are not returned. */
    truncated: z.boolean().optional(),
  })
  .strict();
export type PaperOutline = z.infer<typeof PaperOutlineSchema>;

export const REFEREE_CLASSES = ["a", "b", "c", "d"] as const;
export type RefereeClass = (typeof REFEREE_CLASSES)[number];

/**
 * The classification the main session appends to `REFEREE.md` (upstream `write-paper` step 4: (a) the graph is wrong; (b) the
 * text claims more than its card; (c) it needs a new analysis; (d) the referee is wrong). Upstream does not fix a layout, so a
 * report is `parsed` only when a heading names a classification and EVERY list item under it carries one `(a)`..`(d)` marker;
 * anything else is `unparsed` (shown as the file says, never guessed) or `none` (no such section).
 */
export const RefereeClassificationSchema = z.discriminatedUnion("state", [
  z
    .object({
      state: z.literal("parsed"),
      heading: z.string(),
      groups: z.array(
        z
          .object({
            class: z.enum(REFEREE_CLASSES),
            items: z.array(z.string()),
          })
          .strict()
      ),
      truncated: z.boolean().optional(),
    })
    .strict(),
  z.object({ state: z.literal("unparsed"), reason: z.string() }).strict(),
  z.object({ state: z.literal("none") }).strict(),
]);
export type RefereeClassification = z.infer<typeof RefereeClassificationSchema>;

/** One paragraph of a Version's text as upstream `units` finds it: from a `% outline: <id>` line to the next. */
export const VersionParagraphSchema = z
  .object({
    id: z.string(),
    file: z.string(),
    /** The `% source:` line's class (`copy`, `imitate`, `written`), as upstream `check` reads it; null: no such line it can read. */
    source: z.enum(["copy", "imitate", "written"]).nullable(),
    notWritten: z.boolean(),
    /** Upstream's word count of the paragraph's prose (`wordCount(prose(...))`). */
    words: z.number().int(),
  })
  .strict();
export type VersionParagraph = z.infer<typeof VersionParagraphSchema>;

/**
 * The paragraphs of `sections/*.tex` (name order), the only deterministic source of copied / imitated / written counts and of
 * a paragraph's words against its entry's budget. `incomplete`: a file was not taken or there were too many, so NO count is given.
 */
export const VERSION_TEXT_CAUSES = [
  /** `sections/` is a symbolic link: it is not followed. */
  "sections_link",
  /** `sections/` exists and is not a folder. */
  "sections_not_folder",
  /** `sections/` cannot be listed (the system's code in `reason`). */
  "unlisted",
  /** More `.tex` files than `maxSectionFiles`. */
  "too_many_files",
  /** More entries than `maxSectionEntries`: the listing is not whole. */
  "too_many_entries",
  /** A `.tex` entry is a link or not a regular file (`file` names it). */
  "file_problem",
  /** A `.tex` file is over `sectionFileMaxBytes` (`file` names it). */
  "too_large",
  /** The `.tex` files together are over `sectionsTotalMaxBytes`. */
  "too_large_total",
  /** A `.tex` file is not UTF-8 (`file` names it). */
  "not_utf8",
  /** A `.tex` file the system refuses to read (`file` names it; the code is in `reason`). */
  "unreadable",
  /** The counts took longer than `textComputeMs`: the worker was ended. */
  "too_slow",
  /** The computation itself did not happen (no worker, a crash, no answer, out of memory, waited too long for its turn): nothing to do with any file, no `file`, `reason` is short and has no local path. Not remembered: the next request tries again. */
  "not_computed",
] as const;
export type VersionTextCause = (typeof VERSION_TEXT_CAUSES)[number];

export const VersionTextSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("ok"), paragraphs: z.array(VersionParagraphSchema) }).strict(),
  /** There is no `sections/` (or no `.tex` in it): there is nothing to count, which is not "cannot be read". */
  z.object({ state: z.literal("absent") }).strict(),
  z
    .object({
      state: z.literal("incomplete"),
      cause: z.enum(VERSION_TEXT_CAUSES),
      /** A `.tex` file's name (a plain name inside `sections/`), where the cause is about one file. */
      file: z.string().optional(),
      reason: z.string(),
    })
    .strict(),
]);
export type VersionText = z.infer<typeof VersionTextSchema>;

export const PaperVersionReadSchema = z.discriminatedUnion("ok", [
  z
    .object({
      ok: z.literal(true),
      name: z.string(),
      version: z.string(),
      number: z.number().int().nullable(),
      /** The folder cannot be taken (a link, not a folder): no file below it was opened. */
      problem: ReadProblemSchema.optional(),
      files: versionFiles(TextOutcomeSchema),
      /** `outline.md` parsed as upstream's `parseOutline` does; null where the file was not taken. */
      outline: PaperOutlineSchema.nullable(),
      /** The classification of `REFEREE.md`; null where the file was not taken. */
      referee: RefereeClassificationSchema.nullable(),
      /** The paragraphs of the text (`sections/`); absent in an answer of an older server. */
      text: VersionTextSchema.optional(),
      pdfs: z.array(VersionPdfSchema),
      /** The folder could not be listed (the system's code) or holds more entries than are examined: `pdfs` is then not the whole. */
      unlisted: z.string().optional(),
      truncated: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      status: z.enum([
        "bad_name",
        "bad_version",
        "not_found",
        "name_collision",
        "problem",
        "error",
      ]),
      detail: z.string(),
      problem: ReadProblemSchema.optional(),
    })
    .strict(),
]);
export type PaperVersionRead = z.infer<typeof PaperVersionReadSchema>;

/**
 * One run of `paper lint-outline` or `paper check` on a Version (upstream `write-paper/scripts/paper.mjs`). `ok`: exit 0;
 * `findings`: the script reported problems (its own lines); `incomplete`: its output was cut by the runner (the lines are "at
 * least" the findings; never shown as a pass); `not_run`: it did not run (no script, no file, timed out...), with the reason;
 * `failed`: it ended with an error but printed no line this page can read. Only `ok` is a pass.
 */
export const PaperVersionRunSchema = z
  .object({
    command: z.enum(["lint-outline", "check"]),
    state: z.enum(["ok", "findings", "incomplete", "not_run", "failed"]),
    /** `ok` prints a summary line, the others the script's own lines, with the Project's path removed. */
    lines: z.array(z.string()),
    note: z.string(),
  })
  .strict();
export type PaperVersionRun = z.infer<typeof PaperVersionRunSchema>;

export const PaperVersionCheckSchema = z.discriminatedUnion("ok", [
  z
    .object({
      ok: z.literal(true),
      name: z.string(),
      version: z.string(),
      runs: z.array(PaperVersionRunSchema),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      status: z.enum([
        "bad_name",
        "bad_version",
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
export type PaperVersionCheck = z.infer<typeof PaperVersionCheckSchema>;

// ---- What a change to a Paper's graph does to the Versions' outlines (sci-skills-alignment ticket 22) ----------------- //

/** Why a Version's outline was not (wholly) read: its folder or file cannot be taken, it is too big, not text, cut at the entry limit, or past the total byte budget. */
export const OutlineUnreadReasonSchema = z.enum([
  "folder",
  "unreadable",
  "too_large",
  "not_utf8",
  "entries_cut",
  "budget",
]);
export type OutlineUnreadReason = z.infer<typeof OutlineUnreadReasonSchema>;

const OutlineImpactBase = {
  /**
   * `exact`: every Version's outline was read whole, `count` is the number. `at_least`: `count` is what was read, and the
   * Versions in `unread` (and `olderOmitted`) were not read whole. `unknown`: the Paper's folder could not be listed, nothing
   * is known (no `count`).
   */
  state: z.enum(["exact", "at_least", "unknown"]),
  /** Outline entries (across Versions, `final` included) whose `cards` field lists at least one of the asked card ids. */
  count: z.number().int().nonnegative().optional(),
  /** The Versions that have such entries, `final` first, then newest first, with how many entries each. */
  versions: z.array(z.object({ version: z.string(), count: z.number().int().positive() }).strict()),
  /** The Versions whose outline was not read whole (a Version without `outline.md` is not here: it has no entries). */
  unread: z.array(z.object({ version: z.string(), reason: OutlineUnreadReasonSchema }).strict()),
  /** Versions in `unread` beyond the ones named. */
  unreadOmitted: z.number().int().positive().optional(),
  /** `vN` folders older than the newest `maxVersions`, which were not examined. */
  olderOmitted: z.number().int().positive().optional(),
  /** The Paper's folder holds more entries than are listed, so there may be Versions not looked at. */
  listingCut: z.literal(true).optional(),
};

const outlineImpactStanding = (
  o: { state: string; count?: number | undefined },
  ctx: z.RefinementCtx
) => {
  if ((o.state === "unknown") !== (o.count === undefined))
    ctx.addIssue({ code: "custom", message: "count is given exactly when the Versions are known" });
};

/** What the page shows: the counts and the listed entries (bounded). */
export const OutlineImpactSchema = z
  .object({
    ...OutlineImpactBase,
    entries: z.array(
      z
        .object({
          version: z.string(),
          id: z.string(),
          section: z.string().nullable(),
          subsection: z.string().nullable(),
          /** The asked card ids this entry lists. */
          cards: z.array(z.string()),
        })
        .strict()
    ),
    /** Entries counted but not listed. */
    entriesOmitted: z.number().int().positive().optional(),
  })
  .strict()
  .superRefine(outlineImpactStanding);
export type OutlineImpact = z.infer<typeof OutlineImpactSchema>;

/**
 * What a confirmation card carries (and its digest binds): the same counts without the entry list, and nothing that grows with
 * the graph (the cards that were counted are not named: a clear of a graph of thousands of cards must still be a card that fits
 * its schema). The check at the click and the background recheck derive the set again, on the server, from the file as it is
 * now and what the operation removes (`paper-replace.ts`).
 */
export const OutlineImpactCardSchema = z
  .object({ ...OutlineImpactBase })
  .strict()
  .superRefine(outlineImpactStanding);
export type OutlineImpactCard = z.infer<typeof OutlineImpactCardSchema>;

/** The card's outline field of a count: the counts without the entries. */
export function outlineImpactCard(impact: OutlineImpact): OutlineImpactCard {
  const { entries: _entries, entriesOmitted: _omitted, ...rest } = impact;
  return rest;
}
