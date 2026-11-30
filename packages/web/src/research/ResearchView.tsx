import {
  type ProposalEntry,
  type ProposalListResult,
  ReadProblemKindSchema,
  type ResearchFailure,
  type ResearchFileResult,
  type ResearchPage,
  type ResearchPaperPage,
  type RoundChecksResult,
  type RoundResult,
  type WaitingState,
} from "@argelanderspace/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { fetchProjectFile, fetchProposals, fetchRound, fetchRoundChecks, type ResearchRead } from "../api/research";
import { onProposalsChanged } from "../api/ws";
import { Icon } from "../lib/icons";
import { Badge, Button, Dialog, InlineMessage, Tabs } from "../ui";
import { PaperNav, PaperView, usePaperList } from "./PaperView";
import { DEFAULT_GRAPH_MODE, type GraphMode, ProposalGraph } from "./ProposalGraph";
import { CardDetail, ChecksPanel, ProblemText, RecordPanel, WaitingList } from "./RoundPanels";
import { useGoDialog, type WriteContext } from "./WriteControls";
import { launchLabel } from "../copilot/skill-launch";
import { useOptionalWorkspace } from "../argelander/workspace";
import { judgedCounts, plainQuestion } from "./research-model";
import "./research.css";

type RightTab = "card" | "waiting" | "checks" | "record";
type Selection = { name: string; round: number } | null;

/**
 * The Research view (sci-skills-alignment ticket 12): the Project's proposals and their progress records, read-only. The
 * files under `proposals/` are the authority; this page holds the last answer of each read and asks again when the server
 * says a file changed (an external agent wrote it) or the connection came back. Nothing here writes anything.
 */
