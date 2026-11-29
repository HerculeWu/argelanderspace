/**
 * One-by-one edits of a Work's argument file in the shared schema (sci-skills alignment ticket 05): the pure half of the
 * operations `argument create | update | delete | undo_delete | add_edge | remove_edge`.
 *
 * Every edit takes the file the caller read plus its parameters and answers a new file or a refusal; none touches the
 * disk or the fingerprint (the write that carries the file does). Each result is checked against the shared schema
 * ({@link sharedArgumentProblems}, the validator `library check` uses), so "refused here" and "refused by the store" are
 * one rule set: a card without a Claim, a Grounds item that states a number without a source, an id whose prefix does not
 * match its kind, a second main End are all `invalid` with the schema's own problems, and nothing is written. Graph rules
 * the schema cannot state (cycles, a card nothing uses that is not an End, dangling edges in a replaced file) are not
 * checked here; `argument check` reports them.
 *
 * The page's edits are these same functions (ticket 06): the page and the operations write one set of edits. The old
 * edits of the old graph format (`argument-edit.ts`) were removed with the old store.
 */

import {
  type ReadingFile,
  SHARED_ARGUMENT_PROBLEM_LIMIT,
  type SharedArgument,
  type SharedArgumentFile,
  type SharedArgumentKind,
  type SharedArgumentProblem,
  type SharedEdge,
  type SharedFigure,
  type SharedGround,
  sharedArgumentProblems,
} from "./argument-library.js";

// ---- Shapes ----------------------------------------------------------------------------- //

/** The id prefix each kind of card must carry (the schema's `allOf`). */
export const CARD_ID_PREFIX: Record<SharedArgumentKind, string> = {
  native: "n",
  intro: "i",
  method: "m",
  result: "r",
  discussion: "d",
  end: "e",
};

/** What a caller supplies for a new card: only `kind` is needed to name it; the schema refuses what is missing. */
export interface CardDraft {
  kind: SharedArgumentKind;
  title?: string;
  claim?: string;
  grounds?: SharedGround[];
  warrant?: string;
  warrant_implicit?: boolean;
  backing?: string;
  qualifier?: string;
  rebuttal?: string;
  sources?: string[];
  cites?: string[];
  rank?: SharedArgument["rank"];
  sentence?: string;
  reader?: string;
}

/** A new figure or table card: `kind` names its id prefix (`f-`, `t-`). */
export interface FigureDraft {
  kind: "figure" | "table";
  file?: string | null;
  shows?: string;
}

/** Some fields of an existing card. `null` removes `rank`, `sentence` or `reader` (the End-only fields). */
export interface CardPatch {
  kind?: string;
  title?: string;
  claim?: string;
  grounds?: SharedGround[];
  warrant?: string;
  warrant_implicit?: boolean;
  backing?: string;
  qualifier?: string;
  rebuttal?: string;
  sources?: string[];
  cites?: string[];
  rank?: SharedArgument["rank"] | null;
  sentence?: string | null;
  reader?: string | null;
  /** A figure's own fields. */
  file?: string | null;
  shows?: string;
}

const NULLABLE_REMOVES = new Set(["rank", "sentence", "reader"]);

export type CardEditRejection =
  /** No card has this id. */
  | { code: "not_found"; id: string }
  /** A card cannot rest on itself. */
  | { code: "self_loop"; id: string }
  /** The same pair already has an edge of this role. */
  | { code: "duplicate_edge"; from: string; to: string; role: SharedEdge["role"] }
  /** The edge to remove does not exist. */
  | { code: "edge_not_found"; from: string; to: string; role: SharedEdge["role"] }
  /** An id the file already uses. */
  | { code: "duplicate_id"; id: string }
  /** The result would not fit the shared schema; nothing was written. */
  | { code: "invalid"; problems: SharedArgumentProblem[]; more: number };

export type CardEditResult<T extends object = Record<never, never>> =
  | ({ ok: true; file: SharedArgumentFile } & T)
  | { ok: false; rejection: CardEditRejection };

const refuse = (rejection: CardEditRejection): { ok: false; rejection: CardEditRejection } => ({
  ok: false,
  rejection,
});

