import { readFileSync } from "node:fs";
import { fileURLToPath, URL as NodeURL } from "node:url";
import { expect, it } from "vitest";

// Stage 9 M3: zh-CN.json is the single source of truth for UI copy; en.json
// must mirror it exactly — same key set, non-empty leaves, and the same
// {{placeholder}} variable names per key.
// (node:url's URL, not happy-dom's, so fileURLToPath accepts it.)
const LOCALES = fileURLToPath(new NodeURL("../src/locales", import.meta.url));

type Tree = { [key: string]: Tree | string };

function load(name: string): Tree {
  return JSON.parse(readFileSync(`${LOCALES}/${name}`, "utf8")) as Tree;
}

function flatten(tree: Tree, prefix = "", out: Record<string, string> = {}): Record<string, string> {
  for (const [k, v] of Object.entries(tree)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out[p] = v;
    else flatten(v, p, out);
  }
  return out;
}

const VAR_RE = /\{\{(\w+)\}\}/g;

function vars(s: string): string[] {
  return [...new Set([...s.matchAll(VAR_RE)].map((m) => m[1]))].sort();
}

const zh = flatten(load("zh-CN.json"));
const en = flatten(load("en.json"));

it("zh-CN and en have identical key sets", () => {
  const missing = Object.keys(zh).filter((k) => !(k in en));
  const extra = Object.keys(en).filter((k) => !(k in zh));
  expect({ missing, extra }).toEqual({ missing: [], extra: [] });
});

it("every zh-CN leaf is a non-empty string", () => {
  const empty = Object.entries(zh)
    .filter(([, v]) => v.trim() === "")
    .map(([k]) => k);
  expect(empty).toEqual([]);
});

it("every en leaf is a non-empty string", () => {
  const empty = Object.entries(en)
    .filter(([, v]) => v.trim() === "")
    .map(([k]) => k);
  expect(empty).toEqual([]);
});

it("placeholder variables match between zh-CN and en", () => {
  const mismatches = Object.keys(zh)
    .filter((k) => k in en)
    .map((k) => ({ k, zhVars: vars(zh[k]), enVars: vars(en[k]) }))
    .filter(({ zhVars, enVars }) => zhVars.join(" ") !== enVars.join(" "))
    .map(({ k, zhVars, enVars }) => `${k}: zh {${zhVars.join(", ")}} vs en {${enVars.join(", ")}}`);
  expect(mismatches).toEqual([]);
});

