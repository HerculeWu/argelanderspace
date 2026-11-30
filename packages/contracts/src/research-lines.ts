/**
 * How a line of a progress record's **Decided** list is read, for the one place every reader and writer shares (core
 * `waiting.ts` and `record-write.ts`, the page's own model; sci-skills-alignment ticket 13). Pure text rules, no I/O: the
 * page cannot import core, so the rules live here and are used by all three.
 *
 * THE READ SIDE IS TICKET 12'S (contracts, 第四款的读取部分: only a line that corresponds letter for letter, is signed by
 * the user with a real date and does not say "undecided" moves an item out of "waiting on you"). Ticket 13 changed one thing
 * of it: a record line's leading `✗ ` is a MARK, not a word of the item. Everything below that concerns the write side adapts
 * to that reading; a write that the reader would not take for a decision is refused before anything is written.
 *
 * - a leading `✗ ` (the mark and a space) on a record line is a MARK: upstream writes `- ✗ <Need> → open`, and the proposal's
 *   Need has no `✗`. An item's own text is never stripped;
 * - the open marker: `→ open` (also `->`, `⇒`, `=>`, `=`, `:`, `：` before the word, any case);
 * - what may follow an open marker, which the write keeps BEFORE the signature (`<item> → <decision> (see notes/x.md) —
 *   user, <date>`, so the reader needs no allowance for it): nothing, ONE parenthesised note without parentheses inside or
 *   ONE back-quoted path; anything else is a text the write cannot place and refuses;
 * - what may follow a signature, for the reader: nothing, or `: "<the user's words>"` and then pointers (ticket 12's shapes);
 * - the go the agent asks for is EXACTLY `go → open` (plus a tail as above) and only that line is replaced in place by the
 *   go. Any other open line that begins with `go` and a separator (`go: which cluster → open`, `go → wait for C1 → open`) is
 *   one the reader ALSO takes for the go's request ({@link OPEN_GO_LIKE}) but the write cannot touch: written as a decision it
 *   would stop being that line and the go would be listed anew, so it is only ever edited by hand ({@link isOpenGoLike});
 * - a decision the reader takes for "not decided" ({@link undecidedTrigger}): ticket 12's test, unchanged.
 */

/** An item that is not decided: the marker anywhere in the line (`→ open-ended` is the only word that is not the marker). */
export const OPEN_MARKER = /(?:→|->|⇒|=>|=|:|：)\s*open(?![\p{L}\p{N}_-])/iu;

const CROSS = /^✗\s+/u;

/** The `✗ ` mark a record line begins with (kept as written, '' when absent) and the rest of the line. */
export function splitCross(text: string): { cross: string; rest: string } {
  const m = CROSS.exec(text);
  return m === null ? { cross: "", rest: text } : { cross: m[0], rest: text.slice(m[0].length) };
}

/** A parenthesised note without parentheses inside it, or a back-quoted path. */
const NOTE = "\\([^()\\n]*\\)";
const BACKTICK = "`[^`\\n]+`";
const OPEN_TAIL = new RegExp(`^(?:${NOTE}|${BACKTICK})$`, "u");
/** Control (tab included), bidirectional and zero-width characters: they make a line read other than it is. */
const INVISIBLE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
  /[\x00-\x1f\x7f-\x9f\u{200b}-\u{200f}\u{2028}-\u{202e}\u{2060}-\u{2069}\u{feff}\u{061c}]/u;
/** A signature inside a tail (`(— user, 2026-11-01)`): the reader would take the first signature it finds for the line's. */
const SIGNATURE_IN_TAIL = /[—–]\s*user\s*,/iu;
/** What is wrong with an open line's tail ("" when nothing), for the refusal's wording: it is kept only if it is one note or one path. */
export function openTailFault(tail: string): "" | "invisible" | "shape" | "signature" {
  if (tail === "") return "";
  if (INVISIBLE.test(tail)) return "invisible";
  if (!OPEN_TAIL.test(tail)) return "shape";
  return SIGNATURE_IN_TAIL.test(tail) ? "signature" : "";
}
/** A tail an open line may carry (the write puts it before the signature): nothing, one note or one back-quoted path. */
export const openTailOk = (tail: string): boolean => openTailFault(tail) === "";

export interface OpenLine {
  /** `✗ ` as the line has it, or ''. */
  cross: string;
  /** The item's text: what stands before the marker, without the cross. */
  prefix: string;
  /** What follows the marker (a closing full stop dropped), trimmed. */
  tail: string;
}

