/**
 * `proposal.judge`, `proposal.decide` and `proposal.go` as operations (sci-skills-alignment ticket 13; contracts「与 sci-skills
 * 对齐」第五款): the user's three decisions written into the round's progress record by the model (the Copilot tool) or by a
 * CLI caller. They are `confirm: "card"`: the shared confirmation sequence (`confirmed-operation.ts`) plans and checks the
 * lines first, shows the real user the very lines, and writes only after the click, when the record is still what the card
 * showed. Nothing the caller sends can approve it, and the words on the card are what the CALLER says the user said.
 *
 * The page does not come here: the user is the one acting there, and `research-routes.ts` writes after its own preview.
 */
import type { ProposalWriteFailure, ProposalWriteResult } from "@argelanderspace/contracts";
import { cardChannel } from "./confirm-card.js";
import { type CardContent, type ConfirmedOperation, runConfirmed } from "./confirmed-operation.js";
import type { OperationCall, OperationRuntime } from "./operation-catalog.js";
import type { ResearchOpDeps } from "./research-operations.js";
import {
  commitWrite,
  type PreparedWrite,
  prepareWrite,
  type ResearchWriteDeps,
  type WriteInput,
} from "./research-write.js";
import { cardWorkbenchRequired } from "./workbench-required.js";

export const NO_RESEARCH_WRITE: ProposalWriteFailure = {
  ok: false,
  status: "unavailable",
  detail: "this runtime has no Project folder to write a progress record in",
};

export type ProposalWriteAction = "proposal_judge" | "proposal_decide" | "proposal_go";
export const WRITE_ACTION: Record<WriteInput["kind"], ProposalWriteAction> = {
  judge: "proposal_judge",
  decide: "proposal_decide",
  go: "proposal_go",
};

/** What the card names: `<proposal>/round-<n>:<card>`. */
export const writeObjectId = (name: string, round: number, target: string): string =>
  `${name}/round-${round}:${target}`;

type JudgeCard = CardContent<"proposal_judge">;
type DecideCard = CardContent<"proposal_decide">;
type GoCard = CardContent<"proposal_go">;
export type ProposalCardContent = JudgeCard | DecideCard | GoCard;

/** The card of a prepared write: the lines, the words the caller gave, and what the card is about. */
export function writeCard(prepared: PreparedWrite): ProposalCardContent {
  const input = prepared.input;
  const base = {
    proposal: input.name,
    round: input.round,
    record: prepared.record,
    target: prepared.target,
    changes: prepared.changes,
    words: input.words ?? null,
    fingerprint: prepared.fingerprint,
    objectDigest: prepared.digest,
    ...(prepared.existingFindings.length > 0
      ? { existingFindings: prepared.existingFindings }
      : {}),
    baseRev: 0,
  };
  const object = {
    kind: "proposal_record" as const,
    id: writeObjectId(input.name, input.round, prepared.target),
  };
  if (input.kind === "judge")
    return {
      fields: {
        action: "proposal_judge",
        ...base,
        judgement: input.judgement,
        claim: prepared.claim,
        criterion: prepared.criterion,
        result: prepared.result,
      },
      object,
      ids: {},
    } as JudgeCard;
  if (input.kind === "decide")
    return {
      fields: {
        action: "proposal_decide",
        ...base,
        field: input.field,
        item: input.item,
        decision: input.decision,
        alsoDecided: prepared.alsoDecided,
      },
      object,
      ids: {},
    } as DecideCard;
  return {
    fields: {
      action: "proposal_go",
      ...base,
      undecided: prepared.undecided.map((u) => ({
        ...(u.field ? { field: u.field } : {}),
        text: u.text,
        ...(u.maybeDecided !== undefined ? { maybeDecided: u.maybeDecided } : {}),
      })),
      goLooksRefused: prepared.goLooksRefused,
    },
    object,
    ids: {},
  } as GoCard;
}

/** Nothing was written, whichever way a card ends. */
export const WRITTEN_NOTHING = "written";

export type WriteOperation = ConfirmedOperation<
  PreparedWrite,
  ProposalCardContent,
  ProposalWriteFailure,
  ProposalWriteResult
>;

/**
 * The write as the shared sequence sees it ({@link runConfirmed}): plan and check (nothing written, no card for a write that
 * would be refused), read what the card shows, ask, plan again after the click against the record the card named, write.
 */
