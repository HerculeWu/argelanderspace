/**
 * Running a script of the bundled research skills (sci-skills-alignment ticket 03; ADR 0016; contracts「与 sci-skills 对齐」
 * 第七款: the entry only runs scripts inside the bundled copy and takes no path to a script).
 *
 * The script is NAMED by the caller (`library`, `proposal`, `progress`, `paper-argument`, `paper`; the table and its
 * commands are contracts' `SCI_SCRIPTS`), and runs as a child of this process with this process's Node
 * (`process.execPath`: the desktop package's Node is not on `PATH`, and the application never changes `PATH`), with the
 * Project folder as the working directory, no shell, a minimal environment, a time limit and a limit on what it may say
 * (infra `runBoundedProcess`). Before it starts, the files it is made of are compared with the SHA-256 that `PINNED.json`
 * of the bundled copy records: a copy somebody has edited is not run. Each call is told to the user-level log as one
 * event (script, command, how it ended, exit code, duration; never an argument, a path or an output).
 *
 * What is checked is what the script gets: a path argument with a `..` segment is refused (a link followed by `..` leads
 * the kernel elsewhere than the text says); any other is resolved to one absolute path with every symbolic link followed,
 * the location rules below are applied to THAT path, and that path, not the text given, is the argument the script
 * receives. (Names that are not paths, such as a card id, are passed as given. A script's output therefore shows absolute
 * paths, and the result keeps them.)
 *
 * Two kinds of rule follow. WRITING is a guarantee: three fixed places, no existing directory entry overwritten, the merge
 * atomic and under the workbench's lock. READING is a guard rail, not a security boundary: its point is that an agent
 * following the instructions does not use the program's internal JSON as a literature interface (contracts 第三款); it
 * does not stop a caller on this machine who goes around it on purpose (with no workbench the CLI's Project folder is its
 * cwd and its data directory is `--data-dir`, both the caller's choice, and the caller can read those files directly; the
 * Copilot's `read` tool is not limited to paths either). An option given twice is refused (the check and the script
 * would otherwise use different ones). Not covered either: a directory entry whose name is not UTF-8 is not recognised by
 * the walk, a hard link cannot be told from the path on the read side, the child's memory is unlimited (only its time is),
 * and the directories of a workbench are resolved once, when the runner is made.
 *
 * Where a script may read and write (nothing is rewritten except the output of `library merge`, below):
 * - READ: a path ARGUMENT, after symbolic links are resolved, lies in the Project folder but outside the data directory, or
 *   in `<dataDir>/argument-library/` (where the research skills read and write). The literature library's `library.json`,
 *   the IR under `output/` and the annotations are in the data directory and are refused as an argument (a guard rail, above). This is a
 *   rule about arguments: a path that a checked file names in its CONTENT is read by the script as it reads it (below);
 * - FOLDERS: an argument the script walks or reads by a fixed name is listed first (`readdir`/`lstat`, no file opened)
 *   and refused when a symbolic link is anywhere below it, up to `SCI_WALK_MAX_ENTRIES` entries and, for a folder read at
 *   will, `SCI_WALK_MAX_DEPTH` levels (a `proposals` folder: the two levels the scripts read). `paper-argument check` lists
 *   `<root>/proposals` only, so only that is walked of the root;
 * - WRITE, three places only, each decided from the argument by this module, not left to the script:
 *   `library merge` writes `<dataDir>/argument-library/library.json` and its link list lies in that folder; `progress init`
 *   and `proposal convert` run only on `<Project>/proposals/<name>/round-N.json` / `round-N.canvas` and make the file beside
 *   it. The file a script is about to make must not exist as ANY directory entry (a file, a directory, a symbolic link,
 *   even a dangling one, a hard-linked file): the scripts test with `existsSync`, which says "no" for a dangling link and
 *   then writes through it. Every folder on the way must still be where it is named (no link in `proposals/` or `<name>/`,
 *   none for `argument-library`);
 * - `library merge` is made atomic: the script is given a temporary file inside `argument-library/` as its output (a name
 *   beginning with a dot that no cite key folder, `watch.ts` or the store takes for anything), and only a script that ended
 *   with exit code 0 has the file renamed over `library.json`, which then keeps the permission bits of the file it
 *   replaces (a new one: the umask's); a failure, a timeout or a stop deletes it and leaves `library.json` as it was. The
 *   script's `wrote <path>` line names that temporary file; the result shows the line with `library.json`'s path instead.
 *   On a workbench the whole merge runs inside the argument library's lock (`libraryLock`, the one the page's writes
 *   take); a CLI command with no workbench has no other writer in the process, and a second process writing the same file
 *   is not supported (contracts 第一款: no cross-process writes of one object).
 *
 * What is NOT closed (docs/operation-catalog.md「限度」 says it too):
 * - what a checked file NAMES (a paper's figure and data files, `paper.md`'s library folder and its `writing/`, `labels/`,
 *   `meta.json` files; `--root`-relative) is read as the script reads it; `paper check` reads those as text and extracts
 *   only the numbers, `library check` / `paper-argument check` only test them for existence, `paper cites` reads
 *   `meta.json` files;
 * - `progress status` and `paper-argument judgements` print the Claim and Result text of the round files below a
 *   `proposals` folder, `paper cites` / `library check` / `paper-argument check` may echo a piece of a file in an error;
 *   those files are inside the checks above, but the check and the run are not one step;
 * - `library merge` reads the folders `papers[].dir` names (relative to the link list) and puts what it finds in
 *   `library.json`: those folders and their `argument.json` / `reading.json` are resolved before it runs and must lie in
 *   `argument-library/`; the link list is read before the run only when it is a regular file (never a FIFO or device); a
 *   figure file a card names is only tested for existence;
 * - a host killed or crashed leaves a `.library.json.*.tmp` and the script may run on by itself; an output cut in the
 *   middle of the temporary path keeps the cut piece unrewritten; macOS case-insensitive volumes and Windows paths are
 *   untested;
 * - the files are checked, then loaded by Node a moment later; somebody who can write the bundled copy in that moment can
 *   still win the race. `PINNED.json` sits in the same folder, so this check finds a copy that was edited or damaged, not
 *   one whose record was rewritten with it. Likewise the checks of a path and the start of the script are not one step.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  type Dir,
  fstatSync,
  lstatSync,
  opendirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  SCI_OUTPUT_MAX_BYTES,
  SCI_SCRIPTS,
  SCI_STDIN_MAX_BYTES,
  SCI_TIMEOUT_DEFAULT_SECONDS,
  SCI_TIMEOUT_MAX_SECONDS,
  type SciScriptName,
  sciCommandEffect,
} from "@argelanderspace/contracts";
import { ARGUMENT_LIBRARY_DIR, readRegularFile } from "@argelanderspace/core";
import {
  type ExternalObserver,
  type ExternalScriptStatus,
  reportScript,
  runBoundedProcess,
} from "@argelanderspace/infra";
import { AsyncLock } from "./lock.js";

/** What a run answers (contracts `SciRunResultSchema`). */
export type SciRunResult =
  | {
      ok: true;
      status: "ok";
      exitCode: 0;
      stdout: string;
      stderr: string;
      stdoutTruncated: boolean;
      stderrTruncated: boolean;
    }
  | {
      ok: false;
      status: "failed" | "timeout" | "interrupted";
      exitCode: number | null;
      timedOut: boolean;
      stdout: string;
      stderr: string;
      stdoutTruncated: boolean;
      stderrTruncated: boolean;
    }
  | {
      ok: false;
      status: "rejected" | "integrity_failed" | "unavailable" | "error";
      detail: string;
      files?: string[];
    };

