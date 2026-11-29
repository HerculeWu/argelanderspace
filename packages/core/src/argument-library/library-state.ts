/**
 * `library.json` against its inputs (sci-skills-alignment ticket 08): is the merged library still what a rebuild of the
 * link list and the members' folders would give?
 *
 * The method, and why it is not a modification-time check: a file's mtime changes when nothing in it does (a copy, a
 * checkout, a sync) and does not when something did (a restored backup), and the rebuild may have been run by an agent
 * with the bundled script directly rather than by this workbench, so there is no record of "what went in" to compare
 * with. Instead the CONTENT of `library.json` is compared with the content of the inputs, along the shape
 * `build-argument-library/merging.md` documents for what `merge` writes: each member's cards (`arguments`, `figures`) with
 * their fields unchanged and the id prefixed `<key>:`, its edges, its reference entries and Audit Notes (the paper's own,
 * then the link list's), the member entry (dir, label, year) and identity (title, authors, doi, arxiv, bibcode), and the
 * cross-paper links. A difference in any of these is a reason, named; nothing is rewritten. What the comparison does not
 * cover — a link or note naming a card that no longer exists — is not judged here (`merge` reports those when it runs).
 * The cycle notes `merge` appends after a card's Audit Notes are the only thing allowed beyond what the inputs give. The test suite pins this comparison to the real script: a library
 * the script just wrote is "current", and each kind of change to an input makes it "stale".
 *
 * A member whose folder cannot be read cannot be compared: it is listed as unreadable, and when nothing else is stale the
 * answer is "unknown", never "current".
 */

import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { LibraryJsonState, StaleReason } from "@argelanderspace/contracts";
import type { LinkListContent } from "./link-list.js";
import { argumentLibraryDir, readArgumentFolderAt } from "./store.js";

export const LIBRARY_FILE = "library.json";
export const SHORTS_DIR = "shorts";
export const WRITING_DIR = "writing";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export type LibraryJsonRead =
  | { state: "absent" }
  | { state: "ok"; fingerprint: string; library: Json }
  | { state: "unreadable"; reason: "unreadable" | "not_json" | "shape" };

/** `library.json` as `library.mjs` itself reads one: JSON with `papers` and `arguments` arrays. Nothing is written. */
export function readLibraryJson(dataDir: string): LibraryJsonRead {
  let bytes: Buffer;
  try {
    bytes = readFileSync(join(argumentLibraryDir(dataDir), LIBRARY_FILE));
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT"
      ? { state: "absent" }
      : { state: "unreadable", reason: "unreadable" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    return { state: "unreadable", reason: "not_json" };
  }
  if (!isObject(parsed) || !Array.isArray(parsed.papers) || !Array.isArray(parsed.arguments))
    return { state: "unreadable", reason: "shape" };
  return {
    state: "ok",
    fingerprint: createHash("sha256").update(bytes).digest("hex"),
    library: parsed,
  };
}

/** The keys `papers` of a library lists. */
export function libraryPaperKeys(library: Json): string[] {
  return (library.papers as unknown[]).flatMap((p) =>
    isObject(p) && typeof p.key === "string" ? [p.key] : []
  );
}

/**
 * The `version` of a `library.json` this build does not know (`library.mjs` writes 1): its content cannot be compared
 * with what a rebuild would write, so the read says "unknown", never "current". An absent `version` is not a value and
 * is accepted, as for the proposal and Paper files of the reference count.
 */
export function libraryVersionProblem(library: Json): { version: unknown } | null {
  return library.version === undefined || library.version === 1
    ? null
    : { version: library.version };
}

/** The counts of a library, for the stats. */
export function libraryCounts(library: Json): { cards: number; edges: number; crossEdges: number } {
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const edges = list(library.edges);
  return {
    cards: list(library.arguments).length + list(library.figures).length,
    edges: edges.length,
    crossEdges: edges.filter((e) => isObject(e) && e.cross === true).length,
  };
}

/** What `merge` makes of a reference entry (`library.mjs` `referenceText`). */
const referenceText = (r: { entry: string; uncited?: boolean }): string =>
  r.uncited ? `Uncited, taken as standard: ${r.entry}` : r.entry;

/** One member's inputs, read for the comparison: `null` when its folder cannot be read or is not a usable read paper. */
export interface MemberInputs {
  graph: { arguments: Json[]; figures: Json[]; edges: Json[] };
  reading: {
    paper: Json;
    references: { card: string; entry: string; uncited?: boolean }[];
    audit: { cards: string[]; note: string }[];
  };
}

/**
 * Why a member's `dir` may not name its folder, or `null`. The same limits as the runner's merge guard (`sci-scripts.ts`,
 * "the folders a link list names"): the folder and its two files lie inside the argument library, so `merge` never reads
 * what the link list's author pointed elsewhere. Stricter in one respect: no part of the path below the library is a
 * symbolic link (the runner accepts one that resolves back inside). The read, the staleness check and the rebuild all
 * ask this one function, so they look at the same folder and agree on which members are left out.
 */
export function memberFolderProblem(dataDir: string, dir: string): string | null {
  if (dir === "" || isAbsolute(dir) || /^[A-Za-z]:/.test(dir))
    return `${JSON.stringify(dir)} is an absolute path; "dir" is relative to the argument library`;
  if (dir.split(/[\\/]+/).includes(".."))
    return `${JSON.stringify(dir)} contains ".."; "dir" must name a folder inside the argument library`;
  const library = resolve(argumentLibraryDir(dataDir));
  const folder = resolve(library, dir);
  const inside = relative(library, folder);
  if (inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside))
    return `${JSON.stringify(dir)} does not name a folder inside the argument library`;
  // no component below the library may be a link (a missing one is for the script's check to report)
  let at = library;
  for (const part of inside.split(sep)) {
    at = join(at, part);
    try {
      if (lstatSync(at).isSymbolicLink())
        return `${JSON.stringify(dir)} goes through a symbolic link; the member's folder must be a real folder inside the argument library`;
    } catch {
      return null;
    }
  }
  for (const file of ["argument.json", "reading.json"]) {
    try {
      if (lstatSync(join(folder, file)).isSymbolicLink())
        return `${JSON.stringify(dir)}: ${file} is a symbolic link; it must be a regular file inside the argument library`;
    } catch {
      /* missing: the check says so */
    }
  }
  try {
    const realFolder = realpathSync.native(folder);
    const realLibrary = realpathSync.native(library);
    const rel = relative(realLibrary, realFolder);
    if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel))
      return `${JSON.stringify(dir)} resolves to a place outside the argument library`;
  } catch {
    /* not there yet */
  }
  return null;
}

