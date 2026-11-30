/**
 * The Library page's argument library mode (sci-skills-alignment ticket 09; approved prototype item 7): the Project's one
 * argument library, the members the user chose, the links between their papers, the Audit Notes, and what a card stands on.
 * Papers first (a node per paper, an edge per pair of papers a link joins, the link count on it); a paper opens into its
 * cards and the cards of other papers it is linked to; the whole library is the switch. Every state the files can be in is
 * its own state and its own words: a `links.json` or `library.json` that cannot be read, is of another version, is older
 * than its inputs, or is not there at all is never shown as an empty library, and a number that could not be read is "at
 * least" or "not known", never 0.
 *
 * Research skills are started through the page's shared entry (`ws.startSkill`, ticket 11; wired here by ticket 16): the
 * header's "Build the library" starts `build-argument-library`, and the two buttons over the `shorts/` and `writing/` files
 * start `research-proposal` (which writes the missing Shorts before it drafts a proposal) and `calibrate-to-library`. Each is
 * a plain text button that opens a new Copilot conversation with the library (and the open paper's Work) as its objects; none
 * is drawn without a Copilot panel. The page does not edit links or Audit Notes (it shows them; the `argument_library` tool
 * and the files are where they are written).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { LibraryMember } from "@argelanderspace/contracts";
import { rebuildLibrary } from "../api/argument-library";
import { KIND_GLYPH } from "../argument/canvasModel";
import { useElementWidth } from "../doc/auto-fold";
import { LayeredGraphCanvas, type LayeredCanvasStash } from "../graph/LayeredGraphCanvas";
import { Icon } from "../lib/icons";
import { pushArgumentLibraryPaper, replaceArgumentLibraryUrl, returnToArgumentLibraryOverview, settleOnArgumentLibraryOverview } from "../lib/argument-library-route";
import type { LibraryRef } from "../library/types";
import { ActionButton, InlineMessage } from "../ui";
import { PANEL_WIDTH, panelPlacement } from "../argument/layout";
import { launchLabel, type SkillLaunchObject, type StartSkill } from "../copilot/skill-launch";
import { CardPanel, MemberPanel } from "./CardPanel";
import { AddMemberDialog, FileDialog, RemoveMemberDialog } from "./MemberDialogs";
import {
  auditAvailable,
  auditNotesOf,
  buildDrill,
  buildOverview,
  buildPanorama,
  type CanvasText,
  CROSS_COLOR,
  DEFAULT_LIBRARY_VIEW,
  type GraphOk,
  keyOfCard,
  kindNameOf,
  libraryPage,
  type LibraryView,
  localCardId,
  neighboursOf,
  roleNameOf,
  staleSummary,
  standingOf,
} from "./model";
import { useArgumentLibrary } from "./useArgumentLibrary";
import type { ArgumentLibraryPage } from "@argelanderspace/contracts";
import "./argument-library.css";

/**
 * What asked the mode to show something: the address (`#argument-library[/<key>]`, a Back or a hand edit) or a jump from
 * elsewhere (a research-page card). `seq` grows with every request, so asking again for the same paper or card is a request
 * too (the card is selected again, a closed panel opens again).
 */
export interface ArgumentLibraryRequest {
  key: string | null;
  card: string | null;
  seq: number;
}

const memberOf0 = (members: readonly LibraryMember[], key: string): LibraryMember | undefined => members.find((m) => m.key === key);

