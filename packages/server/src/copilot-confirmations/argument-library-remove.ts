import { readLinkList } from "@argelanderspace/core";
import { type ArgumentLibraryDeps, describeRemoval } from "../argument-library-operations.js";
import type { Workbench } from "../copilot.js";
import { type ConfirmationKind, detailOf } from "./kind.js";

/**
 * Removing a member from the Project's argument library (sci-skills-alignment ticket 08): bound to the link list's
 * fingerprint and to the reference count the card showed (`objectDigest`). A change to the link list or to a proposal or
 * Paper file that cites the member ends the card; a file that cannot be read is part of the count (unknown), so an
 * unreadable proposal is not a change, and a system error while looking is reported, never taken for a change.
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
        const now = describeRemoval(deps, card.object.id, currentFingerprint(deps));
        return now.ok && now.impact.digest === card.objectDigest ? "valid" : "changed";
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
