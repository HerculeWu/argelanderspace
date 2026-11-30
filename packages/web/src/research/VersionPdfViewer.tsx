/**
 * A Version's PDF, READ ONLY (sci-skills-alignment ticket 15). The same PDFium/EmbedPDF engine the Reader uses, but none of the
 * Reader's Doc machinery: the bytes come from the Version route into memory and go to the viewer, and nothing is made of them
 * — no Doc, no annotation sidecar, no reading position, no Copilot reader page (`PdfReader` publishes one for a Doc; this
 * viewer is not a Doc). Pages, scrolling and zoom only: no selection layer, no links, no annotation layer.
 */
import { createPluginRegistration } from "@embedpdf/core";
import { EmbedPDF } from "@embedpdf/core/react";
import { usePdfiumEngine } from "@embedpdf/engines/react";
import { DocumentContent, DocumentManagerPluginPackage } from "@embedpdf/plugin-document-manager/react";
import { RenderLayer, RenderPluginPackage } from "@embedpdf/plugin-render/react";
import { ScrollStrategy, Scroller, ScrollPluginPackage, useScrollCapability } from "@embedpdf/plugin-scroll/react";
import { Viewport, ViewportPluginPackage } from "@embedpdf/plugin-viewport/react";
import { ZoomMode, ZoomPluginPackage, useZoomCapability } from "@embedpdf/plugin-zoom/react";
import pdfiumWasmUrl from "@embedpdf/pdfium/pdfium.wasm?url";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { fetchPaperVersionPdf } from "../api/papers";
import { pageFontFallback } from "../doc/pdf-font-fallback";
import { ActionButton } from "../ui";
import "../doc/pdf-reader.css";

type Load = { phase: "loading" } | { phase: "absent" } | { phase: "error"; status: number; detail: string } | { phase: "ready"; bytes: ArrayBuffer; revision: number };

/** Where the user is in the document: kept across a reload of the same file so a rebuilt PDF opens where they were. */
type View = { page: number; zoom: number | string | null };

/**
 * `generation` goes up each time the shown Version changed (its stamp): the file is fetched again (the same path may now
 * hold other bytes, with another number of pages). The document on screen stays while the new bytes come; the new document
 * opens on the page the user was on (the last page when it has fewer) and at their zoom.
 */
export function VersionPdfViewer({ paper, version, file, generation, gone = false }: { paper: string; version: string; file: string; generation: number; gone?: boolean }) {
  const { t } = useTranslation();
  const [state, setState] = useState<Load>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);
  const view = useRef<View>({ page: 1, zoom: null });
  const shownFor = useRef<string>("");
  useEffect(() => {
    // the file is not there now (being rebuilt, deleted): nothing is fetched, and where the user was is kept for when it is back
    if (gone) return;
    const abort = new AbortController();
    const key = `${paper}/${version}/${file}`;
    const sameFile = shownFor.current === key;
    if (!sameFile) {
      view.current = { page: 1, zoom: null };
      setState({ phase: "loading" });
    }
    void fetchPaperVersionPdf(paper, version, file, abort.signal)
      .then((result) => {
        if (abort.signal.aborted) return;
        // where the user was is kept across a failure too (the file may be back a moment later): only another file resets it
        if (result.ok) shownFor.current = key;
        setState((was) => (result.ok ? { phase: "ready", bytes: result.bytes, revision: was.phase === "ready" ? was.revision + 1 : 0 } : result.status === 404 ? { phase: "absent" } : { phase: "error", status: result.status, detail: result.detail }));
      })
      .catch(() => undefined);
    return () => abort.abort();
  }, [paper, version, file, attempt, generation, gone]);

  if (gone || state.phase === "absent")
    return (
      <div className="pdf-reader-state" data-ui="paper-version-pdf-gone" role="status">
        {t("research.paper.version.pdfGone", { file })}
      </div>
    );

  if (state.phase === "loading")
    return (
      <div className="pdf-reader-state" data-ui="paper-version-pdf-loading" role="status">
        {t("pdfReader.loading")}
      </div>
    );
  if (state.phase === "error")
    return (
      <div className="pdf-reader-state" data-ui="paper-version-pdf-error" role="alert">
        <p>{t("research.paper.version.pdfFailed", { status: state.status })}</p>
        <ActionButton unstyled mode="text" data-ui="paper-version-pdf-retry" label={t("pdfReader.retry")} tooltip={t("pdfReader.retry")} onClick={() => setAttempt((n) => n + 1)}>
          {t("pdfReader.retry")}
        </ActionButton>
      </div>
    );
  return <PdfEngine key={`${paper}/${version}/${file}/${state.revision}`} id={`${paper}/${version}/${file}`} name={file} bytes={state.bytes} view={view} />;
}

