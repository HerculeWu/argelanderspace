/**
 * The argument library mode's route and navigation bus (sci-skills-alignment ticket 09), the same arrangement as the explore
 * and argument graph modes (`explore-route.ts`, `argument-route.ts`; the bus is `hash-route.ts`'s): the open mode owns the URL
 * as `/#argument-library` (papers and the links between them) or `/#argument-library/<url-encoded member key>` (one paper
 * opened). Entering the mode pushes one history entry (Back leaves it); opening a paper from the overview pushes another (Back
 * returns to the overview), and moving from one paper to another replaces the entry, so Back does not walk every paper looked
 * at. The selected card is not in the URL. The route is `hash-route.ts`'s `createHashRoute` with an optional key.
 *
 * A boot-time or hashchange request is held as `pending` until a Library page registers (the Shell meanwhile makes sure a
 * Library pane exists); a request may name the pane that must host the mode.
 */
import { createHashRoute, createRouteBus } from "./hash-route";

const route = createHashRoute("argument-library", { optionalKey: true });

/** `null`: the hash is not this mode. `{ key: null }`: the overview; `{ key }`: that paper opened. A key that does not decode is the overview. */
export function parseArgumentLibraryHash(hash: string): { key: string | null } | null {
  const m = route.match(hash);
  return m === null ? null : { key: m.id };
}

export const argumentLibraryUrl = route.url;
/** pushState: browser Back returns to where the address was before (the overview, when a paper was opened from it). */
export const pushArgumentLibraryUrl = route.push;
/** The paper changed inside the open mode, or the address named something that is not shown: the same entry, a new address. */
export const replaceArgumentLibraryUrl = route.replace;
export const clearArgumentLibraryUrl = route.clear;

/** The marker on a history entry that opening a paper from the overview pushed: Back from it is the overview. */
const EXPANDED = { argumentLibraryExpanded: true };

/** A paper opened from the overview: its own entry, so browser Back returns to the overview. */
export function pushArgumentLibraryPaper(key: string): void {
  try {
    const target = argumentLibraryUrl(key);
    if (window.location.pathname + window.location.hash !== target) window.history.pushState(EXPANDED, "", target);
  } catch {
    /* ignore */
  }
}

/**
 * Back to the overview from an opened paper. When the paper was opened from the overview (its entry carries the marker) this
 * is the browser's Back, so the history does not grow a second overview entry (the page follows the popstate; it has already
 * shown the overview); otherwise (a deep link, a reload) the entry is replaced by the overview's address.
 */
export function returnToArgumentLibraryOverview(): void {
  try {
    const state = window.history.state as { argumentLibraryExpanded?: boolean } | null;
    if (state?.argumentLibraryExpanded === true) {
      window.history.back();
      return;
    }
  } catch {
    /* ignore */
  }
  replaceArgumentLibraryUrl(null);
}

/**
 * The mode stopped showing a paper without going "back" (the whole-library view, or a library too large to expand a paper):
 * the entry stays, its address becomes the overview's and it no longer carries the "expanded" marker, so Escape and Back
 * mean what the screen shows.
 */
export function settleOnArgumentLibraryOverview(): void {
  try {
    const target = argumentLibraryUrl(null);
    window.history.replaceState(null, "", target);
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
