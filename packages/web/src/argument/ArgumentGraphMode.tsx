/**
 * The argument graph view (tickets 04, 05 and, for the shared schema, 06): a temporary mode of the Library page, the sibling
 * of the explore mode. Header (back, breadcrumb, the work, counts, the drafts, the check, New card), the layered canvas and
 * the card panel. There is no card list on the left (prototype decision 10): the canvas takes the width, the check is a
 * popover. The file is read from the server and read again whenever the server says the Work's folder changed, whoever wrote it
 * (the page, a research skill, a hand edit); the selection survives that as long as the card still exists.
 *
 * Editing: every write is a pure edit (contracts `argument-library-edit.ts`, the functions the `argument` operations use, or a
 * whole-file draft from `model.ts`) applied by the one commit path (`useArgumentWrites` over `commit.ts`). The only unsaved
 * state is the drafts, one per card (and one for a new card). Prototype decision 11: a draft survives closing the panel and
 * selecting another card, and is dropped only by its own "discard"; leaving the page asks once (the workspace leave guard
 * answers later: a pane switch or close, the browser's Back/Forward, another Work's graph; closing the tab gets the browser's
 * own prompt). Every in-app question is the app's Dialog. Deleting a card is not confirmed and is undoable for a few seconds.
 * A Work with only an old-format graph is shown read only, marked as such (spec Q9).
 */
import type { OutlineUse } from "./outline-marks";
import { type CardEditResult, type OutlineImpact, type SharedArgument, emptyArgumentFile, nextCardId, type SharedArgumentFile, type SharedEdge, type SharedEdgeRole, addCardEdge, deleteCard, invalidRejection, restoreCard, removeCardEdge } from "@argelanderspace/contracts";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type LegacyGraphLoad, fetchLegacyGraph } from "../api/argument";
import { onLegacyArgumentGraphChanged } from "../api/ws";
import type { ViewActionOutcome } from "../argelander/panes";
import { registerWorkspaceLeaveGuard } from "../argelander/workspace";
import { useElementWidth } from "../doc/auto-fold";
import { Icon } from "../lib/icons";
import type { LibraryRef } from "../library/types";
import { ActionButton, Dialog, InlineMessage } from "../ui";

import { type ArgumentCanvasStash, ArgumentGraphCanvas } from "./ArgumentGraphCanvas";
import { type DraftEntry, ArgumentPanel, type PanelSaveOutcome } from "./ArgumentPanel";
import { CheckPopover } from "./CheckPopover";
import { LegacyGraphView } from "./LegacyGraphView";
import { launchLabel, type StartSkill } from "../copilot/skill-launch";
import { RoleChooser } from "./RoleChooser";
import { decideArgumentSelect } from "./argument-view-actions";
import { STALE, type StaleEdit } from "./commit";
import { rejectionMessages, serverInvalidText } from "./editText";
import { PANEL_WIDTH, panelPlacement } from "./layout";
import { type CardForm, ROLE_NAME, dedupeMismatches, draftFile, fileProblems, formOf, kindMismatches, rebaseForm, sameForm, startForm } from "./model";
import { impactLines, impactNeedsAsking } from "./impactText";
import { type ArgumentPage, captureArgumentPage } from "./page";
import { useArgumentCheck } from "./useArgumentCheck";
import { useArgumentFile } from "./useArgumentFile";
import { useArgumentWrites } from "./useArgumentWrites";
import { type ArgumentTarget, workTarget } from "./target";
import { useSourceResolver } from "./useSourceResolver";

/** "Author · year — title" as the explore header writes it; the bare id when the library does not list the work. */
function workHeading(workId: string, work: LibraryRef | null): string {
  if (!work) return workId;
  const author = work.authors.split(/[,&]/)[0]?.trim() ?? "";
  return `${author} · ${work.year} — ${work.title}`;
}

/** What the Copilot's view actions can do inside the open view (its selection; the Library page does the rest). */
export interface ArgumentModeControl {
  /** Select a card (the panel opens on it) or none (the panel closes). */
  select: (id: string | null) => ViewActionOutcome;
}

const NEW = "__new";
const sameCard = (a: SharedArgument, b: SharedArgument) => JSON.stringify(a) === JSON.stringify(b);
/** The fields every kind of card has: what makes a card with another id and kind still the same card when someone changed its kind elsewhere. */
const commonFields = (a: SharedArgument) => JSON.stringify([a.title, a.claim, a.grounds, a.warrant, a.backing, a.qualifier, a.rebuttal]);
/** The edges that have `id` at either end. */
const edgesAround = (file: SharedArgumentFile | null, id: string): SharedEdge[] => (file ? file.edges.filter((e) => e.from === id || e.to === id) : []);
const edgeSet = (edges: SharedEdge[], me: string) => JSON.stringify(edges.map((e) => [e.from === me ? "·" : e.from, e.to === me ? "·" : e.to, e.role]).sort());
/**
 * The card a gone card became when its kind was changed elsewhere (the id carries the kind, so a kind change is a new id): the
 * one card of another kind that has the gone card's text fields, its `sources` and `cites`, and the very edges around it
 * (`baseEdges`, as they were when the draft started, with the candidate's id in the gone card's place). Anything less is another
 * card that happens to read alike, and the gone card is then deleted. None, or more than one, is no answer either.
 */
const movedCard = (file: SharedArgumentFile | null, base: SharedArgument | null, baseEdges: SharedEdge[] | undefined): SharedArgument | null => {
  if (!file || !base || !baseEdges || file.arguments.some((a) => a.id === base.id)) return null;
  const wanted = edgeSet(baseEdges, base.id);
  const same = file.arguments.filter(
    (a) =>
      a.kind !== base.kind &&
      commonFields(a) === commonFields(base) &&
      JSON.stringify([a.sources, a.cites]) === JSON.stringify([base.sources, base.cites]) &&
      edgeSet(edgesAround(file, a.id), a.id) === wanted
  );
  return same.length === 1 ? (same[0] as SharedArgument) : null;
};

