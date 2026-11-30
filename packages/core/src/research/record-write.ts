/**
 * The three writes of the user's decisions into a progress record (sci-skills-alignment ticket 13; contracts「与 sci-skills
 * 对齐」第四、五款): a JUDGEMENT on a Conjecture (held / failed / not done, with the user's words), a DECISION on one item
 * the Verification card leaves to the user (a `for_user` item, an unmet Need, or an item the record still has as `→ open`),
 * and the GO of a costly Verification. This module is PURE: it takes the text of the record and returns the text it would
 * have (or a refusal that says why); reading and writing the file is `record-file.ts`.
 *
 * WHAT IS WRITTEN is exactly the shapes `progress-format.md` shows (the bundled `progress.mjs check` is the judge, and the
 * server runs it on the candidate before anything is renamed into place):
 *
 * - judgement: the heading's status word (`### C1 · result in` becomes `### C1 · held`) and the line
 *   `**User**: <date>: "<the user's words>"` (replaced when the card already has one, else added after the card's last
 *   line). `held` / `failed` only from `result in` (or from a judgement that already carries the fingerprint and the Result:
 *   changing a judgement is allowed until the next round's proposal exists); `not done` from any status.
 * - decision: one line under the Verification's `**Decided**`: `<the item's own text> → <the decision> — user, <date>`
 *   and, when the user's words are given, `: "<the user's words>"`. This is the letter-for-letter shape of core
 *   `waiting.ts` (`correspondsTo`): written, the item leaves the list of what waits on the user. An item that is a record
 *   line still `→ open` is replaced IN PLACE by `<its text before the marker> → <the decision> [<its one note or
 *   back-quoted path>] — user, <date>…`: the note stays WITH the decision, before the signature, so the reader needs no
 *   allowance for text after the signature. The reader is ticket 12's (plus the `✗ ` mark): a write the reader would not take
 *   for a decision on the item is refused before anything is written, saying why.
 * - go: `go — user, <date>` and the words as `: "<the user's words>"` (the line `go → open`, when the record has it,
 *   becomes that line).
 *
 * EVERY OTHER BYTE IS KEPT: the plan splits the text at `\n` only, so a line's `\r` stays with it, the BOM and the final
 * newline (or its absence) are not touched, and a line the plan does not name is the same string. A new line takes the line
 * ending of the line it follows. The target is found by its position in the parsed record (the card's id, the item's
 * `field`), never by how a text looks.
 *
 * THE SELF-CHECK: the candidate is parsed again with `record.ts` and must be the old parse with exactly the intended
 * change (and for a decision or a go, `waitingItems` must lose exactly the targeted items and nothing else). A line that
 * would also decide another item, or would not decide this one, is refused here and nothing is written.
 */
import { isDeepStrictEqual } from "node:util";
import {
  type ConjectureStatus,
  isOpenGoLike,
  isOpenGoText,
  OPEN_GO_LIKE,
  OPEN_MARKER,
  openTailFault,
  type ProgressRecord,
  type ProposalRound,
  type ProposalWriteReason,
  parseOpenLine,
  splitCross,
  triggerText,
  type UndecidedTrigger,
  undecidedTrigger,
  type WaitingItem,
} from "@argelanderspace/contracts";
import { CARD_HEADING, parseProgressRecord } from "./record.js";
import {
  correspondsTo,
  exactText,
  goLooksRefused,
  quotesBalanced,
  validDate,
  waitingItems,
} from "./waiting.js";

export { isOpenGoText };

export const JUDGEMENTS = ["held", "failed", "not done"] as const;
export type Judgement = (typeof JUDGEMENTS)[number];

/** Longest text a decision or the user's words may have (a line of the record, not a document). */
export const WRITE_TEXT_MAX = 2000;

export type RecordWriteRequest =
  | { kind: "judge"; conjecture: string; judgement: Judgement; words: string; date: string }
  | {
      kind: "decide";
      verification: string;
      /** `for_user.0`, `needs.1.text` or `progress.decided.2`, as `waiting` lists it. */
      field: string;
      /** The item's text as the page or the caller read it; it must still be what the proposal / the record holds. */
      item: string;
      decision: string;
      words: string | null;
      date: string;
    }
  | { kind: "go"; verification: string; words: string | null; date: string };

/** One line of the new text: its 1-based number there, the line it replaces (none for an added line) and the line itself. */
export interface PlannedChange {
  line: number;
  before: string | null;
  after: string;
}

/**
 * Why a write was refused, as a code the page can put in its own words (the English `detail` stays for everything else):
 * `not_a_decision` (the reader would take the decision, or the note kept with it, for "not decided yet": it is empty, begins
 * or ends with `?` or begins with one of `UNDECIDED_WORDS`; `trigger` names it), `reads_as_open` (the line would read as an open
 * item: the decision, the words, the item's own text or the note holds `→ open` / `: open`), `unbalanced_quotes`,
 * `forbidden_character`, `line_break`, `user_note_continuation` (the old judgement has more text under it), `open_tail` (what
 * follows `→ open` is not exactly one note in parentheses or one back-quoted path, or has an invisible character or a
 * signature), `open_twice` / `open_continuation` (the open line of this item, or the go's, cannot be replaced as it stands),
 * `open_go` (the reader takes the line for the request for the go), `already_decided` (the reader's own list lacks the item
 * because a signed line decides it), `read_only_file` and `check_unavailable` (the server reports those two). The list is
 * `PROPOSAL_WRITE_REASONS` in contracts.
 */
export type WriteRefusalReason = ProposalWriteReason;

export type RecordWriteRefusal = {
  ok: false;
  status:
    | "invalid"
    | "not_allowed"
    | "not_found"
    | "item_changed"
    | "already_given"
    | "self_check_failed";
  detail: string;
  reason?: WriteRefusalReason;
  /** `already_decided`: the line of the record that holds the decision. */
  line?: number;
  /** `not_a_decision`: the word or mark that makes the reader take the text for "not decided" (`TBD`, `?`). */
  trigger?: string;
};

