import { keyOfCard } from "../argument-library/model";
import type {
  CheckRun,
  ConjectureProgress,
  LibraryResolution,
  ProgressRecord,
  ProposalCard,
  ProposalRound,
  ReadProblem,
  RoundChecksResult,
  VerificationProgress,
  WaitingItem,
  WaitingState,
} from "@argelanderspace/contracts";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { mdWithMath } from "../lib/mdWithMath";
import { useWorkspace } from "../argelander/workspace";
import { ActionButton, Badge, Button } from "../ui";
import { DecideControls, GoButton, JudgeControls, WriteBlocked, type WriteContext } from "./WriteControls";
import {
  conjecturesOf,
  GOAL_ID,
  isOpenGo,
  isOpenGoExact,
  pieces,
  refMarked,
  standingOf,
  str,
  strings,
  toneOf,
  verificationsOf,
} from "./research-model";

/** Markdown with math, as upstream's text may hold `$math$` (the same sanitized renderer the argument panel uses). */
export function Md({ text, dangling }: { text: string; dangling?: ReadonlySet<string> }) {
  const { t } = useTranslation();
  const shown = dangling && dangling.size > 0 ? refMarked(text, dangling, t("research.library.danglingMark")) : text;
  return <div className="plan-md-body rs-md" dangerouslySetInnerHTML={{ __html: mdWithMath(shown, { safe: true }) }} />;
}

/** A pointer or a result line: the project paths inside backticks open a file, the rest is text as written. */
export function PointerText({ text, onOpen }: { text: string; onOpen: (path: string) => void }) {
  const { t } = useTranslation();
  return (
    <span className="rs-pointer">
      {pieces(text).map((piece, i) =>
        "path" in piece ? (
          <button
            key={i}
            type="button"
            className="rs-path mono"
            data-ui="research-open-file"
            data-ui-key={piece.path}
            title={t("research.openFile")}
            onClick={() => onOpen(piece.path)}
          >
            {piece.path}
          </button>
        ) : (
          <span key={i}>{piece.text}</span>
        )
      )}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={`rs-status rs-tone-${toneOf(status)}`}>{status}</span>;
}

/** Why a file cannot be taken, in words (the category, the system's code, the checker's messages). */
export function ProblemText({ problem }: { problem: ReadProblem }) {
  const { t } = useTranslation();
  return (
    <>
      <strong>{t(`research.problem.${problem.kind}`)}</strong>
      {problem.code ? <span className="mono"> {problem.code}</span> : null}
      {problem.messages && problem.messages.length > 0 ? (
        <ul className="rs-problem-list mono">
          {problem.messages.map((m) => (
            <li key={m}>{m}</li>
          ))}
          {problem.total && problem.total > problem.messages.length ? (
            <li>{t("research.problemMore", { n: problem.total - problem.messages.length })}</li>
          ) : null}
        </ul>
      ) : null}
    </>
  );
}

// ---- one card -------------------------------------------------------------------------------------------- //

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rs-field">
      <div className="rs-field-label">{label}</div>
      <div className="rs-field-body">{children}</div>
    </div>
  );
}

const textField = (card: ProposalCard, key: string, label: string, dangling?: ReadonlySet<string>) =>
  str(card[key]).trim() ? (
    <Field key={key} label={label}>
      <Md text={str(card[key])} dangling={dangling} />
    </Field>
  ) : null;

