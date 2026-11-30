import {
  classifyPaperSource,
  type PaperCheckResult,
  type PaperListEntry,
  type PaperListResult,
  type PaperReadResult,
  type ProposalEntry,
  type ReadProblem,
  ReadProblemKindSchema,
  type SharedArgument,
  type SharedArgumentFile,
  type SharedArgumentRank,
  sharedArgumentProblems,
} from "@argelanderspace/contracts";
import type { TFunction } from "i18next";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { fetchLibraryGraph } from "../api/argument-library";
import { fetchPaper, fetchPaperCheck, fetchPapers, putPaperArgument } from "../api/papers";
import type { ResearchRead } from "../api/research";
import { onPapersChanged } from "../api/ws";
import { type ArgumentCanvasStash, ArgumentGraphCanvas } from "../argument/ArgumentGraphCanvas";
import { useWorkspace } from "../argelander/workspace";
import { launchLabel } from "../copilot/skill-launch";
import { Badge, Button, InlineMessage, Tabs } from "../ui";
import { Md, ProblemText } from "./RoundPanels";

// ---- reading ------------------------------------------------------------------------------------------------ //

type PaperRead = ResearchRead<PaperReadResult>;

/** The Papers list: once, and again when `papers/` changed (an external agent, or this page's own save) or the connection came back. */
export function usePaperList() {
  const [list, setList] = useState<ResearchRead<PaperListResult> | null>(null);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const mine = ++seq.current;
    const read = await fetchPapers();
    if (mine === seq.current) setList(read);
  }, []);
  useEffect(() => {
    void load();
    return onPapersChanged(
      () => void load(),
      () => void load()
    );
  }, [load]);
  return list;
}

/** One Paper, read again when the server says its folder changed. The last answer stays on screen while a new read is under way. */
function usePaperRead(name: string) {
  const [read, setRead] = useState<PaperRead | null>(null);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const mine = ++seq.current;
    const next = await fetchPaper(name);
    if (mine === seq.current) setRead(next);
  }, [name]);
  useEffect(() => {
    seq.current++;
    setRead(null);
    void load();
    return onPapersChanged(
      (names) => {
        if (names.length === 0 || names.includes(name)) void load();
      },
      () => void load()
    );
  }, [name, load]);
  return { read, reload: load };
}

// ---- the left list ----------------------------------------------------------------------------------------- //

export function PaperNav({ list, selected, onChoose }: { list: ResearchRead<PaperListResult> | null; selected: string | null; onChoose: (name: string) => void }) {
  const { t } = useTranslation();
  if (!list) return <p className="rs-muted rs-pad">{t("research.loading")}</p>;
  if (!list.ok)
    return (
      <div className="rs-pad">
        <InlineMessage tone="danger" title={t("research.readFailed")}>
          {t(`research.failure.${list.kind}`, { status: list.status })}
        </InlineMessage>
      </div>
    );
  const { folder, folderProblem, papers, unread, total, totalIsLowerBound } = list.data;
  if (folderProblem)
    return (
      <div className="rs-pad" data-ui="paper-problem" data-ui-key="folder">
        <InlineMessage tone="danger" title={t("research.paper.folderProblem")}>
          <ProblemText problem={folderProblem} />
        </InlineMessage>
      </div>
    );
  if (folder === "absent") return <p className="rs-muted rs-pad">{t("research.paper.list.absent")}</p>;
  if (papers.length === 0) return <p className="rs-muted rs-pad">{t("research.paper.list.empty")}</p>;
  return (
    <>
      <ul className="rs-list-nav" data-ui="paper-list">
        {papers.map((p) => (
          <PaperRow key={p.name} entry={p} on={selected === p.name} onChoose={onChoose} />
        ))}
      </ul>
      {unread > 0 && <p className="rs-muted rs-pad">{t("research.paper.list.unread", { n: unread, total })}</p>}
      {totalIsLowerBound && <p className="rs-muted rs-pad">{t("research.paper.list.atLeast")}</p>}
    </>
  );
}


