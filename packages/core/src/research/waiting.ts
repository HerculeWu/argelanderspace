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
 *    - every item under **Decided** that carries an open marker (`→ open`, also `-> open`, `⇒ open`, `= open`, `: open`,
 *      any case, a closing full stop or a parenthesis after it, or text after it), each on its own line of the list, never
 *      merged with a card item (an open line and a card item that look alike are both listed; a duplicate is the safe
 *      direction);
 *    - every item of the card's `for_user` and every Need with `met: false`, ALWAYS, unless one **Decided** line corresponds
 *      to it LETTER FOR LETTER ({@link correspondsTo}). Only that moves an item out of the list. Whitespace at the ends and
 *      runs of whitespace are folded and the text is NFC-normalised; nothing else (no case folding, no substring, no word
 *      matching). The line is `<the item's own text> <= | → | -> | ⇒ | :> <the decision> — user, <date>`, and after the
 *      date nothing, or `: "<the user's words>"` and then pointers (the shapes of `progress-format.md`'s examples); the date
 *      is a real calendar date; the decision is not empty and does not say "undecided" (`UNDECIDED_WORDS`, `?`);
 *      the line has no open marker, is not the go and has no continuation line. The signature is the first
 *      `— user, <YYYY-MM-DD>` (`–` is the same dash), at the place the decision ends: not inside an open quotation, and a
 *      `user:` or a `- user` mid-sentence is no signature. Ticket 13 writes decisions in exactly this shape, so the exact
 *      reading is reachable. **One line moves out at most one item: the longest** (by normalised text) of the items of the
 *      Verification it corresponds to; equal texts are all moved. This reads the signature, not its truth: a line an agent
 *      writes in this shape with the user's name moves the item out as well (contract 5: editing the record around the
 *      operations is outside what the workbench guarantees);
 *    - a Decided item followed by continuation lines (upstream's `listField` drops them; here they are kept on the item) is
 *      not parsed further: it moves nothing out and is shown as a note on the items it matches (`maybeDecidedContinued`);
 *    - everything else stays listed. A line that is signed by the user, has no open marker and names the item (the item's
 *      words, in order, as whole words, case and punctuation folded; items shorter than 3 characters or of a single word are
 *      not matched by name) or whose decision words occur in exactly this item is shown as a NOTE on the still-listed
 *      item: `maybeDecided`, the line verbatim ("the record has a line that may have decided this one"; the item is STILL
 *      undecided). Two counts follow ({@link waitingCounts}): `open` (no such line) and `maybeDecided`;
 *    - a Need that names another Verification of the round ("the V2 profile") is listed, marked `waitingOn: ["V2"]`
 *      ("waits on V2"): upstream has such a Verification `waiting · on: Vk`, but a Need may also be a real resource that
 *      the other Verification merely uses, and only a person can tell;
 *    - for a costly Verification that has not started, runs or waits: the go, when no `go — user, <date>` line gives it
 *      (the upstream shape only, `go — user, <date>`; a `go → open` line is the go listed as written; a go line with a
 *      continuation is not read to its end: the go stays listed and the check item below is added). When the go line is there but the user's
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
import type {
  ProgressRecord,
  ProposalRound,
  VerificationProgress,
  WaitingItem,
} from "@argelanderspace/contracts";

/** The record of a round whose record file is not made yet: no card has an entry, nothing is decided. */
export const EMPTY_RECORD: ProgressRecord = {
  title: "",
  verifications: [],
  conjectures: [],
  log: [],
  handedOver: false,
};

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

/** A signature: `— user, <date>` (`–` is the same dash), preceded by a space, followed by the end of a word. */
const SIGNATURE = /\s[—–]\s*user,\s*(\d{4})-(\d{2})-(\d{2})(?=$|[:.;,\s])/u;
const SEPARATOR = /^\s*(?:=|→|->|⇒|:)/u;

/** A real calendar date (`2026-02-30`, `2026-13-45` and `0000-00-00` are not). */
export function validDate(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const days = [31, leap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][
    month - 1
  ] as number;
  return day <= days;
}
const leap = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/**
 * What is allowed after the signature (the shapes of `progress-format.md`): nothing, or `: "<the user's words>"` and then
 * pointers (`` `notes/phidbl.md` `` or a plain path, with an optional "See"). Anything else is a tail the reader has not
 * understood (`— revoked, ask again`, `; not decided yet`): the line is no letter-for-letter decision.
 */
const POINTER = "(?:`[^`\\n]+`|[\\w./~-]+\\.[\\w-]+)[.,;]?";
const AFTER_SIGNATURE = new RegExp(
  `^(?::\\s*(?:"[^"\\n]*"|“[^”\\n]*”)(?:\\s+(?:[Ss]ee\\s+)?${POINTER}(?:\\s+${POINTER})*)?)?$`,
  "u"
);

/**
 * A decision that says nothing is decided: after folding away brackets, emphasis and quotes it is, or begins with, one
 * of these (as whole words), or it is a question. Written as a table so that a new way of saying "not yet" is one line.
 */
export const UNDECIDED_WORDS: readonly string[] = [
  "open",
  "opened",
  "still open",
  "leave it open",
  "leave open",
  "keep open",
  "left open",
  "undecided",
  "not decided",
  "tbd",
  "tba",
  "tbc",
  "not yet",
  "pending",
  "unknown",
  "unsure",
  "unclear",
  "to be decided",
  "to be determined",
  "待定",
  "未定",
  "未决",
  "尚未决定",
  "还没决定",
  "还没定",
  "暂未",
];
const undecidedDecision = (decision: string): boolean => {
  const bare = decision
    .normalize("NFC")
    .toLowerCase()
    .replace(/[()[\]{}*_~`"'“”‘’「」《》<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (bare === "" || /^[?？!.…,;:\s-]*$/.test(bare)) return true;
  if (/[?？]$/.test(bare) || bare.startsWith("?") || bare.startsWith("？")) return true;
  return UNDECIDED_WORDS.some((w) => {
    if (!bare.startsWith(w)) return false;
    const next = bare.slice(w.length)[0];
    return next === undefined || !/[\p{L}\p{N}]/u.test(next) || /[\p{Script=Han}]/u.test(w);
  });
};

/** Quotation marks balanced: a signature inside a quotation is no signature. */
const balanced = (text: string): boolean =>
  (text.match(/"/g)?.length ?? 0) % 2 === 0 &&
  (text.match(/“/g)?.length ?? 0) === (text.match(/”/g)?.length ?? 0);

/**
 * Does the **Decided** line `line` correspond to the item `item` letter for letter: it begins with the item's own text,
 * then a separator, a decision that is not an "undecided" and the user's signature with a real date, and after the
 * signature only what `progress-format.md` shows? (The caller has already left out open lines and the go.) Nothing looser
 * takes an item out of the list.
 */
export function correspondsTo(line: string, item: string): boolean {
  const key = exactText(item);
  const text = exactText(line);
  if (key === "" || !text.startsWith(key)) return false;
  const rest = text.slice(key.length);
  const sep = SEPARATOR.exec(rest);
  if (sep === null) return false;
  const body = rest.slice(sep[0].length);
  const sig = SIGNATURE.exec(body);
  if (sig === null) return false;
  const decision = body.slice(0, sig.index).trim();
  if (decision === "" || !balanced(body.slice(0, sig.index + sig[0].length))) return false;
  if (!validDate(Number(sig[1]), Number(sig[2]), Number(sig[3]))) return false;
  if (undecidedDecision(decision)) return false;
  return AFTER_SIGNATURE.test(body.slice(sig.index + sig[0].length).trim());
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
/** An item of fewer than 3 characters or a single word is too short to be found in a line by its words (`N` in `N-body`). */
const shortItem = (key: string): boolean => key.length < 3 || !key.includes(" ");

function maybeDecidedBy(
  candidates: readonly Candidate[],
  decided: readonly { text: string; open: boolean; go: boolean }[]
): Map<number, number> {
  const noted = new Map<number, number>();
  for (const [at, line] of decided.entries()) {
    if (line.go || line.open || !userSigned(line.text)) continue;
    const hay = fold(line.text);
    const named = candidates.flatMap((c, i) =>
      !shortItem(c.key) && hasPhrase(hay, c.key) ? [i] : []
    );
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
      // a card the record has no entry for is a card nobody has started: what it asks of the user is listed all the same
      const progress: VerificationProgress = verifications.get(card.id) ?? {
        id: card.id,
        status: "not started",
        on: null,
        design: null,
        decided: [],
        results: [],
        deviations: [],
      };
      if (progress.status === "done" || progress.status === "dropped") continue;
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
      const noted = maybeDecidedBy(candidates, progress.decided);
      // one line moves at most one item out: the longest of the items it corresponds to (ties: all of equal text). A line
      // with a continuation is not read to its end, so it moves nothing and is shown as a note on the items it matches.
      const hidden = new Set<number>();
      progress.decided.forEach((d, at) => {
        if (d.go || d.open) return;
        const hits = candidates.flatMap((c, i) => (correspondsTo(d.text, c.text) ? [i] : []));
        if (hits.length === 0) return;
        if (d.continuation && d.continuation.length > 0) {
          for (const i of hits) if (!noted.has(i)) noted.set(i, at);
          return;
        }
        const longest = Math.max(
          ...hits.map((i) => exactText((candidates[i] as Candidate).text).length)
        );
        for (const i of hits)
          if (exactText((candidates[i] as Candidate).text).length === longest) hidden.add(i);
      });
      candidates.forEach((c, i) => {
        if (hidden.has(i)) return;
        const maybe = noted.get(i);
        const maybeLine = maybe === undefined ? undefined : progress.decided[maybe];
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
                maybeDecided: maybeLine?.text ?? "",
                maybeDecidedField: `progress.decided.${maybe}`,
                ...(maybeLine?.continuation && maybeLine.continuation.length > 0
                  ? { maybeDecidedContinued: true }
                  : {}),
              }),
        });
      });
      if (
        card.cost === "costly" &&
        ["not started", "in progress", "waiting"].includes(progress.status) &&
        !progress.decided.some((d) => d.go && !(d.continuation && d.continuation.length > 0)) &&
        // an item the record already wrote as `go → open` is that very go, listed above as it was written
        !progress.decided.some((d) => d.open && /^go\s*(?:→|->|⇒|=>|=|:|：)/i.test(d.text))
      )
        decisions.push({ type: "go", group: 1, verification: card.id });
      const goAt = progress.decided.findIndex((d) => d.go);
      const goLine = goAt === -1 ? undefined : progress.decided[goAt];
      if (
        card.cost === "costly" &&
        ["not started", "in progress", "waiting"].includes(progress.status) &&
        goLine &&
        (goLooksRefused(goLine.text) || (goLine.continuation && goLine.continuation.length > 0))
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
