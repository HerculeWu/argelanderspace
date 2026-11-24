/**
 * The write half of a document that is saved whole under a `rev` (the Plan page, the Writer editor). It is not
 * React: a page creates one per mounted document and reaches the server and its own state through `deps`.
 *
 * It owns what both pages did identically and had no direct test for:
 *  - a serial chain: a write starts only when the earlier ones have finished, so two edits never PUT stale revs;
 *  - the count of writes in flight, and `busy()` (those plus whatever the page still holds back, e.g. Writer's
 *    debounce);
 *  - an external change that arrives while busy is deferred, not dropped: the page's `resync` runs once when the
 *    chain goes idle (the echo of our own PUT is told apart from a CLI edit only by waiting);
 *  - `put`: a PUT whose success adopts the server's bumped rev while keeping a newer optimistic edit, if any.
 *
 * What it does not own is what to do when the server refuses. `put` returns the refusal untouched and the job
 * decides (Plan reloads the whole document, Writer rebases the unsaved draft onto the server's copy), running
 * inside the chain, so a reload or a follow-up write happens in order and while `busy()` is still true.
 */

export interface RevDoc {
  rev: number;
}

/** A PUT refused or failed; the page's own fields say which (409 with or without the current document, other). */
export type PutRefused = { ok: false };

export interface RevWriteDeps<Doc extends RevDoc, Refused extends PutRefused> {
  /** The whole-document PUT. Should resolve; a throw rejects only that job's caller. */
  put: (doc: Doc) => Promise<{ ok: true; doc: Doc } | Refused>;
  /** The document the page holds now (optimistic edits included). */
  read: () => Doc | null;
  /** Replace the page's document. */
  replace: (doc: Doc) => void;
  /** The server's answer to a successful PUT, before it is adopted (Writer keeps it as the saved base). */
  saved?: (doc: Doc) => void;
  /** Work the page holds back that is not yet a write (Writer's debounce and unsent edits). */
  holdsUnwritten?: () => boolean;
  /** Reload from the server after an external change was deferred. */
  resync: () => void | Promise<void>;
}

export type PutInChain<Doc extends RevDoc, Refused extends PutRefused> = (
  snapshot: Doc
) => Promise<{ ok: true; doc: Doc } | Refused>;

export interface RevWriteSession<Doc extends RevDoc, Refused extends PutRefused> {
  /**
   * Run `job` after every earlier job; `busy()` is true while it runs. The result is the job's. The job gets `put`
   * as its argument, so a write can only happen inside the chain: it PUTs `snapshot`, on success adopts the bumped
   * rev (a newer optimistic edit stays), on refusal returns it untouched.
   */
  enqueue: <T>(job: (put: PutInChain<Doc, Refused>) => Promise<T>) => Promise<T>;
  /** A write is running, or the page still holds unwritten work. A page's "unsaved" state reads this. */
  busy: () => boolean;
  /** If busy, remember that the document must be reloaded once idle and return true; otherwise return false. */
  deferIfBusy: () => boolean;
  /** An external change arrived: reload now, or once idle if busy. */
  externalChanged: () => void;
}

export function createRevWriteSession<Doc extends RevDoc, Refused extends PutRefused>(
  deps: RevWriteDeps<Doc, Refused>
): RevWriteSession<Doc, Refused> {
  let chain: Promise<unknown> = Promise.resolve();
  let inFlight = 0;
  let pendingExternal = false;

  const busy = () => inFlight > 0 || (deps.holdsUnwritten?.() ?? false);
  const deferIfBusy = () => {
    if (!busy()) return false;
    pendingExternal = true;
    return true;
  };
  const drain = () => {
    if (!busy() && pendingExternal) {
      // an external change arrived while we were writing — resync now
      pendingExternal = false;
      void deps.resync();
    }
  };

  const enqueue = <T>(job: (put: PutInChain<Doc, Refused>) => Promise<T>): Promise<T> => {
    type Settled = { value: T } | { error: unknown };
    const run: Promise<Settled> = chain.then(async (): Promise<Settled> => {
      inFlight++;
      try {
        return { value: await job(put) };
      } catch (error) {
        return { error };
      } finally {
        inFlight--;
        drain();
      }
    });
    chain = run;
    return run.then((settled) => {
      if ("error" in settled) throw settled.error;
      return settled.value;
    });
  };

  const put: PutInChain<Doc, Refused> = async (snapshot) => {
    const res = await deps.put(snapshot);
    if (res.ok) {
      // adopt the bumped rev; keep newer optimistic edits, if any
      const cur = deps.read();
      deps.saved?.(res.doc);
      if (cur) deps.replace(cur === snapshot ? res.doc : { ...cur, rev: res.doc.rev });
    }
    return res;
  };

  return {
    enqueue,
    busy,
    deferIfBusy,
    externalChanged: () => {
      if (!deferIfBusy()) void deps.resync();
    },
  };
}
