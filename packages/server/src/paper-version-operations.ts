/**
 * What the workbench answers about a Paper's Versions (sci-skills-alignment ticket 15; contracts「与 sci-skills 对齐」第四款) for the
 * page's routes: the listing, one Version (its files, its outline and the referee's classification parsed), the bytes of a
 * Version's PDF, and the findings of the bundled `paper.mjs lint-outline` and `check` on a Version. The reading is core's
 * (`research/versions.ts`) and READ ONLY; the two scripts only read (`SCI_SCRIPTS.paper`: `read` commands), and this file
 * writes nothing.
 *
 * Honesty rules (the same as the Paper graph's check): a script that did not run, was cut short or ended without a line this
 * page can read is never shown as a pass (`state` says which); the Project's path is taken out of the script's lines.
 */
import { lstatSync } from "node:fs";
import { join, sep } from "node:path";
import {
  PAPER_FINAL_DIR,
  type PaperVersionCheck,
  type PaperVersionRead,
  type PaperVersionRun,
  type PaperVersionsResult,
  validVersionName,
} from "@argelanderspace/contracts";
import { listVersions, readVersion, resolvePaperFolder } from "@argelanderspace/core";
import { type PaperOpDeps } from "./paper-operations.js";
import {
  canonicalScriptPath,
  runSciOperation,
  type SciRunResult,
} from "./sci-scripts.js";

export const versionList = (deps: PaperOpDeps, name: string): PaperVersionsResult =>
  listVersions(deps.projectRoot, name);
export const versionRead = (deps: PaperOpDeps, name: string, version: string): PaperVersionRead =>
  readVersion(deps.projectRoot, name, version);

const prefixesOf = (projectRoot: string): string[] => [
  ...new Set([`${projectRoot}${sep}`, `${canonicalScriptPath(projectRoot)}${sep}`]),
];

const cleanLines = (text: string, strip: readonly string[]): string[] =>
  text
    .split("\n")
    .map((line) => strip.reduce((acc, prefix) => acc.split(prefix).join(""), line).trimEnd())
    .filter((line) => line.trim() !== "");

/** Whether `path` is a regular file now (`lstat`; a link or anything else is not). */
const isRegularFile = (path: string): boolean => {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
};

/** One script's answer as a run: what the page may show of it and whether it may call it a pass. */
export function versionRun(
  command: PaperVersionRun["command"],
  ran: SciRunResult,
  strip: readonly string[]
): PaperVersionRun {
  if (!ran.ok && !("stdout" in ran))
    return {
      command,
      state: "not_run",
      lines: [],
      note: `the script did not run (${ran.status}): ${ran.detail}. This is not a pass.`,
    };
  const done = ran as Extract<SciRunResult, { stdout: string }>;
  const cut = done.stdoutTruncated || done.stderrTruncated;
  // a stream the runner cut ends in a line that may be half of one
  const whole = (text: string, truncated: boolean): string => {
    if (!truncated) return text;
    return text
      .split("\n")
      .filter((l) => l.trim() !== "")
      .slice(0, -1)
      .join("\n");
  };
  const errors = cleanLines(whole(done.stderr, done.stderrTruncated), strip);
  const outs = cleanLines(whole(done.stdout, done.stdoutTruncated), strip);
  if (done.status === "timeout" || done.status === "interrupted")
    return {
      command,
      state: "incomplete",
      lines: [...errors, ...outs],
      note: `the script ${done.status === "timeout" ? "timed out" : "was interrupted"}; what is listed is what it printed before that. This is not a pass.`,
    };
  if (cut)
    return {
      command,
      state: "incomplete",
      lines: [...errors, ...outs],
      note: "The script printed more than the runner keeps, so the list is NOT the whole result: it is at least what is shown (the last, cut line is dropped). This is not a pass.",
    };
  if (done.status === "ok")
    return {
      command,
      state: "ok",
      lines: outs,
      note: "The script ended without a finding.",
    };
  if (errors.some((l) => l.startsWith("error: ")))
    return {
      command,
      state: "findings",
      lines: errors,
      note: "The script's own lines; each is a problem it found (or why it could not read an input).",
    };
  return {
    command,
    state: "failed",
    lines: [...errors, ...outs],
    note: "The script ended with an error but printed no `error:` line this page can read. This is not a pass.",
  };
}

/**
 * `paper lint-outline vN/outline.md` (a version with an outline) and `paper check vN` (or `final`), run through the same runner
 * as `sci.run_script`. `final/` is only checked: its text is the author's, and no outline is linted there.
 */
export async function versionCheck(
  deps: PaperOpDeps,
  name: string,
  version: string,
  signal?: AbortSignal | undefined
): Promise<PaperVersionCheck> {
  if (!validVersionName(version))
    return { ok: false, status: "bad_version", detail: "not a Version name (v<N> or final)" };
  const folder = resolvePaperFolder(deps.projectRoot, name);
  if (!folder.ok)
    return {
      ok: false,
      status: folder.status,
      detail: folder.detail,
      ...(folder.problem ? { problem: folder.problem } : {}),
    };
  const dir = join(folder.dir, version);
  try {
    const stat = lstatSync(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory())
      return {
        ok: false,
        status: "problem",
        detail: `${version} is not a folder (${stat.isSymbolicLink() ? "a symbolic link" : "not a folder"}); it is not checked`,
        problem: { kind: stat.isSymbolicLink() ? "symbolic_link" : "not_regular_file" },
      };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? "UNKNOWN";
    return code === "ENOENT"
      ? { ok: false, status: "not_found", detail: "no such Version" }
      : {
          ok: false,
          status: "error",
          detail: `${version} cannot be looked at (${code}); it is not checked`,
        };
  }
  if (!deps.sci)
    return {
      ok: false,
      status: "unavailable",
      detail: "this host cannot run the research skills' scripts: the Version was not checked",
    };
  const strip = prefixesOf(deps.projectRoot);
  const runs: PaperVersionRun[] = [];
  if (version !== PAPER_FINAL_DIR) {
    const outline = join(dir, "outline.md");
    if (!isRegularFile(outline))
      runs.push({
        command: "lint-outline",
        state: "not_run",
        lines: [],
        note: "There is no outline.md (a regular file) in this Version, so there is nothing to lint. This is not a pass.",
      });
    else
      runs.push(
        versionRun(
          "lint-outline",
          await runSciOperation(
            deps.sci,
            "run_script",
            {
              script: "paper",
              command: "lint-outline",
              args: [outline, "--root", deps.projectRoot],
            },
            signal
          ),
          strip
        )
      );
  }
  runs.push(
    versionRun(
      "check",
      await runSciOperation(
        deps.sci,
        "run_script",
        { script: "paper", command: "check", args: [dir, "--root", deps.projectRoot] },
        signal
      ),
      strip
    )
  );
  return { ok: true, name, version, runs };
}