/** The category word of a file that cannot be taken, in the page's language (a category this build does not know is shown as the server wrote it). */
function kindWord(t: TFunction, kind: string): string {
  const parsed = ReadProblemKindSchema.safeParse(kind);
  return parsed.success ? t(`research.problemShort.${parsed.data}`) : kind;
}

function PaperRow({ entry, on, onChoose }: { entry: PaperListEntry; on: boolean; onChoose: (name: string) => void }) {
  const { t } = useTranslation();
  return (
    <li>
      <button type="button" className={`rs-proposal${on ? " on" : ""}`} aria-current={on ? "true" : undefined} data-ui="paper-row" data-ui-key={entry.name} onClick={() => onChoose(entry.name)}>
        <span className="rs-proposal-name">{entry.name}</span>
        <span className="rs-proposal-line">
          {entry.problem ? <span className="rs-proposal-problem">{t(`research.problem.${entry.problem.kind}`)}</span> : <span className={`rs-standing${entry.argument === "present" || entry.argument === "absent" ? "" : " rs-standing-unknown"}`}>{entry.argument === "present" ? t("research.paper.graph.present") : entry.argument === "absent" ? t("research.paper.graph.absent") : kindWord(t, entry.argument)}</span>}
          {!entry.problem && entry.versions > 0 && <span>{t("research.paper.versionsN", { count: entry.versions })}</span>}
          {!entry.problem && entry.final && <span>{t("research.paper.final")}</span>}
        </span>
        {entry.lookalikes && <span className="rs-proposal-problem">{t("research.paper.lookalike", { names: entry.lookalikes.join(", ") })}</span>}
      </button>
    </li>
  );
}

// ---- the page ------------------------------------------------------------------------------------------------- //

type Tab = "card" | "checks" | "md";
type Draft = { rank: SharedArgumentRank | ""; sentence: string; reader: string };

const draftOf = (a: SharedArgument): Draft => ({ rank: a.rank ?? "", sentence: a.sentence ?? "", reader: a.reader ?? "" });
const sameDraft = (a: Draft, b: Draft) => a.rank === b.rank && a.sentence === b.sentence && a.reader === b.reader;

/** The file with the Ends' drafts applied (the main swap is part of it): the whole file one save writes. */
function applyDrafts(file: SharedArgumentFile, drafts: Record<string, Draft>, demote: ReadonlySet<string>): SharedArgumentFile {
  return {
    ...file,
    arguments: file.arguments.map((a) => {
      const d = drafts[a.id];
      if (!d && !demote.has(a.id)) return a;
      const next: SharedArgument = { ...a };
      const rank = demote.has(a.id) ? "secondary" : d?.rank;
      if (d) {
        if (d.sentence !== "" || a.sentence !== undefined) next.sentence = d.sentence;
        if (d.reader !== "" || a.reader !== undefined) next.reader = d.reader;
      }
      if (rank) next.rank = rank as SharedArgumentRank;
      else delete next.rank;
      return next;
    }),
  };
}

