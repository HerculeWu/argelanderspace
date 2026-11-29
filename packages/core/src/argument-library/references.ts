/**
 * How many places cite a member of the Argument Library (sci-skills-alignment ticket 08; contracts「与 sci-skills 对齐」
 * 第一款 on dangling references): a pure counter over the parsed files, and a reader that gathers the Project's files.
 * Used before the library's members, a paper's re-reading or a Work merge can make a reference dangle (tickets 05, 07 and
 * this one's `remove_member`), so the user is told how many references will stop resolving.
 *
 * What counts as a citation (the forms sci-skills writes, `research-proposal/proposal-output.md` and
 * `build-paper-argument/argument-output.md`):
 * - a PROPOSAL round file (`proposals/<name>/round-N.json`): each card of kind `library` whose `id` names the target, and
 *   each backticked `<key>:<card id>` in any text of the file;
 * - a PAPER argument file (`papers/<paper>/argument.json`): each Ground whose `source` names the target, each entry of an
 *   argument's `sources` that names it, and each backticked `<key>:<card id>` in any text of the file.
 *
 * A target is a key (every card of that member: any name beginning `<key>:`) or one card (`<key>:<card id>` exactly). Names
 * are compared as plain strings, so a key with `&`, `+` or a non-ASCII letter is matched like any other (no pattern is
 * built from a key). A name counts once per place it stands: the same card named in two Grounds is two.
 *
 * A file that cannot be read, is not JSON, does not have the shape of its kind or has a version this build does not know
 * has an UNKNOWN count (`count: null` with the reason) and is never taken for zero; the total keeps `known` and `unknown`
 * apart so the real number is "at least `known`".
 */
