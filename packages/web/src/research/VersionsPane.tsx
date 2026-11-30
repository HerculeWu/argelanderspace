/**
 * A Paper's Versions (sci-skills-alignment ticket 15), read only: the list of `vN/` and `final/` with what each holds, and one
 * Version shown — its PDF (left, at 1280 px and wider; a tab below that), and tabs for the outline (entry by entry, each card a
 * jump into the graph), the five reports, and the findings of the bundled `paper.mjs` checks. Every text is a file's content
 * written by an agent or the author: the reports go through the safe Markdown renderer (raw HTML and images are shown as text,
 * no script runs, no remote file is loaded), everything else is plain text. Nothing here writes: no file is changed, and the PDF
 * is never a Doc (no annotations, no reading position).
 */
import {
  PAPER_LIMITS,
  PAPER_VERSION_FILES,
  type PaperVersionCheck,
  type PaperVersionFile,
  type PaperVersionRead,
  type PaperVersionSummary,
  type PaperVersionsResult,
  type ReadProblem,
  REFEREE_CLASSES,
  type RefereeClassification,
} from "@argelanderspace/contracts";
import type { TFunction } from "i18next";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { fetchPaperVersionCheck } from "../api/papers";
import type { ResearchRead } from "../api/research";
import { mdWithMath } from "../lib/mdWithMath";
import { useResetOnChange } from "../lib/use-reset-on-change";
import { Badge, Button, InlineMessage, Select, Tabs } from "../ui";
import { ProblemText } from "./RoundPanels";
import { VersionPdfViewer } from "./VersionPdfViewer";
import { entryWords, exactVersionFolders, listedCount, outlineUses, unlistedCards, versionMetrics } from "./versions-model";
import "./paper-versions.css";

type TextOutcome = Extract<PaperVersionRead, { ok: true }>["files"][PaperVersionFile];
type TabValue = "pdf" | "outline" | "outlineReport" | "report" | "calibration" | "review" | "referee" | "checks";

const FILE_OF: Record<Exclude<TabValue, "pdf" | "checks">, PaperVersionFile> = {
  outline: "outline.md",
  outlineReport: "OUTLINE-REPORT.md",
  report: "REPORT.md",
  calibration: "CALIBRATION.md",
  review: "REVIEW.md",
  referee: "REFEREE.md",
};