export function PaperView({
  name,
  proposals,
  onOpenFile,
  onOpenJudgement,
}: {
  name: string;
  /** The proposals as the list read them (null: not read): a judgement is a link only where its round is known. */
  proposals: readonly ProposalEntry[] | null;
  onOpenFile: (path: string) => void;
  onOpenJudgement: (proposal: string, round: number, card: string) => void;
}) {
  const { t } = useTranslation();
  const ws = useWorkspace();
  const { read, reload } = usePaperRead(name);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("card");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [conflict, setConflict] = useState<{ current: SharedArgumentFile | null } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const stash = useRef<ArgumentCanvasStash>({}).current;

  // a different Paper: nothing of the last one is carried over (its drafts and selection are its own)
  useEffect(() => {
    setSelectedId(null);
    setDrafts({});
    setConflict(null);
    setSaveError(null);
    setTab("card");
  }, [name]);

  const body = read?.ok && read.data.ok && read.data.name === name ? read.data : null;
  const argument = body?.argument.state === "ok" ? body.argument : null;
  const file = (argument?.file ?? null) as SharedArgumentFile | null;
  const fingerprint = argument?.fingerprint ?? null;

  // the checks: for the file as it is now; a file that changed makes the last result stale and it is asked again
  const [check, setCheck] = useState<{ fingerprint: string; result: ResearchRead<PaperCheckResult> } | null>(null);
  const [checking, setChecking] = useState(false);
  const checkSeq = useRef(0);
  const runCheck = useCallback(async () => {
    if (!fingerprint) return;
    const mine = ++checkSeq.current;
    setChecking(true);
    const result = await fetchPaperCheck(name);
    if (mine !== checkSeq.current) return;
    setChecking(false);
    setCheck({ fingerprint: result.ok && result.data.ok ? result.data.fingerprint : fingerprint, result });
  }, [name, fingerprint]);
  useEffect(() => {
    checkSeq.current++;
    setCheck(null);
    setChecking(false);
    if (fingerprint) void runCheck();
  }, [fingerprint, runCheck]);

  // library cards a Ground may name (only those the library lists are links)
  const [libraryIds, setLibraryIds] = useState<ReadonlySet<string> | null>(null);
  useEffect(() => {
    let live = true;
    void fetchLibraryGraph().then((r) => {
      if (live) setLibraryIds(r.ok && r.data.state === "ok" ? new Set(r.data.cards.map((c) => c.id)) : null);
    });
    return () => {
      live = false;
    };
  }, [fingerprint]);

  const ids = useMemo(() => new Set(file ? [...file.arguments.map((a) => a.id), ...file.figures.map((f) => f.id)] : []), [file]);
  const selected = file?.arguments.find((a) => a.id === selectedId) ?? null;
  useEffect(() => {
    if (selectedId && file && !ids.has(selectedId)) setSelectedId(null);
  }, [selectedId, file, ids]);

  const findings = useMemo(() => {
    const out = new Map<string, number>();
    const current = check && check.fingerprint === fingerprint && check.result.ok && check.result.data.ok ? check.result.data : null;
    if (!current) return out;
    for (const line of [...current.errors, ...current.faults]) for (const m of line.matchAll(/argument "([^"]+)"/g)) out.set(m[1] as string, (out.get(m[1] as string) ?? 0) + 1);
    return out;
  }, [check, fingerprint]);
  const draftedIds = useMemo(() => new Set(Object.entries(drafts).filter(([id, d]) => { const a = file?.arguments.find((x) => x.id === id); return a ? !sameDraft(d, draftOf(a)) : false; }).map(([id]) => id)), [drafts, file]);
  const marks = useMemo(() => ({ findings, drafts: draftedIds }), [findings, draftedIds]);

  const ends = file?.arguments.filter((a) => a.kind === "end") ?? [];
  const rankOf = (a: SharedArgument): SharedArgumentRank | "" => (drafts[a.id] ? drafts[a.id]?.rank : a.rank) ?? "";
  const mains = ends.filter((a) => rankOf(a) === "main");

  const save = async () => {
    if (!file || !fingerprint || !selected) return;
    const d = drafts[selected.id];
    if (!d) return;
    // making this End the main makes the current main secondary in the same file: moving the main is one whole-file save
    const demote = new Set<string>();
    if (d.rank === "main") for (const e of ends) if (e.id !== selected.id && rankOf(e) === "main") demote.add(e.id);
    const next = applyDrafts(file, { [selected.id]: d }, demote);
    const problems = sharedArgumentProblems(next);
    if (problems.length > 0) {
      setSaveError(problems.slice(0, 3).map((p) => `${p.path || t("research.paper.theFile")} ${p.message}`).join("; "));
      return;
    }
    setSaving(true);
    setSaveError(null);
    const outcome = await putPaperArgument(name, next, fingerprint);
    setSaving(false);
    if (outcome.kind === "ok") {
      setDrafts((all) => {
        const rest = { ...all };
        delete rest[selected.id];
        return rest;
      });
      setConflict(null);
      await reload();
    } else if (outcome.kind === "conflict") {
      setConflict({ current: outcome.current });
      await reload();
    } else if (outcome.kind === "invalid") setSaveError(outcome.problems.slice(0, 3).map((p) => `${p.path || t("research.paper.theFile")} ${p.message}`).join("; "));
    else if (outcome.kind === "refused") setSaveError(t("research.paper.save.refused"));
    else setSaveError(outcome.unreachable ? t("research.paper.save.unreachable") : t("research.paper.save.error"));
  };

  const startSkill = () => ws.startSkill?.("build-paper-argument", [{ kind: "paper", id: name, label: launchLabel(file?.paper.title ?? name) }]);

  if (!read) return <p className="rs-muted rs-pad">{t("research.loading")}</p>;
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
      <div className="rs-pad" data-ui="paper-problem" data-ui-key={read.data.status}>
        <InlineMessage tone="warning" title={t(`research.paper.gone.${read.data.status}`)}>
          {read.data.problem ? <ProblemText problem={read.data.problem} /> : null}
        </InlineMessage>
      </div>
    );
  const data = read.data;
  const chip = (() => {
    const fresh = check && check.fingerprint === fingerprint;
    if (!argument) return null;
    if (checking || !fresh) return { tone: "neutral" as const, text: t("research.paper.check.running") };
    if (!check.result.ok || !check.result.data.ok) return { tone: "warning" as const, text: t("research.paper.check.notRun") };
    const r = check.result.data;
    if (r.state === "pass") return { tone: "accent" as const, text: r.faults.length > 0 ? t("research.paper.check.passFaults", { count: r.faults.length }) : t("research.paper.check.pass") };
    if (r.state === "errors") return { tone: "danger" as const, text: t("research.paper.check.errors", { count: r.errors.length }) };
    return { tone: "warning" as const, text: t("research.paper.check.incomplete") };
  })();

  return (
    <div className="rs-paper" data-ui="paper-view" data-ui-key={name}>
      <header className="rs-header">
        <div className="rs-header-line">
          <h1 className="rs-title">{name}</h1>
          {file && <span className="rs-muted">{file.paper.title}</span>}
          {file && <Badge tone="neutral">{t("research.paper.counts", { cards: file.arguments.length, edges: file.edges.length })}</Badge>}
          {data.versions.length > 0 && <Badge tone="neutral">{t("research.paper.versionsN", { count: data.versions.length })}</Badge>}
          {data.final.state === "dir" && <Badge tone="neutral">{t("research.paper.final")}</Badge>}
          {chip && (
            <span className={`rs-chip rs-chip-${chip.tone}`} role="status" data-ui="paper-check-chip" data-ui-key={chip.tone}>
              {chip.text}
            </span>
          )}
          <span className="rs-spacer" />
          <Button onClick={() => void runCheck()} disabled={!argument || checking} data-ui="paper-check-run">
            {t("research.paper.check.run")}
          </Button>
          {ws.startSkill && (
            <Button onClick={startSkill} data-ui="paper-start-skill" title={t("research.paper.skillHint")}>
              {t("research.paper.startSkill")}
            </Button>
          )}
        </div>
      </header>
      <div className="rs-round">
        <div className="rs-center">
          {body && body.argument.state === "absent" && (
            <p className="rs-muted rs-pad" data-ui="paper-no-graph">
              {t("research.paper.noGraph")}
            </p>
          )}
          {body && body.argument.state === "problem" && (
            <div className="rs-pad" data-ui="paper-problem" data-ui-key="argument">
              <InlineMessage tone="danger" title={t("research.paper.argumentProblem")}>
                <ProblemText problem={body.argument.problem} />
                <p className="rs-muted">{t("research.paper.notRepaired")}</p>
              </InlineMessage>
            </div>
          )}
          {file && (
            <div className="rs-paper-canvas" data-ui="paper-canvas">
              <ArgumentGraphCanvas file={file} marks={marks} selectedId={selectedId} onSelect={(id) => { setSelectedId(id); if (id) setTab("card"); }} stash={stash} sceneKey={`paper:${name}`} />
            </div>
          )}
        </div>
        <aside className="rs-right" aria-label={t("research.right.label")} data-ui="paper-right">
          <Tabs<Tab>
            ariaLabel={t("research.right.label")}
            value={tab}
            onValueChange={setTab}
            items={[
              { value: "card", label: t("research.tabs.card") },
              { value: "checks", label: t("research.tabs.checks") },
              { value: "md", label: t("research.paper.tabMd") },
            ]}
            panelClassName="rs-right-panel"
          >
            {tab === "card" &&
              (selected && file ? (
                <CardPanel
                  card={selected}
                  file={file}
                  ids={ids}
                  draft={drafts[selected.id] ?? draftOf(selected)}
                  stored={draftOf(selected)}
                  mains={mains}
                  otherMains={ends.filter((e) => e.id !== selected.id && rankOf(e) === "main")}
                  conflict={conflict}
                  saving={saving}
                  saveError={saveError}
                  onDraft={(d) => setDrafts((all) => ({ ...all, [selected.id]: d }))}
                  onDiscard={() => {
                    setDrafts((all) => {
                      const rest = { ...all };
                      delete rest[selected.id];
                      return rest;
                    });
                    setConflict(null);
                    setSaveError(null);
                  }}
                  onSave={() => void save()}
                  onSelect={setSelectedId}
                  onOpenFile={onOpenFile}
                  onOpenJudgement={onOpenJudgement}
                  proposals={proposals}
                  libraryIds={libraryIds}
                  onOpenLibrary={(key, card) => ws.openArgumentLibrary?.(key, card)}
                  canOpenLibrary={!!ws.openArgumentLibrary}
                />
              ) : (
                <p className="rs-muted rs-pad">{file ? t("research.paper.pickCard") : t("research.noCards")}</p>
              ))}
            {tab === "checks" && <PaperChecks check={check && check.fingerprint === fingerprint ? check.result : null} checking={checking} hasGraph={!!argument} onSelect={(id) => { setSelectedId(id); setTab("card"); }} ids={ids} onReload={() => void runCheck()} />}
            {tab === "md" && <PaperMd md={data.paperMd} />}
          </Tabs>
        </aside>
      </div>
    </div>
  );
}

