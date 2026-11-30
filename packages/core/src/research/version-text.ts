/**
 * The paragraphs of a Version's text (ticket 15): `sections/*.tex` in name order, cut into paragraphs the way upstream
 * `write-paper/scripts/paper.mjs` does (`version-text-worker.ts`). Two steps:
 *
 * 1. READ (`sectionFiles`, bounded, read only): `sections/` is `lstat`ed first and a link is not followed; the `.tex` files are
 *    taken through `readBytesUnderRoot` with a size limit each and together. Anything that cannot be taken, or more files than the
 *    bound, means NO count is given (a partial count would be read as the whole), and the cause is one category, never "absent"
 *    unless there is truly no `sections/` or no `.tex` in it.
 * 2. COMPUTE (`computeParagraphs`): upstream's patterns on the text, NOT on the event loop: in a worker thread with a time
 *    limit (`PAPER_LIMITS.textComputeMs`). Past it the worker is ended and the answer is `too_slow`, an honest "not given" and
 *    nothing else about the Version is held up. At most `maxWorkers` run at once (the rest wait, the waiting is not part of the
 *    limit but is itself bounded). A computation that fails (no worker file, a crash, no answer, out of memory) is
 *    `not_computed`, which has nothing to do with any file and is not remembered. An answer is kept in memory by the input's
 *    digest (not on disk; a `too_slow` for a minute only), and a second request for the same input waits for the first one's
 *    worker instead of starting another.
 */
import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import {
  PAPER_LIMITS,
  type VersionParagraph,
  type VersionText,
  type VersionTextCause,
} from "@argelanderspace/contracts";
import { type PinnedRoot, readBytesUnderRoot } from "./file.js";
import { entriesOf } from "./folder-entries.js";
import { code, decode } from "./proposals.js";
import { VERSION_TEXT_WORKER_MARKER } from "./version-text-worker.js";

export { paragraphsOf, prose, wordCount } from "./version-text-worker.js";

type Incomplete = Extract<VersionText, { state: "incomplete" }>;
type SectionFiles =
  | { state: "absent" }
  | Incomplete
  | { state: "files"; files: { name: string; text: string }[] };

const incomplete = (cause: VersionTextCause, reason: string, file?: string): Incomplete => ({
  state: "incomplete",
  cause,
  reason,
  ...(file !== undefined ? { file } : {}),
});

const byName = (a: { name: string }, b: { name: string }): number =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

/** The `.tex` files of a Version's `sections/` (`dir` is the Version's folder, `pinned` the Project root pinned by the caller). */
export function sectionFiles(
  pinned: PinnedRoot,
  paper: string,
  version: string,
  dir: string
): SectionFiles {
  const at = join(dir, "sections");
  try {
    const stat = lstatSync(at);
    if (stat.isSymbolicLink())
      return incomplete("sections_link", "sections/ is a symbolic link: it is not followed");
    if (!stat.isDirectory()) return incomplete("sections_not_folder", "sections is not a folder");
  } catch (err) {
    const c = code(err);
    return c === "ENOENT" || c === "ENOTDIR"
      ? { state: "absent" }
      : incomplete("unlisted", `sections/ cannot be looked at (${c})`);
  }
  const listing = entriesOf(at, PAPER_LIMITS.maxSectionEntries);
  if ("error" in listing)
    return listing.error === "ENOENT"
      ? { state: "absent" }
      : incomplete("unlisted", `sections/ cannot be listed (${listing.error})`);
  const names = listing.entries.filter((e) => e.name.endsWith(".tex")).sort(byName);
  // the bound is on the `.tex` files; other names (a backup, a build leftover) only count toward the listing's own bound
  if (names.length > PAPER_LIMITS.maxSectionFiles)
    return incomplete(
      "too_many_files",
      `sections/ holds more than ${PAPER_LIMITS.maxSectionFiles} .tex files`
    );
  if (listing.more)
    return incomplete(
      "too_many_entries",
      `sections/ holds more than ${PAPER_LIMITS.maxSectionEntries} entries: it is not listed whole`
    );
  if (names.length === 0) return { state: "absent" };
  const files: { name: string; text: string }[] = [];
  let total = 0;
  for (const { name, kind } of names) {
    if (kind !== "file")
      return incomplete(
        "file_problem",
        `sections/${name} is ${kind === "link" ? "a symbolic link" : "not a regular file"}`,
        name
      );
    const read = readBytesUnderRoot(pinned.real, ["papers", paper, version, "sections", name], {
      maxBytes: PAPER_LIMITS.sectionFileMaxBytes,
      pinned,
    });
    if (!read.ok) {
      const kindOf = read.problem?.kind;
      if (kindOf === "too_large")
        return incomplete(
          "too_large",
          `sections/${name} is over ${PAPER_LIMITS.sectionFileMaxBytes} bytes`,
          name
        );
      if (read.status === "binary" || kindOf === "not_utf8")
        return incomplete("not_utf8", `sections/${name} is not UTF-8`, name);
      if (
        read.status === "multiple_links" ||
        kindOf === "symbolic_link" ||
        kindOf === "not_regular_file"
      )
        return incomplete(
          "file_problem",
          `sections/${name} cannot be taken (${read.status === "multiple_links" ? "several hard links" : (kindOf ?? read.status)})`,
          name
        );
      return incomplete(
        "unreadable",
        `sections/${name} cannot be read (${read.problem?.kind === "unreadable" ? read.problem.code : read.status})`,
        name
      );
    }
    total += read.bytes.length;
    if (total > PAPER_LIMITS.sectionsTotalMaxBytes)
      return incomplete(
        "too_large_total",
        `the .tex files of sections/ together are over ${PAPER_LIMITS.sectionsTotalMaxBytes} bytes`
      );
    const text = decode(read.bytes);
    if (text.state !== "ok") return incomplete("not_utf8", `sections/${name} is not UTF-8`, name);
    files.push({ name, text: text.value });
  }
  return { state: "files", files };
}

