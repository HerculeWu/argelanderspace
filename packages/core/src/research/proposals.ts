/**
 * Reading `proposals/` (sci-skills-alignment ticket 12; contracts「与 sci-skills 对齐」第四款): the Project folder's
 * `proposals/<name>/round-N.json`, `round-N.progress.md` and `table.md`, as plain files that external agents write. Nothing
 * here writes, and nothing here repairs.
 *
 * What is read and how it is bounded (also in `docs/research.md`):
 * - depth two: `proposals/<name>/<file>`; a folder inside a proposal's folder is not entered;
 * - at most `RESEARCH_LIMITS.maxProposals` proposal folders and `maxEntries` entries in one of them; beyond that the answer
 *   says it was cut, it does not pretend to be complete;
 * - a symbolic link is never followed (a link where a folder or a file belongs is reported as `symbolic_link`), and a thing
 *   that is not a regular file (a pipe, a socket, a device, a folder in a file's place) is never opened: the check is an
 *   `lstat`, and the read itself (`readRegularFile`) opens non-blocking and asks the handle again, so a swap for a pipe
 *   between the check and the open cannot hang the process;
 * - a file over `fileMaxBytes` is `too_large`, not read; an unreadable one is `unreadable` with the system's code
 *   (`EACCES`, ...). ENOENT alone is "absent": a system error is never reported as absent.
 *
 * A round file is validated by the caller's `validate` (the server's, with the bundled `proposal.schema.json`); this
 * module does not restate the schema. A file that is not JSON, has another `version` or fails the schema is reported by
 * category with the checker's messages and its content is NOT returned.
 */
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  CANVAS_FILE_PATTERN,
  type ConjectureProgress,
  PROGRESS_FILE_PATTERN,
  PROPOSALS_DIR,
  type ProgressRecord,
  type ProposalEntry,
  type ProposalListResult,
  type ProposalRound,
  RESEARCH_LIMITS,
  type ReadOutcome,
  type ReadProblem,
  ROUND_FILE_PATTERN,
  type RoundEntry,
  type RoundResult,
  type RoundStanding,
  TABLE_FILE,
  type WaitingItem,
  type WaitingState,
} from "@argelanderspace/contracts";
import { readRegularFile } from "../regular-file.js";
import { resolveLibraryCards } from "./library.js";
import { parseProgressRecord, recordFingerprint } from "./record.js";
import { EMPTY_RECORD, waitingCounts, waitingItems } from "./waiting.js";

/**
 * What a round file is checked with: the schema's problems as text (empty: it passes), or `null` when no check can be made
 * (nothing bundled to check with), which makes the file `unchecked` and untrusted. `{ unchecked: reason }` is the same with
 * the reason the check could not be made, which the answer carries.
 */
export type RoundValidator = (value: unknown) => string[] | null | { unchecked: string };

export interface ResearchReadOptions {
  validate: RoundValidator;
  /** The argument library's `library.json`, to resolve a round's library cards against (none: left unresolved). */
  libraryJson?: string;
  /** `listProposals`: also name the folders past the ones read (`unreadNames`); the page does not need them. */
  listUnread?: boolean;
}

export const code = (err: unknown): string => (err as NodeJS.ErrnoException).code ?? "UNKNOWN";

/** Why a file cannot be taken, from the system's error. */
export function problemOf(err: unknown): ReadProblem {
  switch (code(err)) {
    case "ETOOBIG":
      return { kind: "too_large" };
    case "EISDIR":
    case "ENOTREGULAR":
      return { kind: "not_regular_file" };
    case "ELOOP":
      return { kind: "symbolic_link" };
    default:
      return { kind: "unreadable", code: code(err) };
  }
}

/**
 * The bytes of one file of the Project: absent only for ENOENT; never follows a link (the open is `O_NOFOLLOW`, so a link
 * put in place after the `lstat` is a link too), never opens a non-regular file, everything asked of the handle. Several
 * hard links are allowed here: a Project that was backed up with hard links must still read (the file route refuses them).
 */
