/**
 * The progress record of one round (`proposals/<name>/round-N.progress.md`), read as upstream's `progress-format.md` lays
 * it out (sci-skills-alignment ticket 12; the bundled `progress.mjs` is the authority and its `check` is run beside this
 * read, see the server's `research-routes.ts`). This parser takes the STRUCTURE the page needs: the title, the three
 * sections, every `### V<n> · status` / `### C<n> · status` card with a status word upstream knows, in its own section
 * and once. A record that fails any of these is `bad_format` and is not parsed at all: no card is guessed. What a card
 * must carry beyond its heading (`**on**` for a waiting Verification, ...) is NOT a parse condition: a missing field reads
 * as absent here and `progress.mjs check` names it.
 *
 * It is written after upstream's `parseRecord`, `field`, `listField` and the structural rules of `checkRecord`, and kept
 * from drifting by `tests/research-record-parity.test.ts`: that test runs the bundled script over upstream's own sample
 * record, the layout example of `progress-format.md` and 25-odd odd variants, and compares every card and field. A change
 * to upstream's parsing shows up there as a red case, at the next sync of `sci-skills/`.
 *
 * Two readings are ours, taken from `progress-format.md`'s words on **Decided**: an item that carries an open marker
 * (`→ open`, also `->`, `⇒`, `=`, `:` before the word, any case, text after it) is not yet decided, and the go is the item
 * `go — user, <date>…` (lower case `go`, a dash, `user` and a date): a decision whose words only begin with "Go", or a
 * `go — user` without a date, is not the go. The lines that follow a **Decided** item (indented continuation) are kept on
 * the item as `continuation`, unparsed; upstream's `listField` drops them, and the items themselves are the same as its.
 * Nothing is written: this is a reader.
 */
import { createHash } from "node:crypto";
import {
  CONJECTURE_STATUSES,
  type ConjectureProgress,
  type ConjectureStatus,
  JUDGED_STATUSES,
  type ProgressRecord,
  REFUTING_CONDITIONS,
  VERIFICATION_STATUSES,
  type VerificationProgress,
  type VerificationStatus,
} from "@argelanderspace/contracts";

/** The content fingerprint of a record file's bytes: what a writer sends back to say "I wrote this against what I read". */
export const recordFingerprint = (bytes: Uint8Array): string =>
  `sha256:${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}`;

const TITLE = /^# Progress · .+ · round \d+$/;
const CARD_HEADING = /^### (\S+) · (.*)$/;
const SECTIONS = ["## Verifications", "## Conjectures", "## Log"] as const;
/**
 * An item that is not decided: `→ open` anywhere in it, also `-> open`, in any case, followed by a full stop, a
 * parenthesis (`→ open (asked 2026-11-21)`) or more text. A mark that is not recognised would read as "decided" and hide an
 * item from the user, so the reading is wide: `→ open-ended` is the only word that is not the marker.
 */
const OPEN_ITEM = /(?:→|->|⇒|=>|=|:|：)\s*open(?![\p{L}\p{N}_-])/iu;
/** The go as upstream writes it: `go — user, <date>…`; a go without a date is a decision like any other. */
const GO_ITEM = /^go\s+—\s+user,\s*\d{4}-\d{2}-\d{2}/;

const normalize = (text: string): string => text.replace(/\s+/g, " ").trim();

/** `**<label>**: …` up to the next blank line or the next line starting with `**` (upstream `field`); null when absent. */
function field(body: readonly string[], label: string): string | null {
  const prefix = `**${label}**:`;
  const start = body.findIndex((line) => line.trim().startsWith(prefix));
  if (start === -1) return null;
  const parts = [(body[start] as string).trim().slice(prefix.length)];
  for (const line of body.slice(start + 1)) {
    if (line.trim() === "" || line.trim().startsWith("**")) break;
    parts.push(line);
  }
  return normalize(parts.join(" "));
}

/** The `- ` lines of a bold-only list field (`**Decided**`, `**Results**`) up to the next bold line (upstream `listField`). */
function listField(body: readonly string[], label: string): string[] {
  const start = body.findIndex((line) => line.trim() === `**${label}**`);
  if (start === -1) return [];
  const items: string[] = [];
  for (const line of body.slice(start + 1)) {
    if (line.trim().startsWith("**")) break;
    if (line.trim().startsWith("- ")) items.push(line.trim().slice(2));
  }
  return items;
}

/**
 * The items of **Decided** with the lines that follow each (upstream's `listField` drops them, and so do the other list
 * fields here; this one keeps them apart so that the waiting list does not read a line whose end it has not seen).
 * The items themselves are exactly `listField`'s.
 */
function decidedItems(body: readonly string[]): { text: string; continuation: string[] }[] {
  const start = body.findIndex((line) => line.trim() === "**Decided**");
  if (start === -1) return [];
  const items: { text: string; continuation: string[] }[] = [];
  for (const line of body.slice(start + 1)) {
    const t = line.trim();
    if (t.startsWith("**")) break;
    if (t.startsWith("- ")) items.push({ text: t.slice(2), continuation: [] });
    else if (t !== "" && items.length > 0)
      (items[items.length - 1] as { continuation: string[] }).continuation.push(t);
  }
  return items;
}