export function CardDetail({
  round,
  record,
  id,
  library,
  onSelect,
  onOpen,
  write,
}: {
  round: ProposalRound;
  record: ProgressRecord | null;
  id: string;
  library: LibraryResolution;
  onSelect: (id: string) => void;
  onOpen: (path: string) => void;
  /** Where the user's judgement can be written from this page (ticket 13); none: the card only shows. */
  write?: WriteContext | null;
}) {
  const { t } = useTranslation();
  if (id === GOAL_ID) {
    return (
      <div className="rs-card" data-ui="research-card-detail" data-ui-key={GOAL_ID}>
        <CardHead id={t("research.goal")} kind="goal" />
        {(["question", "object", "levers", "quantities", "notes"] as const).map((key) =>
          str(round.goal[key]).trim() ? (
            <Field key={key} label={t(`research.goalFields.${key}`)}>
              <Md text={str(round.goal[key])} />
            </Field>
          ) : null
        )}
      </div>
    );
  }
  const card = round.cards.find((c) => c.id === id);
  if (!card) return <p className="rs-muted">{t("research.noSuchCard", { id })}</p>;
  const standing = standingOf(card, record);
  const tags = strings(card.tags);
  // `<key>:<card>` references written in the texts that no longer resolve (only when the library could be read at all)
  const dangling = new Set(library.state === "ok" ? Object.entries(library.cards).filter(([, v]) => v !== "found").map(([k]) => k) : []);
  return (
    <div className="rs-card" data-ui="research-card-detail" data-ui-key={id}>
      <CardHead id={card.id} kind={card.kind} title={str(card.title)} status={standing.kind === "none" ? null : standing.progress.status} costly={card.cost === "costly"} />
      {tags.length > 0 && (
        <div className="rs-tags">
          {tags.map((tag) => (
            <span key={tag} className="tag">
              {tag}
            </span>
          ))}
          {typeof card.from_round === "number" && <span className="tag">{t("research.fromRound", { n: card.from_round })}</span>}
        </div>
      )}
      {card.kind === "library" && <LibraryBody card={card} resolution={library.state === "ok" ? (library.cards[card.id] ?? null) : null} library={library} />}
      {["motivation", "discussion", "benchmark", "result"].includes(card.kind) && <ArgumentBody card={card} dangling={dangling} />}
      {card.kind === "verification" && <VerificationBody round={round} card={card} record={record} onSelect={onSelect} dangling={dangling} />}
      {card.kind === "conjecture" && <ConjectureBody round={round} card={card} record={record} onSelect={onSelect} dangling={dangling} />}
      {card.kind === "outlook" && (
        <>
          {textField(card, "text", t("research.fields.text"))}
          {textField(card, "lacks", t("research.fields.lacks"))}
          {card.costly === true && <p className="rs-muted">{t("research.outlookCostly")}</p>}
        </>
      )}
      {Array.isArray(card.extra) &&
        (card.extra as { label?: unknown; text?: unknown }[]).map((e) => (
          <Field key={str(e.label)} label={str(e.label)}>
            <Md text={str(e.text)} />
          </Field>
        ))}
      {standing.kind === "verification" && <VerificationProgressBlock progress={standing.progress} onOpen={onOpen} />}
      {standing.kind === "conjecture" && <ConjectureProgressBlock progress={standing.progress} onOpen={onOpen} />}
      {card.kind === "conjecture" && write && (
        standing.kind === "conjecture" ? (
          <JudgeControls ctx={write} conjecture={card.id} status={standing.progress.status} criterion={str(card.criterion)} result={standing.progress.result} refuting={standing.progress.refuting} fingerprint={standing.progress.fingerprint} />
        ) : (
          <WriteBlocked ctx={{ ...write, whyNot: write.whyNot ?? "no_record" }} />
        )
      )}
    </div>
  );
}

function CardHead({ id, kind, title, status, costly }: { id: string; kind: string; title?: string; status?: string | null; costly?: boolean }) {
  const { t } = useTranslation();
  return (
    <header className="rs-card-head">
      <span className="rs-card-id mono">{id}</span>
      <Badge>{t(`research.kinds.${kind}`, { defaultValue: kind })}</Badge>
      {costly && <Badge tone="accent">{t("research.costly")}</Badge>}
      {status && <StatusBadge status={status} />}
      {title && <h3 className="rs-card-title">{title}</h3>}
    </header>
  );
}

function LibraryBody({ card, resolution, library }: { card: ProposalCard; resolution: "found" | "missing_card" | "missing_paper" | null; library: LibraryResolution }) {
  const { t } = useTranslation();
  const workspace = useWorkspace();
  return (
    <>
      {textField(card, "summary", t("research.fields.summary"))}
      <Field label={t("research.fields.category")}>
        <span>{str(card.category)}</span>
        {card.inference === true && <span className="rs-muted"> · {t("research.inference")}</span>}
      </Field>
      <Field label={t("research.fields.inLibrary")}>
        {resolution === "found" ? (
          <>
            <span>{t("research.library.found")}</span>{" "}
            {workspace.openArgumentLibrary && (
              <ActionButton mode="text" label={t("research.library.openInLibrary")} tooltip={t("research.library.openInLibraryTooltip")} data-ui="research-open-library-card" onClick={() => workspace.openArgumentLibrary?.(keyOfCard(card.id), card.id)}>
                {t("research.library.openInLibrary")}
              </ActionButton>
            )}
          </>
        ) : resolution ? (
          <span className="rs-dangling" role="status">
            {t(`research.library.${resolution}`)}
          </span>
        ) : (
          <span className="rs-muted">
            {library.state === "problem" && library.problem
              ? t("research.library.unresolved_problem_kind", { kind: t(`research.problemShort.${library.problem.kind}`) })
              : t(`research.library.unresolved_${library.state}`, { defaultValue: t("research.library.unresolved_ok") })}
          </span>
        )}
      </Field>
    </>
  );
}

