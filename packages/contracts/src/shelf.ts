/**
 * The Shelf (文献仓) entry format (shelf ticket 01; ADR 0013; contracts「文献仓」). The store itself is infra
 * `shelf/store.ts`; the layout and the reasons for it are in docs/architecture.md「数据与配置」.
 *
 * One entry is one directory `<global data>/shelf/entries/<entry id>.r<rev>/` holding `entry.json` (the manifest
 * below) and the copied files at fixed places:
 *
 *   docs/<doc id>/<path>        one Doc's files, at the same relative paths as under the project's `output/<doc id>/`
 *   annotations/<doc id>.json   the annotation copy of that Doc (bytes as handed in), when one was carried
 *   argument/argument.json      the Work's argument graph in the shared schema, when carried (format 2)
 *   argument/reading.json       its reading.json, when it has one (format 2)
 *   argument/figures/<name>     the plain files of its figures/ folder (format 2)
 *   argument-graph.json         the Work's argument graph in the OLD format, only in format 1 entries: never written now,
 *                               read when such an entry is taken (it is carried into the project as an old-format graph)
 *   note.md                     the Work's note (UTF-8), when carried
 *
 * The envelope stays the same in every later format, so an older build can still list (and delete) an entry a newer
 * one wrote, and builds of different versions can write side by side:
 *
 *   - `shelf/shelf.lock/` is the one cross-process write lock (a proper-lockfile directory); every write — add,
 *     replace, delete, tidying — holds it.
 *   - `shelf/entries/<entry id>.r<rev>/` is an entry: the id is 32 lowercase hex digits, the rev a positive integer.
 *     Other names under `entries/` are not entries. When an id has several directories, the one with the highest rev
 *     is the entry; lower ones are superseded leftovers of a replacement, removed under the lock only when the
 *     highest one is a whole entry of the remover's own format.
 *   - `entry.json` in it has `format`, `entry_id` and `rev` (equal to the directory name) at the top level.
 *   - `shelf/staging/` holds entries being written and `shelf/trash/` entries being removed; neither is ever read,
 *     and a writer holding the lock may clear trash and staging older than an hour.
 *
 * A `format` this build does not know ({@link SHELF_FORMATS}) is not understood: such an entry is listed as incompatible, never read,
 * never rewritten, and the directories of its id are left alone; only a delete removes it.
 */

import { z } from "zod";

/**
 * The entry formats this build understands. 1: the original (an old-format `argument-graph.json` at most). 2 (sci-skills
 * alignment ticket 07): the argument graph is the Work's own `argument.json`, `reading.json` and figures in the shared
 * schema. A build writes format 2 only for an entry that carries such a graph, so every other entry stays readable by a
 * build that knows only format 1; an entry of a format this build does not know is listed as incompatible, never read.
 */
export const SHELF_FORMATS = [1, 2] as const;
/** The format of an entry that carries no shared-schema graph (what builds before format 2 write and read). */
export const SHELF_FORMAT = 1;
/** The format of an entry that carries the Work's graph in the shared schema. */
export const SHELF_FORMAT_ARGUMENT = 2;

export const SHELF_DOC_KINDS = ["latex", "pdf", "text"] as const;
export type ShelfDocKind = (typeof SHELF_DOC_KINDS)[number];

/** Entry ids are 32 lowercase hex digits, chosen at random when the entry is created and kept through replacements. */
export const SHELF_ENTRY_ID_RE = /^[0-9a-f]{32}$/;
/** A Doc id as the project stores it (the PDF storage's rule): it is a directory name, never a path. */
export const SHELF_DOC_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * Work fields that are project state, never part of a Shelf bibliography snapshot (spec Q14, Q15): the Work id and
 * its Doc list (rebuilt on taking), cite key (re-assigned by the target project), tags, label, read, star, the note
 * (carried separately, by choice), and how and when the Work came into its project — `added_at`, `origin`
 * (ingested / manual / graph-node / bib) and `acquisition` (the planner's record of where to read the full text,
 * which names the project's own Doc in `ingested_doc` and is recomputed by the target project's library build).
 * `resolution` (which metadata source answered) is kept: it is provenance of the bibliographic data itself.
 */
export const SHELF_EXCLUDED_WORK_FIELDS = [
  "id",
  "doc_ids",
  "cite_key",
  "tags",
  "label",
  "read",
  "star",
  "note",
  "added_at",
  "origin",
  "acquisition",
] as const;

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const ByteCount = z.number().int().min(0);

