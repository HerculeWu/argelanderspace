/**
 * The argument library mode's route and navigation bus (sci-skills-alignment ticket 09), the same arrangement as the explore
 * and argument graph modes (`explore-route.ts`, `argument-route.ts`; the bus is `hash-route.ts`'s): the open mode owns the URL
 * as `/#argument-library` (papers and the links between them) or `/#argument-library/<url-encoded member key>` (one paper
 * opened). Entering the mode pushes one history entry (Back leaves it); moving between papers inside it only replaces the
 * entry, so Back leaves the mode instead of walking the papers. The selected card is not in the URL.
 *
 * A boot-time or hashchange request is held as `pending` until a Library page registers (the Shell meanwhile makes sure a
 * Library pane exists); a request may name the pane that must host the mode.
 */
import { createRouteBus } from "./hash-route";

const PATTERN = /^#argument-library(?:\/([^/?#]+))?$/;

/** `null`: the hash is not this mode. `{ key: null }`: the overview; `{ key }`: that paper opened. */
export function parseArgumentLibraryHash(hash: string): { key: string | null } | null {
  const m = PATTERN.exec(hash);
  if (!m) return null;
  if (m[1] === undefined) return { key: null };
  try {
    const key = decodeURIComponent(m[1]);
    return key === "" ? { key: null } : { key };
  } catch {
    return { key: null };
  }
}

export const argumentLibraryUrl = (key: string | null): string =>
  key === null ? "/#argument-library" : `/#argument-library/${encodeURIComponent(key)}`;

const at = (): string => window.location.pathname + window.location.hash;

/** pushState: browser Back returns to the Library. A sandboxed preview that disallows History still works without it. */
export function pushArgumentLibraryUrl(key: string | null): void {
  try {
    const target = argumentLibraryUrl(key);
    if (at() !== target) window.history.pushState(null, "", target);
  } catch {
    /* ignore */
  }
}
/** The paper changed inside the open mode: the same entry, a new address. */
export function replaceArgumentLibraryUrl(key: string | null): void {
  try {
    const target = argumentLibraryUrl(key);
    if (at() !== target) window.history.replaceState(window.history.state, "", target);
  } catch {
    /* ignore */
  }
}
export function clearArgumentLibraryUrl(): void {
  try {
    if (parseArgumentLibraryHash(window.location.hash) !== null) window.history.pushState(null, "", window.location.pathname || "/");
  } catch {
    /* ignore */
  }
}

export interface ArgumentLibraryTarget {
  paneId?: number;
  /** Whether this Library page currently shows the mode. */
  isOpen(): boolean;
  /** Show the mode (on the paper `key`, or the overview when null); `push` writes the URL (a UI entry). */
  open(key: string | null, opts: { push: boolean; card?: string }): void;
  /** Leave the mode (the URL no longer names it). */
  exit(): void;
}

interface Request {
  key: string | null;
  /** The card (`<key>:<card id>`) to select once the mode shows (a reference elsewhere that jumps to it). */
  card?: string;
  push: boolean;
  paneId?: number;
}

const bus = createRouteBus<ArgumentLibraryTarget, Request>({
  active: (t) => t.isOpen(),
  open: (t, r) => t.open(r.key, { push: r.push, ...(r.card === undefined ? {} : { card: r.card }) }),
  exit: (t) => t.exit(),
  accepts: (t, r) => r.paneId === undefined || t.paneId === r.paneId,
});

export const argumentLibraryBus = {
  request(key: string | null, opts: { push?: boolean; paneId?: number; card?: string } = {}): void {
    bus.request({ key, push: opts.push ?? false, ...(opts.paneId === undefined ? {} : { paneId: opts.paneId }), ...(opts.card === undefined ? {} : { card: opts.card }) });
  },
  exit: (): void => bus.exit(),
  register: (t: ArgumentLibraryTarget): (() => void) => bus.register(t),
  /** Whether pane `paneId` shows the open mode. */
  hostedBy(paneId: number): boolean {
    const t = bus.peek();
    return t !== undefined && (t.paneId === undefined || t.paneId === paneId);
  },
};
