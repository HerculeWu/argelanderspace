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
 * then the link list's, then the cycle note merge appends), the member entry (dir, label, year) and identity (title,
 * authors, doi, arxiv, bibcode), and the cross-paper links. A difference in any of these is a reason, named; nothing is
 * rewritten.
 *
 * The comparison runs FROM THE INPUTS: it asks whether everything the inputs call for is in `library.json` as `merge` would
 * write it. It does not ask the other way round, so what `library.json` holds ADDITIONALLY, belonging to no member that
 * is compared (a card of a paper that is no member, an extra `cross: false` edge, an extra field on a card or a paper
 * entry, a top-level key), takes no part in the judgement; such things can only come from editing the generated file by
 * hand. Equally outside it: a link or note naming a card that no longer exists (`merge` reports those when it runs), and
 * the ORDER of members or links, which `merge` carries into the file but which changes nothing a reader sees (swapping it
 * is still "current"; a card's own Audit Notes, whose order is what a card shows, are compared in order).
 *
 * The cycle note is computed, not recognized by its text: from `library.json`'s own edges, as `merge` finds cycles
 * ({@link cycleNotes}), every card must carry exactly the note its component calls for, and no card any other. The test
 * suite pins this comparison to the real script: a library the script just wrote is "current", and each kind of change to
 * an input makes it "stale".
 *
 * A member whose folder cannot be read cannot be compared: it is listed as unreadable, and when nothing else is stale the
 * answer is "unknown", never "current".
 */

import { createHash } from "node:crypto";
import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  ARGUMENT_LIBRARY_READ_LIMITS,
  type LibraryJsonState,
  readLimitText,
  type StaleReason,
} from "@argelanderspace/contracts";
import { readRegularFile } from "../regular-file.js";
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
  | { state: "unreadable"; reason: "unreadable" | "too_large" | "not_json" | "shape" };

