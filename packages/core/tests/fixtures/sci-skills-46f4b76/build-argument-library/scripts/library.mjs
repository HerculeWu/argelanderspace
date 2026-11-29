#!/usr/bin/env node
/**
 * The mechanical half of the build-argument-library skill. Zero dependencies
 * beyond build-paper-argument's json-schema.mjs and argument.schema.json.
 *
 *   node library.mjs check <paper dir>...
 *   node library.mjs merge <link-list.json> <library.json>
 *   node library.mjs card <library.json> <paper:card>
 *   node library.mjs uses <library.json> <paper:card>
 *
 * `check` validates the paper folders read-a-paper writes: argument.json in
 * the shared schema, and reading.json beside it. `merge` joins them into one
 * library.json: every paper's arguments, figures and edges with their ids
 * prefixed by the paper's key, the cross-paper links of the link list, and
 * the Audit Notes on the arguments they name. Which citation links to which
 * argument is the agent's judgement and arrives in the link list; nothing here
 * decides it. `card` and `uses` only read a library: one card, and every card
 * that depends on it.
 *
 * checkCanvas stays for research-proposal's proposal.mjs convert, which reads
 * the rounds written as Obsidian canvases before proposals were JSON.
 */

import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validate } from "../../build-paper-argument/scripts/json-schema.mjs";

/** Edge roles of argument.json and library.json. */
export const ROLES = ["grounds", "warrant", "backing", "rebuttal"];
export const ARGUMENT_FILE = "argument.json";
export const READING_FILE = "reading.json";
const SCHEMA_PATH = fileURLToPath(new URL("../../build-paper-argument/schema/argument.schema.json", import.meta.url));
// a key becomes an id prefix, so it must not contain the ":" separator
const KEY = /^[A-Za-z0-9._-]+$/;

export const USAGE = `usage:
  library.mjs check <paper dir>...                   validate paper folders (argument.json + reading.json)
  library.mjs merge <link-list.json> <library.json>  write the library (overwrites it)
  library.mjs card <library.json> <paper:card>       print one card of the library
  library.mjs uses <library.json> <paper:card>       list every card that depends on it, directly or not

paper folders in the link list are relative to the link list's directory.
errors go to stderr with a non-zero exit; merge writes nothing unless every input is valid.`;

/** A wrong invocation (exit 2), as opposed to invalid input (exit 1). */
export class UsageError extends Error {}

/** Invalid input; `problems` holds every reason found, not just the first. */
export class InvalidInput extends Error {
  constructor(problems) {
    super(problems.join("\n"));
    this.problems = problems;
  }
}

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v) => typeof v === "string" && v.trim() !== "";
const q = (v) => JSON.stringify(v);
let schemaCache = null;
const schema = () => (schemaCache ??= JSON.parse(readFileSync(SCHEMA_PATH, "utf-8")));

// ---------------------------------------------------------------- Obsidian canvases (rounds written before proposals were JSON)

/**
 * Problems that would keep an Obsidian canvas from opening; empty when it is usable.
 * Used to convert a proposal round written as a canvas.
 */
export function checkCanvas(canvas) {
  if (!isObject(canvas) || !Array.isArray(canvas.nodes)) return ["no `nodes` array"];
  const problems = [];
  const ids = new Set();
  for (const [i, node] of canvas.nodes.entries()) {
    if (!isObject(node) || typeof node.id !== "string" || node.id === "") {
      problems.push(`node ${i} has no id`);
      continue;
    }
    if (ids.has(node.id)) problems.push(`duplicate node id ${q(node.id)}`);
    ids.add(node.id);
    for (const field of ["x", "y", "width", "height"]) {
      if (!Number.isFinite(node[field])) problems.push(`node ${q(node.id)} has no numeric ${field}`);
    }
  }
  const edges = canvas.edges ?? [];
  if (!Array.isArray(edges)) return [...problems, "`edges` is not an array"];
  for (const [i, edge] of edges.entries()) {
    for (const end of ["fromNode", "toNode"]) {
      if (!ids.has(edge?.[end])) problems.push(`edge ${q(edge?.id ?? i)}: ${end} ${q(edge?.[end])} is not a card`);
    }
  }
  return problems;
}

// ---------------------------------------------------------------- graphs

