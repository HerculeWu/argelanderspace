/**
 * The `argument_library` operations (sci-skills-alignment ticket 08; ADR 0017, contracts「与 sci-skills 对齐」第一款,
 * `docs/argument-library.md`): the members of a Project's Argument Library, its links and Audit Notes, the rebuild of
 * `library.json` and the lookups, as one set of functions the Copilot tool, the CLI (with or without a workbench) and the
 * HTTP read share. Pure data work lives in core (`argument-library/link-list.ts`, `references.ts`, `library-state.ts`); this
 * module adds the workbench's pieces: the lock, the Works, the run of the bundled scripts (`library check`, `merge`,
 * `card`, `uses`), the change notice and the confirmation sequence of `remove_member`.
 *
 * Nothing here reimplements an upstream script: whether a member can join `library.json` is what `library check` says,
 * the merge is `library merge` run through the same runner as `sci run-script-write` (in the argument-library lock, to a
 * temporary file renamed into place), and `card` / `uses` print what the script prints. The only thing derived locally is
 * whether `library.json` is out of date, by comparing its content with its inputs (core `library-state.ts` says how and why
 * not by modification time).
 */
import { createHash, randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import {
  ARGUMENT_LIBRARY_READ_LIMITS,
  type ArgumentLibraryReadResult,
  keyAcceptedUpstream,
  LINK_LIST_FILE,
  type LibraryMember,
  type Link,
  type MemberEntry,
  type MemberLeftOut,
  type Note,
  type ReferenceCount,
  readLimitSentence,
  UPSTREAM_KEY_RULE,
} from "@argelanderspace/contracts";
import {
  ArgumentLibraryFileError,
  argumentFolderName,
  argumentLibraryDir,
  type CitationStanding,
  citationImpactOf,
  citationStandingAt,
  citationStandingAtAsync,
  compareLibrary,
  hasProtoKey,
  isScanGap,
  LIBRARY_FILE,
  type LibraryPaths,
  LibraryStore,
  LinkListRefusal,
  type LinkTouch,
  libraryCounts,
  libraryJsonState,
  libraryPaperKeys,
  libraryVersionProblem,
  linkTouch,
  listLibraryFolder,
  type MemberInputs,
  memberFolderProblem,
  parseReferenceTarget,
  type ReferenceScanScope,
  readLibraryJson,
  readLinkList,
  readMemberInputs,
  readReferenceCountAsync,
  SHORTS_DIR,
  WRITING_DIR,
  writeLinkList,
} from "@argelanderspace/core";
import type { AsyncLock } from "./lock.js";
import { canonicalScriptPath, type SciScriptRunner } from "./sci-scripts.js";

/** What the operations need of the workbench or of a CLI command's own process. */
export interface ArgumentLibraryDeps {
  paths: LibraryPaths;
  /** The Project folder: where proposals and Papers are, and the scripts' working directory. */
  projectRoot: string;
  /** The lock of the argument library (the workbench's `argumentLibraryLock`). */
  lock: AsyncLock;
  /** Runs the bundled scripts; absent: `check`, `rebuild`, `card` and `uses` answer `unavailable`. */
  sci?: SciScriptRunner | undefined;
  /** Told after a write changed `links.json` or `library.json`. */
  onChanged?: ((part: "links" | "library") => void) | undefined;
  /**
   * This workbench's reference scans (core `createReferenceScanScope`): closing it ends these and no other workbench's. Absent:
   * the process's default scope (a one-shot CLI process).
   */
  scans?: ReferenceScanScope | undefined;
}

export type Failure = {
  ok: false;
  status:
    | "not_found"
    | "rejected"
    | "invalid"
    | "conflict"
    | "expired"
    | "unavailable"
    | "error"
    | "unknown";
  detail: string;
  fingerprint?: string | null;
};

const fail = (
  status: Failure["status"],
  detail: string,
  extra: Partial<Failure> = {}
): Failure => ({
  ok: false,
  status,
  detail,
  ...extra,
});

/** The sentences the failures of a link-list write share, so every entrance words them alike. */
const UNUSABLE_NOTE = "nothing was written; fix or remove the file by hand";
function unusable(read: { reason: string; problems: string[] }): Failure {
  const why =
    read.reason === "unreadable"
      ? "could not be read"
      : read.reason === "too_large"
        ? "is over the read limit and was not read"
        : read.reason === "not_json"
          ? "is not valid JSON"
          : "does not have the link list format";
  return fail(
    "error",
    `${LINK_LIST_FILE} ${why} (${read.problems.slice(0, 5).join("; ")}); it is neither reset nor repaired, and ${UNUSABLE_NOTE}`
  );
}
const conflict = (fingerprint: string | null): Failure =>
  fail(
    "conflict",
    `${LINK_LIST_FILE} is not what you read (it ${fingerprint === null ? "is gone" : "has changed"}); nothing was written. Read the library again and redo the change on it`,
    { fingerprint }
  );

// ---- the Works ------------------------------------------------------------------------------------- //

interface WorkRow {
  id: string;
  title: string;
  citeKey: string;
}

function loadWorks(deps: ArgumentLibraryDeps): WorkRow[] | "error" {
  try {
    return LibraryStore.load(deps.paths).works.map((w) => ({
      id: w.id,
      title: w.title,
      citeKey: w.cite_key ?? "",
    }));
  } catch {
    return "error";
  }
}

export { type CitationStanding, citationImpactOf, type LinkTouch, linkTouch };

/**
 * Where the references to a Work's cards stand (contracts "与 sci-skills 对齐" first clause: told before the action, never
 * repaired); the counting is core's `citationStandingAt`, shared with the Work merge's note.
 */
export function citationStanding(deps: ArgumentLibraryDeps, key: string): CitationStanding {
  return citationStandingAt(deps.paths.dataDir, deps.projectRoot, key);
}

/** {@link citationStanding} with the Project's files counted off the event loop; the same answer. */
export function citationStandingAsync(
  deps: ArgumentLibraryDeps,
  key: string
): Promise<CitationStanding> {
  return citationStandingAtAsync(deps.paths.dataDir, deps.projectRoot, key, deps.scans);
}

// ---- running the bundled scripts --------------------------------------------------------------------- //

/**
 * `error: …` lines of a script's stderr, without the library folder's absolute path in front of every one. The script
 * names paths as the runner gave them (links resolved), so that spelling is stripped as well as the one passed in: a
 * Project folder entered through a symbolic link must not leak this machine's path.
 */
function scriptProblems(stderr: string, dir: string): string[] {
  const spellings = [...new Set([dir, canonicalScriptPath(dir)])];
  return stderr
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map((line) =>
      spellings.reduce(
        (text, spelling) => text.split(`${spelling}${sep}`).join(""),
        line.replace(/^error: /, "")
      )
    );
}

type CheckAnswer = { ok: true } | { ok: false; leftOut: MemberLeftOut };

/**
 * What can be said of a member without running the script: its key is one the upstream rule takes, and its `dir` names a
 * folder inside the argument library. The read, the staleness comparison and the rebuild all start here, so they leave
 * out the same members for the same reason.
 */
function screenMember(deps: ArgumentLibraryDeps, entry: MemberEntry): MemberLeftOut | null {
  if (!keyAcceptedUpstream(entry.key))
    return {
      reason: "upstream_key_rule",
      detail: `the upstream script accepts only keys of letters, digits, ".", "_" and "-" (${UPSTREAM_KEY_RULE}); ${JSON.stringify(entry.key)} is not accepted yet, so this paper cannot join library.json until the script's rule is widened`,
    };
  const problem = memberFolderProblem(deps.paths.dataDir, entry.dir);
  if (problem !== null)
    return problem.kind === "file"
      ? {
          reason: "not_regular_file",
          detail: `${problem.message}; the member is left out of library.json and the others are merged: replace the file in the member's folder`,
        }
      : problem.kind === "too_large"
        ? {
            reason: "too_large",
            detail: `${problem.message}; the member is left out of library.json and the others are merged: make the file smaller or replace it`,
          }
        : {
            reason: "dir_outside_library",
            detail: `${problem.message}; the member is left out of library.json and the others are merged: fix "dir" in ${LINK_LIST_FILE}`,
          };
  return null;
}

/** `library check` on one member's folder. */
async function checkMember(
  deps: ArgumentLibraryDeps,
  entry: MemberEntry,
  signal?: AbortSignal
): Promise<CheckAnswer> {
  const screened = screenMember(deps, entry);
  if (screened !== null) return { ok: false, leftOut: screened };
  if (!deps.sci)
    return {
      ok: false,
      leftOut: {
        reason: "check_unavailable",
        detail: "this program has no bundled research skills to run the check with",
      },
    };
  const libraryDir = resolve(argumentLibraryDir(deps.paths.dataDir));
  const result = await deps.sci.run(
    "run_script",
    { script: "library", command: "check", args: [resolve(libraryDir, entry.dir)] },
    signal
  );
  if (result.ok) return { ok: true };
  if ("stderr" in result && result.status === "failed") {
    const problems = scriptProblems(result.stderr, libraryDir);
    return {
      ok: false,
      leftOut: {
        reason: "check_failed",
        problems: problems.length > 0 ? problems : ["the check failed without a message"],
      },
    };
  }
  return {
    ok: false,
    leftOut: {
      reason: "check_unavailable",
      detail: "detail" in result ? result.detail : `the check did not finish (${result.status})`,
    },
  };
}

// ---- read ---------------------------------------------------------------------------------------------- //

/** Read the library: link list, members with their state, links, notes, `library.json`'s state, counts. Writes nothing. */
export async function readArgumentLibrary(
  deps: ArgumentLibraryDeps,
  signal?: AbortSignal
): Promise<ArgumentLibraryReadResult> {
  const dataDir = deps.paths.dataDir;
  const list = readLinkList(dataDir);
  const library = readLibraryJson(dataDir);
  const works = loadWorks(deps);
  const papers = list.state === "ok" ? list.list.papers : [];
  // A library.json of a version this build does not know is not parsed at all (spec: report it, do not parse it): no
  // member is said to be in it or out of it, and nothing is counted from it.
  const versionProblem = library.state === "ok" ? libraryVersionProblem(library.library) : null;
  const inLibraryKeys =
    library.state === "ok" && versionProblem === null
      ? new Set(libraryPaperKeys(library.library))
      : null;
  const members: LibraryMember[] = [];
  const included = new Set<string>();
  for (const entry of papers) {
    const work = works === "error" ? undefined : works.find((w) => w.citeKey === entry.key);
    const inLibrary = inLibraryKeys === null ? null : inLibraryKeys.has(entry.key);
    // The key rule and `dir` apply to every member; the script's own check says why one that is not in `library.json`
    // could not be (or that it only has not been rebuilt in yet). One already in it passed the check when it went in.
    let leftOut: MemberLeftOut | undefined = screenMember(deps, entry) ?? undefined;
    if (leftOut === undefined && inLibrary !== true) {
      const checked = await checkMember(deps, entry, signal);
      leftOut = checked.ok ? { reason: "not_rebuilt" } : checked.leftOut;
    }
    // What a rebuild would merge: every member that is not left out for a reason of its own (the same ones the rebuild
    // lists as excluded); only "not rebuilt yet" is a member that goes in.
    if (leftOut === undefined || leftOut.reason === "not_rebuilt") included.add(entry.key);
    members.push({
      key: entry.key,
      dir: entry.dir,
      label: entry.label ?? entry.key,
      year: typeof entry.year === "number" ? entry.year : null,
      workId: work?.id ?? null,
      title: work?.title ?? null,
      workState: works === "error" ? "unreadable" : work ? "found" : "none",
      inLibrary,
      ...(leftOut ? { leftOut } : {}),
    });
  }
  let state:
    | ReturnType<typeof libraryJsonState>
    | { state: "absent" }
    | { state: "unreadable"; reason: "unreadable" | "too_large" | "not_json" | "shape" };
  if (library.state === "absent") state = { state: "absent" };
  else if (library.state === "unreadable") state = { state: "unreadable", reason: library.reason };
  else if (versionProblem !== null)
    state = {
      state: "unknown",
      fingerprint: library.fingerprint,
      unreadable: [LIBRARY_FILE],
      reasons: [],
      problem: "unknown_version",
      version: versionProblem.version,
    };
  else if (list.state !== "ok")
    state = {
      state: "unknown",
      fingerprint: library.fingerprint,
      unreadable: [LINK_LIST_FILE],
      reasons: [],
    };
  else {
    const inputs = new Map<string, MemberInputs | null>();
    for (const entry of papers)
      if (included.has(entry.key) && inLibraryKeys?.has(entry.key))
        inputs.set(entry.key, readMemberInputs(dataDir, entry));
    state = libraryJsonState(
      library.fingerprint,
      compareLibrary({ library: library.library, list: list.list, included, inputs })
    );
  }
  const counts =
    library.state === "ok" && versionProblem === null ? libraryCounts(library.library) : null;
  const shorts = listLibraryFolder(dataDir, SHORTS_DIR);
  const writing = listLibraryFolder(dataDir, WRITING_DIR);
  const unreadableFolders = [
    ...("unreadable" in shorts ? (["shorts"] as const) : []),
    ...("unreadable" in writing ? (["writing"] as const) : []),
  ];
  const truncatedFolders = [
    ...("truncated" in shorts && shorts.truncated ? (["shorts"] as const) : []),
    ...("truncated" in writing && writing.truncated ? (["writing"] as const) : []),
  ];
  return {
    ok: true,
    status: "ok",
    linkList:
      list.state === "absent"
        ? { state: "absent", fingerprint: null }
        : list.state === "ok"
          ? { state: "ok", fingerprint: list.fingerprint }
          : {
              state: "invalid",
              fingerprint: list.fingerprint,
              reason: list.reason,
              problems: list.problems,
            },
    members,
    links: list.state === "ok" ? list.list.links : [],
    notes: list.state === "ok" ? list.list.notes : [],
    library: state,
    // A link list that cannot be read has members, links and notes that are not known, which is not zero of them.
    stats: {
      members: list.state === "invalid" ? null : members.length,
      inLibrary:
        list.state === "invalid" || inLibraryKeys === null
          ? null
          : members.filter((m) => m.inLibrary === true).length,
      leftOut:
        list.state === "invalid"
          ? null
          : members.filter((m) => m.leftOut && m.leftOut.reason !== "not_rebuilt").length,
      links: list.state === "ok" ? list.list.links.length : list.state === "absent" ? 0 : null,
      notes: list.state === "ok" ? list.list.notes.length : list.state === "absent" ? 0 : null,
      cards: counts?.cards ?? null,
      edges: counts?.edges ?? null,
      crossEdges: counts?.crossEdges ?? null,
    },
    shorts: "names" in shorts ? shorts.names : [],
    writing: "names" in writing ? writing.names : [],
    ...(unreadableFolders.length > 0 ? { unreadableFolders } : {}),
    ...(truncatedFolders.length > 0 ? { truncatedFolders } : {}),
  };
}

// ---- link-list writes -------------------------------------------------------------------------------- //

export type WriteResult =
  | {
      ok: true;
      status: "ok" | "noop";
      fingerprint: string;
      members: number;
      links: number;
      notes: number;
      removed?: { key: string; links: number; notes: number; references: ReferenceCount };
      member?: MemberEntry;
      note?: string;
    }
  | Failure;

const REBUILD_NOTE = "library.json is as it was; run rebuild to make it reflect this";

function counts(raw: Record<string, unknown>) {
  const n = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  return { members: n(raw.papers), links: n(raw.links), notes: n(raw.notes) };
}

type Outcome = ReturnType<typeof writeLinkList>;

/** Turn the write of the link list into the answer; `shape` reads the written file's counts. */
function answerOf(
  deps: ArgumentLibraryDeps,
  outcome: Outcome,
  extra: Partial<Extract<WriteResult, { ok: true }>> = {}
): WriteResult {
  if ("unusable" in outcome) return unusable(outcome.unusable);
  if ("conflict" in outcome) return conflict(outcome.conflict.fingerprint);
  if ("refused" in outcome) return fail("invalid", `${outcome.refused}; nothing was written`);
  const read = readLinkList(deps.paths.dataDir);
  const shape = read.state === "ok" ? counts(read.raw) : { members: 0, links: 0, notes: 0 };
  const fingerprint =
    "saved" in outcome ? outcome.saved.fingerprint : outcome.unchanged.fingerprint;
  if ("saved" in outcome) deps.onChanged?.("links");
  return {
    ok: true,
    status: "saved" in outcome ? "ok" : "noop",
    fingerprint,
    ...shape,
    ...extra,
    note: REBUILD_NOTE,
  };
}

const memberKeys = (raw: Record<string, unknown>): string[] =>
  (raw.papers as { key: string }[]).map((p) => p.key);

/** `add_member`: the Work's cite key joins `papers`, its folder the key's folder name. */
export async function addMember(
  deps: ArgumentLibraryDeps,
  params: {
    workId: string;
    label?: string | undefined;
    year?: number | undefined;
    expectedFingerprint: string | null;
  }
): Promise<WriteResult> {
  return deps.lock.run(() => {
    const works = loadWorks(deps);
    if (works === "error")
      return fail("error", "the library could not be read; nothing was written");
    const work = works.find((w) => w.id === params.workId);
    if (!work)
      return fail(
        "not_found",
        `there is no work ${JSON.stringify(params.workId)}; nothing was written`
      );
    if (work.citeKey === "")
      return fail(
        "rejected",
        "the work has no cite key yet, and a member is named by it; nothing was written"
      );
    let dir: string;
    try {
      dir = argumentFolderName(work.citeKey);
    } catch (err) {
      if (err instanceof ArgumentLibraryFileError)
        return fail(
          "rejected",
          "the work's cite key cannot be the name of a folder of the argument library; nothing was written"
        );
      throw err;
    }
    const entry: MemberEntry = {
      key: work.citeKey,
      dir,
      ...(params.label !== undefined ? { label: params.label } : {}),
      ...(params.year !== undefined ? { year: params.year } : {}),
    };
    let already = false;
    const outcome = writeLinkList(deps.paths.dataDir, params.expectedFingerprint, (raw) => {
      if (memberKeys(raw).includes(work.citeKey)) {
        already = true;
        return raw;
      }
      return { ...raw, papers: [...(raw.papers as unknown[]), entry] };
    });
    return answerOf(deps, outcome, already ? {} : { member: entry });
  });
}

/** What a member's removal takes with it and breaks: the numbers the confirmation card shows. */
export interface RemovalImpact {
  key: string;
  label: string;
  work: { id: string; title: string } | null;
  /** The literature library could not be read: `work: null` is then "not known", never "no such Work". */
  workUnreadable: boolean;
  links: number;
  notes: number;
  references: ReferenceCount;
  /** The fingerprint of the link list and the reference count this impact was read from (a card is bound to it). */
  fingerprint: string;
  digest: string;
}

function impactDigest(
  fingerprint: string,
  key: string,
  work: { id: string; title: string } | null,
  references: ReferenceCount,
  workUnreadable: boolean
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        fingerprint,
        key,
        work === null ? null : [work.id, work.title],
        references.known,
        references.unknown,
        references.files,
        workUnreadable,
      ])
    )
    .digest("hex");
}