export function ArgumentLibraryMode({
  request,
  works,
  onExit,
  onOpenWorkGraph,
  onPage,
  onStartSkill,
}: {
  request: ArgumentLibraryRequest;
  /** The literature library's Works (the members are chosen among them). */
  works: readonly LibraryRef[];
  onExit: () => void;
  /** Open a Work's own argument graph (the Library page's `#argument/<work id>` view). */
  onOpenWorkGraph: (workId: string, card?: string) => void;
  onPage?: (page: ArgumentLibraryPage | null) => void;
  /** Starts a research skill in a new Copilot conversation; absent when the host has no Copilot panel (then no entry is drawn). */
  onStartSkill?: StartSkill;
}) {
  const { t } = useTranslation();
  const lib = useArgumentLibrary();
  const [view, setView] = useState<LibraryView>(DEFAULT_LIBRARY_VIEW);
  const [openKey, setOpenKey] = useState<string | null>(request.key);
  const [selected, setSelected] = useState<string | null>(request.card);
  const [memberDetail, setMemberDetail] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | { kind: "add" } | { kind: "remove"; key: string } | { kind: "file"; name: string }>(null);
  /** A library too large to expand was asked for a paper (and maybe a card of it): the paper's panel says why it is not opened. */
  const [tooLargeJump, setTooLargeJump] = useState<null | { key: string; card: string | null }>(null);
  const [rebuilding, setRebuilding] = useState(false);
  const [report, setReport] = useState<null | { tone: "info" | "warning" | "danger"; lines: string[] }>(null);
  const stash = useRef<Record<string, LayeredCanvasStash>>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(rootRef);

  // A request (the address changed, or a jump from another page) drives what is open and selected, every time it is made. The
  // first one is the state the mode started with.
  const handled = useRef(request.seq);
  useEffect(() => {
    if (handled.current === request.seq) return;
    handled.current = request.seq;
    setView(DEFAULT_LIBRARY_VIEW);
    setOpenKey(request.card ? keyOfCard(request.card) : request.key);
    setSelected(request.card);
    setMemberDetail(null);
    setTooLargeJump(null);
  }, [request]);

  const read = lib.read;
  const graph: GraphOk | null = lib.graph && lib.graph.state === "ok" ? lib.graph : null;
  const fingerprint = read ? read.linkList.fingerprint : null;

  /** Open one paper (or none: the overview). From the overview a paper gets its own history entry (Back returns to the overview); from another paper the entry is replaced. */
  const open = useCallback(
    (key: string | null, from: "overview" | "paper" = "paper") => {
      setOpenKey(key);
      setSelected(null);
      setMemberDetail(null);
      if (key === null) returnToArgumentLibraryOverview();
      else if (from === "overview") pushArgumentLibraryPaper(key);
      else replaceArgumentLibraryUrl(key);
    },
    []
  );

  // An address that names a paper the library does not have (a mistyped key, a member removed meanwhile) shows the overview
  // and says so in the address. A key that IS a member but is not in library.json stays open: its panel says why.
  const members: readonly LibraryMember[] = read?.members ?? [];
  const listUsable = read !== null && read.linkList.state !== "invalid";
  /** A research skill started from this page: the library is its subject, with the open paper's Work when one is open. */
  const startSkill = (skill: string) => {
    if (!onStartSkill) return;
    const objects: SkillLaunchObject[] = [{ kind: "argument_library", id: "argument-library", label: launchLabel(t("argumentLibrary.breadcrumb")) }];
    const open = openKey === null ? undefined : members.find((m) => m.key === openKey);
    if (open?.workId) objects.push({ kind: "work", id: open.workId, label: launchLabel(open.title ?? open.label) });
    onStartSkill(skill, objects);
  };
  useEffect(() => {
    if (lib.loading || openKey === null || read === null) return;
    const known = members.some((m) => m.key === openKey) || (graph?.papers.some((p) => p.key === openKey) ?? false);
    // with no member list and no graph there is nothing to compare with: the key stays, and its panel says what is not known
    if (!listUsable && graph === null) return;
    if (!known) {
      setOpenKey(null);
      replaceArgumentLibraryUrl(null);
    }
  }, [lib.loading, graph, openKey, read, members, listUsable]);
  // A library with too many cards sends only the papers: a paper (from the address or a card jump) cannot open into cards that are
  // not there. The overview stays, the paper's panel opens and says so; the card is reached in the paper's own argument graph.
  useEffect(() => {
    if (!graph?.tooLarge || openKey === null) return;
    setTooLargeJump({ key: openKey, card: selected });
    setOpenKey(null);
    setSelected(null);
    setMemberDetail(openKey);
    settleOnArgumentLibraryOverview();
  }, [graph, openKey, selected]);
  // a card that is gone from a newer read is not still "selected"
  useEffect(() => {
    if (graph && selected !== null && !graph.cards.some((c) => c.id === selected)) setSelected(null);
  }, [graph, selected]);

  // ---- what the Copilot is told ----
  const phase = lib.loading ? "loading" : read === null ? "failed" : "ready";
  // where a note on one paper came from can be told only with the link list in hand and not changed since library.json was built
  const linkNotes = useMemo(() => (read === null || read.linkList.state !== "ok" || (read.library.state === "stale" && read.library.reasons.some((r) => r.kind === "links_changed")) ? null : read.notes), [read]);
  const notes = useMemo(() => (auditAvailable(graph) ? auditNotesOf(graph, linkNotes) : []), [graph, linkNotes]);
  const auditCount = auditAvailable(graph) ? notes.length : null;
  const page = useMemo(() => libraryPage({ phase, view, read, refreshFailed: lib.problem !== null, auditNotes: auditCount, openMember: openKey, selectedCard: selected }), [phase, view, read, lib.problem, auditCount, openKey, selected]);
  useEffect(() => {
    onPage?.(page);
  }, [onPage, page]);
  useEffect(() => () => onPage?.(null), [onPage]);

  // ---- canvas ----
  const text: CanvasText = useMemo(
    () => ({
      roleName: (role) => roleNameOf(t as never, role),
      kindName: (kind) => kindNameOf(t as never, kind),
      auditMark: t("argumentLibrary.canvas.auditMark"),
      links: (n) => t("argumentLibrary.canvas.links", { count: n }),
      cards: (n) => t("argumentLibrary.canvas.cards", { count: n }),
    }),
    [t]
  );
  const canvas = useMemo(() => {
    if (!graph) return null;
    if (view === "panorama") return buildPanorama(graph, text);
    return openKey === null ? buildOverview(graph, text) : buildDrill(graph, openKey, text);
  }, [graph, view, openKey, text]);
  const sceneKey = `${view}:${openKey ?? "all"}`;
  const bag = (stash.current[sceneKey] ??= {});
  const onSelectNode = useCallback(
    (id: string | null) => {
      if (id === null) return setSelected(null);
      if (view === "overview" && openKey === null) {
        // a paper of the overview opens into its cards (a library too large to draw its cards shows the paper's panel instead)
        if (graph?.tooLarge) {
          setTooLargeJump(null);
          return setMemberDetail(id);
        }
        open(id, "overview");
        return;
      }
      setSelected(id);
      setMemberDetail(null);
    },
    [view, openKey, graph, open]
  );

  const card = graph && selected !== null ? graph.cards.find((c) => c.id === selected) ?? null : null;
  // a paper that is a member but not drawn (left out of library.json, or library.json is not drawn): the member's own panel
  // opens with the reason, and the canvas says there is nothing to draw for it
  const undrawn = openKey !== null && view === "overview" && !(graph?.papers.some((p) => p.key === openKey) ?? false) && members.some((m) => m.key === openKey);
  const detailKey = memberDetail ?? (undrawn ? openKey : null);
  const panelOpen = card !== null || (detailKey !== null && memberOf0(members, detailKey) !== undefined);
  // the side column the members take is part of the width the panel and the canvas share
  const sideWidth = width !== null && width <= 780 ? 198 : 250;
  const placement = panelPlacement(width === null ? null : width - sideWidth, panelOpen);
  const overlay = placement === "overlay";
  const coverRight = overlay ? Math.max(0, Math.min(PANEL_WIDTH, (width === null ? PANEL_WIDTH + 60 : width - sideWidth) - 60)) : 0;
  const labelOf = (key: string): string => graph?.papers.find((p) => p.key === key)?.label ?? members.find((m) => m.key === key)?.label ?? key;
  const memberOf = (key: string): LibraryMember | undefined => memberOf0(members, key);

  const doRebuild = async () => {
    if (rebuilding) return;
    setRebuilding(true);
    setReport(null);
    const result = await rebuildLibrary();
    setRebuilding(false);
    if (result.kind === "ok") {
      const b = result.body as { included?: string[]; excluded?: { key: string }[]; droppedLinks?: number; droppedNotes?: number; cycles?: string[] };
      const lines = [t("argumentLibrary.rebuild.done", { count: b.included?.length ?? 0 })];
      if ((b.excluded?.length ?? 0) > 0) lines.push(t("argumentLibrary.rebuild.excluded", { keys: (b.excluded ?? []).map((e) => e.key).join(", ") }));
      if ((b.droppedLinks ?? 0) + (b.droppedNotes ?? 0) > 0) lines.push(t("argumentLibrary.rebuild.dropped", { links: b.droppedLinks ?? 0, notes: b.droppedNotes ?? 0 }));
      if ((b.cycles?.length ?? 0) > 0) lines.push(t("argumentLibrary.rebuild.cycles", { count: b.cycles?.length ?? 0 }));
      setReport({ tone: (b.excluded?.length ?? 0) > 0 || (b.cycles?.length ?? 0) > 0 ? "warning" : "info", lines });
    } else if (result.kind === "unknown") setReport({ tone: "warning", lines: [t("argumentLibrary.rebuild.unknown")] });
    else setReport({ tone: "danger", lines: [t("argumentLibrary.rebuild.refused", { detail: "detail" in result ? result.detail : "" })] });
    await lib.reload();
  };

  // ---- banners ----
  const banners: React.ReactNode[] = [];
  // a refresh that failed keeps the last read, as a pair, and says so where it cannot be missed: nothing shown is current
  if (lib.problem) banners.push(<InlineMessage key="problem" tone={read ? "danger" : "warning"} uiId="argument-library-read-problem">{t(read ? "argumentLibrary.banner.refreshFailed" : "argumentLibrary.banner.readFailed", { detail: lib.problem.detail })}{" "}<ActionButton mode="text" label={t("common.retry")} data-ui="retry-argument-library" onClick={() => void lib.reload()}>{t("common.retry")}</ActionButton></InlineMessage>);
  if (read) {
    if (read.linkList.state === "invalid") banners.push(<InlineMessage key="links" tone="danger" uiId="argument-library-links-invalid">{t(`argumentLibrary.banner.linksInvalid.${read.linkList.reason}`)} {read.linkList.problems.slice(0, 3).join("; ")}</InlineMessage>);
    const lj = read.library;
    if (lj.state === "stale") {
      const s = staleSummary(lj.reasons);
      banners.push(<InlineMessage key="stale" tone="warning" uiId="argument-library-stale">{t("argumentLibrary.banner.stale")} {s.keys.length > 0 && t("argumentLibrary.banner.staleChanged", { keys: s.keys.slice(0, 6).join(", ") })} {s.missing.length > 0 && t("argumentLibrary.banner.staleMissing", { keys: s.missing.slice(0, 6).join(", ") })} {s.removed.length > 0 && t("argumentLibrary.banner.staleRemoved", { keys: s.removed.slice(0, 6).join(", ") })} {s.linksChanged && t("argumentLibrary.banner.staleLinks")}</InlineMessage>);
    } else if (lj.state === "unknown") {
      banners.push(<InlineMessage key="unknown" tone="warning" uiId="argument-library-unknown">{lj.problem === "unknown_version" ? t("argumentLibrary.banner.unknownVersion", { version: String(lj.version ?? "?") }) : t("argumentLibrary.banner.unknown", { count: lj.unreadable.length })}</InlineMessage>);
    } else if (lj.state === "unreadable") {
      banners.push(<InlineMessage key="unreadable" tone="danger" uiId="argument-library-unreadable">{t(`argumentLibrary.banner.libraryUnreadable.${lj.reason}`)}</InlineMessage>);
    } else if (lj.state === "absent" && read.members.length > 0) {
      banners.push(<InlineMessage key="absent" tone="info" uiId="argument-library-absent">{t("argumentLibrary.banner.absent")}</InlineMessage>);
    }
    if ((read.unreadableFolders?.length ?? 0) > 0) banners.push(<InlineMessage key="folders" tone="warning" uiId="argument-library-folders-unreadable">{t("argumentLibrary.banner.foldersUnreadable", { folders: (read.unreadableFolders ?? []).map((f) => `${f}/`).join(", ") })}</InlineMessage>);
  }
  if (graph?.tooLarge) banners.push(<InlineMessage key="toolarge" tone="info" uiId="argument-library-too-large">{t("argumentLibrary.banner.tooLarge", { count: graph.tooLarge.cards })}</InlineMessage>);
  if (graph && graph.skipped > 0) banners.push(<InlineMessage key="skipped" tone="warning" uiId="argument-library-skipped">{t("argumentLibrary.banner.skipped", { count: graph.skipped })}</InlineMessage>);

  const needsRebuild = read !== null && (read.library.state === "stale" || read.library.state === "absent" || read.members.some((m) => m.leftOut?.reason === "not_rebuilt")) && read.members.length > 0;
  const total = read?.stats;

  // ---- main area ----
  let main: React.ReactNode;
  if (lib.loading) {
    main = (
      <div className="cg-loading" role="status" aria-live="polite" data-ui="argument-library-loading">
        <div className="cg-spinner" />
        <div className="cg-loading-t">{t("argumentLibrary.loading")}</div>
      </div>
    );
  } else if (read === null) {
    main = (
      <div className="empty-state" role="alert" data-ui="argument-library-failed">
        <Icon name="info" cls="ico-lg" />
        <h3>{t("argumentLibrary.state.failedTitle")}</h3>
        <p>{lib.problem?.detail}</p>
      </div>
    );
  } else if (read.linkList.state === "invalid" && !(graph !== null && graph.papers.length > 0)) {
    // links.json cannot be read: what the members are is not known, and nothing says "no members"
    main = (
      <div className="empty-state" role="alert" data-ui="argument-library-links-unknown">
        <Icon name="info" cls="ico-lg" />
        <h3>{t("argumentLibrary.state.linksInvalidTitle")}</h3>
        <p>{t(`argumentLibrary.banner.linksInvalid.${read.linkList.reason}`)}</p>
      </div>
    );
  } else if (read.members.length === 0 && read.linkList.state !== "invalid") {
    main = (
      <div className="empty-state" data-ui="argument-library-empty">
        <Icon name="workflow" cls="ico-lg" />
        <h3>{t("argumentLibrary.state.emptyTitle")}</h3>
        <p>{t(read.linkList.state === "absent" ? "argumentLibrary.state.emptyNoList" : "argumentLibrary.state.emptyHint")}</p>
        <ActionButton mode="text" appearance="primary" label={t("argumentLibrary.add.open")} data-ui="argument-library-empty-add" onClick={() => setDialog({ kind: "add" })}>
          {t("argumentLibrary.add.open")}
        </ActionButton>
      </div>
    );
  } else if (lib.graph?.state === "unreadable") {
    main = (
      <div className="empty-state" role="alert" data-ui="argument-library-graph-unreadable">
        <Icon name="info" cls="ico-lg" />
        <h3>{t("argumentLibrary.state.graphUnreadableTitle")}</h3>
        <p>{t(`argumentLibrary.banner.libraryUnreadable.${lib.graph.reason}`)}</p>
      </div>
    );
  } else if (lib.graph?.state === "unknown_version") {
    main = (
      <div className="empty-state" role="alert" data-ui="argument-library-graph-unknown-version">
        <Icon name="info" cls="ico-lg" />
        <h3>{t("argumentLibrary.state.unknownVersionTitle", { version: lib.graph.version })}</h3>
        <p>{t("argumentLibrary.state.unknownVersionHint")}</p>
      </div>
    );
  } else if (undrawn && graph !== null && graph.papers.length > 0) {
    // a member that is not in library.json is open (a deep link, or it was left out): there is nothing to draw for it
    const m = memberOf(openKey as string);
    main = (
      <div className="empty-state" data-ui="argument-library-undrawn">
        <Icon name="info" cls="ico-lg" />
        <h3>{t("argumentLibrary.state.undrawnTitle", { label: m?.label ?? (openKey as string) })}</h3>
        <p>{t("argumentLibrary.state.undrawnHint")}</p>
        <ActionButton mode="text" appearance="primary" label={t("argumentLibrary.allPapers")} data-ui="library-all-papers-empty" onClick={() => open(null)}>
          <Icon name="arrow-left" cls="ico-sm" />
          {t("argumentLibrary.allPapers")}
        </ActionButton>
      </div>
    );
  } else if (graph === null || graph.papers.length === 0) {
    main = (
      <div className="empty-state" data-ui="argument-library-no-library-json">
        <Icon name="workflow" cls="ico-lg" />
        <h3>{t(read.library.state === "absent" ? "argumentLibrary.state.noLibraryTitle" : "argumentLibrary.state.noPapersTitle")}</h3>
        <p>{t(read.library.state === "absent" ? "argumentLibrary.state.noLibraryHint" : "argumentLibrary.state.noPapersHint", { count: read.members.length })}</p>
        {needsRebuild && (
          <ActionButton mode="text" appearance="primary" label={t("argumentLibrary.rebuild.action")} data-ui="rebuild-argument-library-empty" busy={rebuilding} onClick={() => void doRebuild()}>
            {t("argumentLibrary.rebuild.action")}
          </ActionButton>
        )}
      </div>
    );
  } else {
    main = canvas && (
      <LayeredGraphCanvas
        nodes={canvas.nodes}
        edges={canvas.edges}
        selectedId={view === "overview" && openKey === null ? null : selected}
        onSelect={onSelectNode}
        stash={bag}
        sceneKey={sceneKey}
        ui="argument-library"
        heading={view === "panorama" ? t("argumentLibrary.canvas.headingPanorama") : openKey === null ? t("argumentLibrary.canvas.headingOverview") : t("argumentLibrary.canvas.headingPaper", { label: labelOf(openKey) })}
        note={view === "overview" && openKey === null ? t("argumentLibrary.canvas.noteOverview") : t("argumentLibrary.canvas.noteCards")}
        coverRight={coverRight}
        legend={
          view === "overview" && openKey === null ? (
              <div className="cg-leg-row">
                <span className="lg-leg-edge">
                  <svg width="26" height="8" aria-hidden="true"><line x1="0" y1="4" x2="26" y2="4" className="cg-edge lg-edge lg-edge-heavy" style={{ stroke: CROSS_COLOR }} /></svg>
                  <span className="cg-leg-note">{t("argumentLibrary.legend.cross")}</span>
                </span>
                <span className="ag-leg-mark">!</span>
                <span className="cg-leg-note">{t("argumentLibrary.canvas.auditMark")}</span>
              </div>
            ) : (
              <>
                <div className="cg-leg-row ag-leg-kinds">
                  {(["native", "intro", "method", "result", "discussion", "end"] as const).map((k) => (
                    <span key={k} className="ag-kind-chip small" style={{ "--kc": `var(--ag-${k === "end" ? "end" : k})` } as React.CSSProperties}>
                      <i>{KIND_GLYPH[k]}</i>
                      {text.kindName(k)}
                    </span>
                  ))}
                </div>
                <div className="cg-leg-row">
                  <span className="lg-leg-edge">
                    <svg width="26" height="8" aria-hidden="true"><line x1="0" y1="4" x2="26" y2="4" className="cg-edge lg-edge lg-edge-heavy" style={{ stroke: CROSS_COLOR }} /></svg>
                    <span className="cg-leg-note">{t("argumentLibrary.legend.cross")}</span>
                  </span>
                  <span className="lg-leg-edge">
                    <svg width="22" height="8" aria-hidden="true"><line x1="0" y1="4" x2="22" y2="4" className="cg-edge lg-edge" style={{ stroke: "var(--border)" }} /></svg>
                    <span className="cg-leg-note">{t("argumentLibrary.legend.within")}</span>
                  </span>
                  <span className="ag-leg-mark">!</span>
                  <span className="cg-leg-note">{t("argumentLibrary.canvas.auditMark")}</span>
                </div>
              </>
            )
        }
        renderTooltip={(id) => {
          if (view === "overview" && openKey === null) {
            const p = graph.papers.find((x) => x.key === id);
            return p ? <><strong>{p.label}</strong>{p.title && <div className="lg-tip-body">{p.title}</div>}<div className="role">{t("argumentLibrary.canvas.openPaper")}</div></> : null;
          }
          const c = graph.cards.find((x) => x.id === id);
          return c ? <><strong>{c.title}</strong><div className="lg-tip-body">{c.claim.slice(0, 300)}</div><div className="role">{labelOf(c.paper)} · {text.kindName(c.kind)}</div></> : null;
        }}
      />
    );
  }

  // the whole-library view is not "a paper opened": switching to it leaves the opened paper without a Back, so the address is
  // the overview's and Escape/Back mean what the screen shows
  const showPanorama = useCallback(() => {
    if (openKey !== null) {
      setOpenKey(null);
      settleOnArgumentLibraryOverview();
    }
    setView("panorama");
    setSelected(null);
    setMemberDetail(null);
  }, [openKey]);

  // Back on the overview (the button, Escape, the browser's Back, the Papers switch): the keyboard goes to the paper that was
  // open (its node, else its entry in the list), not to the page body that the vanished button left it on.
  const viewRef = useRef(view);
  viewRef.current = view;
  const openBefore = useRef<string | null>(openKey);
  useEffect(() => {
    const before = openBefore.current;
    openBefore.current = openKey;
    if (before === null || openKey !== null || viewRef.current !== "overview") return;
    let frames = 0;
    const attempt = () => {
      const root = rootRef.current;
      if (!root) return;
      const at = document.activeElement;
      if (at && at !== document.body && at !== root && root.contains(at)) return; // the keyboard is somewhere meaningful already
      const node = [...root.querySelectorAll<HTMLElement>('[data-ui="argument-library-node"]')].find((n) => n.getAttribute("data-node-id") === before);
      if (node) return node.focus();
      if (frames++ < 20) return void requestAnimationFrame(attempt);
      [...root.querySelectorAll<HTMLElement>('[data-ui="argument-library-member"]')].find((m) => m.getAttribute("data-ui-key") === before)?.querySelector<HTMLElement>(".side-ref")?.focus();
    };
    requestAnimationFrame(attempt);
  }, [openKey]);

  const staleOrUnknown = read && (read.library.state === "stale" || read.library.state === "unknown");

  // Esc, with nothing above the page (a dialog, a menu, a text field): a card panel closes and the keyboard returns to its
  // node; with no panel, an opened paper goes back to the overview
  const refocus = useRef<string | null>(null);
  const closePanel = useCallback(() => {
    const active = document.activeElement;
    const inPanel = !!rootRef.current?.querySelector('[data-ui="argument-library-card"], [data-ui="argument-library-member-detail"]')?.contains(active);
    if (selected !== null && (inPanel || !active || active === document.body)) refocus.current = selected;
    setSelected(null);
    setMemberDetail(null);
  }, [selected]);
  useEffect(() => {
    if (selected !== null || refocus.current === null) return;
    const id = refocus.current;
    refocus.current = null;
    requestAnimationFrame(() => [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-ui="argument-library-node"]') ?? [])].find((n) => n.getAttribute("data-node-id") === id)?.focus());
  }, [selected]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || dialog !== null) return;
      // only the pane the key was pressed in: with two panes (this one and the research page) the other pane's Escape is its own
      if (!(e.target instanceof Node) || !rootRef.current?.contains(e.target)) return;
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) return;
      if (document.querySelector('[data-ui="command-palette"], [role="dialog"][aria-modal="true"], [role="menu"]')) return;
      if (selected !== null || memberDetail !== null) {
        e.preventDefault();
        closePanel();
      } else if (openKey !== null) {
        e.preventDefault();
        open(null);
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [dialog, selected, memberDetail, openKey, closePanel, open]);

  return (
    <div className="explore-root" ref={rootRef} tabIndex={-1} style={{ outline: "none" }} data-ui="argument-library-view" data-view={view} data-phase={phase} data-library={read?.library.state ?? "none"}>
      <div className="explore-header ag-header" data-ui="argument-library-header">
        <ActionButton unstyled mode="icon" iconSize="small" iconName="arrow-left" className="btn icon ghost" data-ui="exit-argument-library" label={t("argumentLibrary.back")} tooltip={t("argumentLibrary.backTooltip")} onClick={onExit} />
        <div className="explore-context">
          <div className="explore-eyebrow">
            <span>{t("shell.nav.library")}</span>
            <Icon name="chevron-right" cls="ico-sm" />
            <span style={{ color: "var(--accent)" }}>{t("argumentLibrary.breadcrumb")}</span>
            {openKey !== null && view === "overview" && (
              <>
                <Icon name="chevron-right" cls="ico-sm" />
                <span>{labelOf(openKey)}</span>
              </>
            )}
          </div>
          <div className="explore-title" data-ui="argument-library-title">
            {read === null || !listUsable ? t("argumentLibrary.titleUnknown") : t("argumentLibrary.title", { count: read.members.length })}
          </div>
        </div>
        <div className="history-buttons ag-header-actions">
          {openKey !== null && view === "overview" && (
            <ActionButton mode="text" label={t("argumentLibrary.allPapers")} tooltip={t("argumentLibrary.allPapersTooltip")} data-ui="library-all-papers" onClick={() => open(null)}>
              <Icon name="arrow-left" cls="ico-sm" />
              {t("argumentLibrary.allPapers")}
            </ActionButton>
          )}
          {total && listUsable && total.members > 0 && (
            <span className="history-count mono" data-ui="argument-library-counts">
              {total.cards === null || lib.graph?.state === "unknown_version" ? t("argumentLibrary.counts.unknown", { members: total.members }) : t("argumentLibrary.counts.known", { members: total.members, cards: total.cards, cross: total.crossEdges ?? 0 })}
            </span>
          )}
          {auditCount !== null && (
            <span className={`ag-audit-chip ${auditCount > 0 ? "warn" : "ok"}`} data-ui="argument-library-audit-count" data-count={auditCount} title={t("argumentLibrary.audit.countBasis")}>
              <Icon name={auditCount > 0 ? "triangle-alert" : "check"} cls="ico-sm" />
              {t("argumentLibrary.audit.count", { count: auditCount })}
            </span>
          )}
          {graph && !graph.tooLarge && (
            <div className="al-switch" role="group" aria-label={t("argumentLibrary.view.label")} data-ui="argument-library-view-switch">
              {(["overview", "panorama"] as const).map((v) => (
                <button key={v} type="button" className={`al-switch-btn${view === v ? " on" : ""}`} aria-pressed={view === v} data-ui="argument-library-view-option" data-ui-key={v} onClick={() => { if (v === "panorama") return showPanorama(); setView(v); setSelected(null); setMemberDetail(null); if (openKey !== null) open(null); }}>
                  {t(`argumentLibrary.view.${v}`)}
                </button>
              ))}
            </div>
          )}
          {read && (
            <ActionButton mode="text" label={t("argumentLibrary.add.open")} tooltip={t("argumentLibrary.add.openTooltip")} data-ui="argument-library-add-member" disabled={read.linkList.state === "invalid"} onClick={() => setDialog({ kind: "add" })}>
              <Icon name="plus" cls="ico-sm" />
              {t("argumentLibrary.add.open")}
            </ActionButton>
          )}
          {read && read.members.length > 0 && (
            <ActionButton mode="text" appearance={needsRebuild ? "primary" : "secondary"} label={t("argumentLibrary.rebuild.action")} tooltip={t("argumentLibrary.rebuild.tooltip")} data-ui="rebuild-argument-library" busy={rebuilding} busyLabel={t("argumentLibrary.rebuild.busy")} disabled={read.linkList.state === "invalid"} onClick={() => void doRebuild()}>
              <Icon name="refresh-cw" cls="ico-sm" />
              {t("argumentLibrary.rebuild.action")}
            </ActionButton>
          )}
          {onStartSkill && read && (
            <ActionButton mode="text" appearance={read.members.length > 0 ? "secondary" : "primary"} label={t("argumentLibrary.start.build")} tooltip={t("argumentLibrary.start.buildTooltip")} data-ui="launch-build-argument-library" disabled={read.linkList.state === "invalid"} onClick={() => startSkill("build-argument-library")}>
              {t("argumentLibrary.start.build")}
            </ActionButton>
          )}
        </div>
      </div>

      {(banners.length > 0 || report) && (
        <div className="al-banners" data-ui="argument-library-banners">
          {banners}
          {report && (
            <InlineMessage tone={report.tone} uiId="argument-library-rebuild-report">
              {report.lines.join(" ")}{" "}
              <ActionButton mode="text" label={t("argumentLibrary.dismiss")} data-ui="dismiss-argument-library-report" onClick={() => setReport(null)}>
                {t("argumentLibrary.dismiss")}
              </ActionButton>
            </InlineMessage>
          )}
        </div>
      )}

      <div className="view-row ag-view-row" data-layout={placement} style={{ "--al-side": `${sideWidth}px` } as React.CSSProperties}>
        <div className="lib-side al-side" data-ui="argument-library-side">
          <div className="lib-side-head">
            <span className="lib-side-title">{t("argumentLibrary.members.title")}</span>
            <span className="lib-side-count mono">{read !== null && listUsable ? read.members.length : "–"}</span>
          </div>
          <div className="side-reflist al-members" data-ui="argument-library-members">
            {members.map((m) => {
              const st = standingOf(m, read?.library);
              const inGraph = graph?.papers.some((p) => p.key === m.key) ?? false;
              return (
                <div key={m.key} className={`al-member${openKey === m.key || memberDetail === m.key ? " sel" : ""}`} data-ui="argument-library-member" data-ui-key={m.key} data-standing={st.kind === "left_out" ? st.reason : st.kind}>
                  <button type="button" className="side-ref" onClick={() => { if (inGraph && !graph?.tooLarge) { setView("overview"); open(m.key, openKey === null && view === "overview" ? "overview" : "paper"); } else { setTooLargeJump(null); setMemberDetail(m.key); } }}>
                    <span className="side-ref-mark"><Icon name="book-open" cls="ico-sm" /></span>
                    <span className="side-ref-body">
                      <span className="side-ref-title">{m.label}</span>
                      <span className="side-ref-meta mono">{m.key}{m.year !== null ? ` · ${m.year}` : ""}</span>
                      <span className="al-standing" data-ui="argument-library-standing">{t(`argumentLibrary.standing.${st.kind === "left_out" ? st.reason : st.kind}`)}</span>
                      {m.workState === "none" && <span className="al-standing warn">{t("argumentLibrary.work.none")}</span>}
                      {m.workState === "unreadable" && <span className="al-standing warn">{t("argumentLibrary.work.unreadable")}</span>}
                    </span>
                  </button>
                  <ActionButton unstyled mode="icon" iconSize="small" iconName="trash-2" className="btn icon ghost al-mini" data-ui="remove-argument-library-member" data-ui-key={m.key} label={t("argumentLibrary.remove.open", { label: m.label })} tooltip={t("argumentLibrary.remove.open", { label: m.label })} disabled={fingerprint === null} onClick={() => setDialog({ kind: "remove", key: m.key })} />
                </div>
              );
            })}
            {members.length === 0 && !lib.loading && listUsable && <div className="ag-hint al-pad">{t("argumentLibrary.members.none")}</div>}
            {read !== null && !listUsable && <div className="ag-hint al-pad" data-ui="argument-library-members-unknown">{t("argumentLibrary.members.unknown")}</div>}
          </div>

          <div className="lib-side-head">
            <span className="lib-side-title">{t("argumentLibrary.audit.title")}</span>
            <span className="lib-side-count mono">{auditCount ?? "–"}</span>
          </div>
          <div className="al-notes" data-ui="argument-library-audit-list">
            {staleOrUnknown && <div className="ag-hint al-pad" data-ui="argument-library-audit-stale">{t("argumentLibrary.audit.maybeStale")}</div>}
            {auditCount === null && <div className="ag-hint al-pad">{t(graph?.tooLarge ? "argumentLibrary.audit.tooLarge" : "argumentLibrary.audit.unavailable")}</div>}
            {auditCount !== null && notes.length === 0 && <div className="ag-audit-ok al-pad"><Icon name="check" cls="ico-sm" />{t("argumentLibrary.audit.none")}</div>}
            {notes.map((n, i) => (
              <div key={i} className="ag-audit-note compact" data-ui="argument-library-audit-note" data-across={String(n.across)}>
                <div className="ag-note-head"><b>{t(n.across === null ? "argumentLibrary.audit.sourceUnknown" : n.across ? "argumentLibrary.audit.across" : "argumentLibrary.audit.within")}</b></div>
                <div className="al-note-text">{n.note}</div>
                <div className="ag-source-list">
                  {n.cards.map((c) => (
                    <button key={c} type="button" className="ag-source link" data-ui="argument-library-audit-card" data-ui-key={c} onClick={() => { showPanorama(); setSelected(c); }}>
                      <Icon name="git-branch" cls="ico-sm" />
                      {labelOf(keyOfCard(c))}:{localCardId(c)}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="lib-side-head">
            <span className="lib-side-title">{t("argumentLibrary.files.title")}</span>
          </div>
          <div className="al-files" data-ui="argument-library-files">
            {read && (["shorts", "writing"] as const).map((folder) => {
              const unreadable = read.unreadableFolders?.includes(folder) ?? false;
              const names = read[folder];
              return (
                <div key={folder} className="al-file-group" data-ui="argument-library-file-group" data-ui-key={folder}>
                  <div className="al-file-folder mono">{folder}/</div>
                  {onStartSkill && (
                    <ActionButton mode="text" label={t(folder === "shorts" ? "argumentLibrary.start.shorts" : "argumentLibrary.start.calibrate")} tooltip={t(folder === "shorts" ? "argumentLibrary.start.shortsTooltip" : "argumentLibrary.start.calibrateTooltip")} data-ui={folder === "shorts" ? "launch-write-shorts" : "launch-calibrate-to-library"} disabled={read.linkList.state === "invalid"} onClick={() => startSkill(folder === "shorts" ? "research-proposal" : "calibrate-to-library")}>
                      {t(folder === "shorts" ? "argumentLibrary.start.shorts" : "argumentLibrary.start.calibrate")}
                    </ActionButton>
                  )}
                  {unreadable ? <div className="ag-hint">{t("argumentLibrary.files.unreadable")}</div> : names.length === 0 ? <div className="ag-hint">{t("argumentLibrary.files.none")}</div> : names.slice(0, 200).map((name) => (
                    <button key={name} type="button" className="al-file" data-ui="open-argument-library-file" data-ui-key={`${folder}/${name}`} onClick={() => setDialog({ kind: "file", name: `${folder}/${name}` })}>
                      <Icon name="file-text" cls="ico-sm" />
                      <span className="al-file-name">{name}</span>
                    </button>
                  ))}
                  {names.length > 200 && <div className="ag-hint">{t("argumentLibrary.files.more", { count: names.length - 200 })}</div>}
                  {(read.truncatedFolders?.includes(folder) ?? false) && <div className="ag-hint" data-ui="argument-library-files-truncated">{t("argumentLibrary.files.truncated")}</div>}
                </div>
              );
            })}
          </div>
        </div>

        <div className="lib-main" data-ui="argument-library-main">{main}</div>

        {card && graph && (
          <CardPanel
            card={card}
            paperLabel={labelOf(card.paper)}
            member={memberOf(card.paper) ?? null}
            neighbours={neighboursOf(graph, card.id)}
            cardOf={(id) => graph.cards.find((c) => c.id === id) ?? null}
            labelOf={labelOf}
            overlay={overlay}
            hasShort={read?.shorts.includes(`${card.paper}.md`) ?? false}
            stale={staleOrUnknown ?? false}
            onSelect={(id) => {
              // a neighbour the open paper's canvas does not draw is reached by opening its own paper
              if (view === "overview" && openKey !== null && canvas && !canvas.nodes.some((n) => n.id === id)) open(keyOfCard(id));
              setSelected(id);
            }}
            onClose={closePanel}
            onOpenGraph={(workId) => onOpenWorkGraph(workId)}
            onOpenShort={(name) => setDialog({ kind: "file", name })}
          />
        )}
        {!card && detailKey !== null && memberOf(detailKey) && (
          <MemberPanel member={memberOf(detailKey)!} library={read?.library} tooLarge={tooLargeJump !== null && tooLargeJump.key === detailKey ? { card: tooLargeJump.card } : undefined} overlay={overlay} hasShort={read?.shorts.includes(`${detailKey}.md`) ?? false} onClose={() => (memberDetail !== null ? setMemberDetail(null) : open(null))} onOpenGraph={onOpenWorkGraph} onOpenShort={(name) => setDialog({ kind: "file", name })} />
        )}
      </div>

      {dialog?.kind === "add" && read && (
        <AddMemberDialog
          works={works}
          memberKeys={new Set(read.members.map((m) => m.key))}
          fingerprint={fingerprint}
          onClose={() => setDialog(null)}
          onWritten={() => { setDialog(null); void lib.reload(); }}
          onReload={lib.reload}
        />
      )}
      {dialog?.kind === "remove" && read && fingerprint !== null && (
        <RemoveMemberDialog
          memberKey={dialog.key}
          label={memberOf(dialog.key)?.label ?? dialog.key}
          fingerprint={fingerprint}
          onClose={() => setDialog(null)}
          onRemoved={() => {
            const key = dialog.key;
            setDialog(null);
            if (openKey === key) open(null);
            setMemberDetail((d) => (d === key ? null : d));
            void lib.reload();
          }}
          onReload={lib.reload}
        />
      )}
      {dialog?.kind === "file" && <FileDialog name={dialog.name} onClose={() => setDialog(null)} />}
    </div>
  );
}
