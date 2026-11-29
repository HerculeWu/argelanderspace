/**
 * Where a Source string jumps to (spec Q10, ADR 0017): the string is worked out against the Work's main Doc when it is shown
 * and never saved. The main Doc is the Work's first Doc; its structure is read once. A Doc without a numbered structure (most
 * PDF Docs), a place the Doc does not have or text that names no place all resolve to nothing, and the page shows the text only.
 */
import { type ArgumentSourceJump, resolveArgumentSource } from "@argelanderspace/contracts";
import { useCallback, useEffect, useState } from "react";
import { fetchDocIr } from "../api/argument";

export type SourceResolver = (text: string) => (ArgumentSourceJump & { docId: string }) | null;

export function useSourceResolver(mainDocId: string | null): SourceResolver {
  const [ir, setIr] = useState<{ docId: string; ir: Awaited<ReturnType<typeof fetchDocIr>> } | null>(null);
  useEffect(() => {
    setIr(null);
    if (mainDocId === null) return;
    const controller = new AbortController();
    void fetchDocIr(mainDocId, controller.signal).then(
      (loaded) => {
        if (!controller.signal.aborted) setIr({ docId: mainDocId, ir: loaded });
      },
      () => undefined
    );
    return () => controller.abort();
  }, [mainDocId]);
  return useCallback(
    (text) => {
      if (!ir || ir.ir === null || text.trim() === "") return null;
      const jump = resolveArgumentSource(text, ir.ir);
      return jump ? { ...jump, docId: ir.docId } : null;
    },
    [ir]
  );
}