export type RemovalDescription =
  | { ok: true; impact: RemovalImpact }
  | { ok: false; answer: Failure };

/**
 * The part of {@link describeRemoval} that needs no counting: the link list read, the fingerprint compared and the member
 * found (or the answer that says why not). Fast and synchronous, so the screen of a removal can answer at once.
 */
export function screenRemoval(
  deps: ArgumentLibraryDeps,
  key: string,
  expectedFingerprint: string | null
):
  | {
      ok: true;
      list: Extract<ReturnType<typeof readLinkList>, { state: "ok" }>;
      entry: MemberEntry;
    }
  | { ok: false; answer: Failure } {
  const list = readLinkList(deps.paths.dataDir);
  if (list.state === "invalid") return { ok: false, answer: unusable(list) };
  const fingerprint = list.state === "ok" ? list.fingerprint : null;
  if (fingerprint !== expectedFingerprint) return { ok: false, answer: conflict(fingerprint) };
  if (list.state !== "ok" || !list.list.papers.some((p) => p.key === key))
    return {
      ok: false,
      answer: fail(
        "not_found",
        `${JSON.stringify(key)} is not a member of the library; nothing was removed`
      ),
    };
  return { ok: true, list, entry: list.list.papers.find((p) => p.key === key) as MemberEntry };
}