/** The schema's verdict on a candidate file as a rejection (the first problems listed, the rest counted). */
export function invalidRejection(problems: SharedArgumentProblem[]): CardEditRejection {
  const shown = problems.slice(0, SHARED_ARGUMENT_PROBLEM_LIMIT);
  return { code: "invalid", problems: shown, more: problems.length - shown.length };
}

function finish<T extends object>(file: SharedArgumentFile, extra: T): CardEditResult<T> {
  const problems = sharedArgumentProblems(file);
  if (problems.length > 0) return refuse(invalidRejection(problems));
  return { ok: true, file, ...extra };
}

/** The file of a Work that has none yet: the Work's cite key and title, no cards. It is not valid until a main End is added. */
export function emptyArgumentFile(key: string, title: string): SharedArgumentFile {
  return { version: 1, paper: { id: key, title }, arguments: [], figures: [], edges: [] };
}

export const sizeOfFile = (file: SharedArgumentFile) => ({
  arguments: file.arguments.length,
  figures: file.figures.length,
  edges: file.edges.length,
});

// ---- Ids ---------------------------------------------------------------------------------- //

const ID_CHARS = "0123456789abcdefghijklmnopqrstuvwxyz";
const ID_RANDOM_LENGTH = 5;
const ID_DRAWS = 50;

const FIGURE_PREFIX = { figure: "f", table: "t" } as const;

const usedIds = (file: SharedArgumentFile): Set<string> =>
  new Set([...file.arguments.map((a) => a.id), ...file.figures.map((f) => f.id)]);

/**
 * A fresh card id: the kind's prefix, a hyphen and five random base-36 characters (`r-a7k3q2`). Never a number counted
 * up, so an id a deleted card held does not come back for another card (Undo recognises a card by its id). `random` is
 * injectable (a number in [0, 1)) so a test can pin it.
 */
export function nextCardId(
  file: SharedArgumentFile,
  kind: SharedArgumentKind | "figure" | "table",
  random: () => number = Math.random
): string {
  const prefix = kind === "figure" || kind === "table" ? FIGURE_PREFIX[kind] : CARD_ID_PREFIX[kind];
  const used = usedIds(file);
  const draw = (): string => {
    let id = `${prefix}-`;
    for (let i = 0; i < ID_RANDOM_LENGTH; i++)
      id += ID_CHARS[Math.min(ID_CHARS.length - 1, Math.floor(random() * ID_CHARS.length))];
    return id;
  };
  let id = draw();
  for (let attempt = 1; used.has(id) && attempt < ID_DRAWS; attempt++) id = draw();
  for (let n = 1, base = id; used.has(id); n++) id = `${base}${n}`;
  return id;
}

// ---- Operations ----------------------------------------------------------------------------- //

/**
 * Appends a new argument card. `id` defaults to a fresh {@link nextCardId}; a taken id is refused. Defaults are only the
 * schema's optional text fields (`""`) and lists (`[]`): a missing Claim, Warrant or Grounds is the schema's to refuse.
 */
export function createArgumentCard(
  file: SharedArgumentFile,
  draft: CardDraft,
  id?: string
): CardEditResult<{ id: string }> {
  const newId = id ?? nextCardId(file, draft.kind);
  if (usedIds(file).has(newId)) return refuse({ code: "duplicate_id", id: newId });
  const card: Record<string, unknown> = {
    id: newId,
    kind: draft.kind,
    title: draft.title,
    claim: draft.claim,
    grounds: structuredClone(draft.grounds ?? []),
    warrant: draft.warrant,
    warrant_implicit: draft.warrant_implicit ?? false,
    backing: draft.backing ?? "",
    qualifier: draft.qualifier ?? "",
    rebuttal: draft.rebuttal ?? "",
    sources: [...(draft.sources ?? [])],
    cites: [...(draft.cites ?? [])],
  };
  for (const key of ["rank", "sentence", "reader"] as const)
    if (draft[key] !== undefined) card[key] = draft[key];
  for (const key of ["title", "claim", "warrant"] as const)
    if (card[key] === undefined) delete card[key];
  return finish(
    { ...file, arguments: [...file.arguments, card as unknown as SharedArgument] },
    { id: newId }
  );
}