/**
 * The inputs of a member read from the folder its `dir` names (the same one `library check` and `merge` read), or `null`
 * (unreadable, invalid, or no `argument.json` / `reading.json`). Only reads; the caller has checked
 * {@link memberFolderProblem}.
 */
export function readMemberInputs(
  dataDir: string,
  entry: { key: string; dir: string }
): MemberInputs | null {
  try {
    const state = readArgumentFolderAt(resolve(argumentLibraryDir(dataDir), entry.dir), entry.key);
    if (state.argument === null || state.reading.state !== "ok") return null;
    const file = state.argument.file as unknown as {
      arguments: Json[];
      figures: Json[];
      edges: Json[];
    };
    const reading = state.reading.reading as unknown as MemberInputs["reading"];
    return {
      graph: { arguments: file.arguments, figures: file.figures, edges: file.edges },
      reading: {
        paper: reading.paper,
        references: Array.isArray(reading.references) ? reading.references : [],
        audit: Array.isArray(reading.audit) ? reading.audit : [],
      },
    };
  } catch {
    return null;
  }
}

const withoutPrefix = (id: unknown, key: string): string | null =>
  typeof id === "string" && id.startsWith(`${key}:`) ? id.slice(key.length + 1) : null;

/** A library card of one member back to the fields of its source card; `null` when it does not belong to the member. */
function sourceCard(card: unknown, key: string): Json | null {
  if (!isObject(card) || card.paper !== key) return null;
  const id = withoutPrefix(card.id, key);
  if (id === null) return null;
  const { paper: _paper, references: _references, audit: _audit, id: _id, ...fields } = card;
  return { id, ...fields };
}

const stringList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** What `merge` appends to every card of a cross-paper cycle (`library.mjs`), after the notes it takes from the inputs. */
const CYCLE_NOTE = "Circular dependency across papers, through:";

/**
 * A card's Audit Notes in `library.json` against what the inputs give: exactly those, in order, and after them only the
 * cycle notes `merge` itself appends. Anything else — a note whose source was deleted, one added by hand — is a
 * difference.
 */
function auditMatches(actual: unknown, expected: string[]): boolean {
  const have = stringList(actual);
  if (!isDeepStrictEqual(have.slice(0, expected.length), expected)) return false;
  return have.slice(expected.length).every((note) => note.startsWith(CYCLE_NOTE));
}

export interface StalenessInput {
  library: Json;
  list: LinkListContent;
  /** The members a rebuild of this list would merge: the others are left out (check failed, key rule). */
  included: ReadonlySet<string>;
  inputs: ReadonlyMap<string, MemberInputs | null>;
}

export interface Staleness {
  reasons: StaleReason[];
  /** Members that could not be compared. */
  unreadable: string[];
}