function ArgumentBody({ card, dangling }: { card: ProposalCard; dangling: ReadonlySet<string> }) {
  const { t } = useTranslation();
  const grounds = Array.isArray(card.grounds) ? (card.grounds as { text?: unknown; source?: unknown }[]) : [];
  return (
    <>
      {textField(card, "claim", t("research.field.claim"), dangling)}
      {grounds.length > 0 && (
        <Field label={t("research.field.grounds")}>
          <ul className="rs-list">
            {grounds.map((g) => (
              <li key={`${str(g.text)}|${str(g.source)}`}>
                <Md text={str(g.text)} dangling={dangling} />
                {str(g.source) && <span className="rs-source mono">{str(g.source)}</span>}
              </li>
            ))}
          </ul>
        </Field>
      )}
      {textField(card, "warrant", t("research.field.warrant"), dangling)}
      {card.warrant_implicit === true && <p className="rs-muted">{t("research.warrantImplicit")}</p>}
      {textField(card, "backing", t("research.field.backing"), dangling)}
      {textField(card, "qualifier", t("research.field.qualifier"), dangling)}
      {textField(card, "rebuttal", t("research.field.rebuttal"), dangling)}
    </>
  );
}

function VerificationBody({ round, card, record, onSelect, dangling }: { round: ProposalRound; card: ProposalCard; record: ProgressRecord | null; onSelect: (id: string) => void; dangling: ReadonlySet<string> }) {
  const { t } = useTranslation();
  const needs = Array.isArray(card.needs) ? (card.needs as { met?: unknown; text?: unknown }[]) : [];
  const feeds = conjecturesOf(round, card.id);
  return (
    <>
      {textField(card, "design", t("research.field.design"), dangling)}
      {needs.length > 0 && (
        <Field label={t("research.field.needs")}>
          <ul className="rs-list">
            {needs.map((n) => (
              <li key={str(n.text)} className={n.met === true ? "rs-met" : "rs-unmet"}>
                <span aria-hidden="true">{n.met === true ? "✓" : "✗"}</span> <span className="visually-hidden">{n.met === true ? t("research.needMet") : t("research.needUnmet")} </span>
                <Md text={str(n.text)} dangling={dangling} />
              </li>
            ))}
          </ul>
        </Field>
      )}
      {textField(card, "yields", t("research.field.yields"), dangling)}
      {textField(card, "scale", t("research.field.scale"), dangling)}
      {textField(card, "yardstick", t("research.field.yardstick"), dangling)}
      {strings(card.for_user).length > 0 && (
        <Field label={t("research.field.forUser")}>
          <ul className="rs-list">
            {strings(card.for_user).map((item) => (
              <li key={item}>
                <Md text={item} dangling={dangling} />
              </li>
            ))}
          </ul>
        </Field>
      )}
      {feeds.length > 0 && (
        <Field label={t("research.fields.feeds")}>
          <ul className="rs-links">
            {feeds.map((cid) => {
              const progress = record?.conjectures.find((c) => c.id === cid);
              return (
                <li key={cid}>
                  <button type="button" className="rs-link mono" onClick={() => onSelect(cid)} data-ui="research-goto" data-ui-key={cid}>
                    {cid}
                  </button>
                  {progress ? <StatusBadge status={progress.status} /> : <span className="rs-muted">{t("research.unjudged")}</span>}
                </li>
              );
            })}
          </ul>
        </Field>
      )}
    </>
  );
}

