/**
 * The argument view's layout rule for a narrow pane (user decision 2026-10-12, kept by ticket 06): the card panel keeps the
 * prototype's width at every pane width. When the canvas beside it would be under the minimum graph column, the panel floats
 * over the canvas's right edge instead of sitting beside it. There is no card list on the left (prototype decision 10): the
 * canvas takes the whole width, with the check as a popover. The number is the stylesheet's (`.ag-panel` in argelander.css).
 */
import { MIN_GRAPH_COLUMN } from "../library/layout";

export const PANEL_WIDTH = 392;

/** `side`: beside the canvas; `overlay`: over the canvas's right edge; `none`: no panel. */
export type PanelPlacement = "none" | "side" | "overlay";

/** The view's width is null until measured (the panel then sits beside). */
export function panelPlacement(width: number | null, panelOpen: boolean): PanelPlacement {
  if (!panelOpen) return "none";
  const rest = width ? width - PANEL_WIDTH : Infinity;
  return rest < MIN_GRAPH_COLUMN ? "overlay" : "side";
}
