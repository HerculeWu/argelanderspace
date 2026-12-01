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
import {
  namesInPaperArgument,
  namesInProposal,
  paperShape,
  proposalShape,
} from "./reference-scan-worker.js";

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
 * The patterns and the walk that find a file's card names (`namesInProposal`, `namesInPaperArgument`) and the shape checks
 * live in `reference-scan-worker.ts`, the self-contained file the scan's worker thread runs; the synchronous count below
 * and the worker's scan therefore cannot differ in what they count.
 */
export { namesInPaperArgument, namesInProposal, paperShape, proposalShape };

export type CountProblem = NonNullable<ReferenceFile["problem"]>;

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
  try {
    return {
      kind,
      path: relative,
      count:
        kind === "proposal"
          ? countInProposal(loaded.parsed, target)
          : countInPaperArgument(loaded.parsed, target),
    };
  } catch {
    // the walk of a file never takes the others with it (as in the scan's worker)
    return { kind, path: relative, count: null, problem: "unreadable" };
  }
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
/** One place that can hold citations: a file to read, or a folder or link that could not be looked into (`problem`). */
export interface ReferenceEntry {
  kind: ReferenceFile["kind"];
  relative: string;
  problem?: CountProblem;
}

/**
 * The files that can cite a member, found under the Project folder: `proposals/<name>/round-N.json` and
 * `papers/<paper>/argument.json`. A folder that is missing has none; one that cannot be listed is reported as an unknown
 * (its path with `unreadable`); a symbolic link in place of `proposals/`, `papers/`, a folder or a file is reported, not
 * followed; a thing with a file's name that is not a regular file (a folder, a FIFO) is an unknown too, never skipped.
 * A generator, so the asynchronous scan can give the event loop back between entries; the synchronous reader drains it.
 */
export function* referenceFileEntries(projectRoot: string): Generator<ReferenceEntry> {
  function* walk(
    top: "proposals" | "papers",
    kind: ReferenceFile["kind"],
    wanted: (file: string) => boolean
  ): Generator<ReferenceEntry> {
    try {
      if (lstatSync(join(projectRoot, top)).isSymbolicLink()) {
        yield { kind, relative: top, problem: "symbolic_link" };
        return;
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
      yield { kind, relative: top, problem: "unreadable" };
      return;
    }
    const names = entries(join(projectRoot, top));
    if (names === null) {
      yield { kind, relative: top, problem: "unreadable" };
      return;
    }
    for (const folder of names) {
      if (folder.isSymbolicLink()) {
        yield { kind, relative: `${top}/${folder.name}`, problem: "symbolic_link" };
        continue;
      }
      if (!folder.isDirectory()) continue;
      const inner = entries(join(projectRoot, top, folder.name));
      if (inner === null) {
        yield { kind, relative: `${top}/${folder.name}`, problem: "unreadable" };
        continue;
      }
      for (const file of inner) {
        if (!wanted(file.name)) continue;
        const relative = `${top}/${folder.name}/${file.name}`;
        if (file.isFile() || file.isSymbolicLink()) yield { kind, relative };
        else yield { kind, relative, problem: "not_regular_file" };
      }
    }
  }
  yield* walk("proposals", "proposal", (name) => /^round-\d+\.json$/.test(name));
  yield* walk("papers", "paper", (name) => name === "argument.json");
}

const referenceFiles = (projectRoot: string): ReferenceEntry[] => [
  ...referenceFileEntries(projectRoot),
];

/**
 * What one entry gave when it was looked at: the card names it holds (only those that can be a card, with their number of
 * places) or why there is no count. The asynchronous scan produces these off the event loop; the two calculators below turn a
 * list of them into exactly what the synchronous readers answer.
 */
export interface ScannedEntry extends ReferenceEntry {
  names?: ReadonlyMap<string, number>;
}

/** {@link readReferenceCount} from scanned entries. */
export function countFromScan(
  scanned: readonly ScannedEntry[],
  target: ReferenceTarget
): ReferenceCount {
  const files: ReferenceFile[] = scanned.map((entry) => {
    if (entry.problem || !entry.names)
      return {
        kind: entry.kind,
        path: entry.relative,
        count: null,
        problem: entry.problem ?? "unreadable",
      };
    let count = 0;
    for (const [name, places] of entry.names) if (namesTarget(name, target)) count += places;
    return { kind: entry.kind, path: entry.relative, count };
  });
  return summarizeCount(files, target);
}

/** {@link readReferenceProfile} from scanned entries. */
export function profileFromScan(scanned: readonly ScannedEntry[], key: string): ReferenceProfile {
  const cards = new Map<string, number>();
  let unknown = 0;
  let incomplete = 0;
  const prefix = `${key}:`;
  for (const entry of scanned) {
    if (entry.problem || !entry.names) {
      unknown += 1;
      if (isScanGap(entry.problem)) incomplete += 1;
      continue;
    }
    for (const [name, places] of entry.names)
      if (name.startsWith(prefix) && name.length > prefix.length) {
        const card = name.slice(prefix.length);
        cards.set(card, (cards.get(card) ?? 0) + places);
      }
  }
  return profileOf(key, cards, unknown, incomplete);
}

function summarizeCount(files: ReferenceFile[], target: ReferenceTarget): ReferenceCount {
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

function profileOf(
  key: string,
  cards: Map<string, number>,
  unknown: number,
  incomplete = 0
): ReferenceProfile {
  return {
    key,
    cards: Object.fromEntries([...cards].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    unknown,
    ...(incomplete > 0 ? { incomplete } : {}),
  };
}

/** Count the citations of `target` in the Project's proposal and Paper files. Only reads. */
export function readReferenceCount(projectRoot: string, target: ReferenceTarget): ReferenceCount {
  const files: ReferenceFile[] = referenceFiles(projectRoot).map((entry) =>
    entry.problem
      ? { kind: entry.kind, path: entry.relative, count: null, problem: entry.problem }
      : countFile(join(projectRoot, entry.relative), entry.kind, entry.relative, target)
  );
  return summarizeCount(files, target);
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
  /**
   * Of `unknown`, the files the SCAN did not get to or lost (`too_slow`, `scan_failed`): not a fact about the files but about
   * the moment, so a check that finds the number different because of them cannot say the references changed. Absent when
   * there were none (so a profile of a finished scan is exactly what it always was).
   */
  incomplete?: number;
}

/** A file that was not counted because the scan did not finish, not because of what the file is. */
export const isScanGap = (problem: CountProblem | undefined): boolean =>
  problem === "too_slow" || problem === "scan_failed";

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
    const mine = new Map<string, number>();
    try {
      const names =
        entry.kind === "proposal"
          ? namesInProposal(loaded.parsed)
          : namesInPaperArgument(loaded.parsed);
      for (const name of names)
        if (name.startsWith(prefix) && name.length > prefix.length) {
          const card = name.slice(prefix.length);
          mine.set(card, (mine.get(card) ?? 0) + 1);
        }
    } catch {
      unknown += 1; // this file's walk failed: it is unknown, the files after it are read as usual
      continue;
    }
    for (const [card, places] of mine) cards.set(card, (cards.get(card) ?? 0) + places);
  }
  return profileOf(key, cards, unknown);
}

/** The places of the profile that cite a card not in `surviving` (every place for a clear: an empty set). */
export function brokenBy(profile: ReferenceProfile, surviving: ReadonlySet<string>): number {
  let broken = 0;
  for (const [card, count] of Object.entries(profile.cards))
    if (!surviving.has(card)) broken += count;
  return broken;
}
