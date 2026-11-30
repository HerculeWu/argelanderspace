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

/**
 * Card id → the ids of the outline entries that list it (in outline order, each entry once per card). Only cards of the
 * graph are keyed: an outline may name a card the graph does not have (`lint-outline` reports it), and that is shown on the
 * outline's own chip, never as a mark on a card that is not there.
 */
export function outlineUses(outline: PaperOutline | null, cardIds: ReadonlySet<string>): Map<string, string[]> {
  const uses = new Map<string, string[]>();
  for (const entry of outline?.entries ?? []) {
    for (const card of entry.cards) {
      if (!cardIds.has(card.id)) continue;
      const list = uses.get(card.id) ?? [];
      if (!list.includes(entry.id)) list.push(entry.id);
      uses.set(card.id, list);
    }
  }
  return uses;
}

/** How many of the graph's cards the outline lists at all. */
export const listedCount = (uses: ReadonlyMap<string, readonly string[]>): number => uses.size;