// ---- a card ----------------------------------------------------------------------------------------------------- //

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rs-field">
      <div className="rs-field-label">{label}</div>
      {children}
    </div>
  );
}

/**
 * A source as the four forms it can name: a judgement (the round's card in the research page), a project file (the file
 * route, which only opens what this Paper's graph names), a card of the argument library (the library page's card) or a card
 * of this graph (selected). It is a link only where it resolves; otherwise it is text, never a dead link.
 */
function SourceRef({
  text,
  ids,
  proposals,
  libraryIds,
  canOpenLibrary,
  onSelect,
  onOpenFile,
  onOpenJudgement,
  onOpenLibrary,
}: {
  text: string;
  ids: ReadonlySet<string>;
  proposals: readonly ProposalEntry[] | null;
  libraryIds: ReadonlySet<string> | null;
  canOpenLibrary: boolean;
  onSelect: (id: string) => void;
  onOpenFile: (path: string) => void;
  onOpenJudgement: (proposal: string, round: number, card: string) => void;
  onOpenLibrary: (key: string, card: string) => void;
}) {
  const { t } = useTranslation();
  const ref = classifyPaperSource(text, ids);
  const plain = <span className="rs-source-text mono">{text}</span>;
  if (ref.type === "node")
    return (
      <button type="button" className="rs-path mono" data-ui="paper-source" data-ui-key="node" title={t("research.paper.source.node")} onClick={() => onSelect(ref.ref)}>
        {text}
      </button>
    );
  if (ref.type === "judgement") {
    const known = proposals?.find((p) => p.name === ref.name)?.rounds.some((r) => r.round === ref.round) ?? false;
    return known ? (
      <button type="button" className="rs-path mono" data-ui="paper-source" data-ui-key="judgement" title={t("research.paper.source.judgement")} onClick={() => onOpenJudgement(ref.name, ref.round, ref.id)}>
        {text}
      </button>
    ) : (
      plain
    );
  }
  if (ref.type === "library")
    return canOpenLibrary && libraryIds?.has(ref.ref) ? (
      <button type="button" className="rs-path mono" data-ui="paper-source" data-ui-key="library" title={t("research.paper.source.library")} onClick={() => onOpenLibrary(ref.paper, ref.card)}>
        {text}
      </button>
    ) : (
      plain
    );
  // a file: only a plain Project-relative path is offered; the server still decides (a path the graph names but the Project does not hold says so in the dialog)
  const slashed = text.trim().replace(/\\/g, "/");
  const openable = slashed !== "" && !slashed.startsWith("/") && !/^[A-Za-z]:/.test(slashed) && !slashed.split("/").some((part) => part === ".." || part.startsWith(".")) && !/\s/.test(slashed) && /[/.]/.test(slashed);
  return openable ? (
    <button type="button" className="rs-path mono" data-ui="paper-source" data-ui-key="file" title={t("research.paper.source.file")} onClick={() => onOpenFile(slashed)}>
      {text}
    </button>
  ) : (
    plain
  );
}