export function readProjectFileBytes(absolute: string, maxBytes: number): ReadOutcome<Buffer> {
  try {
    const stat = lstatSync(absolute);
    if (stat.isSymbolicLink()) return { state: "problem", problem: { kind: "symbolic_link" } };
    if (!stat.isFile()) return { state: "problem", problem: { kind: "not_regular_file" } };
    const bytes = readRegularFile(absolute, maxBytes, { noFollow: { allowMultipleLinks: true } });
    return bytes === null ? { state: "absent" } : { state: "ok", value: bytes };
  } catch (err) {
    if (code(err) === "ENOENT") return { state: "absent" };
    return { state: "problem", problem: problemOf(err) };
  }
}

export function decode(bytes: Buffer): ReadOutcome<string> {
  try {
    return { state: "ok", value: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { state: "problem", problem: { kind: "not_utf8" } };
  }
}

function readText(absolute: string): ReadOutcome<string> {
  const bytes = readProjectFileBytes(absolute, RESEARCH_LIMITS.fileMaxBytes);
  return bytes.state === "ok" ? decode(bytes.value) : bytes;
}

const capped = (messages: string[]): Pick<ReadProblem, "messages" | "total"> => ({
  messages: messages.slice(0, RESEARCH_LIMITS.maxMessages),
  ...(messages.length > RESEARCH_LIMITS.maxMessages ? { total: messages.length } : {}),
});

/** A round file: read, parsed, version-checked and validated; its content is returned only when all of that holds. */
export function readRoundFile(
  absolute: string,
  options: ResearchReadOptions
): ReadOutcome<ProposalRound> {
  const text = readText(absolute);
  if (text.state !== "ok") return text;
  let value: unknown;
  try {
    value = JSON.parse(text.value);
  } catch {
    return { state: "problem", problem: { kind: "not_json" } };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return {
      state: "problem",
      problem: { kind: "schema_invalid", ...capped(["the file is not a JSON object"]) },
    };
  const version = (value as { version?: unknown }).version;
  if (version !== undefined && version !== 1)
    return {
      state: "problem",
      problem: {
        kind: "unknown_version",
        ...capped([`version is ${JSON.stringify(version)}, this build reads 1`]),
      },
    };
  const messages = options.validate(value);
  if (messages === null) return { state: "problem", problem: { kind: "unchecked" } };
  if (!Array.isArray(messages))
    return {
      state: "problem",
      problem: { kind: "unchecked", ...capped([messages.unchecked]) },
    };
  if (messages.length > 0)
    return { state: "problem", problem: { kind: "schema_invalid", ...capped(messages) } };
  return { state: "ok", value: value as ProposalRound };
}

/** A progress record: read, and parsed only when it has upstream's structure. */
export function readRecordFile(absolute: string): ReadOutcome<ProgressRecord> {
  const bytes = readProjectFileBytes(absolute, RESEARCH_LIMITS.fileMaxBytes);
  if (bytes.state !== "ok") return bytes;
  const text = decode(bytes.value);
  if (text.state !== "ok") return text;
  const parsed = parseProgressRecord(text.value);
  if (!parsed.ok)
    return { state: "problem", problem: { kind: "bad_format", ...capped(parsed.messages) } };
  // the content fingerprint of the very bytes that were parsed: a write names it and is refused when the file moved on
  return { state: "ok", value: { ...parsed.record, fingerprint: recordFingerprint(bytes.value) } };
}

// ---- the folder ------------------------------------------------------------------------------------- //

type Listing =
  | { state: "absent" }
  | { state: "problem"; problem: ReadProblem }
  | { state: "ok"; entries: Entry[]; truncated: boolean };

/** What the reader needs of a directory entry (a `Dirent`, or the `lstat` of a name probed directly). */
interface Entry {
  name: string;
  isFile(): boolean;
  isSymbolicLink(): boolean;
  isDirectory(): boolean;
}

const byName = (a: Entry, b: Entry): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** A name the reader looks at inside a proposal's folder: a round file, a record, a canvas, `table.md`. */
const relevantName = (name: string): boolean =>
  ROUND_FILE_PATTERN.test(name) ||
  PROGRESS_FILE_PATTERN.test(name) ||
  CANVAS_FILE_PATTERN.test(name) ||
  name === TABLE_FILE;

/**
 * The entries of a folder that `keep` picks out, sorted, and only THEN at most `limit`: what does not matter (a pile of
 * unrelated files) neither uses up the limit nor makes a round that is there look absent. `truncated` says the kept ones
 * were more than `limit`. A link or a non-folder in its place is reported, not followed.
 */
function listFolder(absolute: string, keep: (entry: Entry) => boolean, limit: number): Listing {
  try {
    const stat = lstatSync(absolute);
    if (stat.isSymbolicLink()) return { state: "problem", problem: { kind: "symbolic_link" } };
    if (!stat.isDirectory()) return { state: "problem", problem: { kind: "not_regular_file" } };
    const all = readdirSync(absolute, { withFileTypes: true })
      .filter((entry) => !entry.name.startsWith(".") && keep(entry))
      .sort(byName);
    return { state: "ok", entries: all.slice(0, limit), truncated: all.length > limit };
  } catch (err) {
    if (code(err) === "ENOENT") return { state: "absent" };
    return { state: "problem", problem: problemOf(err) };
  }
}

/** What a directory entry that has a file's name is: a regular file, or why not (from the entry, never opened). */
function entryState(entry: Entry): "present" | ReadProblem["kind"] {
  if (entry.isSymbolicLink()) return "symbolic_link";
  if (!entry.isFile()) return "not_regular_file";
  return "present";
}

interface Found {
  rounds: Map<number, { json?: Entry; record?: Entry; canvas?: Entry }>;
  table?: Entry;
}

function sortOut(entries: Entry[]): Found {
  const rounds: Found["rounds"] = new Map();
  let table: Entry | undefined;
  const slot = (n: number) => {
    let existing = rounds.get(n);
    if (!existing) {
      existing = {};
      rounds.set(n, existing);
    }
    return existing;
  };
  for (const entry of entries) {
    const json = ROUND_FILE_PATTERN.exec(entry.name);
    const record = PROGRESS_FILE_PATTERN.exec(entry.name);
    const canvas = CANVAS_FILE_PATTERN.exec(entry.name);
    if (json) slot(Number(json[1])).json = entry;
    else if (record) slot(Number(record[1])).record = entry;
    else if (canvas) slot(Number(canvas[1])).canvas = entry;
    else if (entry.name === TABLE_FILE) table = entry;
  }
  return { rounds, ...(table ? { table } : {}) };
}

function roundEntries(found: Found): RoundEntry[] {
  return [...found.rounds.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([round, slots]) => ({
      round,
      proposal: slots.json ? entryState(slots.json) : slots.canvas ? "canvas_only" : "absent",
      record: slots.record ? entryState(slots.record) : "absent",
    }));
}

function tableOf(dir: string, found: Found): ProposalEntry["table"] {
  if (!found.table) return { state: "absent" };
  const state = entryState(found.table);
  if (state !== "present") return { state: "problem", problem: { kind: state } };
  try {
    return { state: "present", bytes: lstatSync(join(dir, TABLE_FILE)).size };
  } catch (err) {
    return code(err) === "ENOENT"
      ? { state: "absent" }
      : { state: "problem", problem: problemOf(err) };
  }
}

/** A proposal name the routes may take: one path segment, no separator, not `.` or `..`, no control characters. */
export function validProposalName(name: string): boolean {
  return (
    name !== "" &&
    name !== "." &&
    name !== ".." &&
    !name.startsWith(".") &&
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
    !/[/\\\u0000-\u001f]/.test(name) &&
    name.length <= 200
  );
}

function highest(found: Found): number | null {
  const numbers = [...found.rounds.keys()];
  return numbers.length === 0 ? null : Math.max(...numbers);
}

function countOf(record: ProgressRecord): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of record.conjectures as ConjectureProgress[])
    out[c.status] = (out[c.status] ?? 0) + 1;
  return out;
}

