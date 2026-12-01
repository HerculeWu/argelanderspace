/**
 * The shared argument file (ADR 0017): a Work's argument graph in the schema sci-skills defines, stored as
 * `<dataDir>/argument-library/<folder>/argument.json` (core `argument-library/store.ts`).
 *
 * The format has ONE source: upstream's `argument.schema.json`, copied byte for byte into `sci-skills/` beside
 * this file (see `sci-skills/UPSTREAM.md`; `tests/sci-skills-assets.test.ts` pins its SHA-256). Validation is driven
 * by that file through upstream's own validator, also copied verbatim — nothing here restates the schema as another
 * zod object. The TypeScript types below only describe the shape for the compiler; they decide nothing.
 *
 * What is NOT checked here: the rules a JSON Schema cannot state (cycles, a card nothing uses that is not an End,
 * ...). Those are graph findings, computed on demand and never a reason to refuse a write (contracts, "与 sci-skills
 * 对齐" 第一款).
 *
 * This file lives next to the old Work graph (`argument-graph.ts`), which stays the current behaviour until tickets
 * 05 and 06 switch over; the two do not share names.
 */

import { z } from "zod";
import sharedArgumentSchemaJson from "./sci-skills/argument.schema.json" with { type: "json" };
import { validate } from "./sci-skills/json-schema.mjs";

// ---- The upstream schema ----------------------------------------------------------- //

/** Where the verbatim copy comes from; the commit is recorded in `sci-skills/UPSTREAM.md` as well. */
export const SHARED_ARGUMENT_UPSTREAM = {
  repository: "https://github.com/HerculeWu/sci-skills",
  commit: "46f4b764d11210612d61f95de9a911a776d15efb",
  path: "skills/build-paper-argument/schema/argument.schema.json",
} as const;

/** The schema document itself, exactly as upstream publishes it. */
export const SHARED_ARGUMENT_SCHEMA: unknown = sharedArgumentSchemaJson;

/** The longest card title the schema accepts (read from the vendored schema, never restated); the page's counter shows it. */
export const SHARED_ARGUMENT_TITLE_MAX: number = (() => {
  const limit = (
    sharedArgumentSchemaJson as {
      $defs?: { argument?: { properties?: { title?: { maxLength?: unknown } } } };
    }
  ).$defs?.argument?.properties?.title?.maxLength;
  return typeof limit === "number" ? limit : 80;
})();

/** The `version` the schema accepts (`"version": { "const": 1 }`). A larger number is a file this build cannot read. */
export const SHARED_ARGUMENT_VERSION = 1;

/**
 * The most the workbench reads of each file it keeps in the argument library, checked on the open handle before a byte
 * is read (a bigger file is "cannot be read: over the limit", never absent, empty or zero, and never read into memory).
 * One place, so the page, the CLI and Copilot (which share the operations) agree. Far above any real file; a Paper's
 * `argument.json` has the same 16 MiB (`PAPER_LIMITS.argumentMaxBytes`).
 */
export const ARGUMENT_LIBRARY_READ_LIMITS = {
  /** A Work's `argument.json`. */
  argumentBytes: 16 * 1024 * 1024,
  /** A Work's `reading.json` (it carries the references and Audit Notes of every card). */
  readingBytes: 16 * 1024 * 1024,
  /** The link list `links.json`. */
  linkListBytes: 8 * 1024 * 1024,
  /** The merged `library.json` (all members' cards in one file). */
  libraryJsonBytes: 64 * 1024 * 1024,
  /** A Work's old-format graph file (`argument-graphs/`), read only. */
  legacyGraphBytes: 16 * 1024 * 1024,
  /** One figure file of a Work's `figures/`: copied by the Work merge, carried by the Shelf, shown by the figure route (one limit for all three). */
  figureBytes: 25 * 1024 * 1024,
} as const;

/** One wording of "this file is over its limit", for the CLI, Copilot and the page alike (the file is named, never its path). */
export function readLimitSentence(file: string, bytes: number): string {
  return `${file} is over the ${readLimitText(bytes)} read limit and was not read`;
}