/** The parts of an open line (the text of a **Decided** item), or null when it carries no open marker. */
export function parseOpenLine(text: string): OpenLine | null {
  const { cross, rest } = splitCross(text.trim());
  const m = OPEN_MARKER.exec(rest);
  if (m === null) return null;
  return {
    cross,
    prefix: rest.slice(0, m.index).trim(),
    tail: rest
      .slice(m.index + m[0].length)
      .trim()
      .replace(/^[.]\s*/, "")
      .trim(),
  };
}

/**
 * What the READER takes for the go's own open line (ticket 12's rule, unchanged): any open item whose text begins with `go`
 * and a separator. The write of a decision refuses such a line (it cannot make it an ordinary item), while
 * {@link isOpenGoText} is the exact line the go write replaces in place.
 */
export const OPEN_GO_LIKE = /^go\s*(?:→|->|⇒|=>|=|:|：)/i;

/**
 * An open line the reader takes for the go's request that is NOT exactly `go → open`: the write neither replaces it with the
 * go nor turns it into a decision (`decide` refuses it, the go is appended and the line stays as it was). The page says so and
 * leaves the line to a hand edit; the go dialog counts it as an undecided item.
 */
export const isOpenGoLike = (text: string): boolean =>
  OPEN_GO_LIKE.test(text) && !isOpenGoText(text);

const OPEN_GO = /^go\s*(?:→|->|⇒|=>|=|:|：)\s*open(?![\p{L}\p{N}_-])/iu;
/** The line an agent writes to ask for the go: exactly `go → open`, with at most the tail an open line may have. */
export function isOpenGoText(text: string): boolean {
  const { rest } = splitCross(text.trim());
  const m = OPEN_GO.exec(rest);
  if (m === null) return false;
  return openTailOk(
    rest
      .slice(m[0].length)
      .trim()
      .replace(/^[.]\s*/, "")
      .trim()
  );
}

const POINTER = "(?:`[^`\\n]+`|[\\w./~-]+\\.[\\w-]+)[.,;]?";
const AFTER_SIGNATURE = new RegExp(
  `^(?::\\s*(?:"[^"\\n]*"|“[^”\\n]*”)(?:\\s+(?:[Ss]ee\\s+)?${POINTER}(?:\\s+${POINTER})*)?)?$`,
  "u"
);
/**
 * What may follow `— user, <date>` (already trimmed): nothing, or `: "<the user's words>"` and then pointers (the shapes of
 * `progress-format.md`'s examples). Anything else is a tail the reader has not understood (`(revoked, ask again)`,
 * `; not decided yet`): the line is no letter-for-letter decision. Ticket 12's reading, unchanged.
 */
export const afterSignatureOk = (rest: string): boolean => AFTER_SIGNATURE.test(rest);

/** Words that, at the BEGINNING of a decision, say nothing is decided (ticket 12's table; one line per new way of saying "not yet"). */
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

/** Why the reader takes a decision for "not decided": nothing in it, a question, or a word it begins with. */
export type UndecidedTrigger =
  | { kind: "empty" }
  | { kind: "question"; mark: "start" | "end" }
  | { kind: "word"; word: string };

/**
 * The reader's test, ticket 12's, unchanged: after folding away brackets, emphasis and quotes the decision is empty or only
 * punctuation, is a question (begins or ends with `?`), or BEGINS with one of {@link UNDECIDED_WORDS} as a whole word (a Han
 * word whatever follows). Null when the reader takes it for a decision. `待定系数法`, `k=10?` and `pending the C1 run, use 8`
 * are "not decided" to the reader, so the write refuses them and says which word, instead of writing a line the reader would
 * go on listing.
 */
export function undecidedTrigger(decision: string): UndecidedTrigger | null {
  const bare = decision
    .normalize("NFC")
    .toLowerCase()
    .replace(/[()[\]{}*_~`"'“”‘’「」《》<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (bare === "" || /^[?？!.…,;:\s-]*$/.test(bare)) return { kind: "empty" };
  if (bare.startsWith("?") || bare.startsWith("？")) return { kind: "question", mark: "start" };
  if (/[?？]$/.test(bare)) return { kind: "question", mark: "end" };
  for (const w of UNDECIDED_WORDS) {
    if (!bare.startsWith(w)) continue;
    const next = bare.slice(w.length)[0];
    if (next === undefined || !/[\p{L}\p{N}]/u.test(next) || /[\p{Script=Han}]/u.test(w))
      return { kind: "word", word: w };
  }
  return null;
}

/** The trigger as one short string for a message (`TBD`, `?`, or empty for "nothing in it"). */
export function triggerText(t: UndecidedTrigger): string {
  return t.kind === "word" ? t.word : t.kind === "question" ? "?" : "";
}

export const isNonDecision = (decision: string): boolean => undecidedTrigger(decision) !== null;