/**
 * Read what removing `key` would take away, without writing. The member must be in the list the fingerprint names. The
 * Project's files are counted off the event loop (core `reference-scan.ts`), so the answer is asynchronous.
 */
export async function describeRemoval(
  deps: ArgumentLibraryDeps,
  key: string,
  expectedFingerprint: string | null
): Promise<RemovalDescription> {
  const screened = screenRemoval(deps, key, expectedFingerprint);
  if (!screened.ok) return screened;
  const { list, entry } = screened;
  const works = loadWorks(deps);
  const workUnreadable = works === "error";
  const work = works === "error" ? undefined : works.find((w) => w.citeKey === key);
  const references = await readReferenceCountAsync(deps.projectRoot, { key }, deps.scans);
  const shownWork = work ? { id: work.id, title: work.title } : null;
  const touched = linkTouch(list.list, key);
  const links = touched.links.length;
  const notes = touched.notes.length;
  return {
    ok: true,
    impact: {
      key,
      label: entry.label ?? key,
      work: shownWork,
      workUnreadable,
      links,
      notes,
      references,
      fingerprint: list.fingerprint,
      digest: impactDigest(list.fingerprint, key, shownWork, references, workUnreadable),
    },
  };
}

/**
 * Is the removal still what the card showed, after the click or at a background check? A change the card tells of (the
 * link list, the numbers of the references, the Work's id and title it showed) is `expired`; something that could not be looked at is a system
 * `error`, never a change: the link list or the literature library cannot be read now though it could be then.
 */
