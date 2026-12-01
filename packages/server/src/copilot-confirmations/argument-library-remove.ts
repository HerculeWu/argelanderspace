import { readLinkList } from "@argelanderspace/core";
import {
  type ArgumentLibraryDeps,
  describeRemoval,
  removalStillHolds,
} from "../argument-library-operations.js";
import type { Workbench } from "../copilot.js";
import { type ConfirmationKind, detailOf } from "./kind.js";

/**
 * Removing a member from the Project's argument library (sci-skills-alignment ticket 08): bound to the link list's
 * fingerprint, to the reference count the card showed and to what it said of the Work (`objectDigest`). A change to the
 * link list, or to the number of places that cite the member, ends the card (`changed`): a proposal or Paper file that
 * becomes unreadable or readable again moves the count's `unknown` figure, which the card told, so that too is a change.
 * What cannot be looked at is not a change: a link list that cannot be read (or is not usable), or a literature library
 * that cannot be read when the card knew the Work, is reported as `{ error }`.
 */
export function argumentLibraryRemoveKind(workbench: Workbench | undefined) {
  return {
    action: "argument_library_remove_member",
    object: (entry) => ({ kind: "library_member", id: entry.key }),
    record: (card) => ({ action: card.action, key: card.object.id }),
    askedLine: (entry) => `${entry.action} ${entry.key}`,
    check: async (card) => {
      const deps = workbench?.argumentLibrary;
      if (!deps) return "changed";
      try {
        // the card was made from the link list at the fingerprint it names inside its digest: read it as it is now
        const held = removalStillHolds(
          await describeRemoval(deps, card.object.id, currentFingerprint(deps)),
          {
            key: card.object.id,
            digest: card.objectDigest,
            workUnreadable: card.workUnknown === true,
          }
        );
        if (held.ok) return "valid";
        // a file that cannot be read is a system error, never a change (as for every other kind)
        return held.answer.status === "error" ? { error: held.answer.detail } : "changed";
      } catch (error) {
        return { error: detailOf(error) };
      }
    },
    revalidateOn: null,
    boundToNavView: false,
  } satisfies ConfirmationKind<"argument_library_remove_member", { key: string }>;
}

/** The fingerprint of the link list as it is (the card is judged against the file, not against an older read). */
function currentFingerprint(deps: ArgumentLibraryDeps): string | null {
  const read = readLinkList(deps.paths.dataDir);
  return read.state === "ok" ? read.fingerprint : null;
}
