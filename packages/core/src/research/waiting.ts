/**
 * What waits on the user in the highest round (sci-skills-alignment ticket 12): the order of `implement-proposal`'s
 * "Waiting on you" (SKILL.md, "Reply", "At the start of a session"; and "Carry one Verification to a pause point" for what
 * a costly Verification needs before it commits resources), read off the proposal and its record as they are. Pure.
 *
 * THE PRINCIPLE: NOTHING IS HIDDEN BY A GUESS. A missed item is a decision the user never sees (and ticket 13's go dialog
 * uses this same list), a surplus one costs a click. Three review rounds tightened a text-similarity test for "this item is
 * already decided", and each round found a new way of writing a **Decided** line that the test took for a decision and so
 * hid an item ("go → open" hid an item that has the word go, "k → open" hid "the seeds k", a longer nested item hid a
 * shorter one, a signature line that merely mentioned another item hid it, `N` vanished behind `N-body`). A **Decided**
 * line is free text, so similarity cannot tell; this module therefore stops trying to.
 *
 * 1. decisions holding a Verification: "For-the-user items, Needs ✗, go". Per Verification, in the proposal's card order:
 *    - every item under **Decided** that carries an open marker (`→ open`, also `-> open`, any case, a closing full stop or
 *      a parenthesis after it, or text after it), each on its own line of the list, never merged with a card item (an open
 *      line and a card item that look alike are both listed; a duplicate is the safe direction);
 *    - every item of the card's `for_user` and every Need with `met: false`, ALWAYS, unless one **Decided** line corresponds
 *      to it LETTER FOR LETTER ({@link correspondsTo}). Only that moves an item out of the list. Whitespace at the ends and
 *      runs of whitespace are folded and the text is NFC-normalised; nothing else (no case folding, no substring, no word
 *      matching). The line is `<the item's own text> <= | → | -> | ⇒ | :> <the decision> — user, <date>` with an optional
 *      `: "<the user's words>"` and pointer after the date (the shape of `progress-format.md`'s examples), has no open
 *      marker, and is not the go. The signature is the first `— user, <YYYY-MM-DD>` (`–` is the same dash), at the place
 *      the decision ends: not inside an open quotation, and a `user:` or a `- user` mid-sentence is no signature. Ticket 13
 *      writes decisions in exactly this shape, so the exact reading is reachable;
 *    - everything else stays listed. A line that is signed by the user, has no open marker and names the item (the item's
 *      words, in order, as whole words, case and punctuation folded) or whose decision words occur in exactly this item is
 *      shown as a NOTE on the still-listed item: `maybeDecided`, the line verbatim ("the record has a line that may have
 *      decided this one"). Two counts follow ({@link waitingCounts}): `open` (no such line) and `maybeDecided`;
 *    - a Need that names another Verification of the round ("the V2 profile") is listed, marked `waitingOn: ["V2"]`
 *      ("waits on V2"): upstream has such a Verification `waiting · on: Vk`, but a Need may also be a real resource that
 *      the other Verification merely uses, and only a person can tell;
 *    - for a costly Verification that has not started, runs or waits: the go, when no `go — user, <date>` line gives it
 *      (the upstream shape only; a `go → open` line is the go listed as written). When the go line is there but the user's
 *      own words in it read like a refusal (not yet, don't, wait, 先别, ...) a `go_check` item asks the user to check it:
 *      the line still counts as the go (upstream writes `go → open` when there is none), it is only a prompt;
 *    A cheap Verification needs no go but "its For-the-user items are still the user's", so its items stay here too.
 * 2. judgements other work depends on, "benchmarks, conditional dependencies": a Conjecture that is `result in` and is
 *    tagged `benchmark`, or that an edge leads from to a Verification or another Conjecture (SKILL.md: "where a card says a
 *    result is read only after another Conjecture is judged, hand it over anyway" — work that stands on its outcome). An
 *    edge from a Conjecture to one of the proposal's own arguments (`M1`) is not other WORK waiting: that Conjecture is in
 *    the third group;
 * 3. the other `result in` Conjectures.
 *
 * Within a group the order is the proposal's own (cards as written).
 */
import type { ProgressRecord, ProposalRound, WaitingItem } from "@argelanderspace/contracts";

const asStrings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

/** Case, `✗`, punctuation and spacing folded away: only for the NOTE (`maybeDecided`), never for taking an item out. */
const fold = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[✗✓]/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The user's signature in the loose reading used for the note: `— user, 2026-10-16`, `– user:`, ` - user`. */
const SIGNED = /(?:^|\s)(?:—|–|--|-)\s*user(?=\s*(?:[,:;.]|$)|\s+\d{4}-\d{2}-\d{2})/i;
export const userSigned = (line: string): boolean => SIGNED.test(line);

/** The decision a **Decided** line states, without the signature or the open marker. */
const decisionOf = (line: string): string => {
  const m = SIGNED.exec(line);
  const cut = m ? line.slice(0, m.index) : line;
  return cut.split(/\s*(?:→|->)\s*open/i)[0] ?? cut;
};

/** Whole words, in order: `phrase` occurs in `hay` between word boundaries (both folded). Empty phrases occur nowhere. */
const hasPhrase = (hay: string, phrase: string): boolean =>
  phrase !== "" && ` ${hay} `.includes(` ${phrase} `);

/** The only normalisation of the letter-for-letter reading: NFC, runs of whitespace as one space, trimmed ends. */
export const exactText = (text: string): string =>
  text.normalize("NFC").replace(/\s+/g, " ").trim();

/** `<separator><decision> — user, <date>` after an item's own text (the separators the examples of progress-format use). */
const SEPARATED = /^\s*(?:=|→|->|⇒|:)\s*(\S.*?)\s+[—–]\s*user,\s*\d{4}-\d{2}-\d{2}(?=$|[:.;,\s])/u;

