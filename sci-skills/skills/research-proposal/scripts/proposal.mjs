#!/usr/bin/env node
/**
 * The mechanical half of the research-proposal skill. Zero dependencies
 * beyond build-argument-library's library.mjs and build-paper-argument's
 * json-schema.mjs.
 *
 *   node proposal.mjs check <round-N.json> <library.json>
 *   node proposal.mjs convert <round-N.canvas>
 *
 * `check` validates a proposal against ../schema/proposal.schema.json, then
 * for what proposal-output.md fixes beyond it: edges naming cards, library
 * cards that exist, a Verification under every Conjecture, a shallow
 * Conjecture on every costly Verification. It prints the element tests'
 * findings on Claims and Warrants as warnings. `convert` turns a round written
 * as an Obsidian canvas, before proposals were JSON, into round-N.json beside
 * it, keeping every card's id and the text its fingerprint is taken of.
 * Whether the proposal is worth doing is the user's judgement; nothing here
 * weighs it.
 */

import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkCanvas, elementWarnings, InvalidInput, libraryIds, loadLibrary, readJson, UsageError } from "../../build-argument-library/scripts/library.mjs";
import { validate } from "../../build-paper-argument/scripts/json-schema.mjs";

export const SCHEMA_PATH = fileURLToPath(new URL("../schema/proposal.schema.json", import.meta.url));
let schemaCache = null;
const schema = () => (schemaCache ??= JSON.parse(readFileSync(SCHEMA_PATH, "utf-8")));

export const ROUND_FILE = /^round-(\d+)\.json$/;
export const ARGUMENT_KINDS = ["motivation", "discussion", "benchmark", "result"];
// a library card named in a card's text: `<paper key>:<card id>`, keys as library.mjs allows them
const CARD_REF = /`([A-Za-z0-9._-]+):([^`\s]+)`/g;
const SHALLOW = "shallow";
const EXCEPTION = "⚠";

export const USAGE = `usage:
  proposal.mjs check <round-N.json> <library.json>  check a proposal against its Argument Library
  proposal.mjs convert <round-N.canvas>             write round-N.json beside a round written as a canvas

errors go to stderr with a non-zero exit, all of them at once; warnings go to stdout.`;

const q = (v) => JSON.stringify(v);
const isText = (v) => typeof v === "string" && v.trim() !== "";

/** The `<paper>:<card>` references in a text; a URL's `scheme://` is not one. */
export function cardRefs(text) {
  return [...(text ?? "").matchAll(CARD_REF)].filter((m) => !m[2].startsWith("//")).map((m) => ({ paper: m[1], id: `${m[1]}:${m[2]}` }));
}

/** Every text a card holds, for the library references inside it. */
function cardTexts(card) {
  return [
    card.title, card.summary, card.claim, ...(card.grounds ?? []).flatMap((g) => [g.text, g.source]), card.warrant, card.backing, card.qualifier, card.rebuttal,
    card.design, ...(card.needs ?? []).map((n) => n.text), card.yields, card.scale, card.yardstick, ...(card.for_user ?? []),
    card.criterion, card.effect_size, card.holds, card.fails, card.exception, card.text, card.lacks, ...(card.extra ?? []).map((e) => e.text),
  ].filter((t) => typeof t === "string");
}

// ---------------------------------------------------------------- reading a round

/** The proposal's problems against proposal.schema.json, one line each. */
export function schemaProblems(proposal) {
  return validate(schema(), proposal).map((e) => {
    const [top, index, ...rest] = e.path;
    const item = top === "cards" && typeof index === "number" ? proposal.cards?.[index] : undefined;
    const where = item?.id ? `card ${q(item.id)}${rest.length ? `: ${rest.join(".")}` : ""}` : e.path.length ? e.path.join(".") : "the file";
    return `${where} ${e.message}${e.rule ? ` (${e.rule})` : ""}`;
  });
}

/** Read a round-N.json and check it against the schema only; throws with every problem. */
export function loadRound(path) {
  const proposal = readJson(path);
  const problems = schemaProblems(proposal);
  if (problems.length > 0) throw new InvalidInput(problems.map((p) => `${path}: ${p}`));
  return proposal;
}

// ---------------------------------------------------------------- check

/**
 * Problems of a proposal checked against the library, and warnings for the
 * agent to look at again. The schema comes first: when the file does not match
 * it, its problems are all that is reported.
 */
