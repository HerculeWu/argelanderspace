/**
 * How a line of a progress record's **Decided** list is read, for the one place every reader and writer shares (core
 * `waiting.ts` and `record-write.ts`, the page's own model; sci-skills-alignment ticket 13). Pure text rules, no I/O: the
 * page cannot import core, so the rules live here and are used by all three.
 *
 * - a leading `✗ ` (the mark and a space) on a record line is a MARK, not a word of the item: upstream writes
 *   `- ✗ <Need> → open`, and the proposal's Need has no `✗`;
 * - the open marker: `→ open` (also `->`, `⇒`, `=>`, `=`, `:`, `：` before the word, any case);
 * - what may follow an open marker and be kept after the signature: nothing, ONE parenthesised note (`(see notes/x.md)`,
 *   `(asked 2026-11-21)`, `(V2)`) or ONE back-quoted path; anything else is a text the write cannot place and refuses;
 * - what may follow a signature: nothing, `: "<the user's words>"`, then pointers or ONE note / back-quoted path
 *   (the same two shapes), the shapes of `progress-format.md`;
 * - the go the agent asks for is EXACTLY `go → open` (plus a tail as above): any other line that begins with `go` is an
 *   ordinary item;
 * - a decision that says nothing is decided: the WHOLE content (ends and punctuation trimmed, case folded) is one of the
 *   words of {@link UNDECIDED_WORDS}.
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
/** A tail an open line may carry to after the signature: nothing, one note or one back-quoted path. */
export const openTailOk = (tail: string): boolean => tail === "" || OPEN_TAIL.test(tail);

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
const AFTER_TAIL = `(?:(?:[Ss]ee\\s+)?${POINTER}(?:\\s+${POINTER})*|${NOTE})`;
const AFTER_SIGNATURE = new RegExp(
  `^(?:(?::\\s*(?:"[^"\\n]*"|“[^”\\n]*”))(?:\\s+${AFTER_TAIL})?|${AFTER_TAIL})?$`,
  "u"
);
/** What may follow `— user, <date>` (already trimmed): see the header. Anything else is a tail the reader has not understood. */
export const afterSignatureOk = (rest: string): boolean => AFTER_SIGNATURE.test(rest);

/** Words that, as the WHOLE decision, say nothing is decided. A table, so a new way of saying "not yet" is one line. */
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

/**
 * Is `decision` no decision? Only when its whole content, with the white space and the punctuation at its ends taken off
 * and the case folded, is empty or exactly one of {@link UNDECIDED_WORDS}. A sentence that merely begins with one of them
 * (`open the second run`, `unknown-rate model B`, `k=10, right?`, `待定系数法`) is a decision.
 */
export function isNonDecision(decision: string): boolean {
  const bare = decision
    .normalize("NFC")
    .toLowerCase()
    .replace(/[()[\]{}*_~`"'“”‘’「」《》<>]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, "")
    .trim();
  return bare === "" || UNDECIDED_WORDS.includes(bare);
}