/** Strongly connected components (Tarjan), emitted so that a component comes after every one it reaches. */
export function components(nodes, edges) {
  const next = new Map(nodes.map((n) => [n, []]));
  for (const [from, to] of edges) next.get(from)?.push(to);
  const index = new Map();
  const low = new Map();
  const stack = [];
  const onStack = new Set();
  const found = [];
  const visit = (v) => {
    index.set(v, index.size);
    low.set(v, index.get(v));
    stack.push(v);
    onStack.add(v);
    for (const w of next.get(v)) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v), low.get(w)));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v), index.get(w)));
      }
    }
    if (low.get(v) !== index.get(v)) return;
    const component = [];
    let w;
    do {
      w = stack.pop();
      onStack.delete(w);
      component.push(w);
    } while (w !== v);
    found.push(component);
  };
  for (const n of nodes) if (!index.has(n)) visit(n);
  return found;
}

/** The cycles of a graph, each as its sorted member ids; a node with an edge to itself is one. */
export function cycles(ids, edges) {
  const self = new Set(edges.filter(([a, b]) => a === b).map(([a]) => a));
  return components(ids, edges)
    .filter((c) => c.length > 1 || self.has(c[0]))
    .map((c) => [...c].sort());
}

/** Ids from which no path leads to any of `ends`, following edges from the used Claim to its user. */
export function offPath(ids, edges, ends) {
  const reaches = new Set(ends);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [from, to] of edges) {
      if (reaches.has(to) && !reaches.has(from)) {
        reaches.add(from);
        grew = true;
      }
    }
  }
  return ids.filter((id) => !reaches.has(id));
}

// ---------------------------------------------------------------- one paper: argument.json + reading.json

/** A reference entry as a card shows it: uncited domain knowledge is the reader's inference, so it says so. */
export const referenceText = (r) => (r.uncited ? `Uncited, taken as standard: ${r.entry}` : r.entry);

/** Problems of a paper's argument.json against argument.schema.json, one line each. */
export function schemaProblems(graph) {
  return validate(schema(), graph).map((e) => `${e.path.length ? `/${e.path.join("/")}` : "the file"} ${e.message}${e.rule ? ` (${e.rule})` : ""}`);
}

/**
 * Problems of one read paper; empty when it can join a library. `graph` is its
 * argument.json, `reading` its reading.json. An End is an argument nothing in
 * the paper uses (the schema already rejects an edge leaving one). A cycle, or a card with no path
 * to an End (an argument nothing uses left out of the Ends among them, a
 * figure that neither a Ground's source cites nor an edge carries on), is a
 * finding about the paper, so it passes only when an Audit Note in reading.json
 * names every card involved.
 */
