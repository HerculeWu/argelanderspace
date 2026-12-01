/**
 * The Argument Library's link list (sci-skills-alignment ticket 08; ADR 0017, contracts「与 sci-skills 对齐」第一款):
 * `<dataDir>/argument-library/links.json`, the file `library.mjs merge` rebuilds `library.json` from. The format is
 * upstream's (`build-argument-library/merging.md`: `papers`, `links`, `notes`); it is the whole of the user's judgement
 * about which Works are in the library and how they connect, so it is never reset and never overwritten without the
 * writer having read what it replaces.
 *
 * Where it lives and why that name: it must be inside `argument-library/` (the bundled script runner only accepts a link
 * list there, with the member folders below it), and the name can never be a paper's folder (`encodeCiteKeyForFolder`
 * refuses every name ending in `.json`), `library.json`, `shorts` or `writing`. The paper-folder watch skips it (a name
 * that is not a canonical folder name); its own change is `argument-library.changed` with part `links`.
 *
 * Reading is tolerant of what a person or an agent may have written and strict about what it cannot use: a file that
 * cannot be read, is not JSON or has no usable `papers`/`links`/`notes` is reported as such with its problems, and a write
 * on top of it is refused ({@link LinkListWriteOutcome} `unusable`) — it is neither reset nor repaired. A member's key is
 * stored whatever it is; whether the upstream script accepts it is for the read to report. Unknown keys of the file, of a
 * member, a link or a note ride along untouched when the file is rewritten.
 *
 * Writes are the same text sci-skills writes (`JSON.stringify(value, null, 2)` and a newline), to a same-directory
 * temporary file renamed over the target; a change that leaves the bytes as they are writes nothing. The caller holds the
 * argument-library lock; a write from another process at the same moment is unsupported (I013), as for `argument.json`.
 */
import { randomBytes } from "node:crypto";
import { closeSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  ARGUMENT_LIBRARY_READ_LIMITS,
  LINK_LIST_FILE,
  LINK_ROLES,
  type Link,
  type MemberEntry,
  type Note,
  readLimitText,
} from "@argelanderspace/contracts";
import { readRegularFile } from "../regular-file.js";
import { argumentFingerprint, argumentLibraryDir } from "./store.js";

export const linkListPath = (dataDir: string): string =>
  join(argumentLibraryDir(dataDir), LINK_LIST_FILE);

/** The parts of the file the workbench works with. */
export interface LinkListContent {
  papers: MemberEntry[];
  links: Link[];
  notes: Note[];
}

export type LinkListRead =
  | { state: "absent" }
  | {
      state: "ok";
      fingerprint: string;
      /** The parsed file, every key of it: what a rewrite starts from. */
      raw: Record<string, unknown>;
      list: LinkListContent;
    }
  | {
      state: "invalid";
      fingerprint: string | null;
      reason: "unreadable" | "too_large" | "not_json" | "shape";
      problems: string[];
    };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const q = (v: unknown): string => JSON.stringify(v);

function endProblem(end: unknown, where: string, out: string[]): void {
  if (!isObject(end) || !isText(end.paper) || !isText(end.card))
    out.push(`${where} needs "paper" and "card"`);
}

/** What stops this parsed value from being a link list the workbench can edit; empty when it is usable. */
export function linkListProblems(value: unknown): string[] {
  if (!isObject(value) || !Array.isArray(value.papers)) return ["no `papers` array"];
  const problems: string[] = [];
  const keys = new Set<string>();
  value.papers.forEach((paper, i) => {
    const where = `papers[${i}]`;
    if (!isObject(paper) || !isText(paper.key)) {
      problems.push(`${where}: no "key"`);
      return;
    }
    if (keys.has(paper.key)) problems.push(`${where}: duplicate key ${q(paper.key)}`);
    keys.add(paper.key);
    if (!isText(paper.dir)) problems.push(`${where}: no "dir" path`);
    if (paper.label !== undefined && typeof paper.label !== "string")
      problems.push(`${where}: "label" must be a string`);
    if (paper.year !== undefined && !Number.isInteger(paper.year))
      problems.push(`${where}: "year" must be an integer`);
  });
  for (const field of ["links", "notes"] as const) {
    if (value[field] !== undefined && !Array.isArray(value[field]))
      problems.push(`\`${field}\` is not an array`);
  }
  if (Array.isArray(value.links))
    value.links.forEach((link, i) => {
      const where = `links[${i}]`;
      if (!isObject(link)) {
        problems.push(`${where} is not an object`);
        return;
      }
      endProblem(link.from, `${where}.from`, problems);
      endProblem(link.to, `${where}.to`, problems);
      if (!LINK_ROLES.includes(link.role as never))
        problems.push(`${where}: "role" must be one of ${LINK_ROLES.join(", ")}`);
    });
  if (Array.isArray(value.notes))
    value.notes.forEach((note, i) => {
      const where = `notes[${i}]`;
      if (!isObject(note) || !isText(note.paper) || !isText(note.card))
        problems.push(`${where} needs "paper" and "card"`);
      else if (!isText(note.note)) problems.push(`${where}: empty "note"`);
    });
  return problems.slice(0, 50);
}

