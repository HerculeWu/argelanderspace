import type { ProgressRecord, ProposalCard, ProposalRound } from "@argelanderspace/contracts";
import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { GraphZoomControls } from "../graph/GraphZoomControls";
import {
  canvasLayout,
  cardsByLayer,
  GOAL_ID,
  type Layer,
  LAYERS,
  NODE_H,
  NODE_W,
  neighbours,
  plainQuestion,
  shortTitle,
  standingOf,
  toneOf,
} from "./research-model";

/**
 * The five layers of a proposal round (sci-skills-alignment ticket 12; the approved prototype's items 2 and 3): bands are the
 * default, the canvas is the switch. Both draw the same cards and colour them by the record, and both only select: the file
 * is the authority and nothing here edits it.
 */
export type GraphMode = "bands" | "canvas";
/** The default layers view is this one constant (spec, prototype item 2): change it, not the code. */
export const DEFAULT_GRAPH_MODE: GraphMode = "bands";

interface GraphProps {
  round: ProposalRound;
  record: ProgressRecord | null;
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Library cards that point at nothing in the argument library. */
  dangling: ReadonlySet<string>;
}

/** The status shown on a card and the tone that colours it: a Verification's or Conjecture's status, else none. */
function statusOf(card: ProposalCard, record: ProgressRecord | null): string | null {
  const standing = standingOf(card, record);
  return standing.kind === "none" ? null : standing.progress.status;
}

export function ProposalGraph(props: GraphProps & { mode: GraphMode }) {
  return props.mode === "canvas" ? <CanvasGraph {...props} /> : <BandsGraph {...props} />;
}

// ---- bands --------------------------------------------------------------------------------------------- //