/** A relative POSIX path inside a Doc directory: no empty, `.`/`..` or dot-leading segments, no backslash. */
export function isShelfRelativePath(path: string): boolean {
  if (path.length === 0 || path.length > 1024 || path.includes("\\") || path.includes("\0"))
    return false;
  const segments = path.split("/");
  if (segments.length > 16) return false;
  return segments.every((s) => s.length > 0 && s.length <= 255 && !s.startsWith("."));
}

/**
 * Which files of a project Doc directory (`output/<doc id>/`) go into a Shelf entry. This is the one rule both
 * directions use: adding copies exactly these files, the store refuses anything else, and taking writes them back
 * at the same relative paths.
 *
 * - LaTeX: `<doc id>.json` (the stored IR, required) and everything under `assets/`. `src/` and `build/` are left
 *   out: nothing reads them once the IR exists (reading, the annotation fingerprint and the assets use only the IR
 *   and `assets/`), and a re-ingest fetches or unpacks the source again and wipes `src/` first.
 * - PDF: `<doc id>.json` (metadata) and `original.pdf`, both required. The workbench annotation sidecar is carried as
 *   the Doc's annotation copy, not as a Doc file; `reading-position.json` is project state and never carried (Q18).
 * - Text: `text-source.json` (required), `<doc id>.json` (the reading text last generated; absent for a draft never
 *   generated, which is legal) and everything under `assets/`.
 */
export function shelfDocFileAllowed(kind: ShelfDocKind, docId: string, path: string): boolean {
  if (!isShelfRelativePath(path)) return false;
  const inAssets = path.startsWith("assets/") && path.length > "assets/".length;
  switch (kind) {
    case "latex":
      return path === `${docId}.json` || inAssets;
    case "pdf":
      return path === `${docId}.json` || path === "original.pdf";
    case "text":
      return path === "text-source.json" || path === `${docId}.json` || inAssets;
  }
}

/** The files a Doc of this kind must have in an entry. */
export function shelfDocRequiredFiles(kind: ShelfDocKind, docId: string): string[] {
  switch (kind) {
    case "latex":
      return [`${docId}.json`];
    case "pdf":
      return [`${docId}.json`, "original.pdf"];
    case "text":
      return ["text-source.json"];
  }
}

export const ShelfFileRecordSchema = z.object({ bytes: ByteCount, sha256: Sha256 }).strict();
export type ShelfFileRecord = z.infer<typeof ShelfFileRecordSchema>;

export const ShelfDocFileSchema = z
  .object({ path: z.string().refine(isShelfRelativePath), bytes: ByteCount, sha256: Sha256 })
  .strict();

export const ShelfDocSchema = z
  .object({
    doc_id: z.string().regex(SHELF_DOC_ID_RE),
    kind: z.enum(SHELF_DOC_KINDS),
    /** Sum of the Doc's file sizes (the annotation copy not included). */
    bytes: ByteCount,
    /** SHA-256 over the Doc's files: each `path NUL sha256 LF`, in path order (see `shelfDocDigest`). */
    sha256: Sha256,
    files: z.array(ShelfDocFileSchema),
    /** The annotation copy, or null when none was carried; `count` is the number of annotations in it. */
    annotations: z
      .object({ count: z.number().int().min(0), bytes: ByteCount, sha256: Sha256 })
      .strict()
      .nullable(),
  })
  .strict();
export type ShelfDoc = z.infer<typeof ShelfDocSchema>;

export const ShelfIdentitySchema = z
  .object({
    /** Normalized as the Library does (lowercase, no `doi:` / doi.org prefix). */
    doi: z.string().min(1).nullable(),
    /** Without its version (`2401.01234`, not `2401.01234v2`); also taken from an arXiv DataCite DOI. */
    arxiv: z.string().min(1).nullable(),
    /** The short OpenAlex id (`W123…`). */
    openalex: z.string().min(1).nullable(),
  })
  .strict();
export type ShelfIdentity = z.infer<typeof ShelfIdentitySchema>;

/**
 * The bibliography snapshot: the Work's bibliographic fields as they were when it was added, minus
 * {@link SHELF_EXCLUDED_WORK_FIELDS}. Other fields are kept as given.
 */
export const ShelfBibliographySchema = z
  .object({
    title: z.string(),
    authors: z.array(z.string()),
    year: z.number().int().nullable(),
    doi: z.string().nullable().optional(),
    arxiv_id: z.string().nullable().optional(),
    openalex_id: z.string().nullable().optional(),
  })
  .catchall(z.unknown())
  .superRefine((bib, ctx) => {
    for (const key of SHELF_EXCLUDED_WORK_FIELDS)
      if (key in bib) ctx.addIssue({ code: "custom", path: [key], message: "project field" });
  });
