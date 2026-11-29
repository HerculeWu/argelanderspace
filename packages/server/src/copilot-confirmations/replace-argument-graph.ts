import type { Workbench } from "../copilot.js";
import { describeArgumentTarget, TargetUnreadable } from "../copilot-argument-tool.js";
import { type ConfirmationKind, detailOf } from "./kind.js";

/**
 * Replacing or clearing a Work's argument graph while it has one (argument graph ticket 09; the shared schema, ticket 05
 * of the sci-skills alignment): bound to the content fingerprint of the stored `argument.json` that was shown. The card is
 * only about this Work's graph, so any view may decide it; a change to the file (a write by the user, the page, an outside
 * tool or anything else) ends it, and so does a change to the citations the card told of (the digest binds every
 * citation of the Work's cards, `copilot-argument-tool.ts` `describeArgumentTarget`).
 */
export function replaceArgumentGraphKind(workbench: Workbench | undefined) {
  return {
    action: "replace_argument_graph",
    object: (entry) => ({ kind: "work", id: entry.workId, workId: entry.workId }),
    record: (card) => ({ action: card.action, workId: card.object.workId }),
    askedLine: (entry) => `${entry.action} ${entry.workId}`,
    /**
     * The file's content fingerprint and the citations the card told of still match (a system error is never a change:
     * a link list that cannot be read now, though the card knew it, is one).
     */
    check: async (card) => {
      const argument = workbench?.argument;
      if (!argument) return "changed";
      try {
        const now = describeArgumentTarget(argument, card.object.workId);
        if (now && now.objectDigest === card.objectDigest) return "valid";
        if (now?.citations.state === "unknown" && card.citations.state !== "unknown")
          return { error: new TargetUnreadable("argument_library").message };
        return "changed";
      } catch (error) {
        return { error: detailOf(error) };
      }
    },
    revalidateOn: "argument",
    boundToNavView: false,
  } satisfies ConfirmationKind<"replace_argument_graph", { workId: string }>;
}
