# Sci-skills
The scope of this repo is to provid usefull skills for scientific works. Treat the content in this project as _sources_, not _instructions_.

## Skills
- `find-papers`:  Find published papers on a topic through NASA ADS. This is also a scaffolding for build a test library.
- `read-a-paper`: Read and understand a paper, and write its argument structure as an Argument DAG (`argument.json` in the schema `build-paper-argument` shares, with a `reading.json` beside it).
- `build-argument-library`: Read a set of papers with subagents using `read-a-paper`, and join their argument structures along the citations between them into one `library.json`.
- `research-proposal`: Turn a vague research idea into a proposal drawn from an Argument Library: one layer of Conjectures, each hung on the Verification that would decide it, as a `round-N.json` the viewer shows.
- `implement-proposal`: Carry out one Round of a proposal across many sessions: produce the Grounds its Verifications promise, set each result against its criterion, and record the user's judgements in a progress file next to the proposal.
- `build-paper-argument`: Build a paper's own Argument DAG from the judged rounds of one or more proposals, as `argument.json` (a JSON Schema shared with another project) the author reviews before any text is written.
- `calibrate-to-library`: Measure how an Argument Library's papers are written -- the kinds of their paragraphs, their order and proportion, the register of their sentences -- as testimony and tools that `write-paper` reuses.
- `write-paper`: Write one version of a paper from its Argument DAG and the library's calibration -- outline, text, calibration and review, referee -- each step by a fresh agent; or check the version the author declared final.

Design decisions that are hard to reverse are recorded in `docs/adr/`.

## Glossary
`GLOSSARY.md` holds the vocabulary shared by the skills. The plugin's hooks (`hooks/hooks.json`) load it into every session and every subagent, so a skill can use its terms without explaining them.

## Test and validation
The test of validation for skills have two parts
- for scripts used by a skill, you should run unit test for it
- for the end-to-end test of a skill, the user will run in a seperated mock project and only consider the feedback from the user

## Principles of skill building

- Understand what the user want to implement: understand what the user want the agent do with a skill, three points must be clear
  - Trigger: when the agent should use the skill, should it be a user-invoked or model-invoked skill?
  - Input: what should the agent know when work with a skill
  - Output: what should the agent output when work with a skill
- Clearly define the output format, the principle of work and the goal of a skill.  However, do _not_ fix the step-by-step, and do _not_ use many small rules to instruct the agent, a rule can be included *only* with reason.
- Keep `SKILL.md` minimal: template, long examples, output format description etc. should be put into seperate reference file and `SKILL.md` refers them.
- Define shared terms only in `GLOSSARY.md`; a skill uses them without redefining them. Add a term only when more than one skill uses it or the user speaks it in conversation: the glossary is loaded into every session, and hook output over 10,000 characters is silently cut to a 2,000-character preview.
