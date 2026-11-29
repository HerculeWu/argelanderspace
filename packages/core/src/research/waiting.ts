/**
 * What waits on the user in the highest round (sci-skills-alignment ticket 12): the order of `implement-proposal`'s
 * "Waiting on you" (SKILL.md, "Reply", "At the start of a session"; and "Carry one Verification to a pause point" for what
 * a costly Verification needs before it commits resources), read off the proposal and its record as they are. Pure.
 *
 * The one principle: LEAVING ONE OUT IS WORSE THAN LISTING ONE TOO MANY. A missed item is a decision the user never sees
 * (and ticket 13's go dialog uses this same list), a surplus one costs a click. Every doubt below resolves to "listed".
 *
 * 1. decisions holding a Verification: "For-the-user items, Needs ✗, go". Per Verification, in the proposal's card order:
 *    the items under **Decided** that carry an open marker (`→ open`, also `-> open`, any case, a closing full stop or a
 *    parenthesis after it, or text after it: the line is not decided); then every item of the card's `for_user` and every
 *    Needs with `met: false` that no decision of the USER yet settles (a fresh round has no Decided lines at all, and these
 *    are what holds the Verification then); then, for a costly Verification that has not started, runs or waits, the go
 *    when no `go — user` line gives it. A cheap Verification needs no go but "its For-the-user items are still the
 *    user's", so its open items stay in this group.
 *    A Need that names another Verification of the round ("the V2 profile") is still listed, marked `waitingOn: ["V2"]`
 *    ("waits on V2"): upstream has such a Verification `waiting · on: Vk`, but a Need may also be a real resource that
 *    the other Verification merely uses, and only a person can tell: nothing is hidden;
 * 2. judgements other work depends on, "benchmarks, conditional dependencies": a Conjecture that is `result in` and is
 *    tagged `benchmark`, or that an edge leads from to a Verification or another Conjecture (SKILL.md: "where a card says a
 *    result is read only after another Conjecture is judged, hand it over anyway" — work that stands on its outcome). An
 *    edge from a Conjecture to one of the proposal's own arguments (`M1`: where its outcome would feed an argument) is not
 *    other WORK waiting: that Conjecture is in the third group;
 * 3. the other `result in` Conjectures.
 *
 * Which items a **Decided** line settles (`progress-format.md`: "the decision, `user, <date>`, the user's words"; free
 * text that does not repeat the item). Only a line that (a) carries the USER's signature (`— user, <date>`; also `–`, ` - `
 * and `user:`), (b) has no open marker and (c) is not the go can settle anything: a line the agent wrote on its own
 * ("→ agent: used scratch space", a narrative "waiting for the user") decides nothing. A signed line settles the items
 * whose full text it names, WORD for WORD (case, `✗`, punctuation and spacing folded; "dt" is not found in "width"); when
 * it names none, its own decision (the words before the signature) settles the one item that contains those words as
 * at least 12 characters, and none when several items contain them. So one line settles several items only when it names
 * each of them. An open line whose decision is the same as exactly one other item (`✗ storage → open` and the Need
 * `a storage allocation…`) stands for it: listed once, as the open line; with several candidates both stay, which is the safe
 * side.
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

/** The user's signature on a **Decided** line: `— user, 2026-10-16`, `– user:`, ` - user`, a dash that is not part of a word. */
const SIGNED = /(?:^|\s)(?:—|–|--|-)\s*user(?=\s*(?:[,:;.]|$)|\s+\d{4}-\d{2}-\d{2})/i;
export const userSigned = (line: string): boolean => SIGNED.test(line);

/** The decision a **Decided** line states, without the signature (` — user, …`) or the open marker (` → open`). */
const decisionOf = (line: string): string => {
  const m = SIGNED.exec(line);
  const cut = m ? line.slice(0, m.index) : line;
  return cut.split(/\s*(?:→|->)\s*open/i)[0] ?? cut;
};

/** Whole words, in order: `phrase` occurs in `hay` between word boundaries (both folded). Empty phrases occur nowhere. */
const hasPhrase = (hay: string, phrase: string): boolean =>
  phrase !== "" && ` ${hay} `.includes(` ${phrase} `);

/** The other Verifications of the round a text names (`V2`): what a Need "waits on" when it points at them. */
function otherVerifications(
  text: string,
  own: string,
  kindOf: ReadonlyMap<string, string>
): string[] {
  return [...new Set(text.match(/\bV\d+\b/g) ?? [])].filter(
    (id) => id !== own && kindOf.get(id) === "verification"
  );
}

interface Candidate {
  text: string;
  source: "for_user" | "need";
  waitingOn: string[];
  key: string;
}

/** The candidates settled by the user's signed lines (see the header), as indexes into `candidates`. */
function settledBy(
  candidates: readonly Candidate[],
  decided: readonly { text: string; open: boolean; go: boolean }[]
): Set<number> {
  const settled = new Set<number>();
  for (const line of decided) {
    if (line.go || line.open || !userSigned(line.text)) continue;
    const hay = fold(line.text);
    const named = candidates.flatMap((c, i) => (hasPhrase(hay, c.key) ? [i] : []));
    if (named.length > 0) {
      for (const i of named) settled.add(i);
      continue;
    }
    const head = fold(decisionOf(line.text));
    if (head.length < 12) continue;
    const holding = candidates.flatMap((c, i) => (hasPhrase(c.key, head) ? [i] : []));
    if (holding.length === 1) settled.add(holding[0] as number);
  }
  return settled;
}

/** The candidates an open line stands for: its decision is the item's text (or contained in it), and only one item is. */
function standingFor(
  candidates: readonly Candidate[],
  decided: readonly { text: string; open: boolean }[]
): Set<number> {
  const merged = new Set<number>();
  for (const line of decided) {
    if (!line.open) continue;
    const head = fold(decisionOf(line.text));
    if (head === "") continue;
    const matching = candidates.flatMap((c, i) =>
      hasPhrase(c.key, head) || hasPhrase(head, c.key) ? [i] : []
    );
    if (matching.length === 1) merged.add(matching[0] as number);
  }
  return merged;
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
      // what the card asks of the user and no decision of the user settles yet
      const candidates: Candidate[] = [
        ...asStrings(card.for_user).map((text) => ({
          text,
          source: "for_user" as const,
          waitingOn: [] as string[],
          key: fold(text),
        })),
        ...(Array.isArray(card.needs)
          ? (card.needs as { met?: unknown; text?: unknown }[])
          : []
        ).flatMap((need) =>
          need?.met === false && typeof need.text === "string"
            ? [
                {
                  text: need.text,
                  source: "need" as const,
                  waitingOn: otherVerifications(need.text, card.id, kindOf),
                  key: fold(need.text),
                },
              ]
            : []
        ),
      ];
      const settled = settledBy(candidates, progress.decided);
      const standing = standingFor(candidates, progress.decided);
      candidates.forEach((c, i) => {
        if (settled.has(i) || standing.has(i)) return;
        decisions.push({
          type: "decision",
          group: 1,
          verification: card.id,
          text: c.text,
          source: c.source,
          ...(c.waitingOn.length > 0 ? { waitingOn: c.waitingOn } : {}),
        });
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