export function ArgumentGraphMode({
  workId,
  work,
  paneId,
  onExit,
  onOpenDoc,
  onStartSkill,
  onPage,
  onControl,
  initialCard = null,
  target: givenTarget,
  chrome,
  renderSource,
  figureUrl,
  outlineUses,
  outlineVersion,
  onOpenOutlineEntry,
}: {
  workId: string;
  /** A Paper only (ticket 15): the entries of the shown Version's outline that list each card, by card id; the canvas marks them. */
  outlineUses?: ReadonlyMap<string, readonly OutlineUse[]>;
  /** With `outlineUses`: which Version's outline they come from, and what a click on one of its entries does (opens it in the outline tab). */
  outlineVersion?: string;
  onOpenOutlineEntry?: (entryId: string) => void;
  /**
   * Where the graph lives and how it is read, written, checked and told about (`target.ts`); absent: the Work `workId`. A
   * Paper of the Project is the other target (sci-skills-alignment ticket 14); everything below the header is the same page.
   */
  target?: ArgumentTarget;
  /** The header's eyebrow (the breadcrumb) and title when it is not a Work's of the Library page. */
  chrome?: { eyebrow: string; crumb: string; title: string };
  /** How a source string of a card is shown (the panel's own default resolves it against the Work's main Doc). */
  renderSource?: (text: string, key: string | number) => React.ReactNode | null;
  /** Where an image file of a figure card is served (null: there is no way to show it). */
  figureUrl?: (file: string) => string | null;
  /** The library's entry for the work; null when the library does not list it (the server's answer still decides). */
  work: LibraryRef | null;
  /** The pane that holds this page: the workspace leave guard speaks only when this pane is switched or closed. */
  paneId?: number;
  onExit: () => void;
  /** The reading pane: a Doc at a structural anchor, or `page-<n>` for a PDF Doc. */
  onOpenDoc: (docId: string, anchor: string | null) => void;
  /** A page button's research skill (copilot/skill-launch.ts): the old-format graph's "re-read this paper" starts `read-a-paper` on this Work. */
  onStartSkill?: StartSkill;
  /** The page as the Copilot should see it (null when this view goes away). */
  onPage?: (page: ArgumentPage | null) => void;
  /** The Copilot's way into the view's own selection (null when this view goes away). */
  onControl?: (control: ArgumentModeControl | null) => void;
  /** A card (its id in this Work's argument.json) to have selected when the view opens (the argument library's jump to a card). */
  initialCard?: string | null;
}) {
  const { t } = useTranslation();
  const target = useMemo(() => givenTarget ?? workTarget(workId), [givenTarget, workId]);
  const { state, reload, refresh, refreshFailed, refreshing, adopt } = useArgumentFile(workId, true, target);
  const [selectedId, setSelectedId] = useState<string | null>(initialCard);
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;
  const stash = useRef<ArgumentCanvasStash>({}).current;
  const read = state.phase === "ready" ? state.read : null;
  // The last read: while a draft is open it keeps the panel up when a refresh finds the file unreadable (or the Work gone),
  // so the draft is not unmounted with it. The page behind is the error state meanwhile.
  const lastRead = useRef(read);
  if (read) lastRead.current = read;
  const file: SharedArgumentFile | null = read?.argument ?? null;
  const heading = chrome?.title ?? workHeading(workId, work);
  const writes = useArgumentWrites({ workId, read, adopt, refresh, target });
  const workDocIds = useMemo(() => work?.doc_ids ?? (work?.doc_id ? [work.doc_id] : []), [work]);
  const resolveSource = useSourceResolver(workDocIds[0] ?? null);
  const cite = read?.key ?? lastRead.current?.key ?? "";
  const workTitle = work?.title ?? workId;

  // the old-format graph, only when the Work has no file (read only). An old file that cannot be read is its own state: the
  // page says so (it is never "no graph"), and a new graph may still be started (it is a new file; the old one is untouched).
  const [legacy, setLegacy] = useState<LegacyGraphLoad | null>(null);
  const [legacyTry, setLegacyTry] = useState(0);
  const noFile = read !== null && read.argument === null;
  useEffect(() => {
    if (!noFile) {
      setLegacy(null);
      return;
    }
    // a target with no old format (a Paper) has no old graph to wait for: "no graph" is the answer at once
    if (!target.hasLegacy) {
      setLegacy({ kind: "ok", graph: null });
      return;
    }
    const controller = new AbortController();
    void fetchLegacyGraph(workId, controller.signal).then(
      (loaded) => !controller.signal.aborted && setLegacy(loaded),
      () => undefined
    );
    return () => controller.abort();
  }, [noFile, workId, legacyTry, target]);
  // the old file is written by the Shelf (cards taken along) and the Work merge: the read-only view follows it
  useEffect(() => {
    if (!noFile || !target.hasLegacy) return;
    return onLegacyArgumentGraphChanged(
      (id) => (id === workId || id === null) && setLegacyTry((n) => n + 1),
      () => setLegacyTry((n) => n + 1)
    );
  }, [noFile, workId, target]);
  const legacyGraph = legacy?.kind === "ok" ? legacy.graph : null;
  /** An old-format file with no card in it has nothing to protect or to show: the Work is treated as having no graph. */
  const legacyEmpty = legacyGraph !== null && legacyGraph.arguments.length === 0;
  const legacyHolds = legacyGraph !== null && !legacyEmpty;
  const legacyUnreadable = legacy?.kind === "corrupt" || legacy?.kind === "error" ? legacy : null;

  // ---- the check, kind against graph, Audit Notes -------------------------------------------------------------------- //
  const reading = read?.reading;
  // what the check reads: the file, reading.json and which image files are in figures/ (a referenced image that is missing is a finding)
  const checkKey = read && file ? `${read.fingerprint}|${JSON.stringify(read.reading)}|${read.figures.join("\n")}` : null;
  const { state: checkState, rerun } = useArgumentCheck(workId, checkKey, read?.fingerprint ?? null, target);
  // only the result for the file on screen (never the last run's, never one of another file)
  const check = checkState.phase === "done" ? checkState.check : null;
  // a hint the check already says is counted once (the check's line), in the chip and on the card alike
  const mismatches = useMemo(() => (file ? dedupeMismatches(kindMismatches(file), check?.findings ?? []) : []), [file, check]);
  const auditNotes = useMemo(() => (reading?.state === "ok" ? (reading.reading.audit ?? []).map((a) => ({ cards: a.cards, note: a.note })) : []), [reading]);
  const byId = useMemo(() => new Map((file?.arguments ?? []).map((a) => [a.id, a])), [file]);
  const titleOf = useCallback((id: string) => byId.get(id)?.title ?? id, [byId]);

  // ---- the drafts and their protection ------------------------------------------------------------------------------- //
  const [drafts, setDrafts] = useState<Record<string, DraftEntry>>({});
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  creatingRef.current = creating;
  const isDirty = (entry: DraftEntry) => !sameForm(entry.form, entry.initial);
  const dirtyKeys = Object.entries(drafts).filter(([, entry]) => isDirty(entry)).map(([key]) => key);
  const dirtyCount = dirtyKeys.length;
  const dirtyCountRef = useRef(0);
  dirtyCountRef.current = dirtyCount;
  const setEntry = useCallback((key: string, patch: Partial<DraftEntry> | ((e: DraftEntry) => DraftEntry)) => {
    setDrafts((all) => {
      const current = all[key];
      if (!current) return all;
      return { ...all, [key]: typeof patch === "function" ? patch(current) : { ...current, ...patch } };
    });
  }, []);
  const dropDraft = useCallback((key: string) => {
    setDrafts((all) => {
      if (!(key in all)) return all;
      const { [key]: _gone, ...rest } = all;
      return rest;
    });
  }, []);
  /** A draft that was only opened (nothing typed) leaves with the selection; one with text stays. */
  const dropIfClean = useCallback((key: string | null) => {
    if (key === null) return;
    const entry = draftsRef.current[key];
    if (entry && !isDirty(entry)) dropDraft(key);
  }, [dropDraft]);

  const selected = selectedId !== null ? (byId.get(selectedId) ?? null) : null;
  const panelKey = creating ? NEW : selectedId;
  const panelEntry = panelKey !== null ? (drafts[panelKey] ?? null) : null;
  // a card deleted elsewhere while its draft stays is still shown (the panel says so)
  const showPanel = creating ? panelEntry !== null : selectedId !== null && (selected !== null || panelEntry !== null);
  const unavailable =
    read === null && lastRead.current !== null && state.phase !== "loading"
      ? t(state.phase === "corrupt" ? "argument.edit.unavailableCorrupt" : state.phase === "not-found" ? "argument.edit.unavailableNotFound" : state.phase === "unusable" ? "argument.edit.unavailableUnusable" : "argument.edit.unavailableOther")
      : null;
  const panelFile = file ?? (panelEntry ? (lastRead.current?.argument ?? null) : null);
  const moved = !panelEntry?.base || creating || selected ? null : movedCard(file, panelEntry.base, panelEntry.baseEdges);
  const stale: "changed" | "gone" | "moved" | null = !panelEntry || !panelEntry.base || creating ? null : !selected ? (moved ? "moved" : "gone") : sameCard(selected, panelEntry.base) ? null : "changed";

  /** The question "discard the unsaved drafts?" being asked; `resolve` is what the waiting navigation is told. */
  const [leaveAsk, setLeaveAsk] = useState<{ count: number; resolve: (discard: boolean) => void } | null>(null);
  const leaveAskRef = useRef(leaveAsk);
  leaveAskRef.current = leaveAsk;
  const stayRef = useRef<HTMLButtonElement>(null);
  const askDiscard = useCallback((): Promise<boolean> => {
    if (dirtyCountRef.current === 0) return Promise.resolve(true);
    if (leaveAskRef.current) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => setLeaveAsk({ count: dirtyCountRef.current, resolve }));
  }, []);
  const answerLeave = (discard: boolean) => {
    leaveAskRef.current?.resolve(discard);
    leaveAskRef.current = null;
    setLeaveAsk(null);
  };
  // a question still open when the page goes away (the pane was closed some other way) is a no
  useEffect(() => () => leaveAskRef.current?.resolve(false), []);
  const exit = () => {
    void askDiscard().then((discard) => discard && onExit());
  };
  // leaving the page (a pane switch or close, the browser's Back, another Work's graph: the workspace guard, which answers
  // with the dialog, and refuses without one when the Copilot asked; closing the tab: the browser's own prompt)
  useEffect(() => {
    if (dirtyCount === 0) return;
    const off = registerWorkspaceLeaveGuard((origin) => (origin === "agent" ? dirtyCountRef.current === 0 : askDiscard()), { view: "library", ...(paneId === undefined ? {} : { paneId }) });
    const beforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      off();
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [dirtyCount > 0, paneId, askDiscard]);

  // ---- selection ------------------------------------------------------------------------------------------------------ //
  /** Select a card (or none). Drafts stay (decision 11); one that was only opened, never typed in, goes. */
  const choose = useCallback(
    (id: string | null) => {
      if (id === selectedIdRef.current && !creatingRef.current) return;
      dropIfClean(creatingRef.current ? NEW : selectedIdRef.current);
      setCreating(false);
      setSelectedId(id);
    },
    [dropIfClean]
  );
  const graphIds = useRef<string[] | null>(null);
  graphIds.current = file ? file.arguments.map((a) => a.id) : null;
  useEffect(() => {
    if (!onControl) return;
    onControl({
      select: (id) => {
        const decision = decideArgumentSelect(id, { argumentIds: graphIds.current, selectedId: selectedIdRef.current, creating: creatingRef.current, dirty: false });
        switch (decision.kind) {
          case "reject":
            return decision.outcome;
          case "noop":
            return { ok: true };
          case "select":
            choose(decision.id);
            return { ok: true };
          default: {
            const never: never = decision;
            return never;
          }
        }
      },
    });
    return () => onControl(null);
  }, [onControl, choose]);

  // the selection follows the card, not the read: it is dropped only when a file that was read no longer has it (a draft keeps its panel)
  useEffect(() => {
    if (file && selectedId !== null && !file.arguments.some((a) => a.id === selectedId) && !drafts[selectedId]) setSelectedId(null);
  }, [file, selectedId, drafts]);

  // Narrow pane (user decision 2026-10-12, see layout.ts): a panel too wide to sit beside the canvas floats over it.
  const rootRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(rootRef);
  const placement = panelPlacement(width, showPanel);
  const overlay = placement === "overlay";
  const coverRight = overlay ? Math.max(0, Math.min(PANEL_WIDTH, (width ?? PANEL_WIDTH + 60) - 60)) : 0;
  // Closing the panel drops the selection; the keyboard goes back to the node of the card that was open (never to the page behind)
  const refocus = useRef<string | null>(null);
  const closePanel = useCallback(() => {
    const active = document.activeElement;
    const inPanel = !!rootRef.current?.querySelector('[data-ui="argument-detail"]')?.contains(active);
    if (selectedIdRef.current !== null && (inPanel || !active || active === document.body)) refocus.current = selectedIdRef.current;
    choose(null);
  }, [choose]);
  const focusNode = useCallback((id: string) => {
    requestAnimationFrame(() => [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-ui="argument-node"]') ?? [])].find((node) => node.getAttribute("data-ui-key") === id)?.focus());
  }, []);
  useEffect(() => {
    const id = refocus.current;
    if (selectedId !== null || id === null) return;
    refocus.current = null;
    [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-ui="argument-node"]') ?? [])].find((node) => node.getAttribute("data-ui-key") === id)?.focus();
  }, [selectedId]);
  // Esc closes a floating panel. An open check popover takes the first Esc, and so does any layer above the panel; a text field keeps its own.
  useEffect(() => {
    if (!overlay) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // Esc in a text field belongs to the field (a draft being typed is not lost to a stray key)
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) return;
      if (document.querySelector('[data-ui="argument-check-popover"], [data-ui="argument-role-chooser"], [data-ui="command-palette"], [role="dialog"][aria-modal="true"]')) return;
      closePanel();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [overlay, closePanel]);

  // ---- what the Copilot sees --------------------------------------------------------------------------------------------- //
  const pagePhase =
    state.phase === "ready" ? (file ? "ready" : legacy === null ? "loading" : legacyHolds ? "legacy" : legacyUnreadable ? "error" : "empty") : state.phase === "unusable" ? "error" : state.phase;
  // an error page says why: the old-format graph could not be read, or the Work cannot have an argument folder (never "a server failure")
  const pageDetail = state.phase === "unusable" ? ("no_cite_key" as const) : state.phase === "ready" && !file && legacyUnreadable ? (legacyUnreadable.kind === "corrupt" ? ("legacy_corrupt" as const) : ("legacy_unreachable" as const)) : undefined;
  const page = useMemo(
    () => captureArgumentPage({ workId, title: work?.title ?? workId, phase: pagePhase, graph: file, fingerprint: read?.fingerprint ?? null, selectedId, stale: refreshFailed, ...(pageDetail ? { detail: pageDetail } : {}) }),
    [workId, work?.title, pagePhase, file, read?.fingerprint, selectedId, refreshFailed, pageDetail]
  );
  useEffect(() => {
    onPage?.(page);
  }, [page, onPage]);
  useEffect(() => () => onPage?.(null), [onPage]);

  // ---- writes ------------------------------------------------------------------------------------------------------------- //
  const undoNotice = useRef<number | null>(null);
  /** A later successful write ends the chance to undo the delete before it (the undo would only find a changed file). */
  const settleUndo = () => {
    if (undoNotice.current !== null) writes.dismiss(undoNotice.current);
    undoNotice.current = null;
  };
  const startEdit = (card: SharedArgument) => setDrafts((all) => (all[card.id] ? all : { ...all, [card.id]: { form: formOf(card), initial: formOf(card), base: card, baseEdges: edgesAround(file, card.id), conflict: false, messages: [], reserved: null, clashes: {} } }));
  /** The id a new card, or a card whose kind changed, will get: chosen once per kind and kept, so what the panel announces is what is saved. */
  const reserve = (entry: DraftEntry, form: CardForm): DraftEntry["reserved"] => {
    if (entry.base !== null && entry.base.kind === form.kind) return null;
    if (entry.reserved && entry.reserved.kind === form.kind) return entry.reserved;
    const there = file ?? emptyArgumentFile(cite, workTitle);
    const rest = { ...there, arguments: there.arguments.filter((a) => a.id !== entry.base?.id) };
    return { kind: form.kind, id: nextCardId(rest, form.kind) };
  };
  const startCreate = () => {
    dropIfClean(creatingRef.current ? NEW : selectedIdRef.current);
    setSelectedId(null);
    setCreating(true);
    // a Work without a file starts with its main End (the schema wants exactly one, so nothing else can be the first card)
    setDrafts((all) => {
      if (all[NEW]) return all;
      const form = startForm(!file);
      return { ...all, [NEW]: { form, initial: form, base: null, conflict: false, messages: [], reserved: reserve({ form, initial: form, base: null, conflict: false, messages: [], reserved: null, clashes: {} }, form), clashes: {} } };
    });
  };
  const discardDraft = (key: string) => {
    dropDraft(key);
    if (key === NEW) setCreating(false);
  };

  // ---- asking before a save or a delete leaves something dangling ----------------------------------------------------------- //
  /** The question "this will leave N things pointing at nothing, go on?" being asked (the app's Dialog). */
  const [lossAsk, setLossAsk] = useState<{ title: string; lines: string[]; outline: OutlineImpact | undefined; changed: boolean; confirmLabel: string; resolve: (go: boolean) => void } | null>(null);
  const lossAskRef = useRef(lossAsk);
  lossAskRef.current = lossAsk;
  useEffect(() => () => lossAskRef.current?.resolve(false), []);
  /**
   * Asks the server what going away (or being renamed) of these card ids leaves dangling outside the card (proposal and Paper
   * references, link-list links and Audit Notes, the Work's own reading.json) and, when any of it is not zero, or not known, asks
   * the person first. Nothing found: true at once, no dialog. `always` asks even then (a clear).
   */
  const confirmLoss = async (spec: { title: string; ask: { gone: string[]; renamed: string[] }; confirmLabel: string; cards: string; intro?: string[]; always?: boolean }): Promise<boolean> => {
    const linesOf = (load: Awaited<ReturnType<typeof target.impact>>): string[] => [...(spec.intro ?? []), ...(load.kind === "ok" ? impactLines(t, load.impact, spec.cards) : [t(target.texts?.impactFailed ?? "argument.edit.impact.unknown")])];
    const outlineOf = (load: Awaited<ReturnType<typeof target.impact>>): OutlineImpact | undefined => (load.kind === "ok" ? load.impact.outline : undefined);
    const first = await target.impact(spec.ask);
    if (!spec.always && first.kind === "ok" && !impactNeedsAsking(first.impact)) return true;
    let lines = linesOf(first);
    let outline = outlineOf(first);
    let changed = false;
    // What the person agrees to is what they were shown: after the answer the numbers are read once more, and if they are not
    // the ones on the dialog (something cited the card in between) nothing is written; the dialog shows the new ones and asks again.
    for (;;) {
      const go = await new Promise<boolean>((resolve) => setLossAsk({ title: spec.title, lines, outline, changed, confirmLabel: spec.confirmLabel, resolve }));
      if (!go) return false;
      const load = await target.impact(spec.ask);
      const now = linesOf(load);
      const nowOutline = outlineOf(load);
      // the sentences AND the listed entries (an entry that moved or was added without changing a count is also a change)
      if (now.length === lines.length && now.every((line, i) => line === lines[i]) && JSON.stringify(nowOutline) === JSON.stringify(outline)) return true;
      lines = now;
      outline = nowOutline;
      changed = true;
    }
  };
  const answerLoss = (go: boolean) => {
    lossAskRef.current?.resolve(go);
    lossAskRef.current = null;
    setLossAsk(null);
  };

  const saveDraft = async (key: string): Promise<PanelSaveOutcome> => {
    const entry = draftsRef.current[key];
    if (!entry) return { kind: "refused", messages: [] };
    const reserved = reserve(entry, entry.form);
    // A card whose kind changed gets a new id: the old one disappears from the file. What cites it from outside the Work's own
    // folder is told first (the Work's own reading.json follows the new id in the same write).
    const wouldBe = entry.base && file ? draftFile(file, cite, workTitle, entry.form, entry.base.id, undefined, reserved?.id ?? null) : null;
    if (wouldBe?.renamedFrom) {
      const go = await confirmLoss({ title: t("argument.edit.impact.titleKind", { from: wouldBe.renamedFrom, to: wouldBe.id }), ask: { gone: [], renamed: [wouldBe.renamedFrom] }, confirmLabel: t("argument.edit.impact.confirmSave"), cards: t("argument.edit.impact.cardsRenamed") });
      if (!go) return { kind: "cancelled" };
    }
    // The card changing (or going) under the form is judged on the file the write runs on, not the one at click time: a Save
    // queued behind another write must not put the draft's old fields over what was written elsewhere meanwhile.
    let madeId: string | null = null;
    const outcome = await writes.commit((f): CardEditResult<{ id: string; renames: { from: string; to: string }[] }> | StaleEdit => {
      if (entry.base) {
        const stored = f?.arguments.find((a) => a.id === entry.base!.id);
        // a card deleted elsewhere is only put back after the person re-applied (the draft then has no base)
        if (!stored || !sameCard(stored, entry.base)) return STALE;
      }
      const made = draftFile(f, cite, workTitle, entry.form, entry.base?.id ?? null, undefined, reserved?.id ?? null);
      const problems = fileProblems(made.file);
      if (problems.length > 0) return { ok: false, rejection: invalidRejection(problems) };
      madeId = made.id;
      return { ok: true, file: made.file, id: made.id, renames: made.renames };
    });
    if (outcome.kind === "partial" && madeId !== null) {
      // the card is saved under its new id, reading.json still names the old one: the draft is done, the person is told what is left to do
      settleUndo();
      dropDraft(key);
      setCreating(false);
      setSelectedId(madeId);
      writes.notify("danger", t("argument.edit.writePartial"), { ttl: 0 });
      return { kind: "ok" };
    }
    if (outcome.kind === "ok") {
      settleUndo();
      dropDraft(key);
      setCreating(false);
      setSelectedId(outcome.id);
      if (outcome.reading === "unusable") writes.notify("warning", t("argument.edit.impact.readingLeft"));
      return { kind: "ok" };
    }
    if (outcome.kind === "conflict") {
      setEntry(key, { conflict: true, messages: [] });
      if (outcome.uncertain) writes.notify("danger", t("argument.edit.writeUncertain"), { ttl: 0 });
      return { kind: "conflict" };
    }
    const messages = outcome.kind === "rejected" ? rejectionMessages(t, outcome.rejection) : outcome.kind === "invalid" ? serverInvalidText(t, outcome.problems, outcome.more, outcome.detail) : [writes.failureText(outcome) ?? ""];
    setEntry(key, { messages });
    return { kind: "refused", messages };
  };
  /**
   * After a conflict or a card changed elsewhere: read the file again and base the draft on the card as it is now; the text
   * stays. A field both sides changed keeps the person's text and is marked with what the other writer wrote. A card deleted
   * elsewhere is put back with the id it had (its links are not restored: they went with the card).
   */
  const reapply = async (key: string) => {
    const fresh = await writes.reload();
    if (!fresh) return;
    const before = draftsRef.current[key]?.base ?? null;
    // a card whose kind was changed elsewhere has another id now: the draft follows it, it is not a deleted card
    const now = before ? (fresh.argument?.arguments.find((a) => a.id === before.id) ?? movedCard(fresh.argument, before, draftsRef.current[key]?.baseEdges)) : null;
    const newKey = now ? now.id : key;
    setDrafts((all) => {
      const e = all[key];
      if (!e) return all;
      const rebased = rebaseForm(e.form, e.base, now);
      const next = { ...e, form: rebased.form, initial: now ? formOf(now) : e.initial, base: now, baseEdges: now ? edgesAround(fresh.argument, now.id) : e.baseEdges, conflict: false, messages: [], clashes: rebased.clashes, reserved: now || !before ? e.reserved : { kind: before.kind, id: before.id } };
      const { [key]: _old, ...rest } = all;
      return { ...rest, [newKey]: next };
    });
    if (newKey !== key) setSelectedId(newKey);
  };
  const linkEdge = async (edge: SharedEdge) => {
    const outcome = await writes.perform((f) => (f ? addCardEdge(f, edge) : STALE));
    if (outcome.kind === "ok") settleUndo();
  };
  const unlinkEdge = async (edge: SharedEdge) => {
    const outcome = await writes.perform((f) => (f ? removeCardEdge(f, edge) : STALE));
    if (outcome.kind === "ok") settleUndo();
  };
  const undoDelete = async (removed: Parameters<typeof restoreCard>[1], after: NonNullable<typeof lastRead.current>) => {
    // applied to the file the delete produced, naming its fingerprint: a file changed since then is a conflict, never overwritten
    const outcome = await writes.commit((f) => (f ? restoreCard(f, removed) : STALE), after);
    if (outcome.kind === "ok") {
      writes.notify("info", t("argument.edit.undone", { title: removed.card && "title" in removed.card ? removed.card.title : removed.card.id }));
      // the restored card is shown, unless a form is open in the panel (typed or only opened): the person's form is not swapped
      // for it. A draft whose panel is closed is not an open form; it stays in the drafts, untouched.
      const openKey = creatingRef.current ? NEW : selectedIdRef.current;
      const formOpen = openKey !== null && draftsRef.current[openKey] !== undefined;
      if (removed.list === "argument" && !formOpen) choose(removed.card.id);
    } else if (outcome.kind === "conflict") writes.notify("danger", t("argument.edit.undoFailedChanged"), { ttl: 15000 });
    else writes.notify("danger", writes.failureText(outcome) ?? "");
  };
  const removeCard = async (id: string) => {
    // Delete stays undoable, but the proposals, Papers, links and notes of the library that name the card cannot be put back by
    // the undo (they were never touched): when any exist the person is told first.
    const go = await confirmLoss({ title: t("argument.edit.impact.titleDelete", { title: titleOf(id) }), ask: { gone: [id], renamed: [] }, confirmLabel: t("argument.edit.delete"), cards: t("argument.edit.impact.cardsDeleted") });
    if (!go) return;
    const outcome = await writes.perform((f) => (f ? deleteCard(f, id) : STALE));
    if (outcome.kind !== "ok") return;
    settleUndo();
    dropDraft(id);
    setCreating(false);
    setSelectedId(null);
    // the button that was clicked is gone: the keyboard stays in this view (Ctrl/Cmd+Z undoes only from inside it)
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body) rootRef.current?.focus({ preventScroll: true });
    });
    const { removed } = outcome;
    const title = "title" in removed.card ? removed.card.title : removed.card.id;
    const after = { ...(writes.latest.current ?? read!), argument: outcome.file, fingerprint: outcome.fingerprint };
    undoNotice.current = writes.notify("info", t("argument.edit.deleted", { title, e: removed.edges.length }), {
      ttl: 8000,
      action: { label: t("argument.edit.undo"), run: () => void undoDelete(removed, after) },
    });
  };

  /** The page's Clear: removes `argument.json` (reading.json and figures/ stay), after the person saw what it takes with it. */
  const clearGraph = async () => {
    if (!file || !read || read.fingerprint === null) return;
    const fingerprint = read.fingerprint;
    const go = await confirmLoss({
      title: t("argument.edit.clear.title"),
      ask: { gone: [...file.arguments.map((a) => a.id), ...file.figures.map((f) => f.id)], renamed: [] },
      confirmLabel: t("argument.edit.clearConfirm"),
      cards: t("argument.edit.impact.cardsAll"),
      always: true,
      intro: [t(target.texts?.clearScope ?? "argument.edit.clear.scope", { cards: t("argument.edit.clear.cards", { count: file.arguments.length }), figures: t("argument.edit.clear.figures", { count: file.figures.length }), edges: t("argument.edit.clear.edges", { count: file.edges.length }) })],
    });
    if (!go) return;
    const outcome = await writes.clear(fingerprint);
    if (outcome.kind !== "ok") return;
    settleUndo();
    setCreating(false);
    setSelectedId(null);
    writes.notify("info", t("argument.edit.clear.done"));
  };
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!menuOpen) return;
    const press = (e: PointerEvent) => {
      if (!(e.target instanceof Node) || !rootRef.current?.querySelector('[data-ui="argument-more-anchor"]')?.contains(e.target)) setMenuOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("keydown", key);
    };
  }, [menuOpen]);

  // The notices float at the bottom centre of the canvas column, raised over the canvas legend when that is in the way
  const noticesRef = useRef<HTMLDivElement>(null);
  const noticeCount = writes.notices.length;
  useLayoutEffect(() => {
    const box = noticesRef.current;
    if (!box) return;
    const legend = box.parentElement?.querySelector<HTMLElement>(".lg-legend:not([hidden])");
    const main = box.parentElement?.getBoundingClientRect();
    const lift = legend && main ? Math.max(0, main.bottom - legend.getBoundingClientRect().top) + 8 : 22;
    box.style.setProperty("--ag-toast-bottom", `${Math.max(22, Math.round(lift))}px`);
  }, [noticeCount, width, showPanel]);
  // Undo is reachable from the keyboard: Tab reaches the notice, and so does Ctrl/Cmd+Z while a delete can still be undone,
  // the focus is inside this view and not in a text field.
  const undoRef = useRef<(() => void) | null>(null);
  undoRef.current = (() => {
    const live = writes.notices.find((n) => n.id === undoNotice.current && n.action);
    return live?.action ? () => { writes.dismiss(live.id); live.action?.run(); } : null;
  })();
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z" || e.defaultPrevented || !undoRef.current) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (!target || !rootRef.current?.contains(target)) return;
      if (target.closest("input, textarea, select, [contenteditable]") || target.closest('[role="dialog"]')) return;
      e.preventDefault();
      undoRef.current();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  // a drag on the canvas: the role is chosen where it was dropped
  const [chooser, setChooser] = useState<{ from: string; to: string; at: { x: number; y: number } } | null>(null);
  const connect = useCallback(
    (from: string, to: string, at: { x: number; y: number }) => {
      if (from === to) {
        writes.notify("warning", t("argument.edit.selfLoop"));
        return;
      }
      setChooser({ from, to, at });
    },
    [writes.notify, t]
  );
  const roleName = (r: SharedEdgeRole) => ROLE_NAME[r];

  // ---- what the panel and the canvas are told ------------------------------------------------------------------------------ //
  const hintsOf = (id: string) => [
    ...(check?.findings.filter((f) => f.cards.includes(id)).map((f) => ({ severity: f.severity, text: f.message, fromCheck: true })) ?? []),
    ...mismatches.filter((m) => m.id === id).map((m) => ({ severity: "warning" as const, text: t(`argument.check.mismatch.${m.code}`, { title: titleOf(id) }) })),
  ];
  const marks = useMemo(() => {
    const findings = new Map<string, number>();
    for (const f of check?.findings ?? []) for (const id of f.cards) findings.set(id, (findings.get(id) ?? 0) + 1);
    for (const m of mismatches) findings.set(m.id, (findings.get(m.id) ?? 0) + 1);
    const outline = outlineUses ? new Map([...outlineUses].map(([id, entries]) => [id, entries.map((e) => e.id)])) : undefined;
    return { findings, drafts: new Set(dirtyKeys.filter((k) => k !== NEW)), ...(outline ? { outline } : {}) };
  }, [check, mismatches, dirtyKeys.join("\n"), outlineUses]);
  const panelCardId = selected?.id ?? panelEntry?.base?.id ?? null;
  const readNotes = reading?.state === "ok" ? reading.reading : null;
  const hasCards = !!file && file.arguments.length > 0;
  // An old-format graph is shown read only while there is nothing of the person's own to show beside it; a draft keeps its panel
  const showLegacy = noFile && legacyHolds && dirtyCount === 0 && !creating;
  const canCreate = file !== null || (noFile && legacy !== null && !legacyHolds);

  return (
    <div className="explore-root" ref={rootRef} tabIndex={-1} style={{ outline: "none" }} data-ui="argument-graph-view" data-ui-key={workId} data-phase={state.phase} data-format={showLegacy ? "legacy" : "shared"}>
      <div className="explore-header ag-header" data-ui="argument-graph-header">
        <ActionButton unstyled mode="icon" iconSize="small" iconName="arrow-left" className="btn icon ghost" data-ui="argument-return-to-library" label={t("argument.view.back")} tooltip={t("argument.view.backTooltip")} onClick={exit} />
        <div className="explore-context">
          <div className="explore-eyebrow">
            <span>{chrome?.eyebrow ?? t("shell.nav.library")}</span>
            <Icon name="chevron-right" cls="ico-sm" />
            <span style={{ color: "var(--accent)" }}>{chrome?.crumb ?? t("argument.view.breadcrumb")}</span>
          </div>
          <div className="explore-title" data-ui="argument-graph-title" title={heading}>
            {heading}
          </div>
        </div>
        <div className="history-buttons ag-header-actions">
          {file && (
            <span className="history-count mono" data-ui="argument-graph-counts">
              {t("argument.view.argCount", { count: file.arguments.length })} · {t("argument.view.edgeCount", { count: file.edges.length })}
            </span>
          )}
          {showLegacy && (
            <span className="ag-audit-chip warn" data-ui="argument-legacy-chip">
              <Icon name="lock" cls="ico-sm" />
              {t("argument.legacy.chip")}
            </span>
          )}
          {dirtyCount > 0 && (
            <span className="ag-audit-chip warn" data-ui="argument-draft-count" data-count={dirtyCount}>
              <Icon name="pencil-line" cls="ico-sm" />
              {t("argument.edit.draftCount", { count: dirtyCount })}
            </span>
          )}
          {hasCards && <CheckPopover state={checkState} mismatches={mismatches.map((m) => ({ ...m, title: titleOf(m.id) }))} auditNotes={auditNotes} readingAbsent={target.hasReading && reading?.state === "absent"} titleOf={titleOf} onSelect={choose} onRerun={rerun} />}
          {file && (
            <div className="ag-chip-anchor" data-ui="argument-more-anchor">
              <ActionButton unstyled mode="icon" iconSize="small" iconName="more" className="btn icon ghost" data-ui="argument-more-menu" label={t("argument.edit.more")} tooltip={t("argument.edit.more")} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)} />
              {menuOpen && (
                <div className="ag-audit-pop ag-menu" role="menu" data-ui="argument-more-list" aria-label={t("argument.edit.more")}>
                  <button type="button" role="menuitem" className="ag-audit-row sev-error" data-ui="clear-argument-graph" disabled={writes.writing} onClick={() => { setMenuOpen(false); void clearGraph(); }}>
                    <Icon name="trash-2" cls="ico-sm" />
                    <span>{t("argument.edit.clear.menu")}</span>
                  </button>
                </div>
              )}
            </div>
          )}
          {canCreate && (
            <ActionButton mode="text" label={t("argument.view.newArg")} tooltip={t("argument.edit.newArgTooltip")} data-ui="create-argument" onClick={startCreate}>
              <Icon name="plus" cls="ico-sm" />
              {t("argument.view.newArg")}
            </ActionButton>
          )}
        </div>
      </div>

      {refreshFailed && (
        <div className="ag-refresh-failed" data-ui="argument-graph-refresh-failed">
          <InlineMessage tone="warning" uiId="argument-graph-refresh-failed-message">
            {t("argument.view.state.refreshFailed")}{" "}
            <ActionButton mode="text" label={t("argument.view.state.retry")} tooltip={t("argument.view.state.retry")} data-ui="retry-argument-graph-refresh" busy={refreshing} busyLabel={t("argument.view.state.retrying")} onClick={refresh}>
              {t("argument.view.state.retry")}
            </ActionButton>
          </InlineMessage>
        </div>
      )}

      {showLegacy && legacyGraph ? (
        <LegacyGraphView graph={legacyGraph} workId={workId} onOpenSource={onOpenDoc} {...(onStartSkill ? { onReread: () => onStartSkill("read-a-paper", [{ kind: "work", id: workId, label: launchLabel(workTitle) }]) } : {})} />
      ) : (
        <div className="view-row ag-view-row" data-layout={placement}>
          <div className="lib-main" data-ui="argument-main">
            {(state.phase === "loading" || (noFile && legacy === null)) && (
              <div className="cg-loading" role="status" aria-live="polite" data-ui="argument-graph-loading">
                <div className="cg-spinner" />
                <div className="cg-loading-t">{t("argument.view.state.loading")}</div>
              </div>
            )}
            {state.phase === "not-found" && (
              <div className="empty-state" role="alert" data-ui="argument-graph-not-found">
                <Icon name="info" cls="ico-lg" />
                <h3>{t("argument.view.state.notFound")}</h3>
                <p>{t("argument.view.state.notFoundHint")}</p>
                <ActionButton mode="text" label={t("argument.view.back")} tooltip={t("argument.view.back")} data-ui="argument-not-found-return" onClick={onExit}>
                  {t("argument.view.back")}
                </ActionButton>
              </div>
            )}
            {state.phase === "unusable" && (
              <div className="empty-state" role="alert" data-ui="argument-graph-unusable">
                <Icon name="info" cls="ico-lg" />
                <h3>{t("argument.view.state.unusable")}</h3>
                <p>{t("argument.view.state.unusableHint")}</p>
              </div>
            )}
            {state.phase === "corrupt" && (
              <div className="empty-state" role="alert" data-ui="argument-graph-corrupt">
                <Icon name="info" cls="ico-lg" />
                <h3>{t("argument.view.state.corrupt")}</h3>
                <p>{t("argument.view.state.corruptHint")}</p>
                <ActionButton mode="text" label={t("argument.view.state.retry")} tooltip={t("argument.view.state.retry")} data-ui="retry-argument-graph" onClick={reload}>
                  {t("argument.view.state.retry")}
                </ActionButton>
              </div>
            )}
            {state.phase === "error" && (
              <div className="empty-state" role="alert" data-ui="argument-graph-error">
                <Icon name="info" cls="ico-lg" />
                <h3>{t("argument.view.state.error")}</h3>
                <p>{t(state.unreachable ? "argument.view.state.errorUnreachable" : "argument.view.state.errorOther")}</p>
                <ActionButton mode="text" label={t("argument.view.state.retry")} tooltip={t("argument.view.state.retry")} data-ui="retry-argument-graph" onClick={reload}>
                  {t("argument.view.state.retry")}
                </ActionButton>
              </div>
            )}
            {noFile && legacyHolds && !showLegacy && (
              <div className="ag-refresh-failed" data-ui="argument-legacy-with-draft">
                <InlineMessage tone="warning" uiId="argument-legacy-with-draft-message">
                  {t("argument.legacy.withDraft")}
                </InlineMessage>
              </div>
            )}
            {noFile && legacy !== null && !legacyHolds && (
              <div className="empty-state" role={legacyUnreadable ? "alert" : undefined} data-ui={legacyUnreadable ? "argument-legacy-unreadable" : "argument-graph-empty"} data-kind={legacyUnreadable?.kind}>
                <Icon name={legacyUnreadable ? "info" : "workflow"} cls="ico-lg" />
                <h3>{t(legacyUnreadable ? "argument.legacy.unreadableTitle" : (target.texts?.emptyTitle ?? "argument.view.state.emptyTitle"))}</h3>
                <p>{t(legacyUnreadable ? (legacyUnreadable.kind === "corrupt" ? "argument.legacy.unreadableCorrupt" : legacyUnreadable.unreachable ? "argument.legacy.unreadableUnreachable" : "argument.legacy.unreadableError") : (target.texts?.emptyHint ?? "argument.view.state.emptyHint"))}</p>
                {legacyUnreadable && (
                  <p>
                    <ActionButton mode="text" label={t("argument.view.state.retry")} tooltip={t("argument.view.state.retry")} data-ui="retry-argument-legacy" onClick={() => { setLegacy(null); setLegacyTry((n) => n + 1); }}>
                      {t("argument.view.state.retry")}
                    </ActionButton>
                  </p>
                )}
                {legacyEmpty && <p data-ui="argument-legacy-empty-file">{t("argument.legacy.emptyFile")}</p>}
                <ActionButton mode="text" appearance="primary" label={t("argument.view.newEnd")} tooltip={t("argument.edit.newArgTooltip")} data-ui="create-first-argument" onClick={startCreate}>
                  {t("argument.view.newEnd")}
                </ActionButton>
              </div>
            )}
            {file && hasCards && <ArgumentGraphCanvas file={file} marks={marks} selectedId={selectedId} onSelect={choose} stash={stash} sceneKey={workId} coverRight={coverRight} onConnect={connect} />}
            <div className="ag-notices" ref={noticesRef} role="region" aria-label={t("argument.edit.notices")} aria-live="polite" data-ui="argument-notices">
              {writes.notices.map((n) => (
                <div key={n.id} className={`ag-toast view-in ${n.tone}`} data-ui="argument-notice" data-ui-key={n.id} role={n.tone === "danger" ? "alert" : "status"}>
                  <Icon name={n.tone === "info" ? "info" : "triangle-alert"} cls="ico-sm" />
                  <span className="ag-toast-text">{n.text}</span>
                  {n.action && (
                    <ActionButton
                      unstyled
                      mode="text"
                      className="plan-undo-btn"
                      label={n.action.label}
                      tooltip={n.action.label}
                      data-ui="argument-notice-action"
                      data-ui-key={n.id}
                      onClick={() => {
                        writes.dismiss(n.id);
                        n.action?.run();
                      }}
                    >
                      {n.action.label}
                    </ActionButton>
                  )}
                  <ActionButton unstyled mode="icon" iconName="x" className="plan-undo-x" data-ui="dismiss-argument-notice" data-ui-key={n.id} label={t("argument.edit.dismiss")} tooltip={t("argument.edit.dismiss")} onClick={() => writes.dismiss(n.id)} />
                </div>
              ))}
            </div>
          </div>

          {showPanel && panelKey !== null && (
            <ArgumentPanel
              key={creating ? NEW : (selectedId ?? "none")}
              workId={workId}
              file={panelFile}
              cite={cite}
              workTitle={workTitle}
              card={creating ? null : selected}
              entry={panelEntry}
              isNew={creating}
              hints={creating || !panelCardId ? [] : hintsOf(panelCardId)}
              auditNotes={panelCardId ? (readNotes?.audit ?? []).filter((a) => a.cards.includes(panelCardId)).map((a) => a.note) : []}
              {...(outlineUses && outlineVersion && panelCardId && !creating
                ? { outline: { version: outlineVersion, entries: outlineUses.get(panelCardId) ?? [], ...(onOpenOutlineEntry ? { onOpen: onOpenOutlineEntry } : {}) } }
                : {})}
              references={panelCardId ? (readNotes?.references ?? []).filter((r) => r.card === panelCardId).map((r) => r.entry) : []}
              resolveSource={resolveSource}
              {...(renderSource ? { renderSource } : {})}
              {...(figureUrl ? { figureUrl } : {})}
              {...(target.texts?.figureNoImage ? { figureNoImage: target.texts.figureNoImage } : {})}
              stale={stale}
              movedTo={moved?.id ?? null}
              onOpenSource={onOpenDoc}
              onSelect={choose}
              onClose={closePanel}
              overlay={overlay}
              busy={writes.writing || unavailable !== null}
              unavailable={unavailable}
              onStartEdit={() => selected && startEdit(selected)}
              onChange={(form: CardForm) => setEntry(panelKey, (e) => ({ ...e, form, messages: [], reserved: reserve(e, form) }))}
              onSave={() => saveDraft(panelKey)}
              onDiscard={() => discardDraft(panelKey)}
              onDelete={() => selected && void removeCard(selected.id)}
              onAddEdge={(e) => void linkEdge(e)}
              onRemoveEdge={(e) => void unlinkEdge(e)}
              onReapply={() => reapply(panelKey)}
            />
          )}
        </div>
      )}

      {chooser && file && (
        <RoleChooser
          from={titleOf(chooser.from)}
          to={titleOf(chooser.to)}
          at={chooser.at}
          taken={new Set(file.edges.filter((e) => e.from === chooser.from && e.to === chooser.to).map((e) => e.role))}
          roleName={roleName}
          onCancel={({ restoreFocus }) => {
            const source = chooser.from;
            setChooser(null);
            if (restoreFocus) focusNode(source);
          }}
          onChoose={(role) => {
            const edge = { from: chooser.from, to: chooser.to, role };
            setChooser(null);
            focusNode(edge.from);
            void linkEdge(edge);
          }}
        />
      )}

      {lossAsk && (
        <Dialog
          title={lossAsk.title}
          uiId="argument-impact-dialog"
          closeLabel={t("argument.view.panel.close")}
          onClose={() => answerLoss(false)}
          width={460}
          footer={
            <>
              <ActionButton mode="text" label={t("argument.edit.impact.cancel")} data-ui="cancel-argument-impact" onClick={() => answerLoss(false)}>
                {t("argument.edit.impact.cancel")}
              </ActionButton>
              <ActionButton mode="text" appearance="primary" tone="danger" label={lossAsk.confirmLabel} data-ui="confirm-argument-impact" onClick={() => answerLoss(true)}>
                {lossAsk.confirmLabel}
              </ActionButton>
            </>
          }
        >
          <div data-ui="argument-impact-body">
            {lossAsk.changed && (
              <p data-ui="argument-impact-changed" role="status">
                <strong>{t("argument.edit.impact.changed")}</strong>
              </p>
            )}
            {lossAsk.lines.map((line, i) => (
              <p key={i} data-ui="argument-impact-line">
                {line}
              </p>
            ))}
            {lossAsk.outline && lossAsk.outline.entries.length > 0 && (
              <details className="argument-impact-outline" data-ui="argument-impact-outline">
                <summary>{t("argument.edit.impact.outlineShow", { count: lossAsk.outline.count ?? lossAsk.outline.entries.length })}</summary>
                <ul>
                  {lossAsk.outline.entries.map((entry, i) => (
                    <li key={i} data-ui="argument-impact-outline-entry">
                      {t("argument.edit.impact.outlineEntry", { version: entry.version, where: [entry.section, entry.subsection].filter((x) => x !== null).join(" / ") || "—", id: entry.id })}
                    </li>
                  ))}
                  {lossAsk.outline.entriesOmitted !== undefined && <li data-ui="argument-impact-outline-more">{t("argument.edit.impact.outlineMore", { count: lossAsk.outline.entriesOmitted })}</li>}
                </ul>
              </details>
            )}
          </div>
        </Dialog>
      )}

      {leaveAsk && (
        <Dialog
          title={t("argument.edit.leave.title")}
          uiId="argument-leave-dialog"
          closeLabel={t("argument.view.panel.close")}
          onClose={() => answerLeave(false)}
          width={420}
          initialFocusRef={stayRef}
          footer={
            <>
              <ActionButton ref={stayRef} mode="text" label={t("argument.edit.leave.stay")} data-ui="keep-editing-argument" onClick={() => answerLeave(false)}>
                {t("argument.edit.leave.stay")}
              </ActionButton>
              <ActionButton mode="text" appearance="primary" tone="danger" label={t("argument.edit.leave.discard")} data-ui="discard-argument-drafts" onClick={() => { setDrafts({}); setCreating(false); answerLeave(true); }}>
                {t("argument.edit.leave.discard")}
              </ActionButton>
            </>
          }
        >
          <p data-ui="argument-leave-body">{t("argument.edit.leave.body", { count: leaveAsk.count })}</p>
        </Dialog>
      )}
    </div>
  );
}
