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
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type CheckRun,
  PROPOSALS_DIR,
  type RoundChecksResult,
  schemaProblemLines,
} from "@argelanderspace/contracts";
import {
  argumentLibraryDir,
  LIBRARY_FILE,
  listProposals,
  type RoundValidator,
  readProjectText,
  readRound,
  validProposalName,
} from "@argelanderspace/core";
import type { ProtectedRoutes } from "./protected-app.js";
import {
  pinnedProblems,
  runSciOperation,
  type SciRunResult,
  type SciScriptRunner,
} from "./sci-scripts.js";

const SCHEMA_FILE = "skills/research-proposal/schema/proposal.schema.json";

export interface ResearchRouteDeps {
  projectRoot: string;
  dataDir: string;
  /** The bundled research skills copy; none: rounds cannot be validated and the checks are not run. */
  researchSkillsDir: string | null | undefined;
  sci: SciScriptRunner | undefined;
}

/**
 * The validator of one read: the schema is taken from the bundled copy once, after its bytes are compared with
 * `PINNED.json`. `null` (no check possible) when there is no copy, it is not the pinned one or the file is unreadable.
 */
export function proposalValidator(researchSkillsDir: string | null | undefined): RoundValidator {
  let schema: unknown;
  let usable = false;
  if (researchSkillsDir) {
    const pinned = pinnedProblems(researchSkillsDir, [SCHEMA_FILE]);
    if (!("unreadable" in pinned) && pinned.problems.length === 0) {
      try {
        schema = JSON.parse(readFileSync(join(researchSkillsDir, SCHEMA_FILE), "utf8"));
        usable = true;
      } catch {
        usable = false;
      }
    }
  }
  return (value) => (usable ? schemaProblemLines(schema, value) : null);
}

const lines = (text: string, strip: string): string[] =>
  text
    .split("\n")
    .map((line) => line.split(strip).join("").trimEnd())
    .filter((line) => line.trim() !== "");

function notRun(reason: string): CheckRun {
  return { state: "not_run", lines: [], warnings: [], reason };
}

/** What a script run says, as the page shows it. `align`'s own output is `aligned` or the differences. */
function toCheckRun(result: SciRunResult, strip: string, aligned = false): CheckRun {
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
  if (!result.ok) return { state: "findings", lines: [...stderr, ...rest], warnings };
  if (aligned) {
    return rest.length === 1 && rest[0] === "aligned"
      ? { state: "ok", lines: rest, warnings }
      : { state: "findings", lines: rest, warnings };
  }
  return { state: "ok", lines: rest, warnings };
}

const present = (path: string): "yes" | "no" | "unusable" => {
  try {
    const stat = lstatSync(path);
    return stat.isFile() ? "yes" : "unusable";
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? "no" : "unusable";
  }
};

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
    const round = join(folder, `round-${n}.json`);
    const record = join(folder, `round-${n}.progress.md`);
    const library = join(argumentLibraryDir(deps.dataDir), LIBRARY_FILE);
    const strip = `${deps.projectRoot}/`;
    const run = async (script: string, command: string, args: string[]): Promise<SciRunResult> =>
      runSciOperation(deps.sci, "run_script", { script, command, args }, c.req.raw.signal);
    const haveRound = present(round);
    const haveRecord = present(record);
    const haveLibrary = present(library);
    const proposal: CheckRun =
      haveRound !== "yes"
        ? notRun(
            haveRound === "no" ? "there is no round file" : "the round file is not a regular file"
          )
        : haveLibrary !== "yes"
          ? notRun(
              "there is no library.json in the argument library: build the argument library first (proposal check reads the library's cards)"
            )
          : toCheckRun(await run("proposal", "check", [round, library]), strip);
    const recordRun: CheckRun =
      haveRecord !== "yes"
        ? notRun(
            haveRecord === "no" ? "there is no progress record" : "the record is not a regular file"
          )
        : toCheckRun(await run("progress", "check", [record]), strip);
    const align: CheckRun =
      haveRound !== "yes" || haveRecord !== "yes"
        ? notRun("it needs both the round file and its progress record")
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

  app.get("/api/research/file", (c) => {
    c.header("Cache-Control", "no-store");
    const read = readProjectText(deps.projectRoot, c.req.query("path") ?? "", [deps.dataDir]);
    if (read.ok) return c.json(read);
    return c.json(read, read.status === "not_found" ? 404 : read.status === "problem" ? 422 : 400);
  });
}
