/**
 * A Work's old-format argument graph, read only (spec Q9, ticket 06). The workbench does not convert, rewrite or delete the
 * old file (`argument-graphs/<id>.json`): it stays on disk and this view shows it on the same canvas, marked as an old-format
 * graph. To bring the Work into the argument library, read the paper again (the file is written in the shared schema).
 * Old kinds are three (native, end, normal); Grounds is one paragraph without per-item sources; a Source is text with an
 * optional jump target.
 */
import type { ArgumentGraph } from "@argelanderspace/contracts";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LayeredGraphCanvas, type LayeredCanvasStash } from "../graph/LayeredGraphCanvas";
import { Icon } from "../lib/icons";
import { ActionButton, InlineMessage } from "../ui";
import { ROLE_COLOR } from "./canvasModel";
import { Md } from "./ArgumentPanel";
import { edgeKey, ROLE_NAME } from "./model";

const KIND_COLOR = { native: "var(--ag-native)", end: "var(--ag-end)", normal: "var(--ag-normal)" } as const;

export function LegacyGraphView({ graph, workId, onOpenSource, onReread }: { graph: ArgumentGraph; workId: string; onOpenSource: (docId: string, anchor: string | null) => void; /** Starts the read-a-paper skill on this Work in a new Copilot conversation (the page button of ticket 11); absent where the workbench has no Copilot panel. */ onReread?: () => void }) {
  const { t } = useTranslation();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const stash = useRef<LayeredCanvasStash>({}).current;
  const kindName = (k: keyof typeof KIND_COLOR) => t(`argument.legacy.kind.${k}` as "argument.legacy.kind.native");
  const { nodes, edges } = useMemo(
    () => ({
      nodes: graph.arguments.map((a) => ({
        id: a.id,
        label: a.title,
        name: `${a.title}, ${kindName(a.kind)}`,
        color: KIND_COLOR[a.kind],
        ringed: a.kind === "end",
        pin: a.kind === "native" ? ("first" as const) : a.kind === "end" ? ("last" as const) : undefined,
      })),
      edges: graph.edges.map((e) => ({ id: edgeKey(e), from: e.from, to: e.to, color: ROLE_COLOR[e.role], dash: e.role === "backing" ? ("dashed" as const) : e.role === "rebuttal" ? ("dotted" as const) : undefined, label: ROLE_NAME[e.role], tag: e.role })),
    }),
    [graph, t]
  );
  const a = graph.arguments.find((x) => x.id === selectedId) ?? null;
  const section = (name: string, text: string) =>
    text.trim() ? (
      <section className="ag-section" key={name}>
        <div className="ag-section-head">
          <h4>{name}</h4>
        </div>
        <Md text={text} />
      </section>
    ) : null;
  return (
    <>
      <div className="ag-legacy-banner" data-ui="argument-legacy-banner">
        <InlineMessage tone="warning" title={t("argument.legacy.title")}>
          {t("argument.legacy.body", { rev: graph.rev })}
          {onReread && <div className="ag-legacy-reread"><ActionButton mode="text" label={t("copilot.skill.reread")} tooltip={t("copilot.skill.rereadTooltip")} data-ui="argument-reread" onClick={onReread}><Icon name="sparkles" cls="ico-sm" />{t("copilot.skill.reread")}</ActionButton></div>}
        </InlineMessage>
      </div>
      <div className="view-row ag-view-row" data-layout={a ? "side" : "none"}>
        <div className="lib-main" data-ui="argument-main">
          <LayeredGraphCanvas
            nodes={nodes}
            edges={edges}
            selectedId={selectedId}
            onSelect={setSelectedId}
            stash={stash}
            sceneKey={`legacy:${workId}`}
            ui="argument"
            heading={t("argument.legacy.heading")}
            note={t("argument.legacy.note")}
            legend={
              <div className="cg-leg-row">
                {(Object.keys(KIND_COLOR) as (keyof typeof KIND_COLOR)[]).map((k) => (
                  <span key={k} className="lg-leg-edge">
                    <span className="lg-leg-node" style={{ background: KIND_COLOR[k] }} />
                    <span className="cg-leg-note">{kindName(k)}</span>
                  </span>
                ))}
              </div>
            }
            renderTooltip={(id) => {
              const x = graph.arguments.find((y) => y.id === id);
              return x ? (
                <>
                  <strong>{x.title}</strong>
                  <div className="role">{kindName(x.kind)}</div>
                </>
              ) : null;
            }}
          />
        </div>
        {a && (
          <aside className="ref-detail ag-panel" data-ui="argument-detail-legacy" data-ui-key={a.id} aria-label={t("argument.view.panel.label")}>
            <div className="ref-detail-scroll">
              <div className="ref-detail-head">
                <span className="ag-panel-kind">
                  <span className="tag mono">{a.id}</span>
                  <span className="tag">{kindName(a.kind)}</span>
                </span>
                <ActionButton unstyled mode="icon" iconSize="small" iconName="x" className="btn icon ghost" data-ui="close-argument-detail" label={t("argument.view.panel.close")} tooltip={t("argument.view.panel.close")} onClick={() => setSelectedId(null)} />
              </div>
              <h1 className="ref-detail-title serif">{a.title || t("argument.view.panel.untitled")}</h1>
              {section("Claim", a.claim)}
              {section("Grounds", a.grounds)}
              {a.grounds.trim() && <div className="ag-hint tiny">{t("argument.legacy.groundsNote")}</div>}
              {section("Warrant", a.warrant)}
              {section("Backing", a.backing)}
              {section("Qualifier", a.qualifier)}
              {section("Rebuttal", a.rebuttal)}
              {a.sources.length > 0 && (
                <section className="ag-section">
                  <div className="ag-section-head">
                    <h4>{t("argument.view.panel.sources")}</h4>
                  </div>
                  <div className="ag-source-list">
                    {a.sources.map((s, i) =>
                      s.target ? (
                        <button key={i} type="button" className="ag-source link" data-ui="open-argument-source" onClick={() => onOpenSource(s.target!.doc_id, "anchor" in s.target! && s.target!.anchor ? s.target!.anchor : "page" in s.target! && s.target!.page ? `page-${s.target!.page}` : null)}>
                          <Icon name="file-text" cls="ico-sm" />
                          {s.text || s.target.doc_id}
                        </button>
                      ) : (
                        <span key={i} className="ag-source">
                          {s.text}
                        </span>
                      )
                    )}
                  </div>
                </section>
              )}
            </div>
          </aside>
        )}
      </div>
    </>
  );
}