export function removalStillHolds(
  now: RemovalDescription,
  shown: { key: string; digest: string; workUnreadable: boolean; work?: { id: string } | null }
): { ok: true; impact: RemovalImpact } | { ok: false; answer: Failure } {
  if (!now.ok) {
    // the link list could not be read (or is not usable): a system error. A list that is gone, has another fingerprint
    // or no longer holds the member is a change.
    return { ok: false, answer: now.answer.status === "error" ? now.answer : CHANGED(shown.key) };
  }
  if (now.impact.digest === shown.digest) return { ok: true, impact: now.impact };
  if (now.impact.workUnreadable && !shown.workUnreadable)
    return {
      ok: false,
      answer: fail(
        "error",
        "the literature library could not be read now, so it is not known whether the card is still right; nothing was removed"
      ),
    };
  // The count did not finish now (the files left unread because the scan ran out of time or failed): the number moved
  // because of the count, not because the references changed, unless the Work the card showed is itself another one. A
  // system error, never an expiry; the card is not spent.
  if (
    now.impact.references.files.some((f) => isScanGap(f.problem)) &&
    (shown.work === undefined || (shown.work?.id ?? null) === (now.impact.work?.id ?? null))
  )
    return {
      ok: false,
      answer: fail(
        "error",
        "the count of the places that cite this member did not finish, so it is not known whether the card is still right; nothing was removed"
      ),
    };
  return { ok: false, answer: CHANGED(now.impact.key) };
}