function standingOf(
  round: ReadOutcome<ProposalRound>,
  record: ReadOutcome<ProgressRecord>,
  roundCanvasOnly: boolean
): {
  standing: RoundStanding;
  waiting: number;
  maybeDecided?: number;
  waitingState: WaitingState;
  conjectures?: Record<string, number>;
} {
  const unknown = (reason: string) => ({ state: "unknown" as const, reason });
  if (round.state === "absent" && !roundCanvasOnly)
    return { standing: { state: "no_round" }, waiting: 0, waitingState: unknown("no_round") };
  if (round.state !== "ok")
    return {
      standing: { state: "unknown" },
      waiting: 0,
      waitingState: unknown(
        round.state === "problem" ? `proposal_${round.problem.kind}` : "proposal_absent"
      ),
    };
  if (record.state === "absent") {
    // a new round whose record is not made yet: what the cards ask of the user is what waits
    const counts = waitingCounts(waitingItems(round.value, EMPTY_RECORD));
    return {
      standing: { state: "no_record" },
      waiting: counts.open,
      maybeDecided: counts.maybeDecided,
      waitingState: { state: "known" },
    };
  }
  if (record.state !== "ok")
    return {
      standing: { state: "unknown" },
      waiting: 0,
      waitingState: unknown(`record_${record.problem.kind}`),
    };
  const total = record.value.conjectures.length;
  const judged = record.value.conjectures.filter((c) =>
    ["held", "failed", "not done"].includes(c.status)
  ).length;
  const counts = waitingCounts(waitingItems(round.value, record.value));
  return {
    standing: record.value.handedOver
      ? { state: "handed_over", total }
      : { state: "judged", judged, total },
    waiting: counts.open,
    maybeDecided: counts.maybeDecided,
    waitingState: { state: "known" },
    conjectures: countOf(record.value),
  };
}

