/**
 * The read-only HTTP side of proposals and their progress records (sci-skills-alignment ticket 12; contracts「与
 * sci-skills 对齐」第四款). Four reads, none of them writes anything:
 *
 * - `GET /api/research/proposals`: the list (each proposal's rounds, the standing of its highest round, what waits);
 * - `GET /api/research/proposals/:name/rounds/:n`: one round, its proposal and its record, each taken or reported;
 * - `GET /api/research/proposals/:name/rounds/:n/checks`: the bundled scripts' findings for that round
 *   (`proposal check`, `progress check`, `progress align`), run through the same runner as `sci.run_script`;
 * - `GET /api/research/file?path=`: the text of a file of the Project that a pointer or `table.md` names.
 *
 * The round file is validated with the bundled, hash-checked `proposal.schema.json` and upstream's own validator (the
 * workbench restates no rule). A copy that is not the pinned one, or no bundled copy, makes a round `unchecked`: shown as
 * such, never trusted. What the list and a round answer are the reads of core `research/proposals.ts`, bounded the way
 * `docs/research.md` says.
 */
import { lstatSync } from "node:fs";
import { join, sep } from "node:path";
import {
  type CheckRun,
  PROPOSALS_DIR,
  ProposalPageWriteRequestSchema,
  type ProposalPageWriteResult,
  paperFilePaths,
  pointerPaths,
  type ResearchFileResult,
  type RoundChecksResult,
  validPaperName,
} from "@argelanderspace/contracts";
import {
  argumentLibraryDir,
  LIBRARY_FILE,
  listProposals,
  readPaper,
  readProjectText,
  readRound,
  roundFileNames,
  validProposalName,
} from "@argelanderspace/core";
import type { ProtectedRoutes } from "./protected-app.js";
import { proposalValidator } from "./research-proposal-validator.js";
import { pageWrite, prepareWrite, type WriteInput } from "./research-write.js";
import {
  canonicalScriptPath,
  runSciOperation,
  type SciRunResult,
  type SciScriptRunner,
} from "./sci-scripts.js";

export interface ResearchRouteDeps {
  projectRoot: string;
  dataDir: string;
  /** The bundled research skills copy; none: rounds cannot be validated and the checks are not run. */
  researchSkillsDir: string | null | undefined;
  sci: SciScriptRunner | undefined;
}

/**
 * A script's lines without the Project folder's absolute path in front of every path: the script names paths as the runner
 * handed them (links resolved), so BOTH spellings are stripped, the written one and `canonicalScriptPath`'s — a Project
 * entered through a symbolic link must not leak this machine's path, nor keep it in the lines (the same as the argument
 * library's `scriptProblems`).
 */
const lines = (text: string, strip: readonly string[]): string[] =>
  text
    .split("\n")
    .map((line) => strip.reduce((acc, prefix) => acc.split(prefix).join(""), line).trimEnd())
    .filter((line) => line.trim() !== "");

/** The prefixes that make a Project-relative path out of an absolute one, in both spellings of the Project folder. */
const prefixesOf = (projectRoot: string): string[] => [
  ...new Set([`${projectRoot}${sep}`, `${canonicalScriptPath(projectRoot)}${sep}`]),
];

function notRun(reason: string): CheckRun {
  return { state: "not_run", lines: [], warnings: [], reason };
}

/**
 * What a script run says, as the page shows it. A script that finds problems says `error: …` lines and exits non-zero
 * (upstream's convention): those are `findings`. A script that ends non-zero with NO `error:` line (a crash, a usage error,
 * an uncaught exception) did not find anything: it `failed`. `align`'s own output is `aligned` or the differences.
 */