/** A byte limit in whole MiB for a sentence ("16 MiB"). */
export function readLimitText(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MiB`;
}

// ---- Types (descriptive only) -------------------------------------------------------- //

export type SharedArgumentKind = "native" | "intro" | "method" | "result" | "discussion" | "end";
export type SharedArgumentRank = "main" | "secondary" | "side";
export type SharedEdgeRole = "grounds" | "warrant" | "backing" | "rebuttal";

export interface SharedGround {
  text: string;
  /** Required by the schema whenever `text` contains a digit. */
  source?: string;
}

export interface SharedArgument {
  id: string;
  kind: SharedArgumentKind;
  title: string;
  claim: string;
  grounds: SharedGround[];
  warrant: string;
  warrant_implicit: boolean;
  backing: string;
  qualifier: string;
  rebuttal: string;
  sources: string[];
  cites: string[];
  /** On `end` arguments only, and required there. */
  rank?: SharedArgumentRank;
  sentence?: string;
  reader?: string;
}

export interface SharedFigure {
  id: string;
  kind: "figure" | "table";
  file: string | null;
  shows: string;
}

export interface SharedEdge {
  from: string;
  to: string;
  role: SharedEdgeRole;
}

/** `argument.json`. Exactly these fields: the schema forbids any other, so no `rev` and no jump targets here. */
export interface SharedArgumentFile {
  version: 1;
  paper: { id: string; title: string };
  arguments: SharedArgument[];
  figures: SharedFigure[];
  edges: SharedEdge[];
}

// ---- Validation ------------------------------------------------------------------------- //

/** One way a value departs from the schema. */
export interface SharedArgumentProblem {
  /** JSON pointer of the offending value (`/arguments/3/id`, `""` for the whole file). */
  path: string;
  message: string;
  /** What the failing schema rule says about itself (upstream's `description`), when it has one. */
  rule?: string;
}

/** Most problems a response or error message lists; the rest are counted, not shown. */
export const SHARED_ARGUMENT_PROBLEM_LIMIT = 50;

const pointer = (path: (string | number)[]): string =>
  path.length === 0 ? "" : `/${path.map(String).join("/")}`;

/**
 * Every schema problem of `value`, none when it is a valid `argument.json`. The same validator, schema and wording as
 * upstream's `library.mjs check` at its schema step; nothing about the graph's rules is looked at.
 */
export function sharedArgumentProblems(value: unknown): SharedArgumentProblem[] {
  return validate(SHARED_ARGUMENT_SCHEMA, value).map((e) => {
    const problem: SharedArgumentProblem = { path: pointer(e.path), message: e.message };
    if (e.rule !== undefined) problem.rule = e.rule;
    return problem;
  });
}

export function isSharedArgumentFile(value: unknown): value is SharedArgumentFile {
  return sharedArgumentProblems(value).length === 0;
}

/** One problem as a single line, the way upstream's `check` words it. */
export function sharedArgumentProblemLine(p: SharedArgumentProblem): string {
  return `${p.path === "" ? "the file" : p.path} ${p.message}${p.rule ? ` (${p.rule})` : ""}`;
}

// ---- reading.json -------------------------------------------------------------------------- //

/**
 * `reading.json` beside `argument.json`: what a read paper carries that the schema has no field for. Upstream has no
 * JSON Schema for it; the shape is `read-a-paper/argument-output.md` and what `library.mjs check` verifies
 * (`checkPaper`). Loose on purpose: upstream ignores other keys, and so does this reader. The workbench reads it
 * (the argument folder's GET) and writes it only through `write_reading`, on the file's content fingerprint.
 */
export const ReadingFileSchema = z.looseObject({
  paper: z.looseObject({
    title: z.string().refine((s) => s.trim() !== "", "must not be blank"),
    // Only `title` and `year` are checked by upstream's `checkPaper`; authors/doi/arxiv/bibcode ride along unchecked
    // (the loose object), so a file `check` accepts is never shown as invalid here.
    year: z.number().int().optional(),
  }),
  references: z
    .array(
      z.looseObject({
        card: z.string(),
        entry: z.string().refine((s) => s.trim() !== "", "must not be blank"),
        uncited: z.boolean().optional(),
      })
    )
    .optional(),
  audit: z
    .array(
      z.looseObject({
        cards: z.array(z.string()).min(1),
        note: z.string().refine((s) => s.trim() !== "", "must not be blank"),
      })
    )
    .optional(),
});
export type ReadingFile = z.infer<typeof ReadingFileSchema>;

// ---- HTTP: GET / PUT /api/works/:workId/argument -------------------------------------------------- //

/**
 * `reading.json` as the read endpoint reports it: absent, usable, present but unusable (`invalid`) or present but not
 * readable by the system (`unreadable`, with the errno); never an error of the read itself.
 */
export const ArgumentReadingStateSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("absent") }),
  z.object({ state: z.literal("ok"), reading: ReadingFileSchema }),
  z.object({ state: z.literal("invalid"), problems: z.array(z.string()) }),
  z.object({ state: z.literal("unreadable"), code: z.string() }),
]);

/**
 * `GET /api/works/:workId/argument`. `key` is the Work's cite key, `folder` its name inside the argument library
 * (the same string whenever the key is made of letters, digits and `_ + & - .`; see `docs/argument-graph.md`).
 * `fingerprint` is the SHA-256 (hex) of the exact bytes of `argument.json`; `null` with `argument: null` when the
 * Work has no argument file. A PUT must send back the fingerprint it read.
 */
export const ArgumentFolderReadSchema = z.object({
  work_id: z.string(),
  key: z.string(),
  folder: z.string(),
  argument: z.custom<SharedArgumentFile>((v) => isSharedArgumentFile(v)).nullable(),
  fingerprint: z.string().nullable(),
  reading: ArgumentReadingStateSchema,
  /** SHA-256 of the exact bytes of `reading.json` (`null`: there is none, or it cannot be read); a write that follows a card rename names it. */
  reading_fingerprint: z.string().nullable().optional(),
  /** Files directly inside `figures/`, sorted; empty when there is none. */
  figures: z.array(z.string()),
});
export type ArgumentFolderRead = z.infer<typeof ArgumentFolderReadSchema>;

/** `PUT /api/works/:workId/argument`: `expected_fingerprint` is what the writer read (`null`: no file existed). */
export const ArgumentFolderPutRequestSchema = z.object({
  argument: z.unknown(),
  expected_fingerprint: z.string().nullable(),
  /**
   * Cards this file gives a new id (a kind change): the Work's own `reading.json`, if it exists and can be read, is
   * rewritten in the same step so its Audit Notes and reference entries follow. `expected_reading_fingerprint` is what
   * the page read of that file (`null`: there was none); a mismatch of either fingerprint writes neither file.
   */
  renames: z
    .array(z.object({ from: z.string().min(1).max(200), to: z.string().min(1).max(200) }))
    .max(50)
    .optional(),
  expected_reading_fingerprint: z.string().nullable().optional(),
});
export type ArgumentFolderPutRequest = z.infer<typeof ArgumentFolderPutRequestSchema>;

/** PUT 200. `changed: false` means the file already held exactly this content and was left alone, byte for byte. */
export const ArgumentFolderPutResultSchema = z.object({
  fingerprint: z.string(),
  changed: z.boolean(),
  /** After a write with renames: the new fingerprint of `reading.json` and whether it was rewritten, left as it was, or could not be used (and was left alone). */
  reading_fingerprint: z.string().nullable().optional(),
  reading: z.enum(["rewritten", "untouched", "unusable"]).optional(),
});
export type ArgumentFolderPutResult = z.infer<typeof ArgumentFolderPutResultSchema>;

/** PUT 409: the file is not what the writer read; `fingerprint` is what it is now (`null`: gone). */
export const ArgumentFolderConflictSchema = z.object({
  detail: z.literal("fingerprint mismatch"),
  fingerprint: z.string().nullable(),
});

/**
 * The fixed wording of a 500 for an argument folder that cannot be used, `detail` = this prefix + ` (<kind>)`; a
 * `schema` failure also carries `problems`. Like the old graph's prefix, so a page tells corruption from any other
 * server failure by it without parsing the message.
 */
export const ARGUMENT_FOLDER_UNREADABLE_PREFIX = "argument file is unreadable";

/**
 * `GET /api/works/:workId/argument/legacy`: the Work's graph in the old format, read only, so a page can show it
 * marked as an old-format graph. `null` when the Work never had one (an empty old graph is not "none").
 */
export const ArgumentLegacyReadSchema = z.object({
  work_id: z.string(),
  legacy: z.unknown().nullable(),
});

// ---- WebSocket message (server → client) ------------------------------------------------------------ //

/**
 * A Work's argument folder changed: after a successful `PUT /api/works/:id/argument`, or when the poller saw
 * `argument.json`, `reading.json` or `figures/` change on disk (a research skill writing the folder is the same as a
 * hand edit). `work_id` is `null` when no Work in the library carries the folder's key (a stray folder, or the library
 * could not be read); `key` is the cite key either way.
 */
export const WsArgumentChangedSchema = z.object({
  type: z.literal("argument.changed"),
  cause: z.enum(["put", "external"]),
  work_id: z.string().nullable(),
  key: z.string(),
  /** ISO-8601 timestamp. */
  at: z.string(),
});
export type WsArgumentChanged = z.infer<typeof WsArgumentChangedSchema>;
