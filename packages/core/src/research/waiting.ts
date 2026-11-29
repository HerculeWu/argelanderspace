/**
 * What waits on the user in the highest round (sci-skills-alignment ticket 12): the order of `implement-proposal`'s
 * "Waiting on you" (SKILL.md, "Reply", "At the start of a session"; and "Carry one Verification to a pause point" for what
 * a costly Verification needs before it commits resources), read off the proposal and its record as they are. Pure.
 *
 * 1. decisions holding a Verification: "For-the-user items, Needs ✗, go". Per Verification, in the proposal's card order:
 *    the items under **Decided** that still read `→ open`; then every item of the card's `for_user` and every Needs with
 *    `met: false` that no **Decided** line yet speaks of (a fresh round has no Decided lines at all, and these are what
 *    holds the Verification then); then, for a costly Verification that has not started, runs or waits, the go when no
 *    `go — user` line gives it. A cheap Verification needs no go but "its For-the-user items are still the user's", so its
 *    open items stay in this group;
 *    A Need that names another Verification of the round ("the V2 profile") waits on that work, not on the user, and is
 *    not listed;
 * 2. judgements other work depends on, "benchmarks, conditional dependencies": a Conjecture that is `result in` and is
 *    tagged `benchmark`, or that an edge leads from to a Verification or another Conjecture (SKILL.md: "where a card says a
 *    result is read only after another Conjecture is judged, hand it over anyway" — work that stands on its outcome). An
 *    edge from a Conjecture to one of the proposal's own arguments (`M1`: where its outcome would feed an argument) is not
 *    other WORK waiting: that Conjecture is in the third group;
 * 3. the other `result in` Conjectures.
 *
 * "Spoken of" is a heuristic, because upstream's **Decided** lines are free text ("the decision, `user, <date>`, the user's
 * words") and do not repeat the item: an item counts as decided when a **Decided** line contains the item's text (compared
 * with case, `✗`, punctuation and spacing folded), or the line's own decision — the words before ` — user` or ` → ` —
 * contains it as at least 12 characters. When in doubt the item stays listed: listing one too many costs the user a click,
 * hiding one could let a go through.
 *
 * Within a group the order is the proposal's own (cards as written).
 */
import type { ProgressRecord, ProposalRound, WaitingItem } from "@argelanderspace/contracts";

const asStrings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

/** Case, `✗`, punctuation and spacing folded away, so "✗ storage for 30 runs" and "Storage for 30 runs." compare equal. */
const fold = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[✗✓]/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The decision a **Decided** line states, without the attribution (` — user, …`) or the open marker (` → open`). */
const decisionOf = (line: string): string =>
  line.split(/\s+[—–]\s+user\b|\s*→\s*open\s*$/)[0] ?? line;

/**
 * A Need that names another Verification of the round ("the V2 profile") is waiting on that work, not on the user: upstream
 * has such a Verification `waiting · on: Vk (…)`, and the user has nothing to settle.
 */
function dependsOnOtherVerification(
  text: string,
  own: string,
  kindOf: ReadonlyMap<string, string>
): boolean {
  return (text.match(/\bV\d+\b/g) ?? []).some(
    (id) => id !== own && kindOf.get(id) === "verification"
  );
}

/** Whether some **Decided** line (the go excluded) already speaks of this item of the card. */
function spokenOf(item: string, decided: readonly { text: string; go: boolean }[]): boolean {
  const key = fold(item);
  if (key === "") return true;
  return decided.some((line) => {
    if (line.go) return false;
    if (fold(line.text).includes(key)) return true;
    const head = fold(decisionOf(line.text));
    return head.length >= 12 && key.includes(head);
  });
}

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
      // what the card asks of the user and the record does not yet speak of
      for (const item of asStrings(card.for_user))
        if (!spokenOf(item, progress.decided))
          decisions.push({
            type: "decision",
            group: 1,
            verification: card.id,
            text: item,
            source: "for_user",
          });
      const needs = Array.isArray(card.needs)
        ? (card.needs as { met?: unknown; text?: unknown }[])
        : [];
      for (const need of needs)
        if (
          need?.met === false &&
          typeof need.text === "string" &&
          !dependsOnOtherVerification(need.text, card.id, kindOf) &&
          !spokenOf(need.text, progress.decided)
        )
          decisions.push({
            type: "decision",
            group: 1,
            verification: card.id,
            text: need.text,
            source: "need",
          });
      if (
        card.cost === "costly" &&
        ["not started", "in progress", "waiting"].includes(progress.status) &&
        !progress.decided.some((d) => d.go) &&
        // an item the record already wrote as `go → open` is that very go, listed above as it was written
        !progress.decided.some((d) => d.open && /^go\s*→/i.test(d.text))
      )
        decisions.push({ type: "go", group: 1, verification: card.id });
    } else if (card.kind === "conjecture") {
      const progress = conjectures.get(card.id);
      if (progress?.status !== "result in") continue;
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