export type ShelfBibliography = z.infer<typeof ShelfBibliographySchema>;

/** One figure file of a carried graph: its name inside `figures/` (a plain file name) and its record. */
export const ShelfArgumentFigureSchema = z
  .object({
    name: z.string().refine((n) => isShelfRelativePath(n) && !n.includes("/"), "a plain file name"),
    bytes: ByteCount,
    sha256: Sha256,
  })
  .strict();

/**
 * The Work's graph in the shared schema as an entry carries it (format 2): the three parts of its argument-library folder
 * and the cite key it had in the source project (kept for display; the file's `paper.id` is rewritten to the key the target
 * project assigns when the entry is taken). Cross-paper links, the library's Audit Notes, Shorts and calibration are not
 * part of it.
 */
export const ShelfArgumentSchema = z
  .object({
    key: z.string().min(1),
    argument: ShelfFileRecordSchema,
    reading: ShelfFileRecordSchema.nullable(),
    figures: z.array(ShelfArgumentFigureSchema),
  })
  .strict()
  .refine((a) => new Set(a.figures.map((f) => f.name)).size === a.figures.length, "figure twice");
export type ShelfArgument = z.infer<typeof ShelfArgumentSchema>;

const manifestCommon = {
  entry_id: z.string().regex(SHELF_ENTRY_ID_RE),
  /** 1 when created, +1 at each replacement; also in the directory name. */
  rev: z.number().int().min(1),
  /** When this content was added (a replacement is a new addition). */
  added_at: z.iso.datetime(),
  /** Where it was added from: the project folder (absolute, this machine) and the Work id there. */
  source: z.object({ project: z.string().min(1), work_id: z.string().min(1) }).strict(),
  identity: ShelfIdentitySchema,
  bibliography: ShelfBibliographySchema,
  /** In the Work's order: the first is the one that was primary in the source project. */
  docs: z.array(ShelfDocSchema),
  note: ShelfFileRecordSchema.nullable(),
};

/** Format 1 as written: the old-format graph file, or null. */
const ShelfManifestV1Schema = z
  .object({
    format: z.literal(1),
    ...manifestCommon,
    argument_graph: ShelfFileRecordSchema.nullable(),
  })
  .strict();
/** Format 2 as written: the shared-schema graph, or null. */
const ShelfManifestV2Schema = z
  .object({
    format: z.literal(2),
    ...manifestCommon,
    argument: ShelfArgumentSchema.nullable(),
  })
  .strict();

/**
 * The manifest as this build holds it, whichever format it was read from: `argument_graph` is the old-format graph (only a
 * format 1 entry has one), `argument` the shared-schema graph (only a format 2 entry has one); the other is null.
 */
export type ShelfManifest = Omit<z.infer<typeof ShelfManifestV1Schema>, "format"> & {
  format: 1 | 2;
  argument: ShelfArgument | null;
};

/** Reads a manifest of either known format (strictly: an unknown field is not understood); `success: false` otherwise. */
export const ShelfManifestSchema = {
  safeParse(json: unknown): { success: true; data: ShelfManifest } | { success: false } {
    const v1 = ShelfManifestV1Schema.safeParse(json);
    if (v1.success) return { success: true, data: { ...v1.data, argument: null } };
    const v2 = ShelfManifestV2Schema.safeParse(json);
    if (v2.success) {
      const { argument, ...rest } = v2.data;
      return { success: true, data: { ...rest, argument_graph: null, argument } };
    }
    return { success: false };
  },
  /** For the manifests this build writes: throws when `json` is not a manifest of a known format. */
  parse(json: unknown): ShelfManifest {
    const r = ShelfManifestSchema.safeParse(json);
    if (!r.success) throw new Error("not a Shelf manifest");
    return r.data;
  },
};

/** The JSON of a manifest in the form of its own format (`argument_graph` only in format 1, `argument` only in format 2). */
export function shelfManifestJson(m: ShelfManifest): Record<string, unknown> {
  const { argument, argument_graph, format, ...rest } = m;
  return format === 2 ? { format, ...rest, argument } : { format, ...rest, argument_graph };
}

/** Number of annotations an entry carries, over all its Docs. */
export function shelfAnnotationCount(manifest: ShelfManifest): number {
  return manifest.docs.reduce((n, d) => n + (d.annotations?.count ?? 0), 0);
}
