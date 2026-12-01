/**
 * The reference count off the event loop (sci-skills-alignment ticket 19). `references.ts` answers "how many places cite this
 * paper" by reading every proposal round and Paper argument file of the Project, parsing each and walking its strings:
 * synchronously, on every confirmation card, every click and every re-check of a pending card. With a few thousand proposals
 * and a Paper of tens of megabytes that held the workbench for about a second. This module gives the same answers without
 * holding it:
 *
 * - the listing and a `lstat` stamp of each file (size, mtime, ctime, inode, device) run on the event loop in slices of at most
 *   `sliceMs` (default 10 ms), giving the loop back between them;
 * - the reading, parsing and walking of the files that need it run in ONE worker thread per scan (`reference-scan-worker.ts`,
 *   the same patterns the synchronous count uses), which hands back each file's card names as soon as it is done; the main
 *   thread never holds a file's text or its parsed tree, so memory follows the largest single file, not the total;
 * - what a file yielded is remembered in memory by its stamp (never on disk), so the next scan reads only the files that
 *   changed. A file whose newest time is younger than `racyMs` is not remembered (a rewrite within the clock's granularity
 *   would keep the same stamp), and the memory is bounded in files and in names, oldest out first;
 * - scans of one Project do not pile up: one runs, at most one more waits, and everyone who asks while one runs gets the
 *   waiting one, which starts after the call, so an answer is never older than the question; a caller that asks when nothing
 *   runs gets a scan of its own;
 * - a scan has a total time (`totalMs`, default 20 s). Past it the worker is ended, the files not yet read are `too_slow` and the
 *   answer says so (`unknown` counts them: "at least N"), never a partial number given as exact; the files that were read are
 *   remembered, so the next scan goes further. A worker that fails, or the workbench closing, makes the files not yet read
 *   `scan_failed`.
 *
 * The answers (`readReferenceCountAsync`, `readReferenceProfileAsync`) are the synchronous `readReferenceCount` and
 * `readReferenceProfile`, which stay for the places that run in their own process and for the tests as the reference.
 */
