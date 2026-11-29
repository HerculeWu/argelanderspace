# Proposal output
Round N's proposal is `proposals/<name>/round-N.json`, in this repo's own format, fixed by [schema/proposal.schema.json](schema/proposal.schema.json). It is not the shared argument schema: a proposal holds Verifications, Conjectures and outlook, which that schema has no place for. Its argument cards use that schema's field names, so `read-a-paper`'s element tests and the same viewer read both. The field names and markers below stay exactly as written: the user finds the same thing in the same place every round, and `implement-proposal` and `build-paper-argument` read them.

```json
{
  "version": 1,
  "name": "tail-treatment-compare",
  "round": 2,
  "goal": { "question": "…", "object": "…", "levers": "…", "quantities": "…", "notes": "…" },
  "cards": [ … ],
  "edges": [ { "from": "V1", "to": "C1", "role": "grounds" } ]
}
```

`name` is the proposal's directory, `round` the N of its file name. Text is markdown and may hold `$math$`.

## Layout
[viewer.html](../build-paper-argument/viewer.html) draws the proposal bottom to top, in the same direction as `read-a-paper`, by `kind`:

1. library cards;
2. the proposal's own established arguments, and the Verifications;
3. Conjectures;
4. outlook;
5. the goal.

Costly Verifications, ⚠ exceptions and `Rebuttal` edges are marked in colour; no position or colour is stored in the file.

## Naming a library card
A library card is named by its id in `library.json`, `<paper key>:<card id>`: as the `id` of a `library` card, and in backticks inside any text. `check` looks every such name up in the library, because a reference to a card that does not exist is the quietest error this skill can make. Keep backticked `word:word` for card names only.

## Goal
```json
"goal": {
  "question": "How do … change …? — *said by the user*",
  "object": "tidal tails of open clusters — *said by the user*",
  "levers": "- T1 / T2 / T3 — *said by the user*",
  "quantities": "- tail width (`Weis2025:tail-robust`) — *drawn from the library*",
  "notes": "**Novelty is judged against the library only; no literature outside it was searched.**\n\nAligned on <date> · opened <n> of <M> papers (see table.md)"
}
```
Each item carries its source: *said by the user*, *drawn from the library* or *inferred by the agent*. Several readings agreed in step 1 are listed in `notes` as (a), (b), …. The goal is named `goal` by edges.

## Cards
Every card has `id` and `kind`; `title`, `tags` and `from_round` where they apply. A card carried over from round k has `from_round: k`. A field the user added that the format has no place for is kept under `extra`, as `{ "label", "text" }`.

The cards of the proposal's own arguments and its Conjectures are put to the tests of `../read-a-paper/elements.md`, as a read paper's are: the Claim, Grounds, Warrant and Backing tests apply as written. Their Qualifier and Rebuttal are the proposal's own, not quotes from a paper, and a Conjecture's Rebuttal is its criterion.

### Library card
```json
{ "id": "Gieles2021:A_setup", "kind": "library", "category": "intermediate", "summary": "one sentence of what the card says" }
```
`category` is `native`, `end` or `intermediate`, as the library has it. The summary stands for the library card, which stays the authority. When the support the proposal uses is a reader's inference rather than the paper's words -- a Warrant marked `(implicit)`, or a reference marked "Uncited, taken as standard" -- add `"inference": true`.

### The proposal's own argument
Motivation, discussion, benchmark, or a result from an earlier round:

| `kind` | id | `title` |
|---|---|---|
| `motivation` | `M1` | |
| `discussion` | `D1` | what conflicts |
| `benchmark` | `B1` | what can be compared |
| `result` | `R1` | (with `from_round`) |

Then `claim`, `grounds` (`[{ "text", "source" }]`, `source` where an item rests on one card or file), `warrant`, and `backing`, `qualifier`, `rebuttal` where needed; `warrant_implicit: true` when the library leaves the rule unstated.
- Two library cards that conflict and do not cite each other become a discussion argument naming both.
- A result from an earlier round -- a Conjecture that held, or the opposite of one that failed -- has Grounds pointing to the file that holds the result.

