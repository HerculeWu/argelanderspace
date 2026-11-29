/**
 * A synthetic Project with proposals (sci-skills-alignment ticket 12): the files an external agent would leave with
 * sci-skills, all invented here (nothing of anyone's research), in the formats the pinned scripts check
 * (`research-proposal/proposal-output.md`, `implement-proposal/progress-format.md`). Used by the tests of the read, the
 * routes and the watcher, and by the browser evidence script (Node strips the types of this file: keep it to erasable
 * syntax, with only `node:` imports).
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Upstream's fingerprint: `sha256:` and 8 hex digits of the whitespace-collapsed text. */
const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();
export const fingerprint = (...parts: string[]): string =>
  `sha256:${createHash("sha256").update(parts.map(collapse).join("\n")).digest("hex").slice(0, 8)}`;

const LIBRARY = {
  version: 1,
  papers: [{ key: "Alpha2020" }, { key: "Beta2022" }, { key: "Gamma2023" }],
  arguments: [
    {
      id: "Alpha2020:A_setup",
      paper: "Alpha2020",
      kind: "method",
      title: "Synthetic setup",
      claim: "A synthetic setup reproduces the profile.",
    },
    {
      id: "Alpha2020:e-main",
      paper: "Alpha2020",
      kind: "end",
      title: "Profile law",
      claim: "The profile follows a synthetic power law.",
    },
    {
      id: "Beta2022:n-law",
      paper: "Beta2022",
      kind: "native",
      title: "Established scaling",
      claim: "A scaling law is established for the synthetic quantity.",
    },
    {
      id: "Beta2022:e-main",
      paper: "Beta2022",
      kind: "end",
      title: "Width law",
      claim: "The width grows with the synthetic parameter.",
    },
    {
      id: "Gamma2023:e-bench",
      paper: "Gamma2023",
      kind: "end",
      title: "Benchmark width",
      claim: "A reference width is reported for the synthetic setup.",
    },
  ],
  figures: [],
  edges: [{ from: "Alpha2020:A_setup", to: "Beta2022:e-main", role: "backing", cross: true }],
};

const GOAL = {
  question: "Do the synthetic treatments change the width of the structure? — *said by the user*",
  object: "the synthetic structure — *said by the user*",
  levers: "- treatments T1 / T2 / T3 — *said by the user*",
  quantities: "- width (`Beta2022:e-main`) — *drawn from the library*",
  notes:
    "**Novelty is judged against the library only; no literature outside it was searched.**\n\nAligned on 2026-11-02 · opened 3 of 3 papers (see table.md)",
};

const lib = (id: string, category: "native" | "end" | "intermediate", summary: string) => ({
  id,
  kind: "library",
  category,
  summary,
});

const ROUND_1 = {
  version: 1,
  name: "tail-widths",
  round: 1,
  goal: GOAL,
  cards: [
    lib("Alpha2020:A_setup", "intermediate", "A synthetic setup reproduces the profile."),
    {
      id: "M1",
      kind: "motivation",
      claim: "No paper of the library compares the treatments.",
      grounds: [{ text: "table.md F1 lists no comparison." }],
      warrant: "If no paper measures a difference, the library cannot say whether it exists.",
    },
    {
      id: "V1",
      kind: "verification",
      cost: "cheap",
      design: "Run T1 and T2 as `Alpha2020:A_setup` does and measure the width.",
      needs: [{ met: true, text: "the synthetic code (`sims/code`)" }],
      yields: "the widths",
    },
    {
      id: "C1",
      kind: "conjecture",
      tags: ["shallow", "benchmark"],
      claim:
        "In V1, the width under T1 equals the width of `Alpha2020:A_setup` within the scatter.",
      warrant: "The same setup gives the same width.",
      criterion: "a deviation above 2 sigma in any bin refutes it.",
      holds: "the setup is sound",
      fails: "check the setup first",
    },
  ],
  edges: [
    { from: "Alpha2020:A_setup", to: "V1", role: "backing" },
    { from: "V1", to: "C1", role: "grounds" },
    { from: "C1", to: "M1", role: "backing", outcome: "holds" },
    { from: "M1", to: "goal", role: "grounds" },
  ],
};

const round1Card = (id: string) =>
  ROUND_1.cards.find((c) => c.id === id) as unknown as Record<string, string>;