function ConjectureBody({ round, card, onSelect, record, dangling }: { round: ProposalRound; card: ProposalCard; record: ProgressRecord | null; onSelect: (id: string) => void; dangling: ReadonlySet<string> }) {
  const { t } = useTranslation();
  const hangs = verificationsOf(round, card.id);
  return (
    <>
      {textField(card, "claim", t("research.field.claim"), dangling)}
      {textField(card, "warrant", t("research.field.warrant"), dangling)}
      {textField(card, "qualifier", t("research.field.qualifier"), dangling)}
      {str(card.criterion).trim() && (
        <Field label={t("research.field.criterion")}>
          <div className="rs-criterion">
            <Md text={str(card.criterion)} dangling={dangling} />
          </div>
        </Field>
      )}
      {textField(card, "effect_size", t("research.field.effectSize"), dangling)}
      {textField(card, "holds", t("research.field.holds"), dangling)}
      {textField(card, "fails", t("research.field.fails"), dangling)}
      {textField(card, "exception", t("research.field.exception"), dangling)}
      {hangs.length > 0 && (
        <Field label={t("research.fields.hangsOn")}>
          <ul className="rs-links">
            {hangs.map((vid) => {
              const progress = record?.verifications.find((v) => v.id === vid);
              return (
                <li key={vid}>
                  <button type="button" className="rs-link mono" onClick={() => onSelect(vid)} data-ui="research-goto" data-ui-key={vid}>
                    {vid}
                  </button>
                  {progress ? <StatusBadge status={progress.status} /> : <span className="rs-muted">{t("research.noRecordShort")}</span>}
                </li>
              );
            })}
          </ul>
        </Field>
      )}
    </>
  );
}

// ---- the record's part of a card -------------------------------------------------------------------------- //

export function VerificationProgressBlock({ progress, onOpen }: { progress: VerificationProgress; onOpen: (path: string) => void }) {
  const { t } = useTranslation();
  return (
    <section className="rs-progress" aria-label={t("research.progressOf", { id: progress.id })}>
      <h4 className="rs-progress-title">{t("research.progress")}</h4>
      <Field label={t("research.field.status")}>
        <StatusBadge status={progress.status} />
      </Field>
      {progress.on && (
        <Field label={t("research.field.recordOn")}>
          <PointerText text={progress.on} onOpen={onOpen} />
        </Field>
      )}
      {progress.design && (
        <Field label={t("research.field.recordDesign")}>
          <span className="mono">{progress.design}</span>
        </Field>
      )}
      <ListField label={t("research.field.decided")} items={progress.decided.map((d) => d.text)} open={progress.decided.map((d) => d.open)} continued={progress.decided.map((d) => d.continuation)} onOpen={onOpen} />
      <ListField label={t("research.field.results")} items={progress.results} onOpen={onOpen} />
      <ListField label={t("research.field.deviations")} items={progress.deviations} onOpen={onOpen} />
    </section>
  );
}

function ListField({ label, items, open, continued, onOpen }: { label: string; items: string[]; open?: boolean[]; continued?: (string[] | undefined)[]; onOpen: (path: string) => void }) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  return (
    <Field label={label}>
      <ul className="rs-list">
        {items.map((item, i) => (
          <li key={`${i}:${item}`} className={open?.[i] ? "rs-open-item" : ""}>
            <PointerText text={item} onOpen={onOpen} />
            {continued?.[i] && (
              <span className="rs-continued" data-ui="research-decided-continuation">
                <span className="rs-muted">{t("research.waiting.continuedLines")}</span>
                {continued[i]?.map((line, j) => (
                  <span key={`${j}:${line}`} className="rs-continued-line mono">{line}</span>
                ))}
              </span>
            )}
          </li>
        ))}
      </ul>
    </Field>
  );
}

export function ConjectureProgressBlock({ progress, onOpen }: { progress: ConjectureProgress; onOpen: (path: string) => void }) {
  const { t } = useTranslation();
  return (
    <section className="rs-progress" aria-label={t("research.progressOf", { id: progress.id })}>
      <h4 className="rs-progress-title">{t("research.progress")}</h4>
      <Field label={t("research.field.status")}>
        <StatusBadge status={progress.status} />
      </Field>
      {progress.fromRound && (
        <Field label={t("research.fromRound", { n: progress.fromRound.round })}>
          <span>{progress.fromRound.text}</span>
        </Field>
      )}
      {progress.fingerprint && (
        <Field label={t("research.field.fingerprint")}>
          <span className="mono">{progress.fingerprint}</span>
        </Field>
      )}
      {progress.result && (
        <Field label={t("research.field.result")}>
          <PointerText text={progress.result} onOpen={onOpen} />
        </Field>
      )}
      {progress.user && (
        <Field label={t("research.field.user")}>
          <span>{progress.user}</span>
        </Field>
      )}
    </section>
  );
}

// ---- waiting on the user ---------------------------------------------------------------------------------- //

const GROUPS = [1, 2, 3] as const;

