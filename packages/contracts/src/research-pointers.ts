/**
 * The project paths a proposal or its progress record points at (sci-skills-alignment ticket 12). A pointer is a token in
 * backticks that looks like a path (`sims/r1-v1-t1/status.json`): the page offers to open it, and the server opens a file
 * outside `proposals/` ONLY when a round it re-reads names it this way. One definition, so what the page offers and what the
 * server accepts cannot differ. Pure.
 */
import type { ProgressRecord, ProposalRound } from "./research.js";

/** A backticked token that is a path: a `/` or a file extension, no space, not a `Key:card` name and not a URL. */
export function looksLikePath(token: string): boolean {
  if (/\s/.test(token) || /^[a-z][a-z0-9+.-]*:\/\//i.test(token)) return false;
  if (/^[^/\s]+:[^/\s]/.test(token)) return false;
  return token.includes("/") || /\.[A-Za-z0-9]{1,8}$/.test(token);
}

export type PointerPiece = { text: string } | { path: string };

/** A pointer or result line split into text and the project paths inside its backticks. */
export function pointerPieces(text: string): PointerPiece[] {
  const out: PointerPiece[] = [];
  let rest = text;
  for (const match of text.matchAll(/`([^`]+)`/g)) {
    const token = match[1] as string;
    const at = rest.indexOf(match[0]);
    if (!looksLikePath(token)) continue;
    if (at > 0) out.push({ text: rest.slice(0, at) });
    out.push({ path: token });
    rest = rest.slice(at + match[0].length);
  }
  if (rest) out.push({ text: rest });
  return out;
}

/** The path as the file route normalizes it: forward slashes, no empty or `.` parts. */
export function normalizePointerPath(path: string): string {
  return path
    .replaceAll("\\", "/")
    .split("/")
    .filter((part) => part !== "" && part !== ".")
    .join("/");
}

const pathsIn = (text: string): string[] =>
  pointerPieces(text).flatMap((piece) =>
    "path" in piece ? [normalizePointerPath(piece.path)] : []
  );

const stringsOf = (value: unknown, depth = 0): string[] => {
  if (typeof value === "string") return [value];
  if (depth > 3 || value === null || typeof value !== "object") return [];
  return Object.values(value).flatMap((v) => stringsOf(v, depth + 1));
};

/** Every path the round's cards and goal and the record's fields and Log name. */
export function pointerPaths(
  round: ProposalRound | null | undefined,
  record: ProgressRecord | null | undefined
): Set<string> {
  const texts: string[] = [];
  if (round) {
    texts.push(...stringsOf(round.goal));
    for (const card of round.cards) texts.push(...stringsOf(card));
  }
  if (record) {
    for (const v of record.verifications)
      texts.push(
        v.on ?? "",
        v.design ?? "",
        ...v.decided.map((d) => d.text),
        ...v.results,
        ...v.deviations
      );
    for (const c of record.conjectures)
      texts.push(c.result ?? "", c.user ?? "", c.fromRound?.text ?? "");
    texts.push(...record.log);
  }
  return new Set(texts.flatMap(pathsIn).filter((p) => p !== ""));
}

// ---- library references in a text --------------------------------------------------------------------------------- //

/** A backticked `<paper key>:<card id>` in a text: the upstream key rule, a colon, a card id; never a URL or a path. */
const LIBRARY_REF = /^[A-Za-z0-9][A-Za-z0-9._-]*:[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The library references (`Gieles2021:A_setup`) in the backticks of a text. */
export function libraryRefsIn(text: string): string[] {
  return [...text.matchAll(/`([^`]+)`/g)]
    .map((m) => m[1] as string)
    .filter((token) => LIBRARY_REF.test(token));
}

/** Every library reference a round's goal and cards write in backticks (a `library` card's own id is not one: it is the card). */
export function libraryRefs(round: ProposalRound): string[] {
  const texts = [...stringsOf(round.goal), ...round.cards.flatMap((card) => stringsOf(card))];
  return [...new Set(texts.flatMap(libraryRefsIn))];
}
