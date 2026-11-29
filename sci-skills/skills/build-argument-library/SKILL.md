---
name: build-argument-library
description: Build an Argument Library from a set of papers -- read each into an Argument DAG with subagents, then join them along their citations into one library.json.
disable-model-invocation: true
---
# build-argument-library
Build an **Argument Library**: one `library.json` in which the **Argument DAG** of every paper in a set is joined to the others along the citations between them. A reader can then follow a chain of evidence from one paper's **End Argument** down into the papers it rests on.

## Language
Terms in bold are defined in the sci-skills glossary, loaded at session start. If it is not in your context, read `../../GLOSSARY.md` first (paths in this skill are relative to its folder).

## Input
A set of papers. Which papers, and where their full text is, come from the user; ask when either is unclear.

Each paper gets a folder `<library>/<key>/`, next to its full text and `meta.json` where those are. When a folder already holds a read paper from an earlier run, ask the user whether to reuse it.

## Reading the papers
Each paper is read by its own subagent with the `read-a-paper` skill, which writes that paper's `argument.json` and `reading.json` into its folder. One paper per fresh context, because several papers read in one context each get a thinner reading.

A paper that cannot be read, or whose folder fails `check` (see [merging.md](merging.md)), is left out of the library. Continue with the rest.

## Joining the papers
A link comes from a citation: a card in paper A rests on paper B, another paper of the set -- a reference entry in A's `reading.json`, or a bibcode in the card's `cites`. Match it to B through B's identity: the `paper` of B's `reading.json`, and B's bibcode in its `meta.json`. Citations are the only source of links, because a citation can be checked against the text and a resemblance between two Claims cannot.

For each such citation, find the argument in B whose Claim A relies on, and link it to A's card with the role that says how A uses it: `grounds`, `warrant`, `backing` or `rebuttal`. Both cards stay. A's card is how A restates B and B's card is what B argued; the library exists to put the two side by side.

Every citation of a paper in the set ends in a link, an Audit Note on A's card, or both:
- **No argument in B makes the Claim.** A link asserts that B argued it, so here the citation becomes an Audit Note instead, saying that A cites B for this Claim and B's graph holds no such argument.
- **A restates B more strongly than B argued** -- a dropped Qualifier, an ignored Rebuttal. Link the two cards and add an Audit Note that quotes both A's wording and B's, so the user can check the difference themselves.

These Audit Notes belong to the library only, through the link list. A paper's own folder stays as `read-a-paper` wrote it: how other papers cite it depends on which papers are in the set, and is no property of the paper.

A citation of a paper outside the set gets no card and no link. Count these citations for the reply. A paper that was left out counts as outside the set.

## Writing the library
Record the papers, links and Audit Notes in a link list and let `scripts/library.mjs` write `library.json` from it. [merging.md](merging.md) has the format and what the script produces. Write the Audit Notes in English, like the graphs they sit on, whatever language the conversation is in: other skills read the library back.

## Reply
Tell the user where `library.json` is, and that [viewer.html](../build-paper-argument/viewer.html) (its absolute path) opens it in a browser. Then report:
- the papers in the library, and those left out with the reason;
- the main chains of argument that cross papers: whose End Arguments support which papers;
- the papers outside the set that the set cites most, as candidates for extending it;
- the citations of papers that were left out.
