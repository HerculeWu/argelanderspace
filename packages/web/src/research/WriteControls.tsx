import type { ProposalPageWriteRequest, ProposalWriteFailure, ProposalWritePreview } from "@argelanderspace/contracts";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { postResearchWrite } from "../api/research";
import { Button, Dialog, InlineMessage } from "../ui";
import { RecordLines } from "./RecordLines";
import { isOpenGo } from "./research-model";
import "./write-lines.css";

/**
 * The user's three decisions, written from the page (sci-skills-alignment ticket 13; contracts clause 4): a judgement on a Conjecture
 * (inside its card), a decision on an item that waits on the user (in the waiting list) and the go (a dialog). The user is the
 * one acting, so there is no confirmation card; what is written is shown first, as the very lines of the file, and every write
 * names the record's fingerprint the page last read: a record that moved on is refused and the user's text is kept.
 */
export interface WriteContext {
  name: string;
  round: number;
  /** The record's content fingerprint as the page last read it; null: there is nothing to write against. */
  fingerprint: string | null;
  /** Why nothing can be written here (an earlier round, no record yet, a file that cannot be taken), or null. */
  whyNot: "read_only" | "no_record" | "record_problem" | "proposal_problem" | "unknown" | null;
  /** The highest round, for the read-only note. */
  latest: number;
  /** A write went through, or the record turned out to have changed: the page reads the round again. */
  refresh: () => void;
  /** Is this Verification costly (only a costly one has a go)? Unknown ids are not. */
  costly: (verification: string) => boolean;
  /** Has the user's go been given (a `go — user, <date>` line without continuation)? Unknown: not given. */
  goGiven?: (verification: string) => boolean;
  /** Open the go dialog of a Verification: it lives in {@link useGoDialog}'s host, not under the item that asked for it. */
  openGo: (verification: string) => void;
}

type Write = ProposalPageWriteRequest["write"];
type Phase =
  | { phase: "idle" }
  | { phase: "busy" }
  | { phase: "preview"; preview: ProposalWritePreview }
  | { phase: "done"; line: string; changes: ProposalWritePreview["changes"]; record: string }
  | { phase: "problem"; failure: ProposalWriteFailure | { ok: false; status: "unreachable"; detail: string } };

/** One write: a preview of the lines, then the write itself with what the preview named. */
function useWriteFlow(ctx: WriteContext, onWritten?: () => void) {
  const [state, setState] = useState<Phase>({ phase: "idle" });
  const seq = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const fail = (read: Awaited<ReturnType<typeof postResearchWrite>>): Phase =>
    read.ok
      ? read.data.ok
        ? { phase: "idle" }
        : { phase: "problem", failure: read.data }
      : { phase: "problem", failure: { ok: false, status: "unreachable", detail: read.detail } };
  const review = useCallback(
    async (write: Write) => {
      const mine = ++seq.current;
      setState({ phase: "busy" });
      const read = await postResearchWrite(ctx.name, ctx.round, { write: { ...write, expectedFingerprint: ctx.fingerprint ?? undefined } as Write, preview: true });
      if (!alive.current || mine !== seq.current) return;
      if (read.ok && read.data.ok && read.data.status === "preview") setState({ phase: "preview", preview: read.data });
      else {
        setState(fail(read));
        // a record that moved on, or an item that is not what was shown: read the round again; the typed text stays in the form
        if (read.ok && !read.data.ok && ["changed", "item_changed", "read_only", "no_record"].includes(read.data.status)) ctx.refresh();
      }
    },
    [ctx]
  );
  const commit = useCallback(
    async (write: Write, preview: ProposalWritePreview, acknowledgeUndecided: boolean) => {
      const mine = ++seq.current;
      setState({ phase: "busy" });
      const read = await postResearchWrite(ctx.name, ctx.round, {
        write: { ...write, expectedFingerprint: preview.fingerprint } as Write,
        expectedDigest: preview.digest,
        ...(acknowledgeUndecided ? { acknowledgeUndecided: true } : {}),
      });
      if (!alive.current || mine !== seq.current) return false;
      if (read.ok && read.data.ok && read.data.status === "written") {
        setState({ phase: "done", line: read.data.changes[read.data.changes.length - 1]?.after ?? "", changes: read.data.changes, record: read.data.record });
        (onWritten ?? ctx.refresh)();
        return true;
      }
      setState(fail(read));
      if (read.ok && !read.data.ok && ["changed", "item_changed", "read_only", "no_record"].includes(read.data.status)) ctx.refresh();
      return false;
    },
    [ctx, onWritten]
  );
  const reset = useCallback(() => {
    seq.current++;
    setState({ phase: "idle" });
  }, []);
  return { state, review, commit, reset };
}