export function ResearchView({ paneId, onContext }: { paneId: number; onContext?: (paneId: number, page: ResearchPage | null) => void }) {
  const { t } = useTranslation();
  const [list, setList] = useState<ResearchRead<ProposalListResult> | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [round, setRound] = useState<ResearchRead<RoundResult | ResearchFailure> | null>(null);
  const [checks, setChecks] = useState<RoundChecksResult | null>(null);
  const [checksLoading, setChecksLoading] = useState(false);
  const [mode, setMode] = useState<GraphMode>(DEFAULT_GRAPH_MODE);
  const [tab, setTab] = useState<RightTab>("card");
  const [cardId, setCardId] = useState<string | null>(null);
  const [file, setFile] = useState<string | null>(null);
  // a Paper (papers/<name>) shown instead of a proposal's round; null: the proposals' side is shown
  const [paperName, setPaperName] = useState<string | null>(null);
  const paperList = usePaperList();
  // what the open Paper tells the Copilot (null: no Paper is open)
  const [paperPage, setPaperPage] = useState<ResearchPaperPage | null>(null);

  const selected = useRef(selection);
  selected.current = selection;
  const listSeq = useRef(0);
  const roundSeq = useRef(0);
  const checksSeq = useRef(0);

  const loadList = useCallback(async () => {
    const seq = ++listSeq.current;
    const read = await fetchProposals();
    if (seq === listSeq.current) setList(read);
  }, []);

  const loadRound = useCallback(async (sel: NonNullable<Selection>) => {
    const seq = ++roundSeq.current;
    const read = await fetchRound(sel.name, sel.round);
    if (seq === roundSeq.current) setRound(read);
  }, []);

  const loadChecks = useCallback(async (sel: NonNullable<Selection>) => {
    const seq = ++checksSeq.current;
    setChecksLoading(true);
    const read = await fetchRoundChecks(sel.name, sel.round);
    if (seq !== checksSeq.current) return;
    setChecksLoading(false);
    setChecks(read.ok ? read.data : null);
  }, []);

  // the list: once, and again when proposals/ changed or the connection came back
  useEffect(() => {
    void loadList();
    return onProposalsChanged(
      () => void loadList(),
      () => void loadList()
    );
  }, [loadList]);

  // the open round and its checks: when the choice changes, and when the server says its proposal's files changed
  useEffect(() => {
    // the old round must not stand beside the new choice (its cards, its waiting count, its latest)
    roundSeq.current++;
    checksSeq.current++;
    setRound(null);
    setChecks(null);
    if (!selection) return;
    void loadRound(selection);
    void loadChecks(selection);
  }, [selection, loadRound, loadChecks]);
  useEffect(
    () =>
      onProposalsChanged(
        (names) => {
          const current = selected.current;
          if (current && (names.length === 0 || names.includes(current.name))) {
            void loadRound(current);
            void loadChecks(current);
          }
        },
        () => {
          const current = selected.current;
          if (current) {
            void loadRound(current);
            void loadChecks(current);
          }
        }
      ),
    [loadRound, loadChecks]
  );

  const proposals: ProposalEntry[] = list?.ok && list.data.folder.state === "ok" ? list.data.proposals : [];

  // a first choice: the proposal with something waiting, else the first; the highest round
  useEffect(() => {
    if (selection || proposals.length === 0) return;
    // an entry whose files were more than the reader lists does not know its highest round: it is never opened by itself
    const sure = (p: ProposalEntry) => p.latest !== null && !p.truncated;
    const first = proposals.find((p) => p.waiting > 0 && sure(p)) ?? proposals.find(sure);
    if (first && first.latest !== null) setSelection({ name: first.name, round: first.latest });
  }, [proposals, selection]);
  // a chosen proposal that is gone (deleted from outside) leaves the choice empty rather than showing a stale page
  useEffect(() => {
    if (selection && list?.ok && list.data.folder.state !== "problem" && !proposals.some((p) => p.name === selection.name)) setSelection(null);
  }, [list, proposals, selection]);

  const choose = (name: string, latest: number | null) => {
    if (latest === null) return;
    setPaperName(null);
    setCardId(null);
    setTab("card");
    setSelection({ name, round: latest });
  };

  const body = round?.ok && round.data.ok && selection && round.data.name === selection.name && round.data.round === selection.round ? round.data : null;
  const proposal = body && body.proposal.state === "ok" ? body.proposal.value : null;
  const record = body && body.record.state === "ok" ? body.record.value : null;
  const dangling = useMemo(
    () => new Set(body ? Object.entries(body.library.cards).filter(([, state]) => state !== "found").map(([id]) => id) : []),
    [body]
  );
  const waiting = body?.waiting ?? [];
  // what waits on the user is known only when the server says so; a round not read yet says nothing either way
  const waitingState: WaitingState = body ? body.waitingState : { state: "unknown", reason: "loading" };
  const waitingKnown = waitingState.state === "known";
  const maybeN = waiting.filter((w) => w.type === "decision" && w.maybeDecided !== undefined).length;
  const goTo = (id: string) => {
    setCardId(id);
    setTab("card");
  };
  // where the user's own writes can go from this page (ticket 13): only the highest round, its record read and its proposal taken
  const baseCtx: Omit<WriteContext, "openGo"> | null =
    body && selection
      ? {
          name: selection.name,
          round: body.round,
          fingerprint: record?.fingerprint ?? null,
          latest: body.latest,
          whyNot: body.truncated ? "unknown" : body.round !== body.latest ? "read_only" : body.record.state === "absent" ? "no_record" : body.record.state === "problem" ? "record_problem" : body.proposal.state !== "ok" ? "proposal_problem" : null,
          refresh: () => {
            void loadRound(selection);
            void loadChecks(selection);
            void loadList();
          },
          costly: (id) => proposal?.cards.some((c) => c.id === id && c.kind === "verification" && c.cost === "costly") ?? false,
          goGiven: (id) => record?.verifications.find((v) => v.id === id)?.decided.some((d) => d.go && !(d.continuation && d.continuation.length > 0)) ?? false,
        }
      : null;
  // the go dialog is hosted here, above the lists: it survives the item that opened it going away when the go is written
  const { ctx: writeCtx, dialog: goDialog } = useGoDialog(baseCtx);

  // what the Copilot is told of this page: the open round and the selected card, no file text (the `proposal` tool reads that)
  const published = useMemo<ResearchPage>(() => {
    if (!list) return { phase: "loading", listState: "loading", proposals: 0, open: null, selected: null };
    if (!list.ok) return { phase: "failed", listState: "failed", proposals: 0, open: null, selected: null };
    const listState = list.data.folder.state === "problem" ? list.data.folder.problem.kind : list.data.folder.state;
    const fileState = (outcome: { state: string; problem?: { kind: string } } | undefined) => (outcome ? (outcome.state === "problem" ? (outcome.problem?.kind ?? "problem") : outcome.state) : "absent");
    const counts = body && body.record.state === "ok" ? judgedCounts(body.record.value) : null;
    const card = proposal && cardId ? proposal.cards.find((c) => c.id === cardId) : undefined;
    const name = selection ? selection.name.slice(0, 200) : "";
    // a round that has not been read yet (just chosen, or being read again) says so; nothing of an earlier choice is carried over
    // a read that has not come back says "loading"; one that failed says how (the request failed, or the server's category), never "loading" for good
    const readState = round === null ? "loading" : !round.ok ? "failed" : !round.data.ok ? round.data.status : "loading";
    const reading = (s: NonNullable<Selection>) => ({ name, ...(s.name.length > 200 ? { nameCut: true } : {}), round: s.round, latest: null, proposalFile: readState, recordFile: readState, waiting: 0, waitingState: "unknown" as const, judged: null });
    return {
      phase: "ready",
      listState,
      proposals: list.data.total ?? list.data.proposals.length,
      open: selection ? (body ? { ...reading(selection), latest: body.truncated ? null : body.latest, proposalFile: fileState(body.proposal), recordFile: fileState(body.record), waiting: body.waiting.length - maybeN, waitingState: body.waitingState.state, ...(maybeN > 0 ? { maybeDecided: maybeN } : {}), judged: counts } : reading(selection)) : null,
      selected: card ? { id: card.id.slice(0, 600), ...(card.id.length > 600 ? { idCut: true } : {}), kind: card.kind.slice(0, 40) } : null,
      ...(paperName !== null && paperPage ? { paper: paperPage } : {}),
    };
  }, [list, selection, round, body, proposal, cardId, maybeN, paperName, paperPage]);
  const publishedText = JSON.stringify(published);
  const lastPublished = useRef<string | null>(null);
  useEffect(() => {
    if (!onContext) return;
    if (lastPublished.current !== publishedText) {
      lastPublished.current = publishedText;
      onContext(paneId, published);
    }
  }, [onContext, paneId, published, publishedText]);
  useEffect(
    () => () => {
      lastPublished.current = null;
      onContext?.(paneId, null);
    },
    [onContext, paneId]
  );

  return (
    <div className="rs-view" data-ui="research-view" data-pane={paneId}>
      <nav className="rs-side" aria-label={t("research.nav.label")} data-ui="research-nav">
        <section className="rs-group">
          <h2 className="rs-group-title">{t("research.nav.proposals")}</h2>
          <ProposalList list={list} selection={selection} onChoose={choose} />
        </section>
        <section className="rs-group">
          <h2 className="rs-group-title">{t("research.nav.paper")}</h2>
          <PaperNav
            list={paperList}
            selected={paperName}
            onChoose={(n) => {
              setFile(null);
              setPaperName(n);
            }}
          />
        </section>
      </nav>

      <main className="rs-main" data-ui="research-main">
        {paperName !== null ? (
          <PaperView
            name={paperName}
            proposals={list?.ok && list.data.folder.state === "ok" ? list.data.proposals : null}
            onOpenFile={setFile}
            onExit={() => setPaperName(null)}
            onPage={setPaperPage}
            onOpenJudgement={(proposal, n, card) => {
              setPaperName(null);
              setCardId(card);
              setTab("card");
              setSelection({ name: proposal, round: n });
            }}
          />
        ) : !selection ? (
          <EmptyState list={list} />
        ) : (
          <>
            <RoundHeader
              selection={selection}
              entry={proposals.find((p) => p.name === selection.name) ?? null}
              body={body}
              mode={mode}
              onMode={setMode}
              onRound={(n) => {
                setCardId(null);
                setSelection({ name: selection.name, round: n });
              }}
              onOpen={setFile}
            />
            {!round ? (
              <p className="rs-muted rs-pad">{t("research.loading")}</p>
            ) : !round.ok ? (
              <div className="rs-pad">
                <InlineMessage tone="danger" title={t("research.readFailed")}>
                  {t(`research.failure.${round.kind}`, { status: round.status })}
                </InlineMessage>
              </div>
            ) : !round.data.ok ? (
              <div className="rs-pad" data-ui="research-problem" data-ui-key={round.data.status}>
                <InlineMessage tone="warning" title={round.data.status === "too_many_entries" ? t("research.problem.too_many_entries") : t("research.roundGone")}>
                  {round.data.status === "too_many_entries" ? t("research.roundTooMany") : t(`research.roundFailed.${round.data.status}`)}
                </InlineMessage>
              </div>
            ) : (
              <div className="rs-round">
                <div className="rs-center">
                  {body?.truncated && (
                    <p className="rs-muted rs-pad" data-ui="research-truncated">
                      {t("research.roundTruncated")} {t("research.notLatest", { n: body.latest })}
                    </p>
                  )}
                  {body && body.proposal.state !== "ok" && (
                    <div className="rs-pad" data-ui="research-problem" data-ui-key="proposal">
                      <InlineMessage tone="danger" title={t("research.proposalFile", { name: `round-${body.round}.json` })}>
                        {body.proposal.state === "problem" ? <ProblemText problem={body.proposal.problem} /> : t("research.absent")}
                      </InlineMessage>
                    </div>
                  )}
                  {body && body.record.state === "problem" && (
                    <div className="rs-pad" data-ui="research-problem" data-ui-key="record">
                      <InlineMessage tone="warning" title={t("research.recordFile", { name: `round-${body.round}.progress.md` })}>
                        <ProblemText problem={body.record.problem} />
                      </InlineMessage>
                    </div>
                  )}
                  {body && body.record.state === "absent" && proposal && (
                    <p className="rs-muted rs-pad" data-ui="research-no-record">
                      {t("research.noRecord")}
                    </p>
                  )}
                  {proposal && <ProposalGraph round={proposal} record={record} selected={cardId} onSelect={setCardId} dangling={dangling} mode={mode} />}
                </div>
                <aside className="rs-right" aria-label={t("research.right.label")} data-ui="research-right" tabIndex={-1}>
                  <Tabs<RightTab>
                    ariaLabel={t("research.right.label")}
                    value={tab}
                    onValueChange={setTab}
                    items={[
                      { value: "card", label: t("research.tabs.card") },
                      {
                        value: "waiting",
                        label: (
                          <span className="rs-tab-label">
                            {t("research.tabs.waiting")}
                            {!waitingKnown && body && (
                              <span className="rs-count rs-count-unknown" role="img" aria-label={t("research.waiting.unknownShort")} data-ui="research-waiting-unknown-count">
                                ?
                              </span>
                            )}
                            {waitingKnown && waiting.length > 0 && (
                              <span className="rs-count" role="img" aria-label={maybeN > 0 ? t("research.waiting.countMaybe", { open: waiting.length - maybeN, maybe: maybeN }) : t("research.waiting.count", { n: waiting.length })}>
                                {waiting.length - maybeN}
                                {maybeN > 0 && <span className="rs-count-maybe">+{maybeN}</span>}
                              </span>
                            )}
                          </span>
                        ),
                      },
                      { value: "checks", label: t("research.tabs.checks") },
                      { value: "record", label: t("research.tabs.record") },
                    ]}
                    panelClassName="rs-right-panel"
                  >
                    {tab === "card" &&
                      (proposal && cardId ? (
                        <CardDetail round={proposal} record={record} id={cardId} library={body?.library ?? { state: "absent", cards: {} }} onSelect={goTo} onOpen={setFile} write={writeCtx} />
                      ) : (
                        <p className="rs-muted rs-pad">{proposal ? t("research.pickCard") : t("research.noCards")}</p>
                      ))}
                    {tab === "waiting" && (
                      <>
                        {body && !body.truncated && body.round !== body.latest && <p className="rs-muted rs-pad">{t("research.waiting.olderRound", { n: body.latest })}</p>}
                        <WaitingList items={waiting} state={waitingState} onSelect={goTo} write={writeCtx} />
                      </>
                    )}
                    {tab === "checks" && <ChecksPanel checks={checks} loading={checksLoading} onReload={() => selection && void loadChecks(selection)} />}
                    {tab === "record" &&
                      (record ? <RecordPanel record={record} onOpen={setFile} onSelect={goTo} /> : <p className="rs-muted rs-pad">{t("research.noRecord")}</p>)}
                  </Tabs>
                </aside>
              </div>
            )}
          </>
        )}
      </main>
      {file !== null && <FileDialog path={file} round={paperName !== null ? { paper: paperName } : selection} onClose={() => setFile(null)} />}
      {goDialog}
    </div>
  );
}

