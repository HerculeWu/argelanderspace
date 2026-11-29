/**
 * The Research view as a pane adapter (sci-skills-alignment ticket 12): its page only, no view actions. The page context is
 * small and carries no file text (the open proposal and round, the selected card's id and kind, how many things wait, the
 * categories of the round's two files); the Copilot reads the texts with the `proposal` tool. It is complete once the list
 * of proposals has loaded.
 */
import type { ResearchPage } from "@argelanderspace/contracts";
import { type PaneAdapter, reported } from "../argelander/panes";

export function createResearchPane(notify: () => void) {
  const page = reported<ResearchPage>(notify);
  const adapter: PaneAdapter = {
    page: "research",
    status: () => (page.get()?.phase === "ready" ? "complete" : "unavailable"),
    context: () => ({ research: page.get() }),
    handles: () => false,
    needsPane: () => "any",
  };
  return { adapter, props: { onContext: page.set } };
}
