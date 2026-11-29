# The six elements
Each element of a card has one test that tells it from the others. Apply the tests to every card, line by line: a long paper blurs what a figure shows with why it happens, and the tests keep the two apart.

## Grounds: readings and given facts
**Test:** it can be looked up as it stands in a figure, a table, the paper's setup or a cited source, with no inference.
- A reading of the paper's data: "$\Lambda_{MST}\approx1$ in models 1–3; $\Lambda_{MST}\approx1.5$ in model 5".
- A fact of the setup: "six models of $3\times10^4\,M_\odot$ at $R_G=2$ kpc".
- A cited result or standard knowledge (step 1 of the skill), or the Claim of another card, by an edge.

A Ground holds no *shows that*, *proves*, *because*: those are the inference, which belongs to the Claim.

## Claim: one assertion
**Test:** one declarative sentence, subject, verb, object, with no clause that gives its reason or consequence. It may carry the numbers and conditions that make it exact.
- "The visible stars of a dark star cluster show no mass segregation."
- "Heating by the remnants erases the mass segregation of the stars."

No *because*, *since*, *due to*, *as shown by*, *so that*, *therefore*, and no semicolon joining a second fact: each of these attaches another element, or another Claim, to this one.

Where the paper writes "A happens because of B", A is what its data show and B is the step beyond them: A is a Ground and B is the Claim. Where B is itself shown by other Grounds, or used by other cards, A and B are two cards and A feeds B.

## Warrant: the general rule
**Test:** an *if … then …* rule that stays true with every number, model and figure of this paper erased.
- "If the most massive stars are no more concentrated than random stars ($\Lambda_{MST}\approx1$), the system is not mass segregated."

A model name, a figure or a value measured in this paper in the Warrant means a Ground or the Claim has leaked into it. Where the rule is a method card's Claim, the Warrant names that card, and the edge carries it.

## Backing: why the rule can be trusted
**Test:** it answers "why should I trust that this rule, or this tool, works?"
- A classic result or derivation: "Allison et al. (2009) show $\Lambda_{MST}$ works for a few $10^3$ stars".
- The paper's own validation, a method card, which feeds by a `backing` edge.

Grounds are the input $x$ fed to the rule; Backing is the proof that the rule $f(x)$ holds.

## Qualifier: the authors' own limits
**Test:** the paper's own words that narrow or hedge the Claim, quoted -- *very likely*, *qualitatively*, *only during the DSC phase*, *cannot decide*, *valid for*, *requires spectroscopy* -- with the place they stand.

Each item is the quote, after a short framing of yours if the card needs one, then its place:
- `The mismatch 'can only be used as a tool to confirm the presence of a dark core' (Sect. 3.3.2)`

The quote holds the limiting word itself (*only*, *likely*, *qualitative*, *cannot*, *assume*, *require*, *unless*, *not* …): a limit the paper states has such words to quote. A setup fact the paper states plainly ("we simulate $R_G=2$ kpc") has none, so it is a Ground, and stays one.

## Rebuttal: where the Claim fails
**Test:** it completes "the Claim holds unless …", in a condition the paper names; like a Qualifier, each item quotes the paper's words, holding the word that makes it an exception, and gives their place.
- `Initial binaries 'have the potential to challenge our theory' (Sect. 4)`

Two things that look like Rebuttals are Qualifiers:
- A practical obstacle -- costly spectroscopy, dust, membership filters -- makes a recipe harder to apply, and leaves it true.
- A limit on one step that another step answers. A test that can only confirm part of a conclusion, completed by a second test, limits the first test: it is that card's Qualifier, and no `rebuttal` edge runs from it to the conclusion.

A `rebuttal` edge runs only where the paper says the Claim it feeds fails under the Claim it carries.
