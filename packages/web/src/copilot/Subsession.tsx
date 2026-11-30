import type { CopilotConfirmation, CopilotMessage, CopilotOperation, SubsessionStatus, SubsessionSummary, SubsessionTranscript } from "@argelanderspace/contracts";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { fetchSubsession } from "../api/copilot";
import { Icon } from "../lib/icons";
import { useResetOnChange } from "../lib/use-reset-on-change";
import { Badge } from "../ui";
import { copilotMarkdown } from "./markdown";

/**
 * A sub-session in the conversation (sci-skills-alignment ticket 10): one collapsed block where the main conversation
 * called it. Collapsed it says that it is a sub-session, its state and how many steps it took; opened it shows the brief
 * the main model wrote, its steps (the same operation records, tool cards and confirmation cards as the conversation's
 * own, read when the block is opened) and the report that went back. A card of the sub-session waits inside its block,
 * which opens by itself and says in the header that the user is waited for.
 */
const MARK: Record<SubsessionStatus, { cls: string; icon: string }> = {
  running: { cls: "pending", icon: "clock" },
  "waiting-for-user": { cls: "warn", icon: "hourglass" },
  completed: { cls: "ok", icon: "check" },
  stopped: { cls: "stopped", icon: "octagon-x" },
  failed: { cls: "danger", icon: "triangle-alert" },
  interrupted: { cls: "stopped", icon: "octagon-x" },
  truncated: { cls: "stopped", icon: "octagon-x" },
};
const FILE_CARD_ACTIONS: ReadonlySet<string> = new Set(["run_command", "edit_file", "write_file"]);
const STATUS_KEY = {
  running: "copilot.subsession.status.running",
  "waiting-for-user": "copilot.subsession.status.waiting",
  completed: "copilot.subsession.status.completed",
  stopped: "copilot.subsession.status.stopped",
  failed: "copilot.subsession.status.failed",
  interrupted: "copilot.subsession.status.interrupted",
  truncated: "copilot.subsession.status.truncated",
} as const satisfies Record<SubsessionStatus, string>;