/** Appends a new figure or table card. */
export function createFigureCard(
  file: SharedArgumentFile,
  draft: FigureDraft,
  id?: string
): CardEditResult<{ id: string }> {
  const newId = id ?? nextCardId(file, draft.kind);
  if (usedIds(file).has(newId)) return refuse({ code: "duplicate_id", id: newId });
  const card: Record<string, unknown> = { id: newId, kind: draft.kind, file: draft.file ?? null };
  if (draft.shows !== undefined) card.shows = draft.shows;
  return finish(
    { ...file, figures: [...file.figures, card as unknown as SharedFigure] },
    { id: newId }
  );
}

/** Replaces the given fields of one card (an argument or a figure). Its id and edges stay. */
export function updateCard(file: SharedArgumentFile, id: string, patch: CardPatch): CardEditResult {
  const argumentAt = file.arguments.findIndex((a) => a.id === id);
  const figureAt = argumentAt < 0 ? file.figures.findIndex((f) => f.id === id) : -1;
  if (argumentAt < 0 && figureAt < 0) return refuse({ code: "not_found", id });
  const source = (argumentAt >= 0
    ? file.arguments[argumentAt]
    : file.figures[figureAt]) as unknown as Record<string, unknown>;
  const next: Record<string, unknown> = { ...source };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null && NULLABLE_REMOVES.has(key)) delete next[key];
    else next[key] = structuredClone(value);
  }
  return argumentAt >= 0
    ? finish(
        {
          ...file,
          arguments: file.arguments.map((a, i) =>
            i === argumentAt ? (next as unknown as SharedArgument) : a
          ),
        },
        {}
      )
    : finish(
        {
          ...file,
          figures: file.figures.map((f, i) =>
            i === figureAt ? (next as unknown as SharedFigure) : f
          ),
        },
        {}
      );
}

/** What deleting a card took away; {@link restoreCard} puts it back. */
export interface RemovedCard {
  /** `argument` or `figure`: which list it came from. */
  list: "argument" | "figure";
  card: SharedArgument | SharedFigure;
  /** Position in its list. */
  index: number;
  /** Every edge that touched it, with its position in the edge list. */
  edges: { edge: SharedEdge; index: number }[];
}

/** Removes a card and every edge that touches it. The rest of the file must still fit the schema (it may not, if this was the main End). */
export function deleteCard(
  file: SharedArgumentFile,
  id: string
): CardEditResult<{ removed: RemovedCard }> {
  const argumentAt = file.arguments.findIndex((a) => a.id === id);
  const figureAt = argumentAt < 0 ? file.figures.findIndex((f) => f.id === id) : -1;
  if (argumentAt < 0 && figureAt < 0) return refuse({ code: "not_found", id });
  const edges = file.edges.flatMap((edge, i) =>
    edge.from === id || edge.to === id ? [{ edge, index: i }] : []
  );
  const removed: RemovedCard = {
    list: argumentAt >= 0 ? "argument" : "figure",
    card: structuredClone(
      (argumentAt >= 0 ? file.arguments[argumentAt] : file.figures[figureAt]) as
        | SharedArgument
        | SharedFigure
    ),
    index: argumentAt >= 0 ? argumentAt : figureAt,
    edges: structuredClone(edges),
  };
  return finish(
    {
      ...file,
      arguments: file.arguments.filter((a) => a.id !== id),
      figures: file.figures.filter((f) => f.id !== id),
      edges: file.edges.filter((e) => e.from !== id && e.to !== id),
    },
    { removed }
  );
}

/** The inverse of {@link deleteCard} on the file it produced: card and edges go back where they were. */
export function restoreCard(file: SharedArgumentFile, removed: RemovedCard): CardEditResult {
  const card = structuredClone(removed.card);
  if (usedIds(file).has(card.id)) return refuse({ code: "duplicate_id", id: card.id });
  const edges = [...file.edges];
  for (const { edge, index } of [...removed.edges].sort((a, b) => a.index - b.index))
    edges.splice(Math.min(index, edges.length), 0, { ...edge });
  if (removed.list === "argument") {
    const list = [...file.arguments];
    list.splice(Math.min(removed.index, list.length), 0, card as SharedArgument);
    return finish({ ...file, arguments: list, edges }, {});
  }
  const list = [...file.figures];
  list.splice(Math.min(removed.index, list.length), 0, card as SharedFigure);
  return finish({ ...file, figures: list, edges }, {});
}

