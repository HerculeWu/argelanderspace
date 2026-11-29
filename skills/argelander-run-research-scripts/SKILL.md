---
name: argelander-run-research-scripts
description: Run a script of the bundled research skills (sci-skills; the scripts library, proposal, progress, paper-argument, paper) through the workbench's `sci` operations, not `node <skill-dir>/scripts/…`. Use whenever a research skill's step says to run one of those scripts ("library.mjs merge", "proposal.mjs check", "progress.mjs init", "paper.mjs cites"). Not for ADS search (argelander-find-papers) and not for any other script.
---

# argelander-run-research-scripts

The research skills (the pinned [sci-skills](https://github.com/HerculeWu/sci-skills) copy that ships with ArgelanderSpace) tell you to run small checkers: `node <skill-dir>/scripts/library.mjs check papers/x`. In the workbench that line cannot be run as written: the desktop app's own Node is not on `PATH`, and the application never changes `PATH`. The `sci` operations run **the same script, by name,** with the Node that runs the workbench. This guide says how. The method itself (what to check, when, what the output means) stays in the research skill; nothing here changes it.

## The operations

| Operation | Copilot (tool `sci`, action) | External agent |
|---|---|---|
| `sci.run_script` — a command that only reads | `sci` `run_script` `{"script":"library","command":"check","args":["papers/x"]}` | `argelanderspace sci run-script --script library --command check --args <JSON array of strings>` |
| `sci.run_script_write` — one of the three commands that write a file | `sci` `run_script_write` `{"script":"library","command":"merge","args":["<dataDir>/argument-library/links.json","<dataDir>/argument-library/library.json"]}` | `argelanderspace sci run-script-write --script library --command merge --args <JSON array of strings>` |

`args` is the rest of the line after the command, one string per word, exactly as the research skill writes it (`papers/x`, `links.json`, `aa:e-main`, `--root`, `.`); no shell reads it, so quoting and `$` mean nothing. Give it as a JSON array: in the CLI that is the value of `--args`, or put all parameters in one object with `--json <file|->` (not together with options). `--stdin <text>` and `--timeout-seconds <1-300>` are optional.

## What may be run

The script is **named**, never a path. The table is fixed in the program:

| `script` | Reads (`run_script`) | Writes (`run_script_write`) |
|---|---|---|
| `library` | `check`, `card`, `uses` | `merge` |
| `proposal` | `check` | `convert` |
| `progress` | `fingerprint`, `align`, `check`, `status` | `init` |
| `paper-argument` | `judgements`, `shape`, `check` | none |
| `paper` | `lint-outline`, `check`, `cites` | none |

A command that writes is refused by `run_script` and a reading one by `run_script_write`, so you always know which of the two you are doing. The three writes ask no confirmation card: what they write can be rebuilt from their input (a library merged from its link list, a progress record initialised from a round, a round converted from a canvas), and each writes to **one fixed place** (below).

In the Copilot the `sci` tool is offered only while the file and command permission is on (`ask` or `auto`), like the file tools; with it `off` the tool is not there and a call is refused. The `argelanderspace sci …` commands are not Copilot calls and are not bound by that setting.

**`ads` (find-papers' `ads.mjs`) is not in the table.** It reads an ADS token from `~/.ads/dev_key`, which the workbench no longer honours: its token lives in the credential store. To search ADS use `discovery.search_ads` (Copilot: tool `library`, action `search_ads`; CLI: `argelanderspace discovery search-ads`), as `argelander-find-papers` says. `paper.mjs cites` does **not** need ADS: it lists `key=bibcode` from the library papers' `meta.json` files and runs offline.

## Where it runs

- The working directory is the **Project folder**. A relative path in `args` starts there, as the research skills expect (`papers/…`, `proposals/…`, `--root .`).
- Through the CLI, with no workbench running, the Project folder is the folder you run the command from; with a workbench running for the same data folder, it is the workbench's Project folder. Run the command from the Project folder and both are the same place.
- **Paths are checked, then handed over resolved.** Every path in `args` is refused outright if it has a `..` segment (a symbolic link followed by `..` leads somewhere other than the text says: name the path without it). Otherwise it is resolved to one absolute path with every symbolic link followed, that path is checked, and **the script is given that absolute path**, not the text you wrote. So the script's output shows absolute paths (`ok /…/papers/x`, `wrote /…/library.json`), and the result keeps them as they are. A name that is not a path (a card id like `aa:e-main`, `C1`, the `<name>` of `judgements`) is passed unchanged.
- **Reading is a guard rail, not a security boundary.** Its purpose is that you, following this guide, do not use the program's internal JSON as a literature interface: a path argument is expected to resolve into the data directory's `argument-library/` folder, or into the Project folder but not into the data directory, and the literature library's own files (`<data dir>/library.json`, `<data dir>/output/`, `<data dir>/annotations/`) are not for this entry (use the `library` operations for literature). An argument outside is answered `rejected` and the script is not started. It does not stop a caller on this machine who goes around it on purpose: with no workbench running the CLI takes the Project folder from the folder you run it in and the data directory from `--data-dir`, both the caller's to choose, and the caller runs as the user and can read those files directly (the Copilot's `read` tool is not limited to paths either). It looks at the arguments only: a path that a checked file names *inside its content* (a paper's `**Library**:` folder in `paper.md`, a figure or data file named in a paper's argument file) is read by the script as it always does.
- **Folders are walked first.** A folder argument (`library check <paper folder>`, `progress status` / `paper-argument judgements <proposals folder>`, `paper cites <paper folder>`, the Paper folder behind `paper check` and `paper lint-outline`, `proposals/<name>/` for the two writes) is listed before the script runs (entry by entry, stopping at the limit), and the call is `rejected` if a symbolic link is below it, wherever the link points (a guard rail, as above). The walk is bounded: at most 5000 entries, and for a paper folder at most 3 levels (a `proposals` folder: the two levels the scripts read); past that the call is `rejected` and says so. `paper-argument check` lists `<root>/proposals` (`--root`, or the Project folder): only that folder is walked, not the rest of the root.
- **Writing is a guarantee: three fixed places** (anything else is `rejected`, the script is not started; an existing directory entry is never overwritten, and a merge is atomic and runs inside the workbench's lock on the argument library):
  - `library merge <link-list.json> <library.json>`: the output must be exactly `<data dir>/argument-library/library.json`, and the link list must be a regular file in that folder (a link to a pipe or device is refused without being read; the paper folders it names, relative to it, must resolve into it too). The merge is written to a temporary file and put in place only when it succeeds, with the permission bits of the merged-library file it replaces (a new one gets the ordinary file mode); the `wrote …` line in the result names the final file.
  - `progress init <round-N.json>` writes `round-N.progress.md`, and `proposal convert <round-N.canvas>` writes `round-N.json`, in the same folder. The input must resolve to a file directly in `proposals/<name>/` of the Project folder (one level, no deeper). If anything already exists where the new file would go (a file, a folder, a symbolic link, even a dangling one), the call is `rejected` and the script is not started.
- `progress status` and `paper-argument judgements` print the Claims and Results of the rounds under `proposals/`.
- An option given twice (`--root a --root b`) is `rejected`.
- Limits, plainly: the read-side checks do not see a directory entry whose name is not UTF-8 (the script cannot read it either) and cannot tell a hard link from a regular file; the script's memory is not limited, only its time; the workbench resolves its folders (Project, data directory, argument library) once, when it starts; a script that is killed with its host (SIGKILL, a crash) can leave a `.library.json.*.tmp` file in `argument-library/` (delete it by hand) and may run to its end on its own; if an output is cut in the middle of a temporary path, the cut piece is not rewritten; between the check and the start a local process that can write to the disk can still change what is there; case-insensitive macOS volumes and Windows paths are untested.
- The script is not told your environment: it gets a minimal one (no tokens, no `HOME`).

## What comes back

One JSON object (the Copilot's tool returns the same, the CLI prints it on stdout):

| `status` | Meaning | CLI exit |
|---|---|---|
| `ok` | the script exited 0; `stdout` and `stderr` hold what it printed | 0 |
| `failed` | the script exited non-zero (`exitCode`): its problems are in `stderr`/`stdout`, as the research skill describes (a check that finds problems exits 1); that is an answer to act on, not an error of the entry | 1 |
| `timeout` | the script ran past the limit (default 60 s, at most 300 s) and was stopped; `timedOut` is true; a writing command may have written part | 1 |
| `interrupted` | the call was stopped (Copilot Stop, a lost connection) | 1 |
| `rejected` | the script was not started: a script, command or path argument the entry does not allow, a folder it will not walk, or a wrong number of arguments (`detail` says which) | 1 |
| `integrity_failed` | a bundled file differs from the pinned copy (`files` lists them); nothing ran. Do not work around it: tell the user the bundled research skills were changed | 1 |
| `unavailable` | this program has no bundled research skills to run | 1 |
| `error` | the script could not be started | 1 |

`stdout` and `stderr` are each cut at 128 KiB; `stdoutTruncated` / `stderrTruncated` say so. Invalid parameters (an unknown script or command, `args` that is not an array of strings) exit 2 with `unsupported` and nothing runs.

## Rules

- Never run `node <skill-dir>/scripts/…` for a bundled research skill from the Copilot's `bash` or from an agent that has no Node on its `PATH`: use these operations. An agent that has the upstream sci-skills installed on its own machine and its own Node may of course run the scripts as that skill says; the operations are for the copy that ships with the workbench.
- Read a script's output as the research skill says; do not "fix" a `failed` result by editing the bundled copy. The copy is read-only to you.
- Give `args` the paths the skill gives, without `..`. Do not pass absolute paths to places outside the project to "make it work".