export interface SciRunRequest {
  script: string;
  command: string;
  args?: string[] | undefined;
  stdin?: string | undefined;
  timeoutSeconds?: number | undefined;
}

/** `run_script` runs commands that only read; `run_script_write` the ones that write a file. */
export type SciRunKind = "run_script" | "run_script_write";

export interface SciScriptRunner {
  run(
    kind: SciRunKind,
    request: SciRunRequest,
    signal?: AbortSignal | undefined
  ): Promise<SciRunResult>;
}

export interface SciScriptRunnerOptions {
  /** The bundled research skills copy (infra `bundledResearchSkillsDir`); none: nothing can be run. */
  researchSkillsDir: string | null | undefined;
  /** The Project folder: the scripts' working directory, where relative paths start. */
  projectRoot: string;
  /** The data directory of this workbench or command. */
  dataDir: string;
  /** The lock of the argument library (the workbench's `argumentLibraryLock`); `library merge` runs inside it. */
  libraryLock?: AsyncLock | undefined;
  /** Told how every call ended (the user-level log); never an argument or an output. */
  observer?: ExternalObserver | undefined;
  /** Test seam: the entry limit of a folder walk (default `SCI_WALK_MAX_ENTRIES`) and an observer of each entry read. */
  walk?: { maxEntries?: number; onRead?: () => void };
  /** Test seam: the Node to run (default this process's). */
  nodePath?: string;
  /** Test seam: the environment the child's is taken from (default this process's). */
  env?: Readonly<Record<string, string | undefined>>;
}

// ---------------------------------------------------------------- what each command takes

export type ArgKind = "path" | "text" | "library_path" | "folder" | "proposals";
export interface CommandSpec {
  /**
   * The positional arguments in order. `path`: a file read (or a base); `folder`: a folder the script walks (or reads
   * files of by fixed names), walked here first; `proposals`: a `proposals` folder, walked to the depth the scripts read;
   * `library_path`: read, and only inside `argument-library/`; `text`: a name or an id, never a path.
   */
  positional: readonly ArgKind[];
  /** How many of them must be given (the rest are optional). */
  min: number;
  /** Further positional arguments after those, any number, all of this kind. */
  rest?: ArgKind;
  /** Options that take a path (`--root <dir>` is a base folder, any other a file); no other option is accepted. */
  options?: readonly string[];
  /**
   * Folders the script reads of its own accord from what it was given (a Paper folder is two levels above its outline, a
   * version folder's parent): walked like a `folder` argument. Gets the link-resolved positionals (a `text` one as given).
   */
  derived?: (positionals: readonly string[]) => string[];
  /**
   * `paper-argument check` lists `<root>/proposals` (`--root`, the Project folder when it is not given) whatever else it
   * is given: that folder is walked like a `proposals` argument.
   */
  rootProposals?: boolean;
  /**
   * The writing commands. `library_json`: positional `output` is the one file `<dataDir>/argument-library/library.json`
   * (replaced by a temporary file for the run), `list` the link list. `round`: positional 0 is a file `<name>` in
   * `<Project>/proposals/<name>/`, named like `input`, and the file the script makes beside it is `makes` of the match.
   */
  writes?:
    | { kind: "library_json"; list: number; output: number }
    | { kind: "round"; input: RegExp; makes: (match: RegExpMatchArray) => string };
}

/** The option that names a base folder, not a file. */
const ROOT_OPTION = "--root";