export function toCheckRun(
  result: SciRunResult,
  strip: readonly string[],
  aligned = false
): CheckRun {
  if (!result.ok && "detail" in result) return notRun(result.detail);
  if (!result.ok && result.status !== "failed")
    return {
      state: "failed",
      lines: lines(`${result.stdout}\n${result.stderr}`, strip),
      warnings: [],
      reason: result.status,
    };
  const stdout = lines(result.stdout, strip);
  const stderr = lines(result.stderr, strip);
  const warnings = stdout.filter((line) => line.startsWith("warning:"));
  const rest = stdout.filter((line) => !line.startsWith("warning:"));
  if (!result.ok) {
    const reported = [...stderr, ...rest].some((line) => line.startsWith("error:"));
    if (!reported)
      return {
        state: "failed",
        lines: [...stderr, ...rest],
        warnings,
        reason: `the script ended with exit code ${result.exitCode ?? "none"} and reported no problem of the file (no "error:" line)`,
      };
    return { state: "findings", lines: [...stderr, ...rest], warnings };
  }
  if (aligned) {
    return rest.length === 1 && rest[0] === "aligned"
      ? { state: "ok", lines: rest, warnings }
      : { state: "findings", lines: rest, warnings };
  }
  return { state: "ok", lines: rest, warnings };
}

type Presence = "yes" | "no" | "symbolic_link" | "not_regular_file" | { unreadable: string };

/** Whether a path is a regular file, from an `lstat`: absent only for ENOENT, a system error stays a system error. */
const present = (path: string): Presence => {
  try {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) return "symbolic_link";
    return stat.isFile() ? "yes" : "not_regular_file";
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? "UNKNOWN";
    return code === "ENOENT" ? "no" : { unreadable: code };
  }
};

/** Why a file of the round cannot be handed to a script, each way in its own words. */
const whyNot = (what: string, state: Presence, absent: string): string =>
  state === "no"
    ? absent
    : state === "symbolic_link"
      ? `${what} is a symbolic link; it is not followed`
      : state === "not_regular_file"
        ? `${what} is not a regular file (a folder, a pipe or a device is there)`
        : typeof state === "object"
          ? `${what} cannot be read (${state.unreadable})`
          : "";

