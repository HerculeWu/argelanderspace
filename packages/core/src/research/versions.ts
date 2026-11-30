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
import { entriesOf, resolvePaperFolder } from "./papers.js";
import { code, decode, problemOf } from "./proposals.js";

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
const LIST_ITEM = /^\s{0,3}(?:[-*+]|\d+[.)])\s+(.*)$/;
const MARKER = /(?<![\w])\(([abcdABCD])\)/g;

/**
 * The classification in a `REFEREE.md` (see `RefereeClassificationSchema`). The heading must name it (`## Classification`,
 * `## Classified points`), the section runs to the next heading of the same or a higher level, and each list item (with its
 * indented continuation lines) must carry exactly one distinct `(a)`..`(d)` marker. Nothing is inferred from the words of an
 * item: a section that does not fit is `unparsed`, a report without one is `none`.
 */
export function classifyReferee(text: string): RefereeClassification {
  const lines = text.split("\n").map((l) => l.replace(/\r$/, ""));
  let start = -1;
  let level = 0;
  for (const [i, line] of lines.entries()) {
    const h = HEADING.exec(line);
    if (h && /classif/i.test((h[2] as string).replace(/[*_`:]/g, ""))) {
      start = i;
      level = (h[1] as string).length;
      break;
    }
  }
  if (start === -1) return { state: "none" };
  const heading = ((HEADING.exec(lines[start] as string) ?? [])[2] ?? "")
    .replace(/[*_`]/g, "")
    .trim();
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const h = HEADING.exec(line);
    if (h && (h[1] as string).length <= level) break;
    body.push(line);
  }
  const items: string[] = [];
  let open = false;
  for (const line of body) {
    const m = LIST_ITEM.exec(line);
    if (m) {
      items.push(m[1] as string);
      open = true;
    } else if (line.trim() === "") {
      // a blank line ends nothing: a list item may continue after it only when the next line is indented
    } else if (open && /^\s+\S/.test(line)) {
      items[items.length - 1] = `${items[items.length - 1]}\n${line.trim()}`;
    } else {
      open = false;
    }
  }
  if (items.length === 0)
    return { state: "unparsed", reason: "no list item under the classification heading" };
  const groups = new Map<RefereeClass, string[]>();
  for (const [i, item] of items.entries()) {
    const marks = new Set([...item.matchAll(MARKER)].map((m) => (m[1] as string).toLowerCase()));
    if (marks.size !== 1)
      return {
        state: "unparsed",
        reason: `item ${i + 1} ${marks.size === 0 ? "has no" : "has several"} (a)-(d) marker${marks.size === 0 ? "" : "s"}`,
      };
    const cls = [...marks][0] as RefereeClass;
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

const isPdfName = (name: string): boolean => /\.pdf$/i.test(name) && !name.startsWith(".");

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

function folderProblem(dir: string): ReadProblem | null {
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
    files: Object.fromEntries(
      PAPER_VERSION_FILES.map((f) => [f, fileStatus(join(dir, f))])
    ) as PaperVersionSummary["files"],
    pdfs: found.pdfs,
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
  const listing = entriesOf(folder.dir, 500);
  if ("error" in listing)
    return { ok: true, name: paper, versions: [], final: null, unlisted: listing.error };
  const names = listing.entries
    .filter((e) => PAPER_VERSION_PATTERN.test(e.name))
    .map((e) => e.name)
    .sort(byNumber)
    .slice(0, PAPER_LIMITS.maxVersions);
  const hasFinal = listing.entries.some((e) => e.name === PAPER_FINAL_DIR);
  return {
    ok: true,
    name: paper,
    versions: names.map((n) => summarize(join(folder.dir, n), n)),
    final: hasFinal ? summarize(join(folder.dir, PAPER_FINAL_DIR), PAPER_FINAL_DIR) : null,
    ...(listing.more ? { truncated: true } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------------------- //
// one Version

function textOutcome(read: BytesUnderRootResult): TextOutcomes[PaperVersionFile] {
  if (read.ok) {
    if (read.bytes.subarray(0, 8192).includes(0))
      return { state: "problem", problem: { kind: "not_utf8" } };
    const text = decode(read.bytes);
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
 * and the PDFs listed. Only the six whitelisted names are opened.
 */
export function readVersion(projectRoot: string, paper: string, version: string): PaperVersionRead {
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
        })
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
      status: "bad_request" | "not_found" | "problem" | "error";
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
  if (!validVersionName(version) || !validVersionPdfPath(path))
    return { ok: false, status: "bad_request", detail: "not a Version's PDF path" };
  const folder = resolvePaperFolder(projectRoot, paper);
  if (!folder.ok)
    return {
      ok: false,
      status: folder.status === "not_found" ? "not_found" : "problem",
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

// ---------------------------------------------------------------------------------------------------------------- //
// watching

/** The `lstat` stamps of what the page shows of a Version: the six files and the PDFs at the top and in `build/` (nothing opened). */
export function versionStamp(dir: string): string {
  const stamp = (path: string): string => {
    try {
      const s = lstatSync(path, { bigint: true });
      const kind = s.isSymbolicLink() ? "l" : s.isFile() ? "f" : s.isDirectory() ? "d" : "x";
      return `${kind}${s.mtimeNs}:${s.size}`;
    } catch (err) {
      return code(err) === "ENOENT" ? "-" : "!";
    }
  };
  const parts = PAPER_VERSION_FILES.map((f) => `${f}=${stamp(join(dir, f))}`);
  const top = entriesOf(dir, PAPER_LIMITS.maxVersionEntries);
  if ("error" in top) return [...parts, "!"].join(",");
  for (const e of top.entries
    .filter((x) => isPdfName(x.name))
    .sort((a, b) => (a.name < b.name ? -1 : 1)))
    parts.push(`${e.name}=${stamp(join(dir, e.name))}`);
  if (top.entries.some((e) => e.name === "build" && e.kind === "dir")) {
    const inside = entriesOf(join(dir, "build"), PAPER_LIMITS.maxVersionEntries);
    if ("error" in inside) parts.push("build=!");
    else
      for (const e of inside.entries
        .filter((x) => isPdfName(x.name))
        .sort((a, b) => (a.name < b.name ? -1 : 1)))
        parts.push(`build/${e.name}=${stamp(join(dir, "build", e.name))}`);
  }
  return parts.join(",");
}
