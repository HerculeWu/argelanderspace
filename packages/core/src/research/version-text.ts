/**
 * The paragraphs of a Version's text (ticket 15): `sections/*.tex` in name order, cut into paragraphs the way upstream
 * `write-paper/scripts/paper.mjs` does (`units`: from each `% outline: <id>` line to the next, never across files), with each
 * paragraph's `% source:` class and its words. `prose` and `wordCount` are upstream's, and a parity test runs them against the
 * bundled script. READ ONLY: a file that cannot be taken, or more files than the bound, means NO count is given (a partial
 * count would be read as the whole).
 */
import { join } from "node:path";
import { PAPER_LIMITS, type VersionParagraph, type VersionText } from "@argelanderspace/contracts";
import { type PinnedRoot, readBytesUnderRoot } from "./file.js";
import { entriesOf } from "./folder-entries.js";
import { decode } from "./proposals.js";

/** LaTeX reduced to the words a reader reads (upstream `prose`). */
export function prose(tex: string): string {
  return tex
    .split("\n")
    .filter((l) => !/^\s*%/.test(l))
    .join("\n")
    .replace(
      /\\begin\{(figure|table|equation|align|eqnarray|gather|multline)\*?\}[\s\S]*?\\end\{\1\*?\}/g,
      " "
    )
    .replace(/\\(?:sub)*section\*?\{[^}]*\}/g, " ")
    .replace(/\\(?:cite[a-z]*|ref|eqref|label|url|input|include)\*?(?:\[[^\]]*\])*\{[^}]*\}/g, " ")
    .replace(/(?<!\\)%.*$/gm, " ")
    .replace(/~|\\,|\\ |\\;|\\!/g, " ")
    .replace(/\\[A-Za-z]+\*?/g, " ")
    .replace(/[{}$\\^_]/g, " ")
    .replace(/[“”"]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/** Upstream `wordCount`. */
export const wordCount = (text: string): number =>
  (text.match(/[A-Za-z0-9][A-Za-z0-9'’.,/–-]*/g) ?? []).length;

interface Unit {
  id: string;
  file: string;
  source: string | null;
  notWritten: boolean;
  lines: string[];
}

/** Upstream `units`: the paragraphs of the files, in the order given. */
export function paragraphsOf(files: { name: string; text: string }[]): VersionParagraph[] {
  const out: Unit[] = [];
  let unit: Unit | null = null;
  for (const { name, text } of files) {
    unit = null; // a paragraph never runs across files
    for (const line of text.split("\n")) {
      const tag = /^\s*%\s*outline:\s*(\S+)/.exec(line);
      if (tag) {
        unit = { id: tag[1] as string, file: name, source: null, notWritten: false, lines: [] };
        out.push(unit);
        continue;
      }
      if (!unit) continue;
      const source = /^\s*%\s*source:\s*(.+)$/.exec(line);
      if (source) unit.source = (source[1] as string).trim();
      if (/^\s*%\s*not written/.test(line)) unit.notWritten = true;
      unit.lines.push(line);
    }
  }
  return out.map((u) => {
    const m = /^(copy|imitate)\s+([A-Za-z0-9._-]+)\b|^written\b/.exec(u.source ?? "");
    return {
      id: u.id,
      file: u.file,
      source: m ? (m[1] === "copy" || m[1] === "imitate" ? m[1] : "written") : null,
      notWritten: u.notWritten,
      words: wordCount(prose(u.lines.join("\n"))),
    };
  });
}

/** The text of one Version (`dir` is its folder, `pinned` the Project root pinned by the caller). */
export function readVersionText(
  pinned: PinnedRoot,
  paper: string,
  version: string,
  dir: string
): VersionText {
  const listing = entriesOf(join(dir, "sections"), PAPER_LIMITS.maxSectionFiles + 1);
  if ("error" in listing)
    return listing.error === "ENOENT" || listing.error === "ENOTDIR"
      ? { state: "absent" }
      : { state: "incomplete", reason: `sections/ cannot be listed (${listing.error})` };
  const names = listing.entries
    .filter((e) => e.name.endsWith(".tex"))
    .map((e) => ({ name: e.name, kind: e.kind }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (listing.more || names.length > PAPER_LIMITS.maxSectionFiles)
    return { state: "incomplete", reason: "sections/ holds more files than are read" };
  if (names.length === 0) return { state: "absent" };
  const files: { name: string; text: string }[] = [];
  for (const { name, kind } of names) {
    if (kind !== "file")
      return { state: "incomplete", reason: `sections/${name} is not a regular file` };
    const read = readBytesUnderRoot(pinned.real, ["papers", paper, version, "sections", name], {
      maxBytes: PAPER_LIMITS.sectionFileMaxBytes,
      pinned,
    });
    if (!read.ok)
      return { state: "incomplete", reason: `sections/${name} cannot be read (${read.status})` };
    const text = decode(read.bytes);
    if (text.state !== "ok")
      return { state: "incomplete", reason: `sections/${name} is not UTF-8` };
    files.push({ name, text: text.value });
  }
  return { state: "ok", paragraphs: paragraphsOf(files) };
}