const CHANGED = (key: string): Failure =>
  fail(
    "expired",
    `the link list or the places that cite ${JSON.stringify(key)} changed after the card was shown; nothing was removed. Read the library again and ask only if it is still wanted`
  );

/** The write of `remove_member`, after the card was approved (or called directly by a test): the member, its links and notes go. */
export async function removeMemberNow(
  deps: ArgumentLibraryDeps,
  impact: RemovalImpact
): Promise<WriteResult> {
  return deps.lock.run(() => {
    // the card showed this exact file: inside the lock, nobody else of this workbench has changed it since the recheck
    const outcome = writeLinkList(deps.paths.dataDir, impact.fingerprint, (raw) => {
      const { key } = impact;
      if (!memberKeys(raw).includes(key))
        return new LinkListRefusal(`${JSON.stringify(key)} is not a member`);
      const links = (raw.links as Link[] | undefined) ?? [];
      const notes = (raw.notes as Note[] | undefined) ?? [];
      const next: Record<string, unknown> = {
        ...raw,
        papers: (raw.papers as { key: string }[]).filter((p) => p.key !== key),
      };
      if (raw.links !== undefined)
        next.links = links.filter((l) => l.from.paper !== key && l.to.paper !== key);
      if (raw.notes !== undefined) next.notes = notes.filter((n) => n.paper !== key);
      return next;
    });
    return answerOf(deps, outcome, {
      removed: {
        key: impact.key,
        links: impact.links,
        notes: impact.notes,
        references: impact.references,
      },
    });
  });
}