import { type Dirent, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { ReferenceCount, ReferenceFile } from "@argelanderspace/contracts";
import { readRegularFile } from "../regular-file.js";

/**
 * The most a proposal round or a Paper's argument file may weigh to be counted: 32 MB, far above any real `round-N.json`
 * or `argument.json`. A bigger file is not read; it is `unknown` (problem `too_large`), never zero. Counting runs
 * synchronously on every card and click, so one huge file must not be read whole into memory.
 */
export const REFERENCE_FILE_MAX_BYTES = 32 * 1024 * 1024;

export interface ReferenceTarget {
  key: string;
  /** The card id inside the member (without the key); absent: every card of the member. */
  card?: string;
}

/** Parse the text a user or tool gives: `<key>` or `<key>:<card id>` (the first `:` splits; a key never contains one). */
export function parseReferenceTarget(text: string): ReferenceTarget | null {
  if (text === "") return null;
  const at = text.indexOf(":");
  if (at === -1) return { key: text };
  const key = text.slice(0, at);
  const card = text.slice(at + 1);
  return key === "" || card === "" ? null : { key, card };
}

/** Whether a name (`<paper>:<card>`) is the target. */
export function namesTarget(name: string, target: ReferenceTarget): boolean {
  const prefix = `${target.key}:`;
  if (!name.startsWith(prefix)) return false;
  return target.card === undefined || name === `${prefix}${target.card}`;
}

/**
 * The backticked card names of the two upstream scripts: a proposal's `CARD_REF` (`research-proposal/scripts/proposal.mjs`)
 * and a Paper's `LIBRARY_REF` (`build-paper-argument/scripts/paper-argument.mjs`). Same shape as theirs — no whitespace
 * inside the backticks, a name that starts like a URL (`//`) is not a card, the Paper pattern also refuses a leading `/` —
 * except that the key part is any run of characters other than whitespace, backtick and `:` (theirs is
 * `[A-Za-z0-9._-]+`), so a key with `&`, `+` or a non-ASCII letter, which this workbench keeps, is counted too. The
 * closing backtick is looked at, not consumed: a name the upstream pattern does not take (a key with `ö`) followed
 * directly by one it does (`` `röser2019:x`Smith2021:e-main` ``) must not eat the second one's opening backtick, so no
 * text counts fewer here than upstream counts.
 */
const CARD_REF = /`([^`\s:]+):([^`\s]+)(?=`)/g;
const LIBRARY_REF = /`([^`\s:]+):([^`\s/][^`\s]*)(?=`)/g;

/** Every backticked card name (`<key>:<card id>`) of a text. */
function* backtickedNames(text: string, pattern: RegExp): Generator<string> {
  for (const match of text.matchAll(pattern)) {
    const [, key, id] = match as unknown as [string, string, string];
    if (id.startsWith("//")) continue;
    yield `${key}:${id}`;
  }
}

/** Every string of a JSON value, with the path-free walk the backtick scan needs. */
function* strings(
  value: unknown,
  skip?: (owner: Record<string, unknown>, key: string) => boolean
): Generator<string> {
  if (typeof value === "string") yield value;
  else if (Array.isArray(value)) for (const item of value) yield* strings(item, skip);
  else if (typeof value === "object" && value !== null) {
    const owner = value as Record<string, unknown>;
    for (const [key, item] of Object.entries(owner)) {
      if (skip?.(owner, key)) continue;
      yield* strings(item, skip);
    }
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export type CountProblem = NonNullable<ReferenceFile["problem"]>;

/** The shape check of a proposal round file: an object with a `cards` array, version 1 or absent. */
export function proposalShape(value: unknown): CountProblem | null {
  if (!isObject(value) || !Array.isArray(value.cards)) return "bad_shape";
  if (value.version !== undefined && value.version !== 1) return "unknown_version";
  return null;
}

/** The shape check of a Paper's argument file: an object with an `arguments` array, version 1 or absent. */
export function paperShape(value: unknown): CountProblem | null {
  if (!isObject(value) || !Array.isArray(value.arguments)) return "bad_shape";
  if (value.version !== undefined && value.version !== 1) return "unknown_version";
  return null;
}

/** Every card name a parsed `round-N.json` cites (its shape already checked), one entry per place. */
export function* namesInProposal(round: unknown): Generator<string> {
  const root = round as { cards: unknown[] };
  for (const card of root.cards) {
    if (isObject(card) && card.kind === "library" && typeof card.id === "string") yield card.id;
  }
  // a library card's own `id` is yielded above; everything else is text
  const isLibraryId = (owner: Record<string, unknown>, key: string) =>
    key === "id" && owner.kind === "library";
  for (const text of strings(round, isLibraryId)) yield* backtickedNames(text, CARD_REF);
}

/** Every card name a parsed Paper `argument.json` cites (its shape already checked), one entry per place. */
export function* namesInPaperArgument(argument: unknown): Generator<string> {
  const root = argument as { arguments: unknown[] };
  for (const card of root.arguments) {
    if (!isObject(card)) continue;
    if (Array.isArray(card.grounds))
      for (const ground of card.grounds) {
        if (isObject(ground) && typeof ground.source === "string") yield ground.source.trim();
      }
    if (Array.isArray(card.sources))
      for (const source of card.sources) if (typeof source === "string") yield source.trim();
  }
  // a Ground's bare `source` and the `sources` list are yielded above: only the backticked forms are left in text
  for (const text of strings(argument)) yield* backtickedNames(text, LIBRARY_REF);
}

function countNames(names: Iterable<string>, target: ReferenceTarget): number {
  let count = 0;
  for (const name of names) if (namesTarget(name, target)) count += 1;
  return count;
}

/** Citations of the target in a parsed `round-N.json` (its shape already checked). */
export function countInProposal(round: unknown, target: ReferenceTarget): number {
  return countNames(namesInProposal(round), target);
}

/** Citations of the target in a parsed Paper `argument.json` (its shape already checked). */
export function countInPaperArgument(argument: unknown, target: ReferenceTarget): number {
  return countNames(namesInPaperArgument(argument), target);
}

/** One file read and checked, never throws: the parsed value, or why it cannot be counted. */
function loadFile(
  absolute: string,
  kind: ReferenceFile["kind"]
): { ok: true; parsed: unknown } | { ok: false; problem: CountProblem } {
  let text: string;
  try {
    const stat = lstatSync(absolute);
    if (stat.isSymbolicLink()) return { ok: false, problem: "symbolic_link" };
    if (!stat.isFile()) return { ok: false, problem: "not_regular_file" };
    // regular files only, also against a swap for a pipe after the check (a read would block the process)
    const bytes = readRegularFile(absolute, REFERENCE_FILE_MAX_BYTES);
    if (bytes === null) return { ok: false, problem: "unreadable" };
    text = bytes.toString("utf8");
  } catch (err) {
    return {
      ok: false,
      problem: (err as NodeJS.ErrnoException).code === "ETOOBIG" ? "too_large" : "unreadable",
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, problem: "not_json" };
  }
  const problem = kind === "proposal" ? proposalShape(parsed) : paperShape(parsed);
  return problem === null ? { ok: true, parsed } : { ok: false, problem };
}

/** One file: read, check, count; never throws. */
function countFile(
  absolute: string,
  kind: ReferenceFile["kind"],
  relative: string,
  target: ReferenceTarget
): ReferenceFile {
  const loaded = loadFile(absolute, kind);
  if (!loaded.ok) return { kind, path: relative, count: null, problem: loaded.problem };
  return {
    kind,
    path: relative,
    count:
      kind === "proposal"
        ? countInProposal(loaded.parsed, target)
        : countInPaperArgument(loaded.parsed, target),
  };
}

function entries(dir: string): Dirent[] | null {
  try {
    return readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0
    );
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? [] : null;
  }
}

/**
 * The files that can cite a member, found under the Project folder: `proposals/<name>/round-N.json` and
 * `papers/<paper>/argument.json`. A folder that is missing has none; one that cannot be listed is reported as an unknown
 * (its path with `unreadable`); a symbolic link in place of `proposals/`, `papers/`, a folder or a file is reported, not
 * followed; a thing with a file's name that is not a regular file (a folder, a FIFO) is an unknown too, never skipped.
 */
function referenceFiles(
  projectRoot: string
): { kind: ReferenceFile["kind"]; relative: string; problem?: CountProblem }[] {
  const found: { kind: ReferenceFile["kind"]; relative: string; problem?: CountProblem }[] = [];
  const walk = (
    top: "proposals" | "papers",
    kind: ReferenceFile["kind"],
    wanted: (file: string) => boolean
  ) => {
    try {
      if (lstatSync(join(projectRoot, top)).isSymbolicLink()) {
        found.push({ kind, relative: top, problem: "symbolic_link" });
        return;
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
      found.push({ kind, relative: top, problem: "unreadable" });
      return;
    }
    const names = entries(join(projectRoot, top));
    if (names === null) {
      found.push({ kind, relative: top, problem: "unreadable" });
      return;
    }
    for (const folder of names) {
      if (folder.isSymbolicLink()) {
        found.push({ kind, relative: `${top}/${folder.name}`, problem: "symbolic_link" });
        continue;
      }
      if (!folder.isDirectory()) continue;
      const inner = entries(join(projectRoot, top, folder.name));
      if (inner === null) {
        found.push({ kind, relative: `${top}/${folder.name}`, problem: "unreadable" });
        continue;
      }
      for (const file of inner) {
        if (!wanted(file.name)) continue;
        const relative = `${top}/${folder.name}/${file.name}`;
        if (file.isFile() || file.isSymbolicLink()) found.push({ kind, relative });
        else found.push({ kind, relative, problem: "not_regular_file" });
      }
    }
  };
  walk("proposals", "proposal", (name) => /^round-\d+\.json$/.test(name));
  walk("papers", "paper", (name) => name === "argument.json");
  return found;
}

/** Count the citations of `target` in the Project's proposal and Paper files. Only reads. */
export function readReferenceCount(projectRoot: string, target: ReferenceTarget): ReferenceCount {
  const files: ReferenceFile[] = referenceFiles(projectRoot).map((entry) =>
    entry.problem
      ? { kind: entry.kind, path: entry.relative, count: null, problem: entry.problem }
      : countFile(join(projectRoot, entry.relative), entry.kind, entry.relative, target)
  );
  let known = 0;
  let unknown = 0;
  for (const file of files) {
    if (file.count === null) unknown += 1;
    else known += file.count;
  }
  return {
    target: { key: target.key, card: target.card ?? null },
    known,
    unknown,
    files: files.filter((file) => file.count !== 0),
  };
}

/**
 * What a key's cards are cited for, per card: the names `<key>:<card id>` the Project's files cite, with how many places
 * each stands in, and how many files could not be read (their citations are not known, never zero). A replaced or cleared
 * graph makes exactly the citations of cards it no longer has dangle, so this is what a confirmation card needs
 * ({@link brokenBy}); it is also a complete description of the citations, so a digest of it expires the card when any of
 * them changes. Only reads.
 */
export interface ReferenceProfile {
  key: string;
  /** Card id (without the key) -> places citing it. */
  cards: Record<string, number>;
  /** Files that could not be read or do not have the format. */
  unknown: number;
}

export function readReferenceProfile(projectRoot: string, key: string): ReferenceProfile {
  const cards = new Map<string, number>();
  let unknown = 0;
  const prefix = `${key}:`;
  for (const entry of referenceFiles(projectRoot)) {
    if (entry.problem) {
      unknown += 1;
      continue;
    }
    const loaded = loadFile(join(projectRoot, entry.relative), entry.kind);
    if (!loaded.ok) {
      unknown += 1;
      continue;
    }
    const names =
      entry.kind === "proposal"
        ? namesInProposal(loaded.parsed)
        : namesInPaperArgument(loaded.parsed);
    for (const name of names)
      if (name.startsWith(prefix) && name.length > prefix.length) {
        const card = name.slice(prefix.length);
        cards.set(card, (cards.get(card) ?? 0) + 1);
      }
  }
  return {
    key,
    cards: Object.fromEntries([...cards].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    unknown,
  };
}

/** The places of the profile that cite a card not in `surviving` (every place for a clear: an empty set). */
export function brokenBy(profile: ReferenceProfile, surviving: ReadonlySet<string>): number {
  let broken = 0;
  for (const [card, count] of Object.entries(profile.cards))
    if (!surviving.has(card)) broken += count;
  return broken;
}
