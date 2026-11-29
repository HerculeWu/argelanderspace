/**
 * What waits on the user in the highest round (sci-skills-alignment ticket 12): the order of `implement-proposal`'s
 * "Waiting on you", read off the proposal and its record as they are. Pure.
 *
 * 1. decisions holding a Verification: an item under **Decided** that still reads `→ open` (a For-the-user item, a Needs ✗),
 *    and the go a costly Verification that has not started, is running or waits has not been given;
 * 2. judgements other work depends on: a Conjecture that is `result in` and is tagged `benchmark`, or that an edge leads
 *    from to a Verification or another Conjecture (work that stands on its outcome);
 * 3. the other `result in` Conjectures.
 *
 * A decision the agent has not yet written into the record is not listed: the file is the authority and the page reads it.
 * Within a group the order is the proposal's own (cards as written).
 */
import type { ProgressRecord, ProposalRound, WaitingItem } from "@argelanderspace/contracts";

const asStrings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

export function waitingItems(round: ProposalRound, record: ProgressRecord): WaitingItem[] {
  const decisions: WaitingItem[] = [];
  const depended: WaitingItem[] = [];
  const others: WaitingItem[] = [];
  const kindOf = new Map(round.cards.map((card) => [card.id, card.kind]));
  const verifications = new Map(record.verifications.map((v) => [v.id, v]));
  const conjectures = new Map(record.conjectures.map((c) => [c.id, c]));
  for (const card of round.cards) {
    if (card.kind === "verification") {
      const progress = verifications.get(card.id);
      if (!progress || progress.status === "done" || progress.status === "dropped") continue;
      for (const item of progress.decided)
        if (item.open)
          decisions.push({ type: "decision", group: 1, verification: card.id, text: item.text });
      if (
        card.cost === "costly" &&
        ["not started", "in progress", "waiting"].includes(progress.status) &&
        !progress.decided.some((d) => d.go)
      )
        decisions.push({ type: "go", group: 1, verification: card.id });
    } else if (card.kind === "conjecture") {
      const progress = conjectures.get(card.id);
      if (!progress || progress.status !== "result in") continue;
      const feeds = round.edges.some((edge) => {
        if (edge.from !== card.id) return false;
        const target = kindOf.get(edge.to);
        return target === "verification" || target === "conjecture";
      });
      const benchmark = asStrings(card.tags).includes("benchmark");
      if (benchmark || feeds) depended.push({ type: "judgement", group: 2, conjecture: card.id });
      else others.push({ type: "judgement", group: 3, conjecture: card.id });
    }
  }
  return [...decisions, ...depended, ...others];
}