function PdfEngine({ id, name, bytes, view }: { id: string; name: string; bytes: ArrayBuffer; view: React.MutableRefObject<View> }) {
  const { t } = useTranslation();
  const wasmUrl = useMemo(() => new URL(pdfiumWasmUrl, window.location.href).href, []);
  const fontFallback = useMemo(() => pageFontFallback(window.location.href), []);
  const { engine, isLoading, error } = usePdfiumEngine({ wasmUrl, worker: true, encoderPoolSize: 1, fontFallback });
  const plugins = useMemo(
    () => [
      createPluginRegistration(DocumentManagerPluginPackage, { initialDocuments: [{ buffer: bytes.slice(0), name, documentId: id, scale: 1 }] }),
      createPluginRegistration(ViewportPluginPackage, { viewportGap: 12 }),
      createPluginRegistration(ScrollPluginPackage, { defaultStrategy: ScrollStrategy.Vertical }),
      createPluginRegistration(ZoomPluginPackage, { defaultZoomLevel: ZoomMode.FitWidth }),
      createPluginRegistration(RenderPluginPackage),
    ],
    [bytes, id, name]
  );
  if (error)
    return (
      <div className="pdf-reader-state" role="alert">
        {t("pdfReader.engineFailed")}
      </div>
    );
  if (isLoading || !engine)
    return (
      <div className="pdf-reader-state" role="status">
        {t("pdfReader.engineLoading")}
      </div>
    );
  return (
    <div className="rs-pv-pdf" data-ui="paper-version-pdf" data-ui-key={id}>
      <EmbedPDF engine={engine} plugins={plugins}>
        {({ pluginsReady, activeDocumentId }) =>
          pluginsReady ? (
            <DocumentContent documentId={activeDocumentId ?? id}>
              {({ documentState, isLoaded, isError }) =>
                isError ? (
                  <div className="pdf-reader-state" role="alert">
                    {t("pdfReader.failed")}
                  </div>
                ) : !isLoaded ? (
                  <div className="pdf-reader-state" role="status">
                    {t("pdfReader.loading")}
                  </div>
                ) : (
                  <Pages id={id} total={documentState.document?.pageCount ?? 0} view={view} />
                )
              }
            </DocumentContent>
          ) : (
            <div className="pdf-reader-state" role="status">
              {t("pdfReader.engineLoading")}
            </div>
          )
        }
      </EmbedPDF>
    </div>
  );
}