/** `library.json` as `library.mjs` itself reads one: JSON with `papers` and `arguments` arrays. Nothing is written. */
export function readLibraryJson(dataDir: string): LibraryJsonRead {
  let bytes: Buffer;
  try {
    // only a regular file is opened: a pipe in its place would block the process (readRegularFile)
    const read = readRegularFile(
      join(argumentLibraryDir(dataDir), LIBRARY_FILE),
      ARGUMENT_LIBRARY_READ_LIMITS.libraryJsonBytes
    );
    if (read === null) return { state: "absent" };
    bytes = read;
  } catch (err) {
    // over the limit is told apart from any other failure: it is not "absent", not "stale" and nothing of it was read
    return {
      state: "unreadable",
      reason: (err as NodeJS.ErrnoException).code === "ETOOBIG" ? "too_large" : "unreadable",
    };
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
 * Why a member cannot be read: its `dir` is no folder of the library (`dir`), one of its two files is not a regular file
 * (`file`), or one of them is over the read limit (`too_large`).
 */
export interface MemberFolderProblem {
  kind: "dir" | "file" | "too_large";
  message: string;
}

/**
 * Why a member's `dir` may not name its folder, or `null`. The same limits as the runner's merge guard (`sci-scripts.ts`,
 * "the folders a link list names"): the folder and its two files lie inside the argument library, so `merge` never reads
 * what the link list's author pointed elsewhere. Stricter in one respect: no part of the path below the library is a
 * symbolic link (the runner accepts one that resolves back inside). The read, the staleness check and the rebuild all
 * ask this one function, so they look at the same folder and agree on which members are left out.
 *
 * Also: `argument.json` and `reading.json` must be regular files when they exist. A FIFO, a socket, a device or a
 * folder in their place is refused here, before anything opens it (opening a FIFO for reading blocks the process until
 * a writer comes) and before the runner's `library check` is started on the folder.
 */
export function memberFolderProblem(dataDir: string, dir: string): MemberFolderProblem | null {
  const refuse = (message: string): MemberFolderProblem => ({ kind: "dir", message });
  if (dir === "" || isAbsolute(dir) || /^[A-Za-z]:/.test(dir))
    return refuse(
      `${JSON.stringify(dir)} is an absolute path; "dir" is relative to the argument library`
    );
  if (dir.split(/[\\/]+/).includes(".."))
    return refuse(
      `${JSON.stringify(dir)} contains ".."; "dir" must name a folder inside the argument library`
    );
  const library = resolve(argumentLibraryDir(dataDir));
  const folder = resolve(library, dir);
  const inside = relative(library, folder);
  if (inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside))
    return refuse(`${JSON.stringify(dir)} does not name a folder inside the argument library`);
  // no component below the library may be a link (a missing one is for the script's check to report)
  let at = library;
  for (const part of inside.split(sep)) {
    at = join(at, part);
    try {
      if (lstatSync(at).isSymbolicLink())
        return refuse(
          `${JSON.stringify(dir)} goes through a symbolic link; the member's folder must be a real folder inside the argument library`
        );
    } catch {
      return null;
    }
  }
  for (const file of ["argument.json", "reading.json"]) {
    let stat: ReturnType<typeof lstatSync>;
    try {
      stat = lstatSync(join(folder, file));
    } catch {
      continue; // missing: the check says so
    }
    if (stat.isSymbolicLink())
      return refuse(
        `${JSON.stringify(dir)}: ${file} is a symbolic link; it must be a regular file inside the argument library`
      );
    if (!stat.isFile())
      return {
        kind: "file",
        message: `${JSON.stringify(dir)}: ${file} is not a regular file (a pipe, socket, device or folder); it is never opened`,
      };
    // over what the workbench reads: neither it nor the runner's check/merge (which would read the whole file) opens it
    const limit =
      file === "reading.json"
        ? ARGUMENT_LIBRARY_READ_LIMITS.readingBytes
        : ARGUMENT_LIBRARY_READ_LIMITS.argumentBytes;
    if (stat.size > limit)
      return {
        kind: "too_large",
        message: `${JSON.stringify(dir)}: ${file} is over the ${readLimitText(limit)} limit; it is never opened`,
      };
  }
  try {
    const realFolder = realpathSync.native(folder);
    const realLibrary = realpathSync.native(library);
    const rel = relative(realLibrary, realFolder);
    if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel))
      return refuse(`${JSON.stringify(dir)} resolves to a place outside the argument library`);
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

/** What `merge` appends to the cards of a cross-paper cycle (`library.mjs`), after the notes it takes from the inputs. */
const cycleNote = (loop: string[]): string =>
  `Circular dependency across papers, through: ${loop.join(", ")}.`;

/**
 * The cycle note every card of `library.json` must carry, computed as `merge` computes it (`library.mjs`, the end of
 * `merge`): the strongly connected components of the library's own edges (cross-paper ones included), of more than one
 * card or one with an edge to itself, that a cross-paper edge lies inside; each member id sorted, and every card of such a
 * component gets `Circular dependency across papers, through: <ids>.` once. A card is in at most one component, so the
 * order the script finds them in does not matter here. Iterative, so a long chain of cards cannot overflow the stack.
 */
function cycleNotes(library: Json): Map<string, string> {
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const ids: string[] = [];
  for (const card of [...list(library.arguments), ...list(library.figures)])
    if (isObject(card) && typeof card.id === "string") ids.push(card.id);
  const known = new Set(ids);
  const next = new Map<string, string[]>(ids.map((id) => [id, []]));
  const crossing: [string, string][] = [];
  const self = new Set<string>();
  for (const e of list(library.edges)) {
    if (!isObject(e) || typeof e.from !== "string" || typeof e.to !== "string") continue;
    if (!known.has(e.from) || !known.has(e.to)) continue;
    next.get(e.from)?.push(e.to);
    if (e.from === e.to) self.add(e.from);
    if (e.cross === true) crossing.push([e.from, e.to]);
  }
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  for (const root of next.keys()) {
    if (index.has(root)) continue;
    const work: { id: string; at: number }[] = [{ id: root, at: 0 }];
    index.set(root, index.size);
    low.set(root, index.get(root) as number);
    stack.push(root);
    onStack.add(root);
    while (work.length > 0) {
      const frame = work[work.length - 1] as { id: string; at: number };
      const edges = next.get(frame.id) as string[];
      if (frame.at < edges.length) {
        const w = edges[frame.at++] as string;
        if (!index.has(w)) {
          index.set(w, index.size);
          low.set(w, index.get(w) as number);
          stack.push(w);
          onStack.add(w);
          work.push({ id: w, at: 0 });
        } else if (onStack.has(w)) {
          low.set(frame.id, Math.min(low.get(frame.id) as number, index.get(w) as number));
        }
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent)
        low.set(parent.id, Math.min(low.get(parent.id) as number, low.get(frame.id) as number));
      if (low.get(frame.id) !== index.get(frame.id)) continue;
      const component: string[] = [];
      let w: string;
      do {
        w = stack.pop() as string;
        onStack.delete(w);
        component.push(w);
      } while (w !== frame.id);
      components.push(component);
    }
  }
  const notes = new Map<string, string>();
  for (const component of components) {
    const first = component[0] as string;
    if (component.length === 1 && !self.has(first)) continue;
    const members = new Set(component);
    if (!crossing.some(([from, to]) => members.has(from) && members.has(to))) continue;
    const note = cycleNote([...component].sort());
    for (const id of component) notes.set(id, note);
  }
  return notes;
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
  const cycles = cycleNotes(library);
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
    // merge writes an entry's note once for every time the card is named in it
    const ownAudit = (id: string) =>
      input.reading.audit.flatMap((a) =>
        stringList(a.cards)
          .filter((c) => c === id)
          .map(() => a.note.trim())
      );
    const listAudit = (id: string) =>
      notes.filter((n) => n.paper === key && n.card === id).map((n) => n.note.trim());
    // …then the cycle note `merge` appends to the cards of a cross-paper cycle, computed from library.json's own edges
    const expectedAudit = (id: string, full = `${key}:${id}`): string[] => {
      const cycle = cycles.get(full);
      return [...ownAudit(id), ...listAudit(id), ...(cycle === undefined ? [] : [cycle])];
    };
    let referencesDiffer = false;
    let auditDiffers = false;
    for (const { card, source } of cards) {
      const id = source.id as string;
      if (!isDeepStrictEqual(stringList(card.references), refsOf(id))) referencesDiffer = true;
      if (!isDeepStrictEqual(stringList(card.audit), expectedAudit(id))) auditDiffers = true;
    }
    // an audit note of reading.json on a figure: figures carry `audit` too
    for (const f of (Array.isArray(library.figures) ? library.figures : []) as unknown[]) {
      const source = sourceCard(f, key);
      if (source === null || !isObject(f)) continue;
      const id = source.id as string;
      if (!isDeepStrictEqual(stringList(f.audit), expectedAudit(id))) auditDiffers = true;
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

/** How many path components below `shorts/` / `writing/` a listed file has at most (the page's file route opens the same: folder + 3 parts), and how many files. */
export const LIBRARY_FOLDER_MAX_DEPTH = 3;
export const LIBRARY_FOLDER_MAX_FILES = 500;

/**
 * The regular files in `shorts/` (or `writing/`), as paths below the folder (`labels/Key.json`), sorted, down to
 * `LIBRARY_FOLDER_MAX_DEPTH` components and at most `LIBRARY_FOLDER_MAX_FILES` of them. Folders are not listed (they cannot be
 * opened), nor are names starting with a dot or links. Only a missing folder is empty; any other failure (a file in its
 * place, no permission, a subfolder that cannot be read, the folder itself or the argument library folder a symbolic link:
 * the file route does not follow one either, so the list does not) is reported as it is, so the caller does not take it for
 * "nothing there". `truncated`: the list is not everything there is (more files than the limit, or something below the
 * depth the route opens).
 */
export function listLibraryFolder(
  dataDir: string,
  folder: typeof SHORTS_DIR | typeof WRITING_DIR
): { names: string[]; truncated?: true } | { unreadable: string } {
  const names: string[] = [];
  let truncated = false;
  const walk = (dir: string, prefix: string, depth: number): void => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : 1
    )) {
      if (e.name.startsWith(".")) continue;
      if (e.isFile()) {
        if (names.length >= LIBRARY_FOLDER_MAX_FILES) {
          truncated = true;
          return;
        }
        names.push(`${prefix}${e.name}`);
      } else if (e.isDirectory()) {
        if (depth + 1 < LIBRARY_FOLDER_MAX_DEPTH)
          walk(join(dir, e.name), `${prefix}${e.name}/`, depth + 1);
        else if (readdirSync(join(dir, e.name)).length > 0) truncated = true; // below what the route opens
      }
      if (truncated && names.length >= LIBRARY_FOLDER_MAX_FILES) return;
    }
  };
  try {
    const base = argumentLibraryDir(dataDir);
    for (const path of [base, join(base, folder)]) {
      if (lstatSync(path).isSymbolicLink()) return { unreadable: "ELOOP" };
    }
    walk(join(base, folder), "", 0);
    return { names: names.sort(), ...(truncated ? { truncated: true as const } : {}) };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" && names.length === 0) return { names: [] };
    return { unreadable: typeof code === "string" ? code : "UNKNOWN" };
  }
}
