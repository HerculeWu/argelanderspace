/**
 * The scripts of the bundled research skills (the pinned sci-skills copy, sci-skills-alignment ticket 03) that the
 * workbench may run, as one fixed table: the names a caller may give, the commands of each, which commands write a file,
 * where the script is in the copy and which files it loads (so they can be checked against `PINNED.json` before it runs).
 *
 * Nothing here is configurable and no path comes from a caller. `find-papers`' `ads.mjs` is NOT in the table: it reads the
 * ADS token from `~/.ads/dev_key`, which contracts「凭据存储的范围」says the workbench no longer honours; searching ADS is
 * the `discovery search-ads` operation. The commands are read from each script's own CLI entry (`run`): a command the
 * script does not have is not here, and a script that gains one in a later pinned commit is not opened to it until this
 * table (and its test, `sci-scripts.test.ts`) say so.
 */

/** The paths, relative to the root of the bundled copy, of the files the scripts are made of. */
const FILE = {
  library: "skills/build-argument-library/scripts/library.mjs",
  jsonSchema: "skills/build-paper-argument/scripts/json-schema.mjs",
  argumentSchema: "skills/build-paper-argument/schema/argument.schema.json",
  paperArgument: "skills/build-paper-argument/scripts/paper-argument.mjs",
  proposal: "skills/research-proposal/scripts/proposal.mjs",
  proposalSchema: "skills/research-proposal/schema/proposal.schema.json",
  progress: "skills/implement-proposal/scripts/progress.mjs",
  paper: "skills/write-paper/scripts/paper.mjs",
} as const;

/** What `library.mjs` loads: itself, the JSON-Schema checker it imports and the schema it reads. */
const LIBRARY_FILES = [FILE.library, FILE.jsonSchema, FILE.argumentSchema] as const;
/** `proposal.mjs` imports `library.mjs` and the checker, and reads its own schema. */
const PROPOSAL_FILES = [FILE.proposal, FILE.proposalSchema, ...LIBRARY_FILES] as const;
/** `progress.mjs` imports `library.mjs` and `proposal.mjs`. */
const PROGRESS_FILES = [FILE.progress, ...PROPOSAL_FILES] as const;
/** `paper-argument.mjs` imports `library.mjs`, `progress.mjs` and the checker, and reads the argument schema. */
const PAPER_ARGUMENT_FILES = [FILE.paperArgument, ...PROGRESS_FILES] as const;
/** `paper.mjs` imports `library.mjs` and `paper-argument.mjs`. */
const PAPER_FILES = [FILE.paper, ...PAPER_ARGUMENT_FILES] as const;

export const SCI_SCRIPTS = {
  library: {
    file: FILE.library,
    commands: { check: "read", merge: "write", card: "read", uses: "read" },
    loads: LIBRARY_FILES,
  },
  proposal: {
    file: FILE.proposal,
    commands: { check: "read", convert: "write" },
    loads: PROPOSAL_FILES,
  },
  progress: {
    file: FILE.progress,
    commands: { fingerprint: "read", init: "write", align: "read", check: "read", status: "read" },
    loads: PROGRESS_FILES,
  },
  "paper-argument": {
    file: FILE.paperArgument,
    commands: { judgements: "read", shape: "read", check: "read" },
    loads: PAPER_ARGUMENT_FILES,
  },
  paper: {
    file: FILE.paper,
    commands: { "lint-outline": "read", check: "read", cites: "read" },
    loads: PAPER_FILES,
  },
} as const;

export type SciScriptName = keyof typeof SCI_SCRIPTS;
export const SCI_SCRIPT_NAMES = Object.keys(SCI_SCRIPTS) as [SciScriptName, ...SciScriptName[]];

type CommandsOf<S extends SciScriptName, E extends "read" | "write"> = {
  [C in keyof (typeof SCI_SCRIPTS)[S]["commands"]]: (typeof SCI_SCRIPTS)[S]["commands"][C] extends E
    ? C
    : never;
}[keyof (typeof SCI_SCRIPTS)[S]["commands"]];
type AllCommands<E extends "read" | "write"> = {
  [S in SciScriptName]: CommandsOf<S, E>;
}[SciScriptName] &
  string;

const commandsOf = (effect: "read" | "write"): string[] => [
  ...new Set(
    Object.values(SCI_SCRIPTS).flatMap((script) =>
      Object.entries(script.commands)
        .filter(([, e]) => e === effect)
        .map(([name]) => name)
    )
  ),
];

/** Every command name of a script that only reads (the union over the scripts; a pair is checked at run time). */
export const SCI_READ_COMMANDS = commandsOf("read") as [
  AllCommands<"read">,
  ...AllCommands<"read">[],
];
/** The commands that write a file: `library merge`, `proposal convert`, `progress init`. */
export const SCI_WRITE_COMMANDS = commandsOf("write") as [
  AllCommands<"write">,
  ...AllCommands<"write">[],
];
/** The scripts that have a writing command. */
export const SCI_WRITE_SCRIPT_NAMES = SCI_SCRIPT_NAMES.filter((name) =>
  Object.values(SCI_SCRIPTS[name].commands).includes("write" as never)
) as [SciScriptName, ...SciScriptName[]];

/** The effect of `command` in `script`, or null when the script has no such command. */
export function sciCommandEffect(script: string, command: string): "read" | "write" | null {
  if (!Object.hasOwn(SCI_SCRIPTS, script)) return null;
  const commands: Record<string, "read" | "write"> = SCI_SCRIPTS[script as SciScriptName].commands;
  return Object.hasOwn(commands, command) ? (commands[command] ?? null) : null;
}

/** Longest a script may run unless the caller asks for less/more, and the most it may be given (seconds). */
export const SCI_TIMEOUT_DEFAULT_SECONDS = 60;
export const SCI_TIMEOUT_MAX_SECONDS = 300;
/** Bytes kept of each of stdout and stderr; the rest is dropped and the result says so. */
export const SCI_OUTPUT_MAX_BYTES = 128 * 1024;
/** The most standard input a call may give. */
export const SCI_STDIN_MAX_BYTES = 1024 * 1024;
