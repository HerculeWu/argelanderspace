# Agent integration

Back to the [README](../../README.md).

Two kinds of agent use ArgelanderSpace, and one set of **operation guides**
(`skills/`) serves both. A guide describes its steps with operations
(`library.import_works`, `reader.read`, `argument.replace`) and says, for each,
how it is called by the **Copilot** (the assistant inside the workbench: a tool
and an action) and by an **external agent** (Claude Code, pi or any agent with a
shell: the `argelanderspace` command). No MCP server is involved. The Copilot
loads all seven guides from the folder that ships with the application. The
research method itself (how to read a paper into an argument graph, how to draft
and carry out a proposal) is not in these guides: it is the **sci-skills**
research skills, which the Copilot has as a pinned copy and an outside agent
installs from their own repository; three of the guides (find-papers, read-paper,
argument-graph) only say how those skills meet the workbench.

| Guide | What it does |
|---|---|
| `argelander-find-papers` | The workbench side of the `find-papers` research skill: its ADS steps (`ads.mjs search`, `similar`, `useful`) are the one operation `discovery.search_ads` (the token saved in the workbench; no key file is read), with the `similar(…)` / `useful(…)` queries written out. The method (seeds, expansion, ranking, the table) is the skill's. Read-only |
| `argelander-paper-ingest` | Brings one paper in: `library.import_works` for the Work, then the body (arXiv LaTeX `library.attach_arxiv`, a PDF `library.attach_local_pdf` or `library.acquire_arxiv_pdf`, or a local LaTeX source with `ingest` + `library build`), then asks the user for a note and sets it |
| `argelander-read-paper` | How to get one ingested paper's full text out of the workbench (`reader.read`, or the CLI's markdown `read`, with `show` and `ref` for floats and citations), what the tokens mean, deep links, and how the user's annotations are read and written (`annotation …`). Reading a paper into an argument graph is the `read-a-paper` research skill |
| `argelander-query-paper-library` | Ranks the whole library against a research question (the note is the primary signal), shows a shortlist, hands picks to read-paper, synthesizes with work ids + deep links |
| `argelander-argument-graph` | The workbench side of `read-a-paper` and `build-paper-argument`: where a Work's or a Paper's graph lives, which operations read and write it (`argument.replace` and the card operations, with the fingerprint you read), the confirmation card when a graph already exists, how to run the check (`argument.check`) and how to read its answer. The cards, the kinds and the End rank are the research skill's |
| `argelander-run-research-scripts` | Runs the checkers of the bundled research skills (`library`, `proposal`, `progress`, `paper-argument`, `paper`) with the Node that runs the workbench, through `sci.run_script` and `sci.run_script_write`, instead of `node <skill-dir>/scripts/…` (which cannot be run when the desktop app's own Node is not on `PATH`). Never ADS: that is `discovery.search_ads` |
| `argelander-project-intake` | Moves a half-finished project in by interview: ADS libraries, Zotero/.bib, loose PDFs, servers, Overleaf or local manuscripts and a TODO file become Works and PDFs through the catalog operations (an external agent can do all of the library part); Plans and Tasks are created by the Copilot; progress lives in `argelanderspace-intake.md` |

Plans, the Writer, Mail and the shelf have no guide in this release. The
Copilot has no operation that writes a note, tags or flags or that ingests a
local source (it hands the user the command), and an external agent cannot
create Plans or Tasks.

## The Research view: a board for proposals

When an outside agent (Codex, Claude Code) works with the sci-skills research
skills, it writes plain files in the Project folder: `proposals/<name>/round-N.json`
(a proposal), `round-N.progress.md` (its progress record) and `table.md`. The
**Research** view (between Document and Write in the left rail) shows them and
refreshes by itself when they change, about every second and a half. The files stay
the authority, and the workbench writes into one of them only when you ask it to:
your **judgement** of a Conjecture (inside its card), your **decision** on an item
waiting on you, and the **go** of a costly Verification (a dialog that lists what
still waits on you) go into `round-N.progress.md`, each as a line in the shape the
research skills use, shown to you before it is written; the rest of the file is
kept byte for byte, and an earlier round is read-only. An agent (the Copilot, or a
command-line caller) can ask for the same three writes, but only through a
confirmation card that shows the exact line and the words it gives as yours, and
nothing is written until you confirm it. The workbench does not create a record that
is not there: the **Start this work session** button starts one, and the **Write the
next proposal** button starts the proposal skill.

It lists the proposals with how far the highest round has come (no record yet, *k* of *M*
judged, handed over) and what is waiting on you; draws a round's five layers
(bands by default, or a canvas) coloured by the record; shows every card with its
progress, the pointers in the record (a project path opens as text), the findings of
the bundled `proposal.mjs check`, `progress.mjs check` and `progress.mjs align`, and
the dangling references to the Argument Library. A file the workbench cannot take
(unreadable, a symbolic link, too large, not JSON, an unknown `version`, not matching the
schema, a progress record in another layout) is reported by its kind and is never
parsed, repaired or rewritten. Limits: 200 proposal folders, 500 entries each, two levels
deep, files up to 32 MiB; symbolic links are not followed and pipes are not opened.

## Starting a research skill in the Copilot

The bundled sci-skills research skills (reading a paper into its argument graph,
the argument library, proposals, rounds, the paper's own graph, writing) are
started by you from the workbench; which skills only you can start, and what that
does and does not guarantee, is defined in `docs/research.md` ("研究技能的启动"). Two
ways to start one:

- **The skills button beside the input** ("Skills" / 「技能」). Its menu has two
  groups, *Only you start these* and *The Copilot may also call these*, each skill
  with one line about it. Choose one: it appears as a chip in the input, and
  **Send** opens a new conversation and starts it; anything you typed goes after the
  fixed start message. The skill's text (its `SKILL.md`, the vocabulary and a short
  note on how to carry it out in the workbench) is added to that one conversation,
  and it takes 13-21 KB of the model's window; what the Copilot may do with skills in
  other conversations is defined in `docs/research.md` ("研究技能的启动"). With a
  skill chip in the input, the button is **Send** and it starts a new conversation
  (it never stops or interrupts a conversation that is running); while one runs, its
  **Stop** button stays beside Send.
- **A button on a page**, for example *Re-read this paper* on an old-format argument
  graph: it opens a new conversation with the same fixed message and the page's
  object (the paper) attached.

A skill that cannot start stays in the menu, grey, with the reason: the **file and
command permission** is *Off* (the skills read files and run scripts; the menu offers
the way to the setting), the bundled copy was changed or cannot be read. If the conversation does not fit the model's window the start
is refused as a whole; the skill text is never cut. Every confirmation card still comes
to you as usual. A judgement, a decision and a go for a costly Verification stay yours.

## When a reply reaches the output limit

A model can write only so much in one reply, and a reply that reaches that limit is
cut off mid-sentence (or mid-file). The Copilot no longer shows such a run as done:
the conversation ends with a note, *The reply reached the model's output limit and
was cut off*, and a **Continue** button. What was written stays; **Continue** asks
the model to go on from where it stopped (a tool call that was cut off was not run,
and the model is told to make it again); the conversation marks the point as *Continued after the output limit*. You can also just type a new message. The
Copilot never continues by itself.

If the note says the reply reached the limit *while the model was still thinking*,
it wrote no answer at all: the thinking used the whole allowance. Press **Continue**,
or lower the **Thinking level** under the input first (a research skill started from the
menu or a page button uses the model and the level the input shows now, *Off* included).

The limit is the model's own, at most 32,768 tokens per reply, and never more than
what is left of its context window after the conversation so far; a conversation that
has filled most of the window allows shorter replies. A sub-session whose last reply is
cut off is marked *Cut off*, and what it wrote is handed back as incomplete, not as a
finished report. With some providers thinking shares the allowance with the answer (Anthropic's
budget-style thinking adds its budget on top), so a high thinking level can leave little
for the answer.

## The Library page's argument library mode

The Project's **Argument Library** (the papers you chose and the links between them) is shown in the
Library page: the *Argument library* button above the Literature list, or the address `#argument-library`
(`#argument-library/<key>` opens one paper). It shows papers first, with the number of links between each pair;
click a paper for its cards and the cards of other papers it is linked to, or switch to *All cards*. A card shows its
Claim, Grounds, Warrant, Backing, Qualifier and Rebuttal, the Audit Notes that name it, what it stands on and what
uses it (a step into another paper is marked); a card is edited in its own Work's argument graph, not here.

Members are chosen with *Add member…* and removed with the bin button after a dialog that says how many links and
Audit Notes go with the member and how many references in proposals and Papers will stop resolving (a count that
could not be read is "at least" or "not known", never 0). If the files change while the dialog is open nothing is
removed and the new numbers are shown. A member that is not in `library.json` says why (not rebuilt yet, a key the
upstream script does not accept, the script's check failed, a folder that is not allowed). `library.json` that is older than
its inputs, of a version this build does not know (it is then not read or drawn), or partly unreadable is said so on the page,
and *Rebuild library.json* runs the bundled merge. A `links.json` that cannot be read is said so and nothing claims
"no members". *All papers* (or Esc, or the *Papers* switch) leaves an opened paper; the browser's Back does too when the
paper was opened from the overview. The Shorts and calibration files (also those in subfolders such as
`writing/labels/`) are listed and open as text; a link, a hard-linked file, a file over 1 MB or one that is not UTF-8 is
refused. A library with more than 1500 cards is shown as papers and the links between them only. One plain text button, *Build the library* in the header, starts the research skill `build-argument-library` in a new Copilot conversation with the library attached. It is not drawn without a Copilot panel and is disabled while `links.json` cannot be read. Shorts and calibration have no button: write them by asking the skills (the Copilot writes these files with its own file tools, which may write only the `shorts/` and `writing/` folders of the argument library; the usual confirmation card applies; a script the Copilot runs with its command tool may also write a computed product into `writing/`, and the command card shows the command) (`research-proposal` writes the missing Shorts, `calibrate-to-library` measures how the papers are written) and open the files from this page.

## Install the guides

**Claude Code.** The npm package and the desktop app carry an Agent plugin that
holds the seven guides and one more that only the plugin carries,
`argelander-with-sci-skills` (no MCP server, hooks or agents; the CLI itself must be on
`PATH` at the same version). The plugin does not contain sci-skills. Run

```bash
argelanderspace agent-plugin
```

It prints the plugin's absolute path and the two commands to type inside Claude
Code: `/plugin marketplace add <path>` and
`/plugin install argelanderspace@argelanderspace-local`, and, in one more line,
where the research skills come from. It is read-only and
changes no Claude Code configuration. The plugin's version is the package's
version: run it again and update the plugin after upgrading ArgelanderSpace.
Without the plugin you can copy the guides you want into Claude Code's skills
folder (`~/.claude/skills/` for all projects, `.claude/skills/` for one).

**The research skills (sci-skills).** They are installed from their own repository
(<https://github.com/HerculeWu/sci-skills>), the way its README writes it. In Claude Code:

```
/plugin marketplace add HerculeWu/sci-skills
/plugin install sci-skills@sci-skills
```

In Codex:

```bash
codex plugin marketplace add HerculeWu/sci-skills
codex plugin add sci-skills@sci-skills
```

`argelander-with-sci-skills` is what tells such an agent where the Project's
argument library, proposals and papers are, how to get a paper's full text
(`argelanderspace read`), that a Work's argument graph may be written as a file or
with `argelanderspace argument replace` (the second one is checked against the
shared schema and the fingerprint you read, and shows you a confirmation card
before it replaces a graph that exists; the first is like editing the file
yourself: nothing checks it, and the workbench only shows what is on disk), that
proposal and Paper files are written directly, and that a judgement, a decision
or a go belongs to you: write it on the Research page, or let the agent submit
it through an operation that shows you a confirmation card. An agent that edits
`round-N.progress.md` directly to record one is outside what the workbench
guarantees. With the workbench open, its pages refresh when these files change.

**Codex.** Codex reads the same `.claude-plugin/` manifest, so the Agent plugin
installs the same way as sci-skills does: `codex plugin marketplace add <path>`
with the path `argelanderspace agent-plugin` prints, then
`codex plugin add argelanderspace@argelanderspace-local`. What was checked (Codex
CLI 0.149.0, in a throw-away Codex home so that no configuration of the person
running the check was touched): the marketplace was added, `codex plugin list` showed the plugin as
installed and enabled at the package's version, and the plugin's cache held the
eight guides. What was not checked: a Codex session actually loading and
following a guide, and the plugin's behaviour in any Codex version other than
that one. There is no separate Codex package.

**pi.** Symlink the guides into pi's skills directory (`~/.pi/agent/skills/`
globally, or `.pi/skills/` in a project):

```bash
mkdir -p ~/.pi/agent/skills
for s in argelander-paper-ingest argelander-read-paper argelander-query-paper-library argelander-find-papers argelander-argument-graph argelander-project-intake argelander-run-research-scripts; do
  ln -sfn "$PWD/skills/$s" ~/.pi/agent/skills/$s
done
```

## In the desktop app

The desktop app carries the same CLI and its own Node, so an agent in a terminal
needs neither Node nor administrator rights:

- Not in the AppImage: there the group says why and offers no install (see
  [Installing the desktop app](installation.md#installing-the-desktop-app)).
- **Settings → Command line & agents → Install the command-line tool** puts a
  small launcher named `argelanderspace` (the npm package's command) in your
  own executable directory — `~/.local/bin` on Linux and macOS,
  `%LOCALAPPDATA%\Programs\argelanderspace\bin` (`argelanderspace.cmd`) on
  Windows. It runs the app's Node on the app's CLI. The app changes **none**
  of your system's or your own environment variables (`PATH` among them) and
  no shell configuration: when that directory is
  not on `PATH` the page shows the line to add yourself (for example
  `export PATH="$HOME/.local/bin:$PATH"` in your shell's configuration; on
  Windows, the directory for your user `PATH`), and you open a new terminal.
- The launcher carries a marker line. Installing never overwrites a file of
  that name without it (an npm global install into `~/.local`, for instance)
  — the page says so instead; **Uninstall** removes only the marked launcher.
- If the app is moved or removed, the launcher says which file is missing and
  to install the tool again (or delete the launcher), instead of a bare "not
  found".
- Windows: `cmd`, PowerShell and programs that start commands through a shell
  find `argelanderspace.cmd` by its bare name; a program that starts it
  without a shell (Node's `spawn` without `shell: true`, for one) does not —
  give such a program `shell: true`. The app's folder must be under your user
  folder (the installer's default) or Program Files if its path has characters
  outside ASCII (a Chinese user name is fine): `cmd` reads the launcher in the
  console's code page, so the launcher names those folders through
  `%LOCALAPPDATA%` and its kin.
- The launcher runs the app's own CLI, so `argelanderspace agent-plugin` works
  with it as well (see **Install the guides** above for Claude Code).
- **Show the skills folder** opens the guides that ship with the app (the
  `skills/` of this repository, in the package's resources —
  `/usr/lib/argelanderspace/skills` for the Linux deb). Copy the ones you want
  into your agent's skills directory yourself (see above); the app writes
  nothing into any agent tool's directory.

The older commands the guides still use, in one table (the operation-to-command
table, the exit codes and the output conventions are in [`skills/README.md`](../../skills/README.md)):

| Command | Purpose | Output |
|---|---|---|
| `search` | every work as one JSON line — full index, the agent judges relevance (no server-side filtering); an empty-note `hint:` goes to stderr when applicable | JSONL |
| `list` | library overview + one line per ingested doc | text |
| `read <docId> [--section id] [--manifest refs\|bib]` | LLM-friendly markdown, or JSONL manifests | markdown / JSONL |
| `show <docId> <floatId>` | one figure/table/equation/code/algorithm as JSON (+ `link`) | JSON |
| `ref <docId> <refIdOrKey>` | one bibliography entry as JSON (+ `cited_in`, `link`) | JSON |
| `annot <docId>` | a doc's current annotations as JSONL (reading order; `target` + `context` + `link` per row; read-only, stale-after-edit annotations hidden) | JSONL |
| `argument get` / `argument put` | retired: they read and write no graph; one line on stderr points at `argument read` / `argument replace`, exit 1 | stderr only |
| `pdf-path <docId>` | absolute path of a PDF Doc's original file | one line |
| `note <workId> [text...]` | set / print a work's note | JSON |
| `label <workId> [--label c] [--read b] [--star b] [--tags a,b]` | patch user state | JSON |

Every doc-referencing command prints a deep link
`http://localhost:<port>/doc/<docId>[#<anchor>]` (anchors: `#sec-N`, floats
`#eq-N`/`#fig-N`/`#tab-N`/`#code-N`/`#alg-N`, `#ref-N`, `#ann-<id>`) that opens
the web reader at exactly that spot.

## Stored IR (sketch)

Each `<doc_id>.json` IS the render IR (`version: 1`) — the same object the web
reader and the CLI markdown consume:

```jsonc
{
  "version": 1,
  "docId": "arxiv-2501.17225",
  "title": "...",
  "source":  { "type": "latex", "origin": "...", "main_tex": "...", "arxiv_id": "..." },
  "meta":    { "title": "...", "authors": [...], "engine": "pdflatex" },
  "sections": [ /* ordered section tree with print-faithful numbers; blocks:
                   paragraph/list/figure/table/equation/code/algorithm with
                   native text|math|cite|xref segments */ ],
  "refsManifest": [ /* section + float anchors for the refs manifest */ ],
  "bib":          [ /* bibliography manifest rows */ ],
  "references": [ { "id": "ref-1", "raw": "...", "authors": [...], "year": 2021,
                    "doi": "10...", "arxiv_id": null, ... } ],
  "citationsByBlock": { "p-7": ["ref-6"] }
}
```

In the agent-facing markdown (the `read` command), citations and
cross-references render as:

| token | meaning |
|---|---|
| `[cite: ref-12 | Author Year]` | citation → reference `ref-12` |
| `[ref: fig-3 | figure | number: 3 | <preview>]` | cross-ref → figure/equation/section |
| `[ref: figure-9 | unresolved]` | detected but unresolved cross-ref |
| `[Figure omitted | id: fig-3 | number: 3 | caption: … | path: …]` | a figure/table placeholder |

A Paper's argument graph (`papers/<paper>/argument.json`) is read and edited with `argelanderspace argument ... --paper <folder name>` (or the Copilot's `argument` tool with `paper`; `argument papers`, `shape` and `judgements` read Papers): every write names the fingerprint `read` gave, `paper.md`, the Versions and `final/` are never written, and replacing a graph that exists or clearing it shows a confirmation card in the running workbench (`workbench_required` without one).
