/**
 * What a Work merge did with the absorbed Work's argument graph (ticket 06, moved to the argument library by sci-skills
 * alignment ticket 07), in one wording wherever it is shown: the import dialog, the discovery view's Add, and the Files tab
 * after a background task. Locations arrive relative to the data directory and wrap instead of overflowing. The references
 * that name the absorbed Work's cards are counted in the words the confirmation cards use; a count that is not known is said as
 * "not known" or "at least", never as zero.
 */

import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { ArgumentGraphMergeNote } from "@argelanderspace/contracts";
import { Icon } from "../lib/icons";

/** The sentence about the references to the absorbed key; `null` when there is nothing to say. */
export function mergeImpactLine(t: TFunction, n: ArgumentGraphMergeNote): string | null {
  const impact = n.impact;
  if (impact === undefined) return null;
  const key = n.absorbed_key ?? n.absorbed_id;
  if (impact.state === "unknown") return t("library.graphMerge.impact.unknown", { key });
  const parts: string[] = [];
  const broken = impact.broken ?? 0;
  if (broken > 0) parts.push(t("library.graphMerge.impact.places", { count: broken }));
  if (impact.state === "member") {
    if ((impact.links ?? 0) > 0) parts.push(t("copilot.confirmation.libraryMemberLinks", { count: impact.links }));
    if ((impact.notes ?? 0) > 0) parts.push(t("copilot.confirmation.libraryMemberNotes", { count: impact.notes }));
  }
  if ((impact.unreadable ?? 0) > 0)
    parts.push(t("library.graphMerge.impact.atLeast", { files: t("copilot.confirmation.libraryMemberFiles", { count: impact.unreadable }) }));
  if (parts.length === 0) return null;
  return t("library.graphMerge.impact.line", { parts: parts.join(t("library.graphMerge.impact.sep")), key });
}

export function MergeNoteRow({ n, index, uiId }: { n: ArgumentGraphMergeNote; index: number; uiId: string }) {
  const { t } = useTranslation();
  const failed = n.outcome === "transfer_failed";
  const vars = { absorbed: n.absorbed_id, survivor: n.survivor_id };
  const sentence =
    n.outcome === "moved"
      ? n.absorbed_file_left === true
        ? t("library.graphMerge.moved_left", vars)
        : t("library.graphMerge.moved", vars)
      : n.outcome === "kept_survivor"
        ? n.survivor_unreadable === true
          ? t("library.graphMerge.kept_survivor_unreadable", vars)
          : t("library.graphMerge.kept_survivor", vars)
        : n.outcome === "legacy_left"
          ? n.error !== undefined
            ? t("library.graphMerge.legacy_left_unreadable", vars)
            : t("library.graphMerge.legacy_left", vars)
          : t(`library.graphMerge.${n.outcome}`, vars);
  const cause =
    n.error === undefined || n.outcome === "legacy_left" ? null : t(`library.graphMerge.error.${n.error}`);
  const skipped = n.skipped_files !== undefined ? t("library.graphMerge.adopted_skipped", { count: n.skipped_files }) : null;
  const impact = mergeImpactLine(t, n);
  // The folder (or old file) that stays; after `moved` it is gone, and after `inherited` it is now the survivor's own.
  const showsFile = n.outcome !== "moved" || n.absorbed_file_left === true;
  return (
    <div className={`import-result merge-note ${failed ? "error" : "exists"}`} data-ui={uiId} data-ui-key={index}>
      <Icon name={failed ? "x-circle" : "info"} cls="ico-sm" />
      <span className="import-result-body">
        <span className="import-result-title">{sentence}</span>
        {cause && <span className="import-result-err">{cause}</span>}
        {showsFile && <span className="import-result-key mono merge-note-file">{n.absorbed_file}</span>}
        {n.outcome === "adopted" && n.survivor_file !== "" && <span className="import-result-key mono merge-note-file">{n.survivor_file}</span>}
        {skipped && <span className="import-result-err">{skipped}</span>}
        {impact && <span className="import-result-err merge-note-impact" data-ui={`${uiId}-impact`} data-ui-key={index}>{impact}</span>}
      </span>
    </div>
  );
}

export function MergeNoteList({ notes, uiId }: { notes: readonly ArgumentGraphMergeNote[]; uiId: string }) {
  return (
    <>
      {notes.map((n, i) => (
        <MergeNoteRow key={`${n.absorbed_id}>${n.survivor_id}>${i}`} n={n} index={i} uiId={uiId} />
      ))}
    </>
  );
}