### Verification
```json
{ "id": "V1", "kind": "verification", "cost": "costly", "design": "…", "needs": [{ "met": true, "text": "… (`sims/…`)" }], "yields": "…",
  "scale": "…", "yardstick": "…", "for_user": ["…"] }
```
- `cost`: `costly` or `cheap`.
- `design`: what is done, as an argument: supported by edges from library cards and benchmarks.
- `needs`: one item each, `met` true or false, with where it comes from (a file of the project, or *said by the user*).
- `yields`: the quantities or plots it produces.

A costly Verification also has:
- `scale`: the scale, compared with the limits the project states, or **cannot tell**.
- `yardstick`: the yardstick, and the runs in the design that produce it.
- `for_user`: every choice in the design without support.

A library argument against the design is a `rebuttal` edge into the card.

### Conjecture
```json
{ "id": "C1", "kind": "conjecture", "tags": ["shallow", "benchmark"],
  "claim": "In V1, the tail's number-density profile along the orbit under treatment 1 differs from `Gieles2021:A_setup` by less than σ_seed.",
  "warrant": "…", "qualifier": "…",
  "criterion": "a deviation above 2σ_seed in any distance bin refutes it.",
  "effect_size": "…", "holds": "…", "fails": "…" }
```
- The Verification it hangs on feeds it by a `grounds` edge.
- `tags`: `shallow`, `benchmark`, `bet`, `⚠ not shallow`.
- `claim`: one decidable sentence: what is measured, what it is compared with, which direction.
- `criterion`: the result that would refute it, stated now.
- `effect_size`: an estimate with the card id it rests on, or **unknown**.
- `holds` / `fails`: what each outcome establishes. A costly Verification needs at least one Conjecture tagged `shallow` with both; other Conjectures may have `holds` only.
- When no library card can be named for it, the Warrant or Qualifier says **The library has nothing to say here.**

**The exception.** When a costly Verification can have no shallow Conjecture, its Conjecture is tagged `⚠ not shallow`, with `exception` saying why.

### Outlook
```json
{ "id": "O1", "kind": "outlook", "costly": false, "text": "what it would do", "lacks": "what it still lacks" }
```
An outlook that would be a costly Verification has `costly: true`. Outlook carries no commitment.

## Edges
- `{ "from", "to", "role" }`, from the Claim that is used to the argument that uses it; `role` is `grounds`, `warrant`, `backing` or `rebuttal`. A Verification feeds each of its Conjectures as `grounds`.
- An edge from a Conjecture to the argument its outcome would feed adds `"outcome": "holds"` or `"fails"`.

## Wording of gaps
A gap is written with its scope: "not in the library", "none of the N papers opened mentions it", and "no card mentions it" when the full text was not available.

## Check
`scripts/proposal.mjs` sits next to this file and needs Node 18+:

```bash
node <skill-dir>/scripts/proposal.mjs check <round-N.json> <library.json>
```

It validates the file against the schema first, and reports only the schema's problems when there are any. Then it confirms that:
- ids are unique, every edge joins two cards (or the goal), none repeats, and only an edge from a Conjecture carries an outcome;
- every library card, and every backticked `<paper key>:<card id>`, is a card of the library, with the library's category;
- every argument and Conjecture has a Warrant, and every argument its Grounds;
- every Conjecture hangs on a Verification;
- every costly Verification grounds a Conjecture tagged `shallow` with both `holds` and `fails`, or one tagged `⚠` with its `exception`.

It prints `ok <path>`, or every problem as `error: <reason>` with a non-zero exit. It also prints `warning:` lines that do not fail it: a Claim with a causal connector or a semicolon, a Warrant naming a model or figure. Each names a card to put to the tests of `../read-a-paper/elements.md` again: fix it, or leave it where the card passes them as written.

## Rounds written as canvases
Rounds written before proposals were JSON are Obsidian canvases. Convert each once, and keep the canvas:

```bash
node <skill-dir>/scripts/proposal.mjs convert <round-N.canvas>
```

It writes `round-N.json` beside the canvas and never overwrites one. Card ids, and the text of every Design, Claim and criterion, stay as they were, so the progress records' fingerprints still hold. It prints a `note:` for each field kept under `extra` and each canvas node or edge it left out; look at those.
