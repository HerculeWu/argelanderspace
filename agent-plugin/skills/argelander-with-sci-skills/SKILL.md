---
name: argelander-with-sci-skills
description: How the sci-skills research skills (find-papers, read-a-paper, build-argument-library, research-proposal, implement-proposal, build-paper-argument, calibrate-to-library, write-paper) meet an ArgelanderSpace Project - where the argument library, proposals and papers are on disk, how to get a paper's full text, how to write a paper's argument graph (a file, or `argument replace`), who writes judgements, and what the workbench does and does not guarantee. Use whenever a sci-skills skill is run in a folder that is an ArgelanderSpace Project (it has `literatures/`), or when the user has the workbench open beside the agent.
---

# argelander-with-sci-skills

ArgelanderSpace is a workbench for a research Project. When you run the **sci-skills** research skills in a Project folder, the workbench is the user's board for what they write: it reads the same files and refreshes when they change. This guide says where those files are, which of them you may write directly, and what the workbench protects and what it does not. The method itself is in the skills; sci-skills is installed from its own repository (https://github.com/HerculeWu/sci-skills), it is not part of this plugin.

The `argelanderspace` command (the same version as the workbench) is on `PATH`; run it **from the Project root** (the folder that holds `literatures/`) and do not pass `--data-dir` unless the layout is unusual. Its default data directory is `./literatures` (below, `literatures/` stands for the data directory), with no search upwards.

## Where things are

| What | Where | Who writes it |
|---|---|---|
| The literature library (Works, Docs, notes, annotations) | `literatures/` (its own index is `literatures/library/library.json`) | the workbench and its operations only; never by hand |
| The argument library | `literatures/argument-library/`: one folder per Work named by its cite key (`<key>/argument.json`, `reading.json`, `figures/`), beside them `library.json`, `links.json` (the link list), `shorts/`, `writing/` | the skills, the workbench's operations, and the user in the workbench |
| Proposals | `proposals/<name>/round-N.json`, `round-N.progress.md`, `table.md` in the Project root | the skills (the user's judgements: see below) |
| Papers | `papers/<paper>/argument.json`, `paper.md`, `vN/`, `final/` in the Project root | the skills; a Paper's `argument.json` also the workbench |

A folder of the argument library is named by the Work's **cite key** (a bibcode when the Work has one, otherwise an author-year key). A key made only of letters, digits and `_ + & -` (with `.` inside) is its own folder name; any other key is written with `%XX` escapes, by a rule that is the workbench's and is not repeated here (two keys that differ only in case cannot both be members). So never build `<key>/` from a key by hand when the key has anything else in it: take the folder from `dir` of the member in `links.json`, or from `argelanderspace argument_library read`, which lists the members (with their `dir`), the links and the Audit Notes; `argelanderspace argument_library add-member …` and `rebuild` change the library (`library.json` is rebuilt from `links.json` by the skill's own `library.mjs merge`).

Of everything under `literatures/`, only the argument library folder is for the research skills to read by path (its `argument.json`, `reading.json`, `figures/`, `library.json`, `links.json`, `shorts/`, `writing/`). **Do not read** the Document JSON under `literatures/output/`, the literature library's own `literatures/library/library.json` (not the argument library's `library.json` beside `links.json`), or any annotation file or the annotation archive; their content comes only through the commands below.

## A paper's full text

A skill that needs a paper's full text gets it from the workbench's reading interface, on the Work's main Doc; there is no markdown file to look for.

```bash
argelanderspace search                          # every Work: id (arxiv:… / doi:…), doc_ids (the first is the main Doc)
argelanderspace read <docId> --manifest refs    # section and float map
argelanderspace read <docId>                    # the whole paper as markdown (redirect it to a scratch file outside literatures/ and read it in parts)
argelanderspace read <docId> --section <secId>  # one section
```

A Work that has only a PDF Doc is read as that PDF: `argelanderspace pdf-path <docId>` prints the original file's path, `argelanderspace reader read --doc-id <docId>` gives each page's extractable text. A Work with no Doc has no full text; say so (the skill `argelander-paper-ingest` brings one in). When `calibrate-to-library` counts the Works that have a full text, a Work that has only a PDF Doc counts as having none. `argelander-read-paper` describes the commands in full.

## A Work's argument graph: a file, or `argument replace`

`read-a-paper` writes `literatures/argument-library/<key>/argument.json` (and `reading.json`). Two ways to put the graph there:

- **Write the folder directly**, as the skill says. This is like the user editing the file on disk: the workbench notices the change and shows it, and nothing checks it on the way in. No schema check, no fingerprint comparison, no confirmation card applies to your write; a file the workbench cannot take (unreadable, not the shared schema, a version it does not know) is not repaired or reset, and the workbench's own writes to it are refused instead of overwriting it. Two processes writing the same graph at once is not supported.
- **`argelanderspace argument replace`** (the operation `argument.replace`; likewise `create`, `update`, `add-edge` and the other `argument` commands). The workbench validates the whole file against the shared schema and refuses what does not fit, writing nothing; the write names the fingerprint of the file you read (`argument read`), and a different one is refused as a `conflict`; replacing a graph that already exists, or clearing one, shows a confirmation card to the user in the running workbench (no workbench: `workbench_required`, nothing written). This is the way when the Work already has a graph the user may care about. `argument check` runs the skill's own checker through the workbench.

```bash
argelanderspace argument read --work-id <workId>              # fingerprint, counts, cards, edges
argelanderspace argument replace --json /tmp/replace.json     # {"workId":…,"expectedFingerprint":…,"graph":{…}}
argelanderspace argument check --work-id <workId>             # findings; graphRules says whether the graph rules ran
```

**The `graph` is the skill's `argument.json` without its `version` key** (`{"paper"?, "arguments", "figures"?, "edges"}`; the file's `version` is not a parameter, and a `graph` that still has it is refused as `unsupported`, exit 2, nothing written). `paper.id`, when given, must be the Work's cite key (a Paper: its folder name), as the skill writes it. So to put a graph the skill wrote into `/tmp/replace.json`, take `argument.json`, delete `version`, and wrap it:

```json
{"workId": "arxiv:2501.17225", "expectedFingerprint": null, "graph": {"paper": {"id": "2025arXiv250117225W", "title": "…"}, "arguments": [], "figures": [], "edges": []}}
```

(`"arguments": []` stands for the skill's cards, copied unchanged; `expectedFingerprint` is `null` when `argument read` says the Work has no graph, otherwise the `fingerprint` it printed.)

`argelander-argument-graph` describes these operations in full. The graph is the shared sci-skills schema either way.

## Proposals and Papers: write the files

The files under `proposals/` and `papers/` are the authority; the workbench keeps no copy. Write them as the skills say. The workbench reads and watches them (a file it cannot take, such as an unreadable or unknown-version one, is reported by its kind and never repaired or reset), and **never rewrites** `round-N.json`, `table.md`, `paper.md`, a Version (`vN/`) or `final/`. A Paper's graph, `papers/<paper>/argument.json`, may be written directly or through the same `argument` commands with `--paper <folder name>` in place of `--work-id`; the differences above apply (schema check, fingerprint, and a card to replace or clear a graph that exists).

## Judgements, decisions and go are the user's

A **judgement** of a Conjecture (held, failed, not done), a **decision** on something the proposal left to the user, and the **go** of a costly Verification belong to the user, and only to the user. Let the user write them on the workbench's Research page, or submit one with the operations `proposal.judge`, `proposal.decide` and `proposal.go`, which show the user a confirmation card with the exact line and the words you give as theirs, and write nothing until they confirm (the workbench must be running, otherwise the command is refused):

```bash
argelanderspace proposal list
argelanderspace proposal read --name <proposal> --round <n>
argelanderspace proposal judge --name <proposal> --round <n> --conjecture <card id> --judgement held --words '<words the user said>'
argelanderspace proposal decide --name <proposal> --round <n> --verification <card id> --field <field> --item <item> --decision '<what the user decided>'   # --field, as `proposal read` lists it under waiting: for_user.N, needs.N.text or progress.decided.N; --item is that item's text, unchanged
argelanderspace proposal go --name <proposal> --round <n> --verification <card id>
```

Give only words the user said; never invent them or judge for them. **Editing `round-N.progress.md` directly to record one of these is not covered by the workbench's guarantee:** the workbench cannot tell who wrote the line. The rest of the progress record (status, results, log) you keep as `implement-proposal` says.

## What the workbench does when it is open

It re-reads the argument library, `proposals/` and `papers/` when their files change and shows what is on disk (Library page in its argument library mode, Research page); it does not show your session, your commands or your output. Nothing but the checks described above stands between your file writes and what it shows.

## ADS

`find-papers` ships `ads.mjs`, which reads the key in `~/.ads/dev_key`. The workbench does not read that file to search: it reads it once only when the user chooses to import it in its settings (the token is then copied into the workbench's credential store). It searches ADS with the token the user saved there, through `argelanderspace discovery search-ads --query '<ADS query>' --limit 20` (the query is the one `ads.mjs search` takes; `similar(bibcode:"A" OR bibcode:"B")` and `useful(…)` are queries too; a query is at most 500 characters, so `similar(…)` / `useful(…)` takes about a dozen seed bibcodes, each costing about 33 characters, and more seeds go in several searches). Records come in ADS's relevance order (the operation asks ADS for `sort: score desc`, as `ads.mjs` does). `ads.mjs` works only where the user keeps that key file; the operation works wherever the workbench has the token, and the token never appears in a command. `argelander-find-papers` describes the operation.
