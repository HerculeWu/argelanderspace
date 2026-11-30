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
  /** The members and states of the last pair of reads that both answered; null before the first one. */
  read: ReadOk | null;
  /** `library.json`'s cards, from the same pair as `read`; null before the first one. */
  graph: ArgumentLibraryGraphResult | null;
  /** The latest refresh failed (in either read): `read` and `graph` are both from before it, as a pair. */
  problem: ReadProblem | null;
  /** The first read has not answered yet. */
  loading: boolean;
  reload: () => Promise<void>;
}

/**
 * The argument library the page shows: `GET /api/argument-library` (members, links, Audit Notes, how `library.json`
 * stands, the fingerprint of `links.json`) and `GET /api/argument-library/graph` (its cards), read together and read again
 * whenever a file of the library changes (the page's own write, an agent, a hand edit), a paper folder changes (that can
 * make `library.json` older than its inputs) or a Work changes (a cite key, a title). Only the newest read is kept.
 *
 * The two reads are one pair of data: `read` says which members are in `library.json` and what is stale, `graph` is what
 * `library.json` holds, and one without the other from the same moment would put an old graph beside new members. So a
 * refresh replaces BOTH when both answered, and when either failed it replaces NEITHER (both stay as they were and
 * `problem` says the refresh failed, which the page shows as a banner: what is shown is not current). The very first load
 * has nothing older to keep, so when either read fails the page holds nothing and shows the failure (never half a library).
 */
export function useArgumentLibrary(): LibraryLoad {
  const [pair, setPair] = useState<{ read: ReadOk | null; graph: ArgumentLibraryGraphResult | null }>({ read: null, graph: null });
  const [problem, setProblem] = useState<ReadProblem | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const alive = useRef(true);

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    const [r, g] = await Promise.all([fetchLibraryRead(), fetchLibraryGraph()]);
    if (!alive.current || mine !== seq.current) return;
    let failed: ReadProblem | null = null;
    let readOk: ReadOk | null = null;
    if (r.ok) {
      if (r.data.ok) readOk = r.data;
      else failed = { kind: "answer", detail: r.data.detail };
    } else failed = { kind: r.kind, detail: r.detail };
    if (!g.ok) failed ??= { kind: g.kind, detail: g.detail };
    setPair((before) => {
      if (failed === null) return { read: readOk, graph: g.ok ? g.data : null };
      // a failed refresh keeps the pair as it was. With nothing held yet (the first load) there is no pair to keep: one
      // read without the other would say "no members" or "no cards" of a library nobody has seen, so the page shows the
      // failure, with its reason and a retry, until both answer.
      return before;
    });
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

  return { read: pair.read, graph: pair.graph, problem, loading, reload };
}