export function checkPaper(graph, reading) {
  const schemaFound = schemaProblems(graph);
  if (schemaFound.length > 0) return schemaFound.map((p) => `argument.json: ${p}`);
  const problems = [];
  const ids = new Set();
  for (const node of [...graph.arguments, ...graph.figures]) {
    if (ids.has(node.id)) problems.push(`argument.json: id ${q(node.id)} is used twice`);
    ids.add(node.id);
  }
  const seen = new Set();
  for (const e of graph.edges) {
    for (const end of ["from", "to"]) if (!ids.has(e[end])) problems.push(`argument.json: edge ${e.from} -> ${e.to}: ${end} ${q(e[end])} is no argument or figure`);
    const key = `${e.from} ${e.to} ${e.role}`;
    if (seen.has(key)) problems.push(`argument.json: edge ${e.from} -> ${e.to} (${e.role}) repeats`);
    seen.add(key);
  }

  if (!isObject(reading)) return [...problems, "reading.json: not an object"];
  if (!isObject(reading.paper) || !isText(reading.paper.title)) problems.push('reading.json: no "paper" with a "title"');
  else if (reading.paper.year !== undefined && !Number.isInteger(reading.paper.year)) problems.push('reading.json: "paper.year" must be an integer');
  for (const field of ["references", "audit"]) {
    if (reading[field] !== undefined && !Array.isArray(reading[field])) problems.push(`reading.json: "${field}" is not an array`);
  }
  const references = Array.isArray(reading.references) ? reading.references : [];
  const audit = Array.isArray(reading.audit) ? reading.audit : [];
  references.forEach((r, i) => {
    if (!ids.has(r?.card)) problems.push(`reading.json: references[${i}]: ${q(r?.card)} is no argument of argument.json`);
    if (!isText(r?.entry)) problems.push(`reading.json: references[${i}]: empty "entry"`);
    if (r?.uncited !== undefined && typeof r.uncited !== "boolean") problems.push(`reading.json: references[${i}]: "uncited" must be true or false`);
  });
  const audited = new Set();
  audit.forEach((a, i) => {
    if (!Array.isArray(a?.cards) || a.cards.length === 0) problems.push(`reading.json: audit[${i}]: no "cards"`);
    for (const c of a?.cards ?? []) {
      if (!ids.has(c)) problems.push(`reading.json: audit[${i}]: ${q(c)} is no argument or figure of argument.json`);
      audited.add(c);
    }
    if (!isText(a?.note)) problems.push(`reading.json: audit[${i}]: empty "note"`);
  });
  if (problems.length > 0) return problems;

  const pairs = graph.edges.map((e) => [e.from, e.to]);
  for (const loop of cycles([...ids], pairs)) {
    const silent = loop.filter((c) => !audited.has(c));
    if (silent.length) problems.push(`argument.json: circular dependency through ${loop.join(", ")}; no Audit Note names ${silent.join(", ")}`);
  }
  // An End is what nothing in the paper uses: the graph decides it, not where the paper states it.
  const ends = graph.arguments.filter((a) => a.kind === "end").map((a) => a.id);
  const used = new Set(graph.edges.map((e) => e.from));
  const isArgument = new Set(graph.arguments.map((a) => a.id));
  // A figure sits inside the cards whose Grounds cite it; it needs no edge.
  const cited = new Set(graph.arguments.flatMap((a) => a.grounds.map((g) => g.source)));
  for (const id of offPath([...ids], pairs, ends)) {
    if (audited.has(id)) continue;
    if (!isArgument.has(id) && cited.has(id) && !used.has(id)) continue;
    if (isArgument.has(id) && !used.has(id)) problems.push(`argument.json: nothing uses ${id}, so it is an End: give it kind "end", or name it in an Audit Note`);
    else problems.push(`argument.json: ${id} has no path to an End, and no Audit Note names it`);
  }
  return problems;
}