/** The list of proposals: each one's rounds, the standing of its highest round and what waits on the user there. */
export function listProposals(
  projectRoot: string,
  options: ResearchReadOptions
): ProposalListResult {
  // the folders first (a link in a folder's place is reported), then the first `maxProposals` of them
  const top = listFolder(
    join(projectRoot, PROPOSALS_DIR),
    (entry) => entry.isDirectory() || entry.isSymbolicLink(),
    Number.MAX_SAFE_INTEGER
  );
  if (top.state === "absent")
    return { ok: true, folder: { state: "absent" }, proposals: [], truncated: false };
  if (top.state === "problem")
    return {
      ok: true,
      folder: { state: "problem", problem: top.problem },
      proposals: [],
      truncated: false,
    };
  const proposals: ProposalEntry[] = [];
  const folders = top.entries;
  for (const folder of folders.slice(0, RESEARCH_LIMITS.maxProposals)) {
    const dir = join(projectRoot, PROPOSALS_DIR, folder.name);
    if (folder.isSymbolicLink()) {
      proposals.push({
        name: folder.name,
        problem: { kind: "symbolic_link" },
        rounds: [],
        latest: null,
        standing: { state: "unknown" },
        waiting: 0,
        waitingState: { state: "unknown", reason: "folder_problem" },
        table: { state: "absent" },
      });
      continue;
    }
    const listing = listFolder(
      dir,
      (entry) => relevantName(entry.name),
      RESEARCH_LIMITS.maxEntries
    );
    if (listing.state !== "ok") {
      proposals.push({
        name: folder.name,
        ...(listing.state === "problem" ? { problem: listing.problem } : {}),
        rounds: [],
        latest: null,
        standing: { state: "unknown" },
        waiting: 0,
        waitingState: { state: "unknown", reason: "folder_problem" },
        table: { state: "absent" },
      });
      continue;
    }
    const found = sortOut(listing.entries);
    if (listing.truncated) {
      // more files that matter than the limit: which round is the highest cannot be told, so nothing is read and nothing
      // is claimed about it; the folder says why
      proposals.push({
        name: folder.name,
        problem: { kind: "too_many_entries" },
        rounds: roundEntries(found),
        latest: highest(found),
        standing: { state: "unknown" },
        waiting: 0,
        waitingState: { state: "unknown", reason: "truncated" },
        table: tableOf(dir, found),
        truncated: true,
      });
      continue;
    }
    const latest = highest(found);
    const slots = latest === null ? undefined : found.rounds.get(latest);
    // the highest round is read in full (its standing and what waits on the user); the others are listed from the folder
    const round: ReadOutcome<ProposalRound> = slots?.json
      ? entryState(slots.json) === "present"
        ? readRoundFile(join(dir, slots.json.name), options)
        : { state: "problem", problem: { kind: entryState(slots.json) as ReadProblem["kind"] } }
      : { state: "absent" };
    const record: ReadOutcome<ProgressRecord> = slots?.record
      ? entryState(slots.record) === "present"
        ? readRecordFile(join(dir, slots.record.name))
        : { state: "problem", problem: { kind: entryState(slots.record) as ReadProblem["kind"] } }
      : { state: "absent" };
    const standing = standingOf(round, record, !!slots?.canvas && !slots.json);
    const rounds = roundEntries(found);
    // the highest round's two files are known to be (not) takeable now: say so instead of a bare "present"
    const last = rounds[rounds.length - 1];
    if (last) {
      if (round.state === "problem") last.proposal = round.problem.kind;
      if (record.state === "problem") last.record = record.problem.kind;
    }
    proposals.push({
      name: folder.name,
      rounds,
      latest,
      standing: standing.standing,
      waiting: standing.waiting,
      waitingState: standing.waitingState,
      ...(standing.maybeDecided ? { maybeDecided: standing.maybeDecided } : {}),
      ...(standing.conjectures ? { conjectures: standing.conjectures } : {}),
      table: tableOf(dir, found),
    });
  }
  return {
    ok: true,
    folder: { state: "ok" },
    proposals,
    truncated: folders.length > RESEARCH_LIMITS.maxProposals,
    total: folders.length,
    ...(options.listUnread
      ? {
          unreadNames: folders
            .slice(
              RESEARCH_LIMITS.maxProposals,
              RESEARCH_LIMITS.maxProposals + RESEARCH_LIMITS.maxProposalNames
            )
            .map((f) => f.name),
        }
      : {}),
  };
}