/** Why a refused write was refused, in the page's words; the server's English `detail` is kept for what has no word of its own. */
export function WriteProblem({ failure }: { failure: ProposalWriteFailure | { ok: false; status: "unreachable"; detail: string } }) {
  const { t } = useTranslation();
  return (
    <InlineMessage tone="warning" title={t(`research.write.problem.${failure.status}`, { defaultValue: failure.status })}>
      <span data-ui="research-write-problem" data-ui-key={failure.status}>
        {"reason" in failure && failure.reason && failure.status !== "check_failed" ? (
          // the refusal has a code: say it in the page's language (the server's English detail is the fallback)
          t(`research.write.reason.${failure.reason}`, { defaultValue: failure.detail, line: "line" in failure ? failure.line : undefined, trigger: "trigger" in failure ? failure.trigger : undefined })
        ) : failure.status === "check_failed" && "findings" in failure && failure.findings ? (
          <ul className="rs-problem-list mono">
            {failure.findings.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : failure.status === "unreadable" && "kind" in failure && failure.kind ? (
          t(`research.problem.${failure.kind}`, { defaultValue: failure.detail })
        ) : failure.status === "read_only" && "latest" in failure && failure.latest !== undefined ? (
          t("research.write.readOnlyProblem", { n: failure.latest })
        ) : failure.status === "no_record" || failure.status === "changed" || failure.status === "unreachable" ? null : (
          failure.detail
        )}
      </span>
    </InlineMessage>
  );
}

/** The note that nothing can be written (an earlier round, no record yet, ...). */
export function WriteBlocked({ ctx }: { ctx: WriteContext }) {
  const { t } = useTranslation();
  if (ctx.whyNot === null) return null;
  return (
    <p className="rs-muted rs-write-blocked" data-ui="research-write-blocked" data-ui-key={ctx.whyNot}>
      {ctx.whyNot === "read_only" ? t("research.write.readOnlyNote", { round: ctx.round, n: ctx.latest }) : t(`research.write.blocked.${ctx.whyNot}`)}
    </p>
  );
}

/** The findings of the bundled check the record already had (the write adds none): shown, never a reason to stop. */
export function ExistingFindings({ findings, text }: { findings: readonly string[] | undefined; text?: string }) {
  const { t } = useTranslation();
  if (!findings || findings.length === 0) return null;
  return (
    <div className="rs-muted" role="status" data-ui="research-write-existing">
      <p>{text ?? t("research.write.existing", { count: findings.length })}</p>
      <ul className="rs-problem-list mono">
        {findings.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

function Preview({ preview, onWrite, onBack, writeLabel, busy, extra }: { preview: ProposalWritePreview; onWrite: () => void; onBack: () => void; writeLabel: string; busy?: boolean; extra?: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="rs-write-preview" data-ui="research-write-preview">
      <RecordLines changes={preview.changes} record={preview.record} />
      <p className="rs-muted" data-ui="research-write-date-note">
        {t("research.write.dateNote")}
      </p>
      {preview.alsoDecided > 0 && (
        <p className="rs-muted" role="status" data-ui="research-write-also">
          {t("research.write.also", { count: preview.alsoDecided })}
        </p>
      )}
      <ExistingFindings findings={preview.existingFindings} />
      {extra}
      <div className="rs-write-actions">
        <Button appearance="primary" data-ui="research-write-commit" busy={busy} onClick={onWrite}>
          {writeLabel}
        </Button>
        <Button data-ui="research-write-back" disabled={busy} onClick={onBack}>
          {t("research.write.back")}
        </Button>
      </div>
    </div>
  );
}

// ---- a judgement, inside the Conjecture's card -------------------------------------------------------------------- //

export function JudgeControls({ ctx, conjecture, status, criterion, result, refuting, fingerprint = null }: { ctx: WriteContext; conjecture: string; status: string; criterion: string; result: string | null; refuting: string | null; fingerprint?: string | null }) {
  const { t } = useTranslation();
  const [judgement, setJudgement] = useState<"held" | "failed" | "not done">(status === "failed" ? "failed" : status === "not done" ? "not done" : "held");
  const [words, setWords] = useState("");
  const { state, review, commit, reset } = useWriteFlow(ctx);
  const id = useId();
  // the server's rule: held or failed from a result that is in, or from a judgement already recorded (also `not done`) while the
  // record still keeps the claim + criterion fingerprint and the Result line; not done from any status
  const canJudge = ["result in", "held", "failed", "not done"].includes(status) && fingerprint !== null && result !== null;
  const choices = (canJudge ? ["held", "failed", "not done"] : ["not done"]) as ("held" | "failed" | "not done")[];
  const effective = choices.includes(judgement) ? judgement : "not done";
  const write: Write = { action: "judge", name: ctx.name, round: ctx.round, conjecture, judgement: effective, words: words.trim() };
  const judged = status === "held" || status === "failed" || status === "not done";
  return (
    <section className="rs-judge" aria-label={t("research.write.judge.title", { id: conjecture })} data-ui="research-judge" data-ui-key={conjecture}>
      <h4 className="rs-progress-title">{judged ? t("research.write.judge.changeTitle") : t("research.write.judge.title", { id: conjecture })}</h4>
      {["result in", "held", "failed", "not done"].includes(status) && result !== null && (
        <div className="rs-compare" data-ui="research-judge-compare">
          <div className="rs-compare-col" data-ui="research-judge-criterion">
            <div className="rs-field-label">{t("research.field.criterion")}</div>
            <div className="rs-field-body">{criterion}</div>
          </div>
          <div className="rs-compare-col" data-ui="research-judge-result">
            <div className="rs-field-label">{t("research.field.result")}</div>
            <div className="rs-field-body">{result ?? "—"}</div>
            {refuting && <div className="rs-muted">{refuting === "met" ? t("research.refuting.met") : refuting === "not met" ? t("research.refuting.not_met") : t("research.refuting.cannot_be_read")}</div>}
          </div>
        </div>
      )}
      {ctx.whyNot !== null ? (
        <WriteBlocked ctx={ctx} />
      ) : state.phase === "preview" ? (
        <Preview
          preview={state.preview}
          writeLabel={t("research.write.commit")}
          onBack={reset}
          onWrite={() => void commit(write, state.preview, false).then((ok) => ok && setWords(""))}
        />
      ) : (
        <>
          <div role="radiogroup" aria-label={t("research.write.judge.choose")} className="rs-judge-choices">
            {choices.map((c) => (
              <label key={c} className={`rs-judge-choice${effective === c ? " on" : ""}`}>
                <input type="radio" name={`${id}-j`} value={c} checked={effective === c} onChange={() => setJudgement(c)} data-ui="research-judge-choice" data-ui-key={c} />
                {t(`research.write.status.${c === "not done" ? "notDone" : c}`)}
              </label>
            ))}
          </div>
          {!canJudge && (
            <p className="rs-muted" data-ui="research-judge-only-not-done">
              {["result in", "held", "failed", "not done"].includes(status) ? t("research.write.judge.noEvidence") : t("research.write.judge.onlyNotDone")}
            </p>
          )}
          <label className="rs-write-label" htmlFor={`${id}-w`}>
            {t("research.write.wordsLabel")}
          </label>
          <textarea id={`${id}-w`} className="rs-write-text" rows={2} value={words} onChange={(event) => setWords(event.target.value)} placeholder={t("research.write.judge.wordsPlaceholder")} data-ui="research-judge-words" />
          <div className="rs-write-actions">
            <Button appearance="primary" data-ui="research-judge-review" busy={state.phase === "busy"} disabled={words.trim() === ""} onClick={() => void review(write)}>
              {t("research.write.review")}
            </Button>
          </div>
        </>
      )}
      {state.phase === "problem" && <WriteProblem failure={state.failure} />}
      {state.phase === "done" && (
        <p className="rs-write-done" role="status" data-ui="research-write-done">
          {t("research.write.done")}
        </p>
      )}
    </section>
  );
}

// ---- a decision, under its item in the waiting list ---------------------------------------------------------------- //

export function DecideControls({ ctx, verification, field, text }: { ctx: WriteContext; verification: string; field: string; text: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [decision, setDecision] = useState("");
  const [words, setWords] = useState("");
  const { state, review, commit, reset } = useWriteFlow(ctx);
  const id = useId();
  if (ctx.whyNot !== null) return null;
  const write: Write = { action: "decide", name: ctx.name, round: ctx.round, verification, field, item: text, decision: decision.trim(), ...(words.trim() ? { words: words.trim() } : {}) };
  if (!open)
    return (
      <div className="rs-decide-bar">
        <Button data-ui="research-decide-open" data-ui-key={`${verification}:${field}`} onClick={() => setOpen(true)}>
          {t("research.write.decide.open")}
        </Button>
      </div>
    );
  return (
    <div className="rs-decide" data-ui="research-decide" data-ui-key={`${verification}:${field}`}>
      {state.phase === "preview" ? (
        <Preview preview={state.preview} writeLabel={t("research.write.commit")} onBack={reset} onWrite={() => void commit(write, state.preview, false).then((ok) => { if (ok) { setOpen(false); setDecision(""); setWords(""); } })} />
      ) : (
        <>
          <label className="rs-write-label" htmlFor={`${id}-d`}>
            {t("research.write.decide.label")}
          </label>
          <textarea id={`${id}-d`} className="rs-write-text" rows={2} value={decision} onChange={(event) => setDecision(event.target.value)} data-ui="research-decide-text" />
          <label className="rs-write-label" htmlFor={`${id}-w`}>
            {t("research.write.wordsOptional")}
          </label>
          <input id={`${id}-w`} className="rs-write-input" value={words} onChange={(event) => setWords(event.target.value)} data-ui="research-decide-words" />
          <div className="rs-write-actions">
            <Button appearance="primary" data-ui="research-decide-review" busy={state.phase === "busy"} disabled={decision.trim() === ""} onClick={() => void review(write)}>
              {t("research.write.review")}
            </Button>
            <Button data-ui="research-decide-cancel" onClick={() => { reset(); setOpen(false); }}>
              {t("research.write.cancel")}
            </Button>
          </div>
        </>
      )}
      {state.phase === "problem" && <WriteProblem failure={state.failure} />}
    </div>
  );
}

// ---- the go, a dialog ------------------------------------------------------------------------------------------------ //

/**
 * The go dialog (prototype item 5): the page asks the server for the lines and for what of the Verification still waits on the
 * user (the same list the waiting tab shows, with the line that may have decided an item), and says it as it is. Undecided
 * items do not block the user (upstream's rule is for the agent): they confirm that they know, and then the go is written.
 * What waits on the user being NOT KNOWN (a record or proposal that cannot be taken) is said so and nothing is written.
 */
export function GoButton({ ctx, verification }: { ctx: WriteContext; verification: string }) {
  const { t } = useTranslation();
  if (ctx.whyNot !== null) return null;
  return (
    <Button appearance="primary" data-ui="research-go-open" data-ui-key={verification} onClick={() => ctx.openGo(verification)}>
      {t("research.write.go.open")}
    </Button>
  );
}

/**
 * The go dialog lives ABOVE the waiting list (the page's own host), never under the item or the button that opened it: the
 * workbench's file watcher reads the round again as soon as the go is written, the go then no longer waits, and its item (and
 * with it anything mounted under it) goes away. The dialog stays until the user closes it and shows the line that was written.
 */
export function useGoDialog(base: Omit<WriteContext, "openGo"> | null): { ctx: WriteContext | null; dialog: ReactNode } {
  const [goFor, setGoFor] = useState<{ name: string; round: number; verification: string } | null>(null);
  // the last context the page had: a round being read again (no context for a moment) must not close an open dialog
  const last = useRef<Omit<WriteContext, "openGo"> | null>(base);
  if (base) last.current = base;
  const ctx: WriteContext | null = base ? { ...base, openGo: (verification) => setGoFor({ name: base.name, round: base.round, verification }) } : null;
  // Closing the dialog returns the focus to the button that opened it, and a written go takes that button (its item) away when the
  // round is read again: the focus would drop to the page body. Once that has happened, it goes to the list's own column, which stays.
  const rescue = useRef(false);
  useEffect(() => {
    if (rescue.current && (document.activeElement === document.body || document.activeElement === null)) {
      document.querySelector<HTMLElement>('[data-ui="research-right"]')?.focus();
      rescue.current = false;
    }
  });
  const held = last.current;
  const dialog =
    goFor && held && goFor.name === held.name && goFor.round === held.round ? (
      <GoDialog key={`${goFor.name}:${goFor.round}:${goFor.verification}`} ctx={{ ...held, openGo: () => {} }} verification={goFor.verification} onClose={() => {
          setGoFor(null);
          rescue.current = true;
          window.setTimeout(() => {
            rescue.current = false;
          }, 4000);
        }} />
    ) : null;
  return { ctx, dialog };
}

function GoDialog({ ctx, verification, onClose }: { ctx: WriteContext; verification: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [words, setWords] = useState("");
  const [ack, setAck] = useState(false);
  // the page reads the round again only when the dialog is closed: the go no longer waits then, and the button this dialog hangs from goes
  const readAgain = useRef(false);
  const { state, review, commit } = useWriteFlow(ctx, () => {
    readAgain.current = true;
  });
  const close = () => {
    onClose();
    if (readAgain.current) ctx.refresh();
  };
  const id = useId();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const write: Write = { action: "go", name: ctx.name, round: ctx.round, verification, ...(words.trim() ? { words: words.trim() } : {}) };
  const preview = state.phase === "preview" ? state.preview : null;
  // a preview that is being replaced stays on screen until the next answer (the dialog does not flicker while the user types);
  // a refused one is not kept: the problem shows instead
  const [lastPreview, setLastPreview] = useState<ProposalWritePreview | null>(null);
  useEffect(() => {
    if (preview) setLastPreview(preview);
  }, [preview]);
  const shown = preview ?? (state.phase === "busy" ? lastPreview : null);
  const undecided = shown?.undecided ?? [];
  // the acknowledgement is for the list that was on screen: when a new preview lists other items (a conflict, a new line in the
  // record) it is asked for again
  const seenList = useRef<string | null>(null);
  useEffect(() => {
    if (!lastPreview) return;
    const key = JSON.stringify((lastPreview.undecided ?? []).map((u) => [u.field ?? "", u.text]));
    if (seenList.current !== null && seenList.current !== key) setAck(false);
    seenList.current = key;
  }, [lastPreview]);
  // the dialog opens on what the server says would be written and what still waits, and asks again when the words change
  const [previewedFor, setPreviewedFor] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(
      () => {
        setPreviewedFor(words.trim());
        void review(write);
      },
      previewedFor === null ? 0 : 350
    );
    return () => window.clearTimeout(timer);
  }, [words]);
  // a conflict (the record changed since the page read it): the page has read the round again, so ask once more with the
  // fresh fingerprint instead of waiting for the user to touch the words. Bounded: a record that keeps moving stops after 3.
  const again = useRef(0);
  useEffect(() => {
    if (preview) again.current = 0;
    if (state.phase !== "problem" || state.failure.status !== "changed") return;
    const now = "fingerprint" in state.failure ? state.failure.fingerprint : undefined;
    if (now === undefined || ctx.fingerprint !== now || again.current >= 3) return;
    again.current += 1;
    setPreviewedFor(words.trim());
    void review(write);
  }, [state, ctx.fingerprint]);
  const inSync = preview !== null && previewedFor === words.trim();
  const written = state.phase === "done";
  // only the write itself locks the dialog: a preview being refreshed must not (the dialog takes the focus when it is busy)
  const [committing, setCommitting] = useState(false);
  const writeGo = async () => {
    if (!preview) return;
    setCommitting(true);
    try {
      await commit(write, preview, ack);
    } finally {
      if (alive.current) setCommitting(false);
    }
  };
  return (
    <Dialog
      title={t("research.write.go.title", { id: verification })}
      uiId="research-go"
      closeLabel={t("research.close")}
      onClose={close}
      width={560}
      busy={committing}
      footer={
        written ? (
          <Button appearance="primary" data-ui="research-go-close" onClick={close}>
            {t("research.close")}
          </Button>
        ) : (
          <>
            <Button onClick={close} data-ui="research-go-cancel">
              {t("research.write.cancel")}
            </Button>
            <Button
              appearance="primary"
              data-ui="research-go-commit"
              busy={committing}
              disabled={!inSync || (undecided.length > 0 && !ack)}
              onClick={() => void writeGo()}
            >
              {t("research.write.go.commit")}
            </Button>
          </>
        )
      }
    >
      <div className="rs-go" data-ui="research-go-dialog">
        {state.phase === "busy" && !shown && <p className="rs-muted">{t("research.loading")}</p>}
        {shown && (
          <>
            {undecided.length === 0 ? (
              <p data-ui="research-go-none">{t("research.write.go.none", { id: verification })}</p>
            ) : (
              <div data-ui="research-go-undecided">
                <p role="status">{t("research.write.go.undecided", { id: verification, count: undecided.length })}</p>
                <ul className="rs-go-list">
                  {undecided.map((item) => (
                    <li key={`${item.field ?? ""}:${item.text}`} data-ui="research-go-item">
                      <span>{item.text}</span>
                      {item.maybeDecided !== undefined && (
                        <span className="rs-waiting-maybe" data-ui="research-go-maybe">
                          {t("research.waiting.maybeDecided", { line: item.maybeDecided })}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                {undecided.some((item) => isOpenGo(item.text)) && (
                  <p className="rs-muted" data-ui="research-go-like-left">
                    {t("research.write.go.likeLeft")}
                  </p>
                )}
                <label className="rs-go-ack">
                  <input type="checkbox" checked={ack} onChange={(event) => setAck(event.target.checked)} data-ui="research-go-ack" />
                  {t("research.write.go.ack")}
                </label>
              </div>
            )}
            {shown.goLooksRefused && (
              <p className="rs-write-warn" role="alert" data-ui="research-go-refused">
                {t("research.write.go.refused")}
              </p>
            )}
          </>
        )}
        {/* The words are NOT inside the preview's condition: a new preview (every few keystrokes) or a refused one must not unmount
            the input, which would take the focus and the next keystroke away, nor leave the user without a field to correct. */}
        <label className="rs-write-label" htmlFor={`${id}-w`}>
          {t("research.write.wordsOptional")}
        </label>
        <input
          id={`${id}-w`}
          className="rs-write-input"
          value={words}
          onChange={(event) => setWords(event.target.value)}
          data-ui="research-go-words"
        />
        {shown && <RecordLines changes={shown.changes} record={shown.record} />}
        {/* after the write the dialog stays until the user closes it, and shows the line that was written */}
        {state.phase === "done" && <RecordLines changes={state.changes} record={state.record} />}
        {shown && (
          <p className="rs-muted" data-ui="research-write-date-note">
            {t("research.write.dateNote")}
          </p>
        )}
        {state.phase === "problem" && <WriteProblem failure={state.failure} />}
        {/* "not known what else waits" belongs to a record or proposal that cannot be read (or a request that got no answer); a check that
            could not run says nothing about that */}
        {state.phase === "problem" &&
          (["unreadable", "unreachable"].includes(state.failure.status) ||
            (state.failure.status === "unavailable" && !("reason" in state.failure && state.failure.reason === "check_unavailable"))) && (
          <p className="rs-muted" data-ui="research-go-unknown">
            {t("research.write.go.unknown")}
          </p>
        )}
        {written && (
          <p className="rs-write-done" role="status" data-ui="research-write-done">
            {t("research.write.done")}
          </p>
        )}
      </div>
    </Dialog>
  );
}