/** Whether the window is wide enough for the PDF to sit beside the tabs (spec, prototype item 6: 1280 px). */
export const WIDE_QUERY = "(min-width: 1280px)";
function useWide(): boolean {
  const [wide, setWide] = useState(() => (typeof window.matchMedia === "function" ? window.matchMedia(WIDE_QUERY).matches : false));
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(WIDE_QUERY);
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

// ---- the list ------------------------------------------------------------------------------------------------------- //

const SHORT = {
  "outline.md": "outline",
  "OUTLINE-REPORT.md": "outlineReport",
  "REPORT.md": "report",
  "CALIBRATION.md": "calibration",
  "REVIEW.md": "review",
  "REFEREE.md": "referee",
} as const;

/**
 * Why no count of the text is given, in one category each: no `sections/` at all (not an error) is told apart from `sections/`
 * that cannot be used (a link, a file, too big, not UTF-8, too many files, too slow to count...).
 */
function textNote(t: TFunction, text: Extract<PaperVersionRead, { ok: true }>["text"]) {
  if (!text || text.state === "ok") return null;
  if (text.state === "absent")
    return (
      <span className="rs-muted" data-ui="paper-version-metrics-none" data-state="absent">
        {t("research.paper.version.metrics.noSections")}
      </span>
    );
  return (
    <span className="warn" data-ui="paper-version-metrics-missing" data-state="incomplete" data-cause={text.cause} title={text.reason}>
      {t("research.paper.version.metrics.notGiven")}: {t(`research.paper.version.metrics.cause.${text.cause}`, { file: text.file ?? "", n: PAPER_LIMITS.maxSectionFiles, entries: PAPER_LIMITS.maxSectionEntries, ms: PAPER_LIMITS.textComputeMs })}
    </span>
  );
}

/** What the shown Version's row adds (from its own read): words, how its paragraphs were sourced and the referee's classes. */
function RowMetrics({ read }: { read: Extract<PaperVersionRead, { ok: true }> }) {
  const { t } = useTranslation();
  const m = versionMetrics(read);
  const note = textNote(t, read.text);
  if (!m.text && !m.referee && !note) return <span className="rs-pv-metrics" data-ui="paper-version-metrics" />;
  const total = m.text ? m.text.copy + m.text.imitate + m.text.written : 0;
  return (
    <span className="rs-pv-metrics" data-ui="paper-version-metrics">
      {m.text && (
        <>
          <span>{t("research.paper.version.metrics.words", { count: m.text.words })}</span>
          {total > 0 && (
            <span className="rs-pv-bar" role="img" aria-label={t("research.paper.version.metrics.barLabel", { copy: m.text.copy, imitate: m.text.imitate, written: m.text.written })}>
              <i className="c" style={{ flex: m.text.copy }} />
              <i className="m" style={{ flex: m.text.imitate }} />
              <i className="w" style={{ flex: m.text.written }} />
            </span>
          )}
          <span>{t("research.paper.version.metrics.sources", { copy: m.text.copy, imitate: m.text.imitate, written: m.text.written })}</span>
          {m.text.withoutSource > 0 && <span className="warn">{t("research.paper.version.metrics.withoutSource", { count: m.text.withoutSource })}</span>}
        </>
      )}
      {note}
      {m.referee && <span>{m.referee.map((g) => `(${g.class}) ${g.items}`).join(" · ")}</span>}
    </span>
  );
}

function VersionRow({ summary, on, onChoose, metrics }: { summary: PaperVersionSummary; on: boolean; onChoose: (name: string) => void; metrics?: React.ReactNode }) {
  const { t } = useTranslation();
  const present = PAPER_VERSION_FILES.filter((f) => summary.files[f].state === "present");
  const broken = PAPER_VERSION_FILES.filter((f) => summary.files[f].state === "problem");
  return (
    <li>
      <button type="button" className={`rs-pv-row${on ? " on" : ""}`} aria-current={on ? "true" : undefined} data-ui="paper-version-row" data-ui-key={summary.name} onClick={() => onChoose(summary.name)}>
        <span className="rs-pv-name">{summary.name}</span>
        {summary.problem ? (
          <span className="rs-pv-flag bad">{t(`research.problem.${summary.problem.kind}`)}</span>
        ) : (
          <span className="rs-pv-flags">
            {summary.pdfs.some((p) => !p.problem) && <span className="rs-pv-flag">PDF</span>}
            {summary.pdfs.some((p) => p.problem) && <span className="rs-pv-flag bad">{t("research.paper.version.pdfProblem")}</span>}
            {present.map((f) => (
              <span key={f} className="rs-pv-flag">
                {t(`research.paper.version.short.${SHORT[f]}`)}
              </span>
            ))}
            {broken.map((f) => (
              <span key={f} className="rs-pv-flag bad">
                {t(`research.paper.version.short.${SHORT[f]}`)} !
              </span>
            ))}
            {summary.unlisted !== undefined && <span className="rs-pv-flag bad">{t("research.paper.version.unlistedShort")}</span>}
            {summary.truncated && <span className="rs-pv-flag bad">{t("research.paper.version.truncatedShort")}</span>}
          </span>
        )}
        {metrics}
      </button>
    </li>
  );
}

// ---- files ------------------------------------------------------------------------------------------------------------ //

function problemTextOf(t: TFunction, problem: ReadProblem) {
  if (problem.kind === "unreadable" && problem.code === "EMULTILINK") return <strong>{t("research.paper.version.multiLink")}</strong>;
  return <ProblemText problem={problem} />;
}

function Markdown({ text, ui }: { text: string; ui: string }) {
  const html = useMemo(() => mdWithMath(text, { safe: true }), [text]);
  return <div className="plan-md-body rs-pv-md" data-ui={ui} dangerouslySetInnerHTML={{ __html: html }} />;
}

function FilePanel({ file, outcome, ui }: { file: PaperVersionFile; outcome: TextOutcome; ui: string }) {
  const { t } = useTranslation();
  if (outcome.state === "absent") return <p className="rs-muted rs-pad" data-ui={`${ui}-absent`}>{t("research.paper.version.fileAbsent", { file })}</p>;
  if (outcome.state === "problem")
    return (
      <div className="rs-pad" data-ui="paper-version-problem" data-ui-key={file}>
        <InlineMessage tone="warning" title={t("research.paper.version.fileProblem", { file })}>
          {problemTextOf(t, outcome.problem)}
        </InlineMessage>
      </div>
    );
  return <Markdown text={outcome.text} ui={ui} />;
}

// ---- the outline -------------------------------------------------------------------------------------------------------- //

function OutlinePanel({
  read,
  cardIds,
  argumentIds,
  focus,
  onJump,
}: {
  read: Extract<PaperVersionRead, { ok: true }>;
  cardIds: ReadonlySet<string>;
  argumentIds: ReadonlySet<string>;
  /** An entry to scroll to and mark (asked for from a card's panel in the graph). */
  focus: { entry: string; at: number } | null;
  onJump: (id: string) => void;
}) {
  const { t } = useTranslation();
  const outline = read.outline;
  const file = read.files["outline.md"];
  const uses = useMemo(() => outlineUses(outline, argumentIds), [outline, argumentIds]);
  const unlisted = useMemo(() => unlistedCards(uses, argumentIds), [uses, argumentIds]);
  const paragraphs = read.text?.state === "ok" ? read.text.paragraphs : null;
  const focusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (focus) focusRef.current?.scrollIntoView?.({ block: "center" });
  }, [focus?.at]);
  if (file.state !== "ok") return <FilePanel file="outline.md" outcome={file} ui="paper-version-outline" />;
  if (!outline || outline.entries.length === 0) return <p className="rs-muted rs-pad" data-ui="paper-version-outline-empty">{t("research.paper.version.outline.none")}</p>;
  // the sections in the order the file gives them
  const groups: { key: string; title: string | null; group: string | null; entries: typeof outline.entries }[] = [];
  for (const entry of outline.entries) {
    const key = `${entry.section ?? ""}\u0000${entry.group ?? ""}`;
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.entries.push(entry);
    else groups.push({ key, title: entry.section, group: entry.group, entries: [entry] });
  }
  return (
    <div className="rs-pv-outline" data-ui="paper-version-outline">
      <p className="rs-muted rs-pad" data-ui="paper-version-outline-count" data-cut={outline.truncated ? "true" : undefined}>
        {t(outline.truncated ? "research.paper.version.outline.listedAtLeast" : "research.paper.version.outline.listed", { listed: listedCount(uses, argumentIds), total: argumentIds.size })}
      </p>
      {outline.truncated && <p className="rs-muted rs-pad">{t("research.paper.version.outline.cut", { n: outline.entries.length })}</p>}
      {unlisted.length > 0 && (
        <div className="rs-pv-unlisted rs-pad" data-ui="paper-version-unlisted">
          <span className="rs-pv-field-name">{t(outline.truncated ? "research.paper.version.outline.unlistedMaybe" : "research.paper.version.outline.unlisted", { count: unlisted.length })}</span>
          {unlisted.map((id) => (
            <button key={id} type="button" className="rs-pv-card" data-ui="paper-version-unlisted-card" data-ui-key={id} title={t("research.paper.version.outline.jump")} onClick={() => onJump(id)}>
              {id}
            </button>
          ))}
        </div>
      )}
      {groups.map((g, gi) => (
        <section key={`${g.key}-${gi}`} className="rs-pv-section">
          <h3 className="rs-pv-section-title">
            {g.title ?? t("research.paper.version.outline.noSection")}
            {g.group ? <span className="rs-muted"> · {g.group}</span> : null}
          </h3>
          {g.entries.map((entry) => (
            <article
              key={`${entry.id}-${entry.line}`}
              className={`rs-pv-entry${focus?.entry === entry.id ? " focused" : ""}`}
              data-ui="paper-version-entry"
              data-ui-key={entry.id}
              {...(focus?.entry === entry.id ? { "data-focused": "true", ref: focusRef } : {})}
            >
              <header className="rs-pv-entry-head">
                <code className="rs-pv-entry-id">{entry.id}</code>
                {entry.subsection && <span className="rs-muted">{entry.subsection}</span>}
                {(() => {
                  const w = entryWords(paragraphs, entry.id, entry.fields.find((f) => f.name === "budget")?.value);
                  if (!w) return null;
                  if (w.state === "unwritten")
                    return (
                      <span className="rs-pv-budget unwritten" data-ui="paper-version-budget" data-state="unwritten" title={t("research.paper.version.budget.unwrittenTitle")}>
                        {t("research.paper.version.budget.unwritten")}
                      </span>
                    );
                  if (w.state === "many")
                    return (
                      <span className="rs-pv-budget many" data-ui="paper-version-budget" data-state="many" title={t("research.paper.version.budget.manyTitle")}>
                        {t("research.paper.version.budget.many", { count: w.count, words: w.words.join(" / ") })}
                      </span>
                    );
                  return (
                    <span className={`rs-pv-budget ${w.state}`} data-ui="paper-version-budget" data-state={w.state} title={t("research.paper.version.budget.title", { words: w.words, lo: w.lo, hi: w.hi })}>
                      {w.words} / {w.lo}–{w.hi} {t("research.paper.version.budget.words")}
                      {w.state !== "within" ? ` · ${t(`research.paper.version.budget.${w.state}`)}` : ""}
                    </span>
                  );
                })()}
              </header>
              <div className="rs-pv-cards" data-ui="paper-version-entry-cards">
                <span className="rs-pv-field-name">cards</span>
                {entry.cards.length === 0 ? (
                  <span className="rs-muted">{entry.fields.find((f) => f.name === "cards")?.value ?? "—"}</span>
                ) : (
                  entry.cards.map((card) =>
                    argumentIds.has(card.id) ? (
                      <button key={card.id} type="button" className="rs-pv-card" data-ui="paper-version-card" data-ui-key={card.id} title={t("research.paper.version.outline.jump")} onClick={() => onJump(card.id)}>
                        {card.id}
                        {card.parts.length > 0 ? <span className="rs-muted"> ({card.parts.join(", ")})</span> : null}
                      </button>
                    ) : cardIds.has(card.id) ? (
                      <span key={card.id} className="rs-pv-card" data-ui="paper-version-card-figure" data-ui-key={card.id} title={t("research.paper.version.outline.figureCard")}>
                        {card.id}
                      </span>
                    ) : (
                      <span key={card.id} className="rs-pv-card missing" data-ui="paper-version-card-missing" data-ui-key={card.id} title={t("research.paper.version.outline.notInGraph")}>
                        {card.id} ⚠ {t("research.paper.version.outline.notInGraphShort")}
                      </span>
                    )
                  )
                )}
              </div>
              <dl className="rs-pv-fields">
                {entry.fields
                  .filter((f) => f.name !== "cards")
                  .map((f) => (
                    <div key={f.name} className="rs-pv-field">
                      <dt>{f.name}</dt>
                      <dd className={f.name === "context" && f.value === "?" ? "warn" : undefined}>{f.value}</dd>
                    </div>
                  ))}
              </dl>
              {entry.instructions.length > 0 && (
                <ul className="rs-pv-instructions">
                  {entry.instructions.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              )}
            </article>
          ))}
        </section>
      ))}
    </div>
  );
}

