/**
 * The catalog's entrances to the `argument_library` operations (sci-skills-alignment ticket 08): the handlers of
 * `OPERATION_HANDLERS` (what `POST /api/operations/run` and the CLI's in-process runtime call) and the confirmation
 * sequence of `remove_member`, written once as a {@link ConfirmedOperation} that both the CLI's card channel and the
 * Copilot tool run. The data work is `argument-library-operations.ts`.
 */
import {
  type ArgumentLibraryDeps,
  addMember,
  countReferences,
  describeRemoval,
  type Failure,
  lookup,
  type RemovalImpact,
  readArgumentLibrary,
  rebuildLibrary,
  removeMemberNow,
  type WriteResult,
  writeLinks,
  writeNotes,
} from "./argument-library-operations.js";
import { cardChannel } from "./confirm-card.js";
import { type CardContent, type ConfirmedOperation, runConfirmed } from "./confirmed-operation.js";
import type { OperationCall, OperationRuntime } from "./operation-catalog.js";
import { needsCard, workbenchRequired } from "./workbench-required.js";

export const NO_ARGUMENT_LIBRARY: Failure = {
  ok: false,
  status: "unavailable",
  detail: "this runtime has no argument library to work on",
};

export type RemoveCard = CardContent<"argument_library_remove_member">;

const REMOVED_NOTHING = "removed";

/** The card of a removal: what leaves with the member and how many references will dangle. */
export function removalCard(impact: RemovalImpact): RemoveCard {
  return {
    fields: {
      action: "argument_library_remove_member",
      label: impact.label,
      work: impact.work,
      links: impact.links,
      notes: impact.notes,
      references: impact.references,
      baseRev: 0,
      objectDigest: impact.digest,
    },
    object: { kind: "library_member", id: impact.key },
    ids: { key: impact.key },
  };
}

const changed = (key: string): Failure => ({
  ok: false,
  status: "expired",
  detail: `the link list or the places that cite ${JSON.stringify(key)} changed after the card was shown; nothing was removed. Read the library again and ask only if it is still wanted`,
});

/**
 * `remove_member` as the shared sequence sees it ({@link runConfirmed}): a member that is not in the list the writer read
 * is answered at once; a member that is there is removed only after the user approved the card, the link list and the
 * reference count are still what the card showed, and nothing else has written the list since.
 */
export function removeMemberOperation(
  deps: ArgumentLibraryDeps,
  params: { key: string; expectedFingerprint: string | null }
): ConfirmedOperation<RemovalImpact, RemoveCard, Failure, WriteResult> {
  return {
    screen: () => {
      const first = describeRemoval(deps, params.key, params.expectedFingerprint);
      if (!first.ok) return { kind: "answer", answer: first.answer };
      return {
        kind: "card",
        label: first.impact.label,
        describe: async () => {
          const again = describeRemoval(deps, params.key, params.expectedFingerprint);
          if (!again.ok) return { ok: false, answer: again.answer };
          return { ok: true, state: again.impact, card: removalCard(again.impact) };
        },
      };
    },
    recheck: async (state) => {
      const now = describeRemoval(deps, state.key, state.fingerprint);
      if (!now.ok || now.impact.digest !== state.digest)
        return { ok: false, answer: changed(state.key) };
      return { ok: true, state };
    },
    apply: async (state, gate) => {
      if (!gate.admit()) return null;
      return removeMemberNow(deps, state);
    },
  };
}

/** `argument_library.remove_member` for the CLI and the workbench's operation route: the card goes in the external queue. */
function runRemoveMember(
  runtime: OperationRuntime,
  deps: ArgumentLibraryDeps,
  params: { key: string; expectedFingerprint: string | null },
  call: OperationCall
): Promise<unknown> {
  return runConfirmed(
    removeMemberOperation(deps, params),
    cardChannel<RemovalImpact, "argument_library_remove_member", Failure, WriteResult>(
      runtime,
      call,
      {
        nothing: REMOVED_NOTHING,
        preflight: () =>
          runtime.confirm
            ? null
            : workbenchRequired(
                needsCard("removing a member of the argument library"),
                REMOVED_NOTHING
              ),
      }
    )
  );
}

const depsOf = (runtime: OperationRuntime): ArgumentLibraryDeps | null =>
  runtime.argumentLibrary ?? null;

/** The handlers of the nine operations, keyed as `OPERATION_HANDLERS` wants them. */
export const ARGUMENT_LIBRARY_HANDLERS = {
  "argument_library.read": async (
    runtime: OperationRuntime,
    _params: object,
    call: OperationCall
  ) => {
    const deps = depsOf(runtime);
    return deps ? readArgumentLibrary(deps, call.signal ?? runtime.signal) : NO_ARGUMENT_LIBRARY;
  },
  "argument_library.add_member": async (
    runtime: OperationRuntime,
    params: Parameters<typeof addMember>[1]
  ) => {
    const deps = depsOf(runtime);
    return deps ? addMember(deps, params) : NO_ARGUMENT_LIBRARY;
  },
  "argument_library.remove_member": async (
    runtime: OperationRuntime,
    params: { key: string; expectedFingerprint: string | null },
    call: OperationCall
  ) => {
    const deps = depsOf(runtime);
    return deps ? runRemoveMember(runtime, deps, params, call) : NO_ARGUMENT_LIBRARY;
  },
  "argument_library.write_links": async (
    runtime: OperationRuntime,
    params: Parameters<typeof writeLinks>[1]
  ) => {
    const deps = depsOf(runtime);
    return deps ? writeLinks(deps, params) : NO_ARGUMENT_LIBRARY;
  },
  "argument_library.write_notes": async (
    runtime: OperationRuntime,
    params: Parameters<typeof writeNotes>[1]
  ) => {
    const deps = depsOf(runtime);
    return deps ? writeNotes(deps, params) : NO_ARGUMENT_LIBRARY;
  },
  "argument_library.rebuild": async (
    runtime: OperationRuntime,
    _params: object,
    call: OperationCall
  ) => {
    const deps = depsOf(runtime);
    return deps ? rebuildLibrary(deps, call.signal ?? runtime.signal) : NO_ARGUMENT_LIBRARY;
  },
  "argument_library.card": async (
    runtime: OperationRuntime,
    params: { id: string },
    call: OperationCall
  ) => {
    const deps = depsOf(runtime);
    return deps
      ? lookup(deps, "card", params.id, call.signal ?? runtime.signal)
      : NO_ARGUMENT_LIBRARY;
  },
  "argument_library.uses": async (
    runtime: OperationRuntime,
    params: { id: string },
    call: OperationCall
  ) => {
    const deps = depsOf(runtime);
    return deps
      ? lookup(deps, "uses", params.id, call.signal ?? runtime.signal)
      : NO_ARGUMENT_LIBRARY;
  },
  "argument_library.references": async (runtime: OperationRuntime, params: { id: string }) => {
    const deps = depsOf(runtime);
    return deps ? countReferences(deps, params.id) : NO_ARGUMENT_LIBRARY;
  },
} as const;