export function SubsessionBlock({ conversationId, summary, operation, confirmations, onGrow, renderOperations, renderConfirmation, errorCopy }: {
  conversationId: string;
  summary: SubsessionSummary;
  /** The conversation's own call of the `subsession` tool this block answers. */
  operation: CopilotOperation;
  /** The cards the user can answer now (all of the conversation's; the block takes the ones that are its own). */
  confirmations: CopilotConfirmation[];
  /**
   * The block's content changed height on its own (a card arrived, the steps were read or changed while it is open): the
   * conversation's follow-scroll and its "new content" notice decide what that means for the reader. Not called for the
   * reader's own fold and unfold.
   */
  onGrow?: () => void;
  /** The conversation's own rendering of a message's operations, cards inline where they belong. */
  renderOperations: (operations: CopilotOperation[], confirmations: CopilotConfirmation[]) => ReactNode;
  renderConfirmation: (confirmation: CopilotConfirmation) => JSX.Element;
  errorCopy: (code: string | null) => string;
}) {
  const { t } = useTranslation();
  const mine = confirmations.filter((card) => card.subsession === summary.id);
  const waiting = mine.length > 0 || summary.status === "waiting-for-user";
  const status: SubsessionStatus = waiting && summary.status === "running" ? "waiting-for-user" : summary.status;
  // Opens by itself once for each new card of its own (the user answers it here); after that the user may fold it by
  // hand until the next new card. Decided while rendering, not in an effect: a fold made between the commit that showed
  // the card and an effect would be put back.
  const latestCard = useRef<string | null>(null);
  const newest = mine[mine.length - 1]?.id;
  if (newest) latestCard.current = newest;
  const [open, setOpen] = useResetOnChange<boolean, string | null>(latestCard.current, latestCard.current !== null);
  const [transcript, setTranscript] = useState<SubsessionTranscript | null>(null);
  const [failed, setFailed] = useState(false);
  // The steps are read again only when the sub-session itself changed (a message saved, a state, a card), never for what the conversation streams.
  const progress = summary.rev ?? summary.steps;
  // The reader's own unfold is not growth the reader needs to be told of: until its steps have been read (or the read failed) nothing it shows is.
  const manual = useRef(false);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    fetchSubsession(conversationId, summary.id)
      .then((result) => { if (alive) { setTranscript(result); setFailed(false); } })
      .catch(() => { if (alive) { manual.current = false; setFailed(true); } });
    return () => { alive = false; };
  }, [open, conversationId, summary.id, progress, summary.status, mine.length]);
  const grow = useRef(onGrow); grow.current = onGrow;
  useLayoutEffect(() => { if (open && mine.length > 0 && !manual.current) grow.current?.(); }, [open, mine.length]);
  useLayoutEffect(() => {
    if (!open || !transcript) return;
    if (manual.current) { manual.current = false; return; }
    grow.current?.();
  }, [transcript]);
  const mark = MARK[status];
  // A file or command card sits on its tool card in the step (the conversation's own rule); every other card waits at the end of the block.
  const inline = new Set((transcript?.messages ?? []).flatMap((message) => (message.operations ?? []).filter((item) => item.fileTool).map((item) => item.id)));
  const loose = mine.filter((card) => !(FILE_CARD_ACTIONS.has(card.action) && inline.has(card.toolCallId)));
  const steps: CopilotMessage[] = transcript?.messages ?? [];
  const report = summary.report;
  const ended = summary.status !== "running" && summary.status !== "waiting-for-user";
  // The last reply of a finished sub-session IS the report: it is shown once, under "Report".
  const lastStep = steps[steps.length - 1];
  const isReport = (step: CopilotMessage) => step === lastStep && !!report && step.text.trim() === report.trim();
  return <details className="copilot-operation copilot-subsession" data-ui="copilot-subsession" data-ui-key={operation.id} data-status={status} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary onClick={() => { manual.current = !open; }}>
      <span className={`copilot-operation-mark ${mark.cls}`} aria-hidden="true"><Icon name={mark.icon} /></span>
      <span className="copilot-operation-summary" data-ui="copilot-subsession-title">{t("copilot.subsession.title")}</span>
      <span data-ui="copilot-subsession-status"><Badge tone={status === "completed" || status === "waiting-for-user" ? "accent" : "neutral"}>{t(STATUS_KEY[status])}</Badge></span>
      <span className="copilot-subsession-steps" data-ui="copilot-subsession-steps">{t("copilot.subsession.steps", { count: summary.steps })}</span>
      <span className="copilot-operation-chevron" aria-hidden="true"><Icon name="chevron-down" /></span>
    </summary>
    <div className="copilot-subsession-body" data-ui="copilot-subsession-body">
      <section data-ui="copilot-subsession-brief">
        <h4>{t("copilot.subsession.brief")}</h4>
        <pre className="copilot-subsession-text">{summary.brief}</pre>
        {summary.paths && summary.paths.length > 0 && <div data-ui="copilot-subsession-paths"><p className="copilot-subsession-note">{t("copilot.subsession.paths")}</p><ul className="copilot-subsession-paths">{summary.paths.map((path) => <li key={path}><code>{path}</code></li>)}</ul></div>}
      </section>
      <section data-ui="copilot-subsession-process">
        <h4>{t("copilot.subsession.process")}</h4>
        {failed && !transcript && <p className="copilot-subsession-note" role="alert" data-ui="copilot-subsession-unavailable">{t("copilot.subsession.unavailable")}</p>}
        {!transcript && !failed && <p className="copilot-subsession-note" role="status">{t("copilot.subsession.loading")}</p>}
        {transcript && steps.length === 0 && <p className="copilot-subsession-note" data-ui="copilot-subsession-no-steps">{t("copilot.subsession.noSteps")}</p>}
        {steps.map((step) => <div key={step.id} className="copilot-subsession-step" data-ui="copilot-subsession-step" data-ui-key={step.id}>
          {step.operations && step.operations.length > 0 && renderOperations(step.operations, mine)}
          {step.text && !isReport(step) && <div className="copilot-markdown" dangerouslySetInnerHTML={{ __html: copilotMarkdown(step.text) }} />}
        </div>)}
        {loose.map((card) => <div key={card.id} data-ui="copilot-subsession-card">{renderConfirmation(card)}</div>)}
      </section>
      {ended && <section data-ui="copilot-subsession-report" data-status={summary.status}>
        <h4>{t(summary.status === "completed" ? "copilot.subsession.report" : "copilot.subsession.lastText")}</h4>
        {summary.status === "failed" && <p className="copilot-subsession-note error" data-ui="copilot-subsession-failure" role="alert">{t("copilot.subsession.failedNote", { reason: errorCopy(summary.error ?? null) })}</p>}
        {summary.status === "stopped" && <p className="copilot-subsession-note" data-ui="copilot-subsession-stopped">{t("copilot.subsession.stoppedNote")}</p>}
        {summary.status === "truncated" && <p className="copilot-subsession-note" data-ui="copilot-subsession-truncated" role="status">{t("copilot.subsession.truncatedNote")}</p>}
        {summary.status === "interrupted" && <p className="copilot-subsession-note" data-ui="copilot-subsession-interrupted">{t("copilot.subsession.interruptedNote")}</p>}
        {report ? <div className="copilot-markdown copilot-subsession-report" dangerouslySetInnerHTML={{ __html: copilotMarkdown(report) }} /> : <p className="copilot-subsession-note" data-ui="copilot-subsession-no-report">{t(summary.status === "completed" ? "copilot.subsession.noReport" : "copilot.subsession.noText")}</p>}
      </section>}
    </div>
  </details>;
}