export function mountResearchRoutes(routes: ProtectedRoutes, deps: ResearchRouteDeps): void {
  const app = routes.withDefaults({ noStore: true });
  const validator = () => proposalValidator(deps.researchSkillsDir);

  app.get("/api/research/proposals", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(listProposals(deps.projectRoot, { validate: validator() }));
  });

  const roundNumber = (text: string): number | null =>
    /^\d{1,9}$/.test(text) ? Number(text) : null;

  app.get("/api/research/proposals/:name/rounds/:n", (c) => {
    c.header("Cache-Control", "no-store");
    const n = roundNumber(c.req.param("n"));
    const name = c.req.param("name");
    if (n === null || !validProposalName(name))
      return c.json(
        { ok: false, status: "bad_name", detail: "not a proposal name or a round number" },
        400
      );
    const read = readRound(deps.projectRoot, name, n, {
      validate: validator(),
      libraryJson: join(argumentLibraryDir(deps.dataDir), LIBRARY_FILE),
    });
    if (read.ok) return c.json(read);
    return c.json(read, read.status === "not_found" ? 404 : read.status === "bad_name" ? 400 : 500);
  });

  /**
   * `POST /api/research/proposals/:name/rounds/:n/write` (ticket 13): the user's judgement, decision or go, written by the
   * page after the user's own click (no card). `preview` plans and checks and writes nothing; the second call names the
   * record's `expectedFingerprint` and the preview's `expectedDigest`. 400 not a valid request, 409 the record or the proposal
   * is not what the user was shown (`changed`, `item_changed`, `undecided`), 403 refused (read-only round, no record, a file
   * that is not a regular file, a check that would not pass), 500 a system error. Nothing is written for any of them.
   */
  app.post("/api/research/proposals/:name/rounds/:n/write", async (c) => {
    c.header("Cache-Control", "no-store");
    const n = roundNumber(c.req.param("n"));
    const name = c.req.param("name");
    if (n === null || !validProposalName(name))
      return c.json(
        { ok: false, status: "bad_name", detail: "not a proposal name or a round number" },
        400
      );
    const parsed = ProposalPageWriteRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success || parsed.data.write.name !== name || parsed.data.write.round !== n)
      return c.json(
        {
          ok: false,
          status: "invalid",
          detail: "the request is not a judgement, a decision or a go of this round",
        },
        400
      );
    const { write } = parsed.data;
    const input: WriteInput =
      write.action === "judge"
        ? {
            kind: "judge",
            name,
            round: n,
            conjecture: write.conjecture,
            judgement: write.judgement,
            words: write.words,
          }
        : write.action === "decide"
          ? {
              kind: "decide",
              name,
              round: n,
              verification: write.verification,
              field: write.field,
              item: write.item,
              decision: write.decision,
              words: write.words ?? null,
            }
          : {
              kind: "go",
              name,
              round: n,
              verification: write.verification,
              words: write.words ?? null,
            };
    const expectedFingerprint = write.expectedFingerprint ?? null;
    let result: ProposalPageWriteResult;
    try {
      if (parsed.data.preview === true) {
        const prepared = await prepareWrite(deps, input, {
          expectedFingerprint,
          signal: c.req.raw.signal,
        });
        result = prepared.ok
          ? {
              ok: true,
              status: "preview",
              name,
              round: n,
              record: prepared.prepared.record,
              target: prepared.prepared.target,
              changes: prepared.prepared.changes,
              fingerprint: prepared.prepared.fingerprint,
              digest: prepared.prepared.digest,
              alsoDecided: prepared.prepared.alsoDecided,
              goLooksRefused: prepared.prepared.goLooksRefused,
              existingFindings: prepared.prepared.existingFindings,
              undecided: prepared.prepared.undecided,
            }
          : prepared;
      } else {
        result = await pageWrite(deps, input, {
          expectedFingerprint,
          expectedDigest: parsed.data.expectedDigest ?? null,
          acknowledgeUndecided: parsed.data.acknowledgeUndecided === true,
          signal: c.req.raw.signal,
        });
      }
    } catch (err) {
      return c.json(
        {
          ok: false,
          status: "error",
          detail: `the write failed unexpectedly (${(err as Error).message}); the record may or may not have changed: read it again`,
        },
        500
      );
    }
    return c.json(result, writeStatus(result));
  });

  app.get("/api/research/proposals/:name/rounds/:n/checks", async (c) => {
    c.header("Cache-Control", "no-store");
    const n = roundNumber(c.req.param("n"));
    const name = c.req.param("name");
    if (n === null || !validProposalName(name))
      return c.json(
        { ok: false, status: "bad_name", detail: "not a proposal name or a round number" },
        400
      );
    const folder = join(deps.projectRoot, PROPOSALS_DIR, name);
    // the files as the reading layer found them (`round-01.json` is round 1 too), never a name built from the number
    const files = roundFileNames(deps.projectRoot, name, n);
    const round = join(folder, files?.proposal ?? `round-${n}.json`);
    const record = join(folder, files?.record ?? `round-${n}.progress.md`);
    const library = join(argumentLibraryDir(deps.dataDir), LIBRARY_FILE);
    const strip = prefixesOf(deps.projectRoot);
    const run = async (script: string, command: string, args: string[]): Promise<SciRunResult> =>
      runSciOperation(deps.sci, "run_script", { script, command, args }, c.req.raw.signal);
    const haveRound = files?.proposal ? present(round) : "no";
    const haveRecord = files?.record ? present(record) : "no";
    const haveLibrary = present(library);
    const proposal: CheckRun =
      haveRound !== "yes"
        ? notRun(whyNot("the round file", haveRound, "there is no round file"))
        : haveLibrary !== "yes"
          ? notRun(
              whyNot(
                "library.json",
                haveLibrary,
                "there is no library.json in the argument library: build the argument library first (proposal check reads the library's cards)"
              )
            )
          : toCheckRun(await run("proposal", "check", [round, library]), strip);
    const recordRun: CheckRun =
      haveRecord !== "yes"
        ? notRun(whyNot("the progress record", haveRecord, "there is no progress record"))
        : toCheckRun(await run("progress", "check", [record]), strip);
    const align: CheckRun =
      haveRound !== "yes" || haveRecord !== "yes"
        ? notRun(
            haveRound === "yes" || haveRecord === "yes"
              ? whyNot(
                  haveRound === "yes" ? "the progress record" : "the round file",
                  haveRound === "yes" ? haveRecord : haveRound,
                  "it needs both the round file and its progress record"
                )
              : "it needs both the round file and its progress record"
          )
        : toCheckRun(await run("progress", "align", [round, record]), strip, true);
    const body: RoundChecksResult = {
      ok: true,
      name,
      round: n,
      proposal,
      record: recordRun,
      align,
    };
    return c.json(body);
  });

  /**
   * `GET /api/research/file?path=&proposal=&round=`: one file of the Project, by a whitelist (core `research/file.ts`): inside
   * `proposals/`, or named by a pointer in the round `proposal`/`round` that is re-read here. 400 not a path, 403 refused
   * (outside the Project, the data directory, a dot name, not named by the round, a link), 404 not there, 413 too large,
   * 415 not text, 500 the system would not read it (with its code).
   */
  app.get("/api/research/file", (c) => {
    c.header("Cache-Control", "no-store");
    const name = c.req.query("proposal");
    const roundText = c.req.query("round");
    const paper = c.req.query("paper");
    let pointed: Set<string> | undefined;
    if (paper !== undefined) {
      // A Paper's graph names project files in its Grounds and `sources`: the server re-reads the graph and offers exactly
      // those (the page's button and this whitelist come from the same `paperFilePaths`); a graph that cannot be taken
      // names nothing, so nothing outside `proposals/` opens.
      if (name !== undefined || roundText !== undefined || !validPaperName(paper))
        return c.json(
          { ok: false, status: "bad_path", detail: "paper is a Paper's name and goes alone" },
          400
        );
      const read = readPaper(deps.projectRoot, paper);
      if (read.ok && read.argument.state === "ok")
        pointed = paperFilePaths(read.argument.file as Parameters<typeof paperFilePaths>[0]);
    } else if (name !== undefined || roundText !== undefined) {
      const n = roundText === undefined ? null : roundNumber(roundText);
      if (name === undefined || n === null || !validProposalName(name))
        return c.json(
          { ok: false, status: "bad_path", detail: "proposal and round must be given together" },
          400
        );
      const read = readRound(deps.projectRoot, name, n, {
        validate: validator(),
        libraryJson: join(argumentLibraryDir(deps.dataDir), LIBRARY_FILE),
      });
      if (read.ok) pointed = pointerPaths(read.record.state === "ok" ? read.record.value : null);
    }
    const read = readProjectText(deps.projectRoot, c.req.query("path") ?? "", {
      forbidden: [deps.dataDir],
      ...(pointed ? { pointed } : {}),
    });
    if (read.ok) return c.json(read);
    return c.json(read, researchFileStatus(read));
  });
}

