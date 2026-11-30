import type { PaperVersionRead, PaperVersionsResult } from "@argelanderspace/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchPaperVersion, fetchPaperVersions } from "../api/papers";
import type { ResearchRead } from "../api/research";
import { onPapersChanged } from "../api/ws";
import { defaultVersion } from "./versions-model";

/**
 * The Versions of one Paper and the one shown (ticket 15): both read again when the server says the Paper's folder changed
 * (a report edited in place, a PDF rebuilt, a Version added) or the connection came back. The last answer stays while a new
 * read is under way. The Version's own files are read only once `enabled` (the Versions view was opened), and again only for
 * the Version chosen.
 */
export function useVersions(name: string, enabled: boolean) {
  const [list, setList] = useState<ResearchRead<PaperVersionsResult> | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [read, setRead] = useState<{ version: string; result: ResearchRead<PaperVersionRead> } | null>(null);
  // one more every time the server says this Paper's folder changed: the Version's files, its PDF and its check are read again
  // for it, even when the list's own answer is the same (a report rewritten in place at the same size)
  const [generation, setGeneration] = useState(0);
  const listSeq = useRef(0);
  const readSeq = useRef(0);

  const loadList = useCallback(async () => {
    const mine = ++listSeq.current;
    const next = await fetchPaperVersions(name);
    if (mine === listSeq.current) setList(next);
  }, [name]);
  const loadRead = useCallback(
    async (version: string) => {
      const mine = ++readSeq.current;
      const next = await fetchPaperVersion(name, version);
      if (mine === readSeq.current) setRead({ version, result: next });
    },
    [name]
  );

  useEffect(() => {
    listSeq.current++;
    readSeq.current++;
    setList(null);
    setChosen(null);
    setRead(null);
    setGeneration(0);
  }, [name]);

  useEffect(() => {
    if (!enabled) return;
    void loadList();
    return onPapersChanged(
      (names) => {
        if (names.length === 0 || names.includes(name)) {
          setGeneration((g) => g + 1);
          void loadList();
        }
      },
      () => {
        setGeneration((g) => g + 1);
        void loadList();
      }
    );
  }, [enabled, name, loadList]);

  // the list's answer, as a signature that changes when a Version's files change (so the shown Version is read again)
  const signature = list?.ok && list.data.ok ? JSON.stringify([...list.data.versions, list.data.final]) : "";
  // the Version shown: the user's choice while it is still listed, else the newest
  useEffect(() => {
    if (!list?.ok || !list.data.ok) return;
    const listed = [...list.data.versions.map((v) => v.name), ...(list.data.final ? [list.data.final.name] : [])];
    if (chosen === null || !listed.includes(chosen)) setChosen(defaultVersion(list.data.versions, list.data.final));
  }, [signature]);
  useEffect(() => {
    if (!enabled || chosen === null) return;
    void loadRead(chosen);
  }, [enabled, chosen, signature, generation, loadRead]);

  return { list, chosen, generation, choose: setChosen, read: read && read.version === chosen ? read.result : null };
}