const DESIGN_V1 = round1Card("V1")?.design as string;
const CLAIM_C1 = [
  round1Card("C1")?.claim as string,
  round1Card("C1")?.criterion as string,
] as const;

const RECORD_1 = `# Progress · tail-widths · round 1

Proposal: \`round-1.json\` · started 2026-11-02 · written by the agent; the user may edit it, the file wins over memory.

## Verifications

### V1 · done
**design**: ${fingerprint(DESIGN_V1)} (at in progress, 2026-11-03)
**Decided**
- k = 10 seeds. — user, 2026-11-03: "ten is enough here."
**Results**
- \`analysis/out/v1_widths.csv\`
**Deviations**
- agent: Design silent on bin width; chose 0.5 kpc.

## Conjectures

### C1 · held
**claim + criterion**: ${fingerprint(...CLAIM_C1)} (at result in, 2026-11-08)
**Result**: max deviation 1.2 sigma in the 4 kpc bin (criterion: a deviation above 2 sigma in any bin refutes it) · refuting condition: not met. \`analysis/out/v1_widths.csv\`
**User**: 2026-11-09: "C1 holds, the setup is sound."

## Log

- 2026-11-02 · Record created from the proposal: 1 Verification not started, 1 Conjecture open.
- 2026-11-09 · round handed over
`;

