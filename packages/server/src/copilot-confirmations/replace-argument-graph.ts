import type { Workbench } from "../copilot.js";
import { describeArgumentTarget } from "../copilot-argument-tool.js";
import { type ConfirmationKind, detailOf } from "./kind.js";

/**
 * Replacing or clearing a Work's argument graph while it has one (argument graph ticket 09; the shared schema, ticket 05
 * of the sci-skills alignment): bound to the content fingerprint of the stored `argument.json` that was shown. The card is
 * only about this Work's graph, so any view may decide it; a change to the file (a write by the user, the page, an outside
 * tool or anything else) ends it.
 */
export function replaceArgumentGraphKind(workbench: Workbench | undefined) {
  return {
    action: "replace_argument_graph",
    object: (entry) => ({ kind: "work", id: entry.workId, workId: entry.workId }),
    record: (card) => ({ action: card.action, workId: card.object.workId }),
    askedLine: (entry) => `${entry.action} ${entry.workId}`,
    /** The file's content fingerprint still matches what the card showed (a system error is never a change). */
    check: async (card) => {
      const argument = workbench?.argument;
      if (!argument) return "changed";
      try {
        const now = describeArgumentTarget(argument, card.object.workId);
        return now && now.objectDigest === card.objectDigest ? "valid" : "changed";
      } catch (error) {
        return { error: detailOf(error) };
      }
    },
    revalidateOn: "argument",
    boundToNavView: false,
  } satisfies ConfirmationKind<"replace_argument_graph", { workId: string }>;
}
