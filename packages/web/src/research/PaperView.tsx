import {
  classifyPaperSource,
  type PaperListEntry,
  type PaperListResult,
  type PaperReadResult,
  type ProposalEntry,
  ReadProblemKindSchema,
  type ResearchPaperPage,
  type SharedArgumentFile,
  versionStanding,
} from "@argelanderspace/contracts";
import type { TFunction } from "i18next";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { fetchLibraryGraph } from "../api/argument-library";
import { fetchPaper, fetchPapers } from "../api/papers";
import type { ResearchRead } from "../api/research";
import { onPapersChanged } from "../api/ws";
import { type ArgumentModeControl, ArgumentGraphMode } from "../argument/ArgumentGraphMode";
import { paperTarget } from "../argument/paper-target";
import type { ArgumentPage } from "../argument/page";
import { useWorkspace } from "../argelander/workspace";
import { launchLabel } from "../copilot/skill-launch";
import { Badge, Button, InlineMessage } from "../ui";
import { ProblemText } from "./RoundPanels";
import { useVersions } from "./useVersions";
import { VersionsPane } from "./VersionsPane";
import { exactVersionFolders, outlineUses } from "./versions-model";

// ---- reading ------------------------------------------------------------------------------------------------ //

type PaperRead = ResearchRead<PaperReadResult>;

/** What a list row or the header says of the Versions: the number, "at least N", that it is not known, or nothing when there is none. */
function versionsWord(t: TFunction, v: { versions: number | readonly unknown[]; truncated?: boolean | undefined; versionsUnreadable?: string | undefined }): string | null {
  const standing = versionStanding(v);
  if (standing.state === "unknown") return t("research.paper.versionsUnknown");
  if (standing.count === 0 && standing.state === "exact") return null;
  return t(standing.state === "at_least" ? "research.paper.versionsAtLeast" : "research.paper.versionsN", { count: standing.count });
}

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
          {!entry.problem && versionsWord(t, entry) !== null && <span>{versionsWord(t, entry)}</span>}
          {!entry.problem && entry.final && <span>{t("research.paper.final")}</span>}
        </span>
        {entry.lookalikes && <span className="rs-proposal-problem">{t("research.paper.lookalike", { names: entry.lookalikes.join(", ") })}</span>}
      </button>
    </li>
  );
}

// ---- the page ------------------------------------------------------------------------------------------------- //

// ---- the page ------------------------------------------------------------------------------------------------- //

/**
 * One Paper: its header (the folder, the title, the Versions, `final/`, the build-paper-argument button, `paper.md`) and, below
 * it, the argument page of ticket 06 on this Paper's target (`argument/paper-target.ts`): the canvas, the card panel with all of
 * its editing (new card, edges, kind, delete with Undo, the End's Rank / Sentence / reader and the "exactly one main" note),
 * the drafts and the conflict handling, the check with its errors and faults apart, and Clear. This file keeps only what is a
 * Paper's: where a Ground's source goes (a judgement, a project file, a card of the argument library, a card of this graph)
 * and `paper.md`, shown as text beside the graph.
 */
