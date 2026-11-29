/**
 * The check chip and its popover (prototype decision 10: no card list on the left, only the canvas and this popover). The
 * popover keeps three things apart, because they are different kinds of statement:
 *  - the check: the bundled `library check` and the workbench's own findings, computed now, never stored, with whether the
 *    graph rules (cycles, Ends, paths) really ran (only `ran` is a complete answer);
 *  - kind against graph (Q29): where a card's kind and its place in the graph disagree, worked out from the file alone;
 *  - Audit Notes: findings the author saved in `reading.json`, which set the paper against itself and are not the check's.
 * Choosing a card in the list selects it on the canvas.
 */
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ArgumentCheck } from "../api/argument";
import { Icon } from "../lib/icons";
import { ActionButton } from "../ui";
import type { CheckState } from "./useArgumentCheck";

export interface AuditNoteRow {
  cards: string[];
  note: string;
}
export interface MismatchRow {
  id: string;
  title: string;
  code: "unused_not_end" | "native_fed";
}

export function CheckPopover({
  state,
  mismatches,
  auditNotes,
  readingAbsent,
  titleOf,
  onSelect,
  onRerun,
}: {
  state: CheckState;
  mismatches: readonly MismatchRow[];
  auditNotes: readonly AuditNoteRow[];
  /** The Work has no `reading.json`: the graph rules cannot have run, and the popover says why. */
  readingAbsent: boolean;
  titleOf: (id: string) => string;
  onSelect: (id: string) => void;
  onRerun: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const popId = useId();
  const check: ArgumentCheck | null = state.phase === "done" ? state.check : state.phase === "running" || state.phase === "failed" ? state.previous : null;
  const running = state.phase === "running";
  const errors = check?.findings.filter((f) => f.severity === "error").length ?? 0;
  const warnings = check?.findings.filter((f) => f.severity === "warning").length ?? 0;
  const notices = warnings + mismatches.length;
  const incomplete = check !== null && check.graphRules !== "ran";
  const failed = state.phase === "failed";
  const clean = check !== null && errors === 0 && notices === 0 && !incomplete && !failed;
  const label = running && check === null ? t("argument.check.running") : failed && check === null ? t("argument.check.failed") : check === null ? t("argument.check.title") : errors + notices > 0 ? t("argument.check.summary", { errors, notices }) : incomplete ? t("argument.check.incompleteChip") : t("argument.check.passed");

  useEffect(() => {
    if (!open) return;
    const press = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  const rulesNote =
    check === null
      ? null
      : check.graphRules === "ran"
        ? t("argument.check.rulesRan")
        : check.graphRules === "partial"
          ? t(readingAbsent ? "argument.check.rulesPartialNoReading" : "argument.check.rulesPartial")
          : t("argument.check.rulesNotRun");

  return (
    <div className="ag-chip-anchor" ref={rootRef}>
      <button type="button" className={`ag-audit-chip ${errors + notices > 0 || incomplete || failed ? "warn" : clean ? "ok" : ""}`} data-ui="argument-check-summary" data-state={state.phase} data-rules={check?.graphRules ?? "none"} aria-expanded={open} aria-controls={popId} onClick={() => setOpen((o) => !o)}>
        <Icon name={errors + notices > 0 || incomplete || failed ? "triangle-alert" : clean ? "check" : "rotate-cw"} cls="ico-sm" />
        {label}
      </button>
      {open && (
        <div className="ag-audit-pop" id={popId} data-ui="argument-check-popover" role="dialog" aria-label={t("argument.check.title")}>
          <div className="lib-side-head">
            <span className="lib-side-title">{t("argument.check.title")}</span>
            {check && <span className="lib-side-count mono">{new Date(check.at).toLocaleTimeString()}</span>}
            <ActionButton unstyled mode="icon" iconSize="small" iconName="rotate-cw" className="lib-side-collapse" data-ui="rerun-check" label={t("argument.check.rerun")} tooltip={t("argument.check.rerunTooltip")} busy={running} onClick={onRerun} />
          </div>
          <div className="ag-side-check pop" data-ui="argument-check-list">
            {check === null && running && <div className="ag-hint pad">{t("argument.check.running")}</div>}
            {failed && <div className="ag-audit-row sev-error" data-ui="argument-check-failed"><Icon name="triangle-alert" cls="ico-sm" /><span>{t("argument.check.failedBody")}</span></div>}
            {rulesNote && (
              <div className={`ag-rules ${check?.graphRules === "ran" ? "ok" : "warn"}`} data-ui="argument-check-rules" data-rules={check?.graphRules}>
                <Icon name={check?.graphRules === "ran" ? "check" : "triangle-alert"} cls="ico-sm" />
                <span>{rulesNote}</span>
              </div>
            )}
            {check && check.findings.length === 0 && check.graphRules === "ran" && (
              <div className="ag-audit-ok" data-ui="argument-check-clean">
                <Icon name="check" cls="ico-sm" />
                {t("argument.check.none")}
              </div>
            )}
            {check?.findings.map((f, i) => (
              <button key={i} type="button" className={`ag-audit-row sev-${f.severity}`} data-ui="argument-audit-finding" data-source={f.source} disabled={f.cards.length === 0} onClick={() => { if (f.cards[0]) onSelect(f.cards[0]); setOpen(false); }}>
                <Icon name={f.severity === "warning" ? "info" : "triangle-alert"} cls="ico-sm" />
                <span>{f.message}</span>
              </button>
            ))}
            {mismatches.length > 0 && (
              <>
                <div className="ag-pop-group" data-ui="argument-kind-mismatches">{t("argument.check.kindGroup")}</div>
                {mismatches.map((m) => (
                  <button key={`${m.id}:${m.code}`} type="button" className="ag-audit-row sev-warning" data-ui="argument-kind-mismatch" data-ui-key={m.id} onClick={() => { onSelect(m.id); setOpen(false); }}>
                    <Icon name="info" cls="ico-sm" />
                    <span>{t(`argument.check.mismatch.${m.code}`, { title: titleOf(m.id) })}</span>
                  </button>
                ))}
              </>
            )}
            {auditNotes.length > 0 && (
              <>
                <div className="ag-pop-group" data-ui="argument-audit-notes">{t("argument.check.notesGroup")}</div>
                {auditNotes.map((n, i) => (
                  <button key={i} type="button" className="ag-audit-row note" data-ui="argument-audit-note" onClick={() => { if (n.cards[0]) onSelect(n.cards[0]); setOpen(false); }}>
                    <Icon name="quote" cls="ico-sm" />
                    <span>
                      <b>{n.cards.map(titleOf).join(" · ")}</b> {n.note}
                    </span>
                  </button>
                ))}
              </>
            )}
            <p className="ag-hint tiny">{t("argument.check.footnote")}</p>
          </div>
        </div>
      )}
    </div>
  );
}
