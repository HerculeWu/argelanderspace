import type { PaperVersionRead, PaperVersionsResult } from "@argelanderspace/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchPaperVersion, fetchPaperVersions } from "../api/papers";
import type { ResearchRead } from "../api/research";
import { onPapersChanged } from "../api/ws";
import { defaultVersion } from "./versions-model";

/** The shown Version's content is read again at most this often while its stamp keeps changing (the last change always lands). */
export const VERSION_REFRESH_MS = 1500;

/**
 * The Versions of one Paper and the one shown (ticket 15). The server says only THAT the Paper's folder changed
 * (`papers.changed`); the list is read again then, and every Version in it carries a `stamp` (what the page shows of it: its
 * files, PDFs and `sections/`, `lstat` only). Only when the SHOWN Version's stamp changed is its content read again (once), its
 * PDF fetched again and its check marked out of date (`generation` goes up); a change in another Version leaves the view
 * alone. Changes that follow each other are merged: at most one refresh per `VERSION_REFRESH_MS`, the last one never lost.
 * The last answer stays while a new read is under way. The Version's own files are read only once `enabled`.
 */
export function useVersions(name: string, enabled: boolean) {
  const [list, setList] = useState<ResearchRead<PaperVersionsResult> | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [read, setRead] = useState<{ version: string; result: ResearchRead<PaperVersionRead> } | null>(null);
  // the stamp the shown Version was last read at (and the count of refreshes since it was chosen)
  const [applied, setApplied] = useState<{ version: string; stamp: string | null } | null>(null);
  const [generation, setGeneration] = useState(0);
  const listSeq = useRef(0);
  const readSeq = useRef(0);
  const lastApplied = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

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
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setList(null);
    setChosen(null);
    setRead(null);
    setApplied(null);
    setGeneration(0);
  }, [name]);

  useEffect(() => {
    if (!enabled) return;
    void loadList();
    return onPapersChanged(
      (names) => {
        if (names.length === 0 || names.includes(name)) void loadList();
      },
      () => void loadList()
    );
  }, [enabled, name, loadList]);

  // the Version shown: the user's choice while it is still listed, else the newest
  const names = list?.ok && list.data.ok ? [...list.data.versions.map((v) => v.name), ...(list.data.final ? [list.data.final.name] : [])] : null;
  const namesKey = names ? names.join("\u0000") : "";
  useEffect(() => {
    if (!list?.ok || !list.data.ok || !names) return;
    if (chosen === null || !names.includes(chosen)) setChosen(defaultVersion(list.data.versions, list.data.final));
  }, [namesKey]);

  // the stamp of the shown Version in the latest list
  const stampNow: string | null = list?.ok && list.data.ok && chosen !== null ? ([...list.data.versions, ...(list.data.final ? [list.data.final] : [])].find((v) => v.name === chosen)?.stamp ?? null) : null;
  const listed = names !== null && chosen !== null && names.includes(chosen);
  const stampRef = useRef<string | null>(null);
  // the list answer the shown Version was last read at (matters only when the list carries no stamp)
  const appliedList = useRef<unknown>(null);
  stampRef.current = stampNow;
  const listRef = useRef(list);
  listRef.current = list;
  useEffect(() => {
    if (!enabled || chosen === null || !listed) return;
    if (applied === null || applied.version !== chosen) {
      // another Version: read at once (its own files, its own PDF)
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      lastApplied.current = Date.now();
      appliedList.current = list;
      setApplied({ version: chosen, stamp: stampNow });
      return;
    }
    // no stamp (an older server): "both missing" is not "equal"; every new list answer counts as a change
    const same = stampNow === null ? appliedList.current === list : applied.stamp === stampNow;
    if (same) {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      return;
    }
    if (timer.current) return; // a refresh is already due: it takes the latest stamp when it comes
    const wait = Math.max(0, lastApplied.current + VERSION_REFRESH_MS - Date.now());
    timer.current = setTimeout(() => {
      timer.current = null;
      lastApplied.current = Date.now();
      appliedList.current = listRef.current;
      setApplied({ version: chosen, stamp: stampRef.current });
      setGeneration((g) => g + 1);
    }, wait);
  }, [enabled, chosen, listed, stampNow, applied, list]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );
  useEffect(() => {
    if (!enabled || applied === null) return;
    void loadRead(applied.version);
  }, [enabled, applied, loadRead]);

  return { list, chosen, generation, choose: setChosen, read: read && read.version === chosen ? read.result : null };
}