export function PaperView({
  name,
  proposals,
  onOpenFile,
  onOpenJudgement,
  onExit,
  onPage,
}: {
  name: string;
  /** The proposals as the list read them (null: not read): a judgement is a link only where its round is known. */
  proposals: readonly ProposalEntry[] | null;
  onOpenFile: (path: string) => void;
  onOpenJudgement: (proposal: string, round: number, card: string) => void;
  /** Leave the Paper (back to the Research page's own list). */
  onExit: () => void;
  /** What the page tells the Copilot about this Paper (null when it goes away). */
  onPage?: (page: ResearchPaperPage | null) => void;
}) {
  const { t } = useTranslation();
  const ws = useWorkspace();
  const { read } = usePaperRead(name);
  const target = useMemo(() => paperTarget(name), [name]);
  const [showMd, setShowMd] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  // the Versions are read from the first time the view is opened; the marks they put on the graph stay while the graph is shown
  const [versionsOn, setVersionsOn] = useState(false);
  const control = useRef<ArgumentModeControl | null>(null);

  useEffect(() => {
    setShowMd(false);
    setShowVersions(false);
    setVersionsOn(false);
  }, [name]);
  const versions = useVersions(name, versionsOn);

  const body = read?.ok && read.data.ok && read.data.name === name ? read.data : null;
  const file = (body?.argument.state === "ok" ? body.argument.file : null) as SharedArgumentFile | null;
  const fingerprint = body?.argument.state === "ok" ? body.argument.fingerprint : null;
  const ids = useMemo(() => new Set(file ? [...file.arguments.map((a) => a.id), ...file.figures.map((f) => f.id)] : []), [file]);
  // which entries of the shown Version's outline list each card (marks on the canvas); none until a Version's outline was read
  const shownVersion = versions.read?.ok && versions.read.data.ok ? versions.read.data : null;
  // the cards the canvas shows are the arguments; a figure is a card of the file but not a node
  const argumentIds = useMemo(() => new Set(file ? file.arguments.map((a) => a.id) : []), [file]);
  const uses = useMemo(() => (shownVersion && shownVersion.outline ? outlineUses(shownVersion.outline, argumentIds) : null), [shownVersion, argumentIds]);
  // an entry the graph's panel asked to see in the outline (a new `at` each time, so the same entry can be asked for again)
  const [entryFocus, setEntryFocus] = useState<{ version: string; entry: string; at: number } | null>(null);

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

  // what the Copilot is told: the argument page's own report (phase, fingerprint, counts, the selected card) and the Paper's files
  const [pageOf, setPageOf] = useState<ArgumentPage | null>(null);
  const selectedCard = useMemo(() => {
    const id = pageOf?.selectedId;
    if (!id || !file) return null;
    const found = file.arguments.find((a) => a.id === id) ?? file.figures.find((f) => f.id === id);
    return found ? { id: found.id, kind: String(found.kind) } : null;
  }, [pageOf, file]);
  const reported = useMemo<ResearchPaperPage | null>(() => {
    const fileState = (outcome: { state: string; problem?: { kind: string } } | undefined) => (outcome ? (outcome.state === "problem" ? (outcome.problem?.kind ?? "problem") : outcome.state) : "loading");
    const state = !read ? "loading" : !read.ok ? "failed" : "ready";
    const argState = !read ? "loading" : !read.ok ? "failed" : read.data.ok ? fileState(read.data.argument) : read.data.status;
    return {
      phase: state,
      name: name.slice(0, 200),
      ...(name.length > 200 ? { nameCut: true } : {}),
      argumentFile: argState.slice(0, 40),
      paperMdFile: (read?.ok && read.data.ok ? fileState(read.data.paperMd) : "loading").slice(0, 40),
      fingerprint,
      cards: pageOf && pageOf.phase === "ready" ? pageOf.counts.arguments + pageOf.counts.figures : file ? file.arguments.length + file.figures.length : null,
      edges: pageOf && pageOf.phase === "ready" ? pageOf.counts.edges : file ? file.edges.length : null,
      // null is not known (never 0): the folder could not be listed, or it was cut
      versions: body && versionStanding(body).state === "exact" ? body.versions.length : null,
      selected: selectedCard ? { id: selectedCard.id.slice(0, 600), ...(selectedCard.id.length > 600 ? { idCut: true } : {}), kind: selectedCard.kind.slice(0, 40) } : null,
    };
  }, [read, name, fingerprint, pageOf, file, body, selectedCard]);
  const reportedText = JSON.stringify(reported);
  const lastReported = useRef<string | null>(null);
  useEffect(() => {
    if (!onPage) return;
    if (lastReported.current !== reportedText) {
      lastReported.current = reportedText;
      onPage(reported);
    }
  }, [onPage, reported, reportedText]);
  useEffect(
    () => () => {
      lastReported.current = null;
      onPage?.(null);
    },
    [onPage]
  );

  const startSkill = () => ws.startSkill?.("build-paper-argument", [{ kind: "paper", id: name, label: launchLabel(file?.paper.title ?? name) }]);
  const startVersionSkill = (skill: "write-paper" | "calibrate-to-library") => () => ws.startSkill?.(skill, [{ kind: "paper", id: name, label: launchLabel(file?.paper.title ?? name) }]);
  const openOutlineEntry = (entry: string) => {
    if (!shownVersion) return;
    setShowMd(false);
    setShowVersions(true);
    setEntryFocus({ version: shownVersion.version, entry, at: Date.now() });
  };
  const jumpToCard = (id: string) => {
    setShowVersions(false);
    setShowMd(false);
    control.current?.select(id);
  };

  const renderSource = useCallback(
    (text: string, key: string | number) => (
      <SourceRef
        key={key}
        text={text}
        ids={ids}
        proposals={proposals}
        libraryIds={libraryIds}
        canOpenLibrary={!!ws.openArgumentLibrary}
        onSelect={(id) => control.current?.select(id)}
        onOpenFile={onOpenFile}
        onOpenJudgement={onOpenJudgement}
        onOpenLibrary={(paper, card) => ws.openArgumentLibrary?.(paper, card)}
      />
    ),
    [ids, proposals, libraryIds, ws, onOpenFile, onOpenJudgement]
  );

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

  return (
    <div className="rs-paper" data-ui="paper-view" data-ui-key={name}>
      <header className="rs-header">
        <div className="rs-header-line">
          <h1 className="rs-title">{name}</h1>
          {file && <span className="rs-muted">{file.paper.title}</span>}
          {(() => {
            // the Versions list knows the exact number once it is read and more than the newest 100 exist (one source with its count line)
            const exact = versions.list?.ok && versions.list.data.ok ? exactVersionFolders(versions.list.data) : null;
            const word = exact !== null ? t("research.paper.versionsN", { count: exact }) : versionsWord(t, data);
            return word !== null ? <Badge tone="neutral">{word}</Badge> : null;
          })()}
          {data.final.state === "dir" && <Badge tone="neutral">{t("research.paper.final")}</Badge>}
          {data.collisionCheck === "not_run" && (
            <Badge tone="neutral">{t("research.paper.collisionNotRun")}</Badge>
          )}
          <span className="rs-spacer" />
          <Button
            onClick={() => {
              setVersionsOn(true);
              setShowMd(false);
              setShowVersions((v) => !v);
            }}
            data-ui="paper-versions-toggle"
            aria-pressed={showVersions}
          >
            {t("research.paper.tabVersions")}
          </Button>
          <Button
            onClick={() => {
              setShowVersions(false);
              setShowMd((v) => !v);
            }}
            data-ui="paper-md-toggle"
            aria-pressed={showMd}
          >
            {t("research.paper.tabMd")}
          </Button>
          {ws.startSkill && (
            <Button onClick={startSkill} data-ui="paper-start-skill" title={t("research.paper.skillHint")}>
              {t("research.paper.startSkill")}
            </Button>
          )}
        </div>
      </header>
      {showMd && (
        <div className="rs-paper-md-pane" data-ui="paper-md-pane">
          <PaperMd md={data.paperMd} />
        </div>
      )}
      {showVersions && (
        <div className="rs-pv-pane" data-ui="paper-versions-pane">
          <VersionsPane
            name={name}
            list={versions.list}
            chosen={versions.chosen}
            generation={versions.generation}
            onChoose={versions.choose}
            read={versions.read}
            cardIds={ids}
            argumentIds={argumentIds}
            focusEntry={entryFocus}
            onJump={jumpToCard}
            finalState={data.final.state === "dir" ? "dir" : data.final.state === "absent" ? "absent" : "unknown"}
            onWrite={ws.startSkill ? startVersionSkill("write-paper") : undefined}
            onCalibrate={ws.startSkill ? startVersionSkill("calibrate-to-library") : undefined}
          />
        </div>
      )}
      {uses && !showVersions && !showMd && shownVersion && (
        <p className="rs-muted rs-pv-marknote" data-ui="paper-versions-marknote">
          {t("research.paper.version.markNote", { version: shownVersion.version, count: [...uses.keys()].length })}
        </p>
      )}
      <div className="rs-paper-graph" hidden={showMd || showVersions} data-ui="paper-graph">
        {data.argument.state === "problem" ? (
          <div className="rs-pad" data-ui="paper-problem" data-ui-key="argument">
            <InlineMessage tone="danger" title={t("research.paper.argumentProblem")}>
              <ProblemText problem={data.argument.problem} />
              <p className="rs-muted">{t("research.paper.notRepaired")}</p>
            </InlineMessage>
          </div>
        ) : (
          <ArgumentGraphMode
            workId={name}
            work={null}
            target={target}
            chrome={{ eyebrow: t("research.nav.paper"), crumb: t("research.paper.crumb"), title: file?.paper.title ?? name }}
            renderSource={renderSource}
            figureUrl={() => null}
            {...(uses && shownVersion ? { outlineUses: uses, outlineVersion: shownVersion.version, onOpenOutlineEntry: openOutlineEntry } : {})}
            onExit={onExit}
            onOpenDoc={() => undefined}
            onPage={(page) => setPageOf(page)}
            onControl={(c) => {
              control.current = c;
            }}
          />
        )}
      </div>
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
