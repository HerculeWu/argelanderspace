/**
 * The paragraphs of a Version's text, worked out (ticket 15): `sections/*.tex` in name order, cut into paragraphs the way
 * upstream `write-paper/scripts/paper.mjs` does (`units`: from each `% outline: <id>` line to the next, never across files),
 * with each paragraph's `% source:` class and its words. `prose` and `wordCount` are upstream's, and a parity test runs them
 * against the bundled script.
 *
 * THIS FILE IS ALSO THE WORKER'S ENTRY, and is therefore SELF-CONTAINED (no runtime import but `node:worker_threads`): the app's
 * bundle copies this one compiled file next to `bin.js` (`copy-assets.mjs`, as it does the PDFium worker). The patterns are
 * upstream's and are not rewritten for speed (a pathological input can take quadratic time): they run in a worker thread with
 * a time limit (`version-text.ts`), never on the event loop.
 */
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import type { VersionParagraph } from "@argelanderspace/contracts";

/** What a worker started for one computation carries in `workerData`. */
export const VERSION_TEXT_WORKER_MARKER = "argelanderspace-version-text-worker";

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
    .replace(/~|\\,|\\ |;|\\!/g, " ")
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

// The worker side: the files come in `workerData`, the paragraphs go back in one message.
if (
  !isMainThread &&
  parentPort &&
  (workerData as { marker?: string } | null)?.marker === VERSION_TEXT_WORKER_MARKER
) {
  const { files } = workerData as { files: { name: string; text: string }[] };
  parentPort.postMessage(paragraphsOf(files));
}