/** Quotation marks balanced: a signature inside a quotation is no signature. */
const balanced = (text: string): boolean =>
  (text.match(/"/g)?.length ?? 0) % 2 === 0 &&
  (text.match(/“/g)?.length ?? 0) === (text.match(/”/g)?.length ?? 0);

/**
 * Does the **Decided** line `line` correspond to the item `item` letter for letter: it begins with the item's own text,
 * then a separator, a decision and the user's signature with a date? (The caller has already left out open lines and the
 * go.) Nothing looser takes an item out of the list.
 */
export function correspondsTo(line: string, item: string): boolean {
  const key = exactText(item);
  const text = exactText(line);
  if (key === "" || !text.startsWith(key)) return false;
  const m = SEPARATED.exec(text.slice(key.length));
  return m !== null && balanced(text.slice(key.length, key.length + m[0].length));
}

/** Words in a go line's own text that read like a refusal rather than a go: a prompt for the user to check, nothing more. */
const REFUSAL =
  /\b(?:not\s+yet|don'?t|do\s+not|doesn'?t|wait|hold\s+on|hold\s+off|never|no|can'?t|cannot|won'?t|later|not\s+now)\b|不|先别|别|等等|暂缓|暂不|没同意|还没/iu;
export function goLooksRefused(line: string): boolean {
  const m = /[—–]\s*user,?\s*(?:\d{4}-\d{2}-\d{2})?\s*:?\s*(.*)$/su.exec(line);
  return m !== null && REFUSAL.test(m[1] ?? "");
}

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
  /** Where the text is read whole (`for_user.0`, `needs.1.text`). */
  field: string;
  source: "for_user" | "need";
  waitingOn: string[];
  key: string;
}

/**
 * The line that MAY have decided a candidate (shown as a note, nothing is hidden): a line signed by the user, with no open
 * marker, that is not the go and either names the item as whole words or states a decision (12 characters or more) that
 * occurs in this item only.
 */
function maybeDecidedBy(
  candidates: readonly Candidate[],
  decided: readonly { text: string; open: boolean; go: boolean }[]
): Map<number, number> {
  const noted = new Map<number, number>();
  for (const [at, line] of decided.entries()) {
    if (line.go || line.open || !userSigned(line.text)) continue;
    const hay = fold(line.text);
    const named = candidates.flatMap((c, i) => (hasPhrase(hay, c.key) ? [i] : []));
    const head = fold(decisionOf(line.text));
    const holding =
      named.length === 0 && head.length >= 12
        ? candidates.flatMap((c, i) => (hasPhrase(c.key, head) ? [i] : []))
        : [];
    for (const i of holding.length === 1 ? holding : named) if (!noted.has(i)) noted.set(i, at);
  }
  return noted;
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
      progress.decided.forEach((item, at) => {
        if (item.open)
          decisions.push({
            type: "decision",
            group: 1,
            verification: card.id,
            text: item.text,
            field: `progress.decided.${at}`,
          });
      });
      // what the card asks of the user and no decision of the user settles yet (indexes are the card's own arrays')
      const forUser = Array.isArray(card.for_user) ? (card.for_user as unknown[]) : [];
      const needList = Array.isArray(card.needs)
        ? (card.needs as { met?: unknown; text?: unknown }[])
        : [];
      const candidates: Candidate[] = [
        ...forUser.flatMap((text, i) =>
          typeof text === "string"
            ? [
                {
                  text,
                  field: `for_user.${i}`,
                  source: "for_user" as const,
                  waitingOn: [] as string[],
                  key: fold(text),
                },
              ]
            : []
        ),
        ...needList.flatMap((need, i) =>
          need?.met === false && typeof need.text === "string"
            ? [
                {
                  text: need.text,
                  field: `needs.${i}.text`,
                  source: "need" as const,
                  waitingOn: otherVerifications(need.text, card.id, kindOf),
                  key: fold(need.text),
                },
              ]
            : []
        ),
      ];
      const lines = progress.decided.filter((d) => !d.go && !d.open);
      const noted = maybeDecidedBy(candidates, progress.decided);
      candidates.forEach((c, i) => {
        if (lines.some((d) => correspondsTo(d.text, c.text))) return;
        const maybe = noted.get(i);
        decisions.push({
          type: "decision",
          group: 1,
          verification: card.id,
          text: c.text,
          source: c.source,
          field: c.field,
          ...(c.waitingOn.length > 0 ? { waitingOn: c.waitingOn } : {}),
          ...(maybe === undefined
            ? {}
            : {
                maybeDecided: progress.decided[maybe]?.text ?? "",
                maybeDecidedField: `progress.decided.${maybe}`,
              }),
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
      const goAt = progress.decided.findIndex((d) => d.go);
      const goLine = goAt === -1 ? undefined : progress.decided[goAt];
      if (
        card.cost === "costly" &&
        ["not started", "in progress", "waiting"].includes(progress.status) &&
        goLine &&
        goLooksRefused(goLine.text)
      )
        decisions.push({
          type: "go_check",
          group: 1,
          verification: card.id,
          text: goLine.text,
          field: `progress.decided.${goAt}`,
        });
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

/** The two counts of a list: what has no line that may have decided it, and what has one (still listed either way). */
export function waitingCounts(items: readonly WaitingItem[]): {
  open: number;
  maybeDecided: number;
} {
  let maybe = 0;
  for (const item of items)
    if (item.type === "decision" && item.maybeDecided !== undefined) maybe += 1;
  return { open: items.length - maybe, maybeDecided: maybe };
}
