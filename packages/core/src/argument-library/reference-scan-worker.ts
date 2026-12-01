/**
 * The extraction of card names from one proposal round file or Paper `argument.json` (sci-skills-alignment ticket 19), and
 * the worker thread that runs it for a whole scan so the workbench's event loop never reads or parses these files.
 *
 * THIS FILE IS ALSO THE WORKER'S ENTRY, and is therefore SELF-CONTAINED (no runtime import but `node:fs` and
 * `node:worker_threads`): the app's bundle copies this one compiled file next to `bin.js` (`copy-assets.mjs`, as it does the
 * Version text worker). The patterns and the walk are the ones `references.ts` always had (`references.ts` imports them from
 * here); the guards of the read are `readRegularFile`'s, restated with the file's own `lstat` first: a link or anything that
 * is not a regular file is not opened (a pipe would block the thread), the open is non-blocking and asks the handle again,
 * and a file over `maxBytes` is refused on the handle before a byte is read.
 *
 * What a file yields is only the names that can be a card of some paper (`<key>:<card>`, so they hold a `:`) with how many
 * places each stands in: everything a count or a profile needs, a small fraction of the file.
 */
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { isMainThread, parentPort, workerData } from "node:worker_threads";

/** What a worker started for one scan carries in `workerData`. */
export const REFERENCE_SCAN_WORKER_MARKER = "argelanderspace-reference-scan-worker";

/** The backticked card names of the two upstream scripts; see `references.ts` for why these differ from upstream's. */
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

/**
 * Every string of a JSON value, with the path-free walk the backtick scan needs, in document order. Iterative: a file nested
 * hundreds of thousands deep (which `JSON.parse` accepts) must be walked like any other, never overflow the stack.
 */
function* strings(
  value: unknown,
  skip?: (owner: Record<string, unknown>, key: string) => boolean
): Generator<string> {
  const todo: unknown[] = [value];
  while (todo.length > 0) {
    const next = todo.pop();
    if (typeof next === "string") yield next;
    else if (Array.isArray(next)) {
      for (let i = next.length - 1; i >= 0; i -= 1) todo.push(next[i]);
    } else if (typeof next === "object" && next !== null) {
      const owner = next as Record<string, unknown>;
      const entries = Object.entries(owner);
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        const [key, item] = entries[i] as [string, unknown];
        if (skip?.(owner, key)) continue;
        todo.push(item);
      }
    }
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Why a file has no count (the `ReferenceFile.problem` values a read of it can give). */
export type ScanProblem =
  | "unreadable"
  | "not_json"
  | "bad_shape"
  | "unknown_version"
  | "symbolic_link"
  | "not_regular_file"
  | "too_large";

/** The shape check of a proposal round file: an object with a `cards` array, version 1 or absent. */
export function proposalShape(value: unknown): ScanProblem | null {
  if (!isObject(value) || !Array.isArray(value.cards)) return "bad_shape";
  if (value.version !== undefined && value.version !== 1) return "unknown_version";
  return null;
}

/** The shape check of a Paper's argument file: an object with an `arguments` array, version 1 or absent. */
export function paperShape(value: unknown): ScanProblem | null {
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

/** The result for one file: the names that can be a card (with their number of places), or why it cannot be counted. */
export type FileScan =
  | { ok: true; names: [string, number][] }
  | { ok: false; problem: ScanProblem };

/** One file, read under the guards above, parsed, shape-checked and reduced to its card names. Never throws. */
export function scanFile(path: string, kind: "proposal" | "paper", maxBytes: number): FileScan {
  try {
    return scanFileUnguarded(path, kind, maxBytes);
  } catch {
    // whatever a file does to the walk (a memory limit, a stack, a getter), it is that file's problem: it cannot be read
    // into a count, and the files after it are scanned as if it had been an ordinary unreadable one
    return { ok: false, problem: "unreadable" };
  }
}

function scanFileUnguarded(path: string, kind: "proposal" | "paper", maxBytes: number): FileScan {
  let text: string;
  let fd: number | undefined;
  try {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) return { ok: false, problem: "symbolic_link" };
    if (!stat.isFile()) return { ok: false, problem: "not_regular_file" };
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    const handle = fstatSync(fd);
    // swapped for something else since the `lstat`: `readRegularFile` refuses it with an error, which counts as unreadable
    if (!handle.isFile()) return { ok: false, problem: "unreadable" };
    if (handle.size > maxBytes) return { ok: false, problem: "too_large" };
    const bytes = readBounded(fd, handle.size, maxBytes);
    if (bytes === null) return { ok: false, problem: "too_large" };
    text = bytes.toString("utf8");
  } catch (err) {
    // a file gone since it was listed reads as unreadable, as it does in the synchronous count
    return {
      ok: false,
      problem: (err as { code?: unknown }).code === "ETOOBIG" ? "too_large" : "unreadable",
    };
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        /* nothing to do */
      }
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, problem: "not_json" };
  }
  const problem = kind === "proposal" ? proposalShape(parsed) : paperShape(parsed);
  if (problem !== null) return { ok: false, problem };
  const counts = new Map<string, number>();
  for (const name of kind === "proposal" ? namesInProposal(parsed) : namesInPaperArgument(parsed))
    if (name.includes(":")) counts.set(name, (counts.get(name) ?? 0) + 1);
  return { ok: true, names: [...counts] };
}

/** The open file's bytes up to the size its handle reported (never to the end of a file that has grown); `null`: more than `maxBytes`. */
function readBounded(fd: number, size: number, maxBytes: number): Buffer | null {
  if (size > 0) {
    const out = Buffer.allocUnsafe(size);
    let filled = 0;
    while (filled < size) {
      const n = readSync(fd, out, filled, size - filled, null);
      if (n === 0) break;
      filled += n;
    }
    return filled === size ? out : out.subarray(0, filled);
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, maxBytes + 1 - total));
    const n = readSync(fd, chunk, 0, chunk.length, null);
    if (n === 0) break;
    total += n;
    if (total > maxBytes) return null;
    chunks.push(chunk.subarray(0, n));
  }
  return Buffer.concat(chunks, total);
}

/** One job the main thread hands the worker, and what comes back for it. */
export interface ScanJob {
  id: number;
  path: string;
  kind: "proposal" | "paper";
  maxBytes: number;
}
export type ScanMessage = { id: number; scan: FileScan } | { done: true };

// The worker side: the jobs come in `workerData`; each result goes back as soon as it is done, so a scan that is stopped
// at its time limit has still delivered everything it finished.
if (
  !isMainThread &&
  parentPort &&
  (workerData as { marker?: string } | null)?.marker === REFERENCE_SCAN_WORKER_MARKER
) {
  const { jobs } = workerData as { jobs: ScanJob[] };
  for (const job of jobs)
    parentPort.postMessage({
      id: job.id,
      scan: scanFile(job.path, job.kind, job.maxBytes),
    } satisfies ScanMessage);
  parentPort.postMessage({ done: true } satisfies ScanMessage);
}