/** `from`'s Claim plays `role` in `to`. Unknown ids, self-loops and a second edge of the same role between the pair are refused. */
export function addCardEdge(file: SharedArgumentFile, edge: SharedEdge): CardEditResult {
  const ids = usedIds(file);
  for (const id of [edge.from, edge.to]) if (!ids.has(id)) return refuse({ code: "not_found", id });
  if (edge.from === edge.to) return refuse({ code: "self_loop", id: edge.from });
  if (file.edges.some((e) => e.from === edge.from && e.to === edge.to && e.role === edge.role))
    return refuse({ code: "duplicate_edge", from: edge.from, to: edge.to, role: edge.role });
  return finish(
    { ...file, edges: [...file.edges, { from: edge.from, to: edge.to, role: edge.role }] },
    {}
  );
}

export function removeCardEdge(file: SharedArgumentFile, edge: SharedEdge): CardEditResult {
  const at = file.edges.findIndex(
    (e) => e.from === edge.from && e.to === edge.to && e.role === edge.role
  );
  if (at < 0)
    return refuse({ code: "edge_not_found", from: edge.from, to: edge.to, role: edge.role });
  return finish({ ...file, edges: file.edges.filter((_, i) => i !== at) }, {});
}

/**
 * The file a replacement proposes: the body the caller gave with the Work's cite key and title filled in where it left
 * them out. A `paper.id` that is not the cite key is refused (`paperIdMismatch`: contracts, "与 sci-skills 对齐" 第一款补充);
 * the rest is the schema's to check.
 */
export function proposedFile(
  key: string,
  title: string,
  body: {
    paper?: { id?: string; title?: string } | undefined;
    arguments: unknown[];
    figures?: unknown[] | undefined;
    edges: unknown[];
  }
):
  | { ok: true; file: SharedArgumentFile }
  | { ok: false; rejection: CardEditRejection }
  | { ok: false; paperIdMismatch: { expected: string; got: string } } {
  const given = body.paper?.id;
  if (given !== undefined && given !== key)
    return { ok: false, paperIdMismatch: { expected: key, got: given } };
  const file = {
    version: 1,
    paper: { id: key, title: body.paper?.title ?? title },
    arguments: body.arguments,
    figures: body.figures ?? [],
    edges: body.edges,
  } as unknown as SharedArgumentFile;
  const problems = sharedArgumentProblems(file);
  if (problems.length > 0) return { ok: false, rejection: invalidRejection(problems) };
  return { ok: true, file };
}

// ---- The Work's own reading.json, when a card id goes ---------------------------------------- //

/**
 * How many entries of a `reading.json` name a card id: Audit Notes whose `cards` include one, and reference entries whose
 * `card` is one. What a save that makes those ids disappear leaves dangling in the Work's own folder.
 */
export function readingMentions(
  reading: ReadingFile,
  ids: ReadonlySet<string>
): { notes: number; references: number } {
  return {
    notes: (reading.audit ?? []).filter((a) => a.cards.some((c) => ids.has(c))).length,
    references: (reading.references ?? []).filter((r) => ids.has(r.card)).length,
  };
}

/**
 * The `reading.json` after a card was renamed (a kind change gives a card an id with the new prefix): every Audit Note
 * `cards` entry and every reference `card` that named an old id names the new one. Nothing else changes, unknown keys
 * included; the same value is returned (not a copy) when nothing named an old id.
 */
export function renameInReading(
  reading: ReadingFile,
  renames: ReadonlyMap<string, string>
): ReadingFile {
  const { notes, references } = readingMentions(reading, new Set(renames.keys()));
  if (notes === 0 && references === 0) return reading;
  const next: ReadingFile = { ...reading };
  if (reading.audit)
    next.audit = reading.audit.map((a) => ({
      ...a,
      cards: a.cards.map((c) => renames.get(c) ?? c),
    }));
  if (reading.references)
    next.references = reading.references.map((r) => ({
      ...r,
      card: renames.get(r.card) ?? r.card,
    }));
  return next;
}