/**
 * Read off each script's own `run` (pinned commit `46f4b76`): `library.mjs check <paper dir>...`, `merge <link-list.json>
 * <library.json>`, `card|uses <library.json> <paper:card>`; `proposal.mjs check <round-N.json> <library.json>`, `convert
 * <round-N.canvas>` (writes `round-N.json` beside it); `progress.mjs fingerprint <round-N.json> <V<n>|C<n>>`, `init
 * <round-N.json>` (writes `round-N.progress.md` beside it), `align <round-N.json> <round-N.progress.md>`, `check
 * <round-N.progress.md>`, `status <proposals dir>`; `paper-argument.mjs judgements <proposals dir> [<name>...]
 * [--argument <argument.json>]`, `shape <library.json> [<argument.json>]`, `check <argument.json> [--library <library.json>]
 * [--root <dir>]`; `paper.mjs lint-outline <vN/outline.md> [--root]`, `check <vN or final dir> [--root]`, `cites
 * <papers/<paper>> [--root]`. A test (`sci-scripts.test.ts`) reads each command's usage line from the script itself and
 * compares it with this table, and the keys with contracts' `SCI_SCRIPTS` (the two tables stay two: this one is the
 * server's path rules, which would not belong in contracts).
 *
 * What each script lists or reads by a fixed name beyond its arguments (read from the pinned scripts, and why `derived`
 * and `rootProposals` are what they are): `library check` reads `<dir>/argument.json` and `reading.json` and tests figure
 * files for existence; `progress status` and `paper-argument judgements` list `<proposals>/<name>/` and read the round
 * files; `progress init` and `proposal convert` look at the siblings `round-K.*` of the file; `paper lint-outline`/`check`/
 * `cites` read `argument.json` and `paper.md` of the Paper folder, and `check` lists `<vN>/sections/`, reads `outline.md`,
 * `main.tex`, `refs.bib`; `paper-argument check` lists `<root>/proposals/`. What a Paper names INSIDE `paper.md` or
 * `argument.json` (its library folder, figure and data files, `--root`-relative) is read as the script reads it: no rule
 * of this table can know it, and the documentation says so.
 */
export const SCI_COMMAND_RULES: Record<string, Record<string, CommandSpec>> = {
  library: {
    check: { positional: [], min: 1, rest: "folder" },
    merge: {
      positional: ["library_path", "path"],
      min: 2,
      writes: { kind: "library_json", list: 0, output: 1 },
    },
    card: { positional: ["path", "text"], min: 2 },
    uses: { positional: ["path", "text"], min: 2 },
  },
  proposal: {
    check: { positional: ["path", "path"], min: 2 },
    convert: {
      positional: ["path"],
      min: 1,
      writes: {
        kind: "round",
        input: /^round-(\d+)\.canvas$/,
        makes: (m) => `round-${m[1]}.json`,
      },
    },
  },
  progress: {
    fingerprint: { positional: ["path", "text"], min: 2 },
    init: {
      positional: ["path"],
      min: 1,
      writes: {
        kind: "round",
        input: /^round-(\d+)\.json$/,
        makes: (m) => `round-${Number(m[1])}.progress.md`,
      },
    },
    align: { positional: ["path", "path"], min: 2 },
    check: { positional: ["path"], min: 1 },
    status: { positional: ["proposals"], min: 1 },
  },
  "paper-argument": {
    judgements: {
      positional: ["proposals"],
      min: 1,
      rest: "text",
      options: ["--argument"],
    },
    shape: { positional: ["path", "path"], min: 1 },
    check: {
      positional: ["path"],
      min: 1,
      options: ["--library", ROOT_OPTION],
      rootProposals: true,
    },
  },
  paper: {
    "lint-outline": {
      positional: ["path"],
      min: 1,
      options: [ROOT_OPTION],
      derived: (p) => [dirname(dirname(p[0] as string))],
    },
    check: {
      positional: ["path"],
      min: 1,
      options: [ROOT_OPTION],
      derived: (p) => [dirname(p[0] as string)],
    },
    cites: { positional: ["folder"], min: 1, options: [ROOT_OPTION] },
  },
};

// ---------------------------------------------------------------- paths

/**
 * `path` with the symbolic links of its longest existing part resolved (a path that does not exist yet keeps its tail,
 * below the real part). The input must carry no `..`: the caller refuses those first, because a link followed by `..`
 * leads the kernel somewhere other than the text says.
 */
function resolvedPath(path: string): string {
  const full = resolve(path);
  const tail: string[] = [];
  let current = full;
  for (;;) {
    try {
      const real = realpathSync.native(current);
      return tail.length === 0 ? real : join(real, ...tail.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) return full;
      tail.push(basename(current));
      current = parent;
    }
  }
}

/**
 * The path the runner hands a script for an absolute path argument: the one a script's own lines name it by. A caller
 * that reads those lines (the argument check strips the folder from them, and recognizes which lines are about it) must
 * use this and not the path it passed in, which differs as soon as a link lies on the way (a Project folder entered
 * through a symbolic link).
 */
export function canonicalScriptPath(path: string): string {
  return resolvedPath(path);
}