/** `**from round k**: …` (written by `init` for a Conjecture carried over from round k). */
function carriedOver(body: readonly string[]): { round: number; text: string } | null {
  for (const line of body) {
    const m = line.trim().match(/^\*\*from round (\d+)\*\*:(.*)$/);
    if (m) return { round: Number(m[1]), text: normalize(m[2] as string) };
  }
  return null;
}

interface RawCard {
  heading: string;
  id: string | null;
  status: string | null;
  section: string | null;
  line: number;
  body: string[];
}

export type ParsedRecord = { ok: true; record: ProgressRecord } | { ok: false; messages: string[] };

/** Read a record's text. */
export function parseProgressRecord(text: string): ParsedRecord {
  const lines = text.split("\n");
  const title = lines.find((l) => l.trim() !== "") ?? "";
  const sections: string[] = [];
  const cards: RawCard[] = [];
  const log: string[] = [];
  let section: string | null = null;
  let card: RawCard | null = null;
  for (const [i, line] of lines.entries()) {
    if (line.startsWith("## ")) {
      section = line.trim();
      sections.push(section);
      card = null;
    } else if (line.startsWith("### ")) {
      const m = line.trim().match(CARD_HEADING);
      card = {
        heading: line.trim(),
        id: m?.[1] ?? null,
        status: m ? (m[2] as string).trim() : null,
        section,
        line: i + 1,
        body: [],
      };
      cards.push(card);
    } else if (section === "## Log") {
      if (line.trim() !== "") log.push(line.trim());
    } else if (card) {
      card.body.push(line);
    }
  }

  const problems: string[] = [];
  if (!TITLE.test(title.trim())) problems.push('first line is not "# Progress · <name> · round N"');
  for (const s of SECTIONS) if (!sections.includes(s)) problems.push(`no "${s}" section`);
  for (const s of sections)
    if (!(SECTIONS as readonly string[]).includes(s)) problems.push(`unknown section "${s}"`);
  const seen = new Set<string>();
  for (const c of cards) {
    const where = `line ${c.line}`;
    if (!c.id) {
      problems.push(
        `${where}: heading ${JSON.stringify(c.heading)} is not "### <V<n>|C<n>> · <status>"`
      );
      continue;
    }
    if (seen.has(c.id)) problems.push(`${where}: ${c.id} appears twice`);
    seen.add(c.id);
    const isV = /^V\d+$/.test(c.id);
    const isC = /^C\d+$/.test(c.id);
    if (!isV && !isC) {
      problems.push(`${where}: ${JSON.stringify(c.id)} is neither V<n> nor C<n>`);
      continue;
    }
    if (isV && c.section !== "## Verifications")
      problems.push(`${where}: ${c.id} is outside "## Verifications"`);
    if (isC && c.section !== "## Conjectures")
      problems.push(`${where}: ${c.id} is outside "## Conjectures"`);
    const statuses: readonly string[] = isV ? VERIFICATION_STATUSES : CONJECTURE_STATUSES;
    if (!statuses.includes(c.status ?? "")) {
      problems.push(
        `${where}: ${c.id} has status ${JSON.stringify(c.status)}, not one of ${statuses.join(", ")}`
      );
    }
  }
  if (problems.length > 0) return { ok: false, messages: problems };

  const verifications: VerificationProgress[] = [];
  const conjectures: ConjectureProgress[] = [];
  for (const c of cards) {
    const id = c.id as string;
    if (/^V\d+$/.test(id)) {
      verifications.push({
        id,
        status: c.status as VerificationStatus,
        on: field(c.body, "on"),
        design: field(c.body, "design"),
        decided: decidedItems(c.body).map(({ text, continuation }) => ({
          text,
          open: OPEN_ITEM.test(text),
          go: GO_ITEM.test(text),
          ...(continuation.length > 0 ? { continuation } : {}),
        })),
        results: listField(c.body, "Results"),
        deviations: listField(c.body, "Deviations"),
      });
    } else {
      const result = field(c.body, "Result");
      const refuting = REFUTING_CONDITIONS.find((r) =>
        new RegExp(`refuting condition:\\s*${r}\\b`).test(result ?? "")
      );
      conjectures.push({
        id,
        status: c.status as ConjectureStatus,
        fingerprint: field(c.body, "claim + criterion"),
        result,
        refuting: refuting ?? null,
        user: field(c.body, "User"),
        fromRound: carriedOver(c.body),
      });
    }
  }
  const byNumber = (a: { id: string }, b: { id: string }) =>
    Number(a.id.slice(1)) - Number(b.id.slice(1));
  verifications.sort(byNumber);
  conjectures.sort(byNumber);
  const judged: readonly string[] = JUDGED_STATUSES;
  return {
    ok: true,
    record: {
      title: title.trim(),
      verifications,
      conjectures,
      log,
      handedOver: conjectures.length > 0 && conjectures.every((c) => judged.includes(c.status)),
    },
  };
}
