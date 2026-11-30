import { latestRound, readRecordForWrite } from "@argelanderspace/core";
import type { Workbench } from "../copilot.js";
import { writeObjectId } from "../research-write-operations.js";
import { type ConfirmationKind, detailOf } from "./kind.js";

/**
 * The user's three decisions written into a progress record by the model or a CLI caller (sci-skills-alignment ticket 13):
 * a judgement, a decision on one item, the go. The card is bound to the record by its content fingerprint (inside
 * `objectDigest`): at the click the record is read again, and a record that is not what the card named, or that is gone, or
 * whose round is no longer the highest, ends the card (`changed`). A record that cannot be read (a link, a pipe, a file that is
 * not text, a system error) is reported as `{ error }`, never as a change. The write itself looks again, thoroughly (the
 * lines are planned and checked again against the record the card named); this check is what lets a pending card expire
 * before the user spends the click.
 */
export function proposalWriteKind<A extends "proposal_judge" | "proposal_decide" | "proposal_go">(
  action: A,
  workbench: Workbench | undefined
) {
  return {
    action,
    object: (entry: { proposal: string; round: number; target: string }) => ({
      kind: "proposal_record" as const,
      id: writeObjectId(entry.proposal, entry.round, entry.target),
    }),
    record: (card: { proposal: string; round: number; target: string }) => ({
      action,
      proposal: card.proposal,
      round: card.round,
      target: card.target,
    }),
    askedLine: (entry: { proposal: string; round: number; target: string }) =>
      `${action} ${entry.proposal} round ${entry.round} ${entry.target}`,
    check: async (card: {
      proposal: string;
      round: number;
      record: string;
      fingerprint: string;
    }) => {
      const research = workbench?.research;
      if (!research) return "changed" as const;
      try {
        const latest = latestRound(research.projectRoot, card.proposal);
        if (!latest.ok)
          return latest.status === "not_found" ? ("changed" as const) : { error: latest.detail };
        // the folder holds more files than can be listed: whether this round is still the highest is NOT known, which is not a change
        if (latest.truncated)
          return {
            error:
              "the proposal's folder holds more files than can be listed, so it is not known whether this round is still the highest",
          };
        if (latest.latest === null || latest.latest > card.round) return "changed" as const;
        const read = readRecordForWrite(research.projectRoot, card.proposal, card.record);
        if (!read.ok)
          return read.status === "no_record" ? ("changed" as const) : { error: read.detail };
        return read.fingerprint === card.fingerprint ? ("valid" as const) : ("changed" as const);
      } catch (error) {
        return { error: detailOf(error) };
      }
    },
    revalidateOn: null,
    boundToNavView: false,
  } as unknown as ConfirmationKind<A>;
}