/** What waits on the user, with the decision and the go controls under the items the user can act on (`write` is null where nothing can be written). */
export function WaitingList({ items, state, onSelect, write }: { items: WaitingItem[]; state: WaitingState; onSelect: (id: string) => void; write?: WriteContext | null }) {
  const { t } = useTranslation();
  // "not known" is not "nothing": a record that cannot be read says so instead of an empty list
  if (state.state === "unknown") {
    if (state.reason === "not_latest") return null;
    const why = state.reason.startsWith("proposal_") || state.reason.startsWith("record_")
      ? t(`research.waiting.unknownWhy.${state.reason.startsWith("proposal_") ? "proposal" : "record"}`, { kind: t(`research.problemShort.${state.reason.replace(/^(proposal|record)_/, "")}`, { defaultValue: state.reason }) })
      : t(`research.waiting.unknownWhy.${state.reason}`, { defaultValue: state.reason });
    return (
      <p className="rs-muted rs-pad" data-ui="research-waiting-unknown">
        {t("research.waiting.unknown", { why })}
      </p>
    );
  }
  if (items.length === 0) return <p className="rs-muted rs-pad">{t("research.waiting.none")}</p>;
  const maybe = items.filter((item) => item.type === "decision" && item.maybeDecided !== undefined).length;
  return (
    <div className="rs-waiting" data-ui="research-waiting">
      {maybe > 0 && <p className="rs-muted rs-pad" data-ui="research-waiting-maybe-count">{maybe === 1 ? t("research.waiting.maybeCountOne") : t("research.waiting.maybeCount", { n: maybe })}</p>}
      {GROUPS.map((group) => {
        const mine = items.filter((item) => item.group === group);
        if (mine.length === 0) return null;
        return (
          <section key={group} className="rs-waiting-group" aria-label={t(`research.waiting.group${group}`)}>
            <h4 className="rs-waiting-title">
              <span className="rs-waiting-n">{group}</span> {t(`research.waiting.group${group}`)}
            </h4>
            <ul className="rs-waiting-items">
              {mine.map((item) => {
                const target = item.type === "judgement" ? item.conjecture : item.verification;
                const textOf = item.type === "decision" || item.type === "go_check" ? item.text : "";
                return (
                  <li key={`${item.type}:${target}:${"field" in item && item.field ? item.field : textOf}`}>
                    <button type="button" className="rs-waiting-item" onClick={() => onSelect(target)} data-ui="research-waiting-item" data-ui-key={`${item.type}:${target}`}>
                      <span className="rs-waiting-kind">{t(`research.waiting.kind.${item.type}`)}</span>
                      <span className="mono rs-waiting-id">{target}</span>
                      {item.type === "decision" && item.source && item.source !== "record" && <span className="rs-waiting-source">{t(`research.waiting.source.${item.source}`)}</span>}
                      {item.type === "decision" && item.waitingOn && item.waitingOn.length > 0 && (
                        <span className="rs-waiting-source" data-ui="research-waiting-on">
                          {t("research.waiting.waitsOn", { ids: item.waitingOn.join(", ") })}
                        </span>
                      )}
                      {item.type === "decision" && <span className="rs-waiting-text">{item.text}</span>}
                      {item.type === "go" && <span className="rs-waiting-text">{t("research.waiting.goText")}</span>}
                      {item.type === "go_check" && <span className="rs-waiting-text" data-ui="research-waiting-go-check">{t("research.waiting.goCheckText", { line: item.text })}</span>}
                      {item.type === "decision" && item.maybeDecided !== undefined && (
                        <span className="rs-waiting-maybe" data-ui="research-waiting-maybe">{t("research.waiting.maybeDecided", { line: item.maybeDecided })}{item.maybeDecidedContinued && <> {t("research.waiting.continued")}</>}</span>
                      )}
                    </button>
                    {write && item.type === "decision" && item.field !== undefined && (
                      isOpenGo(item.text) && write.costly(item.verification) ? (
                        isOpenGoExact(item.text) ? (
                          // the agent's `go → open` is the request for the go: the go is given, not "decided" as an item
                          <div className="rs-decide-bar" data-ui="research-open-go">
                            <GoButton ctx={write} verification={item.verification} />
                          </div>
                        ) : (
                          // begins with `go` but is not exactly `go → open`: the workbench does not rewrite it (no decision
                          // button); the go can still be given from here until it is, and does not touch this line
                          <div className="rs-decide-bar rs-go-like" data-ui="research-go-like">
                            <p className="rs-muted rs-pad" data-ui="research-go-like-note">{t("research.write.go.likeNote")}</p>
                            {write.goGiven?.(item.verification) !== true && (
                              <>
                                <p className="rs-muted rs-pad" data-ui="research-go-like-left">{t("research.write.go.likeLeft")}</p>
                                <GoButton ctx={write} verification={item.verification} />
                              </>
                            )}
                          </div>
                        )
                      ) : (
                        <>
                          {isOpenGo(item.text) && (
                            <p className="rs-muted rs-pad" data-ui="research-go-costly-only">
                              {t("research.write.go.costlyOnly", { id: item.verification })}
                            </p>
                          )}
                          <DecideControls ctx={write} verification={item.verification} field={item.field} text={item.text} />
                        </>
                      )
                    )}
                    {write && item.type === "go" && (
                      <div className="rs-decide-bar">
                        <GoButton ctx={write} verification={item.verification} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

// ---- the findings of the bundled scripts --------------------------------------------------------------------- //

function CheckBlock({ title, run }: { title: string; run: CheckRun }) {
  const { t } = useTranslation();
  return (
    <section className={`rs-check rs-check-${run.state}`} data-ui="research-check" data-ui-key={title}>
      <h4 className="rs-check-title">
        <span className="mono">{title}</span>
        <span className={`rs-status rs-check-state-${run.state}`}>{t(`research.checks.state.${run.state}`)}</span>
      </h4>
      {run.state === "not_run" && run.reason && <p className="rs-muted">{run.reason}</p>}
      {run.state === "failed" && <p className="rs-muted">{t("research.checks.failedAs", { how: run.reason ?? "" })}</p>}
      {run.lines.length > 0 && run.state !== "ok" && (
        <ul className="rs-check-lines mono">
          {run.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {run.warnings.length > 0 && (
        <ul className="rs-check-lines rs-check-warnings mono">
          {run.warnings.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ChecksPanel({ checks, loading, onReload }: { checks: RoundChecksResult | null; loading: boolean; onReload: () => void }) {
  const { t } = useTranslation();
  if (!checks) return <p className="rs-muted rs-pad">{loading ? t("research.checks.loading") : t("research.checks.none")}</p>;
  if (!checks.ok) return <p className="rs-muted rs-pad">{t(`research.roundFailed.${checks.status}`)}</p>;
  return (
    <div className="rs-checks" data-ui="research-checks">
      <p className="rs-muted rs-note">{t("research.checks.source")}</p>
      <CheckBlock title="proposal.mjs check" run={checks.proposal} />
      <CheckBlock title="progress.mjs check" run={checks.record} />
      <CheckBlock title="progress.mjs align" run={checks.align} />
      <Button onClick={onReload} busy={loading} data-ui="research-checks-reload">
        {t("research.checks.rerun")}
      </Button>
    </div>
  );
}

// ---- the whole record ------------------------------------------------------------------------------------- //

export function RecordPanel({ record, onOpen, onSelect }: { record: ProgressRecord; onOpen: (path: string) => void; onSelect: (id: string) => void }) {
  const { t } = useTranslation();
  return (
    <div className="rs-record" data-ui="research-record">
      <p className="rs-record-title mono">{record.title}</p>
      {record.handedOver && <p className="rs-handed">{t("research.handedOver")}</p>}
      <h4 className="rs-record-section">{t("research.record.verifications")}</h4>
      {record.verifications.map((v) => (
        <div key={v.id} className="rs-record-row">
          <button type="button" className="rs-link mono" onClick={() => onSelect(v.id)}>
            {v.id}
          </button>
          <StatusBadge status={v.status} />
          {v.on && (
            <span className="rs-record-on">
              <PointerText text={v.on} onOpen={onOpen} />
            </span>
          )}
        </div>
      ))}
      <h4 className="rs-record-section">{t("research.record.conjectures")}</h4>
      {record.conjectures.map((c) => (
        <div key={c.id} className="rs-record-row">
          <button type="button" className="rs-link mono" onClick={() => onSelect(c.id)}>
            {c.id}
          </button>
          <StatusBadge status={c.status} />
          {c.refuting && <span className="rs-muted">{c.refuting === "met" ? t("research.refuting.met") : c.refuting === "not met" ? t("research.refuting.not_met") : t("research.refuting.cannot_be_read")}</span>}
        </div>
      ))}
      <h4 className="rs-record-section">{t("research.record.log")}</h4>
      <ul className="rs-log mono">
        {record.log.map((line, i) => (
          <li key={`${i}:${line}`}>{line.replace(/^- /, "")}</li>
        ))}
      </ul>
    </div>
  );
}