// ---- The same rename, written into the file's own text ------------------------------------------ //

type JsonPath = (string | number)[];
interface StringSpan {
  path: JsonPath;
  start: number;
  end: number;
}

/** The byte-range of every string value of a JSON text with its path (object keys are not values); null when it is not JSON. */
function stringValueSpans(text: string): StringSpan[] | null {
  const spans: StringSpan[] = [];
  let i = 0;
  const ws = () => {
    while (i < text.length && " \t\r\n".includes(text[i] as string)) i++;
  };
  const str = (): [number, number] | null => {
    if (text[i] !== '"') return null;
    const start = i++;
    while (i < text.length) {
      const ch = text[i];
      if (ch === "\\") i += 2;
      else if (ch === '"') return [start, ++i];
      else i++;
    }
    return null;
  };
  const value = (path: JsonPath): boolean => {
    ws();
    const ch = text[i];
    if (ch === '"') {
      const r = str();
      if (!r) return false;
      spans.push({ path, start: r[0], end: r[1] });
      return true;
    }
    if (ch === "{") {
      i++;
      ws();
      if (text[i] === "}") return ++i > 0;
      for (;;) {
        ws();
        const k = str();
        if (!k) return false;
        let key: string;
        try {
          key = JSON.parse(text.slice(k[0], k[1])) as string;
        } catch {
          return false;
        }
        ws();
        if (text[i++] !== ":") return false;
        if (!value([...path, key])) return false;
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        return text[i++] === "}";
      }
    }
    if (ch === "[") {
      i++;
      ws();
      if (text[i] === "]") return ++i > 0;
      for (let n = 0; ; n++) {
        if (!value([...path, n])) return false;
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        return text[i++] === "]";
      }
    }
    const m = /^-?[0-9][0-9.eE+-]*|^true|^false|^null/.exec(text.slice(i));
    if (!m) return false;
    i += m[0].length;
    return true;
  };
  if (!value([])) return null;
  ws();
  return i === text.length ? spans : null;
}

/**
 * {@link renameInReading} applied to the file's own text: only the string literals that name an old id (an Audit Note's
 * `cards` entry, a reference's `card`) are replaced; key order, unknown keys, whitespace and every other byte stay as they
 * were. `null` when the text cannot be edited that way (not JSON, or the result does not parse to exactly what
 * `renameInReading` makes), and the caller then serializes the value instead.
 */
export function renameInReadingText(
  text: string,
  renames: ReadonlyMap<string, string>
): string | null {
  let spans: ReturnType<typeof stringValueSpans>;
  try {
    spans = stringValueSpans(text);
  } catch {
    return null; // nested too deeply for the scanner (RangeError): the caller writes the usual layout
  }
  if (!spans) return null;
  let parsed: ReadingFile;
  try {
    parsed = JSON.parse(text) as ReadingFile;
  } catch {
    return null;
  }
  const hits = spans.filter(
    (s) =>
      (s.path.length === 4 && s.path[0] === "audit" && s.path[2] === "cards") ||
      (s.path.length === 3 && s.path[0] === "references" && s.path[2] === "card")
  );
  // one scan, one join: the replaced values are collected in file order and the text is assembled once
  const pieces: string[] = [];
  let at = 0;
  for (const s of [...hits].sort((a, b) => a.start - b.start)) {
    let current: string;
    try {
      current = JSON.parse(text.slice(s.start, s.end)) as string;
    } catch {
      return null;
    }
    const to = renames.get(current);
    if (to === undefined) continue;
    pieces.push(text.slice(at, s.start), JSON.stringify(to));
    at = s.end;
  }
  pieces.push(text.slice(at));
  const out = pieces.join("");
  try {
    if (JSON.stringify(JSON.parse(out)) !== JSON.stringify(renameInReading(parsed, renames)))
      return null;
  } catch {
    return null;
  }
  return out;
}
