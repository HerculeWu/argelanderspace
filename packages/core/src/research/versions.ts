/**
 * Reading a Paper's Versions (sci-skills-alignment ticket 15; contracts「与 sci-skills 对齐」第四款): `papers/<paper>/vN/` and
 * `final/`, the folders the upstream `write-paper` skill writes and the author edits. READ ONLY: nothing here writes, and no
 * Doc, annotation or reading position is made from a Version's PDF (the PDF's bytes go to the page and nowhere else).
 *
 * The same honesty rules as `papers.ts`, whose guards are reused:
 * - the listing uses `lstat` and names only; a Version that is a link or not a folder is listed WITH its problem, never
 *   dropped, and never entered; a folder that cannot be listed says so (`unlisted`), it is not "no files";
 * - a file is read through `readBytesUnderRoot` (`research/file.ts`: every part `lstat`ed, `O_NOFOLLOW` open, the handle asked,
 *   the path walked again, several hard links refused, the root pinned by `pinRoot`) with a size limit; a link, a thing that
 *   is not a regular file, a file over its limit, a file that is not UTF-8 and a read the system refuses each have their own
 *   category; ONLY ENOENT is "absent";
 * - the entries examined in a folder are bounded (`maxVersionEntries`): past that a file or PDF not seen may still be there
 *   (`truncated`), which is not "none".
 */
import { lstatSync } from "node:fs";
import { join } from "node:path";
import {
  type OutlineEntry,
  PAPER_FINAL_DIR,
  PAPER_LIMITS,
  PAPER_VERSION_FILES,
  PAPER_VERSION_PATTERN,
  type PaperOutline,
  type PaperVersionFile,
  type PaperVersionRead,
  type PaperVersionSummary,
  type PaperVersionsResult,
  REFEREE_CLASSES,
  type ReadProblem,
  type RefereeClass,
  type RefereeClassification,
  type VersionPdf,
  validVersionName,
  validVersionPdfPath,
} from "@argelanderspace/contracts";
import { type BytesUnderRootResult, pinRoot, readBytesUnderRoot } from "./file.js";
import { entriesOf } from "./folder-entries.js";
import { resolvePaperFolder } from "./papers.js";
import { code, decode, problemOf } from "./proposals.js";
import { isPdfName, versionStampDigest } from "./version-stamp.js";
import { readVersionText } from "./version-text.js";

type FileStatus = PaperVersionSummary["files"][PaperVersionFile];
type TextOutcomes = Extract<PaperVersionRead, { ok: true }>["files"];

// ---------------------------------------------------------------------------------------------------------------- //
// the outline, as upstream's `paper.mjs` parses it

/** `r-width (Claim, Grounds), e-dynamics` → [{ id, parts }]; `none` → []. Upstream `cardList`, the same pattern. */
export function outlineCards(value: string): { id: string; parts: string[] }[] {
  if (new Set(["none", "—", "-", ""]).has((value ?? "").trim())) return [];
  const out: { id: string; parts: string[] }[] = [];
  for (const m of value.matchAll(/([a-z]-[a-z0-9-]+)\s*(?:\(([^)]*)\))?/g)) {
    out.push({
      id: m[1] as string,
      parts: m[2]
        ? m[2]
            .split(",")
            .map((p) => p.trim())
            .filter(Boolean)
        : [],
    });
  }
  return out;
}

/**
 * An outline as upstream `parseOutline` reads it: `## Title · Group` sections, `### Subsection` headings, `#### id` entries,
 * the `name: value` field lines (before the first instruction line) and the `- ` instruction lines. A `cards` field of `none`
 * has no cards. Entries past `maxOutlineEntries` are not returned (`truncated`). A parity test runs this against the bundled
 * script's `parseOutline`.
 */
