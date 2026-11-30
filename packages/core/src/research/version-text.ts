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
 *    nothing else about the Version is held up. The answer is kept in memory by the input's digest (not on disk), and a second
 *    request for the same input waits for the first one's worker instead of starting another.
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
    if (!stat.isDirectory())
      return incomplete("sections_not_folder", "sections is not a folder");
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

const TOO_SLOW: Incomplete = incomplete(
  "too_slow",
  `the counts took longer than ${PAPER_LIMITS.textComputeMs} ms to work out and were stopped`
);

const CACHE_LIMIT = 16;
const settled = new Map<string, Computed>();
const running = new Map<string, Promise<Computed>>();

const digestOf = (files: { name: string; text: string }[]): string => {
  const hash = createHash("sha256");
  for (const f of files) hash.update(`${f.name.length}:${f.name}\n${f.text.length}:`).update(f.text);
  return hash.digest("hex");
};

function startWorker(files: { name: string; text: string }[], limitMs: number): Promise<Computed> {
  return new Promise((resolve) => {
    let done = false;
    let worker: Worker;
    const finish = (value: Computed) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void worker?.terminate().catch(() => undefined);
      resolve(value);
    };
    const timer = setTimeout(() => finish(TOO_SLOW), limitMs);
    try {
      worker = new Worker(WORKER_URL, {
        workerData: { marker: VERSION_TEXT_WORKER_MARKER, files },
        resourceLimits: { maxOldGenerationSizeMb: 512 },
      });
    } catch (err) {
      finish(incomplete("unreadable", `the counts could not be started (${code(err)})`));
      return;
    }
    worker.once("message", (paragraphs: VersionParagraph[]) =>
      finish({ state: "ok", paragraphs })
    );
    worker.once("error", (err) =>
      finish(
        /memory|heap/i.test(String(err)) ? TOO_SLOW : incomplete("unreadable", "the counts failed")
      )
    );
    worker.once("exit", () => finish(incomplete("unreadable", "the counts ended without an answer")));
  });
}

/**
 * The paragraphs of these files, worked out in a worker thread within `limitMs`. The same input asked for again is answered from
 * memory (also a `too_slow`, so a pathological file is not tried again and again) or from the run already under way.
 */
export function computeParagraphs(
  files: { name: string; text: string }[],
  limitMs: number = PAPER_LIMITS.textComputeMs
): Promise<Computed> {
  const key = `${limitMs}:${digestOf(files)}`;
  const have = settled.get(key);
  if (have) {
    settled.delete(key);
    settled.set(key, have);
    return Promise.resolve(have);
  }
  const going = running.get(key);
  if (going) return going;
  const run = startWorker(files, limitMs).then((value) => {
    running.delete(key);
    // a failure to START or an unexpected end is not remembered: only an answer or a timeout is a property of the input
    if (value.state === "ok" || value.cause === "too_slow") {
      settled.set(key, value);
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