export type ReadRoundOutcome =
  | RoundResult
  | {
      ok: false;
      status: "bad_name" | "not_found" | "error" | "too_many_entries";
      detail: string;
    };

/** The entry of `name` in `dir` by its exact name, from an `lstat` (never opened); none when it is not there. */
function probe(dir: string, name: string): Entry | undefined {
  try {
    const stat = lstatSync(join(dir, name));
    return {
      name,
      isFile: () => stat.isFile(),
      isSymbolicLink: () => stat.isSymbolicLink(),
      isDirectory: () => stat.isDirectory(),
    };
  } catch {
    return undefined;
  }
}

/**
 * The files of one round in a proposal's folder. The folder is listed (the files that matter first, then the limit); when
 * that was cut short and the round is not among those listed, its files are asked for by their plain names instead, so a
 * round that is there is found whatever else the folder holds. `truncated`: the listing was cut short.
 */
function locateRound(
  dir: string,
  round: number
):
  | { state: "absent" }
  | { state: "problem"; problem: ReadProblem }
  | { state: "ok"; found: Found; truncated: boolean } {
  const listing = listFolder(dir, (entry) => relevantName(entry.name), RESEARCH_LIMITS.maxEntries);
  if (listing.state !== "ok") return listing;
  const found = sortOut(listing.entries);
  if (listing.truncated && !found.rounds.has(round)) {
    const json = probe(dir, `round-${round}.json`);
    const record = probe(dir, `round-${round}.progress.md`);
    const canvas = probe(dir, `round-${round}.canvas`);
    if (json || record || canvas)
      found.rounds.set(round, {
        ...(json ? { json } : {}),
        ...(record ? { record } : {}),
        ...(canvas ? { canvas } : {}),
      });
  }
  return { state: "ok", found, truncated: listing.truncated };
}