// ---- the referee's report ------------------------------------------------------------------------------------------------ //

function Classification({ referee }: { referee: RefereeClassification }) {
  const { t } = useTranslation();
  if (referee.state === "none") return <p className="rs-muted rs-pad" data-ui="paper-version-referee-none">{t("research.paper.version.referee.none")}</p>;
  if (referee.state === "unparsed")
    return (
      <div className="rs-pad" data-ui="paper-version-referee-unparsed">
        <InlineMessage tone="warning" title={t("research.paper.version.referee.unparsed")}>
          {referee.reason}
        </InlineMessage>
      </div>
    );
  return (
    <div className="rs-pv-classes" data-ui="paper-version-referee-groups">
      {referee.truncated && <p className="rs-muted rs-pad">{t("research.paper.version.referee.cut")}</p>}
      {REFEREE_CLASSES.map((cls) => {
        const group = referee.groups.find((g) => g.class === cls);
        if (!group) return null;
        return (
          <section key={cls} className="rs-pv-class" data-ui="paper-version-referee-group" data-ui-key={cls}>
            <h3 className="rs-pv-class-title">
              ({cls}) {t(`research.paper.version.referee.group.${cls}`)} <Badge tone="neutral">{group.items.length}</Badge>
            </h3>
            <ul>
              {group.items.map((item, i) => (
                <li key={i}>
                  <Markdown text={item} ui="paper-version-referee-item" />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

// ---- the checks -------------------------------------------------------------------------------------------------------- //

function ChecksPanel({ name, version, generation }: { name: string; version: string; generation: number }) {
  const { t } = useTranslation();
  const [result, setResult] = useState<ResearchRead<PaperVersionCheck> | "loading">("loading");
  const [again, setAgain] = useState(0);
  // the generation the shown result was asked at: a later one means the files changed since, and the scripts are NOT run
  // again by themselves (they take time and the user may be reading the result); the result is marked, and "run again" is theirs
  const [ranAt, setRanAt] = useState(generation);
  const generationNow = useRef(generation);
  generationNow.current = generation;
  useEffect(() => {
    const abort = new AbortController();
    setResult("loading");
    setRanAt(generationNow.current);
    void fetchPaperVersionCheck(name, version, abort.signal)
      .then((r) => {
        if (!abort.signal.aborted) setResult(r);
      })
      .catch(() => undefined);
    return () => abort.abort();
  }, [name, version, again]);
  const stale = generation !== ranAt && result !== "loading";
  const rerun = (
    <div className="rs-pad">
      {stale && (
        <p className="rs-muted" role="status" data-ui="paper-version-checks-stale">
          {t("research.paper.version.checks.stale")}
        </p>
      )}
      <Button onClick={() => setAgain((n) => n + 1)} data-ui="paper-version-check-again">
        {t("research.paper.version.checks.again")}
      </Button>
    </div>
  );
  if (result === "loading") return <p className="rs-muted rs-pad" role="status" data-ui="paper-version-checks-loading">{t("research.paper.version.checks.running")}</p>;
  if (!result.ok)
    return (
      <>
        <div className="rs-pad">
          <InlineMessage tone="danger" title={t("research.readFailed")}>
            {t(`research.failure.${result.kind}`, { status: result.status })}
          </InlineMessage>
        </div>
        {rerun}
      </>
    );
  if (!result.data.ok)
    return (
      <>
        <div className="rs-pad" data-ui="paper-version-checks-unavailable">
          <InlineMessage tone="warning" title={t("research.paper.version.checks.unavailable")}>
            {result.data.detail}
          </InlineMessage>
        </div>
        {rerun}
      </>
    );
  return (
    <div className="rs-pv-checks" data-ui="paper-version-checks">
      {result.data.runs.map((run) => (
        <section key={run.command} className="rs-pv-run" data-ui="paper-version-run" data-ui-key={run.command} data-state={run.state}>
          <h3 className="rs-pv-run-title">
            <code>paper {run.command}</code>
            <Badge tone={run.state === "ok" ? "accent" : "neutral"}>{t(`research.paper.version.checks.state.${run.state}`)}</Badge>
          </h3>
          {run.lines.length > 0 && (
            <pre className="rs-file mono rs-pv-lines" data-ui="paper-version-run-lines">
              {run.lines.join("\n")}
            </pre>
          )}
          <p className="rs-muted">{run.note}</p>
        </section>
      ))}
      {rerun}
    </div>
  );
}

// ---- the pane ------------------------------------------------------------------------------------------------------------ //

export function VersionsPane({
  name,
  list,
  chosen,
  generation,
  onChoose,
  read,
  cardIds,
  argumentIds,
  focusEntry,
  onJump,
  finalState,
  onWrite,
  onCalibrate,
}: {
  name: string;
  list: ResearchRead<PaperVersionsResult> | null;
  chosen: string | null;
  /** Goes up each time the server said this Paper's folder changed. */
  generation: number;
  onChoose: (version: string) => void;
  read: ResearchRead<PaperVersionRead> | null;
  cardIds: ReadonlySet<string>;
  /** The ids of the graph's arguments (the cards the canvas shows): the count and the unlisted ones are of these. */
  argumentIds: ReadonlySet<string>;
  /** An outline entry to open (from the graph's panel); `version` says which Version it was asked for. */
  focusEntry: { version: string; entry: string; at: number } | null;
  /** Jump to a card of the graph (the graph view is shown with the card selected). */
  onJump: (id: string) => void;
  /** Whether `final/` is there: `dir` (only the check is offered), `absent`, or not known (no new version is offered). */
  finalState: "dir" | "absent" | "unknown";
  /** The buttons that start a research skill (absent: the host cannot start one). */
  onWrite?: (() => void) | undefined;
  onCalibrate?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const wide = useWide();
  const [tab, setTab] = useState<TabValue>("outline");
  // the PDF chosen among several: forgotten when another Version is shown (reset while rendering, not in an effect)
  const [pdfFile, setPdfFile] = useResetOnChange<string | null, string | null>(chosen, null);
  const shown = read?.ok && read.data.ok && read.data.version === chosen ? read.data : null;
  const effectiveTab: TabValue = wide && tab === "pdf" ? "outline" : tab;
  const firstPdf = shown?.pdfs.find((p) => !p.problem)?.path ?? null;
  useEffect(() => {
    if (pdfFile === null && firstPdf !== null) setPdfFile(firstPdf);
  }, [pdfFile, firstPdf]);
  // the shown row is in view of the fixed-height list (130 Versions, the newest chosen at open: it must not be below the fold)
  const listRef = useRef<HTMLUListElement | null>(null);
  // only when the shown Version changes (or the first time its row exists): an outside change to the list leaves the scroll the user gave it
  const scrolledFor = useRef<string | null>(null);
  useEffect(() => {
    if (chosen === null) scrolledFor.current = null;
    const ul = listRef.current;
    const row = ul?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!ul || !row || scrolledFor.current === chosen) return;
    scrolledFor.current = chosen;
    const top = row.offsetTop - ul.offsetTop;
    if (top < ul.scrollTop) ul.scrollTop = top;
    else if (top + row.offsetHeight > ul.scrollTop + ul.clientHeight) ul.scrollTop = top + row.offsetHeight - ul.clientHeight;
  }, [chosen, list, read]);
  // an entry asked for from the graph: its Version, and the outline tab
  useEffect(() => {
    if (!focusEntry) return;
    if (focusEntry.version !== chosen) onChoose(focusEntry.version);
    setTab("outline");
  }, [focusEntry?.at]);

  if (!list) return <p className="rs-muted rs-pad" data-ui="paper-versions-loading">{t("research.loading")}</p>;
  if (!list.ok)
    return (
      <div className="rs-pad">
        <InlineMessage tone="danger" title={t("research.readFailed")}>
          {t(`research.failure.${list.kind}`, { status: list.status })}
        </InlineMessage>
      </div>
    );
  if (!list.data.ok)
    return (
      <div className="rs-pad" data-ui="paper-versions-gone">
        <InlineMessage tone="warning" title={t(`research.paper.gone.${list.data.status}`)}>
          {list.data.problem ? <ProblemText problem={list.data.problem} /> : list.data.detail}
        </InlineMessage>
      </div>
    );
  const data = list.data;
  // `final` on top (it is the one the author settled on), then the Versions from the newest to the oldest
  const all = [...(data.final ? [data.final] : []), ...[...data.versions].reverse()];
  const summary = all.find((v) => v.name === chosen) ?? null;
  // the page header counts the real `vN` folders; the list also shows a `vN` that is a link or a file (with its problem), so the
  // count line says both
  const folderCount = data.versions.filter((v) => !v.problem).length;
  const oddCount = data.versions.length - folderCount;
  const exactTotal = exactVersionFolders(data);

  const finalNote = finalState === "dir" ? t("research.paper.version.finalOnlyCheck") : finalState === "unknown" ? t("research.paper.version.finalUnknown") : null;
  const buttons = (
    <div className="rs-pv-actions" data-ui="paper-version-actions">
      {finalState === "absent" && onWrite && (
        <Button onClick={onWrite} data-ui="paper-version-write" title={t("research.paper.version.writeHint")}>
          {t("research.paper.version.write")}
        </Button>
      )}
      {finalState === "absent" && onCalibrate && (
        <Button onClick={onCalibrate} data-ui="paper-version-calibrate" title={t("research.paper.version.calibrateHint")}>
          {t("research.paper.version.calibrate")}
        </Button>
      )}
      <Button onClick={() => setTab("checks")} data-ui="paper-version-check" aria-pressed={effectiveTab === "checks"} disabled={summary === null}>
        {t("research.paper.version.check")}
      </Button>
    </div>
  );

  const pdfs = shown?.pdfs ?? summary?.pdfs ?? [];
  const usable = pdfs.filter((p) => !p.problem);
  // the PDF shown is remembered by its path: while it is not there (deleted, being rebuilt) the choice is KEPT and the pane says so,
  // instead of switching to another PDF and back (which would lose the page and the zoom); the first one found is the choice
  // until the user picks another
  const pdfsKnown = shown !== null;
  const activePdf = pdfFile ?? firstPdf;
  const activeGone = pdfFile !== null && pdfsKnown && !usable.some((p) => p.path === pdfFile);
  const pdfPane =
    shown === null ? (
      <p className="rs-muted rs-pad">{t("research.loading")}</p>
    ) : (
      <div className="rs-pv-pdfpane" data-ui="paper-version-pdfpane">
        {(usable.length > 1 || (activeGone && usable.length > 0)) && (
          <div className="rs-pv-pdfchoose">
            <Select
              data-ui="paper-version-pdf-file"
              aria-label={t("research.paper.version.pdfFile")}
              value={activePdf ?? ""}
              options={[...(activeGone && activePdf ? [{ value: activePdf, label: activePdf }] : []), ...usable.map((p) => ({ value: p.path, label: p.path }))]}
              onChange={(value) => setPdfFile(value)}
            />
          </div>
        )}
        {pdfs.filter((p) => p.problem).map((p) => (
          <div className="rs-pad" key={p.path} data-ui="paper-version-pdf-problem">
            <InlineMessage tone="warning" title={t("research.paper.version.pdfProblemTitle", { file: p.path })}>
              {p.problem ? problemTextOf(t, p.problem) : null}
            </InlineMessage>
          </div>
        ))}
        {activePdf !== null && chosen !== null ? (
          <VersionPdfViewer paper={name} version={chosen} file={activePdf} generation={generation} gone={activeGone} />
        ) : (
          <p className="rs-muted rs-pad" data-ui="paper-version-no-pdf">
            {shown?.unlisted !== undefined ? t("research.paper.version.pdfUnknown", { code: shown.unlisted }) : shown?.truncated ? t("research.paper.version.pdfMaybe") : t("research.paper.version.noPdf")}
          </p>
        )}
      </div>
    );

  const items = [
    ...(wide ? [] : [{ value: "pdf" as const, label: t("research.paper.version.tab.pdf") }]),
    { value: "outline" as const, label: t("research.paper.version.tab.outline") },
    { value: "outlineReport" as const, label: t("research.paper.version.tab.outlineReport") },
    { value: "report" as const, label: t("research.paper.version.tab.report") },
    { value: "calibration" as const, label: t("research.paper.version.tab.calibration") },
    { value: "review" as const, label: t("research.paper.version.tab.review") },
    { value: "referee" as const, label: t("research.paper.version.tab.referee") },
    { value: "checks" as const, label: t("research.paper.version.tab.checks") },
  ];

  const panel = (() => {
    if (summary === null) return null;
    if (read === null || (read.ok && read.data.ok && read.data.version !== chosen)) return <p className="rs-muted rs-pad">{t("research.loading")}</p>;
    if (!read.ok)
      return (
        <div className="rs-pad">
          <InlineMessage tone="danger" title={t("research.readFailed")}>
            {t(`research.failure.${read.kind}`, { status: read.status })}
          </InlineMessage>
        </div>
      );
    if (!read.data.ok)
      return (
        <div className="rs-pad" data-ui="paper-version-gone">
          <InlineMessage tone="warning" title={t("research.paper.version.cannotRead")}>
            {read.data.problem ? <ProblemText problem={read.data.problem} /> : read.data.detail}
          </InlineMessage>
        </div>
      );
    const v = read.data;
    if (v.problem)
      return (
        <div className="rs-pad" data-ui="paper-version-folder-problem">
          <InlineMessage tone="warning" title={t("research.paper.version.folderProblem", { version: v.version })}>
            <ProblemText problem={v.problem} />
          </InlineMessage>
        </div>
      );
    switch (effectiveTab) {
      case "pdf":
        return pdfPane;
      case "outline":
        return <OutlinePanel read={v} cardIds={cardIds} argumentIds={argumentIds} focus={focusEntry && focusEntry.version === v.version ? focusEntry : null} onJump={onJump} />;
      case "referee":
        return (
          <>
            {v.referee && <Classification referee={v.referee} />}
            <FilePanel file="REFEREE.md" outcome={v.files["REFEREE.md"]} ui="paper-version-referee" />
          </>
        );
      case "checks":
        return chosen === null ? null : <ChecksPanel name={name} version={chosen} generation={generation} />;
      default:
        return <FilePanel file={FILE_OF[effectiveTab]} outcome={v.files[FILE_OF[effectiveTab]]} ui={`paper-version-${effectiveTab}`} />;
    }
  })();

  return (
    <div className="rs-pv" data-ui="paper-versions" data-wide={wide ? "true" : "false"}>
      <div className="rs-pv-top">
        <div className="rs-pv-listwrap">
          {all.length === 0 ? (
            <p className="rs-muted rs-pad" data-ui="paper-versions-empty">
              {data.unlisted !== undefined
                ? t("research.paper.version.unlisted", { code: data.unlisted })
                : data.truncated
                  ? t("research.paper.version.noneSeen")
                  : t("research.paper.version.none")}
            </p>
          ) : (
            <ul ref={listRef} className="rs-pv-list" data-ui="paper-version-list" aria-label={t("research.paper.version.list")}>
              {all.map((v) => (
                <VersionRow key={v.name} summary={v} on={v.name === chosen} onChoose={onChoose} {...(v.name === chosen && shown ? { metrics: <RowMetrics read={shown} /> } : {})} />
              ))}
            </ul>
          )}
          {all.length > 0 && (
            <p className="rs-muted rs-pad" data-ui="paper-versions-count">
              {exactTotal !== null
                ? t("research.paper.version.count", { count: exactTotal })
                : t(data.olderOmitted !== undefined || data.truncated ? "research.paper.version.countAtLeast" : "research.paper.version.count", { count: folderCount + (data.olderOmitted ?? 0) })}
              {oddCount > 0 ? ` ${t("research.paper.version.countOdd", { count: oddCount })}` : ""}
            </p>
          )}
          {data.olderOmitted !== undefined && (
            <p className="rs-muted rs-pad" data-ui="paper-versions-older-omitted">
              {t("research.paper.version.olderOmitted", { shown: data.versions.length, count: data.olderOmitted })}
            </p>
          )}
          {data.truncated && <p className="rs-muted rs-pad" data-ui="paper-versions-truncated">{t("research.paper.version.truncated")}</p>}
          {data.unlisted !== undefined && all.length > 0 && <p className="rs-muted rs-pad">{t("research.paper.version.unlisted", { code: data.unlisted })}</p>}
        </div>
        <div className="rs-pv-side">
          {buttons}
          {finalNote && <p className="rs-muted" data-ui="paper-version-final-note">{finalNote}</p>}
        </div>
      </div>
      {summary !== null && (
        <div className={`rs-pv-body${wide ? " wide" : ""}`} data-ui="paper-version-body" data-ui-key={summary.name}>
          {wide && <div className="rs-pv-left">{pdfPane}</div>}
          <div className="rs-pv-right">
            <Tabs ariaLabel={t("research.paper.version.tabs", { version: summary.name })} items={items} value={effectiveTab} onValueChange={setTab} className="rs-pv-tabs" panelClassName="rs-pv-panel">
              {panel}
            </Tabs>
          </div>
        </div>
      )}
    </div>
  );
}
