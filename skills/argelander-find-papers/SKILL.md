---
name: argelander-find-papers
description: How the research skill `find-papers` (sci-skills) searches NASA ADS inside the ArgelanderSpace workbench - which operation replaces its `ads.mjs` script, how the saved ADS token is used, what the answer looks like and how a found paper is saved. Use together with the `find-papers` research skill whenever a step says to run `ads.mjs search`, `similar` or `useful`, or when the user wants papers that are in no library yet ("find papers on X", "what else is like this paper", "找一些关于 X 的文献"). The method itself (seeds, expansion, ranking, the report) is in `find-papers`, not here. Do NOT use to answer questions from papers the user already collected (argelander-query-paper-library), to read one paper (argelander-read-paper) or to add a paper to the library (argelander-paper-ingest).
---

# argelander-find-papers

The method of finding papers - read the request, find seeds, expand from them, rank and trim, report - is the research skill **`find-papers`** (sci-skills, shipped with the workbench as a pinned copy; external agents install sci-skills from its own repository). Follow that skill for the method. This guide is only the workbench side of its ADS steps: the skill's script `scripts/ads.mjs` is **not run here**, because it reads a key file (`~/.ads/dev_key`) that the workbench does not honour; the same searches go through one operation.

The search is read-only: it saves nothing, touches no library and writes no file.

## Two entries

This guide serves the Copilot (in the workbench) and external agents (a shell with the `argelanderspace` CLI). One operation, two ways to call it:

| Operation | Copilot | External agent |
|---|---|---|
| `discovery.search_ads` | `library` tool, action `search_ads` `{"query":…,"limit":…,"fields":…}` | `argelanderspace discovery search-ads --query '<ADS query>' --limit 20 --fields title,author,year,pub,citation_count,doi,abstract` |
| `discovery.explore` | no such action | `argelanderspace discovery explore --bibcode <bibcode>` (optional) |

Both answer the same JSON. The CLI prints it on stdout; `--json <file|->` takes the parameters as one object instead of options.

## What replaces the script's commands

| `find-papers` step | In the workbench |
|---|---|
| `ads.mjs search '<ADS query>' --rows N` | `discovery.search_ads` with `query` = the same ADS query string (single-quote it in a shell) and `limit` = N |
| `ads.mjs similar <bibcode>... --rows N` | `discovery.search_ads` with `query` = `similar(bibcode:"A" OR bibcode:"B")` for the bibcodes given |
| `ads.mjs useful <bibcode>... --rows N` | `discovery.search_ads` with `query` = `useful(bibcode:"A" OR bibcode:"B")` |
| `ads.mjs bibtex …` | not available; saving a paper is `library.import_works` (below) |

`limit` is 1-50 (default 10); the skill's own defaults are 20 for a search, 18 for `similar` and 6 for `useful`, so give `limit` when you want them. `fields` picks from `title,author,year,pub,citation_count,doi,arxiv_id,abstract` (`bibcode` is always there); ask for `abstract` when you must judge relevance, it is cut at 1500 characters. The operation asks ADS for `sort: score desc` (as `ads.mjs` does), so records come in ADS's relevance order; there is no `score` and no `rank` field, so the order itself is the evidence the skill calls the ADS rank.

Result: `{"ok":true,"status":"ok","query":…,"numFound":…,"returned":…,"records":[{"bibcode":…,"title":…,"authors":[…],"authorCount":…,"year":…,"venue":…,"citationCount":…,"doi":…}]}`. Each record carries at most 10 authors and the real `authorCount`. A failed search is an answer, not a crash: `{"ok":false,"status":"error","reason":…,"detail":…}`; the CLI exits 1 for it (2 for invalid parameters, nothing sent).

`discovery.explore` is what the workbench's exploration page asks ADS for one seed: the seed, its top 18 similar papers, the 6 most useful references of those, and the citations among them, each marked with the library work it already is. It is not needed for a reading list.

## The token

The ADS token is the one saved in the workbench (Settings, literature services and credentials). Neither entry reads `~/.ads/dev_key` or any environment variable, and the token never appears in a command, an answer or a file. If the answer is `no_token`, the user saves the key on the settings page; never ask for it in the conversation.

## Every paper comes from an ADS answer

The skill's rule holds here with this operation in place of the script: list only papers that `discovery.search_ads` returned in this session, with the bibcode it printed; never add a paper from memory or repair a bibcode, and never fall back to web search when ADS fails.

## When ADS fails

Report the answer's `reason` and `detail` and stop.

- `no_token` - the user must save their ADS key in the workbench's settings; nothing was sent.
- `unauthorized` - the saved key is wrong or expired; the user checks it in Settings.
- `rate_limited` - wait for `retryAfter`; do not retry in a loop.
- `bad_query` - the query is malformed; fix the syntax and search again.
- `timeout`, `unreachable` - ADS did not answer; retry once, then report.
- `interrupted` - the user pressed Stop; do not retry unless asked.

## Saving a paper

Saving a paper from the list into the library is `library.import_works` with `mode: "bibcode"` (see `argelander-paper-ingest`), and only for the papers the user names.