/** The link list of a data directory. Nothing is written. */
export function readLinkList(dataDir: string): LinkListRead {
  let bytes: Buffer;
  try {
    // only a regular file is opened: a pipe in its place would block the process (readRegularFile)
    const read = readRegularFile(linkListPath(dataDir), ARGUMENT_LIBRARY_READ_LIMITS.linkListBytes);
    if (read === null) return { state: "absent" };
    bytes = read;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return {
      state: "invalid",
      fingerprint: null,
      reason: code === "ETOOBIG" ? "too_large" : "unreadable",
      problems: [
        code === "ETOOBIG"
          ? `${LINK_LIST_FILE} is over the ${readLimitText(ARGUMENT_LIBRARY_READ_LIMITS.linkListBytes)} limit and was not read`
          : `${LINK_LIST_FILE} could not be read (${typeof code === "string" ? code : "UNKNOWN"})`,
      ],
    };
  }
  const fingerprint = argumentFingerprint(bytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    return {
      state: "invalid",
      fingerprint,
      reason: "not_json",
      problems: [`${LINK_LIST_FILE} is not valid JSON`],
    };
  }
  const problems = linkListProblems(parsed);
  if (problems.length > 0) return { state: "invalid", fingerprint, reason: "shape", problems };
  const raw = parsed as Record<string, unknown>;
  return {
    state: "ok",
    fingerprint,
    raw,
    list: {
      papers: raw.papers as MemberEntry[],
      links: (raw.links ?? []) as Link[],
      notes: (raw.notes ?? []) as Note[],
    },
  };
}

/**
 * Whether a parsed value holds an own key named `__proto__` anywhere (JSON.parse makes one an ordinary own property). The
 * tool and catalog layers that carry links and notes between a read and a write parse with schemas that cannot keep
 * such a key, so a write that would replace a part holding one is refused rather than dropping it silently.
 */
export function hasProtoKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasProtoKey);
  if (typeof value !== "object" || value === null) return false;
  if (Object.hasOwn(value, "__proto__")) return true;
  return Object.values(value).some(hasProtoKey);
}

/** What a change function may answer instead of the new content: nothing is written. */
export class LinkListRefusal {
  constructor(readonly refused: string) {}
}

export type LinkListWriteOutcome =
  | { saved: { fingerprint: string } }
  /** The bytes would not change: nothing was written. */
  | { unchanged: { fingerprint: string } }
  /** The file is not what the writer read (`null`: there was none, or it is gone): nothing was written. */
  | { conflict: { fingerprint: string | null } }
  /** The existing file cannot be used (see {@link LinkListRead} `invalid`): it is neither compared nor replaced. */
  | { unusable: Extract<LinkListRead, { state: "invalid" }> }
  | { refused: string };

export const EMPTY_LINK_LIST = (): Record<string, unknown> => ({
  papers: [],
  links: [],
  notes: [],
});

/**
 * Replace the link list with what `change` makes of the current content, on the condition that it is still what the writer
 * read (`expectedFingerprint`; `null` = no file). `change` gets a deep copy of the parsed file and returns the new parsed
 * file (or a refusal); it must not depend on anything but its arguments.
 */
export function writeLinkList(
  dataDir: string,
  expectedFingerprint: string | null,
  change: (raw: Record<string, unknown>) => Record<string, unknown> | LinkListRefusal
): LinkListWriteOutcome {
  const current = readLinkList(dataDir);
  if (current.state === "invalid") return { unusable: current };
  const currentFingerprint = current.state === "ok" ? current.fingerprint : null;
  if (currentFingerprint !== expectedFingerprint)
    return { conflict: { fingerprint: currentFingerprint } };
  const base = current.state === "ok" ? structuredClone(current.raw) : EMPTY_LINK_LIST();
  const next = change(base);
  if (next instanceof LinkListRefusal) return { refused: next.refused };
  if (current.state === "ok" && isDeepStrictEqual(current.raw, next))
    return { unchanged: { fingerprint: current.fingerprint } };
  const text = `${JSON.stringify(next, null, 2)}\n`;
  const file = linkListPath(dataDir);
  if (current.state === "ok" && argumentFingerprint(text) === current.fingerprint)
    return { unchanged: { fingerprint: current.fingerprint } };
  const libraryDir = argumentLibraryDir(dataDir);
  mkdirSync(libraryDir, { recursive: true });
  // a random name taken exclusively (`wx`), as `argument.json`'s write does: an entry already there (a planted link, a
  // leftover of a crashed process) is neither followed nor reused, and a fixed name never blocks later writes
  const tmp = join(libraryDir, `.${LINK_LIST_FILE}.${randomBytes(8).toString("hex")}.tmp`);
  const fd = openSync(tmp, "wx");
  try {
    try {
      writeSync(fd, text);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, file);
  } catch (err) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* the original error is the one to report */
    }
    throw err;
  }
  return { saved: { fingerprint: argumentFingerprint(text) } };
}