function BandsGraph({ round, record, selected, onSelect, dangling }: GraphProps) {
  const { t } = useTranslation();
  const by = cardsByLayer(round);
  const lit = selected && selected !== GOAL_ID ? neighbours(round, selected) : selected === GOAL_ID ? neighbours(round, "goal") : null;
  const order: Layer[] = ["goal", "outlook", "conjecture", "own", "library"];
  return (
    <div className="rs-bands" data-ui="research-layers" data-ui-key="bands">
      {order.map((layer) => (
        <section key={layer} className={`rs-band rs-band-${layer}`} aria-label={t(`research.layers.${layer}`)} data-ui="research-layer" data-ui-key={layer}>
          <h3 className="rs-band-title">{t(`research.layers.${layer}`)}</h3>
          <div className="rs-band-cards">
            {layer === "goal" ? (
              <Chip id={GOAL_ID} title={plainQuestion(round.goal.question)} kind="goal" status={null} on={selected === GOAL_ID} dim={!!lit && !lit.has(GOAL_ID)} onSelect={onSelect} />
            ) : by[layer].length === 0 ? (
              <span className="rs-band-empty">{t("research.layerEmpty")}</span>
            ) : (
              by[layer].map((card) => (
                <Chip
                  key={card.id}
                  id={card.id}
                  title={shortTitle(card, 70)}
                  kind={card.kind}
                  status={statusOf(card, record)}
                  flags={flagsOf(card, dangling)}
                  on={selected === card.id}
                  dim={!!lit && !lit.has(card.id)}
                  onSelect={onSelect}
                />
              ))
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");

type Flag = "costly" | "dangling" | "not-shallow";
function flagsOf(card: ProposalCard, dangling: ReadonlySet<string>): Flag[] {
  const flags: Flag[] = [];
  if (card.kind === "verification" && card.cost === "costly") flags.push("costly");
  if (card.kind === "library" && dangling.has(card.id)) flags.push("dangling");
  if (Array.isArray(card.tags) && card.tags.some((tag) => typeof tag === "string" && tag.startsWith("⚠"))) flags.push("not-shallow");
  return flags;
}

function Chip({
  id,
  title,
  kind,
  status,
  flags = [],
  on,
  dim,
  onSelect,
}: {
  id: string;
  title: string;
  kind: string;
  status: string | null;
  flags?: Flag[];
  on: boolean;
  dim: boolean;
  onSelect: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const tone = toneOf(status);
  return (
    <button
      type="button"
      className={`rs-chip rs-tone-${tone}${on ? " on" : ""}${dim ? " dim" : ""}`}
      aria-pressed={on}
      data-ui="research-card"
      data-ui-key={id}
      onClick={() => onSelect(on ? null : id)}
    >
      <span className="rs-chip-head">
        <span className={`rs-dot rs-tone-${tone}`} aria-hidden="true" />
        <span className="rs-chip-id mono">{id === GOAL_ID ? t("research.goal") : id}</span>
        {status && <span className="rs-chip-status">{status}</span>}
        {flags.map((flag) => (
          <span key={flag} className={`rs-flag rs-flag-${flag}`}>
            {t(`research.flag.${flag}`)}
          </span>
        ))}
      </span>
      <span className="rs-chip-title">{title}</span>
      <span className="rs-chip-kind">{t(`research.kinds.${kind}`, { defaultValue: kind })}</span>
    </button>
  );
}

// ---- canvas -------------------------------------------------------------------------------------------- //

interface View {
  tx: number;
  ty: number;
  k: number;
}

const edgeClass = (role: string, outcome: string | undefined): string =>
  `rs-edge rs-edge-${role}${outcome ? ` rs-edge-outcome` : ""}`;

function CanvasGraph({ round, record, selected, onSelect, dangling }: GraphProps) {
  const { t } = useTranslation();
  const layout = useMemo(() => canvasLayout(round), [round]);
  const place = useMemo(() => new Map(layout.nodes.map((n) => [n.id, n])), [layout]);
  const cards = useMemo(() => new Map(round.cards.map((c) => [c.id, c])), [round]);
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View | null>(null);
  const dragging = useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean } | null>(null);
  const lit = selected ? neighbours(round, selected) : null;

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitView = useCallback((): View => {
    const pad = 24;
    const k = Math.min(1.2, Math.max(0.2, Math.min((size.w - 2 * pad) / (layout.width + NODE_W * 0), (size.h - 2 * pad) / (layout.height + NODE_H))));
    return { k, tx: (size.w - layout.width * k) / 2, ty: (size.h - (layout.height + NODE_H) * k) / 2 };
  }, [size, layout]);

  // fit whenever the picture or its room changes, until the user takes the view over
  const touched = useRef(false);
  const sceneKey = `${round.name}:${round.round}:${round.cards.length}`;
  useEffect(() => {
    touched.current = false;
  }, [sceneKey]);
  useEffect(() => {
    if (size.w > 0 && !touched.current) setView(fitView());
  }, [size, fitView, sceneKey]);

  const zoomAbout = (factor: number, cx: number, cy: number) =>
    setView((v) => {
      const cur = v ?? fitView();
      const k = Math.min(3.2, Math.max(0.2, cur.k * factor));
      const f = k / cur.k;
      return { k, tx: cx - (cx - cur.tx) * f, ty: cy - (cy - cur.ty) * f };
    });

  const onWheel = (e: React.WheelEvent) => {
    const rect = wrap.current?.getBoundingClientRect();
    if (!rect) return;
    touched.current = true;
    zoomAbout(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - rect.left, e.clientY - rect.top);
  };
  const onDown = (e: ReactPointerEvent) => {
    if (!view || (e.target as Element).closest("[data-ui='research-node']")) return;
    dragging.current = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty, moved: false };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent) => {
    const d = dragging.current;
    if (!d) return;
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 3) d.moved = true;
    if (d.moved) {
      touched.current = true;
      setView((v) => (v ? { ...v, tx: d.tx + e.clientX - d.x, ty: d.ty + e.clientY - d.y } : v));
    }
  };
  const onUp = () => {
    const d = dragging.current;
    dragging.current = null;
    if (d && !d.moved) onSelect(null);
  };

  const v = view ?? { tx: 0, ty: 0, k: 1 };
  const small = v.k < 0.5;
  return (
    <div className="rs-canvas" data-ui="research-layers" data-ui-key="canvas" ref={wrap} onWheel={onWheel} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}>
      <svg width="100%" height="100%" role="img" aria-label={t("research.canvasLabel")}>
        <defs>
          <marker id="rs-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" className="rs-arrow-head" />
          </marker>
        </defs>
        <g transform={`translate(${v.tx} ${v.ty}) scale(${v.k})`}>
          {round.edges.map((edge, i) => {
            const a = place.get(edge.from);
            const b = place.get(edge.to);
            if (!a || !b) return null;
            const x1 = a.x + NODE_W / 2;
            const y1 = a.y;
            const x2 = b.x + NODE_W / 2;
            const y2 = b.y + NODE_H;
            const my = (y1 + y2) / 2;
            const dim = lit && !(lit.has(edge.from) && lit.has(edge.to) && (edge.from === selected || edge.to === selected));
            return (
              <path
                key={i}
                d={`M${x1} ${y1} C${x1} ${my} ${x2} ${my} ${x2} ${y2}`}
                className={`${edgeClass(edge.role, edge.outcome)}${dim ? " dim" : ""}`}
                markerEnd="url(#rs-arrow)"
                data-ui="research-edge"
              />
            );
          })}
          {layout.nodes.map((n) => {
            const card = cards.get(n.id);
            const goal = n.id === GOAL_ID;
            const status = card ? statusOf(card, record) : null;
            const tone = toneOf(status);
            const on = selected === n.id;
            const dim = !!lit && !lit.has(n.id);
            const flags = card ? flagsOf(card, dangling) : [];
            const title = goal ? plainQuestion(round.goal.question) : card ? shortTitle(card, 40) : n.id;
            return (
              <g
                key={n.id}
                transform={`translate(${n.x} ${n.y})`}
                className={`rs-node rs-tone-${tone}${on ? " on" : ""}${dim ? " dim" : ""}${flags.includes("costly") ? " costly" : ""}${flags.includes("dangling") ? " dangling" : ""}`}
                data-ui="research-node"
                data-ui-key={n.id}
                role="button"
                tabIndex={0}
                aria-pressed={on}
                aria-label={`${goal ? t("research.goal") : n.id}${status ? ` ${status}` : ""} ${title}`}
                onClick={() => onSelect(on ? null : n.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(on ? null : n.id);
                  }
                }}
              >
                <rect width={NODE_W} height={NODE_H} rx={7} className="rs-node-box" />
                <text x={8} y={16} className="rs-node-id">
                  {goal ? t("research.goal") : n.id}
                  {status ? ` · ${status}` : ""}
                </text>
                {!small && (
                  <text x={8} y={33} className="rs-node-title">
                    {title.length > 26 ? `${title.slice(0, 25)}…` : title}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>
      <GraphZoomControls
        zoom={v.k}
        onZoomIn={() => {
          touched.current = true;
          zoomAbout(1.25, size.w / 2, size.h / 2);
        }}
        onZoomOut={() => {
          touched.current = true;
          zoomAbout(0.8, size.w / 2, size.h / 2);
        }}
        onFit={() => {
          touched.current = false;
          setView(fitView());
        }}
        onRelayout={() => {
          touched.current = false;
          setView(fitView());
        }}
      />
      <ul className="rs-legend" aria-label={t("research.legend")}>
        <li className="rs-edge-key rs-edge-rebuttal">{t("research.edge.rebuttal")}</li>
        <li className="rs-edge-key rs-edge-outcome">{t("research.edge.outcome")}</li>
      </ul>
    </div>
  );
}

export { LAYERS };
