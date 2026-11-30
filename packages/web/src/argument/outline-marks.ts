/**
 * What the graph's canvas and panel show of a Paper's outline (ticket 15): the outline entry that lists a card, and how many
 * entries a tooltip or a panel names before saying how many more there are. Here, on the graph's side, so that the graph does
 * not depend on the Versions view (the Versions view depends on the graph, never the other way round).
 */

/** One outline entry that lists a card: its id and the title of the section it sits in (null: before any section). */
export interface OutlineUse {
  id: string;
  section: string | null;
}

/** How many entries a tooltip or a panel names before saying how many more there are. */
export const ENTRIES_SHOWN_IN_MARK = 5;
export const ENTRIES_SHOWN_IN_PANEL = 12;