function knownMembers(raw: Record<string, unknown>): Set<string> {
  return new Set(memberKeys(raw));
}

const PROTO_REFUSAL = (field: string): string =>
  `${LINK_LIST_FILE} has a key named "__proto__" in \`${field}\`, which the tools cannot carry through a read and a write; replacing it would drop that key silently. Edit the file by hand`;

export async function writeLinks(
  deps: ArgumentLibraryDeps,
  params: { links: Link[]; expectedFingerprint: string | null }
): Promise<WriteResult> {
  return deps.lock.run(() => {
    const outcome = writeLinkList(deps.paths.dataDir, params.expectedFingerprint, (raw) => {
      const members = knownMembers(raw);
      const problems: string[] = [];
      params.links.forEach((link, i) => {
        for (const end of ["from", "to"] as const)
          if (!members.has(link[end].paper))
            problems.push(`links[${i}].${end}: ${JSON.stringify(link[end].paper)} is not a member`);
        if (link.from.paper === link.to.paper)
          problems.push(
            `links[${i}]: both ends are in ${JSON.stringify(link.from.paper)}; a link joins two papers`
          );
      });
      if (problems.length > 0) return new LinkListRefusal(problems.slice(0, 10).join("; "));
      if (hasProtoKey(raw.links)) return new LinkListRefusal(PROTO_REFUSAL("links"));
      return { ...raw, links: params.links };
    });
    return answerOf(deps, outcome);
  });
}

