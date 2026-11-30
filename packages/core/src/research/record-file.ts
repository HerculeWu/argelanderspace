/**
 * Writing the progress record (sci-skills-alignment ticket 13; contracts「与 sci-skills 对齐」第四款). The rules of the file:
 *
 * - The file is the authority. A write is `read → plan → check → re-read → rename`, and it is refused whenever the file is
 *   not exactly what the writer read: the writer's `expectedFingerprint` is the content fingerprint of the bytes it was
 *   shown (an agent writes the same file all the time, so this is the normal case, not an error).
 * - Only a regular file is written: a symbolic link (the file or a folder on the way), a pipe, a device, a file with several
 *   hard links (a rename would silently cut the other names loose from the data) or one that cannot be read are refused,
 *   and nothing is repaired, reset or written.
 * - The candidate goes to a temporary file in the SAME folder, created exclusively (`wx`, so a planted entry is never
 *   followed), given the original's permission bits, checked by the caller (`check(path)`: the bundled `progress.mjs
 *   check` runs on those very bytes), and only then renamed over the record. A failure at any step tries to remove the temporary
 *   file and leaves the record as it was; when the temporary file cannot be removed the result names it (nothing claims it is gone).
 * - Inside this process writes of one file are serialized; across processes a second writer is not supported (no lock),
 *   which the re-read just before the rename narrows but cannot close.
 */
import { randomBytes } from "node:crypto";
import {
  accessSync,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  PROPOSALS_DIR,
  type ProposalWriteReason,
  RESEARCH_LIMITS,
} from "@argelanderspace/contracts";
import { pinRoot } from "./file.js";
import { code } from "./proposals.js";
import { recordFingerprint } from "./record.js";

const BOM = "﻿";

export type RecordRead =
  | {
      ok: true;
      path: string;
      bytes: Buffer;
      text: string;
      bom: boolean;
      fingerprint: string;
      mode: number;
      identity: string;
    }
  | { ok: false; status: "no_record" | "unreadable"; detail: string; kind?: string };

const unreadable = (kind: string, detail: string): RecordRead => ({
  ok: false,
  status: "unreadable",
  kind,
  detail,
});

/**
 * The record's bytes for a write, the strict way: every folder on the way is a real folder (no link), the file is opened
 * `O_NOFOLLOW` and everything is asked of the handle (a regular file, one hard link, within the size limit), then the path
 * must still name the opened file. Absent only for ENOENT.
 */
export function readRecordForWrite(projectRoot: string, name: string, file: string): RecordRead {
  const pinned = pinRoot(projectRoot);
  if (pinned === null) return unreadable("unreadable", "the Project folder cannot be read");
  let here = pinned.real;
  for (const part of [PROPOSALS_DIR, name]) {
    here = join(here, part);
    try {
      const stat = lstatSync(here);
      if (stat.isSymbolicLink())
        return unreadable("symbolic_link", `${part} is a symbolic link: it is not followed`);
      if (!stat.isDirectory()) return unreadable("not_regular_file", `${part} is not a folder`);
    } catch (err) {
      return code(err) === "ENOENT"
        ? {
            ok: false,
            status: "no_record",
            detail: "there is no progress record: the proposal folder is not there",
          }
        : unreadable("unreadable", `${part} cannot be read (${code(err)})`);
    }
  }
  const path = join(here, file);
  let fd: number | undefined;
  try {
    const named = lstatSync(path);
    if (named.isSymbolicLink())
      return unreadable("symbolic_link", `${file} is a symbolic link: it is not written through`);
    if (!named.isFile()) return unreadable("not_regular_file", `${file} is not a regular file`);
    fd = openSync(
      path,
      constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0)
    );
    const handle = fstatSync(fd);
    if (!handle.isFile()) return unreadable("not_regular_file", `${file} is not a regular file`);
    if (handle.nlink > 1)
      return unreadable(
        "multiple_links",
        `${file} has ${handle.nlink} hard links: a write would cut the other names loose from the data, so it is refused`
      );
    if (handle.size > RESEARCH_LIMITS.fileMaxBytes)
      return unreadable(
        "too_large",
        `${file} is larger than ${RESEARCH_LIMITS.fileMaxBytes} bytes`
      );
    if (`${handle.dev}:${handle.ino}` !== `${named.dev}:${named.ino}`)
      return unreadable("changed_while_reading", `${file} was replaced while it was opened`);
    const bytes = readFileSync(fd);
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      return unreadable("not_utf8", `${file} is not UTF-8 text`);
    }
    const bom = text.startsWith(BOM);
    return {
      ok: true,
      path,
      bytes,
      text: bom ? text.slice(1) : text,
      bom,
      fingerprint: recordFingerprint(bytes),
      mode: handle.mode & 0o7777,
      identity: `${handle.dev}:${handle.ino}`,
    };
  } catch (err) {
    if (code(err) === "ENOENT")
      return {
        ok: false,
        status: "no_record",
        detail: `there is no ${file}: the agent builds the record (implement-proposal's init)`,
      };
    return unreadable(
      code(err) === "ELOOP" ? "symbolic_link" : "unreadable",
      `${file} cannot be read (${code(err)})`
    );
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** The seams a test replaces to make a step fail (a full disk, a rename refused); the defaults are the node calls. */
export interface RecordWriteIo {
  /** Create the temporary file exclusively; returns its descriptor. */
  create(path: string, mode: number): number;
  write(fd: number, bytes: Buffer): void;
  rename(from: string, to: string): void;
}

const nodeIo: RecordWriteIo = {
  create(path, mode) {
    const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, mode);
    try {
      fchmodSync(fd, mode);
    } catch (err) {
      closeSync(fd);
      throw err;
    }
    return fd;
  },
  write(fd, bytes) {
    let at = 0;
    while (at < bytes.length) at += writeSync(fd, bytes, at, bytes.length - at);
    fsyncSync(fd);
  },
  rename: renameSync,
};

