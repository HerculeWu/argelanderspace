/**
 * What the Versions view works out from what the server read (ticket 15): which Version is shown by default, and which entries
 * of a Version's outline list each card of the Paper's graph. Pure functions, no I/O.
 */
import type { PaperOutline, PaperVersionSummary } from "@argelanderspace/contracts";

/** The Version shown first: the highest `vN`, else `final`, else none. The caller keeps the user's own choice while it is still listed. */
export function defaultVersion(versions: readonly PaperVersionSummary[], final: PaperVersionSummary | null): string | null {
  const numbered = versions.filter((v) => v.number !== null);
  const last = numbered[numbered.length - 1];
  return last ? last.name : final ? final.name : null;
}

/** One outline entry that lists a card: its id and the title of the section it sits in (null: before any section). */
export interface OutlineUse {
  id: string;
  section: string | null;
}

/**
 * Card id → the entries of the outline that list it (in outline order, each entry once per card). Only cards of `cardIds` are
 * keyed: an outline may name a card the graph does not have (`lint-outline` reports it), and that is shown on the outline's own
 * chip, never as a mark on a card that is not there.
 */
export function outlineUses(outline: PaperOutline | null, cardIds: ReadonlySet<string>): Map<string, OutlineUse[]> {
  const uses = new Map<string, OutlineUse[]>();
  for (const entry of outline?.entries ?? []) {
    for (const card of entry.cards) {
      if (!cardIds.has(card.id)) continue;
      const list = uses.get(card.id) ?? [];
      if (!list.some((u) => u.id === entry.id)) list.push({ id: entry.id, section: entry.section });
      uses.set(card.id, list);
    }
  }
  return uses;
}

/** How many of the graph's argument cards the outline lists at all (`argumentIds`: the cards the canvas shows, never a figure). */
export const listedCount = (uses: ReadonlyMap<string, readonly OutlineUse[]>, argumentIds: ReadonlySet<string>): number => [...argumentIds].filter((id) => uses.has(id)).length;

/** The argument cards no entry of the outline lists, in the graph's order. */
export const unlistedCards = (uses: ReadonlyMap<string, readonly OutlineUse[]>, argumentIds: Iterable<string>): string[] => [...argumentIds].filter((id) => !uses.has(id));

/** How many entries a tooltip or a panel names before saying how many more there are. */
export const ENTRIES_SHOWN_IN_MARK = 5;
export const ENTRIES_SHOWN_IN_PANEL = 12;
