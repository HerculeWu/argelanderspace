import type { Workbench } from "../copilot.js";
import { describeArgumentTarget, TargetUnreadable } from "../copilot-argument-tool.js";
import { describePaperTarget, paperObject } from "../paper-replace.js";
import { type ConfirmationKind, detailOf } from "./kind.js";

/**
 * Replacing or clearing a Work's argument graph while it has one (argument graph ticket 09; the shared schema, ticket 05
 * of the sci-skills alignment): bound to the content fingerprint of the stored `argument.json` that was shown. The card is
 * only about this Work's graph, so any view may decide it; a change to the file (a write by the user, the page, an outside
 * tool or anything else) ends it, and so does a change to the citations the card told of (the digest binds every
 * citation of the Work's cards, `copilot-argument-tool.ts` `describeArgumentTarget`).
 *
 * The same card is a Paper's (sci-skills-alignment ticket 14): `object` is `{ kind: "paper", id }`, `id` the Paper's folder
 * name, and the digest binds the fingerprint of `papers/<name>/argument.json` and the number of Version folders
 * (`paper-replace.ts`). The click's check is the same three-state one: still what the card showed (`valid`), gone or
 * different (`changed`), or a file that cannot be read now (`{ error }`, a system problem and never a change).
 */
export function replaceArgumentGraphKind(workbench: Workbench | undefined) {
  return {
    action: "replace_argument_graph",
    object: (entry) =>
      entry.paper !== undefined
        ? paperObject(entry.paper)
        : { kind: "work", id: entry.workId ?? "", workId: entry.workId ?? "" },
    record: (card) =>
      card.object.kind === "paper"
        ? { action: card.action, paper: card.object.id }
        : { action: card.action, workId: card.object.workId },
    askedLine: (entry) => `${entry.action} ${entry.paper ?? entry.workId}`,
    /**
     * The file's content fingerprint and the citations the card told of still match (a system error is never a change:
     * a link list that cannot be read now, though the card knew it, is one).
     */
    check: async (card) => {
      if (card.object.kind === "paper") {
        const research = workbench?.research;
        if (!research) return "changed";
        try {
          const now = describePaperTarget(research.projectRoot, card.object.id);
          if (now.ok) return now.objectDigest === card.objectDigest ? "valid" : "changed";
          return now.kind === "absent" ? "changed" : { error: now.detail };
        } catch (error) {
          return { error: detailOf(error) };
        }
      }
      const argument = workbench?.argument;
      if (!argument) return "changed";
      try {
        const now = await describeArgumentTarget(argument, card.object.workId);
        if (now && now.objectDigest === card.objectDigest) return "valid";
        if (now?.citations.state === "unknown" && card.citations?.state !== "unknown")
          return { error: new TargetUnreadable("argument_library").message };
        // the count of the citing files did not finish now: the number moved because of the count, not the references
        if (now?.scanIncomplete) return { error: new TargetUnreadable("reference_scan").message };
        return "changed";
      } catch (error) {
        return { error: detailOf(error) };
      }
    },
    revalidateOn: "argument",
    boundToNavView: false,
  } satisfies ConfirmationKind<
    "replace_argument_graph",
    { workId?: string | undefined; paper?: string | undefined }
  >;
}