export function checkProposal(proposal, library) {
  const problems = schemaProblems(proposal);
  if (problems.length > 0) return { problems, warnings: [] };
  const warnings = [];
  const byId = new Map();
  for (const c of proposal.cards) {
    if (c.id === "goal" || byId.has(c.id)) problems.push(`id ${q(c.id)} is used twice`);
    byId.set(c.id, c);
  }
  const ids = new Set(["goal", ...byId.keys()]);

  const inLibrary = libraryIds(library);
  const kindOf = new Map(library.arguments.map((a) => [a.id, a.kind]));
  const papers = new Set(library.papers.map((p) => p.key));
  for (const c of proposal.cards) {
    const where = `card ${q(c.id)}`;
    if (c.kind === "library") {
      if (!inLibrary.has(c.id)) problems.push(`${where}: no such card in the library`);
      else {
        const category = { native: "native", end: "end" }[kindOf.get(c.id)] ?? "intermediate";
        if (c.category !== category) problems.push(`${where}: category is ${q(c.category)}, but the library card is ${q(category)}`);
      }
    }
    for (const ref of new Set(cardTexts(c).flatMap((t) => cardRefs(t).map((r) => r.id)))) {
      if (inLibrary.has(ref)) continue;
      const paper = ref.split(":")[0];
      problems.push(`${where}: names ${q(ref)}, ${papers.has(paper) ? "which is not a card of the library" : `but no paper ${q(paper)} is in the library`}`);
    }
    if ([...ARGUMENT_KINDS, "conjecture"].includes(c.kind)) {
      if (!isText(c.warrant)) problems.push(`${where}: no Warrant; an argument cannot stand without one: write the rule, and mark it implicit where the library leaves it unstated`);
      if (c.kind !== "conjecture" && (c.grounds ?? []).length === 0) problems.push(`${where}: no Grounds`);
      warnings.push(...elementWarnings(c));
    }
    if (c.kind === "outlook" && !isText(c.text)) problems.push(`${where}: no text`);
  }

  const seen = new Set();
  for (const [i, e] of proposal.edges.entries()) {
    const where = `edge ${i} (${e.from} → ${e.to})`;
    const key = `${e.from} ${e.to} ${e.role} ${e.outcome ?? ""}`;
    if (seen.has(key)) problems.push(`${where}: repeats ${e.role}`);
    seen.add(key);
    for (const end of ["from", "to"]) if (!ids.has(e[end])) problems.push(`${where}: ${q(e[end])} is no card`);
    if (e.outcome && byId.get(e.from)?.kind !== "conjecture") problems.push(`${where}: only an edge from a Conjecture carries an outcome`);
  }

  const groundsFrom = (id) => proposal.edges.filter((e) => e.from === id && e.role === "grounds" && !e.outcome).map((e) => byId.get(e.to)).filter(Boolean);
  const verifications = proposal.cards.filter((c) => c.kind === "verification");
  const grounded = new Set(verifications.flatMap((v) => groundsFrom(v.id).map((c) => c.id)));
  for (const c of proposal.cards.filter((c) => c.kind === "conjecture" && !grounded.has(c.id))) {
    problems.push(`card ${q(c.id)}: no Verification grounds this Conjecture`);
  }
  for (const v of verifications.filter((v) => v.cost === "costly")) {
    const cs = groundsFrom(v.id).filter((c) => c.kind === "conjecture");
    const shallow = cs.some((c) => (c.tags ?? []).includes(SHALLOW) && isText(c.holds) && isText(c.fails));
    const excepted = cs.some((c) => (c.tags ?? []).some((t) => t.startsWith(EXCEPTION)) && isText(c.exception));
    if (!shallow && !excepted) problems.push(`costly Verification ${q(v.id)}: grounds no Conjecture tagged ${SHALLOW} with both "holds" and "fails", and none tagged ${EXCEPTION} with its exception`);
  }
  return { problems, warnings };
}

function runCheck(args, out) {
  if (args.length !== 2) throw new UsageError("check takes a round-N.json and a library.json");
  const [path, libraryPath] = args;
  const problems = [];
  let proposal;
  let library;
  try {
    proposal = readJson(path);
  } catch (e) {
    if (!(e instanceof InvalidInput)) throw e;
    problems.push(...e.problems);
  }
  try {
    library = loadLibrary(libraryPath);
  } catch (e) {
    if (!(e instanceof InvalidInput)) throw e;
    problems.push(...e.problems);
  }
  if (problems.length > 0) throw new InvalidInput(problems);
  const found = checkProposal(proposal, library);
  for (const w of found.warnings) out(`warning: ${w}\n`);
  if (found.problems.length > 0) throw new InvalidInput(found.problems.map((p) => `${path}: ${p}`));
  out(`ok ${path}\n`);
}

// ---------------------------------------------------------------- convert (from an Obsidian canvas)