import { type BigIntStats, lstatSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { ReferenceCount } from "@argelanderspace/contracts";
import {
  type FileScan,
  REFERENCE_SCAN_WORKER_MARKER,
  type ScanJob,
  type ScanMessage,
} from "./reference-scan-worker.js";
import {
  type CountProblem,
  countFromScan,
  profileFromScan,
  REFERENCE_FILE_MAX_BYTES,
  type ReferenceEntry,
  type ReferenceProfile,
  type ReferenceTarget,
  referenceFileEntries,
  type ScannedEntry,
} from "./references.js";

/** The worker's file next to this module: `src/…ts` in the tests, `dist/argument-library/…js` after `tsc`, `dist/…js` beside the app's bundle. */
const WORKER_URL = new URL(
  import.meta.url.endsWith(".ts") ? "./reference-scan-worker.ts" : "./reference-scan-worker.js",
  import.meta.url
);

/** The knobs of the scan; tests turn them, nothing else does. */
export interface ReferenceScanTuning {
  /** The longest the event loop is held between two gives-back, in ms. */
  sliceMs: number;
  /** The total time of one scan, in ms; past it the files not yet read are `too_slow`. */
  totalMs: number;
  /** A file whose newest time is younger than this (ms) at the start of a scan is not remembered. */
  racyMs: number;
  /** The most files remembered, and the most card names remembered over all of them. */
  cacheFiles: number;
  cacheNames: number;
  now: () => number;
  workerUrl: URL;
}
const DEFAULTS: ReferenceScanTuning = {
  sliceMs: 10,
  totalMs: 20_000,
  racyMs: 2_000,
  cacheFiles: 20_000,
  cacheNames: 1_000_000,
  now: () => Date.now(),
  workerUrl: WORKER_URL,
};
let tuning: ReferenceScanTuning = { ...DEFAULTS };
/** For tests: change some knobs; `undefined` puts all of them back. */
export function tuneReferenceScan(next?: Partial<ReferenceScanTuning>): void {
  tuning = { ...DEFAULTS, ...next };
}

interface Remembered {
  stamp: string;
  names: ReadonlyMap<string, number>;
}
const remembered = new Map<string, Remembered>();
let rememberedNames = 0;
const counters = { listed: 0, hits: 0, read: 0, scans: 0 };

/** For tests: what the scans did since the last reset (`read` = files handed to a worker, `hits` = answered from memory). */
export function referenceScanCounters(reset = false): typeof counters {
  const copy = { ...counters };
  if (reset) {
    counters.listed = 0;
    counters.hits = 0;
    counters.read = 0;
    counters.scans = 0;
  }
  return copy;
}

/** Forget everything remembered (a test, or a changed Project). */
export function clearReferenceScanCache(): void {
  remembered.clear();
  rememberedNames = 0;
}

function remember(path: string, stamp: string, names: ReadonlyMap<string, number>): void {
  const old = remembered.get(path);
  if (old) {
    rememberedNames -= old.names.size;
    remembered.delete(path);
  }
  if (names.size > tuning.cacheNames) return; // a file larger than the whole memory is not kept
  remembered.set(path, { stamp, names });
  rememberedNames += names.size;
  while (remembered.size > tuning.cacheFiles || rememberedNames > tuning.cacheNames) {
    const oldest = remembered.keys().next().value as string;
    rememberedNames -= (remembered.get(oldest) as Remembered).names.size;
    remembered.delete(oldest);
  }
}

const pool = new Map<string, string>();
function intern(name: string): string {
  const have = pool.get(name);
  if (have !== undefined) return have;
  // the pool is only an aid: when it is large it starts over (what is remembered keeps its strings)
  if (pool.size >= tuning.cacheNames) pool.clear();
  pool.set(name, name);
  return name;
}

/**
 * One workbench's scans: the workers it has running, the closings it has had, and the scans it is sharing among its callers.
 * What is remembered of the files (above) is shared by every scope of the process, since it is keyed by what a file is; the
 * scans are not, so one workbench closing ends only its own.
 */
export interface ReferenceScanScope {
  readonly live: Set<Worker>;
  /** Counts the closings: a scan that began before one is over (it finishes as `scan_failed`), one that begins after is not. */
  epoch: number;
  readonly slots: Map<string, Slot>;
}
export function createReferenceScanScope(): ReferenceScanScope {
  return { live: new Set(), epoch: 0, slots: new Map() };
}
/** What a caller that names no scope (a one-shot process, a test) uses. */
const defaultScope = createReferenceScanScope();

/**
 * End the workers of one scope at work and let its scans under way finish as `scan_failed` (that workbench is closing).
 * A scan that begins afterwards runs normally, and the scans of any other scope are not touched: several workbenches may
 * live and die in one process (tests, the desktop app).
 */
export function stopReferenceScans(scope: ReferenceScanScope = defaultScope): void {
  scope.epoch += 1;
  for (const w of [...scope.live]) void w.terminate().catch(() => undefined);
  scope.live.clear();
}
/** Kept for the tests' symmetry; a closing no longer outlives the scans it ended. */
export function resumeReferenceScans(): void {}

/** Give the event loop back (a macrotask), so timers, I/O and requests run between slices of work. */
const giveBack = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const stampOf = (st: BigIntStats): string =>
  `${st.size}:${st.mtimeNs}:${st.ctimeNs}:${st.ino}:${st.dev}`;

/** One scan of a Project folder, start to end. */
async function scan(projectRoot: string, scope: ReferenceScanScope): Promise<ScannedEntry[]> {
  const myEpoch = scope.epoch;
  counters.scans += 1;
  const started = tuning.now();
  const deadline = started + tuning.totalMs;
  const result: ScannedEntry[] = [];
  const jobs: ScanJob[] = [];
  const slots = new Map<number, { index: number; path: string; stamp: string | null }>();
  let sliceStart = performance.now();
  const tick = async (): Promise<void> => {
    if (performance.now() - sliceStart >= tuning.sliceMs) {
      await giveBack();
      sliceStart = performance.now();
    }
  };
  const walk = referenceFileEntries(projectRoot);
  for (;;) {
    // the listing (a folder's entries) is the longest step that cannot be cut; each yielded entry is cheap
    const next = walk.next();
    if (next.done) break;
    const entry: ReferenceEntry = next.value;
    counters.listed += 1;
    await tick();
    if (tuning.now() > deadline) {
      result.push({ ...entry, problem: entry.problem ?? "too_slow" });
      continue;
    }
    if (entry.problem) {
      result.push(entry);
      continue;
    }
    const path = join(projectRoot, entry.relative);
    let stamp: string | null = null;
    let racy = true;
    try {
      const st = lstatSync(path, { bigint: true });
      stamp = stampOf(st);
      const newest = Number((st.mtimeNs > st.ctimeNs ? st.mtimeNs : st.ctimeNs) / 1_000_000n);
      racy = newest > started - tuning.racyMs;
    } catch {
      /* the worker reports what it cannot read; there is nothing to remember it by */
    }
    const have = stamp === null ? undefined : remembered.get(path);
    if (have && have.stamp === stamp) {
      // used again: moved to the young end of the memory
      remembered.delete(path);
      remembered.set(path, have);
      counters.hits += 1;
      result.push({ ...entry, names: have.names });
      continue;
    }
    const id = jobs.length;
    jobs.push({
      id,
      path,
      kind: entry.kind,
      maxBytes: REFERENCE_FILE_MAX_BYTES,
    });
    slots.set(id, { index: result.length, path, stamp: racy ? null : stamp });
    result.push({ ...entry }); // filled in when the worker answers
  }
  if (jobs.length === 0) return result;
  counters.read += jobs.length;
  const answers = await runWorker(jobs, deadline, myEpoch, scope);
  for (const [id, slot] of slots) {
    const base = result[slot.index] as ScannedEntry;
    const answered = answers.get(id);
    if (answered === undefined) {
      result[slot.index] = { ...base, problem: answers.failure };
      continue;
    }
    await tick();
    if (answered.ok) {
      // the same names recur in file after file (a key's cards): one string for all of them keeps the memory small
      const names = new Map<string, number>();
      for (const [name, places] of answered.names) names.set(intern(name), places);
      result[slot.index] = { ...base, names };
      if (slot.stamp !== null) remember(slot.path, slot.stamp, names);
    } else {
      result[slot.index] = { ...base, problem: answered.problem as CountProblem };
    }
  }
  return result;
}

type Answers = Map<number, FileScan> & { failure: "too_slow" | "scan_failed" };

/** Hand the jobs to one worker; resolves with what came back by the deadline (or the worker's end), and why the rest did not. */
function runWorker(
  jobs: ScanJob[],
  deadline: number,
  myEpoch: number,
  scope: ReferenceScanScope
): Promise<Answers> {
  const answers = new Map<number, FileScan>() as Answers;
  answers.failure = "scan_failed";
  return new Promise((resolve) => {
    if (myEpoch !== scope.epoch) return resolve(answers);
    let done = false;
    let worker: Worker | undefined;
    const finish = (failure: "too_slow" | "scan_failed") => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      answers.failure = failure;
      if (worker) {
        scope.live.delete(worker);
        void worker.terminate().catch(() => undefined);
      }
      resolve(answers);
    };
    // Neither the timer nor the worker is unref'd: the caller is waiting for this answer, and a one-shot CLI process (the
    // count run in its own process) must not end before it comes. The timer ends the worker at the deadline, closing ends it.
    const timer = setTimeout(() => finish("too_slow"), Math.max(0, deadline - tuning.now()));
    try {
      worker = new Worker(tuning.workerUrl, {
        workerData: { marker: REFERENCE_SCAN_WORKER_MARKER, jobs },
        // one file is parsed at a time: this is the biggest file's tree, not the Project's total
        resourceLimits: { maxOldGenerationSizeMb: 1024 },
      });
      scope.live.add(worker);
    } catch {
      finish("scan_failed");
      return;
    }
    worker.on("message", (message: ScanMessage) => {
      if ("done" in message) {
        finish("scan_failed"); // every job answered: `failure` is only read for the ones that did not
        return;
      }
      answers.set(message.id, message.scan);
    });
    worker.once("error", () => finish("scan_failed"));
    worker.once("exit", () => finish("scan_failed"));
  });
}

