# Argument output
A read paper is a folder named by its key, holding two files and a `figures/` folder:
- `argument.json`: the Argument DAG, in the schema `build-paper-argument` shares with another project ([schema/README.md](../build-paper-argument/schema/README.md) has every field; read it first). The file holds exactly the schema's fields, so the same viewer and the same checks read a library paper and the author's own paper.
- `reading.json`: what a read paper carries and the schema has no field for: the paper's identity, the reference entries its cards rest on, and the Audit Notes.
- `figures/`: the image of each figure the cards cite, so the reader checks a Ground against the figure itself, in the card that cites it.

The folder is the one the caller names; `build-argument-library` gives each paper `<library>/<key>/`. Asked directly, put it where the user says, and ask when they have not. The key is short and stable, like `lee2024`: other papers' links and proposal cards name this paper's cards as `<key>:<card id>`.

Write both files in English, whatever language the conversation is in: other skills read them back.

## argument.json
How a read paper fills the schema:
- `paper.id` is the key; `paper.title` the paper's title.
- `kind` and the id prefix:

| Prefix | `kind` | Card |
|---|---|---|
| `n-` | `native` | a Native Argument: support taken entirely from cited works or standard knowledge |
| `i-` | `intro` | the gap or motivation the paper argues for |
| `m-` | `method` | a method the paper defends: that a simulation, a sample, an approximation or an analysis captures what the study needs |
| `r-` | `result` | what the paper's data show, beyond the data themselves |
| `d-` | `discussion` | an interpretation, a comparison with other work |
| `e-` | `end` | an End Argument |
| `f-`, `t-` | figure `figure`, `table` | a figure or table a card stands on |

  Ids are short and physical (`r-width`, `m-mock-test`).
- `title`: the Claim in a few words, with its key number, at most 80 characters; write its symbols as `$math$` like any other text. `claim` is the same assertion written out exactly, with the numbers and conditions it needs; its reasons are on the card's other lines.
- `grounds`: one item per Ground; `source` is where in the paper it is (`Sect. 3.2`, `Fig. 4`, `Eq. (7)`, `Table 2`), or the id of the card or figure it comes from. The schema demands a source for any Ground that states a number; give one for every Ground, since it is how a reader checks the card against the paper.
- `warrant_implicit` is `true` when the paper leaves the Warrant unstated and you wrote the one you infer.
- `backing`, `qualifier`, `rebuttal` are `""` when absent; several items in one of them are `- ` lines. Each Qualifier and Rebuttal item quotes the paper's limiting words and ends with where it states them, `(Sect. 3.3.2)`, as in [elements.md](elements.md).
- `sources`: where in the paper the argument comes from, e.g. `Sect. 3.2`, `Fig. 4`.
- `cites`: the ADS bibcode of a cited work only where the paper prints it or the library's `meta.json` for that paper holds it. A bibcode supplied from memory can name the wrong paper, so a work without one is recorded in `reading.json` alone.
- An End carries `rank`, `sentence` and `reader`. `rank` is `main` for the End the paper weighs most, exactly one -- the abstract, which emphasizes the main contribution, is where that weight shows; where it leads with a card an End uses, that End is the main one -- and `secondary` or `side` for the others. `sentence` is the paper's own sentence that states the End, wherever it stands. `reader` is the community the paper addresses with it.
- `figures`: `file` is the path of its image in the folder, `figures/<key>-<figure id>.png` (the key keeps the names apart once a library holds many papers); `shows` says what it shows, starting with the label printed in the paper (`Fig. 4: …`). Take the image from the paper's source files where you have them, converted to PNG, or else crop it from a rendering of its PDF page; a figure of several panels is one image. A table is an image too when it stands in the paper as one; a table typeset as text keeps its label as `file`. A figure sits inside the cards it grounds: the `source` of each Ground it supplies is its id, exactly and alone (one Ground per figure; `Sect. 3.1; f-q` cites no figure), and it takes no edge, so the graph holds arguments only and the viewer shows the figure in the card.
- Text is markdown and may hold `$math$`.

Edges run from the Claim that is used to the argument that uses it; `role` is `grounds`, `warrant`, `backing` or `rebuttal`.

## reading.json
```json
{
  "paper": { "title": "…", "authors": "Lee, J.; Smith, A.", "year": 2024, "doi": "10.…", "arxiv": "2401.01234", "bibcode": "" },
  "references": [
    { "card": "n-epicycle", "entry": "Küpper A. H. W., et al., 2010, MNRAS, 401, 105" },
    { "card": "m-nbody", "entry": "the cluster is taken as isotropic", "uncited": true }
  ],
  "audit": [
    { "cards": ["r-a", "r-b"], "note": "Circular dependency: …" }
  ]
}
```
- `paper`: the identity printed on the paper. `title` is required; give the others the paper prints, and leave out what it does not. It is how another paper's citation is matched to this one.
- `references`: one item per card and cited work it rests on, with the entry copied from the paper's reference list. Domain knowledge the paper uses without a citation is an item too: `entry` says what is taken as standard, and `"uncited": true` marks it as your reading.
- `audit`: one item per finding of the audit -- a circular dependency, a card nothing uses that delivers nothing, the abstract or conclusions departing from the body -- naming every card involved, so the finding shows on the graph.

## Before finishing
```bash
node <read-a-paper dir>/../build-argument-library/scripts/library.mjs check <paper folder>
```
It prints `ok <folder>`, or every problem as `error: …`. It validates `argument.json` against the schema, then the graph (ids unique, edges naming existing cards, none repeated) and `reading.json`. An argument nothing uses must be an End, unless an Audit Note names it; a cycle, or a figure no Ground cites, passes only when an Audit Note names every card involved. Fix until it passes: a library leaves out a paper that fails.

It also prints `warning: …` lines, which do not fail the check: a figure with no image at its `file`, a Claim with a causal connector or a semicolon, a Qualifier or Rebuttal item with no place in the paper or no quoted limiting word, a Warrant naming a model or figure of this paper, an Audit Note citing a figure or table. Each names a card to put to the tests of [elements.md](elements.md) again: fix it, or leave it where the card passes them as it is (*since 2000 Myr* is a time, not a reason).

## Viewing
[viewer.html](../build-paper-argument/viewer.html) shows the graph in a browser: Natives at the bottom, each End where its chain closes, Audit Notes ringed in red. Open the paper folder with its Folder button, or drop the folder on it: the figures load with the JSON. It needs no server and no network.

## Chat reply
Tell the user where the folder is and that `viewer.html` (its absolute path) opens it. Then summarise: the End Arguments, the main chain of arguments leading to them, and the audit findings.