export function parseVersionOutline(text: string): PaperOutline {
  const entries: OutlineEntry[] = [];
  let section: { title: string; group: string | null } | null = null;
  let subsection: string | null = null;
  let entry: {
    id: string;
    line: number;
    fields: Record<string, string>;
    order: string[];
    instructions: string[];
    section: string | null;
    group: string | null;
    subsection: string | null;
  } | null = null;
  let truncated = false;
  const flush = () => {
    const e = entry;
    if (e === null) return;
    if (entries.length >= PAPER_LIMITS.maxOutlineEntries) {
      truncated = true;
    } else {
      entries.push({
        id: e.id,
        section: e.section,
        group: e.group,
        subsection: e.subsection,
        line: e.line,
        fields: e.order.map((name) => ({ name, value: e.fields[name] as string })),
        instructions: e.instructions,
        cards: outlineCards(e.fields.cards ?? ""),
      });
    }
    entry = null;
  };
  for (const [i, raw] of text.split("\n").entries()) {
    const line = raw.trimEnd();
    if (/^##\s/.test(line) && !/^###/.test(line)) {
      flush();
      const head = line.replace(/^##\s+/, "");
      const at = head.lastIndexOf(" · ");
      section = {
        title: at === -1 ? head : head.slice(0, at),
        group: at === -1 ? null : head.slice(at + 3).trim(),
      };
      subsection = null;
    } else if (/^####\s/.test(line)) {
      flush();
      entry = {
        id: line.replace(/^####\s+/, "").trim(),
        line: i + 1,
        fields: {},
        order: [],
        instructions: [],
        section: section?.title ?? null,
        group: section?.group ?? null,
        subsection,
      };
    } else if (/^###\s/.test(line)) {
      flush();
      subsection = line.replace(/^###\s+/, "").trim();
    } else if (entry && /^-\s/.test(line)) {
      entry.instructions.push(line.slice(2).trim());
    } else if (entry && entry.instructions.length === 0 && /^[a-z-]+:/.test(line)) {
      const at = line.indexOf(":");
      const name = line.slice(0, at);
      entry.order.push(name);
      entry.fields[name] = line.slice(at + 1).trim();
    }
  }
  flush();
  return { entries, ...(truncated ? { truncated: true } : {}) };
}

// ---------------------------------------------------------------------------------------------------------------- //
// the referee's classification

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const LIST_ITEM = /^(\s{0,3})(?:[-*+]|\d+[.)])\s+(.*)$/;
/** A line that is itself a list item at any depth: inside an item's continuation it is a nested list. */
const ANY_LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;
/** What follows an item's one marker: a second marker (`(a) (b)`) leaves the item without a single class. */
const SECOND_MARKER = /^[*_\s:.,;-]*\(([abcdABCD])\)/;
/** The marker leads the item (`- (a) …`, `- **(a)** …`): a `(a)` inside a sentence ("panel (a)") is not one. */
const LEADING_MARKER = /^[*_\s]*\(([abcdABCD])\)/;
/** A heading that IS the word: `## Classification`, `## 3. Classification`, `### Classification:`; not "Classification of galaxies". */
const CLASSIFICATION_TITLE = /^(?:\d+[.)]?\s*)?classification\s*:?$/i;

/**
 * The classification in a `REFEREE.md` (see `RefereeClassificationSchema`; the rule is written in `docs/research.md`). The
 * heading is the single word "Classification" (any case, an optional number before and a colon after), the section runs to
 * the next heading of ANY level (a deeper heading ends it too: what follows is not folded into the last item), and each list
 * item (its continuation lines included, indented or lazy) must BEGIN with exactly one `(a)`..`(d)` marker: two markers at the
 * start (`- (a) (b) …`) are not guessed to be (a), and a list inside an item is not read (its items are not this report's own
 * classes). Nothing is inferred from the words of an item: a section that does not fit is `unparsed`, a report without one is
 * `none`.
 */
export function classifyReferee(text: string): RefereeClassification {
  const lines = text.split("\n").map((l) => l.replace(/\r$/, ""));
  let start = -1;
  for (const [i, line] of lines.entries()) {
    const h = HEADING.exec(line);
    if (h && CLASSIFICATION_TITLE.test((h[2] as string).replace(/[*_`]/g, "").trim())) {
      start = i;
      break;
    }
  }
  if (start === -1) return { state: "none" };
  const heading = ((HEADING.exec(lines[start] as string) ?? [])[2] ?? "")
    .replace(/[*_`]/g, "")
    .trim();
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (HEADING.test(line)) break;
    body.push(line);
  }
  const items: string[] = [];
  let open = false;
  let afterBlank = false;
  let baseIndent: number | null = null;
  for (const line of body) {
    const m = LIST_ITEM.exec(line);
    if (m) {
      const indent = (m[1] as string).length;
      baseIndent ??= indent;
      if (indent > baseIndent)
        return {
          state: "unparsed",
          reason: `item ${items.length} holds a nested list: only a flat list of classes is read`,
        };
      items.push(m[2] as string);
      open = true;
      afterBlank = false;
    } else if (line.trim() === "") {
      afterBlank = true;
    } else if (open && ANY_LIST_ITEM.test(line)) {
      return {
        state: "unparsed",
        reason: `item ${items.length} holds a nested list: only a flat list of classes is read`,
      };
    } else if (open && (!afterBlank || /^\s+\S/.test(line))) {
      // a continuation line: indented, or lazy (a paragraph line right under the item without a blank line)
      items[items.length - 1] = `${items[items.length - 1]}\n${line.trim()}`;
      afterBlank = false;
    } else {
      open = false;
    }
  }
  if (items.length === 0)
    return { state: "unparsed", reason: "no list item under the classification heading" };
  const groups = new Map<RefereeClass, string[]>();
  for (const [i, item] of items.entries()) {
    const lead = LEADING_MARKER.exec(item);
    if (lead === null)
      return {
        state: "unparsed",
        reason: `item ${i + 1} does not begin with an (a)-(d) marker`,
      };
    if (SECOND_MARKER.test(item.slice(lead[0].length)))
      return {
        state: "unparsed",
        reason: `item ${i + 1} begins with two markers: it is not guessed to be one class`,
      };
    const cls = (lead[1] as string).toLowerCase() as RefereeClass;
    groups.set(cls, [...(groups.get(cls) ?? []), item]);
  }
  let truncated = false;
  let taken = 0;
  const ordered = REFEREE_CLASSES.filter((c) => groups.has(c)).map((c) => {
    const room = Math.max(0, PAPER_LIMITS.maxClassifiedItems - taken);
    const all = groups.get(c) as string[];
    if (all.length > room) truncated = true;
    const shown = all.slice(0, room);
    taken += shown.length;
    return { class: c, items: shown };
  });
  return { state: "parsed", heading, groups: ordered, ...(truncated ? { truncated: true } : {}) };
}

// ---------------------------------------------------------------------------------------------------------------- //
// the listing

const byNumber = (a: string, b: string): number =>
  Number(PAPER_VERSION_PATTERN.exec(a)?.[1]) - Number(PAPER_VERSION_PATTERN.exec(b)?.[1]);

const numberOf = (name: string): number | null =>
  name === PAPER_FINAL_DIR ? null : Number(PAPER_VERSION_PATTERN.exec(name)?.[1]);

function fileStatus(path: string): FileStatus {
  try {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) return { state: "problem", problem: { kind: "symbolic_link" } };
    if (!stat.isFile()) return { state: "problem", problem: { kind: "not_regular_file" } };
    return { state: "present", bytes: stat.size };
  } catch (err) {
    if (code(err) === "ENOENT" || code(err) === "ENOTDIR") return { state: "absent" };
    return { state: "problem", problem: problemOf(err) };
  }
}

const everyFile = <T>(make: () => T): Record<PaperVersionFile, T> =>
  Object.fromEntries(PAPER_VERSION_FILES.map((f) => [f, make()])) as Record<PaperVersionFile, T>;

/** The PDFs a Version's folder holds, from a listing: at the top and in `build/`, `main.pdf` first. */
function pdfsOf(dir: string): { pdfs: VersionPdf[]; unlisted?: string; truncated?: boolean } {
  const top = entriesOf(dir, PAPER_LIMITS.maxVersionEntries);
  if ("error" in top) return { pdfs: [], unlisted: top.error };
  const named = (entries: { name: string; kind: string }[], prefix: string): VersionPdf[] =>
    entries
      .filter((e) => isPdfName(e.name))
      .map((e) => ({
        path: `${prefix}${e.name}`,
        ...(e.kind === "link"
          ? { problem: { kind: "symbolic_link" as const } }
          : e.kind === "file"
            ? {}
            : { problem: { kind: "not_regular_file" as const } }),
      }));
  let truncated = top.more;
  let unlisted: string | undefined;
  const found = named(top.entries, "");
  const build = top.entries.find((e) => e.name === "build" && e.kind === "dir");
  // a `build` that is a link or not a folder is not entered; it is said so, never "this Version has no PDF"
  const oddBuild = top.entries.find((e) => e.name === "build" && e.kind !== "dir");
  if (oddBuild)
    found.push({
      path: "build",
      problem: { kind: oddBuild.kind === "link" ? "symbolic_link" : "not_regular_file" },
    });
  if (build) {
    const inside = entriesOf(join(dir, "build"), PAPER_LIMITS.maxVersionEntries);
    if ("error" in inside) unlisted = inside.error;
    else {
      found.push(...named(inside.entries, "build/"));
      if (inside.more) truncated = true;
    }
  }
  const rank = (p: VersionPdf): number =>
    p.path === "main.pdf" ? 0 : p.path === "build/main.pdf" ? 1 : 2;
  found.sort((a, b) => rank(a) - rank(b) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    pdfs: found.slice(0, PAPER_LIMITS.maxVersionPdfs),
    ...(unlisted !== undefined ? { unlisted } : {}),
    ...(truncated || found.length > PAPER_LIMITS.maxVersionPdfs ? { truncated: true } : {}),
  };
}

export function folderProblem(dir: string): ReadProblem | null {
  try {
    const stat = lstatSync(dir);
    if (stat.isSymbolicLink()) return { kind: "symbolic_link" };
    if (!stat.isDirectory()) return { kind: "not_regular_file" };
    return null;
  } catch (err) {
    return problemOf(err);
  }
}

function summarize(dir: string, name: string): PaperVersionSummary {
  const problem = folderProblem(dir);
  if (problem !== null)
    return {
      name,
      number: numberOf(name),
      problem,
      files: everyFile(() => ({ state: "problem" as const, problem })),
      pdfs: [],
    };
  const found = pdfsOf(dir);
  return {
    name,
    number: numberOf(name),
    ...(found.unlisted !== undefined ? { unlisted: found.unlisted } : {}),
    ...(found.truncated ? { truncated: true } : {}),
    stamp: versionStampDigest(dir),
    files: Object.fromEntries(
      PAPER_VERSION_FILES.map((f) => [f, fileStatus(join(dir, f))])
    ) as PaperVersionSummary["files"],
    pdfs: found.pdfs,
  };
}

/**
 * The Version folder names of a Paper's folder, from one bounded listing: the newest `maxVersions` of `vN` (oldest first), how many
 * older ones are left out, whether `final` is there, and whether the listing itself was cut. `unlisted` is the system's code
 * when the folder cannot be listed (the Versions are then NOT KNOWN). Names only: nothing is opened.
 */
export function versionNamesOf(
  paperDir: string
):
  | { names: string[]; olderOmitted: number; hasFinal: boolean; truncated: boolean }
  | { unlisted: string } {
  const listing = entriesOf(paperDir, PAPER_LIMITS.maxEntries);
  if ("error" in listing) return { unlisted: listing.error };
  const all = listing.entries
    .filter((e) => PAPER_VERSION_PATTERN.test(e.name))
    .map((e) => e.name)
    .sort(byNumber);
  // the NEWEST are kept (the author is working on the last); the older ones left out are counted, never silently dropped
  const names = all.slice(-PAPER_LIMITS.maxVersions);
  return {
    names,
    olderOmitted: all.length - names.length,
    hasFinal: listing.entries.some((e) => e.name === PAPER_FINAL_DIR),
    truncated: listing.more,
  };
}

/** The Versions of one Paper and what each holds: `lstat` and names only, nothing is opened. */
export function listVersions(projectRoot: string, paper: string): PaperVersionsResult {
  const folder = resolvePaperFolder(projectRoot, paper);
  if (!folder.ok)
    return {
      ok: false,
      status: folder.status,
      detail: folder.detail,
      ...(folder.problem ? { problem: folder.problem } : {}),
    };
  const found = versionNamesOf(folder.dir);
  if ("unlisted" in found)
    return { ok: true, name: paper, versions: [], final: null, unlisted: found.unlisted };
  const { names, olderOmitted, hasFinal } = found;
  return {
    ok: true,
    name: paper,
    versions: names.map((n) => summarize(join(folder.dir, n), n)),
    final: hasFinal ? summarize(join(folder.dir, PAPER_FINAL_DIR), PAPER_FINAL_DIR) : null,
    ...(found.truncated ? { truncated: true } : {}),
    ...(olderOmitted > 0 ? { olderOmitted } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------------------- //
// one Version

/**
 * Text as upstream reads a file (`readFileSync(path, "utf-8")`): a byte-order mark stays in the text as U+FEFF, which is what
 * makes `\uFEFF#### id` on a first line not an entry for upstream's `parseOutline`. The outline is decoded this way so that
 * the page and the impact count agree with the script.
 */
export function decodeKeepingBom(bytes: Buffer): ReturnType<typeof decode> {
  try {
    return {
      state: "ok",
      value: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
    };
  } catch {
    return { state: "problem", problem: { kind: "not_utf8" } };
  }
}

export function textOutcome(
  read: BytesUnderRootResult,
  keepBom = false
): TextOutcomes[PaperVersionFile] {
  if (read.ok) {
    if (read.bytes.subarray(0, 8192).includes(0))
      return { state: "problem", problem: { kind: "not_utf8" } };
    const text = keepBom ? decodeKeepingBom(read.bytes) : decode(read.bytes);
    return text.state === "ok"
      ? { state: "ok", text: text.value, bytes: read.bytes.length }
      : { state: "problem", problem: { kind: "not_utf8" } };
  }
  switch (read.status) {
    case "not_found":
      return { state: "absent" };
    case "binary":
      return { state: "problem", problem: { kind: "not_utf8" } };
    case "multiple_links":
      return { state: "problem", problem: { kind: "unreadable", code: "EMULTILINK" } };
    case "problem":
      return {
        state: "problem",
        problem: read.problem ?? { kind: "unreadable", code: "UNKNOWN" },
      };
    default:
      return { state: "problem", problem: { kind: "unreadable", code: read.status } };
  }
}

/**
 * One Version: its six text files (each its content or why not), `outline.md` parsed, the referee's classification parsed,
 * the PDFs listed and the paragraphs of its text (`text`, worked out in a worker thread within a time limit, so this is
 * asynchronous). Only the six whitelisted names and `sections/*.tex` are opened.
 */
export async function readVersion(
  projectRoot: string,
  paper: string,
  version: string
): Promise<PaperVersionRead> {
  const read = readVersionFiles(projectRoot, paper, version);
  if (!read.ok || read.problem) return read;
  const folder = resolvePaperFolder(projectRoot, paper);
  const pinned = pinRoot(projectRoot);
  if (!folder.ok || pinned === null) return read;
  return {
    ...read,
    text: await readVersionText(pinned, paper, version, join(folder.dir, version)),
  };
}

/** `readVersion` without the text: everything that is read at once (nothing here waits on a worker). */
export function readVersionFiles(
  projectRoot: string,
  paper: string,
  version: string
): PaperVersionRead {
  if (!validVersionName(version))
    return { ok: false, status: "bad_version", detail: "not a Version name (v<N> or final)" };
  const folder = resolvePaperFolder(projectRoot, paper);
  if (!folder.ok)
    return {
      ok: false,
      status: folder.status,
      detail: folder.detail,
      ...(folder.problem ? { problem: folder.problem } : {}),
    };
  const dir = join(folder.dir, version);
  const problem = folderProblem(dir);
  if (problem !== null && problem.kind === "unreadable" && problem.code === "ENOENT")
    return { ok: false, status: "not_found", detail: "no such Version" };
  if (problem !== null)
    return {
      ok: true,
      name: paper,
      version,
      number: numberOf(version),
      problem,
      files: everyFile(() => ({ state: "problem" as const, problem })),
      outline: null,
      referee: null,
      pdfs: [],
    };
  const pinned = pinRoot(projectRoot);
  if (pinned === null)
    return { ok: false, status: "not_found", detail: "the Project folder cannot be taken" };
  const files = Object.fromEntries(
    PAPER_VERSION_FILES.map((f) => [
      f,
      textOutcome(
        readBytesUnderRoot(pinned.real, ["papers", paper, version, f], {
          maxBytes: PAPER_LIMITS.versionTextMaxBytes,
          pinned,
        }),
        f === "outline.md"
      ),
    ])
  ) as TextOutcomes;
  const found = pdfsOf(dir);
  const outline = files["outline.md"];
  const referee = files["REFEREE.md"];
  return {
    ok: true,
    name: paper,
    version,
    number: numberOf(version),
    files,
    outline: outline.state === "ok" ? parseVersionOutline(outline.text) : null,
    referee: referee.state === "ok" ? classifyReferee(referee.text) : null,
    pdfs: found.pdfs,
    ...(found.unlisted !== undefined ? { unlisted: found.unlisted } : {}),
    ...(found.truncated ? { truncated: true } : {}),
  };
}

export type VersionPdfRead =
  | { ok: true; bytes: Buffer }
  | {
      ok: false;
      status:
        | "bad_version"
        | "bad_request"
        | "bad_name"
        | "not_found"
        | "name_collision"
        | "problem"
        | "error";
      detail: string;
      problem?: ReadProblem;
    };

/**
 * The bytes of one Version's PDF (`x.pdf` or `build/x.pdf`), read the way the files above are. The caller (the page's route)
 * hands them to the viewer and to nothing else: nothing is stored, no Doc, annotation or reading position is made.
 */
export function readVersionPdf(
  projectRoot: string,
  paper: string,
  version: string,
  path: string
): VersionPdfRead {
  if (!validVersionName(version))
    return { ok: false, status: "bad_version", detail: "not a Version name (v<N> or final)" };
  if (!validVersionPdfPath(path))
    return { ok: false, status: "bad_request", detail: "not a Version's PDF path" };
  const folder = resolvePaperFolder(projectRoot, paper);
  if (!folder.ok)
    return {
      ok: false,
      status: folder.status,
      detail: folder.detail,
      ...(folder.problem ? { problem: folder.problem } : {}),
    };
  const pinned = pinRoot(projectRoot);
  if (pinned === null)
    return { ok: false, status: "not_found", detail: "the Project folder cannot be taken" };
  const read = readBytesUnderRoot(pinned.real, ["papers", paper, version, ...path.split("/")], {
    maxBytes: PAPER_LIMITS.versionPdfMaxBytes,
    pinned,
  });
  if (read.ok) return { ok: true, bytes: read.bytes };
  if (read.status === "not_found") return { ok: false, status: "not_found", detail: "no such PDF" };
  const outcome = textOutcome(read);
  return {
    ok: false,
    status: "problem",
    detail: read.detail,
    problem:
      outcome.state === "problem" ? outcome.problem : { kind: "unreadable", code: read.status },
  };
}