// ---- the list ------------------------------------------------------------------------------------------------ //

function standingText(t: TFunction, entry: ProposalEntry): string {
  const s = entry.standing;
  switch (s.state) {
    case "no_record":
      return t("research.standing.noRecord");
    case "judged":
      return t("research.standing.judged", { judged: s.judged, total: s.total });
    case "handed_over":
      return t("research.standing.handedOver");
    case "unknown": {
      // say which way it cannot be taken: the folder's own problem, else the highest round's proposal or record
      const last = entry.rounds[entry.rounds.length - 1];
      const kindOf = (v: string | undefined) => {
        const parsed = ReadProblemKindSchema.safeParse(v);
        return parsed.success ? parsed.data : null;
      };
      const kind = entry.problem?.kind ?? kindOf(last?.proposal) ?? kindOf(last?.record);
      return kind ? t(`research.problemShort.${kind}`) : t("research.standing.unknown");
    }
    default:
      return t("research.standing.noRound");
  }
}

function ProposalList({ list, selection, onChoose }: { list: ResearchRead<ProposalListResult> | null; selection: Selection; onChoose: (name: string, latest: number | null) => void }) {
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
  const { folder, proposals, truncated } = list.data;
  if (folder.state === "problem")
    return (
      <div className="rs-pad" data-ui="research-problem" data-ui-key="folder">
        <InlineMessage tone="danger" title={t("research.folderProblem")}>
          <ProblemText problem={folder.problem} />
        </InlineMessage>
      </div>
    );
  if (proposals.length === 0) return <p className="rs-muted rs-pad">{folder.state === "absent" ? t("research.list.absent") : t("research.list.empty")}</p>;
  return (
    <>
      <ul className="rs-list-nav" data-ui="research-proposals">
        {proposals.map((p) => {
          const on = selection?.name === p.name;
          const folderProblem = p.problem ?? null;
          return (
            <li key={p.name}>
              <button type="button" className={`rs-proposal${on ? " on" : ""}`} aria-current={on ? "true" : undefined} data-ui="research-proposal" data-ui-key={p.name} disabled={p.latest === null} onClick={() => onChoose(p.name, p.latest)}>
                <span className="rs-proposal-name">{p.name}</span>
                <span className="rs-proposal-line">
                  {p.latest !== null && <span>{t(p.truncated ? "research.roundAtLeast" : "research.roundN", { n: p.latest })}</span>}
                  {/* a folder with a problem says it once, in the line below; the standing word would repeat it */}
                  {!folderProblem && <span className={`rs-standing rs-standing-${p.standing.state}`}>{standingText(t, p)}</span>}
                </span>
                {folderProblem && <span className="rs-proposal-problem">{t(`research.problem.${folderProblem.kind}`)}</span>}
                {p.waitingState.state === "unknown" && p.problem === undefined && (
                  <span className="rs-count rs-count-unknown" role="img" aria-label={t("research.waiting.unknownShort")} data-ui="research-proposal-waiting-unknown">
                    ?
                  </span>
                )}
                {p.waitingState.state === "known" && (p.waiting > 0 || (p.maybeDecided ?? 0) > 0) && (
                  <span className="rs-count" role="img" aria-label={p.maybeDecided ? t("research.waiting.countMaybe", { open: p.waiting, maybe: p.maybeDecided }) : t("research.waiting.count", { n: p.waiting })}>
                    {p.waiting}
                    {p.maybeDecided ? <span className="rs-count-maybe">+{p.maybeDecided}</span> : null}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {truncated && <p className="rs-muted rs-pad">{t("research.list.truncated")}</p>}
    </>
  );
}

function EmptyState({ list }: { list: ResearchRead<ProposalListResult> | null }) {
  const { t } = useTranslation();
  const empty = list?.ok && list.data.folder.state !== "problem" && list.data.proposals.length === 0;
  return (
    <div className="rs-empty" data-ui="research-empty">
      <Icon name="flask-conical" cls="ico-lg" />
      <h2>{empty ? t("research.empty.title") : t("research.title")}</h2>
      {empty && <p className="rs-muted">{t("research.empty.body")}</p>}
    </div>
  );
}

// ---- the round's header ----------------------------------------------------------------------------------------- //

function RoundHeader({
  selection,
  entry,
  body,
  mode,
  onMode,
  onRound,
  onOpen,
}: {
  selection: NonNullable<Selection>;
  entry: ProposalEntry | null;
  body: RoundResult | null;
  mode: GraphMode;
  onMode: (m: GraphMode) => void;
  onRound: (n: number) => void;
  onOpen: (path: string) => void;
}) {
  const { t } = useTranslation();
  const ws = useOptionalWorkspace();
  // the work sessions are the agent's (ticket 11): the page starts them with the open proposal and round
  const launchObjects = [
    { kind: "proposal", id: selection.name, label: launchLabel(selection.name) },
    { kind: "round", id: String(selection.round), label: launchLabel(t("research.roundN", { n: selection.round })) },
  ];
  const counts = body && body.record.state === "ok" ? judgedCounts(body.record.value) : null;
  const rounds = entry?.rounds ?? body?.rounds ?? [];
  // hundreds of rounds do not fit: the bar scrolls, and the open round is brought into view (centred) when it changes
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = bar.current;
    if (!strip) return;
    const center = () => {
      const on = strip.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!on) return;
      // measured against the strip itself (the buttons' offsetParent is not the strip)
      const left = on.getBoundingClientRect().left - strip.getBoundingClientRect().left + strip.scrollLeft;
      strip.scrollLeft = Math.max(0, left - (strip.clientWidth - on.offsetWidth) / 2);
    };
    center();
    // the strip's width changes as the header fills in (the standing badge, the table button): centre again then
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(center);
    watch?.observe(strip);
    return () => watch?.disconnect();
  }, [selection.round, selection.name, rounds.length]);
  return (
    <header className="rs-header">
      <div className="rs-header-line">
        <h1 className="rs-title">{selection.name}</h1>
        <div className="rs-rounds" role="group" aria-label={t("research.rounds")} ref={bar} data-ui="research-rounds">
          {rounds.map((r) => (
            <button key={r.round} type="button" className={`rs-round-btn${r.round === selection.round ? " on" : ""}`} aria-pressed={r.round === selection.round} data-ui="research-round" data-ui-key={String(r.round)} onClick={() => onRound(r.round)}>
              {t("research.roundShort", { n: r.round })}
            </button>
          ))}
        </div>
        {body && body.record.state === "ok" && (
          <Badge tone={body.record.value.handedOver ? "accent" : "neutral"}>
            {body.record.value.handedOver ? t("research.standing.handedOver") : counts ? t("research.standing.judged", counts) : ""}
          </Badge>
        )}
        <span className="rs-spacer" />
        <Button data-ui="research-start-session" disabled={!ws?.startSkill} onClick={() => ws?.startSkill?.("implement-proposal", launchObjects)}>
          {t("research.session.start")}
        </Button>
        <Button data-ui="research-write-next" disabled={!ws?.startSkill} onClick={() => ws?.startSkill?.("research-proposal", launchObjects)}>
          {t("research.session.next")}
        </Button>
        {body && body.table.state === "present" && (
          <Button onClick={() => onOpen(`proposals/${selection.name}/table.md`)} data-ui="research-open-table">
            {t("research.openTable")}
          </Button>
        )}
        {body && body.table.state === "problem" && <span className="rs-muted">{t("research.tableProblem", { kind: t(`research.problem.${body.table.problem.kind}`) })}</span>}
        <div className="rs-mode" role="group" aria-label={t("research.layersView")}>
          {(["bands", "canvas"] as const).map((m) => (
            <button key={m} type="button" className={`rs-mode-btn${mode === m ? " on" : ""}`} aria-pressed={mode === m} data-ui="research-layers-mode" data-ui-key={m} onClick={() => onMode(m)}>
              {t(`research.mode.${m}`)}
            </button>
          ))}
        </div>
      </div>
      {body && body.proposal.state === "ok" && <p className="rs-question">{plainQuestion(body.proposal.value.goal.question)}</p>}
    </header>
  );
}

// ---- opening a file a pointer names --------------------------------------------------------------------------------- //

function FileDialog({ path, round, onClose }: { path: string; round: Selection | { paper: string }; onClose: () => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<ResearchRead<ResearchFileResult> | null>(null);
  useEffect(() => {
    let live = true;
    void fetchProjectFile(path, round).then((read) => live && setState(read));
    return () => {
      live = false;
    };
  }, [path, round]);
  const result = state?.ok ? state.data : null;
  return (
    <Dialog title={path} uiId="research-file" closeLabel={t("research.close")} onClose={onClose} width={760}>
      {!state ? (
        <p className="rs-muted">{t("research.loading")}</p>
      ) : !state.ok ? (
        <InlineMessage tone="danger" title={t("research.readFailed")}>
          {t(`research.failure.${state.kind}`, { status: state.status })}
        </InlineMessage>
      ) : result?.ok ? (
        <pre className="rs-file mono">
          {result.text}
        </pre>
      ) : (
        <InlineMessage tone={result?.status === "not_found" ? "info" : "warning"} title={t(`research.file.${result?.status ?? "problem"}`)}>
          {/* the server's English detail says nothing the title does not; the title is the word list's, in the page's language */}
          {result?.problem ? <ProblemText problem={result.problem} /> : null}
        </InlineMessage>
      )}
    </Dialog>
  );
}