export async function writeNotes(
  deps: ArgumentLibraryDeps,
  params: { notes: Note[]; expectedFingerprint: string | null }
): Promise<WriteResult> {
  return deps.lock.run(() => {
    const outcome = writeLinkList(deps.paths.dataDir, params.expectedFingerprint, (raw) => {
      const members = knownMembers(raw);
      const problems: string[] = [];
      params.notes.forEach((note, i) => {
        if (!members.has(note.paper))
          problems.push(`notes[${i}]: ${JSON.stringify(note.paper)} is not a member`);
        if (note.note.trim() === "") problems.push(`notes[${i}]: empty "note"`);
      });
      if (problems.length > 0) return new LinkListRefusal(problems.slice(0, 10).join("; "));
      if (hasProtoKey(raw.notes)) return new LinkListRefusal(PROTO_REFUSAL("notes"));
      return { ...raw, notes: params.notes };
    });
    return answerOf(deps, outcome);
  });
}

// ---- rebuild ------------------------------------------------------------------------------------------- //

export type RebuildResult =
  | {
      ok: true;
      status: "ok";
      included: string[];
      excluded: { key: string; leftOut: MemberLeftOut }[];
      droppedLinks: number;
      droppedNotes: number;
      cycles: string[];
      wrote: string;
      stdout: string;
    }
  | Failure;

/**
 * Rebuild `library.json` from the link list with `library.mjs merge`. Members that fail `check` (or whose key the script
 * does not accept) are left out and listed — the script merges all or nothing, so a list naming them is first filtered:
 * the filtered copy is a temporary file beside `links.json` (so its `dir` entries mean the same), removed afterwards, and
 * the links and Audit Notes that touch a left-out member are not merged (their number is reported). With nothing to leave
 * out the real link list is given to the script, so the output is what running the script on it gives, byte for byte.
 */
