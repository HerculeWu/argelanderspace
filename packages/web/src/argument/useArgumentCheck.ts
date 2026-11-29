/**
 * The check of a Work's argument file (ticket 06): the bundled `library check` plus the workbench's own findings, computed
 * on the server when asked and never stored. The hook runs it for the file the page shows: once when a file appears, and
 * again (after a short pause, so a burst of saves is one run) whenever the file's fingerprint or `reading.json` changes. A run
 * that is still going when the file changes is dropped. `graphRules` says whether the graph rules (cycles, Ends, paths)
 * really ran: only `ran` is a complete answer, and the page says so when it is not.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { type ArgumentCheck, fetchArgumentCheck } from "../api/argument";

export type CheckState = { phase: "idle" } | { phase: "running"; previous: ArgumentCheck | null } | { phase: "done"; check: ArgumentCheck } | { phase: "failed"; previous: ArgumentCheck | null };

const PAUSE_MS = 500;

/** `key` changes whenever what the check reads changes (the file's fingerprint and `reading.json`'s state); null: nothing to check. */
export function useArgumentCheck(workId: string, key: string | null) {
  const [state, setState] = useState<CheckState>({ phase: "idle" });
  const stateRef = useRef(state);
  stateRef.current = state;
  const abort = useRef<AbortController | null>(null);
  const run = useCallback(() => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const last = stateRef.current;
    const previous = last.phase === "done" ? last.check : last.phase === "running" || last.phase === "failed" ? last.previous : null;
    setState({ phase: "running", previous });
    void fetchArgumentCheck(workId, controller.signal).then(
      (loaded) => {
        if (controller.signal.aborted) return;
        setState(loaded.kind === "ok" ? { phase: "done", check: loaded.check } : { phase: "failed", previous });
      },
      () => undefined // aborted
    );
  }, [workId]);
  useEffect(() => {
    if (key === null) {
      abort.current?.abort();
      setState({ phase: "idle" });
      return;
    }
    const timer = setTimeout(run, PAUSE_MS);
    return () => clearTimeout(timer);
  }, [key, run]);
  useEffect(() => () => abort.current?.abort(), []);
  return { state, rerun: run };
}