function CardPanel(props: {
  card: SharedArgument;
  file: SharedArgumentFile;
  ids: ReadonlySet<string>;
  draft: Draft;
  stored: Draft;
  mains: SharedArgument[];
  otherMains: SharedArgument[];
  conflict: { current: SharedArgumentFile | null } | null;
  saving: boolean;
  saveError: string | null;
  onDraft: (d: Draft) => void;
  onDiscard: () => void;
  onSave: () => void;
  onSelect: (id: string) => void;
  onOpenFile: (path: string) => void;
  onOpenJudgement: (proposal: string, round: number, card: string) => void;
  proposals: readonly ProposalEntry[] | null;
  libraryIds: ReadonlySet<string> | null;
  canOpenLibrary: boolean;
  onOpenLibrary: (key: string, card: string) => void;
}) {
  const { t } = useTranslation();
  const { card, draft, stored } = props;
  const src = (text: string) => <SourceRef text={text} ids={props.ids} proposals={props.proposals} libraryIds={props.libraryIds} canOpenLibrary={props.canOpenLibrary} onSelect={props.onSelect} onOpenFile={props.onOpenFile} onOpenJudgement={props.onOpenJudgement} onOpenLibrary={props.onOpenLibrary} />;
  const dirty = !sameDraft(draft, stored);
  const isEnd = card.kind === "end";
  // exactly one main: the hint is immediate, from the Ends as they would be saved
  const willDemote = isEnd && draft.rank === "main" ? props.otherMains : [];
  const noMain = isEnd && draft.rank !== "main" && props.mains.length === 0;
  const text = (label: string, value: string) => (value.trim() === "" ? null : <Field label={label}><Md text={value} /></Field>);
  const currentCard = props.conflict?.current?.arguments.find((a) => a.id === card.id);
  return (
    <div className="rs-card" data-ui="paper-card" data-ui-key={card.id}>
      <div className="rs-pad">
        <h3 className="rs-card-title">{card.title}</h3>
        <p className="rs-muted mono">{card.id} · {t(`argument.view.kind.${card.kind}`)}</p>
        {text(t("research.paper.field.claim"), card.claim)}
        <Field label={t("research.paper.field.grounds")}>
          <ul className="rs-grounds">
            {card.grounds.map((g, i) => (
              <li key={`${i}-${g.text.slice(0, 24)}`}>
                <Md text={g.text} />
                {g.source ? <div className="rs-source">{src(g.source)}</div> : null}
              </li>
            ))}
          </ul>
        </Field>
        {text(t("research.paper.field.warrant"), card.warrant)}
        {text(t("research.paper.field.backing"), card.backing)}
        {text(t("research.paper.field.qualifier"), card.qualifier)}
        {text(t("research.paper.field.rebuttal"), card.rebuttal)}
        {card.sources.length > 0 && (
          <Field label={t("research.paper.field.sources")}>
            <ul className="rs-sources">
              {card.sources.map((s) => (
                <li key={s}>{src(s)}</li>
              ))}
            </ul>
          </Field>
        )}
        {card.cites.length > 0 && (
          <Field label={t("research.paper.field.cites")}>
            <span className="mono">{card.cites.join(", ")}</span>
          </Field>
        )}
        {isEnd && (
          <section className="rs-end-edit" data-ui="paper-end-edit">
            <h4 className="rs-end-title">{t("research.paper.end.title")}</h4>
            <label className="rs-field-label" htmlFor={`rank-${card.id}`}>
              {t("research.paper.end.rank")}
            </label>
            <select id={`rank-${card.id}`} className="rs-input" data-ui="paper-end-rank" value={draft.rank} onChange={(e) => props.onDraft({ ...draft, rank: e.target.value as Draft["rank"] })}>
              {draft.rank === "" && <option value="">—</option>}
              {(["main", "secondary", "side"] as const).map((r) => (
                <option key={r} value={r}>
                  {t(`research.paper.end.rankName.${r}`)}
                </option>
              ))}
            </select>
            {willDemote.length > 0 && (
              <p className="rs-hint" role="status" data-ui="paper-main-swap">
                {t("research.paper.end.swap", { other: willDemote.map((e) => e.id).join(", ") })}
              </p>
            )}
            {noMain && (
              <p className="rs-hint rs-hint-danger" role="alert" data-ui="paper-main-none">
                {t("research.paper.end.noMain")}
              </p>
            )}
            <label className="rs-field-label" htmlFor={`sentence-${card.id}`}>
              {t("research.paper.end.sentence")}
            </label>
            <textarea id={`sentence-${card.id}`} className="rs-input area" rows={3} data-ui="paper-end-sentence" value={draft.sentence} onChange={(e) => props.onDraft({ ...draft, sentence: e.target.value })} />
            <label className="rs-field-label" htmlFor={`reader-${card.id}`}>
              {t("research.paper.end.reader")}
            </label>
            <textarea id={`reader-${card.id}`} className="rs-input area" rows={2} data-ui="paper-end-reader" value={draft.reader} onChange={(e) => props.onDraft({ ...draft, reader: e.target.value })} />
            {props.conflict && (
              <InlineMessage tone="warning" title={t("research.paper.conflict.title")}>
                <span data-ui="paper-conflict">{t("research.paper.conflict.body")}</span>
                {currentCard && (
                  <ul className="rs-conflict-now">
                    <li>{t("research.paper.end.rank")}: <span className="mono">{currentCard.rank ?? "—"}</span></li>
                    <li>{t("research.paper.end.sentence")}: <span className="mono">{currentCard.sentence ?? "—"}</span></li>
                    <li>{t("research.paper.end.reader")}: <span className="mono">{currentCard.reader ?? "—"}</span></li>
                  </ul>
                )}
              </InlineMessage>
            )}
            {props.saveError && (
              <InlineMessage tone="danger" title={t("research.paper.save.failed")}>
                <span data-ui="paper-save-error">{props.saveError}</span>
              </InlineMessage>
            )}
            <div className="rs-end-actions">
              <Button variant="primary" onClick={props.onSave} disabled={!dirty || props.saving || noMain} data-ui="paper-end-save">
                {t("research.paper.save.save")}
              </Button>
              <Button onClick={props.onDiscard} disabled={!dirty && !props.conflict} data-ui="paper-end-discard">
                {t("research.paper.save.discard")}
              </Button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

// ---- the checks and paper.md -------------------------------------------------------------------------------- //

function PaperChecks({ check, checking, hasGraph, ids, onSelect, onReload }: { check: ResearchRead<PaperCheckResult> | null; checking: boolean; hasGraph: boolean; ids: ReadonlySet<string>; onSelect: (id: string) => void; onReload: () => void }) {
  const { t } = useTranslation();
  if (!hasGraph) return <p className="rs-muted rs-pad">{t("research.paper.check.noGraph")}</p>;
  if (!check) return <p className="rs-muted rs-pad">{checking ? t("research.paper.check.running") : t("research.loading")}</p>;
  if (!check.ok)
    return (
      <div className="rs-pad">
        <InlineMessage tone="danger" title={t("research.readFailed")}>
          {t(`research.failure.${check.kind}`, { status: check.status })}
        </InlineMessage>
      </div>
    );
  const r = check.data;
  if (!r.ok)
    return (
      <div className="rs-pad" data-ui="paper-check" data-ui-key="not-run">
        <InlineMessage tone="warning" title={t("research.paper.check.notRun")}>
          {r.status === "unavailable" ? t("research.paper.check.unavailable") : r.problem ? <ProblemText problem={r.problem as ReadProblem} /> : t("research.paper.check.notRunWhy")}
        </InlineMessage>
        <Button onClick={onReload}>{t("research.paper.check.run")}</Button>
      </div>
    );
  const line = (l: string) => {
    const m = /argument "([^"]+)"/.exec(l);
    const id = m?.[1];
    return id && ids.has(id) ? (
      <button type="button" className="rs-line-link mono" onClick={() => onSelect(id)}>
        {l}
      </button>
    ) : (
      <span className="mono">{l}</span>
    );
  };
  return (
    <div className="rs-pad" data-ui="paper-check" data-ui-key={r.state}>
      {r.graphRules !== "ran" && (
        <InlineMessage tone="warning" title={t("research.paper.check.graphRulesNot")}>
          {r.graphRules === "partial" ? t("research.paper.check.partial", { blocker: r.blocker ?? "" }) : t("research.paper.check.notKnown")}
        </InlineMessage>
      )}
      {r.library !== "checked" && <p className="rs-muted">{t(`research.paper.check.library.${r.library}`)}</p>}
      <h4 className="rs-end-title">{t("research.paper.check.errorsTitle", { count: r.errors.length })}</h4>
      {r.errors.length === 0 ? <p className="rs-muted">{r.graphRules === "ran" ? t("research.paper.check.noErrors") : t("research.paper.check.noErrorsSeen")}</p> : <ul className="rs-check-list" data-ui="paper-check-errors">{r.errors.map((l, i) => <li key={`${i}-${l.slice(0, 30)}`}>{line(l)}</li>)}</ul>}
      <h4 className="rs-end-title">{t("research.paper.check.faultsTitle", { count: r.faults.length })}</h4>
      <p className="rs-muted">{t("research.paper.check.faultsHint")}</p>
      {r.faults.length === 0 ? <p className="rs-muted">{t("research.paper.check.noFaults")}</p> : <ul className="rs-check-list" data-ui="paper-check-faults">{r.faults.map((l, i) => <li key={`${i}-${l.slice(0, 30)}`}>{line(l)}</li>)}</ul>}
    </div>
  );
}

function PaperMd({ md }: { md: Extract<PaperReadResult, { ok: true }>["paperMd"] }) {
  const { t } = useTranslation();
  if (md.state === "absent") return <p className="rs-muted rs-pad">{t("research.paper.md.absent")}</p>;
  if (md.state === "problem")
    return (
      <div className="rs-pad" data-ui="paper-problem" data-ui-key="paper-md">
        <InlineMessage tone="warning" title={t("research.paper.md.problem")}>
          <ProblemText problem={md.problem} />
        </InlineMessage>
      </div>
    );
  // plain text: React escapes it, so a tag or a script in the file is shown, never run
  return (
    <pre className="rs-file mono rs-paper-md" data-ui="paper-md">
      {md.text}
    </pre>
  );
}
