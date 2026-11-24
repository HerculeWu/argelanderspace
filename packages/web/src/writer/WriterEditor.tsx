/**
 * Stage 10 Writer — the cell editor: topbar (back/title/save state/template/
 * Info/Preamble/Export), collapsible outline (left) and tool panel (right),
 * the cell flow with hover tools and between-cell add rows, add/type menus,
 * caret-aware insertion for \cite keys and labels, debounced autosave through
 * the real REST api (M2b), and client-side single-.tex export (M3 → server
 * zip).
 *
 * Data layer (plans precedent): the whole manuscript is held in state; every
 * edit is an optimistic local update plus a debounced (~800 ms) whole-doc PUT
 * through a serial write chain (rapid edits coalesce into the latest
 * snapshot). Success adopts the response's bumped rev; a 409 adopts the
 * server's current document (the 409 body carries it) and toasts a conflict
 * note; other failures mark the save state `error`. `writer.changed` events
 * for the open id trigger a refetch — deferred (rev-write-session) while a
 * local write/debounce is in flight; deletion of the open doc returns to the
 * list with a note.
 */

import { memo, useDeferredValue, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActionButton, Select } from "../ui";
import {
  defaultCellData,
  diffManuscriptDraft,
  rebaseManuscriptDraft,
  writerNumberingForDraft,
  type CellType,
  type WriterManuscript,
  type WriterNumberingResponse,
  type WriterTemplate,
} from "@argelanderspace/contracts";
import {
  exportUrl,
  fetchManuscript,
  fetchNumbering,
  fetchTemplates,
  putManuscript,
  type PutManuscriptResult,
  refreshNumbering,
  uploadAsset,
} from "../api/writer";
import { onWriterChanged } from "../api/ws";
import { useUnsavedSource } from "../argelander/leave-dialog";
import { createRevWriteSession } from "../lib/rev-write-session";
import {
  fileSlug,
  newCellId,
  newCommentId,
  randomLabel,
  withEnsuredLabel,
  convertCellData,
  shareWriterCells,
  writerPreviewTargets,
} from "./model";
import { CellWrap, TYPE_LABEL_KEY, type CellCtx } from "./cells";
import { OutlinePanel } from "./outline";
import { RightTabs, type RightTab } from "./rightTabs";
import { InfoModal, PreambleModal } from "./modals";
import type { WriterTextTarget } from "./latexSource";
import { captureEditorPage, type WriterEditorControls, type WriterEditorPage, writerAutoFold } from "./writer-context";

/** The callbacks handed to cells and the outline; `stableCell` keeps one identity for each across renders. */
type CellHandlers = Required<Omit<CellCtx, "docId" | "targets" | "numbering">> & {
  onInsertLabel: (targetCell: string, label: string, envIndex?: number, sectionIndex?: number) => void;
  onOpenAddMenu: (index: number, e: React.MouseEvent) => void;
};

/** One cell and the add row under it. Memoized as a whole: a keystroke elsewhere renders neither. */
const CellBlock = memo(function CellBlock({ cell, index, supported, active, editing, ctx, onOpenAddMenu }: {
  cell: WriterManuscript["cells"][number];
  index: number;
  supported: boolean;
  active: boolean;
  editing: boolean;
  ctx: CellCtx;
  onOpenAddMenu: (index: number, e: React.MouseEvent) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="w-cell-block" data-ui="manuscript-cell" data-ui-key={cell.id}>
      <CellWrap cell={cell} supported={supported} active={active} editing={editing} ctx={ctx} />
      <div className="w-add-row">
        <ActionButton unstyled mode="icon" iconName="plus" className="w-add-cell"
          data-add-index={index + 1} data-ui="add-cell-after" label={t("writer.cell.addCell")} tooltip={t("writer.cell.addCell")}
          onClick={(e) => onOpenAddMenu(index + 1, e)} />
      </div>
    </div>
  );
});

type Menu =
  | { kind: "add"; index: number; x: number; y: number }
  | { kind: "type"; cellId: string; x: number; y: number };

interface Caret {
  cellId: string;
  field: string;
  start: number;
  end: number;
}