function Pages({ id, total, view }: { id: string; total: number; view: React.MutableRefObject<View> }) {
  const { t } = useTranslation();
  const { provides: scroll } = useScrollCapability();
  const { provides: zoom } = useZoomCapability();
  const [page, setPage] = useState(view.current.page);
  const restored = useRef(false);
  useEffect(() => {
    if (!scroll || !zoom || restored.current) return;
    const saved = view.current;
    const scope = scroll.forDocument(id);
    const zoomScope = zoom.forDocument(id);
    const wantZoom = typeof saved.zoom === "number" ? saved.zoom : null;
    // the page the user was on, or the last one when the rebuilt document is shorter
    const target = Math.min(Math.max(1, saved.page), Math.max(1, total));
    if (target <= 1 && wantZoom === null) {
      restored.current = true;
      return;
    }
    // a request made before the plugin has laid the document out is lost to its own fit-width pass that follows the load: the
    // zoom is asked for again, in painted frames, until it holds; a scroll asked for before the layout exists and the viewport has
    // subscribed is lost the same way (the Reader's link landing has the same lesson), so the page is asked for again too, and
    // both must hold for a few frames before the user's own movements are recorded again
    const pageInView = (n: number): boolean => {
      const scroller = document.querySelector<HTMLElement>(`[data-ui="paper-version-pdf"][data-ui-key="${CSS.escape(id)}"] .pdf-viewport`);
      const page = scroller?.querySelector<HTMLElement>(`[data-ui="paper-version-pdf-page"][data-ui-key="${n - 1}"]`);
      if (!scroller || !page) return false;
      const box = scroller.getBoundingClientRect();
      const rect = page.getBoundingClientRect();
      if (rect.height <= 0 || rect.bottom <= box.top || rect.top >= box.bottom) return false;
      const atEnd = scroller.scrollHeight > scroller.clientHeight + 1 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
      return rect.top <= box.top + 24 || atEnd;
    };
    const zoomHolds = (): boolean => {
      if (wantZoom === null) return true;
      const state = zoomScope.getState();
      return typeof state.zoomLevel === "number" && Math.abs(state.currentZoomLevel - wantZoom) < 0.002;
    };
    let frame = 0;
    let framesLeft = 300;
    let landed = 0;
    let cancelled = false;
    const step = () => {
      if (cancelled) return;
      if (--framesLeft < 0) {
        restored.current = true;
        return;
      }
      if (scope.getTotalPages() === total && scope.getLayout().totalContentSize.height > 0) {
        if (!zoomHolds()) {
          landed = 0;
          zoomScope.requestZoom(wantZoom as never);
        } else if (target > 1 && !pageInView(target)) {
          landed = 0;
          scope.scrollToPage({ pageNumber: target, behavior: "instant" } as never);
        } else if (++landed >= 6) {
          restored.current = true;
          return;
        }
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [scroll, zoom, id, total, view]);
  useEffect(() => {
    if (!scroll) return;
    const scope = scroll.forDocument(id);
    return scope.onPageChange((event) => {
      setPage(event.pageNumber);
      if (restored.current) view.current.page = event.pageNumber;
    });
  }, [scroll, id, view]);
  useEffect(() => {
    if (!zoom) return;
    const scope = zoom.forDocument(id);
    return scope.onStateChange((state) => {
      if (restored.current) view.current.zoom = state.zoomLevel as number | string;
    });
  }, [zoom, id, view]);
  return (
    <>
      <div className="rs-pv-pdf-bar" role="toolbar" aria-label={t("pdfReader.toolbar")}>
        <ActionButton unstyled mode="icon" iconSize="regular" appearance="quiet" iconName="chevron-left" className="pdf-icon-action" disabled={!scroll || page <= 1} data-ui="previous-pdf-page" label={t("pdfReader.previousPage")} tooltip={t("pdfReader.previousPage")} onClick={() => scroll?.forDocument(id).scrollToPage({ pageNumber: page - 1 })} />
        <span>{t("pdfReader.pageOf", { page, total })}</span>
        <ActionButton unstyled mode="icon" iconSize="regular" appearance="quiet" iconName="chevron-right" className="pdf-icon-action" disabled={!scroll || page >= total} data-ui="next-pdf-page" label={t("pdfReader.nextPage")} tooltip={t("pdfReader.nextPage")} onClick={() => scroll?.forDocument(id).scrollToPage({ pageNumber: page + 1 })} />
        <span className="rs-spacer" />
        <ActionButton unstyled mode="icon" iconSize="regular" appearance="quiet" iconName="minus" className="pdf-icon-action" disabled={!zoom} data-ui="zoom-out-pdf" label={t("pdfReader.zoomOut")} tooltip={t("pdfReader.zoomOut")} onClick={() => zoom?.forDocument(id).zoomOut()} />
        <ActionButton unstyled mode="icon" iconSize="regular" appearance="quiet" iconName="fit-width" className="pdf-icon-action" disabled={!zoom} data-ui="fit-pdf-width" label={t("pdfReader.fitWidth")} tooltip={t("pdfReader.fitWidth")} onClick={() => zoom?.forDocument(id).requestZoom(ZoomMode.FitWidth)} />
        <ActionButton unstyled mode="icon" iconSize="regular" appearance="quiet" iconName="plus" className="pdf-icon-action" disabled={!zoom} data-ui="zoom-in-pdf" label={t("pdfReader.zoomIn")} tooltip={t("pdfReader.zoomIn")} onClick={() => zoom?.forDocument(id).zoomIn()} />
      </div>
      <div className="rs-pv-pdf-body">
        <Viewport className="pdf-viewport" documentId={id}>
          <Scroller
            documentId={id}
            className="pdf-scroller"
            renderPage={(p) => (
              <div className="pdf-page-content" data-ui="paper-version-pdf-page" data-ui-key={p.pageIndex} key={p.pageIndex}>
                <RenderLayer documentId={id} pageIndex={p.pageIndex} />
              </div>
            )}
          />
        </Viewport>
      </div>
    </>
  );
}
