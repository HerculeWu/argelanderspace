/**
 * What a Work merge (a record that matched two stored Works; the later one is folded into the first, the survivor) did with
 * the argument graph of the absorbed Work (sci-skills-alignment ticket 07; contracts "与 sci-skills 对齐" 第一款; ADR 0009).
 *
 * A Work's graph lives in the argument library under its cite key, `argument-library/<cite key folder>/`; a merge never
 * deletes or moves a folder. One note per fold and per kind of graph, in the order the folds happened; a fold whose absorbed
 * Work had no graph at all is not reported. `absorbed_file` / `survivor_file` are the folders concerned (relative to the data
 * directory in every response; absolute from core and the CLI's own process), `""` when there is none.
 *
 * - `inherited`: the survivor had no cite key and took the absorbed Work's with the merge, so the folder named after it is now
 *   the survivor's own; nothing moved, no reference changed (`error: absorbed_unreadable`: the folder is the survivor's now but it
 *   cannot be read).
 *   `survivor_legacy_hidden`: the survivor ALSO has a graph of its own in the old format (non-empty or unreadable). The page shows
 *   the old format only while there is no `argument.json`, so what it shows now is the absorbed Work's graph; the survivor's own
 *   old graph is still on disk at `survivor_legacy_file` (`survivor_legacy_arguments`: how many arguments it holds, absent when it
 *   could not be read) and was not touched. The key's owner is not changed for this (inheriting a key is the library's rule).
 * - `adopted`: the survivor had no graph (and no folder) under its own key; the absorbed Work's `argument.json` (with
 *   `paper.id` set to the survivor's key), `reading.json` and `figures/` were COPIED into a new folder named after the survivor's
 *   key. The absorbed Work's folder stays where it is, unshown, not deleted. `skipped_files` counts entries of its `figures/`
 *   that were not plain files and were not copied.
 * - `kept_survivor`: both had a graph; the survivor's is untouched, the absorbed Work's folder stays, unshown, not deleted.
 *   `survivor_unreadable`: the survivor's file could not be read (it is never replaced), so nothing was adopted.
 * - `left_in_place`: the survivor had no graph but nothing was adopted (`error` says why); the absorbed Work's folder stays,
 *   unshown, not deleted.
 * - `transfer_failed`: the absorbed Work's folder could not be read or the copy could not be written (`error`); everything the
 *   copy had written was removed again, and the absorbed Work's folder is as it was.
 * - `legacy_left`: the absorbed Work has a graph in the OLD format (`argument-graphs/<id>.json`, read only). Old files are never
 *   moved, rewritten or deleted, so it stays at `absorbed_file`, unshown (`error`: it could not be read).
 * - `moved`: only in records written by earlier versions (an old-format graph was moved to the survivor); never produced now.
 *
 * `impact` is told for the notes in which the absorbed Work's folder stays while its Work is gone (`adopted`, `kept_survivor`,
 * `left_in_place`, `transfer_failed`): the references that name its key's cards (proposals and Papers; for a library member also
 * the links and Audit Notes of the link list). They are not rewritten. `unknown` when they could not be counted, never zero.
 *
 * `error` is a fixed kind, never a raw system message.
 */
import { z } from "zod";
import { CitationImpactSchema } from "./argument-copilot.js";

export const ArgumentGraphMergeErrorKindSchema = z.enum([
  /** The absorbed Work's graph (folder or file) could not be read, or is not a usable graph. */
  "absorbed_unreadable",
  /** The surviving Work's cite key cannot be used as a folder name. */
  "survivor_name_unusable",
  /** Writing the copy failed (nothing it wrote is left). */
  "write_failed",
  /** A folder that differs from the key's only in case or Unicode form is there, so reading or writing it could touch another paper. */
  "name_collision",
  /** The survivor's folder exists (without an `argument.json`): nothing is put into a folder that has something in it. */
  "survivor_folder_exists",
  /** The absorbed Work's `argument.json` with `paper.id` set to the survivor's key would not fit the schema (nothing was written). */
  "schema_invalid",
  /** Following the merge's argument graphs threw something unexpected: nothing is claimed about what happened to them. */
  "processing_failed",
]);

export const ArgumentGraphMergeNoteSchema = z.object({
  outcome: z.enum([
    "moved",
    "kept_survivor",
    "transfer_failed",
    "inherited",
    "adopted",
    "left_in_place",
    "legacy_left",
  ]),
  absorbed_id: z.string(),
  survivor_id: z.string(),
  /** The absorbed Work's folder (`legacy_left`: its old-format file). */
  absorbed_file: z.string(),
  /** The survivor's folder; "" when its cite key cannot be used as a folder name or it has none. */
  survivor_file: z.string(),
  error: ArgumentGraphMergeErrorKindSchema.optional(),
  /** `kept_survivor` only: the survivor's file exists but could not be read, so it was not replaced. */
  survivor_unreadable: z.boolean().optional(),
  /**
   * The format of the survivor's graph when it has one (`kept_survivor`, and a `transfer_failed` in which the survivor keeps
   * its own): `new` = the shared-schema `argument.json`, `old` = a non-empty old-format graph (`argument-graphs/<id>.json`,
   * which the workbench never rewrites). A survivor that only has an old-format graph is never given a copy.
   */
  survivor_graph: z.enum(["new", "old"]).optional(),
  /** `inherited` only: see above. */
  survivor_legacy_hidden: z.boolean().optional(),
  survivor_legacy_file: z.string().optional(),
  survivor_legacy_arguments: z.number().int().nonnegative().optional(),
  /** The errno category (`EACCES`, `ENOSPC`, ...) of a `write_failed`/`absorbed_unreadable` that came from the system. */
  code: z.string().optional(),
  /** `moved` (earlier versions) only: the absorbed file could not be removed. */
  absorbed_file_left: z.boolean().optional(),
  /** The cite keys concerned (new notes only). */
  absorbed_key: z.string().nullable().optional(),
  survivor_key: z.string().nullable().optional(),
  /** `adopted` only: entries of `figures/` that were not plain files and were not copied. */
  skipped_files: z.number().int().positive().optional(),
  /** What the references to the absorbed Work's key stand at; see above. */
  impact: CitationImpactSchema.optional(),
});
export type ArgumentGraphMergeNote = z.infer<typeof ArgumentGraphMergeNoteSchema>;