const LABEL_LINE = /^\*\*([^*]+?)\*\*:?\s?(.*)$/;
const HEADING = /^#+\s*([A-Z]\d+)\s*·\s*(.*)$/;
const LIBRARY_HEADING = /^`([A-Za-z0-9._-]+:[^`\s]+)`\s*·\s*(\S.*?)\s*$/;
const FROM_ROUND = /^from round (\d+)/;
const KIND_WORD = { M: "motivation", D: "discussion", B: "benchmark", R: "result", V: "verification", C: "conjecture", O: "outlook" };

/**
 * A card's text cut into its bold fields, as progress.mjs has always cut them
 * for fingerprints: a field runs from `**Label**:` to the next blank line or
 * the next line that starts with `**`. Anything else is a loose paragraph.
 */
export function sections(text) {
  const out = [];
  let current = null;
  for (const line of (text ?? "").split("\n")) {
    const m = line.trim().match(LABEL_LINE);
    if (m) {
      current = { label: m[1].trim(), lines: m[2] ? [m[2]] : [] };
      out.push(current);
    } else if (line.trim() === "") {
      current = null;
    } else if (current) {
      current.lines.push(line);
    } else {
      current = { label: "", lines: [line] };
      out.push(current);
    }
  }
  return out.map((s) => ({ label: s.label, text: s.lines.join("\n").trim() }));
}

const bullets = (text) => text.split("\n").map((l) => l.replace(/^\s*[-*]\s+/, "").trim()).filter(Boolean);

/** One canvas card as a card of round-N.json, or null for the legend; `extra` collects fields the format has no place for. */
export function convertCard(node) {
  const text = node.text ?? "";
  const [first, ...restLines] = text.split("\n");
  const lib = first.trim().match(LIBRARY_HEADING);
  if (lib) {
    const body = restLines.join("\n").trim();
    const word = lib[2].toLowerCase();
    return {
      id: lib[1],
      kind: "library",
      category: word.startsWith("end") ? "end" : word.startsWith("native") ? "native" : "intermediate",
      summary: body.replace(/\s*\*\*\(reader's inference\)\*\*\s*/g, " ").trim() || "(no summary on the canvas)",
      ...(/reader's inference/.test(text) ? { inference: true } : {}),
    };
  }
  const h = first.trim().match(HEADING);
  if (!h || !KIND_WORD[h[1][0]]) return null;
  const id = h[1];
  const kind = KIND_WORD[id[0]];
  const parts = h[2].split("·").map((t) => t.trim()).filter(Boolean);
  const head = parts.shift() ?? "";
  const card = { id, kind };
  const tags = [];
  for (const t of parts) {
    const m = t.match(FROM_ROUND);
    if (m) card.from_round = Number(m[1]);
    if (kind === "verification" && (t === "costly" || t === "cheap")) card.cost = t;
    else if (!(m && t === m[0]) && !(kind === "outlook" && /no commitment/.test(t))) tags.push(t);
  }
  const title = head.includes(":") ? head.slice(head.indexOf(":") + 1).trim() : "";
  if (title) card.title = title;
  if (kind === "outlook") card.costly = /costly Verification/.test(h[2]);
  if (tags.length > 0) card.tags = tags;

  const extra = [];
  const loose = [];
  const set = (key, value) => (card[key] ? extra.push({ label: key, text: value }) : (card[key] = value));
  for (const s of sections(restLines.join("\n"))) {
    if (!s.text) continue;
    const label = s.label.toLowerCase();
    if (label === "") loose.push(s.text);
    else if (label === "claim") set("claim", s.text);
    else if (label === "grounds") card.grounds = [...(card.grounds ?? []), { text: s.text }];
    else if (label === "warrant") set("warrant", s.text);
    else if (label === "backing") set("backing", s.text);
    else if (label === "qualifier") set("qualifier", s.text);
    else if (label === "rebuttal") set("rebuttal", s.text);
    else if (label === "design (argument)") set("design", s.text);
    else if (label === "needs") card.needs = bullets(s.text).map((l) => ({ met: !/^✗/.test(l), text: l.replace(/^[✓✗]\s*/, "") || l }));
    else if (label === "yields") set("yields", s.text);
    else if (label === "scale") set("scale", s.text);
    else if (label === "yardstick") set("yardstick", s.text);
    else if (label === "for the user to decide") card.for_user = bullets(s.text);
    else if (label === "rebuttal (criterion)") set("criterion", s.text);
    else if (label === "effect size") set("effect_size", s.text);
    else if (label === "if it holds") set("holds", s.text.replace(/^→\s*/, ""));
    else if (label === "if it fails") set("fails", s.text.replace(/^→\s*/, ""));
    else if (label === "exception") set("exception", s.text);
    else if (label === "lacks") set("lacks", s.text);
    else extra.push({ label: s.label, text: s.text });
  }
  // "**If it holds** → …" puts the arrow inside the label line
  if (kind === "outlook") card.text = loose.join("\n\n");
  else for (const t of loose) extra.push({ label: "", text: t });
  if (ARGUMENT_KINDS.includes(kind) || kind === "conjecture") {
    card.claim ??= "";
    card.warrant ??= "";
    if (kind !== "conjecture") card.grounds ??= [];
  }
  if (kind === "verification") {
    card.cost ??= "cheap";
    card.design ??= "";
    card.needs ??= [];
    card.yields ??= "";
  }
  if (kind === "conjecture") card.criterion ??= "";
  if (kind === "outlook") card.lacks ??= "";
  if (extra.length > 0) card.extra = extra;
  return card;
}

/** The goal card's fields; whatever has no field of its own goes to notes, as written. */
export function convertGoal(text) {
  const goal = { question: "", object: "", levers: "", quantities: "", notes: "" };
  const notes = [];
  const key = { question: "question", object: "object", levers: "levers", "quantities to look at": "quantities" };
  for (const s of sections(text.split("\n").slice(1).join("\n"))) {
    const k = key[s.label.toLowerCase()];
    if (k && !goal[k]) goal[k] = s.text;
    else notes.push(s.label ? `**${s.label}**${s.text ? `: ${s.text}` : ""}` : s.text);
  }
  goal.notes = notes.filter(Boolean).join("\n\n");
  return goal;
}

/** A proposal canvas as round-N.json; `report` lists what the agent should look at. */
export function convertCanvas(canvas, name, round) {
  const problems = checkCanvas(canvas);
  if (problems.length > 0) throw new InvalidInput(problems);
  const idOf = new Map();
  const cards = [];
  const report = [];
  let goal = null;
  for (const node of canvas.nodes) {
    const text = node.text ?? "";
    if (/^#\s*Goal\b/.test(text.trim())) {
      goal = convertGoal(text.trim());
      idOf.set(node.id, "goal");
      continue;
    }
    const card = convertCard(node);
    if (!card) {
      if (!/^#\s*Legend\b/.test(text.trim())) report.push(`left out canvas node ${q(node.id)}: ${q(text.split("\n")[0].slice(0, 60))} is no card of the format`);
      continue;
    }
    if (cards.some((c) => c.id === card.id)) throw new InvalidInput([`two cards are ${card.id}`]);
    idOf.set(node.id, card.id);
    cards.push(card);
    for (const e of card.extra ?? []) report.push(`${card.id}: kept ${e.label ? `**${e.label}**` : "a loose paragraph"} under extra`);
  }
  if (!goal) throw new InvalidInput(["no goal card (# Goal · round N)"]);
  const edges = [];
  for (const e of canvas.edges ?? []) {
    const from = idOf.get(e.fromNode);
    const to = idOf.get(e.toNode);
    if (!from || !to) continue;
    const m = (e.label ?? "").match(/^(?:(holds|fails) → )?(Grounds|Warrant|Backing|Rebuttal)$/);
    if (!m) {
      report.push(`left out edge ${from} → ${to}: label ${q(e.label ?? "")}`);
      continue;
    }
    edges.push({ from, to, role: m[2].toLowerCase(), ...(m[1] ? { outcome: m[1] } : {}) });
  }
  // a Conjecture's heading names its Verification: make sure the edge says so too
  for (const node of canvas.nodes) {
    const m = (node.text ?? "").match(/^#+\s*(C\d+)\s*·\s*Conjecture\s*\((V\d+)\)/);
    if (m && cards.some((c) => c.id === m[2]) && !edges.some((e) => e.from === m[2] && e.to === m[1] && e.role === "grounds")) {
      edges.push({ from: m[2], to: m[1], role: "grounds" });
      report.push(`added edge ${m[2]} → ${m[1]} (grounds) from the Conjecture's heading`);
    }
  }
  return { proposal: { version: 1, name, round, goal, cards, edges }, report };
}

function runConvert(args, out) {
  if (args.length !== 1) throw new UsageError("convert takes one round-N.canvas");
  const [path] = args;
  const m = basename(path).match(/^round-(\d+)\.canvas$/);
  if (!m) throw new UsageError(`${path}: not named round-N.canvas`);
  const target = join(dirname(path), `round-${m[1]}.json`);
  if (existsSync(target)) throw new InvalidInput([`${target}: already exists; convert writes a new file only`]);
  const { proposal, report } = convertCanvas(readJson(path), basename(dirname(resolve(path))), Number(m[1]));
  const problems = schemaProblems(proposal);
  for (const r of report) out(`note: ${r}\n`);
  for (const p of problems) out(`note: ${p}\n`);
  writeFileSync(target, `${JSON.stringify(proposal, null, 2)}\n`);
  out(`wrote ${target} · ${proposal.cards.length} cards, ${proposal.edges.length} edges${problems.length > 0 ? ` · ${problems.length} schema problems to fix by hand` : ""}\n`);
}

// ---------------------------------------------------------------- main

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
    else if (command === "convert") runConvert(rest, out);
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
