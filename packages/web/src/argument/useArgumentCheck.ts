/**
 * The check of a Work's argument file (ticket 06): the bundled `library check` plus the workbench's own findings, computed
 * on the server when asked and never stored. The hook runs it for the file the page shows: once when a file appears, and
 * again (after a short pause, so a burst of saves is one run) whenever the file's fingerprint or `reading.json` changes.
 *
 * A result belongs to the file it checked, and only to that one. The moment what the check reads changes (`key`), the last
 * result is void: the state is `running` (never "passed") until the new one arrives, a request still under way for the old
 * file is aborted at once, and an answer that names another fingerprint than the one the page shows is dropped and asked
 * again. A failed run says it failed and why (the server's own note: a timeout, an interruption, no runner, a refusal);
 * it never shows the previous run's result. `graphRules` says whether the graph rules (cycles, Ends, paths) really ran:
 * only `ran` is a complete answer, and the chip itself says so when it is not.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ArgumentCheck } from "../api/argument";
import { type ArgumentTarget, workTarget } from "./target";

export type CheckState =
  | { phase: "idle" }
  | { phase: "running" }
  | { phase: "done"; check: ArgumentCheck }
  | { phase: "failed"; reason: "unreachable" | "server"; note: string | null };

const PAUSE_MS = 500;
/** A file that moves on under a running check is checked again, a few times at most (never a loop). */
const RETRIES = 3;

/**
 * `key` changes whenever what the check reads changes (the file's fingerprint and `reading.json`'s state); null: nothing to
 * check. `fingerprint` is the file's own (`null`: none), what an answer must name to be taken.
 */
export function useArgumentCheck(workId: string, key: string | null, fingerprint: string | null, given?: ArgumentTarget) {
  const target = useMemo(() => given ?? workTarget(workId), [given, workId]);
  /** The result with the key it was made for: it is shown only while that is still the page's key. */
  const [held, setHeld] = useState<{ key: string; state: CheckState } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const keyRef = useRef(key);
  keyRef.current = key;
  const fingerprintRef = useRef(fingerprint);
  fingerprintRef.current = fingerprint;

  const run = useCallback(
    (forKey: string, attempt = 0) => {
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      setHeld({ key: forKey, state: { phase: "running" } });
      void target.check(controller.signal).then(
        (loaded) => {
          if (controller.signal.aborted || keyRef.current !== forKey) return;
          if (loaded.kind !== "ok") {
            setHeld({ key: forKey, state: { phase: "failed", reason: loaded.reason, note: loaded.note } });
            return;
          }
          // an answer about another file than the one on screen is not this key's: ask again
          if (fingerprintRef.current !== null && loaded.check.fingerprint !== fingerprintRef.current) {
            if (attempt < RETRIES) run(forKey, attempt + 1);
            else setHeld({ key: forKey, state: { phase: "failed", reason: "server", note: null } });
            return;
          }
          setHeld({ key: forKey, state: { phase: "done", check: loaded.check } });
        },
        () => undefined // aborted
      );
    },
    [target]
  );
  useEffect(() => {
    if (key === null) {
      abort.current?.abort();
      setHeld(null);
      return;
    }
    // the old file's request is dropped at once, not after the pause
    abort.current?.abort();
    const timer = setTimeout(() => run(key), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [key, run]);
  useEffect(() => () => abort.current?.abort(), []);

  const state: CheckState = key === null ? { phase: "idle" } : held && held.key === key ? held.state : { phase: "running" };
  return { state, rerun: () => key !== null && run(key) };
}