function within(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** The most bytes of a link list read before the run to find the folders it names. */
const LINK_LIST_MAX_BYTES = 4 * 1024 * 1024;
/**
 * The walk of a folder a script is given (below it: any symbolic link refuses the call): at most this many entries in all,
 * and for a folder whose content a script reads at will, at most this many levels (the entries of the folder itself are
 * level 1). Past either the call is refused and says so. A `proposals` folder is walked to the two levels the scripts read
 * (`<name>/<file>`) and nothing deeper is looked at.
 */
export const SCI_WALK_MAX_ENTRIES = 5000;
export const SCI_WALK_MAX_DEPTH = 3;
export const SCI_PROPOSALS_WALK_DEPTH = 2;

/** A temporary output of `library merge`: a dot name, so no cite key's folder, no watch and no store reads it. */
const MERGE_TEMP_PREFIX = ".library.json.";

/** What a prepared call has: the arguments the script gets, and how a merge is finished. */
interface Plan {
  args: string[];
  merge?: { directory: string; final: string; temporary: string };
}

type Resolved = { path: string } | { problem: string };

/** The entry names of a folder, read one at a time (an early stop closes the handle); a folder that cannot be opened has none. */
function* entryNames(dir: string, onRead?: () => void): Generator<string> {
  let handle: Dir;
  try {
    handle = opendirSync(dir);
  } catch {
    return; // missing, not a folder or unreadable: the script says so
  }
  try {
    for (;;) {
      let entry: ReturnType<Dir["readSync"]>;
      try {
        entry = handle.readSync();
      } catch {
        return;
      }
      if (entry === null) return;
      onRead?.();
      yield entry.name;
    }
  } finally {
    try {
      handle.closeSync();
    } catch {
      // already closed
    }
  }
}

/** The limits of a walk: the entry count is a test seam (`SciScriptRunnerOptions.walk`); `onRead` observes each entry read. */
interface WalkLimits {
  maxEntries: number;
  onRead?: (() => void) | undefined;
}

/**
 * A reason a folder may not be given to a script, or null: a symbolic link anywhere below it (to the depth given), more
 * entries than the limit, and, with `strict`, a directory nested past the depth that still holds something. Looks at
 * names and `lstat` only; no file is opened. Entries are read one by one and the walk stops, refusing, at the entry that
 * passes the limit (the inner folders `strict` looks into count too), so a huge folder is not listed whole first.
 */
function walkProblem(
  label: string,
  folder: string,
  depth: number,
  strict: boolean,
  limits: WalkLimits
): string | null {
  let seen = 0;
  const tooMany = () =>
    `${label} holds too many entries (more than ${limits.maxEntries}) to be checked`;
  const visit = (dir: string, level: number): string | null => {
    for (const name of entryNames(dir, limits.onRead)) {
      if (++seen > limits.maxEntries) return tooMany();
      const full = join(dir, name);
      let stat: ReturnType<typeof lstatSync>;
      try {
        stat = lstatSync(full);
      } catch {
        continue; // gone meanwhile
      }
      if (stat.isSymbolicLink())
        return `${label} holds a symbolic link (${relative(folder, full)}): a script is not run on a folder with links in it`;
      if (!stat.isDirectory()) continue;
      if (level < depth) {
        const problem = visit(full, level + 1);
        if (problem) return problem;
      } else if (strict) {
        for (const _inner of entryNames(full, limits.onRead)) {
          if (++seen > limits.maxEntries) return tooMany();
          return `${label} is nested deeper than ${depth} levels (${relative(folder, full)}), more than is checked`;
        }
      }
    }
    return null;
  };
  return visit(folder, 1);
}

/** Where a command may read, and the few places it may write. */
class Areas {
  private readonly project: string;
  private readonly data: string;
  private readonly dataGiven: string;
  private readonly library: string;
  private readonly cwd: string;
  readonly limits: WalkLimits;
  constructor(projectRoot: string, dataDir: string, limits: WalkLimits) {
    this.limits = limits;
    this.cwd = resolve(projectRoot);
    this.project = resolvedPath(projectRoot);
    this.data = resolvedPath(dataDir);
    this.dataGiven = resolve(dataDir);
    this.library = resolvedPath(join(dataDir, ARGUMENT_LIBRARY_DIR));
  }

  /**
   * The path an argument stands for, as ONE absolute path with every symbolic link resolved (the Project folder is where
   * a relative one starts). This is what is checked and also what the script is given, so the kernel reads exactly the
   * file the check looked at. An argument with a `..` segment is refused outright: a link followed by `..` goes back up
   * from where the link points, which no textual resolution can tell.
   */
  canonical(argument: string): Resolved {
    if (argument === "") return { problem: "an empty path is not a path" };
    if (argument.includes("\0")) return { problem: "a path may not contain a NUL character" };
    if (argument.split(/[\\/]/).includes(".."))
      return {
        problem: `${JSON.stringify(argument)} has a ".." segment: name the path without one (a link followed by ".." leads elsewhere than the text says)`,
      };
    return { path: canonicalScriptPath(resolve(this.cwd, argument)) };
  }

  /**
   * A reason a path may not be read, or null: in `argument-library/`, or in the Project folder and not in the data
   * directory (which holds the literature library's own data). `target` is already link-resolved.
   */
  readProblem(argument: string, target: string): string | null {
    if (within(this.library, target)) return null;
    if (within(this.project, target) && !within(this.data, target)) return null;
    return `${JSON.stringify(argument)} lies outside what a script may read: the Project folder (not the data directory) and ${ARGUMENT_LIBRARY_DIR}/ of the data directory`;
  }
  /** A reason a path may not be read as an argument-library file (the link list of a merge), or null. */
  libraryReadProblem(argument: string, target: string): string | null {
    return within(this.library, target)
      ? null
      : `${JSON.stringify(argument)} must lie in the ${ARGUMENT_LIBRARY_DIR} folder of the data directory`;
  }
  /** Whether `argument-library/` is itself where the data directory says (not a link to elsewhere). */
  private libraryIsPlain(): boolean {
    return this.library === join(this.data, ARGUMENT_LIBRARY_DIR);
  }
  /** The Project folder, link-resolved: where `--root` points when it is not given (the scripts' working directory). */
  projectFolder(): string {
    return this.project;
  }

  /** `<root>/proposals`, when the root has one: not a link, and walked like a `proposals` argument. */
  rootProposalsProblem(argument: string, root: string): string | null {
    const folder = join(root, "proposals");
    let stat: ReturnType<typeof lstatSync>;
    try {
      stat = lstatSync(folder);
    } catch {
      return null; // none: nothing is listed
    }
    if (stat.isSymbolicLink())
      return `${JSON.stringify(argument)}: its proposals folder is a symbolic link, which a script is not run on`;
    return walkProblem(
      `${JSON.stringify(argument)}'s proposals folder`,
      folder,
      SCI_PROPOSALS_WALK_DEPTH,
      false,
      this.limits
    );
  }

  /** `library merge`: the output is exactly `library.json` there, the link list and the folders it names lie there too. */
  mergePlan(args: readonly string[], list: number, output: number): Plan | string {
    const target = args[output] as string;
    const given = this.canonical(target);
    if ("problem" in given) return given.problem;
    const wanted = join(this.library, "library.json");
    if (given.path !== wanted)
      return `library merge writes only ${join(this.dataGiven, ARGUMENT_LIBRARY_DIR, "library.json")}: ${JSON.stringify(target)} is not that file (a link in its place is not followed)`;
    if (!this.libraryIsPlain())
      return `the ${ARGUMENT_LIBRARY_DIR} folder of the data directory is a link, so nothing is written there`;
    const folder = this.library;
    let directory: string;
    try {
      directory = realpathSync.native(folder);
    } catch {
      return `the ${ARGUMENT_LIBRARY_DIR} folder of the data directory does not exist, so there is no link list to merge`;
    }
    if (directory !== folder) return `the ${ARGUMENT_LIBRARY_DIR} folder is a link`;
    // the list was link-resolved and checked to lie here; it is the very path the script is given (args[list])
    const folders = this.mergeFolderProblem(args[list] as string);
    if (folders) return folders;
    const final = join(folder, "library.json");
    const existing = entryProblem(final, "regular_file_ok");
    if (existing) return `${final}: ${existing}`;
    const temporary = join(folder, `${MERGE_TEMP_PREFIX}${randomBytes(8).toString("hex")}.tmp`);
    const next = [...args];
    next[output] = temporary;
    return { args: next, merge: { directory: folder, final, temporary } };
  }

  /**
   * The folders a link list names (`papers[].dir`, relative to the list) and the two files in them, or a problem. The list
   * is read only when it is a regular file (a FIFO or a device is never opened: that would block this process), and it is
   * the same path, link-resolved, that the script is given.
   */
  private mergeFolderProblem(listPath: string): string | null {
    let text: string;
    try {
      const before = statSync(listPath);
      if (!before.isFile())
        return `${listPath} is not a regular file, so it is not read as a link list`;
      if (before.size > LINK_LIST_MAX_BYTES) return `${listPath} is too large to be a link list`;
      // not blocking even if it was swapped for a pipe since the stat; then the handle says what it really is
      const handle = openSync(listPath, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
      try {
        const opened = fstatSync(handle);
        if (!opened.isFile())
          return `${listPath} is not a regular file, so it is not read as a link list`;
        if (opened.size > LINK_LIST_MAX_BYTES) return `${listPath} is too large to be a link list`;
        text = readFileSync(handle, "utf8");
      } finally {
        closeSync(handle);
      }
    } catch {
      return null; // missing or unreadable: the script says why
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return null; // not JSON: the script says why
    }
    const papers = (parsed as { papers?: unknown } | null)?.papers;
    if (!Array.isArray(papers)) return null;
    for (const paper of papers) {
      const dir = (paper as { dir?: unknown } | null)?.dir;
      if (typeof dir !== "string" || dir === "") continue;
      // the script resolves `dir` against the list's folder with `path.resolve` (`..` collapsed in the text), which is
      // the same string resolved here; each of the three is then link-resolved and must lie in the argument library
      const folder = resolve(dirname(listPath), dir);
      for (const named of [folder, join(folder, "argument.json"), join(folder, "reading.json")])
        if (!within(this.library, resolvedPath(named)))
          return `the link list names the folder ${JSON.stringify(dir)}, which (with its argument.json and reading.json) must lie in ${ARGUMENT_LIBRARY_DIR}/ after links are resolved`;
    }
    return null;
  }

  /**
   * `progress init` / `proposal convert`: the link-resolved file is exactly `<Project>/proposals/<name>/round-N.*`, the
   * file made beside it is new, and the folder holds no link.
   */
  roundProblem(
    argument: string,
    target: string,
    input: RegExp,
    makes: (m: RegExpMatchArray) => string
  ): string | null {
    const rel = relative(this.project, target);
    const split =
      rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)
        ? []
        : rel.split(sep);
    if (split.length !== 3 || split[0] !== "proposals")
      return `${JSON.stringify(argument)} must be a file directly in proposals/<name>/ of the Project folder (proposals/<name>/round-N.…), as a link-resolved path`;
    const [, name, file] = split as [string, string, string];
    const matched = file.match(input);
    if (!matched) return `${JSON.stringify(file)} is not named like ${input.source}`;
    const folder = join(this.project, "proposals", name);
    let stat: ReturnType<typeof lstatSync>;
    try {
      stat = lstatSync(folder);
    } catch {
      return `proposals/${name}/ does not exist`;
    }
    if (!stat.isDirectory())
      return `proposals/${name}/ is not a folder: nothing is written through a link`;
    const problem = entryProblem(join(folder, makes(matched)), "absent");
    if (problem) return `proposals/${name}/${makes(matched)}: ${problem}`;
    return walkProblem(`proposals/${name}/`, folder, SCI_PROPOSALS_WALK_DEPTH, false, this.limits);
  }
}

/**
 * Why a directory entry may not be where a script is about to write, or null. `absent`: nothing may be there, under any
 * kind (a file, a folder, a link even when it dangles). `regular_file_ok`: a file that is replaced by a rename may be
 * there, but a link, a folder or a file with another hard link may not.
 */
function entryProblem(path: string, mode: "absent" | "regular_file_ok"): string | null {
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(path);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? null : "cannot be examined";
  }
  if (mode === "absent")
    return stat.isSymbolicLink()
      ? "already exists as a symbolic link (a script writes through one): nothing is written"
      : "already exists: a script writes a new file only";
  if (stat.isSymbolicLink()) return "is a symbolic link: nothing is written through one";
  if (!stat.isFile()) return "is not a regular file";
  if (stat.nlink > 1) return "has another hard link: it is not replaced";
  return null;
}