export function WriterEditor({
  id,
  paneId,
  onBack,
  onGone,
  onPage,
  registerLeave,
  registerControls,
}: {
  id: string;
  /** The pane the editor sits in: its unsaved edits are asked about when that pane is switched or closed. */
  paneId?: number;
  /** The editor's own controls a Copilot view action presses (cell clicks, panel folds, tabs, warning close, Export). */
  registerControls?: (controls: WriterEditorControls | null) => void;
  /** What this editor tells the Copilot (saved manuscript, unsaved draft, selection...); null when it unmounts. */
  onPage?: (page: WriterEditorPage | null) => void;
  /** The back button's own save-then-leave check, for a Copilot-requested close/open: true = nothing unsaved is lost. */
  registerLeave?: (leave: (() => Promise<boolean>) | null) => void;
  onBack: () => void;
  /** the open manuscript was deleted elsewhere — return to the list */
  onGone: () => void;
}) {
  const { t } = useTranslation();
  // undefined = loading, null = not found
  const [doc, setDoc] = useState<WriterManuscript | null | undefined>(undefined);
  const [templates, setTemplates] = useState<WriterTemplate[] | null>(null);
  const [templateWarnings, setTemplateWarnings] = useState<string[]>([]);
  const [warningsDismissed, setWarningsDismissed] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<RightTab>("references");
  const rootRef = useRef<HTMLDivElement>(null);
  // The side panels fold on their own when the pane is too narrow to keep a paper column (writerAutoFold); what the
  // user sets by hand wins until the pane's width class changes (the Reader's rule, ticket 18).
  const width = useElementWidth(rootRef, doc !== undefined && templates !== null);
  const auto = writerAutoFold(width);
  const [manual, setManual] = useState<{ left: boolean | null; right: boolean | null; auto: { left: boolean; right: boolean } }>({ left: null, right: null, auto });
  const sameAuto = manual.auto.left === auto.left && manual.auto.right === auto.right;
  useEffect(() => {
    if (!sameAuto) setManual({ left: null, right: null, auto });
  }, [sameAuto, auto.left, auto.right]); // eslint-disable-line react-hooks/exhaustive-deps
  const leftCollapsed = manual.left ?? auto.left;
  const rightCollapsed = manual.right ?? auto.right;
  const setLeftCollapsed = (value: boolean | ((previous: boolean) => boolean)) => setManual((m) => ({ ...m, left: typeof value === "function" ? value(m.left ?? m.auto.left) : value }));
  const setRightCollapsed = (value: boolean | ((previous: boolean) => boolean)) => setManual((m) => ({ ...m, right: typeof value === "function" ? value(m.right ?? m.auto.right) : value }));
  const [menu, setMenu] = useState<Menu | null>(null);
  const [modal, setModalState] = useState<"info" | "preamble" | null>(null);
  const [modalDraft, setModalDraft] = useState<Record<string, unknown> | null>(null);
  /** The manuscript as it was when the dialog opened: a save applies only what the user changed since, onto the latest. */
  const modalBaseRef = useRef<WriterManuscript | null>(null);
  const setModal = (next: "info" | "preamble" | null) => {
    modalBaseRef.current = next ? structuredClone(docRef.current) : null;
    setModalState(next);
  };
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [toast, setToast] = useState<string | null>(null);
  const [numbering, setNumbering] = useState<WriterNumberingResponse | null>(null);
  const [numberingBusy, setNumberingBusy] = useState(false);

  const dirtyRef = useRef(false);
  const writeFailed = useRef(false);
  const toastTimer = useRef<number | undefined>(undefined);
  const caretRef = useRef<{ cellId: string; field: string; el: WriterTextTarget } | null>(null);
  const pendingCaretRef = useRef<{ cellId: string; field: string; pos: number } | null>(null);

  // ---- write machinery (plans precedent) --------------------------------------
  const docRef = useRef<WriterManuscript | null>(null);
  const saveTimer = useRef<number | undefined>(undefined);
  /** The latest `refetchDoc`: the session is made once, its resync must run the render's current closure. */
  const refetchRef = useRef<() => Promise<void>>(async () => {});

  /** What the server last confirmed. The local doc minus this is the unsaved draft. */
  const baseRef = useRef<WriterManuscript | null>(null);
  /**
   * The serial PUT chain, the rev adoption and the deferral of external changes (lib/rev-write-session). The debounce
   * stays here: it is coupled to `dirtyRef`, the saved base and the 409 rebase, which only the Writer has. The
   * debounce and unsent edits count as unwritten work, so `session.busy()` is true for a debounce not yet fired, a PUT in
   * flight, and a save that failed (dirtyRef stays set): that is what the leave guard reads as "unsaved". The 409 branch
   * with no saved base sets dirty=false and `writeFailed`=true, so busy() is false there on purpose: the server's document
   * has replaced the local one, so nothing is left to lose.
   */
  const [session] = useState(() =>
    createRevWriteSession<WriterManuscript, Extract<PutManuscriptResult, { ok: false }>>({
      put: putManuscript,
      read: () => docRef.current,
      // `applyDoc` is declared below; it runs only at call time, after the first render, and touches only `docRef`
      // and `setDoc` (both stable), so the first render's closure is as good as any later one.
      replace: (d) => applyDoc(d),
      saved: (d) => { baseRef.current = d; },
      holdsUnwritten: () => saveTimer.current !== undefined || dirtyRef.current,
      resync: () => refetchRef.current(),
    })
  );
  const applyDoc = (d: WriterManuscript | null) => {
    // Unchanged cells keep their object identity (a save's answer or a refetch brings equal copies), so the memoized
    // cells are not typeset again for a document that only got a new rev.
    const next = d ? shareWriterCells(docRef.current, d) : d;
    docRef.current = next;
    setDoc(next);
  };

  // ---- render stability: a keystroke re-renders the cell being typed in, not the manuscript ------------------
  /** The cell callbacks of the latest render; the stable ones below forward to them. */
  const liveCell = useRef<CellHandlers | null>(null);
  const [stableCell] = useState<CellHandlers>(() => {
    const forward =
      <K extends keyof CellHandlers>(name: K) =>
      (...args: Parameters<CellHandlers[K]>) =>
        (liveCell.current?.[name] as ((...a: unknown[]) => void) | undefined)?.(...args);
    return {
      onJump: forward("onJump"),
      onCite: forward("onCite"),
      onActivate: forward("onActivate"),
      onEdit: forward("onEdit"),
      onCommit: forward("onCommit"),
      onDelete: forward("onDelete"),
      onComment: forward("onComment"),
      onOpenTypeMenu: forward("onOpenTypeMenu"),
      onField: forward("onField"),
      onCaret: forward("onCaret"),
      onImageFile: forward("onImageFile"),
      onInsertLabel: forward("onInsertLabel"),
      onOpenAddMenu: forward("onOpenAddMenu"),
    };
  });
  /** The last numbering, cross-reference targets and cell context handed down, reused while they say the same. */
  const stableNumbering = useRef<{ input: WriterNumberingResponse | null; key: string; value: WriterNumberingResponse | null } | null>(null);
  const stableTargets = useRef<{ key: string; value: ReadonlySet<string> } | null>(null);
  const stableCtx = useRef<CellCtx | null>(null);
  // The outline is derived from every cell's source: it follows the typing at low priority instead of per keystroke.
  const outlineCells = useDeferredValue(doc?.cells);
  /** A manuscript that came from the server as is (load, refetch): it is also the saved one. */
  const adoptServerDoc = (d: WriterManuscript | null) => {
    baseRef.current = d;
    applyDoc(d);
  };

  const template =
    doc && templates
      ? templates.find((tp) => tp.id === doc.template)
      : undefined;

  const acceptNumbering = (next: WriterNumberingResponse | null) => {
    if (!next || docRef.current?.id !== id) return;
    setNumbering((prev) => prev?.at && next.at && prev.at > next.at ? prev : next);
  };

  // ---- toast --------------------------------------------------------------------
  const showToast = (msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 1800);
  };
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  // ---- initial load ---------------------------------------------------------------
  const loadTemplatesNow = async () => {
    const tps = await fetchTemplates();
    if (tps) {
      setTemplates(tps.templates);
      setTemplateWarnings(tps.warnings);
    }
  };
  useEffect(() => {
    let alive = true;
    void (async () => {
      const [d, tps, num] = await Promise.all([fetchManuscript(id), fetchTemplates(), fetchNumbering(id)]);
      if (!alive) return;
      adoptServerDoc(d);
      if (tps) {
        setTemplates(tps.templates);
        setTemplateWarnings(tps.warnings);
      }
      if (num) acceptNumbering(num);
      // I031 (Stage 12): no automatic compile on open — rendering is explicit
      // only (Shift+Enter / Render). Stale/absent caches show the placeholder.
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  /** Refetch the open doc from the server (external change / deferred resync). */
  const refetchDoc = async () => {
    const d = await fetchManuscript(id);
    if (d === null) {
      // a failed refetch keeps the current doc; only treat null as "gone"
      // when we currently hold nothing or the delete was signalled via WS
      if (docRef.current === null || docRef.current === undefined) applyDoc(null);
      return;
    }
    // Do not let a slow external GET overwrite edits made while it was in flight.
    if (session.deferIfBusy()) return;
    const previous = docRef.current;
    if (previous && d.rev < previous.rev) return;
    adoptServerDoc(d);
    writeFailed.current = false;
    setSaveState("saved");
    const latest = await fetchNumbering(id);
    acceptNumbering(latest);
    // I031: external changes mark the preview stale; they never compile.
  };

  // ---- autosave: debounce → serial PUT chain --------------------------------------
  refetchRef.current = refetchDoc;

  const flushSave = (): Promise<void> => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = undefined;
    return session.enqueue(async (put) => {
      const snapshot = docRef.current;
      if (!snapshot || !dirtyRef.current) return;
      dirtyRef.current = false;
      setSaveState("saving");
      try {
        const res = await put(snapshot);
        if (res.ok) {
          writeFailed.current = false;
          setSaveState(dirtyRef.current ? "saving" : "saved");
        } else if (res.conflict) {
          // 409: the server's current doc comes with the response. The user's unsaved edits are not thrown away:
          // they are kept on top of that document (what only the newer save changed is taken from it) and saved
          // again against its rev. Where both changed the same thing, the user's typing wins and the toast says so.
          const base = baseRef.current;
          const local = docRef.current;
          if (base && local) {
            const { merged, contested } = rebaseManuscriptDraft(base, local, res.conflict);
            baseRef.current = res.conflict;
            applyDoc(merged);
            dirtyRef.current = diffManuscriptDraft(res.conflict, merged) !== null;
            writeFailed.current = false;
            setSaveState(dirtyRef.current ? "saving" : "saved");
            if (dirtyRef.current) {
              window.clearTimeout(saveTimer.current);
              saveTimer.current = window.setTimeout(flushSave, 0);
            }
            showToast(t(contested.length ? "writer.toast.conflictContested" : "writer.toast.conflictKept"));
          } else {
            adoptServerDoc(res.conflict);
            dirtyRef.current = false;
            writeFailed.current = true;
            setSaveState("saved");
            showToast(t("writer.toast.conflict"));
          }
        } else {
          dirtyRef.current = true;
          writeFailed.current = true;
          setSaveState("error");
          showToast(t("writer.toast.saveFailed"));
        }
      } catch {
        dirtyRef.current = true;
        writeFailed.current = true;
        setSaveState("error");
        showToast(t("writer.toast.saveFailed"));
      }
    });
  };

  /** The Render button (and Shift+Enter). `copilot` marks a render made for a Copilot view action (the service no longer refuses it for lack of a sandbox). */
  async function requestPreview(opts: { copilot?: boolean } = {}): Promise<"ok" | "refused" | "failed"> {
    if (!dirtyRef.current) writeFailed.current = false;
    setNumberingBusy(true);
    try {
      await flushSave();
      if (dirtyRef.current && !writeFailed.current) await flushSave();
      if (dirtyRef.current || writeFailed.current) return "failed";
      acceptNumbering(await refreshNumbering(id, opts));
      return "ok";
    } catch (error) {
      showToast(t("writer.numbering.refreshFailed"));
      return (error as { status?: number }).status === 403 ? "refused" : "failed";
    } finally { setNumberingBusy(false); }
  }

  const scheduleSave = () => {
    dirtyRef.current = true;
    setSaveState("saving");
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(flushSave, 800);
  };
  useEffect(
    () => () => {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = undefined;
    },
    []
  );

  // ---- external sync (writer.changed) ------------------------------------------------
  useEffect(
    () =>
      onWriterChanged((msg) => {
        if (msg.cause === "template" || msg.id === undefined) {
          void loadTemplatesNow();
          // I031: a changed template marks previews stale via draft keys; no auto-compile.
          session.externalChanged();
          return;
        }
        if (msg.id !== id) return; // another manuscript — the list refreshes itself
        if (msg.cause === "delete") {
          onGone();
          return;
        }
        // put/external for the open doc: defer while a local write is in flight
        if (msg.cause === "numbering") {
          // numbering facts arrived: just refresh the panel state
          void fetchNumbering(id).then(acceptNumbering);
          return;
        }
        session.externalChanged();
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id]
  );

  // restore the caret after a programmatic insert re-rendered the field
  useEffect(() => {
    const p = pendingCaretRef.current;
    if (!p) return;
    pendingCaretRef.current = null;
    const tracked = caretRef.current;
    const el = tracked?.cellId === p.cellId && tracked.field === p.field && tracked.el.isConnected
      ? tracked.el
      : rootRef.current?.querySelector<HTMLTextAreaElement>(`[data-cell="${p.cellId}"] [data-field="${p.field}"]`);
    if (el) {
      el.focus();
      el.setSelectionRange(p.pos, p.pos);
    }
  }, [doc]);

  // scroll the cell being edited into view
  useEffect(() => {
    if (!editingId) return;
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-cell="${editingId}"]`);
    if (el && typeof el.scrollIntoView === "function")
      el.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [editingId]);

  // close menus on outside mousedown / Escape
  useEffect(() => {
    if (!menu) return;
    const down = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (!el.closest(".w-menu") && !el.closest(".w-add-cell") && !el.closest(".w-cell-type"))
        setMenu(null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [menu]);

  // ---- Copilot context (ticket 22) -----------------------------------------------------
  // Reported after a short pause so typing does not rebuild the Shell's page at every keystroke; the leave check is
  // the back button's own (flush the autosave, then only leave when nothing unsaved is left).
  const onPageRef = useRef(onPage);
  onPageRef.current = onPage;
  useEffect(() => {
    if (!onPageRef.current) return;
    const timer = window.setTimeout(() => {
      const tracked = caretRef.current;
      let caret: { cellId: string; field: string; start: number; end: number } | null = null;
      if (tracked?.el.isConnected && tracked.cellId === editingId)
        caret = { cellId: tracked.cellId, field: tracked.field, start: tracked.el.selectionStart ?? 0, end: tracked.el.selectionEnd ?? 0 };
      onPageRef.current?.(captureEditorPage({ id, doc, base: baseRef.current, templates, saveState, activeId, editingId, caret, modal, modalDraft, numbering, rendering: numberingBusy, panels: { outlineCollapsed: leftCollapsed, referencesCollapsed: rightCollapsed, rightTab, templateWarnings: warningsDismissed ? 0 : templateWarnings.length } }));
    }, 100);
    return () => window.clearTimeout(timer);
  }, [id, doc, templates, saveState, activeId, editingId, modal, modalDraft, numbering, numberingBusy, leftCollapsed, rightCollapsed, rightTab, warningsDismissed, templateWarnings]);
  // The controls a view action presses: always the latest closures, behind one stable registration.
  const controlsRef = useRef<WriterEditorControls | null>(null);
  useEffect(() => {
    if (!registerControls) return;
    registerControls({
      select: (cellId) => controlsRef.current?.select(cellId) ?? "not_found",
      edit: (cellId) => controlsRef.current?.edit(cellId) ?? "not_found",
      commit: (cellId) => controlsRef.current?.commit(cellId) ?? Promise.resolve("not_found" as const),
      setPanel: (panel, collapsed) => controlsRef.current?.setPanel(panel, collapsed),
      setTab: (tab) => controlsRef.current?.setTab(tab),
      dismissWarning: () => controlsRef.current?.dismissWarning() ?? "disabled",
      exportNow: () => controlsRef.current?.exportNow() ?? Promise.resolve("failed" as const),
    });
    return () => registerControls(null);
  }, [registerControls]);
  useEffect(() => () => onPageRef.current?.(null), []);
  useEffect(() => {
    registerLeave?.(async () => {
      if (!dirtyRef.current) writeFailed.current = false;
      await flushSave();
      // A 409 rebase leaves the merged edits to be saved again: one more flush, like the Render button (requestPreview).
      if (dirtyRef.current && !writeFailed.current) await flushSave();
      return !dirtyRef.current && !writeFailed.current;
    });
    return () => registerLeave?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registerLeave]);
  // Leaving this pane (a view switch or close, the browser's Back) or closing the tab with the manuscript not saved asks
  // the shared leave question; the Copilot is refused instead. Unsaved = `session.busy()`: a debounce not yet fired, a
  // save in flight, or still dirty (a failed save keeps `dirtyRef` set). `writeFailed` alone is not unsaved: it is set
  // without dirty only by the 409 branch with no saved base, where the server's document has already replaced the local
  // one and there is nothing left to lose (and that branch cannot be reached once the manuscript is loaded).
  const leaveDialog = useUnsavedSource(
    () => (session.busy() ? t("writer.unsavedLeave") : null),
    { view: "write", ...(paneId === undefined ? {} : { paneId }) }
  );

  if (doc === undefined || templates === null) {
    return (
      <div className="writer-root">
        <div className="w-topbar">
          <ActionButton unstyled mode="text" className="btn" label={t("writer.topbar.back")} tooltip={t("writer.topbar.back")} data-ui="return-to-manuscripts" onClick={onBack}>{t("writer.topbar.back")}</ActionButton>
        </div>
        <div className="w-note w-padded" data-ui="writer-loading">{t("writer.editor.loading")}</div>
      </div>
    );
  }

  if (!doc || !template) {
    return (
      <div className="writer-root">
        <div className="w-topbar">
          <ActionButton unstyled mode="text" className="btn" label={t("writer.topbar.back")} tooltip={t("writer.topbar.back")} data-ui="return-to-manuscripts" onClick={onBack}>{t("writer.topbar.back")}</ActionButton>
        </div>
        <div className="w-note w-padded" data-ui="writer-not-found">{t("writer.editor.notFound")}</div>
      </div>
    );
  }

  // ---- mutation helpers ------------------------------------------------------
  /**
   * The hot path (every keystroke in a cell): only the edited cell is a new object, every other cell keeps its
   * identity, and nothing is deep-copied. Same optimistic update and save scheduling as `mutate`.
   */
  const setCellField = (cellId: string, field: string, value: unknown) => {
    const prev = docRef.current;
    if (!prev) return;
    if (!prev.cells.some((c) => c.id === cellId)) return;
    const cells = prev.cells.map((c) =>
      c.id === cellId ? ({ ...c, data: { ...c.data, [field]: value } } as typeof c) : c
    );
    applyDoc({ ...prev, cells });
    scheduleSave();
  };
  const mutate = (fn: (draft: WriterManuscript) => void) => {
    const prev = docRef.current;
    if (!prev) return;
    const next = structuredClone(prev);
    fn(next);
    applyDoc(next); // optimistic
    scheduleSave();
  };

  const editCell = (cellId: string) => {
    setEditingId(cellId);
    setActiveId(cellId);
  };
  const commitCell = (cellId: string) => {
    if (editingId === cellId) setEditingId(null);
    void requestPreview();
  };
  const deleteCell = (cellId: string) => {
    mutate((d) => {
      d.cells = d.cells.filter((c) => c.id !== cellId);
    });
    if (activeId === cellId) setActiveId(null);
    if (editingId === cellId) setEditingId(null);
  };
  const createCell = (index: number, type: CellType) => {
    const cellId = newCellId();
    mutate((d) => {
      d.cells.splice(index, 0, { id: cellId, type, data: defaultCellData(type) } as never);
    });
    setActiveId(cellId);
    setEditingId(cellId);
  };
  const convertCell = (cellId: string, type: CellType) => {
    mutate((d) => {
      const i = d.cells.findIndex((c) => c.id === cellId);
      if (i < 0) return;
      const c = d.cells[i]!;
      if (c.type === type) return;
      d.cells[i] = { ...c, type, data: convertCellData(c, type) } as never;
    });
    setEditingId(cellId);
    setActiveId(cellId);
  };

  // ---- caret-aware insertion --------------------------------------------------
  const resolveCaret = (): Caret | null => {
    if (!editingId) return null;
    const c = caretRef.current;
    if (c && c.cellId === editingId && c.el.isConnected) {
      const el = c.el;
      const start = el.selectionStart ?? el.value.length;
      return { cellId: editingId, field: c.field, start, end: el.selectionEnd ?? start };
    }
    const el = rootRef.current?.querySelector<HTMLTextAreaElement>(`[data-cell="${editingId}"] textarea`);
    if (!el) return null;
    return { cellId: editingId, field: el.dataset.field ?? "source", start: el.value.length, end: el.value.length };
  };

  /**
   * Insert `text` into the editing cell at the caret; optionally complete a
   * missing \label on another cell first (single mutation, so the two edits
   * cannot clobber each other).
   */
  const insertText = (text: string, ensureTarget?: string, ensureEnvIndex?: number, ensureSectionIndex?: number) => {
    if (!editingId) {
      showToast(t("writer.toast.noEditingCell"));
      return;
    }
    const caret = resolveCaret();
    if (!caret) {
      showToast(t("writer.toast.noCaret"));
      return;
    }
    mutate((d) => {
      if (ensureTarget) {
        const i = d.cells.findIndex((c) => c.id === ensureTarget);
        if (i >= 0) {
          const before = String(d.cells[i]!.data[caret.field] ?? "");
          d.cells[i] = withEnsuredLabel(d.cells[i]!, text, ensureEnvIndex, ensureSectionIndex);
          const after = String(d.cells[i]!.data[caret.field] ?? "");
          if (ensureTarget === caret.cellId && before !== after) {
            let at = 0;
            while (at < before.length && before[at] === after[at]) at++;
            const delta = after.length - before.length;
            if (caret.start >= at) caret.start += delta;
            if (caret.end >= at) caret.end += delta;
          }
        }
      }
      pendingCaretRef.current = { cellId: caret.cellId, field: caret.field, pos: caret.start + text.length };
      const cell = d.cells.find((c) => c.id === caret.cellId);
      if (!cell) return;
      const data = cell.data as Record<string, unknown>;
      const cur = String(data[caret.field] ?? "");
      data[caret.field] = cur.slice(0, caret.start) + text + cur.slice(caret.end);
    });
    showToast(t("writer.toast.inserted", { text }));
  };

  const onInsertCite = (key: string) => insertText(key);
  const onInsertLabel = (targetCell: string, label: string, envIndex?: number, sectionIndex?: number) =>
    insertText(label || randomLabel(), targetCell, envIndex, sectionIndex);

  // ---- comments / outline / header --------------------------------------------
  const onComment = (cellId: string) => {
    setActiveId(cellId);
    setRightTab("comments");
    setRightCollapsed(false);
  };
  const onAddComment = (cellId: string, body: string) => {
    mutate((d) => {
      d.comments.push({
        id: newCommentId(),
        cell: cellId,
        who: "You",
        body,
        created_at: new Date().toISOString(),
      });
    });
    showToast(t("writer.comments.added"));
  };
  const onJump = (cellId: string) => {
    setActiveId(cellId);
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-cell="${cellId}"]`);
    if (el && typeof el.scrollIntoView === "function")
      el.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const onTemplateChange = (templateId: string) => {
    mutate((d) => {
      d.template = templateId;
    });
    const next = templates.find((tp) => tp.id === templateId);
    const unsupported = doc.cells.filter((c) => !next?.types.includes(c.type)).length;
    showToast(
      unsupported
        ? t("writer.toast.templateUnsupported", { count: unsupported })
        : t("writer.toast.templateSwitched", { label: next?.label ?? templateId }),
    );
  };

  const doExport = async (): Promise<"ok" | "failed" | "blocked"> => {
    // M3: server-assembled zip (manuscript.tex + references.bib + assets);
    // missing bib keys come back in the X-Writer-Bib-Missing header.
    try {
      if (!dirtyRef.current) writeFailed.current = false;
      await flushSave();
      if (dirtyRef.current || writeFailed.current) return "blocked";
      const res = await fetch(exportUrl(id));
      if (!res.ok) throw new Error(`export failed: ${res.status}`);
      const missingHeader = res.headers.get("X-Writer-Bib-Missing");
      const missing: string[] = missingHeader
        ? JSON.parse(decodeURIComponent(missingHeader))
        : [];
      const blob = await res.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${fileSlug(doc.title)}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      const warnings = JSON.parse(decodeURIComponent(res.headers.get("X-Writer-Warnings") ?? "%5B%5D")) as string[];
      if (warnings.length) showToast(t("writer.preview.exportWarnings"));
      else if (missing.length > 0) showToast(t("writer.toast.bibMissing", { count: missing.length }));
      else showToast(t("writer.toast.exported", { file: a.download }));
      return "ok";
    } catch {
      showToast(t("writer.toast.exportFailed"));
      return "failed";
    }
  };
  // What a Copilot view action presses (the same handlers the buttons use).
  controlsRef.current = {
    select: (cellId) => {
      if (!docRef.current?.cells.some((c) => c.id === cellId)) return "not_found";
      onJump(cellId);
      return "ok";
    },
    edit: (cellId) => {
      if (!docRef.current?.cells.some((c) => c.id === cellId)) return "not_found";
      editCell(cellId);
      return "ok";
    },
    commit: async (cellId) => {
      if (!docRef.current?.cells.some((c) => c.id === cellId)) return "not_found";
      if (editingId === cellId) setEditingId(null);
      // The edit-mode and save half is the button's; the render half is marked as the Copilot's.
      const rendered = await requestPreview({ copilot: true });
      return rendered === "refused" ? "refused" : "ok";
    },
    setPanel: (panel, collapsed) => (panel === "outline" ? setLeftCollapsed(collapsed) : setRightCollapsed(collapsed)),
    setTab: (tab) => setRightTab(tab),
    dismissWarning: () => {
      if (!templateWarnings.length || warningsDismissed) return "disabled";
      setWarningsDismissed(true);
      return "ok";
    },
    exportNow: doExport,
  };

  const onImageFile = (cellId: string, file: File) => {
    // M2b: real asset upload; the cell stores the returned NAME and the
    // render side serves it via assetUrl (the M1 data-URL mock is gone).
    void uploadAsset(id, file)
      .then((name) => {
        mutate((d) => {
          const cell = d.cells.find((c) => c.id === cellId);
          if (cell) (cell.data as Record<string, unknown>).image = name;
        });
      })
      .catch(() => showToast(t("writer.toast.uploadFailed")));
  };

  // ---- cell context -------------------------------------------------------------
  // The gate is recomputed for every draft (exact source comparison, as before), but the object handed down is the
  // previous one while it says the same thing: the first keystroke after a render turns the preview stale (every
  // cell shows the note once), later keystrokes change nothing the other cells depend on.
  const gated = writerNumberingForDraft(numbering, doc, template);
  const gatedKey = JSON.stringify([gated?.status, gated?.lastError, gated?.facts, gated?.preview === null]);
  if (stableNumbering.current?.input !== numbering || stableNumbering.current.key !== gatedKey)
    stableNumbering.current = { input: numbering, key: gatedKey, value: gated };
  const currentNumbering = stableNumbering.current.value;
  const targetSet = writerPreviewTargets(currentNumbering?.preview, doc.cells);
  const targetKey = JSON.stringify([...targetSet]);
  if (stableTargets.current?.key !== targetKey) stableTargets.current = { key: targetKey, value: targetSet };
  const targets = stableTargets.current.value;
  liveCell.current = {
    onJump,
    onCite: () => { setRightTab("references"); setRightCollapsed(false); },
    onActivate: setActiveId,
    onEdit: editCell,
    onCommit: commitCell,
    onDelete: deleteCell,
    onComment,
    onOpenTypeMenu: (cellId, e) => {
      setMenu({ kind: "type", cellId, x: e.clientX, y: e.clientY });
    },
    onField: (cellId, field, value) => {
      setCellField(cellId, field, value);
      setActiveId(cellId);
    },
    onCaret: (cellId, field, el) => {
      caretRef.current = { cellId, field, el };
      setActiveId(cellId);
    },
    onImageFile,
    onInsertLabel,
    onOpenAddMenu: (index, e) => openAddMenu(index, e),
  };
  if (
    stableCtx.current === null ||
    stableCtx.current.numbering !== currentNumbering ||
    stableCtx.current.targets !== targets ||
    stableCtx.current.docId !== id
  ) {
    const { onInsertLabel: _outlineOnly, onOpenAddMenu: _shellOnly, ...cellHandlers } = stableCell;
    stableCtx.current = { ...cellHandlers, numbering: currentNumbering, targets, docId: id };
  }
  const ctx = stableCtx.current;

  const openAddMenu = (index: number, e: React.MouseEvent) =>
    setMenu({ kind: "add", index, x: e.clientX, y: e.clientY });

  const typeMenuTypes: CellType[] = [...new Set([...template.types, "latex" as const])];

  // ---- render -------------------------------------------------------------------
  // the leave dialog is a sibling of the root, not inside it: a portal still bubbles React events to its parent, and the
  // root's Shift+Enter handler would otherwise render the manuscript from a key pressed on the dialog's buttons
  return (
    <>
    <div
      className="writer-root"
      data-ui="manuscript-editor" data-ui-key={doc.id}
      ref={rootRef}
      onKeyDown={(e) => {
        // I031: Shift+Enter outside an editing cell renders the manuscript.
        // Inside form fields / CodeMirror the editors own the key (commit +
        // render), and comment inputs keep Shift+Enter as a plain newline.
        if (e.key !== "Enter" || !e.shiftKey || e.nativeEvent.isComposing || editingId) return;
        if ((e.target as HTMLElement).closest("input, textarea, select, .cm-editor")) return;
        e.preventDefault();
        void requestPreview();
      }}
    >
      <div className="w-topbar">
        <ActionButton unstyled mode="icon" iconSize="small" iconName="chevron-left" className="btn icon ghost" data-ui="return-to-manuscripts" label={t("writer.topbar.back")} tooltip={t("writer.topbar.back")} onClick={() => {
          if (!dirtyRef.current) writeFailed.current = false;
          void flushSave().then(() => { if (!dirtyRef.current && !writeFailed.current) onBack(); });
        }} />
        <div className="w-title">
          <strong>{doc.title}</strong>
          <span className="w-save-status" data-ui="manuscript-save-status">
            {saveState === "saved"
              ? t("writer.topbar.saved")
              : saveState === "saving"
                ? t("writer.topbar.saving")
                : t("writer.topbar.saveError")}
          </span>
        </div>
        <Select
          className="w-template-select" data-ui="manuscript-template"
          aria-label={t("writer.topbar.template")}
          title={t("writer.topbar.template")}
          value={doc.template}
          onChange={onTemplateChange}
          options={templates.map((tp) => ({ value: tp.id, label: tp.label }))}
        />
        <ActionButton unstyled mode="text" className="btn w-hide-narrow" label={t("writer.topbar.info")} tooltip={t("writer.topbar.info")} data-ui="edit-manuscript-info" onClick={() => setModal("info")}>{t("writer.topbar.info")}</ActionButton>
        <ActionButton unstyled mode="text" className="btn w-hide-narrow" label={t("writer.topbar.preamble")} tooltip={t("writer.topbar.preamble")} data-ui="edit-manuscript-preamble" onClick={() => setModal("preamble")}>{t("writer.topbar.preamble")}</ActionButton>
        <ActionButton unstyled mode="icon" iconSize="small" iconName="refresh-cw" className="btn icon primary" label={t(numberingBusy ? "writer.topbar.rendering" : "writer.topbar.render")} tooltip={t(numberingBusy ? "writer.topbar.rendering" : "writer.topbar.render")} busy={numberingBusy}
          data-render-button data-ui="render-manuscript" onClick={() => void requestPreview()} />
        <ActionButton unstyled mode="icon" iconSize="small" iconName="download" className="btn icon primary" label={t("writer.topbar.export")} tooltip={t("writer.topbar.export")} data-ui="export-manuscript" onClick={() => void doExport()} />
      </div>

      {templateWarnings.length > 0 && !warningsDismissed && (
        <div className="w-note w-padded w-warnings" data-ui="writer-template-warning">
          <span>{t("writer.editor.templateWarnings", { warnings: templateWarnings.join("; ") })}</span>
          <ActionButton unstyled mode="icon" iconSize="small" iconName="x" className="btn icon ghost" data-ui="dismiss-template-warning" label={t("common.close")} tooltip={t("common.close")} onClick={() => setWarningsDismissed(true)} />
        </div>
      )}

      {(currentNumbering?.lastError || currentNumbering?.preview?.warnings.length) ? (
        <details className="w-preview-diagnostics" data-ui="writer-render-diagnostics">
          <summary>{currentNumbering.lastError ? t("writer.preview.failed") : t("writer.preview.warnings")}</summary>
          <pre>{[currentNumbering.lastError, ...(currentNumbering.preview?.warnings ?? [])].filter(Boolean).join("\n")}</pre>
        </details>
      ) : null}
      <div className="w-main" data-ui="writer-layout">
        <aside data-ui="writer-outline-panel" className={"w-side left" + (leftCollapsed ? " collapsed" : "")}>
          <ActionButton unstyled mode="icon" iconSize="small" iconName={leftCollapsed ? "panel-left-open" : "panel-left-close"} className="w-panel-toggle"
            data-ui="toggle-writer-outline" label={t("writer.outline.title")} tooltip={t("writer.outline.title")}
            onClick={() => setLeftCollapsed((v) => !v)} />
          <span className="w-rail-label">{t("writer.outline.title")}</span>
          {!leftCollapsed && (
            <OutlinePanel
              cells={outlineCells ?? doc.cells}
              numbering={currentNumbering}
              onJump={stableCell.onJump}
              onInsertLabel={stableCell.onInsertLabel}
            />
          )}
        </aside>

        <div className="w-reader-col" data-ui="writer-content-area">
          <div className="w-reader-scroll">
            <main className="w-paper" data-ui="manuscript-paper">
              <div className="w-paper-header">
                <div className="w-template-chip">{template.chip}</div>
                <div className="w-paper-title">{doc.title}</div>
                <div className="w-paper-authors">
                  {doc.authors.map((a, i) => (
                    <span key={i}>
                      {i > 0 && " · "}
                      {a.name}
                      <sup>{a.aff}</sup>
                    </span>
                  ))}
                </div>
                <div className="w-paper-affil">
                  {doc.affiliations.filter(Boolean).map((a, i) => (
                    <span key={i}>
                      {i > 0 && " · "}
                      {i + 1} {a}
                    </span>
                  ))}
                </div>
              </div>
              <div className="w-cells" data-ui="manuscript-cells">
                {doc.cells.length === 0 && (
                  <div className="w-cells-empty">
                    <p>{t("writer.editor.emptyCells")}</p>
                    <div className="w-add-row">
                      <ActionButton unstyled mode="icon" iconSize="small" iconName="plus" className="w-add-cell"
                        data-add-index={0} data-ui="add-first-cell" label={t("writer.cell.addCell")} tooltip={t("writer.cell.addCell")}
                        onClick={(e) => openAddMenu(0, e)} />
                    </div>
                  </div>
                )}
                {doc.cells.map((cell, idx) => (
                  <CellBlock
                    key={cell.id}
                    cell={cell}
                    index={idx}
                    supported={template.types.includes(cell.type)}
                    active={activeId === cell.id}
                    editing={editingId === cell.id}
                    ctx={ctx}
                    onOpenAddMenu={stableCell.onOpenAddMenu}
                  />
                ))}
              </div>
            </main>
          </div>
        </div>

        <aside data-ui="writer-reference-panel" className={"w-side right" + (rightCollapsed ? " collapsed" : "")}>
          <ActionButton unstyled mode="icon" iconSize="small" iconName="columns-2" className="w-panel-toggle"
            data-ui="toggle-writer-reference-panel" label={t("writer.tabs.references")} tooltip={t("writer.tabs.references")}
            onClick={() => setRightCollapsed((v) => !v)} />
          <span className="w-rail-label">{t("writer.tabs.references")}</span>
          {!rightCollapsed && (
            <RightTabs
              doc={doc}
              numbering={currentNumbering}
              tab={rightTab}
              onTab={setRightTab}
              activeId={activeId}
              onInsertCite={onInsertCite}
              onInsertLabel={onInsertLabel}
              onAddComment={onAddComment}
            />
          )}
        </aside>
      </div>

      {menu?.kind === "add" && (
        <div className="w-menu" data-ui="add-cell-menu" style={{ left: menu.x, top: menu.y }}>
          {template.types.map((tp) => (
            <ActionButton unstyled mode="text" key={tp} className="w-menu-item" label={t(TYPE_LABEL_KEY[tp])} tooltip={t(TYPE_LABEL_KEY[tp])}
              data-new-type={tp} data-ui="add-cell-type" data-ui-key={tp}
              onClick={() => { createCell(menu.index, tp); setMenu(null); }}>
              {t(TYPE_LABEL_KEY[tp])}
            </ActionButton>
          ))}
        </div>
      )}
      {menu?.kind === "type" && (
        <div className="w-menu" data-ui="cell-type-menu" data-ui-key={menu.cellId} style={{ left: menu.x, top: menu.y }}>
          {typeMenuTypes.map((tp) => (
            <ActionButton unstyled mode="text" key={tp} className="w-menu-item" label={t(TYPE_LABEL_KEY[tp])} tooltip={t(TYPE_LABEL_KEY[tp])}
              data-type={tp} data-ui="change-cell-type" data-ui-key={tp}
              onClick={() => { convertCell(menu.cellId, tp); setMenu(null); }}>
              {t(TYPE_LABEL_KEY[tp])}
            </ActionButton>
          ))}
          <div className="w-menu-sep" />
          <ActionButton unstyled mode="text" className="w-menu-item w-menu-danger" label={t("writer.cell.deleteCell")} tooltip={t("writer.cell.deleteCell")} data-ui="delete-cell"
            onClick={() => { deleteCell(menu.cellId); setMenu(null); }}>
            {t("writer.cell.deleteCell")}
          </ActionButton>
        </div>
      )}

      {modal === "info" && (
        <InfoModal
          doc={doc}
          template={template}
          onClose={() => setModal(null)}
          onDraft={setModalDraft}
          onSave={(v) => {
            // Only what the user changed since the dialog opened goes onto the latest manuscript: an agent write made
            // in between (another field, another info key, another author) is not restored to its old value.
            const opened = modalBaseRef.current;
            mutate((d) => {
              if (!opened) {
                d.title = v.title;
                d.authors = v.authors;
                d.affiliations = v.affiliations;
                d.infoValues = v.infoValues;
                return;
              }
              const edited = { ...opened, title: v.title, authors: v.authors, affiliations: v.affiliations, infoValues: v.infoValues };
              const { merged, contested } = rebaseManuscriptDraft(opened, edited, d);
              // Where the agent changed the same thing meanwhile, the user's save wins and says so (never silent).
              if (contested.length) queueMicrotask(() => showToast(t("writer.toast.conflictContested")));
              d.title = merged.title;
              d.authors = merged.authors;
              d.affiliations = merged.affiliations;
              d.infoValues = merged.infoValues;
            });
            setModal(null);
          }}
        />
      )}
      {modal === "preamble" && (
        <PreambleModal
          template={template}
          userPreamble={doc.userPreamble}
          onClose={() => setModal(null)}
          onDraft={setModalDraft}
          onSave={(userPreamble) => {
            const opened = modalBaseRef.current;
            mutate((d) => {
              // Unchanged since the dialog opened: the latest value (an agent's) stays.
              if (!opened || userPreamble !== opened.userPreamble) d.userPreamble = userPreamble;
            });
            setModal(null);
          }}
        />
      )}

      {toast && <div className="w-toast" data-ui="writer-notice">{toast}</div>}
    </div>
    {leaveDialog}
    </>
  );
}

/** The element's width, once it is mounted (`ready`); null before that or without ResizeObserver. */
function useElementWidth(ref: React.RefObject<HTMLElement | null>, ready: boolean): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!ready || !el || typeof ResizeObserver === "undefined") return;
    const update = () => setWidth(Math.round(el.getBoundingClientRect().width) || null);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, ready]);
  return width;
}