const ROUND_2 = {
  version: 1,
  name: "tail-widths",
  round: 2,
  goal: GOAL,
  cards: [
    lib("Alpha2020:A_setup", "intermediate", "A synthetic setup reproduces the profile."),
    lib("Beta2022:n-law", "native", "A scaling law is established for the synthetic quantity."),
    lib("Gamma2023:e-bench", "end", "A reference width is reported for the synthetic setup."),
    {
      id: "M1",
      kind: "motivation",
      claim: "The library gives a width law but no test across treatments.",
      grounds: [{ text: "`Beta2022:e-main` states the law for one treatment only." }],
      warrant: "A law stated for one treatment does not say how another treatment changes it.",
    },
    {
      id: "D1",
      kind: "discussion",
      title: "two widths disagree",
      claim:
        "`Gamma2023:e-bench` and `Alpha2020:e-main` report widths that differ by a factor and do not cite each other.",
      grounds: [{ text: "The two Claims put the width at different values." }],
      warrant:
        "Two reports that disagree and do not cite each other leave the difference unexplained.",
    },
    {
      id: "B1",
      kind: "benchmark",
      title: "reference width",
      claim: "The reference width of the setup can be compared with `Gamma2023:e-bench`.",
      grounds: [{ text: "`Gamma2023:e-bench` reports it." }],
      warrant: "A reported width is a value a rerun can be set against.",
    },
    {
      id: "R1",
      kind: "result",
      from_round: 1,
      claim: "T1 reproduces the setup's width within 2 sigma.",
      grounds: [{ text: "round 1, C1 held.", source: "proposals/tail-widths/round-1.progress.md" }],
      warrant: "A held Conjecture establishes what it claimed.",
    },
    {
      id: "V1",
      kind: "verification",
      cost: "costly",
      design:
        "Run T1, T2 and T3 for 400 time units with 10 seeds each, and measure the width after 200 units.",
      needs: [
        { met: true, text: "the synthetic code (`sims/code`)" },
        { met: false, text: "a storage allocation for 30 runs" },
      ],
      yields: "the width of each treatment at 200 and 400 units",
      scale: "30 runs of about 4 hours on 16 cores; the project states 2000 core hours: fits.",
      yardstick: "the seed-to-seed scatter, from the 10 seeds of each treatment",
      for_user: [
        "whether to keep the shift after removal or drop it",
        "which treatment is the control",
      ],
    },
    {
      id: "V2",
      kind: "verification",
      cost: "cheap",
      design:
        "Re-analyse the round-1 snapshots with the new bin width and compare with `Gamma2023:e-bench`.",
      needs: [{ met: true, text: "the round-1 snapshots (`sims/r1`)" }],
      yields: "the width profile per bin",
    },
    {
      id: "V3",
      kind: "verification",
      cost: "cheap",
      design: "Fit the width law of `Beta2022:n-law` to the V2 profile.",
      needs: [{ met: false, text: "the V2 profile" }],
      yields: "the fitted exponent",
    },
    {
      id: "C1",
      kind: "conjecture",
      tags: ["shallow", "benchmark"],
      claim: "In V2, the width profile under T1 matches `Gamma2023:e-bench` within the scatter.",
      warrant: "The same setup gives the same width.",
      criterion: "a deviation above 3 sigma in any bin refutes it.",
      holds: "the benchmark is reproduced",
      fails: "the two reports disagree for a reason V2 does not explain",
    },
    {
      id: "C2",
      kind: "conjecture",
      tags: ["shallow"],
      claim: "In V2, the width is monotonic in the bin distance.",
      warrant: "Tails widen away from the source.",
      criterion: "a non-monotonic step above 1 sigma refutes it.",
      holds: "the profile is monotonic",
      fails: "the profile has structure",
    },
    {
      id: "C3",
      kind: "conjecture",
      tags: ["shallow"],
      claim:
        "In V1, the width under T2 differs from the width under T1 by more than the seed scatter.",
      warrant: "A treatment that matters moves the width beyond noise.",
      criterion: "a difference below 1 sigma refutes it.",
      holds: "T2 changes the width",
      fails: "T2 does not matter at this resolution",
      effect_size: "unknown",
    },
    {
      id: "C4",
      kind: "conjecture",
      tags: ["bet"],
      claim: "In V1, the width under T3 differs from the width under T1 by more than 3 sigma.",
      warrant: "A strong treatment moves the width well beyond noise.",
      criterion: "a difference below 2 sigma refutes it.",
      holds: "T3 changes the width strongly",
      qualifier: "The library has nothing to say here.",
    },
    {
      id: "C5",
      kind: "conjecture",
      claim: "In V3, the fitted exponent agrees with `Beta2022:n-law` within its error.",
      warrant: "A law that held for one treatment holds for the reference treatment.",
      criterion: "a deviation above 2 errors refutes it.",
    },
    {
      id: "O1",
      kind: "outlook",
      costly: true,
      text: "Repeat with a second synthetic parameter.",
      lacks: "the allocation for 30 more runs",
    },
  ],
  edges: [
    { from: "Alpha2020:A_setup", to: "V1", role: "backing" },
    { from: "Beta2022:n-law", to: "V3", role: "backing" },
    { from: "Gamma2023:e-bench", to: "B1", role: "grounds" },
    { from: "Gamma2023:e-bench", to: "D1", role: "grounds" },
    { from: "B1", to: "V2", role: "backing" },
    { from: "R1", to: "V2", role: "grounds" },
    { from: "V1", to: "C3", role: "grounds" },
    { from: "V1", to: "C4", role: "grounds" },
    { from: "V2", to: "C1", role: "grounds" },
    { from: "V2", to: "C2", role: "grounds" },
    { from: "V3", to: "C5", role: "grounds" },
    { from: "C1", to: "V1", role: "backing", outcome: "holds" },
    { from: "C3", to: "goal", role: "grounds", outcome: "holds" },
    { from: "C2", to: "M1", role: "backing", outcome: "holds" },
    { from: "M1", to: "goal", role: "grounds" },
    { from: "D1", to: "goal", role: "backing" },
    { from: "O1", to: "goal", role: "grounds" },
  ],
};

const card = (id: string) => ROUND_2.cards.find((c) => c.id === id) as Record<string, string>;
const claimOf = (id: string) => [card(id).claim as string, card(id).criterion as string] as const;

const RECORD_2 = `# Progress · tail-widths · round 2

Proposal: \`round-2.json\` · started 2026-11-20 · written by the agent; the user may edit it, the file wins over memory.

## Verifications

### V1 · not started
**Decided**
- ✗ a storage allocation for 30 runs → open
- whether to keep the shift after removal or drop it → open
- which treatment is the control — user, 2026-11-21: "T1 is the control."

### V2 · in progress
**on**: \`analysis/out/v2_profile.csv\` (T1 and T2 done; T3 running)
**design**: ${fingerprint(card("V2").design as string)} (at in progress, 2026-11-22)
**Decided**
- bin width 0.5 kpc — user, 2026-11-22: "keep the round-1 bins."
**Results**
- T1: \`analysis/out/v2_profile_t1.csv\`
**Deviations**
- agent: Design silent on the outlier cut; chose 5 sigma.

### V3 · waiting
**on**: \`V2 (profile)\`
**Decided**

## Conjectures

### C1 · result in
**claim + criterion**: ${fingerprint(...claimOf("C1"))} (at result in, 2026-11-25)
**Result**: max deviation 1.9 sigma at 6 kpc (criterion: a deviation above 3 sigma in any bin refutes it) · refuting condition: not met. \`analysis/out/v2_profile_t1.csv\`

### C2 · result in
**claim + criterion**: ${fingerprint(...claimOf("C2"))} (at result in, 2026-11-26)
**Result**: one non-monotonic step of 1.4 sigma at 8 kpc (criterion: a non-monotonic step above 1 sigma refutes it) · refuting condition: met. \`analysis/out/v2_profile_t1.csv\`

### C3 · open

### C4 · open

### C5 · open

## Log

- 2026-11-20 · Record created from the proposal: 3 Verifications not started, 5 Conjectures open.
- 2026-11-22 · V2 started with the round-1 bins. · Next: V3 fit when V2 is done. · Observed: the outlier cut matters for the last bin.
- 2026-11-26 · C1 and C2 results are in.
`;

