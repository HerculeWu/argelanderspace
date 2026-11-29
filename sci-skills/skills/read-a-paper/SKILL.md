---
name: read-a-paper
description: Read and understand a paper, and write its argument structure as an Argument DAG to view in a browser. Use when the user wants a detailed logical breakdown of a paper -- "explain paper X", "introduce paper X in details"
---
# read-a-paper
Break down a research paper into a network of interconnected arguments using the **Toulmin Model of Argumentation** as a foundation. By formalizing text into a Directed Acyclic Graph (DAG) structure --- **Argument DAG**, you can bypass rhetorical filler and directly see a paper's logical integrity

Your job is to read and organize; the graph lets the reader judge the paper. The structure is yours: which Claims are cards, how they connect, which are Ends. The content is the paper's: every Claim, Ground, Backing, Qualifier and Rebuttal says what the paper says, from a place in its text. You supply content in two places only, each marked as yours, because a card is read as the paper's word unless it says otherwise: a Warrant the paper leaves unstated, and that an uncited statement is standard knowledge.

## Languages
Terms in bold are defined in the sci-skills glossary, loaded at session start. If it is not in your context, read `../../GLOSSARY.md` first (paths in this skill are relative to its folder).

Every argument you record has a Claim, Grounds and a Warrant. When the paper leaves the Warrant unstated, write the one you infer and mark it implicit: the general rule its step relies on.

Each element has a test that tells it from the others, with the words that betray a misplaced one: read [elements.md](elements.md) before the first card, and put every card to its tests. This matters because other cards, in this paper and across the library, use a card through its Claim alone: whatever is packed into it is used unseen.

## Where one argument ends
The glossary's rule -- one argument per Claim the paper defends -- decides the cards. Two tests apply it to a paper:
- **The referee test.** An argument exists where a skeptical referee would ask "why should I accept that?" and the paper answers in its own text. What the paper takes as given -- its data, a cited result, a law of physics -- is written as Grounds, Warrant or Backing on the card that uses it, with its reference entry. So the graph grows with the steps the paper defends: a letter may defend many, a long survey few, and sections, repetition and length add none.
- **The citation test.** A Claim is pitched at what another paper could cite or dispute on its own. The graph joins an Argument Library along citations, so a Claim finer than that is folded into the card it serves, and one bundling two results a later paper could treat apart is split.

A cited result becomes a card of its own, a Native Argument, when several arguments of the paper use it or the paper disputes or qualifies it: each use is then an edge. A method the paper defends -- showing, at whatever length, that its approximations are reasonable and where they stop -- is a card by the glossary's rule, and feeds the arguments whose rule it validates through a `backing` edge. How many method cards a paper has follows what it defends apart: a simulation whose ingredients the paper justifies one by one gives one card for each.

## Building the Argument DAG
Work up from what the paper takes as given to what it builds on it. The End Arguments are where the climb stops, so they are found last: no section of a paper is where its Ends live, and a card stated prominently can still be a step another card uses.

1. **Natives.** Find what the paper takes from outside: cited results, laws, the published methods it follows, and the domain knowledge it uses without a citation -- an assumption such as isotropy, a typical value, a standard approximation. That the paper treats an uncited statement as standard is your inference, so its reference item is marked uncited. Each stays inside the card that uses it, unless it is a Native Argument by the rule above; a method the paper defends only by citing published work is one. Done when every outside input the paper uses has its place.
2. **Climb.** Put the referee's question to every Claim the paper makes, wherever in the text, its methods included: each one the paper answers is a card. Its Grounds are the paper's own data, each item citing the figure, table or section that shows it, the inputs of step 1, or the Claim of another card, which feeds it by a `grounds`, `warrant`, `backing` or `rebuttal` edge. Done when every Claim the paper defends has its card, every card passes the tests of elements.md, and every defended Ground, Warrant or Backing is an edge.
3. **Qualifiers and Rebuttals.** Attach the ones the paper states -- in limitations sections, edge cases, error margins -- to the cards they limit. A scope the paper does not address is no limit it states: a paper on globular clusters says nothing about galaxies. They become cards only when the paper argues for them. elements.md tells a Qualifier from a Rebuttal, and when an edge is a `rebuttal`.
4. **Ends.** A card no other card uses is an End Argument; give it its rank, sentence and reader. A card nothing uses that delivers nothing -- a method validated and never applied, a result nothing builds on -- keeps its kind with an Audit Note: it is a finding about the paper, not a contribution.
5. **Audit.** Two cards carrying the same Claim are one argument: merge them. The audit then sets the paper against itself and has three findings, each an Audit Note naming every card involved:
   - a circular dependency (A relies on B, which relies on A);
   - a card nothing uses that delivers nothing (step 4);
   - the abstract or the conclusions departing from the body. These sections summarize and persuade, and they can say what the body does not: a contribution the body never argues, or a Claim stated more strongly than the body states it, dropping the body's own hedge or Qualifier. The hedge is dropped only where both texts state the same Claim: that every X shows a sign, and that the sign shows X, are two Claims, and a hedge on one leaves the other as the body has it. The note quotes the abstract or conclusions and one or two passages of the body, or says the body does not argue it, and adds nothing else: no reading of a figure or table, no interpretation of yours. It goes on the card concerned. The comparison is text against text: the graph is your reading, so where the abstract weighs the cards differently than your structure does, that is the abstract's weighting, which `rank` follows.

   An Audit Note is one of these three findings or none. How well the evidence holds is the reader's question, answered by the cards themselves.
6. **Write.** Write the audited Argument DAG as `argument.json` and `reading.json`, following [argument-output.md](argument-output.md), until its check passes. A warning is a prompt to put that card to the tests of elements.md again, not an error to clear: its word lists are short and every paper hedges in its own words, so a card that passes the tests stays as it is, warning or not.