/**
 * Why the arguments are not acceptable for this command, or the arguments to run with: each path argument is replaced by
 * the link-resolved absolute path that was checked, so the script reads what the check saw.
 */
function plan(spec: CommandSpec, args: readonly string[], areas: Areas): Plan | string {
  type Slot = { at: number; kind: ArgKind | "option" | "root" | "output" };
  const out: string[] = [];
  const slots: Slot[] = [];
  const positionals: number[] = []; // index into `out` of each positional argument
  const options = new Set(spec.options ?? []);
  const seenOptions = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === "--" || (arg.startsWith("-") && arg.length > 1)) {
      if (!options.has(arg)) return `${JSON.stringify(arg)} is not an option this command takes`;
      if (seenOptions.has(arg))
        return `${arg} is given twice: the check and the script would not read the same one`;
      seenOptions.add(arg);
      const value = args[i + 1];
      if (value === undefined) return `${arg} needs a path`;
      out.push(arg);
      slots.push({ at: out.length, kind: arg === ROOT_OPTION ? "root" : "option" });
      out.push(value);
      i++;
    } else {
      positionals.push(out.length);
      out.push(arg);
    }
  }
  if (positionals.length < spec.min)
    return `this command takes at least ${spec.min} argument${spec.min === 1 ? "" : "s"} besides options (got ${positionals.length})`;
  if (!spec.rest && positionals.length > spec.positional.length)
    return `this command takes at most ${spec.positional.length} argument${spec.positional.length === 1 ? "" : "s"} besides options (got ${positionals.length})`;
  const writes = spec.writes;
  for (const [index, at] of positionals.entries()) {
    const kind = spec.positional[index] ?? spec.rest;
    if (writes?.kind === "library_json" && index === writes.output)
      slots.push({ at, kind: "output" });
    else if (kind !== undefined && kind !== "text") slots.push({ at, kind });
  }
  const given = [...out]; // as written, for messages
  let rootPath: string | null = null;
  const rootAt = slots.find((slot) => slot.kind === "root")?.at;
  for (const slot of slots) {
    if (slot.kind === "output") continue; // decided by the merge plan
    const argument = given[slot.at] as string;
    const resolved = areas.canonical(argument);
    if ("problem" in resolved) return resolved.problem;
    const path = resolved.path;
    const problem =
      slot.kind === "library_path"
        ? areas.libraryReadProblem(argument, path)
        : areas.readProblem(argument, path);
    if (problem) return problem;
    out[slot.at] = path;
    if (slot.kind === "folder") {
      const walked = walkProblem(
        JSON.stringify(argument),
        path,
        SCI_WALK_MAX_DEPTH,
        true,
        areas.limits
      );
      if (walked) return walked;
    } else if (slot.kind === "proposals") {
      const walked = walkProblem(
        JSON.stringify(argument),
        path,
        SCI_PROPOSALS_WALK_DEPTH,
        false,
        areas.limits
      );
      if (walked) return walked;
    }
    if (slot.at === rootAt) rootPath = path;
  }
  if (spec.rootProposals) {
    const root = rootPath ?? areas.projectFolder();
    const problem = areas.rootProposalsProblem(
      rootAt === undefined ? "." : (given[rootAt] as string),
      root
    );
    if (problem) return problem;
  }
  if (spec.derived) {
    const resolvedPositionals = positionals.map((at) => out[at] as string);
    for (const folder of spec.derived(resolvedPositionals)) {
      const label = JSON.stringify(given[positionals[0] as number]);
      const problem =
        areas.readProblem(given[positionals[0] as number] as string, folder) ??
        walkProblem(`the Paper folder of ${label}`, folder, SCI_WALK_MAX_DEPTH, true, areas.limits);
      if (problem) return problem;
    }
  }
  if (writes?.kind === "round") {
    const at = positionals[0] as number;
    const problem = areas.roundProblem(
      given[at] as string,
      out[at] as string,
      writes.input,
      writes.makes
    );
    return problem ?? { args: out };
  }
  if (writes?.kind === "library_json") {
    // options never occur for merge (it takes none), so positional indexes are argument indexes
    return areas.mergePlan(out, writes.list, writes.output);
  }
  return { args: out };
}

