import type { ArgumentLibraryGraphResult } from "@argelanderspace/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchLibraryGraph, fetchLibraryRead } from "../api/argument-library";
import { onArgumentChanged, onArgumentLibraryChanged, onLibraryChanged } from "../api/ws";
import type { ReadOk } from "./model";

/** Why the latest attempt to read failed (the page keeps what it had read before and says so). */
export interface ReadProblem {
  kind: "unreachable" | "refused" | "unreadable" | "answer";
  detail: string;
}

export interface LibraryLoad {
  /** The last read that answered ok; null before the first one. */
  read: ReadOk | null;
  /** `library.json`'s cards, as the last graph read gave them; null before the first one. */
  graph: ArgumentLibraryGraphResult | null;
  /** The latest read failed: what is shown is from before it. */
  problem: ReadProblem | null;
  /** The first read has not answered yet. */
  loading: boolean;
  reload: () => Promise<void>;
}

/**
 * The argument library the page shows: `GET /api/argument-library` (members, links, Audit Notes, how `library.json`
 * stands, the fingerprint of `links.json`) and `GET /api/argument-library/graph` (its cards), read together and read again
 * whenever a file of the library changes (the page's own write, an agent, a hand edit), a paper folder changes (that can
 * make `library.json` older than its inputs) or a Work changes (a cite key, a title). Only the newest read is kept, and a
 * failed read never replaces what was read before.
 */
export function useArgumentLibrary(): LibraryLoad {
  const [read, setRead] = useState<ReadOk | null>(null);
  const [graph, setGraph] = useState<ArgumentLibraryGraphResult | null>(null);
  const [problem, setProblem] = useState<ReadProblem | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const alive = useRef(true);

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    const [r, g] = await Promise.all([fetchLibraryRead(), fetchLibraryGraph()]);
    if (!alive.current || mine !== seq.current) return;
    let failed: ReadProblem | null = null;
    if (r.ok) {
      if (r.data.ok) setRead(r.data);
      else failed = { kind: "answer", detail: r.data.detail };
    } else failed = { kind: r.kind, detail: r.detail };
    if (g.ok) setGraph(g.data);
    else failed ??= { kind: g.kind, detail: g.detail };
    setProblem(failed);
    setLoading(false);
  }, []);

  useEffect(() => {
    alive.current = true;
    void reload();
    const again = () => void reload();
    const offs = [onArgumentLibraryChanged(again, again), onArgumentChanged(again, again), onLibraryChanged(again)];
    return () => {
      alive.current = false;
      for (const off of offs) off();
    };
  }, [reload]);

  return { read, graph, problem, loading, reload };
}