/** The HTTP status of a write's answer. */
export function writeStatus(result: {
  ok: boolean;
  status: string;
  kind?: string | undefined;
}): 200 | 400 | 403 | 404 | 409 | 500 {
  if (result.ok) return 200;
  switch (result.status) {
    case "unreadable":
      // a link, a thing that is not a regular file, a file with several names, one too large or not text: refused (the user
      // can put it right); a file that could not be read at all (the system's error) is a 500, as for a file read
      return [
        "symbolic_link",
        "not_regular_file",
        "multiple_links",
        "too_large",
        "not_utf8",
      ].includes(result.kind ?? "")
        ? 403
        : 500;
    case "bad_name":
    case "invalid":
      return 400;
    case "not_found":
      return 404;
    case "changed":
    case "item_changed":
    case "undecided":
    case "already_given":
      return 409;
    case "error":
    case "unavailable":
      return 500;
    default:
      return 403;
  }
}

/** The HTTP status of a refused file read. */
export function researchFileStatus(
  read: Extract<ResearchFileResult, { ok: false }>
): 400 | 403 | 404 | 413 | 415 | 500 {
  switch (read.status) {
    case "bad_path":
      return 400;
    case "outside_project":
    case "not_allowed":
    case "multiple_links":
      return 403;
    case "not_found":
      return 404;
    case "binary":
      return 415;
    case "problem":
      switch (read.problem?.kind) {
        case "too_large":
          return 413;
        case "unreadable":
          return 500;
        default:
          return 403; // a link or a thing that is not a regular file: refused, not followed or opened
      }
  }
}