// ---------------------------------------------------------------- the pinned files

/** One file of the bundled copy that is not what `PINNED.json` records, and in which way. */
export interface PinnedFileProblem {
  file: string;
  /** `unreadable`: a system error other than "absent" (an errno-style `detail`); `too_big`: over the size limit asked for. */
  kind: "not_listed" | "missing" | "differs" | "unreadable" | "too_big";
  detail?: string;
}

/**
 * The files of `files` (relative to the bundled copy) with their bytes and what is not as `PINNED.json` records; or why the
 * record cannot be read (`code` is the errno-style class of a system error, absent when the record is simply not there or
 * not JSON). The bytes are the ones that were compared: one read, so a caller that uses them is not racing a second one.
 * Only regular files are read (a pipe swapped in for a file is refused, never waited on) and, with `maxBytes`, none
 * larger. `PINNED.json` sits in the same folder as the files it checks: this finds a copy that was edited or damaged,
 * not one whose record was rewritten with it (an integrity check against accident, not a security boundary).
 */
export function readPinned(
  root: string,
  files: readonly string[],
  maxBytes?: number
):
  | { unreadable: string; code?: string }
  | { problems: PinnedFileProblem[]; bytes: Map<string, Buffer> } {
  let record: { files?: { path: string; sha256: string; bytes: number }[] };
  try {
    const raw = readRegularFile(join(root, "PINNED.json"), 4 * 1024 * 1024);
    if (raw === null) throw Object.assign(new Error("absent"), { code: "ENOENT" });
    record = JSON.parse(raw.toString("utf8"));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return {
      unreadable: "PINNED.json of the bundled research skills is missing or not readable",
      ...(typeof code === "string" && code !== "ENOENT" ? { code } : {}),
    };
  }
  if (!Array.isArray(record.files)) return { unreadable: "PINNED.json lists no files" };
  const listed = new Map(record.files.map((entry) => [entry.path, entry]));
  const problems: PinnedFileProblem[] = [];
  const bytes = new Map<string, Buffer>();
  for (const file of files) {
    const entry = listed.get(file);
    if (!entry) {
      problems.push({ file, kind: "not_listed" });
      continue;
    }
    let content: Buffer | null;
    try {
      content = readRegularFile(join(root, file), maxBytes);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "EIO";
      problems.push({ file, kind: code === "ETOOBIG" ? "too_big" : "unreadable", detail: code });
      continue;
    }
    if (content === null) {
      problems.push({ file, kind: "missing" });
      continue;
    }
    if (
      content.length !== entry.bytes ||
      createHash("sha256").update(content).digest("hex") !== entry.sha256
    ) {
      problems.push({ file, kind: "differs" });
      continue;
    }
    bytes.set(file, content);
  }
  return { problems, bytes };
}