/** The file names a round has in a proposal's folder (`round-01.json` is round 1 too), for what runs scripts on them. */
export function roundFileNames(
  projectRoot: string,
  name: string,
  round: number
): { proposal: string | null; record: string | null } | null {
  if (!validProposalName(name)) return null;
  const located = locateRound(join(projectRoot, PROPOSALS_DIR, name), round);
  if (located.state !== "ok") return null;
  const slots = located.found.rounds.get(round);
  return { proposal: slots?.json?.name ?? null, record: slots?.record?.name ?? null };
}

/** How a located folder that cannot be taken is told, the same in every answer (list, read with and without a round). */
function folderFailure(
  name: string,
  located: { state: "absent" } | { state: "problem"; problem: ReadProblem }
): { ok: false; status: "not_found" | "error"; detail: string } {
  if (located.state === "absent")
    return { ok: false, status: "not_found", detail: `no proposal ${JSON.stringify(name)}` };
  const { kind, code: errno } = located.problem;
  if (kind === "not_regular_file")
    return {
      ok: false,
      status: "not_found",
      detail: `proposals/${name} is not a folder, so it is not a proposal`,
    };
  if (kind === "symbolic_link")
    return {
      ok: false,
      status: "error",
      detail: `proposals/${name} is a symbolic link: it is not followed, so it cannot be read`,
    };
  return {
    ok: false,
    status: "error",
    detail: `the folder of ${JSON.stringify(name)} cannot be read: ${kind}${errno ? ` (${errno})` : ""}`,
  };
}

/**
 * The highest round of one proposal, asked of the folder by its name (not of the list of proposals, which is cut at
 * `maxProposals`): the same wording of what cannot be taken as `readRound`. `truncated`: more files than the reader lists,
 * so `latest` is only the highest known. `latest: null`: the folder holds no round, record or canvas file at all.
 */
export function latestRound(
  projectRoot: string,
  name: string
):
  | { ok: true; latest: number | null; truncated: boolean }
  | { ok: false; status: "bad_name" | "not_found" | "error"; detail: string } {
  if (!validProposalName(name))
    return { ok: false, status: "bad_name", detail: "not a proposal name" };
  const dir = join(projectRoot, PROPOSALS_DIR, name);
  const top = lstatOrProblem(join(projectRoot, PROPOSALS_DIR));
  if (top.state === "problem" && top.problem.kind !== "not_regular_file")
    return {
      ok: false,
      status: "error",
      detail: `proposals/ cannot be read: ${top.problem.kind}${top.problem.code ? ` (${top.problem.code})` : ""}`,
    };
  const listing = listFolder(dir, (entry) => relevantName(entry.name), RESEARCH_LIMITS.maxEntries);
  if (listing.state !== "ok") return folderFailure(name, listing);
  return { ok: true, latest: highest(sortOut(listing.entries)), truncated: listing.truncated };
}