export async function rebuildLibrary(
  deps: ArgumentLibraryDeps,
  signal?: AbortSignal
): Promise<RebuildResult> {
  if (!deps.sci)
    return fail(
      "unavailable",
      "this program has no bundled research skills, so library.json cannot be rebuilt"
    );
  const dataDir = deps.paths.dataDir;
  const list = readLinkList(dataDir);
  if (list.state === "absent")
    return fail("not_found", "there is no link list yet; add a member first (nothing was written)");
  if (list.state === "invalid") return unusable(list);
  const papers = list.list.papers;
  if (papers.length === 0)
    return fail("rejected", "the library has no members; nothing was written");
  const excluded: { key: string; leftOut: MemberLeftOut }[] = [];
  const included: MemberEntry[] = [];
  for (const entry of papers) {
    const checked = await checkMember(deps, entry, signal);
    if (checked.ok) included.push(entry);
    else excluded.push({ key: entry.key, leftOut: checked.leftOut });
  }
  if (included.length === 0)
    return fail(
      "rejected",
      `no member can be merged (${excluded.map((e) => `${e.key}: ${e.leftOut.reason}`).join("; ")}); library.json was not touched`
    );
  const keep = new Set(included.map((p) => p.key));
  const links = list.list.links.filter((l) => keep.has(l.from.paper) && keep.has(l.to.paper));
  const notes = list.list.notes.filter((n) => keep.has(n.paper));
  const droppedLinks = list.list.links.length - links.length;
  const droppedNotes = list.list.notes.length - notes.length;
  const libraryDir = resolve(argumentLibraryDir(dataDir));
  const finalPath = join(libraryDir, LIBRARY_FILE);
  let listPath = join(libraryDir, LINK_LIST_FILE);
  let temporary: string | null = null;
  if (excluded.length > 0 || droppedLinks > 0 || droppedNotes > 0) {
    // a random name taken exclusively below (`wx`), like the link list's own temporary file
    temporary = join(
      libraryDir,
      `.${LINK_LIST_FILE}.rebuild.${randomBytes(8).toString("hex")}.json`
    );
    try {
      writeFileSync(
        temporary,
        `${JSON.stringify({ ...list.raw, papers: included, links, notes }, null, 2)}\n`,
        {
          flag: "wx",
          mode: 0o600,
        }
      );
    } catch {
      return fail(
        "error",
        "a filtered copy of the link list could not be made; library.json was not touched"
      );
    }
    listPath = temporary;
  }
  try {
    const result = await deps.sci.run(
      "run_script_write",
      { script: "library", command: "merge", args: [listPath, finalPath] },
      signal
    );
    if (!result.ok) {
      if ("stderr" in result) {
        const problems = scriptProblems(result.stderr, libraryDir).slice(0, 10);
        const stopped = result.status === "timeout" || result.status === "interrupted";
        return fail(
          stopped ? "unknown" : "error",
          stopped
            ? `the merge was stopped (${result.status}); library.json may not have been replaced: read the library to find out`
            : `the merge failed (${problems.join("; ") || `exit ${result.exitCode}`}); library.json is as it was`
        );
      }
      return fail(
        result.status === "rejected"
          ? "rejected"
          : result.status === "unavailable"
            ? "unavailable"
            : "error",
        result.detail
      );
    }
    deps.onChanged?.("library");
    const lines = result.stdout.split("\n").filter((l) => l !== "");
    return {
      ok: true,
      status: "ok",
      included: included.map((p) => p.key),
      excluded,
      droppedLinks,
      droppedNotes,
      cycles: lines
        .filter((l) => l.startsWith("cycle across papers: "))
        .map((l) => l.slice("cycle across papers: ".length)),
      wrote: lines.find((l) => l.startsWith("wrote ")) ?? "",
      stdout: result.stdout,
    };
  } finally {
    if (temporary !== null) {
      try {
        rmSync(temporary, { force: true });
      } catch {
        /* a dot-named leftover is harmless; the result is what matters */
      }
    }
  }
}

// ---- card, uses, references ---------------------------------------------------------------------------- //

export type TextResult = { ok: true; status: "ok"; text: string } | Failure;

/** `library card` / `library uses` on `library.json`. */
export async function lookup(
  deps: ArgumentLibraryDeps,
  command: "card" | "uses",
  id: string,
  signal?: AbortSignal
): Promise<TextResult> {
  if (!deps.sci)
    return fail(
      "unavailable",
      "this program has no bundled research skills to run the lookup with"
    );
  const library = readLibraryJson(deps.paths.dataDir);
  if (library.state === "absent")
    return fail("not_found", "there is no library.json yet; rebuild the library first");
  if (library.state === "unreadable")
    return fail(
      "error",
      library.reason === "too_large"
        ? `${readLimitSentence(LIBRARY_FILE, ARGUMENT_LIBRARY_READ_LIMITS.libraryJsonBytes)}; nothing was looked up`
        : `library.json cannot be used (${library.reason})`
    );
  const libraryDir = resolve(argumentLibraryDir(deps.paths.dataDir));
  const result = await deps.sci.run(
    "run_script",
    { script: "library", command, args: [join(libraryDir, LIBRARY_FILE), id] },
    signal
  );
  if (result.ok) return { ok: true, status: "ok", text: result.stdout };
  if ("stderr" in result && result.status === "failed") {
    const problems = scriptProblems(result.stderr, libraryDir);
    return fail(
      problems.some((p) => p.includes("no card")) ? "not_found" : "error",
      problems.join("; ") || "the script failed"
    );
  }
  return fail(
    result.status === "rejected" ? "rejected" : "error",
    "detail" in result ? result.detail : `the script did not finish (${result.status})`
  );
}

export type ReferencesResult = { ok: true; status: "ok"; references: ReferenceCount } | Failure;

export async function countReferences(
  deps: ArgumentLibraryDeps,
  id: string
): Promise<ReferencesResult> {
  const target = parseReferenceTarget(id);
  if (target === null) return fail("invalid", "name a key (`<key>`) or a card (`<key>:<card id>`)");
  return {
    ok: true,
    status: "ok",
    references: await readReferenceCountAsync(deps.projectRoot, target, deps.scans),
  };
}
