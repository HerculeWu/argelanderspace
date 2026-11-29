# Merging into the library
`scripts/library.mjs` sits next to this file. It needs Node 18+ and nothing else. Call it by absolute path:

```bash
node <skill-dir>/scripts/library.mjs check <paper folder>...
node <skill-dir>/scripts/library.mjs merge <link-list.json> <library.json>
```

Problems print as `error: <reason>` on stderr with a non-zero exit, all of them at once.

## check
Confirms that a paper folder written by `read-a-paper` can be merged: `argument.json` passes the shared schema, its ids are unique and its edges name existing cards, none repeated, and `reading.json` names the paper and only cards that exist. An argument nothing uses must be an End (`kind: "end"`), unless an Audit Note names it; a cycle, a figure that no Ground cites and no edge leads on from, or a card with no path to an End, passes only when an Audit Note in `reading.json` names every card involved. It prints `ok <folder>` for each folder that passes.

## The link list
A JSON file you write. It is the whole of your judgement about how the papers connect; the script adds none.

```json
{
  "papers": [
    { "key": "lee2024", "dir": "lee2024", "label": "Lee et al. 2024", "year": 2024 },
    { "key": "smith2021", "dir": "smith2021", "label": "Smith et al. 2021" }
  ],
  "links": [
    {
      "from": { "paper": "smith2021", "card": "e-width" },
      "to": { "paper": "lee2024", "card": "n-width" },
      "role": "grounds"
    }
  ],
  "notes": [
    { "paper": "lee2024", "card": "n-width", "note": "Cites Smith et al. 2021 for ..., which that paper qualifies as ..." }
  ]
}
```

- `papers`: every paper in the library. `key` is a short name of letters, digits, `.`, `_` and `-`, unique in the list; it is the paper's `paper.id`. `dir` is its folder, relative to the link list's directory. `label` (default: the key) names the paper in the viewer; `year` defaults to the one in `reading.json`.
- `links`: one per cross-paper link. `from` is the cited paper's argument, `to` is the card that cites it -- the same direction as the edges inside a paper, from the Claim that is used to the argument that uses it. `card` is the card's id in its own `argument.json`. `role` is `grounds`, `warrant`, `backing` or `rebuttal`.
- `notes`: one per Audit Note.

## merge
Writes `library.json`, replacing any file at that path. It is rebuilt whole on every run, so a change belongs in a paper's folder or in the link list, never in `library.json` itself.

- `papers`: each paper's key, folder, label, year and identity from `reading.json`.
- `arguments`, `figures`: every paper's cards with their fields unchanged, the id prefixed as `<key>:<id>`, plus `paper` (the key), `references` (the paper's reference entries for that card) and `audit` (its Audit Notes: the paper's own, then the link list's).
- `edges`: every paper's edges with prefixed ids and `cross: false`, then the links with `cross: true`.
- A circular dependency that the links close is not broken: every card on it gets an Audit Note, and the script prints a `cycle across papers:` line with the cards.

On success it prints one `wrote ...` line with the counts. [viewer.html](../build-paper-argument/viewer.html) opens `library.json` on its papers and the links between them; a paper opens with the cards of other papers it links to, and a card (picked, or found by id or words) with what it rests on and what uses it, across one paper boundary each way.

## card and uses
Two read-only lookups into a finished library, for skills that work from it:

```bash
node <skill-dir>/scripts/library.mjs card <library.json> <paper:card>
node <skill-dir>/scripts/library.mjs uses <library.json> <paper:card>
```

- `card` prints the card as markdown, its Toulmin elements as sections, its reference entries and Audit Notes last.
- `uses` lists every card in the library that depends on it, directly or through other cards, nearest first, one line each: `<depth> <card> (<role> of <the card it uses>)`.