// ---------------------------------------------------------------------------------------------------------------- //
// the computation, off the event loop

/** The worker's file next to this module: `src/…ts` in the tests, `dist/research/…js` after `tsc`, and `dist/…js` beside the app's bundle. */
const WORKER_URL = new URL(
  import.meta.url.endsWith(".ts") ? "./version-text-worker.ts" : "./version-text-worker.js",
  import.meta.url
);

type Computed = Extract<VersionText, { state: "ok" }> | Incomplete;

const tooSlow = (): Incomplete =>
  incomplete(
    "too_slow",
    `the counts took longer than ${PAPER_LIMITS.textComputeMs} ms to work out and were stopped`
  );

/** The knobs of the computation; tests turn them (a clock, a worker file), nothing else does. */
export interface VersionTextTuning {
  /** Workers alive at the same time; the rest of the inputs wait their turn. */
  maxWorkers: number;
  /** How long one input may wait for its turn; past it that input is `not_computed` (the waiting is not part of `limitMs`). */
  maxQueueMs: number;
  /** How long a `too_slow` answer is remembered; after it the same input is worked out once more. */
  tooSlowTtlMs: number;
  now: () => number;
  workerUrl: URL;
}
const DEFAULTS: VersionTextTuning = {
  maxWorkers: 2,
  maxQueueMs: 10_000,
  tooSlowTtlMs: 60_000,
  now: () => Date.now(),
  workerUrl: WORKER_URL,
};
let tuning: VersionTextTuning = { ...DEFAULTS };
/** For tests: change some knobs; `undefined` puts all of them back. */
export function tuneVersionText(next?: Partial<VersionTextTuning>): void {
  tuning = { ...DEFAULTS, ...next };
}

const CACHE_LIMIT = 16;
const settled = new Map<string, { value: Computed; at: number }>();
const running = new Map<string, Promise<Computed>>();
const live = new Set<Worker>();
const waiting: { go: () => void; drop: () => void }[] = [];

const digestOf = (files: { name: string; text: string }[]): string => {
  const hash = createHash("sha256");
  for (const f of files)
    hash.update(`${f.name.length}:${f.name}\n${f.text.length}:`).update(f.text);
  return hash.digest("hex");
};

/** End every worker at work and let the ones waiting go as `not_computed` (the workbench is closing). */
export function stopVersionTextWorkers(): void {
  for (const w of [...live]) void w.terminate().catch(() => undefined);
  live.clear();
  for (const w of waiting.splice(0)) w.drop();
}

const notComputed = (why: string): Incomplete => incomplete("not_computed", why);