/** The files of `files` (relative to the bundled copy) that are not what `PINNED.json` records; or why it cannot be told. */
export function pinnedProblems(
  root: string,
  files: readonly string[]
): { problems: string[] } | { unreadable: string } {
  const read = readPinned(root, files);
  if ("unreadable" in read) return { unreadable: read.unreadable };
  return {
    problems: read.problems.map((problem) =>
      problem.kind === "not_listed"
        ? `${problem.file}: not in PINNED.json`
        : problem.kind === "missing"
          ? `${problem.file}: missing`
          : problem.kind === "differs"
            ? `${problem.file}: differs from the pinned copy`
            : `${problem.file}: cannot be read (${problem.detail ?? problem.kind})`
    ),
  };
}

// ---------------------------------------------------------------- the child

/** What the child is given of this process's environment: enough for Node to start, nothing that is a credential. */
const ENV_KEPT = [
  "PATH",
  "Path",
  "SystemRoot",
  "SYSTEMROOT",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TZ",
];

function childEnv(source: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of ENV_KEPT) {
    const value = source[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

/** A kept part of a stream as text; when it was cut, a character the cut split is not shown half. */
function text(bytes: Buffer, cut: boolean): string {
  const whole = bytes.toString("utf8");
  return cut && whole.endsWith("�") ? whole.slice(0, -1) : whole;
}

// ---------------------------------------------------------------- the runner

const reject = (detail: string): SciRunResult => ({ ok: false, status: "rejected", detail });

/** How a result is told to the log. */
function statusOf(result: SciRunResult): ExternalScriptStatus {
  return result.status === "error" ? "not_started" : result.status;
}

/** Delete a temporary output that may or may not be there. */
function removeQuietly(path: string): void {
  try {
    rmSync(path, { force: true });
  } catch {
    // nothing more to do about it
  }
}

export function createSciScriptRunner(options: SciScriptRunnerOptions): SciScriptRunner {
  const areas = new Areas(options.projectRoot, options.dataDir, {
    maxEntries: options.walk?.maxEntries ?? SCI_WALK_MAX_ENTRIES,
    onRead: options.walk?.onRead,
  });
  const lock = options.libraryLock ?? new AsyncLock();

  /** The child, after every check: runs it, and says how it ended. */
  async function execute(
    script: SciScriptName,
    command: string,
    args: readonly string[],
    request: SciRunRequest,
    seconds: number,
    root: string,
    signal: AbortSignal | undefined,
    rewrite?: (text: string) => string
  ): Promise<SciRunResult> {
    const outcome = await runBoundedProcess({
      command: options.nodePath ?? process.execPath,
      args: [join(root, SCI_SCRIPTS[script].file), command, ...args],
      cwd: resolve(options.projectRoot),
      env: childEnv(options.env ?? process.env),
      stdin: request.stdin,
      timeoutMs: seconds * 1000,
      maxOutputBytes: SCI_OUTPUT_MAX_BYTES,
      signal,
    });
    if ("spawnError" in outcome)
      return {
        ok: false,
        status: "error",
        detail: `the script could not be started: ${outcome.spawnError}`,
      };
    const show = (bytes: Buffer, cut: boolean) => {
      const shown = text(bytes, cut);
      return rewrite ? rewrite(shown) : shown;
    };
    const streams = {
      stdout: show(outcome.stdout, outcome.stdoutTruncated),
      stderr: show(outcome.stderr, outcome.stderrTruncated),
      stdoutTruncated: outcome.stdoutTruncated,
      stderrTruncated: outcome.stderrTruncated,
    };
    if (outcome.timedOut || outcome.interrupted)
      return {
        ok: false,
        status: outcome.timedOut ? "timeout" : "interrupted",
        exitCode: null,
        timedOut: outcome.timedOut,
        ...streams,
      };
    if (outcome.exitCode === 0) return { ok: true, status: "ok", exitCode: 0, ...streams };
    return { ok: false, status: "failed", exitCode: outcome.exitCode, timedOut: false, ...streams };
  }

  /** `library merge`: the script writes a temporary file in `argument-library/`; a success renames it over `library.json`. */
  function merge(
    merging: NonNullable<Plan["merge"]>,
    args: readonly string[],
    request: SciRunRequest,
    seconds: number,
    root: string,
    signal: AbortSignal | undefined
  ): Promise<SciRunResult> {
    const { directory, final, temporary } = merging;
    return lock.run(async () => {
      // `library.json` may have changed since the plan was made (inside the lock nobody else of this workbench writes)
      const existing = entryProblem(final, "regular_file_ok");
      if (existing) return reject(`${final}: ${existing}`);
      try {
        if (resolvedPath(directory) !== directory)
          return reject("the argument-library folder is a link");
        // the name is taken now (exclusive), so the script writes into a file this call made
        closeSync(openSync(temporary, "wx", 0o600));
      } catch {
        return {
          ok: false,
          status: "error",
          detail: "a temporary file for the merge could not be made in the argument-library folder",
        } as const;
      }
      let result: SciRunResult;
      try {
        // the script prints `wrote <the path it was given>`: show the file it is for
        result = await execute("library", "merge", args, request, seconds, root, signal, (shown) =>
          shown.split(temporary).join(final)
        );
        if (result.ok) {
          try {
            const made = lstatSync(temporary);
            if (!made.isFile() || made.size === 0) throw new Error("no output");
            const again = entryProblem(final, "regular_file_ok");
            if (again) throw new Error(again);
            // the new file carries the permission bits of the one it replaces; with none, a regular file's (the umask's)
            let bits = 0o666 & ~process.umask();
            try {
              bits = lstatSync(final).mode & 0o777;
            } catch {
              // no library.json yet
            }
            chmodSync(temporary, bits);
            renameSync(temporary, final);
          } catch {
            result = {
              ok: false,
              status: "error",
              detail: "the merged library could not be put in place; library.json is as it was",
            };
          }
        }
      } finally {
        removeQuietly(temporary);
      }
      return result;
    });
  }

  async function run(
    kind: SciRunKind,
    request: SciRunRequest,
    signal: AbortSignal | undefined
  ): Promise<SciRunResult> {
    const { script, command } = request;
    const args = request.args ?? [];
    const effect = sciCommandEffect(script, command);
    if (effect === null)
      return reject(
        `${JSON.stringify(script)} ${JSON.stringify(command)} is not a script command this entry runs`
      );
    const wanted = kind === "run_script" ? "read" : "write";
    if (effect !== wanted)
      return reject(
        effect === "write"
          ? `${script} ${command} writes a file: run it with run_script_write`
          : `${script} ${command} only reads: run it with run_script`
      );
    const spec = SCI_COMMAND_RULES[script]?.[command];
    if (!spec) return reject(`${script} ${command} has no argument rules in this build`);
    const seconds = request.timeoutSeconds ?? SCI_TIMEOUT_DEFAULT_SECONDS;
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > SCI_TIMEOUT_MAX_SECONDS)
      return reject(`timeoutSeconds must be a whole number from 1 to ${SCI_TIMEOUT_MAX_SECONDS}`);
    if (request.stdin !== undefined && Buffer.byteLength(request.stdin) > SCI_STDIN_MAX_BYTES)
      return reject(`standard input is at most ${SCI_STDIN_MAX_BYTES} bytes (UTF-8)`);
    const root = options.researchSkillsDir;
    if (!root)
      return {
        ok: false,
        status: "unavailable",
        detail: "this program has no bundled research skills, so there is no script to run",
      };
    // `--help` alone is the usage line of the script: nothing to check
    const help = args.length === 1 && (args[0] === "--help" || args[0] === "-h");
    const planned = help ? { args: [...args] } : plan(spec, args, areas);
    if (typeof planned === "string") return reject(planned);
    const entry = SCI_SCRIPTS[script as SciScriptName];
    const pinned = pinnedProblems(root, entry.loads);
    if ("unreadable" in pinned)
      return { ok: false, status: "integrity_failed", detail: pinned.unreadable };
    if (pinned.problems.length > 0)
      return {
        ok: false,
        status: "integrity_failed",
        detail: `the bundled research skills are not the pinned copy; ${script} was not run`,
        files: pinned.problems,
      };
    if (planned.merge) return merge(planned.merge, planned.args, request, seconds, root, signal);
    return execute(script as SciScriptName, command, planned.args, request, seconds, root, signal);
  }

  return {
    async run(kind, request, signal) {
      const started = performance.now();
      const result = await run(kind, request, signal);
      reportScript(options.observer, {
        script: String(request.script),
        command: String(request.command),
        status: statusOf(result),
        exitCode: "exitCode" in result ? result.exitCode : null,
        durationMs: performance.now() - started,
      });
      return result;
    },
  };
}

/** The shared execution of the two cataloged operations (the catalog handler and the Copilot tool both call it). */
export function runSciOperation(
  runner: SciScriptRunner | undefined,
  kind: SciRunKind,
  request: SciRunRequest,
  signal?: AbortSignal | undefined
): Promise<SciRunResult> {
  if (!runner)
    return Promise.resolve({
      ok: false,
      status: "unavailable",
      detail: "this host cannot run the research skills' scripts",
    });
  return runner.run(kind, request, signal);
}
