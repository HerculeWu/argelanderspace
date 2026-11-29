/**
 * Reading a Work's argument file for the view (ticket 06): the latest read, refreshed whenever the server says this Work's
 * argument folder changed (`argument.changed`, from the page's own write or from anything else that wrote the files: a
 * research skill is a hand edit). A refresh keeps showing the file it has until the new read arrives; the selection is the
 * view's, not the read's. A reconnect of the socket reads once more (an event may have been missed). A refresh that fails
 * for a transient reason (no answer, a server failure) keeps the file on screen and reports `refreshFailed`; a missing
 * Work (404) or an unreadable file replaces it. The first read has no file to keep, so its failure is the error state.
 *
 * A file has no revision number, only a content fingerprint, so "never go back to an older version" cannot compare two
 * of them. The rule is about order instead: what the page adopts (the answer to its own write, a reload it asked for)
 * replaces the shown file at once, and a read that was under way when something was adopted is discarded when it comes
 * back (it may have started before that write); the server broadcasts after every write, so a read that started after
 * the adopt follows and is the server's current word.
 */
import type { ArgumentFolderRead, SharedArgumentFile } from "@argelanderspace/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { type ArgumentFileLoad, fetchArgumentFile } from "../api/argument";
import { onArgumentChanged } from "../api/ws";

export type ArgumentFileState =
  | { phase: "loading" }
  /** `read.argument` is null when the Work has no file. */
  | { phase: "ready"; read: ArgumentFolderRead }
  | { phase: "not-found" }
  | { phase: "unusable" }
  | { phase: "corrupt" }
  | { phase: "error"; unreachable: boolean };

const fromLoad = (load: ArgumentFileLoad): ArgumentFileState => (load.kind === "ok" ? { phase: "ready", read: load.read } : load.kind === "error" ? { phase: "error", unreachable: load.unreachable } : { phase: load.kind });

/** The same file and fingerprint (a read that found nothing new must not re-render the page). */
const sameRead = (a: ArgumentFolderRead, b: ArgumentFolderRead): boolean => a.fingerprint === b.fingerprint && a.key === b.key && JSON.stringify(a.reading) === JSON.stringify(b.reading) && a.figures.join("\n") === b.figures.join("\n");

export function useArgumentFile(workId: string, enabled = true) {
  const [state, setState] = useState<ArgumentFileState>({ phase: "loading" });
  const [refreshFailed, setRefreshFailed] = useState(false);
  /** A read that keeps the file on screen is under way (the notice's Retry shows it). */
  const [refreshing, setRefreshing] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const generation = useRef(0);
  /** Counts what was adopted; a read compares it with the count at its start. */
  const adopted = useRef(0);
  const abort = useRef<AbortController | null>(null);

  const read = useCallback(
    (initial: boolean) => {
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      const mine = ++generation.current;
      const adoptedAtStart = adopted.current;
      if (initial) {
        setState({ phase: "loading" });
        setRefreshFailed(false);
      }
      setRefreshing(!initial);
      void fetchArgumentFile(workId, controller.signal).then(
        (load) => {
          // a later read (or another Work) owns the state now
          if (mine !== generation.current) return;
          setRefreshing(false);
          if (!initial && load.kind === "error" && stateRef.current.phase === "ready") {
            setRefreshFailed(true);
            return;
          }
          setRefreshFailed(false);
          const next = fromLoad(load);
          setState((current) => {
            if (current.phase !== "ready" || next.phase !== "ready") return next;
            // something was adopted while this read was under way: it may be older than that, and a broadcast follows
            if (!initial && adopted.current !== adoptedAtStart) return current;
            return sameRead(current.read, next.read) ? current : next;
          });
        },
        () => undefined // aborted
      );
    },
    [workId]
  );

  /** Takes the file the page itself just wrote (the answer to its PUT) or just read again as the current one. */
  const adopt = useCallback((read: ArgumentFolderRead) => {
    adopted.current++;
    setRefreshFailed(false);
    setState((current) => (current.phase === "ready" && sameRead(current.read, read) ? current : { phase: "ready", read }));
  }, []);

  useEffect(() => {
    if (!enabled) return;
    read(true);
    const off = onArgumentChanged(
      (msg) => {
        if (msg.work_id === workId || msg.work_id === null) read(false);
      },
      () => read(false)
    );
    return () => {
      off();
      generation.current++;
      abort.current?.abort();
    };
  }, [enabled, workId, read]);

  return { state, reload: () => read(true), refresh: () => read(false), refreshFailed, refreshing, adopt };
}

/** The file the state holds (null when none, or while the state is not `ready`). */
export const fileOf = (state: ArgumentFileState): SharedArgumentFile | null => (state.phase === "ready" ? state.read.argument : null);