const TABLE = `# Papers opened

| Key | Opened | What it gives |
|---|---|---|
| Alpha2020 | yes | the synthetic setup |
| Beta2022 | yes | the width law |
| Gamma2023 | yes | a reference width |

F1: no paper compares the treatments.
`;

/** A second proposal with defects the check finds: a library card that is not in the library, a Conjecture without a Verification. */
const ROUND_DEFECTS = {
  version: 1,
  name: "defects",
  round: 1,
  goal: {
    question: "Is the dangling card marked?",
    object: "a synthetic object",
    levers: "none",
    quantities: "",
    notes: "",
  },
  cards: [
    lib("Delta2024:gone", "end", "A card of a paper that left the library."),
    lib("Alpha2020:A_setup", "intermediate", "A synthetic setup reproduces the profile."),
    {
      id: "V1",
      kind: "verification",
      cost: "cheap",
      design: "Do something cheap.",
      needs: [],
      yields: "a number",
    },
    {
      id: "C1",
      kind: "conjecture",
      claim: "The number is above 1 because the setup is sound; it is also stable.",
      warrant: "A sound setup gives a high number.",
      criterion: "a number below 1 refutes it.",
    },
  ],
  edges: [{ from: "Alpha2020:A_setup", to: "V1", role: "backing" }],
};

export interface SampleOptions {
  /** The data directory's folder name inside the Project (default `literatures`, the real Project's). */
  dataDirName?: string;
  /** Also write the files that are broken in each way the read reports. */
  broken?: boolean;
}

/** Write `proposals/` (and the argument library's `library.json` the check reads) under a Project folder. */
export function writeSampleProject(root: string, options: SampleOptions = {}): void {
  const put = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  put(`${options.dataDirName ?? "literatures"}/argument-library/library.json`, json(LIBRARY));
  put("proposals/tail-widths/round-1.json", json(ROUND_1));
  put("proposals/tail-widths/round-1.progress.md", RECORD_1);
  put("proposals/tail-widths/round-2.json", json(ROUND_2));
  put("proposals/tail-widths/round-2.progress.md", RECORD_2);
  put("proposals/tail-widths/table.md", TABLE);
  put("proposals/defects/round-1.json", json(ROUND_DEFECTS));
  put("proposals/not-yet/round-1.json", json({ ...ROUND_1, name: "not-yet" }));
  put("analysis/out/v2_profile_t1.csv", "bin_kpc,width_kpc\n2,0.31\n4,0.42\n6,0.55\n");
  if (options.broken) {
    put("proposals/future/round-1.json", json({ ...ROUND_1, name: "future", version: 2 }));
    put(
      "proposals/schema-bad/round-1.json",
      json({ ...ROUND_1, name: "schema-bad", cards: [{ id: "V1", kind: "verification" }] })
    );
    put("proposals/not-json/round-1.json", "{ this is not json");
    put("proposals/bad-record/round-1.json", json({ ...ROUND_1, name: "bad-record" }));
    put(
      "proposals/bad-record/round-1.progress.md",
      "# Progress · bad-record · round 1\n\n## Verifications\n\n### V1 · started\n\n## Conjectures\n\n## Log\n"
    );
    put("proposals/canvas/round-1.canvas", json({ nodes: [], edges: [] }));
  }
}

export const SAMPLE = { ROUND_1, ROUND_2, RECORD_1, RECORD_2, LIBRARY };