/** `lstat` of a path as a state: absent only for ENOENT. */
function lstatOrProblem(
  absolute: string
): { state: "ok" } | { state: "absent" } | { state: "problem"; problem: ReadProblem } {
  try {
    const stat = lstatSync(absolute);
    if (stat.isSymbolicLink()) return { state: "problem", problem: { kind: "symbolic_link" } };
    if (!stat.isDirectory()) return { state: "problem", problem: { kind: "not_regular_file" } };
    return { state: "ok" };
  } catch (err) {
    return code(err) === "ENOENT"
      ? { state: "absent" }
      : { state: "problem", problem: problemOf(err) };
  }
}

/** What waits on the user in one round and whether that is known (see `WaitingStateSchema`). */
function waitingOfRound(
  isLatest: boolean,
  truncated: boolean,
  proposal: ReadOutcome<ProposalRound>,
  record: ReadOutcome<ProgressRecord>
): { items: WaitingItem[]; state: WaitingState } {
  const unknown = (reason: string) => ({ items: [], state: { state: "unknown" as const, reason } });
  if (!isLatest) return unknown("not_latest");
  if (truncated) return unknown("truncated");
  if (proposal.state !== "ok")
    return unknown(
      proposal.state === "problem" ? `proposal_${proposal.problem.kind}` : "proposal_absent"
    );
  if (record.state === "problem") return unknown(`record_${record.problem.kind}`);
  return {
    items: waitingItems(proposal.value, record.state === "ok" ? record.value : EMPTY_RECORD),
    state: { state: "known" },
  };
}

/** One round: its proposal and record (each taken or reported), the highest round number, what waits on the user. */
export function readRound(
  projectRoot: string,
  name: string,
  round: number,
  options: ResearchReadOptions
): ReadRoundOutcome {
  if (!validProposalName(name) || !Number.isInteger(round) || round < 0)
    return { ok: false, status: "bad_name", detail: "not a proposal name or a round number" };
  const dir = join(projectRoot, PROPOSALS_DIR, name);
  const located = locateRound(dir, round);
  if (located.state !== "ok") return folderFailure(name, located);
  const { found, truncated } = located;
  const slots = found.rounds.get(round);
  if (!slots && truncated)
    return {
      ok: false,
      status: "too_many_entries",
      detail: `${JSON.stringify(name)} holds more than ${RESEARCH_LIMITS.maxEntries} round, record and table files: round ${round} is not among the ones listed and not there under its plain name, so it is not known whether it exists`,
    };
  // a cut-short listing cannot say which round is the highest: this one is, as far as it is known
  const latest = Math.max(highest(found) ?? round, round);
  if (!slots) return { ok: false, status: "not_found", detail: `${name} has no round ${round}` };
  const proposal: ReadOutcome<ProposalRound> = slots.json
    ? entryState(slots.json) === "present"
      ? readRoundFile(join(dir, slots.json.name), options)
      : { state: "problem", problem: { kind: entryState(slots.json) as ReadProblem["kind"] } }
    : slots.canvas
      ? { state: "problem", problem: { kind: "canvas_only" } }
      : { state: "absent" };
  const record: ReadOutcome<ProgressRecord> = slots.record
    ? entryState(slots.record) === "present"
      ? readRecordFile(join(dir, slots.record.name))
      : { state: "problem", problem: { kind: entryState(slots.record) as ReadProblem["kind"] } }
    : { state: "absent" };
  const rounds = roundEntries(found).map((entry) => {
    if (entry.round !== round) return entry;
    return {
      ...entry,
      proposal: proposal.state === "problem" ? proposal.problem.kind : entry.proposal,
      record: record.state === "problem" ? record.problem.kind : entry.record,
    };
  });
  const waited = waitingOfRound(round === latest, truncated === true, proposal, record);
  return {
    ok: true,
    name,
    round,
    latest,
    rounds,
    proposal,
    record,
    ...(truncated ? { truncated: true } : {}),
    waiting: waited.items,
    waitingState: waited.state,
    library: options.libraryJson
      ? resolveLibraryCards(options.libraryJson, proposal.state === "ok" ? proposal.value : null)
      : { state: "absent", cards: {} },
    table: tableOf(dir, found),
  };
}
