# Sci-skills glossary
The vocabulary of the sci-skills plugin. These meanings apply when working with its skills; elsewhere the words keep their ordinary sense.

## Language
### Argumentation
- **Toulmin model of argumentation**: The Toulmin Model of Argumentation is a structured framework for analyzing and building thoroughly reasoned arguments. In Toulmin model, an argument consists of up to six elements:
  - **Claim**: The conclusion or statement that the author wants the reader to accept.
  - **Grounds**: The evidence, facts, or inputs that support the Claim.
  - **Warrant**: The underlying logic, rule, or principle that explains why the Grounds legitimately lead to the Claim.
  - **Backing**: Additional evidence or credentials used to prove that the Warrant itself is reliable and valid.
  - **Qualifier**: Words or constraints that limit the scope or certainty of the Claim (e.g., "under high pressure conditions," "typically").
  - **Rebuttal**: Acknowledged exceptions or conditions under which the Claim becomes invalid.
- **Argument DAG**: When arguments connect to each other, we can treat each argument as a node on a DAG. For example, the Claim outputted by Argument A might serve as the Grounds or the Warrant for Argument B.
- **Native Argument**: A Native Argument is a foundational argument whose validity does not rely on any calculations, experiments, or proofs generated within the current paper. Its Grounds, Warrants, or Backings consist entirely of external elements: peer-reviewed citations, established baseline datasets, mathematical ansatzes, laws of physics, or standard domain knowledge.
- **End Argument**: An argument that no other argument in the paper depends on: where a chain of the paper's reasoning closes. The Ends emerge from the Argument DAG, not from where the paper states them; together they are what the paper delivers.
- **Audit Note**: A finding that sets a paper's text against itself -- a circular dependency, a card nothing uses that delivers nothing, the abstract or conclusions departing from the body -- or, in an Argument Library, a citing paper against the paper it cites. It names every card involved and quotes the texts it compares; how well the evidence holds is not an Audit Note.
- **Argument Library**: The Argument DAGs of a set of papers joined into one graph along the citations between them. Where an argument of one paper cites another paper of the set, the cited paper's argument feeds it as Grounds, Warrant, Backing or Rebuttal.
- **Conjecture**: An argument whose Grounds do not exist yet; they are to be produced by a Verification. Its Claim is decidable: it names a quantity, what it is compared with, and the direction, so the outcome can only confirm or refute it. Its Rebuttal states in advance which result refutes it.
- **Verification**: The work that produces the Grounds of one or more Conjectures, such as a simulation, a measurement or a plot of existing data. It is costly when it needs a commitment from the user (an allocation, new data, days of work) and cheap when it can be run and rerun with what is at hand.
- **Round**: One cycle of research on one goal: a proposal of Conjectures with the Verifications chosen to decide them, the work that produces their Grounds, and the user's judgement of each Conjecture as held, failed or not done. The next round starts from those judgements; earlier rounds stay as they are.
- **Short**: An idea-independent summary of one paper of an Argument Library (object, kind of work, data and methods including tools used or cited, quantities, End Arguments), used to decide which papers to read in full.
- **End rank**: The weight the author gives each End Argument of the paper's own Argument DAG: main (exactly one), secondary or side. Every End carries a **Sentence**: the one line of a card written verbatim into the paper, in the abstract and the conclusions.

## Relationships
- An argument cannot stand without Claim, Grounds and Warrant. To adapt to practical situations and address counterarguments, Backing, Qualifier and Rebuttal are added.
- An argument reads in Toulmin's order: *Grounds, so (Qualifier) Claim, since Warrant, on account of Backing, unless Rebuttal*. The Claim is one assertion, the sentence another paper would cite; the reasons for it, the rule that licenses it, its limits and its exceptions are the other elements, never clauses of the Claim.
- A paper's own data -- what a figure, a table or a run shows -- are Grounds of the argument that draws on them, never an argument of their own: a Claim goes beyond its Grounds.
- A method the paper uses is an argument: its Claim is that the method captures what the study needs, within the Qualifier the paper gives; its Grounds are the paper's choices and tests and the published methods it follows. A method defended purely by citing published work is a Native Argument, and the paper's own method argument sits above it.
- One argument per Claim the paper defends. A Ground or Warrant the paper defends in its own text (a measurement it derives, a method it validates) is the Claim of another argument, which feeds this one; what the paper takes as given (its data, a cited result, a standard law) stays inside the argument that uses it. Several Grounds for one Claim stay in one argument, and a Claim restated in several places is one argument. The count of arguments follows what the paper defends, never its length.
- Native Argument and End Argument are special type of an Argument. An End Argument can not serve as Grounds, Warrant, Backing or Rebuttal of any other Argument in the same paper; in an Argument Library it can serve an argument of another paper.
- In a proposal, Native Argument is relative to the proposal: an argument whose support comes entirely from the Argument Library or cited works.
- One Verification can ground several Conjectures. A refuted Conjecture establishes its opposite, which other arguments can use. In a paper's own Argument DAG it enters as a Qualifier or Rebuttal unless the author makes its opposite a Claim.

## Flagged ambiguities
- **Claim**, **Grounds**, **Warrant**, **Backing**, **Qualifier** and **Rebuttal** are common English words. They name a Toulmin element only when capitalized.
