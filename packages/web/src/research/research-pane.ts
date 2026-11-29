/**
 * The Research view as a pane adapter (sci-skills-alignment ticket 12). The page reports nothing to the Copilot yet and takes
 * no view action: its pane is published with the view name only, as `unavailable`, like the settings page (what the Copilot
 * reads of proposals today goes through the research skills and the files; a page context for it is a later ticket's).
 */
import { type PaneAdapter, unavailable } from "../argelander/panes";

export function createResearchPane() {
  const adapter: PaneAdapter = {
    page: "research",
    status: () => "unavailable",
    context: () => ({}),
    handles: () => false,
    needsPane: () => "existing-only",
    apply: async () => unavailable(),
  };
  return { adapter };
}