export interface Slot {
  running: Promise<ScannedEntry[]> | null;
  pending: Promise<ScannedEntry[]> | null;
}
/**
 * The Project's reference files, scanned. Concurrent callers share scans without ever getting an answer that started before
 * their call (see the top of this file).
 */
export function scanReferenceEntries(
  projectRoot: string,
  scope: ReferenceScanScope = defaultScope
): Promise<ScannedEntry[]> {
  const slots = scope.slots;
  const slot = slots.get(projectRoot) ?? { running: null, pending: null };
  slots.set(projectRoot, slot);
  const start = (): Promise<ScannedEntry[]> => {
    const run = scan(projectRoot, scope).finally(() => {
      if (slot.running === run) slot.running = null;
      if (slot.running === null && slot.pending === null) slots.delete(projectRoot);
    });
    slot.running = run;
    return run;
  };
  if (slot.running === null) return start();
  if (slot.pending !== null) return slot.pending;
  const after = slot.running.then(
    () => undefined,
    () => undefined
  );
  const pending: Promise<ScannedEntry[]> = after.then(() => {
    slot.pending = null;
    return start();
  });
  slot.pending = pending;
  return pending;
}

/** {@link readReferenceCount} without holding the event loop. */
export async function readReferenceCountAsync(
  projectRoot: string,
  target: ReferenceTarget,
  scope?: ReferenceScanScope
): Promise<ReferenceCount> {
  return countFromScan(await scanReferenceEntries(projectRoot, scope), target);
}

/** {@link readReferenceProfile} without holding the event loop. */
export async function readReferenceProfileAsync(
  projectRoot: string,
  key: string,
  scope?: ReferenceScanScope
): Promise<ReferenceProfile> {
  return profileFromScan(await scanReferenceEntries(projectRoot, scope), key);
}