// A zh-CN value identical to its en value is either a forgotten translation or
// deliberately the same. The deliberate ones are listed here, each with its
// reason; anything else equal across the two files fails, so an English string
// pasted into zh-CN.json is caught.
const SAME_IN_BOTH: Record<string, string> = {
  // Proper names and product names
  "shell.tweaks.language.zhCN": "language-picker endonym",
  "shell.tweaks.language.en": "language-picker endonym",
  "copilot.title": "product name",
  "settings.groups.copilot": "product name",
  "tutorial.chapters.copilot.title": "product name",
  "mail.add.gmail": "service name",
  "mail.add.icloud": "service name",
  "library.detail.tabs.bib": "format name BibTeX",
  "library.importDialog.bibcodeLabel": "ADS term bibcode",
  // Glossary terms of the research method (CONTEXT.md), kept in English in both interface languages
  "argumentLibrary.audit.title": "glossary term Audit Note",
  "argumentLibrary.terms.auditNote": "glossary term Audit Note",
  "argumentLibrary.terms.short": "glossary term Short",
  // Abbreviations, protocol and format names, code tokens
  "shell.palette.esc": "key name shown as a keycap",
  "mail.add.tls": "protocol name",
  "mail.add.starttls": "protocol name",
  "mail.add.protocolImap": "protocol name",
  "mail.add.protocolSmtp": "protocol name",
  "writer.types.latex": "format name LaTeX",
  "writer.field.latexSource": "format name LaTeX",
  "settings.tex.source.path": "the PATH environment variable",
  "providers.apiKey": "technical term, kept in English in neighbouring zh strings",
  "providers.baseUrl": "technical field name matching the provider config",
  "providers.modelId": "technical field name matching the provider config",
  "settings.ads.token": "technical term, kept in English in neighbouring zh strings",
  "settings.cli.skills": "the skills folder name agents look for",
  // Placeholders and format strings with nothing to translate
  "library.importDialog.bibcodePlaceholder": "example bibcode",
  "library.importDialog.bibPlaceholder": "example BibTeX entry",
  "settings.services.contactPlaceholder": "example e-mail address",
  "writer.comments.forCell": "format string: separator and {{type}}",
  "copilot.tools.result.diff": "format string: +added −removed",
  "argument.view.panel.untitled": "placeholder dash",
  "argument.problem.fields.id": "field name id",
  "copilot.argument.counts": "format string of interpolations",
  "argument.legacy.kind.native": "domain term Native",
  "argument.legacy.kind.end": "domain term End",
  "tutorial.ui.rail.chapterLabel": "format string of interpolations",
  "tutorial.ui.rail.stepRow": "format string of interpolations",
  "copilot.shelfCard.skipLine": "format string of interpolations",
  "copilot.shelfCard.kind.latex": "format name LaTeX",
  "copilot.shelfCard.kind.pdf": "format name PDF",
  "copilot.shelfCard.field.doi": "identifier name DOI",
  "copilot.shelfCard.field.bibcode": "identifier name ADS bibcode",
  "tutorial.steps.prepare.agent.skill": "skill names, code tokens",
  "tutorial.steps.prepare.agent.promptBrowser": "URL",
  "tutorial.steps.copilot.agent.skill": "skill names, code tokens",
  "tutorial.steps.intake.agent.skill": "skill names, code tokens",
  // Toulmin-model terms the domain language keeps in English (CONTEXT.md)
  "argument.canvas.roleGrounds": "Toulmin term",
  "argument.canvas.roleWarrant": "Toulmin term",
  "argument.canvas.roleBacking": "Toulmin term",
  "argument.canvas.roleRebuttal": "Toulmin term",
  "argument.view.kind.native": "domain term Native",
  "argument.view.kind.end": "domain term End",
  // sci-skills terms and file names the Research view shows as upstream writes them (CONTEXT.md「研究流程」)
  "research.kinds.motivation": "upstream card kind",
  "research.kinds.discussion": "upstream card kind",
  "research.kinds.benchmark": "upstream card kind",
  "research.kinds.verification": "domain term Verification",
  "research.kinds.conjecture": "domain term Conjecture",
  "research.flag.costly": "upstream word costly",
  "research.flag.not-shallow": "upstream tag ⚠ not shallow",
  "research.costly": "upstream word costly",
  "research.edge.rebuttal": "Toulmin term",
  "research.openTable": "file name table.md",
  "research.waiting.kind.go": "upstream word go",
  "research.field.claim": "Toulmin element",
  "research.field.grounds": "Toulmin element",
  "research.field.warrant": "Toulmin element",
  "research.field.backing": "Toulmin element",
  "research.field.qualifier": "Toulmin element",
  "research.field.rebuttal": "Toulmin element",
  "research.field.design": "upstream card field name as the file writes it, in lower case (proposal-output.md): echoed, not translated",
  "research.field.needs": "upstream card field name as the file writes it, in lower case (proposal-output.md): echoed, not translated",
  "research.field.yields": "upstream card field name as the file writes it, in lower case (proposal-output.md): echoed, not translated",
  "research.field.scale": "upstream card field name as the file writes it, in lower case (proposal-output.md): echoed, not translated",
  "research.field.yardstick": "upstream card field name as the file writes it, in lower case (proposal-output.md): echoed, not translated",
  "research.field.criterion": "upstream card field name as the file writes it, in lower case (proposal-output.md): echoed, not translated",
  "research.field.holds": "upstream card field name as the file writes it, in lower case (proposal-output.md): echoed, not translated",
  "research.field.fails": "upstream card field name as the file writes it, in lower case (proposal-output.md): echoed, not translated",
  "research.field.exception": "upstream card field name as the file writes it, in lower case (proposal-output.md): echoed, not translated",
  "research.field.recordOn": "upstream record field name (progress-format.md), as written in the file",
  "research.field.recordDesign": "upstream record field name (progress-format.md), as written in the file",
  "research.field.decided": "upstream record field name (progress-format.md), as written in the file",
  "research.field.results": "upstream record field name (progress-format.md), as written in the file",
  "research.field.deviations": "upstream record field name (progress-format.md), as written in the file",
  "research.field.fingerprint": "upstream record field name (progress-format.md), as written in the file",
  "research.field.result": "upstream record field name (progress-format.md), as written in the file",
  "research.field.user": "upstream record field name (progress-format.md), as written in the file",
  "research.paper.final": "upstream folder name (write-paper: final/)",
  "research.paper.tabMd": "file name",
  "research.paper.field.claim": "Toulmin element name, a domain term (CONTEXT)",
  "research.paper.field.grounds": "Toulmin element name, a domain term (CONTEXT)",
  "research.paper.field.warrant": "Toulmin element name, a domain term (CONTEXT)",
  "research.paper.field.backing": "Toulmin element name, a domain term (CONTEXT)",
  "research.paper.field.qualifier": "Toulmin element name, a domain term (CONTEXT)",
  "research.paper.field.rebuttal": "Toulmin element name, a domain term (CONTEXT)",
  "research.paper.end.rank": "End attribute name (argument.json: rank), a domain term",
  "research.paper.end.sentence": "End attribute name (argument.json: sentence), a domain term",
  "research.record.verifications": "upstream section name and domain term (progress-format.md)",
  "research.record.conjectures": "upstream section name and domain term (progress-format.md)",
  // Manuscript content: English-language paper structure written into the output
  "writer.abstract.context": "A&A structured-abstract heading, goes into the paper",
  "writer.abstract.aims": "A&A structured-abstract heading, goes into the paper",
  "writer.abstract.methods": "A&A structured-abstract heading, goes into the paper",
  "writer.abstract.results": "A&A structured-abstract heading, goes into the paper",
  "writer.abstract.conclusions": "A&A structured-abstract heading, goes into the paper",
  "writer.ackTitle": "heading of the English paper preview",
  "writer.appendixMarker": "marker of the English paper preview",
  "writer.field.caption": "LaTeX \\caption field",
  "writer.field.label": "LaTeX \\label field",
  "writer.list.untitled": "default manuscript title stored as data; changing it is a separate decision",
  "writer.newModal.namePlaceholder": "same default manuscript title",
};

it("every zh-CN value equal to its en value is on the allowlist", () => {
  const same = Object.keys(zh).filter((k) => k in en && zh[k] === en[k]);
  const untranslated = same.filter((k) => !(k in SAME_IN_BOTH));
  expect(untranslated).toEqual([]);
});

it("the same-in-both allowlist has no stale entries", () => {
  const stale = Object.keys(SAME_IN_BOTH).filter((k) => !(k in zh && k in en && zh[k] === en[k]));
  expect(stale).toEqual([]);
});

it("the argument picker's counts read as a label and a number, not as a number in front of a number word (\"1 one layer above\")", () => {
  const en = JSON.parse(readFileSync(fileURLToPath(new NodeURL("../src/locales/en.json", import.meta.url)), "utf8"));
  for (const key of ["pickCountBelow", "pickCountAbove"] as const) {
    const text = String(en.argument.edit[key]).replace("{{n}}", "1");
    expect(text).not.toMatch(/\b1 one\b/);
    expect(text).toMatch(/^One layer (below|above): 1$/);
  }
});