const CAUSAL = /\b(because|since(?!\s+(?:\d|\$?t\s*=))|due to|so that|therefore|thus|hence|as shown by)\b|,\s+(?:so|revealing)\b|;/i;
const PLACE = /\b(Sects?\.|Sections?|Figs?\.|Figures?|Tables?|Eqs?\.|App\.|Appendix|Abstract|Introduction|Conclusions?|Summary)|§/i;
const SPECIFIC = /\bmodels?\s+\d+|\bFigs?\.?\s*\d+|\bFigures?\s+\d+|\bTables?\s+\d+/i;
const LIMITING = /\b(only|limit\w*|restrict\w*|qualitativ\w*|likely|unlikely|uncertain\w*|cannot|can ?not|can't|fail\w*|valid\w*|assum\w*|challeng\w*|requir\w*|except\w*|unless|approximat\w*|neglect\w*|ignor\w*|not|n't|beyond|caveat\w*|may|might|could|potential\w*|expect\w*|necessit\w*|necessar\w*|essential\w*|need\w*|designed|suggest\w*|negligib\w*|non-trivial)\b/i;
const QUOTE = /["\u201c]([^"\u201d]+)["\u201d]|(?:^|[\s(])['\u2018]([^'\u2019]+?)['\u2019](?=[\s).,;:]|$)/g;
const quotesLimit = (item) => [...item.matchAll(QUOTE)].some((m) => LIMITING.test(m[1] ?? m[2]));
const FIGURE_READING = /\b(Figs?\.?|Figures?|Tables?|Tab\.)\s*\d+/i;

/** The items of a Qualifier or Rebuttal: its `- ` lines, or the whole text when it has none. */
export const items = (text) => (/^\s*- /m.test(text) ? text.split("\n").map((l) => l.replace(/^\s*- /, "").trim()).filter(Boolean) : [text.trim()].filter(Boolean));

/**
 * Soft findings on any card's Claim and Warrant, whoever wrote it (read-a-paper,
 * build-paper-argument, research-proposal): a Claim with a causal connector or a
 * semicolon carries another element; a Warrant naming a model or figure is no
 * general rule. Each is a prompt to put the card to the tests of
 * read-a-paper/elements.md again, never an error.
 */
export function elementWarnings(a) {
  const warnings = [];
  const causal = a.claim?.match(CAUSAL);
  if (causal) warnings.push(`${a.id}: claim holds "${causal[0]}": move the reason to grounds or warrant, or keep it if it is no reason`);
  const specific = a.warrant?.match(SPECIFIC);
  if (specific) warnings.push(`${a.id}: warrant names ${specific[0]} of this paper: a general rule holds with them erased`);
  return warnings;
}

/**
 * Soft findings on one paper's cards, for the agent to look at again; they do
 * not fail the check, since a word can be innocent ("since 2000 Myr"). Besides
 * elementWarnings: a Qualifier or Rebuttal item with no place in the paper, or
 * no quoted limiting words, may be the reader's, not the paper's; an Audit Note
 * reading a figure or table judges the evidence.
 */
export function paperWarnings(graph, reading = {}) {
  const warnings = [];
  for (const [i, note] of (Array.isArray(reading?.audit) ? reading.audit : []).entries()) {
    const fig = typeof note?.note === "string" && note.note.replace(QUOTE, " ").match(FIGURE_READING);
    if (fig) warnings.push(`reading.json: audit[${i}] cites ${fig[0]}: an Audit Note sets the paper's texts against each other, with no reading of a figure or table`);
  }
  for (const a of graph.arguments ?? []) {
    warnings.push(...elementWarnings(a));
    for (const field of ["qualifier", "rebuttal"]) {
      for (const item of items(a[field] ?? "")) {
        if (!PLACE.test(item)) warnings.push(`${a.id}: ${field} item "${item}" gives no place in the paper: end it with where the paper states it, or drop it`);
        if (!quotesLimit(item)) warnings.push(`${a.id}: ${field} item "${item}" quotes no limiting words of the paper: quote them, or move a setup fact to grounds`);
      }
    }
  }
  return warnings;
}

/** A figure with an edge (it sits inside its card), or whose `file` names no image in the paper folder; a table typeset as text keeps its label. */
export function figureWarnings(graph, dir) {
  const IMAGE = /\.(png|jpe?g|gif|svg|webp|avif|pdf)$/i;
  const warnings = [];
  const figures = new Set((graph.figures ?? []).map((f) => f.id));
  for (const e of graph.edges ?? []) if (figures.has(e.from)) warnings.push(`${e.from}: edge to ${e.to}: a figure sits inside the card it grounds, named by a Ground's source; drop the edge`);
  for (const f of graph.figures ?? []) {
    if (f.kind === "table" && !IMAGE.test(f.file ?? "")) continue;
    if (!IMAGE.test(f.file ?? "") || !existsSync(join(dir, f.file))) warnings.push(`${f.id}: no image at ${JSON.stringify(f.file)}: save it in the folder, as figures/<key>-${f.id}.png, and give that path as "file"`);
  }
  return warnings;
}

/** Parse and check one paper folder; returns `{ graph, reading }` or throws with every problem prefixed by the folder. */
export function loadPaper(dir) {
  const problems = [];
  let graph;
  let reading;
  try {
    graph = readJson(join(dir, ARGUMENT_FILE));
  } catch (e) {
    if (!(e instanceof InvalidInput)) throw e;
    problems.push(...e.problems);
  }
  try {
    reading = readJson(join(dir, READING_FILE));
  } catch (e) {
    if (!(e instanceof InvalidInput)) throw e;
    problems.push(...e.problems);
  }
  if (problems.length > 0) throw new InvalidInput(problems);
  const found = checkPaper(graph, reading);
  if (found.length > 0) throw new InvalidInput(found.map((p) => `${dir}: ${p}`));
  return { graph, reading, warnings: [...figureWarnings(graph, dir), ...paperWarnings(graph, reading)].map((w) => `${dir}: ${w}`) };
}

// ---------------------------------------------------------------- the link list and the library

function checkRef(ref, keys, where, problems) {
  if (!isObject(ref) || typeof ref.paper !== "string" || typeof ref.card !== "string") {
    problems.push(`${where} needs "paper" and "card"`);
    return false;
  }
  if (!keys.has(ref.paper)) {
    problems.push(`${where}: unknown paper ${q(ref.paper)}`);
    return false;
  }
  return true;
}

/** Structural problems of a link list; whether its cards exist is checked by merge, against the papers. */
export function checkLinkList(list) {
  if (!isObject(list) || !Array.isArray(list.papers) || list.papers.length === 0) {
    return ["no `papers` array, or it is empty"];
  }
  const problems = [];
  const keys = new Set();
  for (const [i, paper] of list.papers.entries()) {
    const where = `papers[${i}]`;
    if (!isObject(paper) || typeof paper.key !== "string" || !KEY.test(paper.key)) {
      problems.push(`${where}: "key" must match ${KEY}`);
      continue;
    }
    if (keys.has(paper.key)) problems.push(`${where}: duplicate key ${q(paper.key)}`);
    keys.add(paper.key);
    if (!isText(paper.dir)) problems.push(`${where}: no "dir" path`);
    if (paper.label !== undefined && typeof paper.label !== "string") problems.push(`${where}: "label" must be a string`);
    if (paper.year !== undefined && !Number.isInteger(paper.year)) problems.push(`${where}: "year" must be an integer`);
  }
  for (const field of ["links", "notes"]) {
    if (list[field] !== undefined && !Array.isArray(list[field])) problems.push(`\`${field}\` is not an array`);
  }
  for (const [i, link] of (Array.isArray(list.links) ? list.links : []).entries()) {
    const where = `links[${i}]`;
    const from = checkRef(link?.from, keys, `${where}.from`, problems);
    const to = checkRef(link?.to, keys, `${where}.to`, problems);
    if (from && to && link.from.paper === link.to.paper) {
      problems.push(`${where}: both ends are in ${q(link.from.paper)}; a link joins two papers`);
    }
    if (!ROLES.includes(link?.role)) problems.push(`${where}: "role" must be one of ${ROLES.join(", ")}`);
  }
  for (const [i, note] of (Array.isArray(list.notes) ? list.notes : []).entries()) {
    const where = `notes[${i}]`;
    checkRef(note, keys, where, problems);
    if (!isText(note?.note)) problems.push(`${where}: empty "note"`);
  }
  return problems;
}

/**
 * Join read papers (`papers`: key -> { graph, reading }, each passing
 * checkPaper) into one library. Inputs are not modified. Returns the library
 * and the cross-paper cycles found, each a sorted list of "paper:card" ids.
 */
export function merge(list, papers) {
  const links = list.links ?? [];
  const notes = list.notes ?? [];
  const ref = (r) => `${r.paper}:${r.card}`;

  const library = { version: 1, papers: [], arguments: [], figures: [], edges: [] };
  const nodes = new Map();
  for (const entry of list.papers) {
    const { key } = entry;
    const { graph, reading } = papers.get(key);
    const p = reading.paper;
    library.papers.push({
      key,
      dir: entry.dir,
      label: entry.label ?? key,
      year: entry.year ?? p.year ?? null,
      title: p.title,
      authors: p.authors ?? "",
      doi: p.doi ?? "",
      arxiv: p.arxiv ?? "",
      bibcode: p.bibcode ?? "",
    });
    const refsOf = new Map();
    for (const r of reading.references ?? []) refsOf.set(r.card, [...(refsOf.get(r.card) ?? []), referenceText(r)]);
    const auditOf = new Map();
    for (const a of reading.audit ?? []) for (const c of a.cards) auditOf.set(c, [...(auditOf.get(c) ?? []), a.note.trim()]);
    for (const a of graph.arguments) {
      const card = { ...a, id: `${key}:${a.id}`, paper: key, references: refsOf.get(a.id) ?? [], audit: auditOf.get(a.id) ?? [] };
      library.arguments.push(card);
      nodes.set(card.id, card);
    }
    for (const f of graph.figures) {
      const card = { ...f, id: `${key}:${f.id}`, paper: key, audit: auditOf.get(f.id) ?? [] };
      library.figures.push(card);
      nodes.set(card.id, card);
    }
    for (const e of graph.edges) library.edges.push({ from: `${key}:${e.from}`, to: `${key}:${e.to}`, role: e.role, cross: false });
  }

  const problems = [];
  links.forEach((link, i) => {
    for (const end of ["from", "to"]) {
      if (!nodes.has(ref(link[end]))) problems.push(`links[${i}].${end}: no card ${q(link[end].card)} in ${q(link[end].paper)}`);
    }
    const to = nodes.get(ref(link.to));
    if (to && !("claim" in to)) problems.push(`links[${i}].to: ${q(ref(link.to))} is a figure; a link ends at an argument`);
  });
  notes.forEach((note, i) => {
    if (!nodes.has(ref(note))) problems.push(`notes[${i}]: no card ${q(note.card)} in ${q(note.paper)}`);
  });
  if (problems.length > 0) throw new InvalidInput(problems);

  for (const link of links) library.edges.push({ from: ref(link.from), to: ref(link.to), role: link.role, cross: true });
  for (const note of notes) nodes.get(ref(note)).audit.push(note.note.trim());

  // read-a-paper already reports cycles inside one paper; only those a link closes are new here
  const found = [];
  const pairs = library.edges.map((e) => [e.from, e.to]);
  const crossing = library.edges.filter((e) => e.cross);
  for (const loop of cycles([...nodes.keys()], pairs)) {
    const members = new Set(loop);
    if (!crossing.some((e) => members.has(e.from) && members.has(e.to))) continue;
    found.push(loop);
    for (const member of loop) nodes.get(member).audit.push(`Circular dependency across papers, through: ${loop.join(", ")}.`);
  }
  return { library, cycles: found };
}

/** Problems that would make a library's cards unreadable; empty when it is usable. */
export function checkLibrary(library) {
  if (!isObject(library) || !Array.isArray(library.papers) || !Array.isArray(library.arguments)) return ["no `papers` and `arguments` arrays; is this a library.json?"];
  const problems = [];
  const ids = new Set();
  for (const [i, n] of [...library.arguments, ...(library.figures ?? [])].entries()) {
    if (!isObject(n) || !isText(n.id)) {
      problems.push(`card ${i} has no id`);
      continue;
    }
    if (ids.has(n.id)) problems.push(`duplicate card id ${q(n.id)}`);
    ids.add(n.id);
  }
  for (const [i, e] of (library.edges ?? []).entries()) {
    for (const end of ["from", "to"]) if (!ids.has(e?.[end])) problems.push(`edge ${i}: ${end} ${q(e?.[end])} is not a card`);
  }
  return problems;
}

/** The ids of every argument and figure of a library. */
export const libraryIds = (library) => new Set([...library.arguments, ...(library.figures ?? [])].map((n) => n.id));

/** What `card` prints: the card as markdown, Toulmin elements as sections, Audit Notes last. */
export function cardContent(card) {
  const out = [];
  const sec = (name, body) => {
    if (isText(body)) out.push(`## ${name}\n${body.trim()}`);
  };
  const list = (items) => items.map((s) => `- ${s}`).join("\n");
  if (card.kind === "figure" || card.kind === "table") {
    out.push(`# ${card.id} · ${card.kind}\n${card.shows}`);
    sec("File", card.file ?? "");
  } else {
    out.push(`# ${card.id} · ${card.kind}${card.rank ? ` · ${card.rank}` : ""}\n${card.title}`);
    sec("Sentence", card.sentence);
    sec("Reader", card.reader);
    sec("Claim", card.claim);
    sec("Grounds", list((card.grounds ?? []).map((g) => `${g.text}${g.source ? ` (source: ${g.source})` : ""}`)));
    sec("Warrant", `${card.warrant ?? ""}${card.warrant_implicit ? " (implicit)" : ""}`);
    sec("Backing", card.backing);
    sec("Qualifier", card.qualifier);
    sec("Rebuttal", card.rebuttal);
    sec("Sources", list(card.sources ?? []));
    sec("Cites", list(card.cites ?? []));
    sec("References", list(card.references ?? []));
  }
  for (const note of card.audit ?? []) sec("Audit Note", note);
  return out.join("\n\n");
}

/**
 * Every card that depends on `id`, directly or through other cards, following
 * edges from the Claim that is used to the argument that uses it. Breadth-first:
 * a card at `depth` 1 uses `id` itself; `via` is the card it uses, in the role `role`.
 */
export function dependents(library, id) {
  const out = new Map();
  for (const edge of library.edges ?? []) {
    if (!out.has(edge.from)) out.set(edge.from, []);
    out.get(edge.from).push(edge);
  }
  const found = [];
  const seen = new Set([id]);
  let frontier = [id];
  for (let depth = 1; frontier.length > 0; depth++) {
    const next = [];
    for (const via of frontier) {
      const edges = [...(out.get(via) ?? [])].sort((a, b) => a.to.localeCompare(b.to));
      for (const edge of edges) {
        if (seen.has(edge.to)) continue;
        seen.add(edge.to);
        found.push({ id: edge.to, depth, role: edge.role, via });
        next.push(edge.to);
      }
    }
    frontier = next;
  }
  return found;
}

export function readJson(path) {
  let text;
  try {
    text = readFileSync(path, "utf-8");
  } catch (e) {
    throw new InvalidInput([`${path}: cannot read (${e.code ?? e.message})`]);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new InvalidInput([`${path}: not valid JSON`]);
  }
}

/** Parse a library.json; throws with every problem that would make its cards unreadable. */
export function loadLibrary(path) {
  const library = readJson(path);
  const problems = checkLibrary(library);
  if (problems.length > 0) throw new InvalidInput(problems.map((p) => `${path}: ${p}`));
  library.figures ??= [];
  library.edges ??= [];
  return library;
}

function libraryCard(args, command) {
  if (args.length !== 2) throw new UsageError(`${command} takes a library.json and a card id`);
  const [path, id] = args;
  const library = loadLibrary(path);
  const card = [...library.arguments, ...library.figures].find((n) => n.id === id);
  if (!card) throw new InvalidInput([`${path}: no card ${q(id)}`]);
  return { library, card };
}

function runCard(args, out) {
  const { card } = libraryCard(args, "card");
  out(`${cardContent(card)}\n`);
}

function runUses(args, out) {
  const { library, card } = libraryCard(args, "uses");
  const found = dependents(library, card.id);
  if (found.length === 0) out(`no card uses ${card.id}\n`);
  for (const d of found) out(`${d.depth} ${d.id} (${d.role} of ${d.via})\n`);
}

function runCheck(dirs, out) {
  if (dirs.length === 0) throw new UsageError("check needs at least one paper folder");
  const problems = [];
  for (const dir of dirs) {
    try {
      for (const w of loadPaper(dir).warnings) out(`warning: ${w}\n`);
      out(`ok ${dir}\n`);
    } catch (e) {
      if (!(e instanceof InvalidInput)) throw e;
      problems.push(...e.problems);
    }
  }
  if (problems.length > 0) throw new InvalidInput(problems);
}

function runMerge(args, out) {
  if (args.length !== 2) throw new UsageError("merge takes a link list and an output path");
  const [listPath, outPath] = args;
  const list = readJson(listPath);
  const listProblems = checkLinkList(list);
  if (listProblems.length > 0) throw new InvalidInput(listProblems.map((p) => `${listPath}: ${p}`));

  const papers = new Map();
  const problems = [];
  for (const paper of list.papers) {
    try {
      papers.set(paper.key, loadPaper(resolve(dirname(listPath), paper.dir)));
    } catch (e) {
      if (!(e instanceof InvalidInput)) throw e;
      problems.push(...e.problems);
    }
  }
  if (problems.length > 0) throw new InvalidInput(problems);

  const { library, cycles: found } = merge(list, papers);
  writeFileSync(outPath, `${JSON.stringify(library, null, 2)}\n`);
  out(`wrote ${outPath}: ${library.papers.length} papers, ${library.arguments.length} arguments, ${library.figures.length} figures, ${(list.links ?? []).length} cross-paper links\n`);
  for (const loop of found) out(`cycle across papers: ${loop.join(", ")}\n`);
}

/** Run one command; returns the process exit code. */
export function run(argv, io = {}) {
  const out = io.stdout ?? ((s) => process.stdout.write(s));
  const err = io.stderr ?? ((s) => process.stderr.write(s));
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    out(`${USAGE}\n`);
    return argv.length === 0 ? 2 : 0;
  }
  const [command, ...rest] = argv;
  try {
    if (command === "check") runCheck(rest, out);
    else if (command === "merge") runMerge(rest, out);
    else if (command === "card") runCard(rest, out);
    else if (command === "uses") runUses(rest, out);
    else throw new UsageError(`unknown command: ${command}`);
    return 0;
  } catch (e) {
    if (e instanceof InvalidInput) {
      for (const problem of e.problems) err(`error: ${problem}\n`);
      return 1;
    }
    err(`error: ${e instanceof Error ? e.message : String(e)}\n`);
    if (e instanceof UsageError) {
      err(`${USAGE}\n`);
      return 2;
    }
    return 1;
  }
}

// realpath: skills are usually installed as symlinks, and argv[1] keeps the link path
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run(process.argv.slice(2));
}
