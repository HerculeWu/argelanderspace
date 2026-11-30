/**
 * Argument graph adapter: maps a Work's argument file (contracts types, shared schema) onto the shared layered canvas.
 * Everything about what a card is lives here and in `canvasModel.ts`: kind colours, role colours and line styles, the
 * marks, tooltip content and the bilingual legend. The canvas itself does not know the word "argument".
 */
import { ENTRIES_SHOWN_IN_MARK } from "../research/versions-model";
import type { SharedArgumentFile, SharedArgumentKind, SharedEdgeRole } from "@argelanderspace/contracts";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { LayeredGraphCanvas, type LayeredCanvasStash } from "../graph/LayeredGraphCanvas";
import { mdWithMath } from "../lib/mdWithMath";
import { ARGUMENT_ROLES, KIND_COLOR, KIND_GLYPH, ROLE_COLOR, type ArgumentCanvasMarks, buildArgumentCanvas } from "./canvasModel";
import { KINDS } from "./model";

export type { LayeredCanvasStash as ArgumentCanvasStash };

export interface ArgumentGraphCanvasProps {
  file: SharedArgumentFile;
  marks: ArgumentCanvasMarks;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Per-scene persistence bag (dragged positions + viewport). */
  stash: LayeredCanvasStash;
  /** Identity of the scene (the Work). */
  sceneKey: string;
  /** Drag from the selected card's handle onto another: the role choice and the write belong to the caller. */
  onConnect?: (from: string, to: string, at: { x: number; y: number }) => void;
  /** Edge keys whose role text stays on while not highlighted. */
  labelledEdges?: ReadonlySet<string>;
  /** Pixels at the right that a floating panel covers (the narrow-pane layout). */
  coverRight?: number;
}

export function ArgumentGraphCanvas({ file, marks, selectedId, onSelect, stash, sceneKey, onConnect, labelledEdges, coverRight }: ArgumentGraphCanvasProps) {
  const { t } = useTranslation();
  const roleName = (role: SharedEdgeRole) => t(`argument.canvas.role${role[0]!.toUpperCase()}${role.slice(1)}` as "argument.canvas.roleGrounds");
  const kindName = (kind: SharedArgumentKind) => t(`argument.view.kind.${kind}` as "argument.view.kind.native");
  const findingMark = t("argument.canvas.legendFinding");
  const draftMark = t("argument.canvas.legendDraft");
  // which entries list the card, not only how many: the first few by id, then how many more
  const outlineMark = marks.outline
    ? (entries: readonly string[]) =>
        t("argument.canvas.outlineMark", {
          count: entries.length,
          entries: entries.slice(0, ENTRIES_SHOWN_IN_MARK).join(", ") + (entries.length > ENTRIES_SHOWN_IN_MARK ? ` ${t("argument.canvas.outlineMore", { count: entries.length - ENTRIES_SHOWN_IN_MARK })}` : ""),
        })
    : undefined;
  const { nodes, edges } = useMemo(
    () => buildArgumentCanvas(file, marks, { roleName, kindName, findingMark, draftMark, ...(outlineMark ? { outlineMark } : {}) }, labelledEdges),
    [file, marks, labelledEdges, t, outlineMark !== undefined]
  );
  const byId = useMemo(() => new Map(file.arguments.map((a) => [a.id, a])), [file]);

  const legend = (
    <>
      <div className="cg-leg-row ag-leg-kinds">
        {KINDS.map((k) => (
          <span key={k} className="ag-kind-chip small" style={{ "--kc": KIND_COLOR[k] } as React.CSSProperties}>
            <i>{KIND_GLYPH[k]}</i>
            {kindName(k)}
          </span>
        ))}
      </div>
      <div className="cg-leg-row">
        {ARGUMENT_ROLES.map((r) => (
          <span key={r} className="lg-leg-edge">
            <svg width="22" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="22" y2="4" className={`cg-edge lg-edge${r === "backing" ? " lg-edge-dashed" : r === "rebuttal" ? " lg-edge-dotted" : ""}`} style={{ stroke: ROLE_COLOR[r] }} />
            </svg>
            <span className="cg-leg-note">{roleName(r)}</span>
          </span>
        ))}
      </div>
      <div className="cg-leg-row">
        <span className="lg-leg-edge">
          <svg width="22" height="8" aria-hidden="true">
            <line x1="0" y1="4" x2="22" y2="4" className="cg-edge lg-edge" style={{ stroke: "var(--danger)", strokeWidth: 1.8 }} />
          </svg>
          <span className="cg-leg-note">{t("argument.canvas.legendCycle")}</span>
        </span>
        <span className="ag-leg-mark">!</span>
        <span className="cg-leg-note">{findingMark}</span>
        <span className="ag-leg-mark draft">✎</span>
        <span className="cg-leg-note">{draftMark}</span>
        {marks.outline && (
          <>
            <span className="ag-leg-mark outline">¶</span>
            <span className="cg-leg-note">{t("argument.canvas.legendOutline")}</span>
          </>
        )}
      </div>
    </>
  );

  return (
    <LayeredGraphCanvas
      nodes={nodes}
      edges={edges}
      selectedId={selectedId}
      onSelect={onSelect}
      stash={stash}
      sceneKey={sceneKey}
      ui="argument"
      heading={t("argument.canvas.heading")}
      note={t("argument.canvas.note")}
      legend={legend}
      connectHint={t("argument.canvas.connectHint")}
      onConnect={onConnect}
      coverRight={coverRight}
      renderTooltip={(id) => {
        const a = byId.get(id);
        if (!a) return null;
        const n = marks.findings.get(id) ?? 0;
        const listed = marks.outline?.get(id)?.length ?? 0;
        return (
          <>
            <strong>{a.title}</strong>
            {a.claim.trim() ? (
              <div className="lg-tip-body plan-md-body" dangerouslySetInnerHTML={{ __html: mdWithMath(a.claim, { safe: true }) }} />
            ) : (
              <div className="lg-tip-body">{t("argument.canvas.notFilled")}</div>
            )}
            <div className="role">
              {kindName(a.kind)}
              {a.rank ? ` · ${a.rank}` : ""}
              {n > 0 && <span className="ag-tip-audit">{` · ! ${n}`}</span>}
              {listed > 0 && <span>{` · ¶ ${listed}`}</span>}
            </div>
          </>
        );
      }}
    />
  );
}