export function compareLibrary({ library, list, included, inputs }: StalenessInput): Staleness {
  const reasons: StaleReason[] = [];
  const unreadable: string[] = [];
  const listed = list.papers.filter((p) => included.has(p.key));
  const inLibrary = new Set(libraryPaperKeys(library));
  const changed = (key: string, what: Extract<StaleReason, { kind: "member_changed" }>["what"]) =>
    reasons.push({ kind: "member_changed", key, what });

  for (const key of inLibrary)
    if (!included.has(key)) reasons.push({ kind: "member_removed", key });
  const librarians = library.papers as unknown[];
  const links = list.links.filter((l) => included.has(l.from.paper) && included.has(l.to.paper));
  const notes = list.notes.filter((n) => included.has(n.paper));
  for (const entry of listed) {
    const { key } = entry;
    if (!inLibrary.has(key)) {
      reasons.push({ kind: "member_missing", key });
      continue;
    }
    const merged = librarians.find((p) => isObject(p) && p.key === key) as Json;
    const input = inputs.get(key) ?? null;
    if (input === null) {
      unreadable.push(key);
      continue;
    }
    const paper = input.reading.paper;
    const wantedYear = entry.year ?? (Number.isInteger(paper.year) ? (paper.year as number) : null);
    if (
      merged.dir !== entry.dir ||
      merged.label !== (entry.label ?? key) ||
      merged.year !== wantedYear
    )
      changed(key, "entry");
    const identity: Json = {
      title: paper.title,
      authors: paper.authors ?? "",
      doi: paper.doi ?? "",
      arxiv: paper.arxiv ?? "",
      bibcode: paper.bibcode ?? "",
    };
    if (
      !Object.entries(identity).every(([field, value]) => isDeepStrictEqual(merged[field], value))
    )
      changed(key, "identity");
    const cards = (library.arguments as unknown[])
      .map((c) => ({ card: c, source: sourceCard(c, key) }))
      .filter((c): c is { card: Json; source: Json } => c.source !== null);
    if (
      !isDeepStrictEqual(
        cards.map((c) => c.source),
        input.graph.arguments
      )
    )
      changed(key, "arguments");
    const figures = (Array.isArray(library.figures) ? library.figures : [])
      .map((c) => sourceCard(c, key))
      .filter((c): c is Json => c !== null);
    if (!isDeepStrictEqual(figures, input.graph.figures)) changed(key, "figures");
    const ownEdges = (Array.isArray(library.edges) ? library.edges : []).flatMap((e) => {
      if (!isObject(e) || e.cross === true) return [];
      const from = withoutPrefix(e.from, key);
      const to = withoutPrefix(e.to, key);
      return from === null || to === null ? [] : [{ from, to, role: e.role }];
    });
    if (!isDeepStrictEqual(ownEdges, input.graph.edges)) changed(key, "edges");
    // the cards' reference entries and Audit Notes: the paper's own (reading.json), then the link list's, in that order
    const refsOf = (id: string) =>
      input.reading.references.filter((r) => r.card === id).map((r) => referenceText(r));
    const ownAudit = (id: string) =>
      input.reading.audit.filter((a) => stringList(a.cards).includes(id)).map((a) => a.note.trim());
    const listAudit = (id: string) =>
      notes.filter((n) => n.paper === key && n.card === id).map((n) => n.note.trim());
    let referencesDiffer = false;
    let auditDiffers = false;
    for (const { card, source } of cards) {
      const id = source.id as string;
      if (!isDeepStrictEqual(stringList(card.references), refsOf(id))) referencesDiffer = true;
      const expected = [...ownAudit(id), ...listAudit(id)];
      if (!auditMatches(card.audit, expected)) auditDiffers = true;
    }
    // an audit note of reading.json on a figure: figures carry `audit` too
    for (const f of (Array.isArray(library.figures) ? library.figures : []) as unknown[]) {
      const source = sourceCard(f, key);
      if (source === null || !isObject(f)) continue;
      const id = source.id as string;
      const expected = [...ownAudit(id), ...listAudit(id)];
      if (!auditMatches(f.audit, expected)) auditDiffers = true;
    }
    if (referencesDiffer) changed(key, "references");
    if (auditDiffers) changed(key, "audit");
  }
  const crossInLibrary = (Array.isArray(library.edges) ? library.edges : [])
    .filter((e): e is Json => isObject(e) && e.cross === true)
    .map((e) => `${String(e.from)}\u0000${String(e.to)}\u0000${String(e.role)}`)
    .sort();
  const crossWanted = links
    .map((l) => `${l.from.paper}:${l.from.card}\u0000${l.to.paper}:${l.to.card}\u0000${l.role}`)
    .sort();
  if (!isDeepStrictEqual(crossInLibrary, crossWanted)) reasons.push({ kind: "links_changed" });
  return { reasons, unreadable };
}

/** Fold a comparison into the state a read reports. */
export function libraryJsonState(fingerprint: string, result: Staleness): LibraryJsonState {
  if (result.reasons.length > 0) return { state: "stale", fingerprint, reasons: result.reasons };
  if (result.unreadable.length > 0)
    return { state: "unknown", fingerprint, unreadable: result.unreadable, reasons: [] };
  return { state: "current", fingerprint };
}

/**
 * File names directly in `shorts/` (or `writing/`), sorted. Only a missing folder is empty; any other failure (a file
 * in its place, no permission) is reported as it is, so the caller does not take it for "nothing there".
 */
export function listLibraryFolder(
  dataDir: string,
  folder: typeof SHORTS_DIR | typeof WRITING_DIR
): { names: string[] } | { unreadable: string } {
  try {
    return {
      names: readdirSync(join(argumentLibraryDir(dataDir), folder), { withFileTypes: true })
        .filter((e) => e.isFile() || e.isDirectory())
        .map((e) => e.name)
        .sort(),
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { names: [] };
    return { unreadable: typeof code === "string" ? code : "UNKNOWN" };
  }
}