export interface RecordWritePlan {
  ok: true;
  /** The whole candidate text (the BOM, which is not part of it, is the caller's to put back). */
  text: string;
  changes: PlannedChange[];
  /** The card and what is written about it. */
  target: { card: string; kind: RecordWriteRequest["kind"] };
  /** Decision: items of the same Verification whose text is identical and so go out of the list with this line (0 or more). */
  alsoDecided: number;
  /** Go: the user's words read like a refusal (`go_check` will ask the user to look at them). */
  goLooksRefused: boolean;
  /** Go: how many open lines that begin with `go` but are not exactly `go → open` stay as they are (a hand edit is theirs). */
  goLikeLeft: number;
}

// ---- the line scanner ------------------------------------------------------------------------------- //

const isHeading = (line: string): boolean => line.startsWith("### ");
const isSection = (line: string): boolean => line.startsWith("## ");

interface CardSpan {
  /** Index of the heading line. */
  heading: number;
  /** The lines `heading + 1 .. end - 1` are the card's body (to the next `##` or `###` line, or the end). */
  end: number;
}

function spanOf(lines: readonly string[], id: string): CardSpan | null {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (!isHeading(line)) continue;
    const m = line.trim().match(CARD_HEADING);
    if (m?.[1] !== id) continue;
    let end = i + 1;
    while (
      end < lines.length &&
      !isHeading(lines[end] as string) &&
      !isSection(lines[end] as string)
    )
      end++;
    return { heading: i, end };
  }
  return null;
}

/** The `\r` a line carries, so a new line after it ends the same way. */
const endingOf = (line: string | undefined): string => (line?.endsWith("\r") ? "\r" : "");

/** The last non-blank line of `from .. end` (exclusive), or `from - 1` when there is none. */
function lastContent(lines: readonly string[], from: number, end: number): number {
  for (let i = end - 1; i >= from; i--) if ((lines[i] as string).trim() !== "") return i;
  return from - 1;
}

interface DecidedBlock {
  /** Index of the `**Decided**` line. */
  header: number;
  /** Items in order: the index of their `- ` line and how many continuation lines follow it (up to the next item or field). */
  items: { index: number; text: string }[];
  /** The last line that belongs to the block (an item or a continuation line), or the header itself. */
  last: number;
}

/** `record.ts`'s `decidedItems`, with the lines they are at. */
function decidedBlock(lines: readonly string[], span: CardSpan): DecidedBlock | null {
  let header = -1;
  for (let i = span.heading + 1; i < span.end; i++)
    if ((lines[i] as string).trim() === "**Decided**") {
      header = i;
      break;
    }
  if (header === -1) return null;
  const items: DecidedBlock["items"] = [];
  let last = header;
  for (let i = header + 1; i < span.end; i++) {
    const t = (lines[i] as string).trim();
    if (t.startsWith("**")) break;
    if (t.startsWith("- ")) {
      items.push({ index: i, text: t.slice(2) });
      last = i;
    } else if (t !== "" && items.length > 0) last = i;
  }
  return { header, items, last };
}