const writable = (path: string): boolean => {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

/** A queue per file: two writes of one file in this process never interleave. */
const queues = new Map<string, Promise<unknown>>();
export function serialized<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.then(work, work);
  const tail = next.catch(() => undefined);
  queues.set(key, tail);
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return next;
}

/**
 * What a check says of the candidate against what it said of the record as it is (the write may add no finding). A finding is
 * its error text with the Project path taken out (the caller does that) and its place folded away: a leading `line 12:` and
 * any `line 12` inside the text read as `line N`, whitespace runs as one space. The comparison is of SETS of these texts: a
 * finding the record already had, moved to another line by the write, is not new; the same finding worded differently
 * because of the write (another card id, another number) is a new one. A finding that was already there twice and is there
 * twice still is not new; one more of identical text is not counted (the set cannot tell it), which is why the text always
 * names what it is about.
 */
export function findingKey(line: string): string {
  return line
    .replace(/^error:\s*(?:<record>:\s*)?/, "")
    .replace(/^line \d+:\s*/, "")
    .replace(/\bline \d+\b/g, "line N")
    .replace(/\s+/g, " ")
    .trim();
}

export function diffFindings(
  candidate: readonly string[],
  original: readonly string[]
): { added: string[]; existing: string[] } {
  const had = new Set(original.map(findingKey));
  const added = candidate.filter((l) => !had.has(findingKey(l)));
  const seen = new Set<string>();
  const existing = original.filter((l) => {
    const k = findingKey(l);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { added, existing };
}

export type CommitVerdict =
  | {
      ok: true;
      /** The findings the record already had (the write added none): shown to the user, never a reason to refuse. */
      existingFindings?: string[];
    }
  | {
      ok: false;
      findings: string[];
      /** The check did not run to a verdict (no bundled script, a timeout, an interruption): not a finding about the record. */
      unavailable?: true;
    };

export type RecordCommitResult =
  | { ok: true; written: boolean; fingerprint: string; existingFindings: string[] }
  | {
      ok: false;
      status:
        | "changed"
        | "no_record"
        | "unreadable"
        | "not_allowed"
        | "check_failed"
        | "unavailable"
        | "error";
      detail: string;
      /** `not_allowed`: `read_only_file` (the record has no write permission); `unavailable`: `check_unavailable`. */
      reason?: ProposalWriteReason;
      line?: number;
      /** The fingerprint the file has now (`changed`). */
      fingerprint?: string;
      kind?: string;
      findings?: string[];
    };

export interface RecordCommitOptions {
  projectRoot: string;
  name: string;
  file: string;
  /** What the writer read; null: it did not read (a card's own check has already bound the content). */
  expectedFingerprint: string | null;
  /** The candidate text (without the BOM) for the file as it is now, or the reason not to write. */
  plan(read: Extract<RecordRead, { ok: true }>): { ok: true; text: string } | PlanRefusal;
  /** Check the candidate where it lies (the bundled `progress check` on that file); refused: nothing is renamed. */
  check(candidatePath: string, original: Extract<RecordRead, { ok: true }>): Promise<CommitVerdict>;
  /** `false`: do everything but the rename and remove the temporary file (the preview). */
  commit: boolean;
  io?: RecordWriteIo;
}

/** The refusal of the plan, as the commit reports it. */
export type PlanRefusal = {
  ok: false;
  status: string;
  detail: string;
  reason?: string;
  line?: number;
  /** `not_a_decision`: the word or mark the reader takes for "not decided". */
  trigger?: string;
};

export async function commitRecord(
  options: RecordCommitOptions
): Promise<RecordCommitResult | (PlanRefusal & { planRefusal: true })> {
  const io = options.io ?? nodeIo;
  const target = join(options.projectRoot, PROPOSALS_DIR, options.name, options.file);
  return serialized(target, async () => {
    const first = readRecordForWrite(options.projectRoot, options.name, options.file);
    if (!first.ok)
      return first.status === "no_record"
        ? { ok: false, status: "no_record", detail: first.detail }
        : {
            ok: false,
            status: "unreadable",
            detail: first.detail,
            ...(first.kind ? { kind: first.kind } : {}),
          };
    if (options.expectedFingerprint !== null && first.fingerprint !== options.expectedFingerprint)
      return {
        ok: false,
        status: "changed",
        detail: "the record changed since you read it: read it again; nothing was written",
        fingerprint: first.fingerprint,
      };
    // A record the user (or the system) made read-only is read-only: no permission is changed and no other file is renamed over
    // it. Either no write bit at all, or the process cannot write it (a root process would pass the second test alone).
    const readOnly = (first.mode & 0o222) === 0 || !writable(first.path);
    if (readOnly)
      return {
        ok: false,
        status: "not_allowed",
        reason: "read_only_file",
        detail: `${options.file} is read-only (no write permission): nothing is written, and its permissions are not changed`,
      };
    const planned = options.plan(first);
    if (!planned.ok) return { ...planned, planRefusal: true as const };
    const candidate = Buffer.from(`${first.bom ? BOM : ""}${planned.text}`, "utf8");
    const dir = dirname(first.path);
    const tmp = join(dir, `.${options.file}.${randomBytes(8).toString("hex")}.tmp`);
    let fd: number | null = null;
    /** Closes and removes the temporary file; the words to add to a detail when it could not be removed (else ''). */
    const cleanup = (): string => {
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          /* closed or never open */
        }
        fd = null;
      }
      try {
        rmSync(tmp, { force: true });
        return "";
      } catch (err) {
        // the original failure is the one to report, and the leftover file is named: nothing claims it is gone
        return ` The temporary file ${basename(tmp)} could not be removed (${code(err)}) and is left beside the record: delete it by hand.`;
      }
    };
    try {
      fd = io.create(tmp, first.mode);
      io.write(fd, candidate);
      closeSync(fd);
      fd = null;
      const verdict = await options.check(tmp, first);
      if (!verdict.ok) {
        const left = cleanup();
        if (verdict.unavailable)
          return {
            ok: false,
            status: "unavailable",
            reason: "check_unavailable",
            detail: `the bundled progress check could not be run, so the new record was not checked and nothing was written (this says nothing about the record itself).${left}`,
            findings: verdict.findings,
          };
        return {
          ok: false,
          status: "check_failed",
          detail: `the bundled progress check would not pass on the new record; nothing was written.${left}`,
          findings: verdict.findings,
        };
      }
      if (!options.commit) {
        cleanup();
        return {
          ok: true,
          written: false,
          fingerprint: recordFingerprint(candidate),
          existingFindings: verdict.existingFindings ?? [],
        };
      }
      // the last look before the rename: it is still the file that was planned from
      const again = readRecordForWrite(options.projectRoot, options.name, options.file);
      if (!again.ok) {
        cleanup();
        return {
          ok: false,
          status: again.status === "no_record" ? "no_record" : "unreadable",
          detail: `${again.detail}; nothing was written`,
          ...("kind" in again && again.kind ? { kind: again.kind } : {}),
        };
      }
      if (again.fingerprint !== first.fingerprint || again.identity !== first.identity) {
        cleanup();
        return {
          ok: false,
          status: "changed",
          detail:
            "the record changed while the new one was being checked: read it again; nothing was written",
          fingerprint: again.fingerprint,
        };
      }
      io.rename(tmp, first.path);
      return {
        ok: true,
        written: true,
        fingerprint: recordFingerprint(candidate),
        existingFindings: verdict.existingFindings ?? [],
      };
    } catch (err) {
      const left = cleanup();
      return {
        ok: false,
        status: "error",
        detail: options.commit
          ? `the record could not be written (${code(err)}): ${(err as Error).message}; the record is as it was.${left}`
          : `while the new lines were being checked, a temporary file could not be made or removed beside the record (${code(err)}: ${(err as Error).message}): writing them there would fail the same way. Nothing was written and the record is as it was.${left}`,
      };
    }
  });
}
