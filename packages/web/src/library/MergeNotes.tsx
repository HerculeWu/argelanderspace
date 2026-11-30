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
    // the member's own entry in the link list's `papers` names the key too, so a member is never "nothing to say"
    if ((impact.links ?? 0) > 0) parts.push(t("copilot.confirmation.libraryMemberLinks", { count: impact.links }));
    if ((impact.notes ?? 0) > 0) parts.push(t("copilot.confirmation.libraryMemberNotes", { count: impact.notes }));
    parts.push(t("library.graphMerge.impact.member"));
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
  const old = n.survivor_graph === "old";
  const sentence =
    n.outcome === "moved"
      ? n.absorbed_file_left === true
        ? t("library.graphMerge.moved_left", vars)
        : t("library.graphMerge.moved", vars)
      : n.outcome === "kept_survivor"
        ? n.survivor_unreadable === true
          ? t(old ? "library.graphMerge.kept_survivor_old_unreadable" : "library.graphMerge.kept_survivor_unreadable", vars)
          : t(old ? "library.graphMerge.kept_survivor_old" : "library.graphMerge.kept_survivor", vars)
        : n.outcome === "legacy_left"
          ? n.error !== undefined
            ? t("library.graphMerge.legacy_left_unreadable", vars)
            : t("library.graphMerge.legacy_left", vars)
          : n.outcome === "inherited" && n.error !== undefined
            ? t("library.graphMerge.inherited_unreadable", vars)
            : n.outcome === "transfer_failed" && n.survivor_graph !== undefined
              ? t("library.graphMerge.transfer_failed_survivor_kept", vars)
              : n.outcome === "transfer_failed" && n.error === "processing_failed"
                ? t("library.graphMerge.processing_failed", vars)
                : t(`library.graphMerge.${n.outcome}`, vars);
  // A reason that comes with an outcome that is not a failure (a copy that was not made, a folder that cannot be read) is
  // a note, not an error: only `transfer_failed` is shown as one.
  const causeText =
    n.error === undefined || n.outcome === "legacy_left" || n.outcome === "inherited"
      ? null
      : t(`library.graphMerge.error.${n.error}`);
  const cause =
    causeText !== null && n.code !== undefined && n.code !== "UNKNOWN"
      ? `${causeText} ${t("library.graphMerge.errno", { code: n.code })}`
      : causeText;
  const tone = failed ? "import-result-err" : "import-result-note";
  const skipped = n.skipped_files !== undefined ? t("library.graphMerge.adopted_skipped", { count: n.skipped_files }) : null;
  const impact = mergeImpactLine(t, n);
  // The survivor's own old-format graph is hidden behind the inherited folder: said, with where it is.
  const legacyHidden =
    n.outcome === "inherited" && n.survivor_legacy_hidden === true
      ? t("library.graphMerge.inherited_legacy_hidden", {
          ...vars,
          legacy:
            n.survivor_legacy_arguments !== undefined
              ? t("library.graphMerge.inherited_legacy_count", { count: n.survivor_legacy_arguments })
              : t("library.graphMerge.inherited_legacy_unreadable"),
        })
      : null;
  // The folder (or old file) that stays; after `moved` it is gone, and after `inherited` it is now the survivor's own.
  const showsFile = n.outcome !== "moved" || n.absorbed_file_left === true;
  return (
    <div className={`import-result merge-note ${failed ? "failed" : "exists"}`} data-ui={uiId} data-ui-key={index}>
      <Icon name={failed ? "x-circle" : "info"} cls="ico-sm" />
      <span className="import-result-body">
        <span className="import-result-title">{sentence}</span>
        {cause && <span className={tone}>{cause}</span>}
        {showsFile && (
          <span className="import-result-key mono merge-note-file">
            {n.outcome === "adopted" ? `${t("library.graphMerge.original")} ` : ""}
            {n.absorbed_file === "" ? t("library.graphMerge.noFolder", { id: n.absorbed_id }) : n.absorbed_file}
          </span>
        )}
        {legacyHidden && (
          <>
            <span className="import-result-note" data-ui={`${uiId}-legacy-hidden`} data-ui-key={index}>{legacyHidden}</span>
            {n.survivor_legacy_file && <span className="import-result-key mono merge-note-file">{n.survivor_legacy_file}</span>}
          </>
        )}
        {n.outcome === "adopted" && n.survivor_file !== "" && (
          <span className="import-result-key mono merge-note-file">
            {t("library.graphMerge.copy", { survivor: n.survivor_id })} {n.survivor_file}
          </span>
        )}
        {skipped && <span className="import-result-note">{skipped}</span>}
        {impact && <span className={`${tone} merge-note-impact`} data-ui={`${uiId}-impact`} data-ui-key={index}>{impact}</span>}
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