// ---- cleaning the user's text ------------------------------------------------------------------------- //

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
const C0 = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const C1 = /[\u0080-\u009f]/;
/** Bidirectional controls (U+202A-202E, U+2066-2069, and the marks U+200E, U+200F, U+061C): they make a line read other than it is. */
const BIDI = /[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/;
/** Zero-width characters (U+200B-200D, U+2060, U+FEFF): invisible, so a decision could hide in them. */
const ZERO_WIDTH = /[\u200b-\u200d\u2060\ufeff]/;
/** A record line is one line: a line break of any kind (LF, CR, U+2028, U+2029) is refused, never turned into a space. */
const LINE_BREAK = /[\n\r\u2028\u2029]/;

type Cleaned = { ok: true; text: string } | { ok: false; reason: WriteRefusalReason; why: string };

/**
 * The user's text for one record line. A line break, a control, bidirectional or zero-width character is REFUSED, never
 * cleaned away (what the user typed is what is written, or nothing is); runs of ordinary whitespace (spaces, tabs) become one
 * space; null/empty is `empty`.
 */
function checkWriteText(text: string): Cleaned | { ok: false; reason: "empty"; why: string } {
  if (LINE_BREAK.test(text))
    return {
      ok: false,
      reason: "line_break",
      why: "it has a line break: a record line is one line, so write it in one line",
    };
  if (C0.test(text) || C1.test(text))
    return { ok: false, reason: "forbidden_character", why: "it has a control character" };
  if (BIDI.test(text))
    return {
      ok: false,
      reason: "forbidden_character",
      why: "it has a bidirectional control character, which makes a line read other than it is",
    };
  if (ZERO_WIDTH.test(text))
    return {
      ok: false,
      reason: "forbidden_character",
      why: "it has a zero-width character, which cannot be seen",
    };
  const one = text.normalize("NFC").replace(/\s+/g, " ").trim();
  return one === "" ? { ok: false, reason: "empty", why: "it is empty" } : { ok: true, text: one };
}

const refuse = (
  status: RecordWriteRefusal["status"],
  detail: string,
  reason?: WriteRefusalReason,
  line?: number,
  trigger?: string
): RecordWriteRefusal => ({
  ok: false,
  status,
  detail,
  ...(reason ? { reason } : {}),
  ...(line !== undefined ? { line } : {}),
  ...(trigger !== undefined && trigger !== "" ? { trigger } : {}),
});

/**
 * The user's words go between straight double quotes (`: "…"`, the shape of `progress-format.md`, which upstream's check
 * requires for a judgement's `**User**` line and the reader (`waiting.ts`) takes after a decision's signature). A straight
 * double quote INSIDE the words would end the quotation early: the reader would no longer read the line as that decision.
 * One rule for all three writes: words that hold one are refused, saying so; they are never rewritten to make them fit
 * (the user can say it with ' or “ ”, which are kept as they are).
 */
function wordsOf(
  words: string | null,
  required: boolean
): { ok: true; words: string | null } | RecordWriteRefusal {
  if (words === null || words.trim() === "") {
    return required
      ? refuse(
          "invalid",
          "the user's words are required: a judgement is recorded in the user's own words"
        )
      : { ok: true, words: null };
  }
  const clean = checkWriteText(words);
  if (!clean.ok)
    return refuse(
      "invalid",
      `the user's words are not written: ${clean.why}`,
      clean.reason === "empty" ? undefined : clean.reason
    );
  if (clean.text.length > WRITE_TEXT_MAX)
    return refuse("invalid", `the user's words are longer than ${WRITE_TEXT_MAX} characters`);
  if (clean.text.includes('"'))
    return refuse(
      "invalid",
      "the user's words contain a straight double quote (\"): the record line holds them between two, so one inside would end them early and the words are never rewritten; use ' or “ ” instead (same rule for a judgement, a decision and a go)"
    );
  return { ok: true, words: clean.text };
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
function dateOk(date: string): boolean {
  const m = DATE.exec(date);
  return m !== null && validDate(Number(m[1]), Number(m[2]), Number(m[3]));
}

// ---- the planner ----------------------------------------------------------------------------------------- //

/**
 * Plan one write against the record's text (without a BOM). `round` is the proposal the record belongs to (needed by the
 * decision and the go: the item's text and the card's cost); the judgement needs only the record.
 */
export function planRecordWrite(
  text: string,
  request: RecordWriteRequest,
  round: ProposalRound | null
): RecordWritePlan | RecordWriteRefusal {
  if (!dateOk(request.date))
    return refuse("invalid", `${request.date} is not a calendar date (YYYY-MM-DD)`);
  const parsed = parseProgressRecord(text);
  if (!parsed.ok)
    return refuse(
      "not_allowed",
      `the record is not in upstream's format: ${parsed.messages.slice(0, 3).join("; ")}`
    );
  const record = parsed.record;
  const lines = text.split("\n");
  const outcome =
    request.kind === "judge"
      ? planJudge(lines, record, request)
      : request.kind === "decide"
        ? planDecide(lines, record, round, request)
        : planGo(lines, record, round, request);
  if (!("lines" in outcome)) return outcome;
  const candidate = outcome.lines.join("\n");
  // the self-check: parsed again, the candidate is the old record with exactly the intended change
  const after = parseProgressRecord(candidate);
  if (!after.ok)
    return refuse(
      "self_check_failed",
      `the candidate record would not parse: ${after.messages.slice(0, 2).join("; ")}`
    );
  const expected = outcome.expect(structuredClone(record));
  if (!isDeepStrictEqual(after.record, expected))
    return refuse(
      "self_check_failed",
      "the candidate record would not read as the old one with only the intended change; nothing is written"
    );
  let alsoDecided = 0;
  let refusedGo = false;
  if (request.kind !== "judge") {
    if (round === null) return refuse("not_allowed", "the round's proposal cannot be read");
    const verdict = checkWaiting(
      round,
      record,
      after.record,
      request,
      outcome.replacedOpen ?? null
    );
    if (!verdict.ok) return verdict;
    alsoDecided = verdict.alsoDecided;
    if (request.kind === "go")
      refusedGo = goLooksRefused(outcome.changes.map((c) => c.after).join("\n"));
  }
  return {
    ok: true,
    text: candidate,
    changes: outcome.changes,
    target: {
      card: request.kind === "judge" ? request.conjecture : request.verification,
      kind: request.kind,
    },
    alsoDecided,
    goLooksRefused: refusedGo,
    goLikeLeft:
      request.kind === "go"
        ? (record.verifications
            .find((v) => v.id === request.verification)
            ?.decided.filter((d) => d.open && isOpenGoLike(d.text)).length ?? 0)
        : 0,
  };
}

interface Outcome {
  lines: string[];
  changes: PlannedChange[];
  /** Decision: the index of the open record line the decision replaced in place (a card item whose own open line is there). */
  replacedOpen?: number | null;
  /** The record the candidate must parse as, made from a copy of the old one. */
  expect(copy: ProgressRecord): ProgressRecord;
}

// ---- judgement ------------------------------------------------------------------------------------------- //

function planJudge(
  lines: string[],
  record: ProgressRecord,
  request: Extract<RecordWriteRequest, { kind: "judge" }>
): Outcome | RecordWriteRefusal {
  if (!JUDGEMENTS.includes(request.judgement))
    return refuse(
      "invalid",
      `${JSON.stringify(request.judgement)} is not held, failed or not done`
    );
  const words = wordsOf(request.words, true);
  if (!words.ok) return words;
  const card = record.conjectures.find((c) => c.id === request.conjecture);
  if (!card) return refuse("not_found", `the record has no Conjecture ${request.conjecture}`);
  const span = spanOf(lines, request.conjecture);
  if (!span) return refuse("not_found", `the record has no heading for ${request.conjecture}`);
  if (
    request.judgement !== "not done" &&
    card.status !== "result in" &&
    card.status !== "held" &&
    card.status !== "failed" &&
    card.status !== "not done"
  )
    return refuse(
      "not_allowed",
      `${request.conjecture} is "${card.status}": only a Conjecture whose result is in can be judged held or failed (a Conjecture without a result can be recorded as not done)`
    );
  if (request.judgement !== "not done" && (card.fingerprint === null || card.result === null))
    return refuse(
      "not_allowed",
      `${request.conjecture} has no claim + criterion fingerprint and Result line in the record, which a judgement of held or failed keeps${card.status === "not done" ? " (a Conjecture recorded as not done without a result cannot become held or failed: upstream lets the user change a judgement until the next round's proposal exists, and held / failed need the result)" : ""}`
    );
  const out = [...lines];
  const changes: PlannedChange[] = [];
  // the heading: only the status word changes
  const headingLine = out[span.heading] as string;
  const m = /^(### \S+ · )(.*?)(\s*)$/s.exec(headingLine);
  if (!m) return refuse("not_allowed", "the heading is not in upstream's shape");
  const newHeading = `${m[1]}${request.judgement}${m[3]}`;
  const userLine = `**User**: ${request.date}: "${words.words}"`;
  // the User field: replaced (its first line and the lines that continue it) or added after the card's last line
  let userAt = -1;
  for (let i = span.heading + 1; i < span.end; i++)
    if ((out[i] as string).trim().startsWith("**User**:")) {
      userAt = i;
      break;
    }
  const edits: { at: number; remove: number; insert: string[]; before: string[] }[] = [];
  edits.push({ at: span.heading, remove: 1, insert: [newHeading], before: [headingLine] });
  if (userAt !== -1) {
    let stop = userAt + 1;
    while (stop < span.end) {
      const t = (out[stop] as string).trim();
      if (t === "" || t.startsWith("**")) break;
      stop++;
    }
    // the old judgement has more text under it (an indented continuation, a supplement of the same entry): replacing the line
    // would lose it without a word, so the write is refused and says why
    if (stop > userAt + 1)
      return refuse(
        "not_allowed",
        `the existing judgement of ${request.conjecture} has more text under its **User** line (${stop - userAt - 1} more line${stop - userAt - 1 === 1 ? "" : "s"}): replacing the line would drop it, so nothing is written; edit the record by hand`,
        "user_note_continuation"
      );
    const first = out[userAt] as string;
    edits.push({
      at: userAt,
      remove: stop - userAt,
      insert: [`${userLine}${endingOf(first)}`],
      before: out.slice(userAt, stop),
    });
  } else {
    const anchor = lastContent(out, span.heading + 1, span.end);
    const after = anchor === -1 || anchor < span.heading + 1 ? span.heading : anchor;
    edits.push({
      at: after + 1,
      remove: 0,
      insert: [`${userLine}${endingOf(out[after])}`],
      before: [],
    });
  }
  // apply from the bottom so the earlier indexes stay valid, then number the changed lines in the new text
  const ordered = [...edits].sort((a, b) => b.at - a.at);
  for (const e of ordered) out.splice(e.at, e.remove, ...e.insert);
  let shift = 0;
  for (const e of [...edits].sort((a, b) => a.at - b.at)) {
    const line = e.at + shift + 1;
    changes.push({
      line,
      before: e.before.length > 0 ? e.before.join("\n") : null,
      after: e.insert.join("\n"),
    });
    shift += e.insert.length - e.remove;
  }
  const status: ConjectureStatus = request.judgement;
  return {
    lines: out,
    changes: stripEnds(changes),
    expect(copy) {
      const c = copy.conjectures.find(
        (x) => x.id === request.conjecture
      ) as ProgressRecord["conjectures"][number];
      c.status = status;
      c.user = `${request.date}: "${words.words}"`;
      copy.handedOver =
        copy.conjectures.length > 0 &&
        copy.conjectures.every((x) => ["held", "failed", "not done"].includes(x.status));
      return copy;
    },
  };
}

/** A change shows its lines without the `\r` a CRLF file ends them with (it is the line ending, not part of the line). */
const stripEnds = (changes: PlannedChange[]): PlannedChange[] =>
  changes.map((c) => ({
    line: c.line,
    before: c.before === null ? null : c.before.replace(/\r(?=\n|$)/g, ""),
    after: c.after.replace(/\r(?=\n|$)/g, ""),
  }));

// ---- decisions and the go ---------------------------------------------------------------------------------- //

/** Where a new Decided item goes (and the header when the card has none), as an edit of `lines`. */
function addDecided(
  out: string[],
  span: CardSpan,
  block: DecidedBlock | null,
  itemLine: string
): { at: number; remove: number; insert: string[]; before: string[] } {
  if (block) {
    const eol = endingOf(out[block.last]);
    return { at: block.last + 1, remove: 0, insert: [`- ${itemLine}${eol}`], before: [] };
  }
  // no **Decided** yet: before **Results** / **Deviations** when the card has them (the layout's order), else at the end
  let at = -1;
  for (let i = span.heading + 1; i < span.end; i++) {
    const t = (out[i] as string).trim();
    if (t === "**Results**" || t === "**Deviations**") {
      at = i;
      break;
    }
  }
  if (at === -1) {
    const last = lastContent(out, span.heading + 1, span.end);
    at = (last < span.heading + 1 ? span.heading : last) + 1;
  }
  const eol = endingOf(out[Math.max(span.heading, at - 1)]) || endingOf(out[span.heading]);
  return { at, remove: 0, insert: [`**Decided**${eol}`, `- ${itemLine}${eol}`], before: [] };
}

function applyEdit(
  out: string[],
  edit: { at: number; remove: number; insert: string[]; before: string[] }
): PlannedChange[] {
  out.splice(edit.at, edit.remove, ...edit.insert);
  // a change per inserted line; `before` is the replaced line (a replaced line is one line here)
  return edit.insert.map((line, i) => ({
    line: edit.at + i + 1,
    before: i === 0 && edit.before.length > 0 ? (edit.before[0] as string) : null,
    after: line,
  }));
}

const signature = (date: string, words: string | null): string =>
  ` — user, ${date}${words === null ? "" : `: "${words}"`}`;

/** The refusal for an open line whose ending the write cannot place before the signature. */
const openTailRefusal = (
  what: string,
  tail: string,
  fault: "invisible" | "shape" | "signature" = "shape"
): RecordWriteRefusal =>
  refuse(
    "not_allowed",
    fault === "invisible"
      ? `${what} has a control (tab included), bidirectional or zero-width character after \`→ open\` (${JSON.stringify(tail)}): it is not copied into a new line, so nothing is written; edit the record by hand`
      : fault === "signature"
        ? `${what} has a signature (— user, …) inside the note after \`→ open\` (${JSON.stringify(tail)}): the reader would take it for the line's own signature, so it is not copied into a new line and nothing is written; edit the record by hand`
        : `${what} has text after \`→ open\` that is not exactly ONE note in parentheses (with no parentheses inside it) or ONE back-quoted path (${JSON.stringify(tail)}): it cannot be told whether it is a note or part of the item, and it is not dropped or moved silently, so nothing is written; edit the record by hand`,
    "open_tail"
  );

/** The refusal for a text the reader (`waiting.ts`) would take for "not decided": the item would stay on the list. */
function notADecision(what: string, text: string, t: UndecidedTrigger): RecordWriteRefusal {
  const trigger = triggerText(t) || text.trim().slice(0, 20);
  const why =
    t.kind === "word"
      ? `it begins with “${t.word}”`
      : t.kind === "question"
        ? `it ${t.mark === "start" ? "begins" : "ends"} with “?”`
        : "there is nothing in it but punctuation";
  return refuse(
    "invalid",
    `${what} would be read back as “not decided yet” (${why}), so the record's reader would go on listing the item as waiting: say it another way (a sentence that merely has such a word further on is fine); nothing is written`,
    "not_a_decision",
    undefined,
    trigger
  );
}

/** The note an open line carries (the agent wrote it, not the user) would make the written line read as "not decided yet". */
function noteNotADecision(tail: string, t: UndecidedTrigger): RecordWriteRefusal {
  const trigger = triggerText(t) || tail.slice(1, -1).trim() || tail;
  const why =
    t.kind === "word"
      ? `it begins with “${t.word}”`
      : t.kind === "question"
        ? `it ${t.mark === "start" ? "begins" : "ends"} with “?”`
        : "there is nothing in it but punctuation";
  return refuse(
    "invalid",
    `the note ${JSON.stringify(tail)} on the record's open line would be read back as “not decided yet” (${why}), so the item would stay on the list; the workbench does not rewrite a note, so edit the record by hand (change or remove the note); nothing is written`,
    "note_not_a_decision",
    undefined,
    trigger
  );
}

const readsAsOpen = (what: string): RecordWriteRefusal =>
  refuse(
    "invalid",
    `${what} would make the record line read as an open item (the record takes "→ open…" and ": open" as the open marker wherever they stand), so the item would stay on the list: word it without it; nothing is written`,
    "reads_as_open"
  );

/**
 * The decision as it stands before the signature: the user's decision and, when the open line it replaces carried one, that
 * note or back-quoted path after it (`8 (see notes/shift.md)`), so that the reader needs no allowance for text after the
 * signature. A note that would make the line read as undecided or as open is refused.
 */
function withTail(
  decision: string,
  tail: string,
  what: string
): { ok: true; content: string } | RecordWriteRefusal {
  const fault = openTailFault(tail);
  if (fault !== "") return openTailRefusal(what, tail, fault);
  if (tail === "") return { ok: true, content: decision };
  const inner = tail.slice(1, -1).trim();
  if (tail.startsWith("(") && inner === "")
    return refuse(
      "invalid",
      `the note ${JSON.stringify(tail)} on ${what} has nothing between the parentheses: the workbench does not rewrite a note, so edit the record by hand (remove the empty note); nothing is written`,
      "empty_note"
    );
  const noted = undecidedTrigger(inner);
  if (noted) return noteNotADecision(tail, noted);
  if (OPEN_MARKER.test(tail) || OPEN_MARKER.test(`→ ${inner}`))
    return refuse(
      "invalid",
      `the note ${JSON.stringify(tail)} on ${what} would make the record line read as an open item (the record takes "→ open…" and ": open" as the open marker wherever they stand), so the item would stay on the list; the workbench does not rewrite a note, so edit the record by hand; nothing is written`,
      "note_reads_as_open"
    );
  const content = `${decision} ${tail}`;
  const whole = undecidedTrigger(content);
  if (whole) return noteNotADecision(tail, whole);
  return { ok: true, content };
}

/** The line a written decision takes: the old line's indentation and list marker, then the new text (record.ts reads `- `). */
function keepLead(old: string, line: string): { text: string; expected: string } {
  const m = /^(\s*-)(\s+)/.exec(old);
  const lead = m?.[1] ?? "-";
  const gap = m?.[2] ?? " ";
  return { text: `${lead}${gap}${line}`, expected: `${gap.slice(1)}${line}` };
}

/**
 * The line of the record (1-based) that makes the reader take `item` for decided, if there is one: a signed line that
 * corresponds to it, has no open marker, is not the go and has no continuation line (the reader reads a continued line as
 * a note only). Whether the item is out of the list for it is the caller's to confirm with the reader's own list.
 */
function signedDecisionOn(
  decided: ProgressRecord["verifications"][number]["decided"],
  block: DecidedBlock | null,
  item: string
): { line: number; text: string } | null {
  for (const [i, d] of decided.entries()) {
    if (d.open || d.go || (d.continuation && d.continuation.length > 0)) continue;
    if (!correspondsTo(d.text, item)) continue;
    return { line: (block?.items[i]?.index ?? 0) + 1, text: d.text };
  }
  return null;
}

const alreadyDecided = (id: string, found: { line: number; text: string }): RecordWriteRefusal =>
  refuse(
    "not_allowed",
    `${id} already has the user's decision on this item at line ${found.line} of the record (${JSON.stringify(found.text.length > 80 ? `${found.text.slice(0, 80)}…` : found.text)}): a second decision would leave the record saying two things, so nothing is written; to change it edit the record by hand`,
    "already_decided",
    found.line
  );

/**
 * Why the reader would not take `line` for a decision on `item`, in the words of a specific reason; null when it does. The
 * pieces were checked one by one before, so this is the net under them: whatever still fails is named as far as it can be.
 */
function lineProblem(line: string, item: string): RecordWriteRefusal | null {
  if (OPEN_MARKER.test(line))
    return readsAsOpen(
      "the line, as it would stand (the item's own text, the decision or the words),"
    );
  if (correspondsTo(line, item)) return null;
  if (!quotesBalanced(line.split(" — user,")[0] ?? ""))
    return refuse(
      "invalid",
      "the line's quotation marks do not pair up before the signature, so the reader would not find the signature; nothing is written",
      "unbalanced_quotes"
    );
  return refuse(
    "self_check_failed",
    "the line would not be read as a decision on this item (its text, the decision or the words have a shape the reader does not take)"
  );
}

function planDecide(
  lines: string[],
  record: ProgressRecord,
  round: ProposalRound | null,
  request: Extract<RecordWriteRequest, { kind: "decide" }>
): Outcome | RecordWriteRefusal {
  const verification = record.verifications.find((v) => v.id === request.verification);
  if (!verification)
    return refuse("not_found", `the record has no Verification ${request.verification}`);
  if (verification.status === "done" || verification.status === "dropped")
    return refuse(
      "not_allowed",
      `${request.verification} is ${verification.status}: nothing waits on the user there`
    );
  const checked = checkWriteText(request.decision);
  if (!checked.ok)
    return refuse(
      "invalid",
      checked.reason === "empty"
        ? "the decision is empty"
        : `the decision is not written: ${checked.why}`,
      checked.reason === "empty" ? undefined : checked.reason
    );
  const decision = checked.text;
  if (decision.length > WRITE_TEXT_MAX)
    return refuse("invalid", `the decision is longer than ${WRITE_TEXT_MAX} characters`);
  if (!quotesBalanced(decision))
    return refuse(
      "invalid",
      `the decision ${JSON.stringify(decision)} has quotation marks that do not pair up (an odd number of ", or “ and ” in different numbers): the reader takes a signature inside an open quotation for no signature, so the item would stay on the list; close them or leave them out; nothing is written`,
      "unbalanced_quotes"
    );
  const undecided = undecidedTrigger(decision);
  if (undecided)
    return notADecision(`the decision ${JSON.stringify(decision)}`, decision, undecided);
  // a decision that holds `: open` or `→ open` makes the line read as an open item whatever follows: it is a decision, but it
  // cannot be written in this place; it is not "undecided", and it says so
  if (OPEN_MARKER.test(decision) || OPEN_MARKER.test(`→ ${decision}`))
    return readsAsOpen(`the decision ${JSON.stringify(decision)}`);
  const words = wordsOf(request.words, false);
  if (!words.ok) return words;
  if (words.words !== null && OPEN_MARKER.test(words.words)) return readsAsOpen("the user's words");
  const span = spanOf(lines, request.verification);
  if (!span) return refuse("not_found", `the record has no heading for ${request.verification}`);
  const block = decidedBlock(lines, span);
  const out = [...lines];
  const sign = signature(request.date, words.words);
  const f = request.field;
  let edit: { at: number; remove: number; insert: string[]; before: string[] };
  let expectedText: string;
  let replacing: number | null = null;
  const fromCard = /^(for_user)\.(\d+)$/.exec(f) ?? /^(needs)\.(\d+)\.text$/.exec(f);
  const fromRecord = /^progress\.decided\.(\d+)$/.exec(f);
  if (fromCard) {
    if (round === null) return refuse("not_allowed", "the round's proposal cannot be read");
    const card = round.cards.find((c) => c.id === request.verification);
    if (!card) return refuse("not_found", `the proposal has no card ${request.verification}`);
    const index = Number(fromCard[2]);
    let text: unknown;
    if (fromCard[1] === "for_user") {
      text = Array.isArray(card.for_user) ? (card.for_user as unknown[])[index] : undefined;
    } else {
      const need = Array.isArray(card.needs)
        ? (card.needs as { text?: unknown; met?: unknown }[])[index]
        : undefined;
      if (need && need.met !== false)
        return refuse("not_allowed", "that Need is met: it does not wait on the user");
      text = need?.text;
    }
    if (typeof text !== "string")
      return refuse("not_found", `${request.verification} has no item ${f}`);
    if (exactText(text) !== exactText(request.item))
      return refuse(
        "item_changed",
        "the item is not what you were shown: the proposal changed; read it again"
      );
    const own = text.replace(/\s+/g, " ").trim();
    // the item is out of the reader's list because a signed line decides it: a second decision is refused, whichever side it
    // comes from. Only when the reader's list really lacks the item: a line that does not move it out (it has a continuation,
    // a longer nested item takes the line) is no decision as far as the page is concerned, and the write goes on
    const listed = waitingItems(round, record).some(
      (i) => i.type === "decision" && i.verification === request.verification && i.field === f
    );
    if (!listed) {
      const prior = signedDecisionOn(verification.decided, block, text);
      if (prior) return alreadyDecided(request.verification, prior);
    }
    // the same item already has an open line in the record (the agent's `[✗ ]<item> → open`): that line is where the decision
    // goes, in place; a second line elsewhere would leave the open one standing. The line as written first, then without its mark
    const openParts = verification.decided.map((d) =>
      d.open && !isOpenGoText(d.text) ? parseOpenLine(d.text) : null
    );
    const keyOwn = exactText(own);
    const byRaw = openParts.flatMap((parts, i) =>
      parts !== null && exactText(`${parts.cross}${parts.prefix}`) === keyOwn ? [i] : []
    );
    const twins =
      byRaw.length > 0
        ? byRaw
        : openParts.flatMap((parts, i) =>
            parts !== null && exactText(parts.prefix) === keyOwn ? [i] : []
          );
    if (twins.length > 1)
      return refuse(
        "not_allowed",
        `the record has this item's open line ${twins.length} times, so it is not clear which one the decision replaces: decide it from one of the record's lines, or edit the record by hand`,
        "open_twice"
      );
    const twin = twins[0];
    if (twin !== undefined) {
      const item = verification.decided[
        twin
      ] as ProgressRecord["verifications"][number]["decided"][number];
      const at = block?.items[twin];
      if (!at) return refuse("not_found", "the open line of this item cannot be located");
      if (item.continuation && item.continuation.length > 0)
        return refuse(
          "not_allowed",
          "this item's open line has continuation lines, which are not read: edit the record by hand",
          "open_continuation"
        );
      const parts = parseOpenLine(item.text) as NonNullable<ReturnType<typeof parseOpenLine>>;
      const kept2 = withTail(decision, parts.tail, "this item's open line");
      if (!kept2.ok) return kept2;
      const line = `${parts.cross}${splitCross(own).rest} → ${kept2.content}${sign}`;
      const bad = lineProblem(line, text);
      if (bad) return bad;
      const old = out[at.index] as string;
      const kept = keepLead(old, line);
      expectedText = kept.expected;
      edit = { at: at.index, remove: 1, insert: [`${kept.text}${endingOf(old)}`], before: [old] };
      replacing = twin;
    } else {
      const line = `${own} → ${decision}${sign}`;
      const bad = lineProblem(line, text);
      if (bad) return bad;
      expectedText = line;
      edit = addDecided(out, span, block, line);
    }
  } else if (fromRecord) {
    const index = Number(fromRecord[1]);
    const item = verification.decided[index];
    const at = block?.items[index];
    if (!item || !at)
      return refuse("not_found", `${request.verification} has no Decided item ${index}`);
    if (!item.open)
      return refuse(
        "not_allowed",
        "that line of the record is not an open item (the list of what waits on the user does not have it)"
      );
    if (exactText(item.text) !== exactText(request.item))
      return refuse(
        "item_changed",
        "the line is not what you were shown: the record changed; read it again"
      );
    if (item.continuation && item.continuation.length > 0)
      return refuse(
        "not_allowed",
        "that line has continuation lines, which are not read: edit the record by hand",
        "open_continuation"
      );
    // `go → open` is the go only of a costly Verification; a cheap one needs no go, so there it is an item like any other.
    // The reader takes any open line that begins with `go` and a separator for the go's own line (ticket 12's rule). Written
    // as a decision such a line stops being that line, the go would be listed anew and the decision would answer nothing the
    // line asked: the line is for a hand edit
    if (
      OPEN_GO_LIKE.test(item.text) &&
      round?.cards.find((c) => c.id === request.verification)?.cost !== "cheap"
    )
      return refuse(
        "not_allowed",
        "this line begins with `go` and a separator, so the record's reader takes it for the request for the go; written as a decision it would stop being that line and the go would be listed again, so the workbench does not rewrite it: edit the record by hand (for example make it an ordinary item or delete it). Giving the go does not change this line",
        "open_go"
      );
    const parts = parseOpenLine(item.text);
    const prefix = parts?.prefix ?? "";
    if (prefix === "")
      return refuse(
        "not_allowed",
        "that open line says nothing before its marker, so there is no item to decide"
      );
    const tail = parts?.tail ?? "";
    const kept2 = withTail(decision, tail, "that open line");
    if (!kept2.ok) return kept2;
    const line = `${parts?.cross ?? ""}${prefix} → ${kept2.content}${sign}`;
    const bad = lineProblem(line, prefix);
    if (bad) return bad;
    const old = out[at.index] as string;
    const kept = keepLead(old, line);
    expectedText = kept.expected;
    edit = { at: at.index, remove: 1, insert: [`${kept.text}${endingOf(old)}`], before: [old] };
    replacing = index;
  } else {
    return refuse(
      "invalid",
      `${JSON.stringify(f)} is not a field of an item that waits on the user`
    );
  }
  const changes = applyEdit(out, edit);
  return {
    lines: out,
    changes: stripEnds(changes),
    replacedOpen: replacing,
    expect(copy) {
      const v = copy.verifications.find(
        (x) => x.id === request.verification
      ) as ProgressRecord["verifications"][number];
      const decided = { text: expectedText, open: false, go: false };
      if (replacing !== null) v.decided[replacing] = decided;
      else v.decided.push(decided);
      return copy;
    },
  };
}

function planGo(
  lines: string[],
  record: ProgressRecord,
  round: ProposalRound | null,
  request: Extract<RecordWriteRequest, { kind: "go" }>
): Outcome | RecordWriteRefusal {
  const verification = record.verifications.find((v) => v.id === request.verification);
  if (!verification)
    return refuse("not_found", `the record has no Verification ${request.verification}`);
  if (round === null) return refuse("not_allowed", "the round's proposal cannot be read");
  const card = round.cards.find((c) => c.id === request.verification);
  if (card?.kind !== "verification")
    return refuse("not_found", `the proposal has no Verification ${request.verification}`);
  if (card.cost !== "costly")
    return refuse(
      "not_allowed",
      `${request.verification} is not costly: a cheap Verification needs no go`
    );
  if (!["not started", "in progress", "waiting"].includes(verification.status))
    return refuse(
      "not_allowed",
      `${request.verification} is ${verification.status}: it commits no more resources`
    );
  if (verification.decided.some((d) => d.go && !(d.continuation && d.continuation.length > 0)))
    return refuse("already_given", `${request.verification} already has its go in the record`);
  const words = wordsOf(request.words, false);
  if (!words.ok) return words;
  if (words.words !== null && OPEN_MARKER.test(words.words)) return readsAsOpen("the user's words");
  const span = spanOf(lines, request.verification);
  if (!span) return refuse("not_found", `the record has no heading for ${request.verification}`);
  const block = decidedBlock(lines, span);
  const out = [...lines];
  const line = `go${signature(request.date, words.words)}`;
  let goLine = line;
  let goText = line;
  // `go → open` written by the agent is that very go: it becomes the go in place
  const openGos = verification.decided.flatMap((d, i) =>
    d.open && isOpenGoText(d.text) ? [i] : []
  );
  // the same request for the go written twice: it is not clear which line is the one the go replaces, and the other would stay
  if (openGos.length > 1)
    return refuse(
      "not_allowed",
      `the record has the go's open line (\`go → open\`) ${openGos.length} times, so it is not clear which one the go replaces and the other would stay: nothing is written; edit the record by hand`,
      "open_twice"
    );
  const openGo = openGos[0] ?? -1;
  let edit: { at: number; remove: number; insert: string[]; before: string[] };
  let replacing: number | null = null;
  if (openGo !== -1) {
    const item = verification.decided[
      openGo
    ] as ProgressRecord["verifications"][number]["decided"][number];
    const at = block?.items[openGo];
    if (!at) return refuse("not_found", "the open go line cannot be located");
    if (item.continuation && item.continuation.length > 0)
      return refuse(
        "not_allowed",
        "the open go line has continuation lines, which are not read: edit the record by hand"
      );
    const tail = parseOpenLine(item.text)?.tail ?? "";
    const fault = openTailFault(tail);
    if (fault !== "") return openTailRefusal("the open go line", tail, fault);
    goLine = tail === "" ? line : `${line} ${tail}`;
    const old = out[at.index] as string;
    const kept = keepLead(old, goLine);
    goText = kept.expected;
    edit = { at: at.index, remove: 1, insert: [`${kept.text}${endingOf(old)}`], before: [old] };
    replacing = openGo;
  } else {
    edit = addDecided(out, span, block, line);
  }
  const changes = applyEdit(out, edit);
  return {
    lines: out,
    changes: stripEnds(changes),
    expect(copy) {
      const v = copy.verifications.find(
        (x) => x.id === request.verification
      ) as ProgressRecord["verifications"][number];
      const decided = { text: goText, open: false, go: true };
      if (replacing !== null) v.decided[replacing] = decided;
      else v.decided.push(decided);
      return copy;
    },
  };
}

// ---- the list of what waits on the user, before and after ------------------------------------------------ //

const keyOf = (item: WaitingItem): string => {
  if (item.type === "judgement") return `j:${item.conjecture}`;
  const field = "field" in item && item.field ? item.field : "";
  const text = item.type === "decision" || item.type === "go_check" ? item.text : "";
  return `${item.type}:${item.verification}:${field}:${text}`;
};

/**
 * The same `waitingItems` function the page and the go dialog use, before and after: the targeted items are gone, every other
 * item is still there (a note `maybeDecided` may appear or go: it only shows, it moves nothing).
 */
function checkWaiting(
  round: ProposalRound,
  before: ProgressRecord,
  after: ProgressRecord,
  request: Extract<RecordWriteRequest, { kind: "decide" | "go" }>,
  replacedOpen: number | null
): { ok: true; alsoDecided: number } | RecordWriteRefusal {
  const was = waitingItems(round, before);
  const now = waitingItems(round, after);
  const nowKeys = new Set(now.map(keyOf));
  const wasKeys = new Set(was.map(keyOf));
  const gone = was.filter((item) => !nowKeys.has(keyOf(item)));
  const appeared = now.filter((item) => !wasKeys.has(keyOf(item)));
  const mine = (i: WaitingItem): boolean =>
    i.type !== "judgement" && i.verification === request.verification;
  if (request.kind === "go") {
    const isGo = (i: WaitingItem): boolean => i.type === "go" && mine(i);
    const isOpenGo = (i: WaitingItem): boolean =>
      i.type === "decision" && mine(i) && isOpenGoText(i.text);
    if (
      now.some(isGo) ||
      gone.some((i) => !isGo(i) && !isOpenGo(i)) ||
      appeared.some((i) => i.type !== "go_check")
    )
      return refuse(
        "self_check_failed",
        "the go line would not give the go, or would change something else that waits on the user"
      );
    return { ok: true, alsoDecided: 0 };
  }
  if (!was.some((i) => i.type === "decision" && mine(i) && i.field === request.field))
    return refuse(
      "not_allowed",
      "that item is not waiting on the user now (it may have been decided already)"
    );
  const targets = gone.filter(
    (i): i is Extract<WaitingItem, { type: "decision" }> => i.type === "decision" && mine(i)
  );
  // A card item: every item that goes out has the chosen item's own text (equal texts are decided together, which the reader
  // does for the same reason: they are one question asked twice). An open record line: it goes out, and so does the Need or
  // for_user item whose text the new line repeats letter for letter, because the agent writes `<the Need> → open` to track
  // that very Need (waiting.ts lists the line and the item separately, a duplicate being the safe direction). The plan SAYS so
  // (`alsoDecided`, shown on the page and on the card); it never takes out an item of another text, and never two cards' items.
  const replacedField = replacedOpen === null ? null : `progress.decided.${replacedOpen}`;
  const sameItem = request.field.startsWith("progress.decided.")
    ? targets.some((i) => i.field === request.field)
    : targets.some((i) => i.field === request.field) &&
      targets.every(
        (i) =>
          exactText(i.text) === exactText(request.item) ||
          (replacedField !== null && i.field === replacedField)
      );
  if (!sameItem || targets.length !== gone.length || appeared.length > 0)
    return refuse(
      "self_check_failed",
      "the line would not take exactly this item out of the list of what waits on the user (it would take another with it, or none); nothing is written"
    );
  return { ok: true, alsoDecided: targets.length - 1 };
}

/**
 * The items of one Verification that wait on the user, for the go dialog: what is still undecided (the decisions only). The
 * go's own request, EXACTLY `go → open`, is not one of them (the go replaces it in place). An open line that merely begins with
 * `go` and a separator (`go: which cluster → open`) stays: the go does not touch it, so it is still undecided afterwards.
 */
export function undecidedOf(
  items: readonly WaitingItem[],
  verification: string
): Extract<WaitingItem, { type: "decision" }>[] {
  return items.filter(
    (i): i is Extract<WaitingItem, { type: "decision" }> =>
      i.type === "decision" && i.verification === verification && !isOpenGoText(i.text)
  );
}