export function writeOperation(
  deps: ResearchWriteDeps,
  input: WriteInput,
  expectedFingerprint: string | null,
  signal?: AbortSignal
): WriteOperation {
  return {
    screen: async () => {
      const first = await prepareWrite(deps, input, { expectedFingerprint, signal });
      if (!first.ok) return { kind: "answer", answer: first };
      return {
        kind: "card",
        label: `${input.name} round ${input.round} ${first.prepared.target}`,
        describe: async () => {
          // what the card shows is read again here, at the same date the first read took (the lines that are written carry the
          // day of the approval, which is taken in `recheck`; the card says so)
          const again = await prepareWrite(deps, input, {
            expectedFingerprint,
            date: first.prepared.date,
            signal,
          });
          if (!again.ok) return { ok: false, answer: again };
          return { ok: true, state: again.prepared, card: writeCard(again.prepared) };
        },
      };
    },
    recheck: async (state) => {
      // after the click: the record is what the card named, and the lines are the ones it showed, but for the date: the date
      // is the day of THIS approval (the digest does not bind it), so a card approved after midnight writes the new day
      const again = await prepareWrite(deps, input, {
        expectedFingerprint: state.fingerprint,
        signal,
      });
      if (!again.ok) return { ok: false, answer: again };
      if (again.prepared.digest !== state.digest)
        return {
          ok: false,
          answer: {
            ok: false,
            status: "changed",
            detail:
              "the lines are not what the card showed any more (the proposal or the record changed): nothing was written",
          },
        };
      return { ok: true, state: again.prepared };
    },
    apply: async (state, gate) => {
      if (!gate.admit()) return null;
      return commitWrite(deps, state, { signal });
    },
  };
}

const depsOf = (runtime: OperationRuntime): ResearchWriteDeps | null => runtime.research ?? null;

/** The CLI's entrance: the card goes in the external-requests queue; no workbench: `workbench_required`, nothing written. */
function runWrite(
  runtime: OperationRuntime,
  deps: ResearchOpDeps,
  operationId: string,
  input: WriteInput,
  expectedFingerprint: string | null,
  call: OperationCall
): Promise<unknown> {
  return runConfirmed(
    writeOperation(deps, input, expectedFingerprint, call.signal ?? runtime.signal),
    cardChannel<PreparedWrite, "proposal_judge", ProposalWriteFailure, ProposalWriteResult>(
      runtime,
      call,
      {
        nothing: WRITTEN_NOTHING,
        preflight: () => (runtime.confirm ? null : cardWorkbenchRequired(operationId)),
      }
    ) as never
  );
}

type Params<K extends WriteInput["kind"]> = Omit<Extract<WriteInput, { kind: K }>, "kind"> & {
  expectedFingerprint?: string | undefined;
};
const asInput = <K extends WriteInput["kind"]>(kind: K, params: Params<K>): WriteInput =>
  ({
    ...params,
    kind,
    words: (params as { words?: string }).words ?? null,
  }) as unknown as WriteInput;

/** The handlers of the three operations, keyed as `OPERATION_HANDLERS` wants them. */
export const PROPOSAL_WRITE_HANDLERS = {
  "proposal.judge": async (
    runtime: OperationRuntime,
    params: Omit<Extract<WriteInput, { kind: "judge" }>, "kind"> & { expectedFingerprint?: string },
    call: OperationCall
  ) => {
    const deps = depsOf(runtime);
    return deps
      ? runWrite(
          runtime,
          deps,
          "proposal.judge",
          asInput("judge", params),
          params.expectedFingerprint ?? null,
          call
        )
      : NO_RESEARCH_WRITE;
  },
  "proposal.decide": async (
    runtime: OperationRuntime,
    params: Omit<Extract<WriteInput, { kind: "decide" }>, "kind" | "words"> & {
      words?: string;
      expectedFingerprint?: string;
    },
    call: OperationCall
  ) => {
    const deps = depsOf(runtime);
    return deps
      ? runWrite(
          runtime,
          deps,
          "proposal.decide",
          asInput("decide", params as never),
          params.expectedFingerprint ?? null,
          call
        )
      : NO_RESEARCH_WRITE;
  },
  "proposal.go": async (
    runtime: OperationRuntime,
    params: Omit<Extract<WriteInput, { kind: "go" }>, "kind" | "words"> & {
      words?: string;
      expectedFingerprint?: string;
    },
    call: OperationCall
  ) => {
    const deps = depsOf(runtime);
    return deps
      ? runWrite(
          runtime,
          deps,
          "proposal.go",
          asInput("go", params as never),
          params.expectedFingerprint ?? null,
          call
        )
      : NO_RESEARCH_WRITE;
  },
} as const;