/** A short, path-free name for what went wrong inside the worker. */
function errorWhy(err: unknown): string {
  const e = err as { code?: unknown; name?: unknown } | null;
  if (e?.code === "ERR_WORKER_OUT_OF_MEMORY" || /memory|heap/i.test(String(err)))
    return "the counts ran out of memory";
  const tag = typeof e?.code === "string" ? e.code : typeof e?.name === "string" ? e.name : "error";
  return `the counts failed (${tag.slice(0, 40)})`;
}

function startWorker(files: { name: string; text: string }[], limitMs: number): Promise<Computed> {
  return new Promise((resolve) => {
    let done = false;
    let worker: Worker | undefined;
    const finish = (value: Computed) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (worker) {
        live.delete(worker);
        void worker.terminate().catch(() => undefined);
      }
      resolve(value);
    };
    // unref'd: a calculation under way never keeps the process from ending
    const timer = setTimeout(() => finish(tooSlow()), limitMs);
    timer.unref();
    try {
      worker = new Worker(tuning.workerUrl, {
        workerData: { marker: VERSION_TEXT_WORKER_MARKER, files },
        resourceLimits: { maxOldGenerationSizeMb: 512 },
      });
      live.add(worker);
    } catch (err) {
      finish(notComputed(`the counts could not be started (${code(err)})`));
      return;
    }
    worker.once("message", (paragraphs: VersionParagraph[]) => finish({ state: "ok", paragraphs }));
    worker.once("error", (err) => finish(notComputed(errorWhy(err))));
    worker.once("exit", () => finish(notComputed("the counts ended without an answer")));
    // after the listeners: a 'message' listener takes a hold on the port again, which would keep the process waiting
    worker.unref();
  });
}

let active = 0;
/** Run `start` when fewer than `maxWorkers` are at work; wait at most `maxQueueMs` for the turn. */
function inTurn(files: { name: string; text: string }[], limitMs: number): Promise<Computed> {
  return new Promise((resolve) => {
    const release = () => {
      active -= 1;
      const next = waiting.shift();
      if (next) next.go();
    };
    const run = () => {
      active += 1;
      void startWorker(files, limitMs).then((v) => {
        release();
        resolve(v);
      });
    };
    if (active < tuning.maxWorkers) return run();
    const entry = {
      go: () => {
        clearTimeout(timer);
        run();
      },
      drop: () => {
        clearTimeout(timer);
        resolve(notComputed("the workbench is closing"));
      },
    };
    const timer = setTimeout(() => {
      const at = waiting.indexOf(entry);
      if (at >= 0) waiting.splice(at, 1);
      resolve(
        notComputed(
          "the counts waited too long for their turn (other Versions were being worked out)"
        )
      );
    }, tuning.maxQueueMs);
    timer.unref();
    waiting.push(entry);
  });
}

/**
 * The paragraphs of these files, worked out in a worker thread within `limitMs` (the wait for a turn, at most `maxQueueMs`, is
 * not part of it). The same input asked for again is answered from memory or from the run already under way. A `too_slow` is
 * remembered for a minute only, then tried once more; a `not_computed` (the computation itself failed) is never remembered.
 */
export function computeParagraphs(
  files: { name: string; text: string }[],
  limitMs: number = PAPER_LIMITS.textComputeMs
): Promise<Computed> {
  const key = `${limitMs}:${digestOf(files)}`;
  const have = settled.get(key);
  if (have) {
    settled.delete(key);
    if (have.value.state === "ok" || tuning.now() - have.at < tuning.tooSlowTtlMs) {
      settled.set(key, have);
      return Promise.resolve(have.value);
    }
  }
  const going = running.get(key);
  if (going) return going;
  const run = inTurn(files, limitMs).then((value) => {
    running.delete(key);
    if (value.state === "ok" || value.cause === "too_slow") {
      settled.set(key, { value, at: tuning.now() });
      if (settled.size > CACHE_LIMIT) settled.delete(settled.keys().next().value as string);
    }
    return value;
  });
  running.set(key, run);
  return run;
}

/** The text of one Version: its section files taken, then the paragraphs worked out off the event loop. */
export async function readVersionText(
  pinned: PinnedRoot,
  paper: string,
  version: string,
  dir: string,
  limitMs?: number
): Promise<VersionText> {
  const taken = sectionFiles(pinned, paper, version, dir);
  if (taken.state !== "files") return taken;
  return computeParagraphs(taken.files, limitMs);
}
