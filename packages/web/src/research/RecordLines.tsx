import { useTranslation } from "react-i18next";
import "./write-lines.css";

/** One line of the record as it will be written: its number in the new file, the line it replaces (none for an added line) and the line. */
export interface RecordChange {
  line: number;
  before: string | null;
  after: string;
}

/**
 * The lines a judgement, a decision or a go writes into the progress record, VERBATIM (ticket 13): what the user is shown before
 * anything is written, on the page's own preview and on the confirmation card of the model's or the CLI's request. A replaced line
 * is shown with the line it replaces. The text is a file's line, shown as written, never interpreted.
 */
export function RecordLines({ changes, record }: { changes: readonly RecordChange[]; record: string }) {
  const { t } = useTranslation();
  return (
    <figure className="rs-lines" data-ui="research-write-lines">
      <figcaption className="rs-lines-title">
        {t("research.write.linesTitle")} <span className="mono">{record}</span>
      </figcaption>
      <ol className="rs-lines-list">
        {changes.map((change) => (
          <li key={`${change.line}:${change.after}`} className="rs-lines-item" data-ui="research-write-line">
            <span className="rs-lines-no mono">{t("research.write.lineNo", { n: change.line })}</span>
            <span className="rs-lines-text">
              {change.before !== null && (
                <del className="rs-lines-before mono" data-ui="research-write-line-before">
                  <span className="visually-hidden">{t("research.write.replaces")} </span>
                  {change.before}
                </del>
              )}
              <ins className="rs-lines-after mono" data-ui="research-write-line-after">
                <span className="visually-hidden">{t(change.before === null ? "research.write.added" : "research.write.replacedBy")} </span>
                {change.after}
              </ins>
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}
