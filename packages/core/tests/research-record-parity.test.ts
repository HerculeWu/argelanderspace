/**
 * `parseProgressRecord` (core `research/record.ts`) is written after upstream's `progress.mjs` (`parseRecord`, `field`,
 * `listField`, the heading and section rules of `checkRecord`), not copied from it. This test is what keeps the two from
 * drifting apart: the bundled script itself is run over upstream's own sample record (the `RECORD` of upstream's
 * `progress.test.mjs`, commit 46f4b76 of the pinned `PINNED.json`, copied below), over the example layout in
 * `progress-format.md`, over what `initialRecord` writes, and over 25 malformed or odd variants, and for every card and every
 * field our parser's answer must equal the one the script's exported functions give. A variant upstream's structural
 * checks refuse must be refused here with the same messages. `listField` and `JUDGED` are not exported upstream, so their
 * source is taken out of the script's text and run as it is.
 *
 * `go` and `→ open` are our reading of what `progress-format.md` says of **Decided** (`- go — user, <date>: "…"` and
 * `→ open` on an item not yet decided); the table at the end pins both against the shapes upstream's own text uses.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  CONJECTURE_STATUSES,
  JUDGED_STATUSES,
  REFUTING_CONDITIONS,
  VERIFICATION_STATUSES,
} from "@argelanderspace/contracts";
import { describe, expect, it } from "vitest";
import { parseProgressRecord } from "../src/research/record.js";

const SCRIPT_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../sci-skills/skills/implement-proposal"
);
const SCRIPT = join(SCRIPT_DIR, "scripts/progress.mjs");
const FORMAT = readFileSync(join(SCRIPT_DIR, "progress-format.md"), "utf8");
const SOURCE = readFileSync(SCRIPT, "utf8");
// biome-ignore lint/suspicious/noExplicitAny: an untyped upstream module, exercised by name
const up: any = await import(pathToFileURL(SCRIPT).href);

/** Upstream's private `listField`, as written in the script (the lines `- …` of a bold-only list, or null). */
const listFieldSource = SOURCE.slice(
  SOURCE.indexOf("function listField("),
  SOURCE.indexOf("\n}\n", SOURCE.indexOf("function listField(")) + 2
);
const upListField: (body: string[], label: string) => string[] | null = new Function(
  `return ${listFieldSource}`
)();
const upJudged: string[] = JSON.parse(/const JUDGED = (\[[^\]]*\]);/.exec(SOURCE)?.[1] ?? "[]");

/** `RECORD` of upstream's progress.test.mjs (sci-skills @ 46f4b76), with its fingerprint placeholders filled in. */
const UPSTREAM_RECORD = `# Progress · tails · round 1

Proposal: \`round-1.json\` · started 2026-10-15 · written by the agent; the user may edit it, the file wins over memory.

## Verifications

### V1 · waiting
**on**: \`sims/r1-v1/status.json\`
**design**: sha256:12345678 (at in progress, 2026-10-16)
**Decided**
- k = 10 seeds. — user, 2026-10-16
- go — user, 2026-10-16: "go"
**Results**
- (none yet)

### V2 · dropped
**Decided**
- dropped — user, 2026-10-20: "Not this round."

## Conjectures

### C1 · held
**claim + criterion**: sha256:abcdef12 (at result in, 2026-10-29)
**Result**: 1.42 (criterion: a difference within 2 SE refutes it) · refuting condition: not met. \`analysis/out/c1.csv\`
**User**: 2026-10-30: "C1 holds."

### C2 · not done
**User**: 2026-10-30: "Drop the rest."

## Log

- 2026-10-15 · Record created from the proposal. · Next: V1.
- 2026-10-30 · round handed over
`;

/** The layout example of progress-format.md (the fenced markdown block). */
const FORMAT_EXAMPLE = /```markdown\n([\s\S]*?)\n```/.exec(FORMAT)?.[1] ?? "";

const INIT_CARDS = [
  { id: "V1", card: {} },
  { id: "V2", card: {} },
  { id: "C1", card: {} },
  { id: "C2", card: {} },
  { id: "C3", card: {} },
];
const INIT = up.initialRecord(
  "tails",
  2,
  INIT_CARDS,
  new Map([
    ["C1", { k: 1, match: "C6 · held", status: "held" }],
    ["C2", { k: 1, match: null, status: "" }],
  ]),
  "2026-11-01"
);

const B = UPSTREAM_RECORD;
const CASES: Record<string, string> = {
  upstreamSample: B,
  formatExample: FORMAT_EXAMPLE,
  initialRecord: INIT,
  crlf: B.replace(/\n/g, "\r\n"),
  noTrailingNewline: B.trimEnd(),
  cjk: B.replace('"C1 holds."', '"C1 成立，符合预期。"'),
  bom: `﻿${B}`,
  leadingBlank: `\n\n${B}`,
  noLog: B.replace(/## Log[\s\S]*$/, ""),
  emptyConjectures: B.replace(/## Conjectures[\s\S]*?## Log/, "## Conjectures\n\n## Log"),
  waitingNoOn: B.replace("**on**: `sims/r1-v1/status.json`\n", ""),
  badLog: B.replace("- 2026-10-15 ·", "* 2026-10-15 ·"),
  heldNoUser: B.replace('**User**: 2026-10-30: "C1 holds."\n', ""),
  statusTrailingSpace: B.replace("### V1 · waiting", "### V1 · waiting  "),
  statusCase: B.replace("### V1 · waiting", "### V1 · Waiting"),
  doubleSpaceDot: B.replace("### V1 · waiting", "### V1  ·  waiting"),
  tabHeading: B.replace("### V1 · waiting", "###\tV1 · waiting"),
  h4Inside: B.replace("**Results**", "#### note\n**Results**"),
  sectionTrailing: B.replace("## Verifications", "## Verifications   "),
  extraSection: B.replace("## Log", "## Notes\n\n## Log"),
  emptyFile: "",
  onlyTitle: "# Progress · tails · round 1\n",
  duplicateV: B.replace("### V2 · dropped", "### V1 · dropped"),
  leadingZeroId: B.replace("### V2 · dropped", "### V02 · dropped"),
  titleIndented: B.replace("# Progress", "  # Progress"),
  sectionsSwapped: B.replace("## Verifications", "## TMP")
    .replace("## Conjectures", "## Verifications")
    .replace("## TMP", "## Conjectures"),
  // field shapes: a wrapped Result, an indented label, a label with no colon, an empty field, a list item without text
  wrappedResult: B.replace(
    "**Result**: 1.42 (criterion",
    "**Result**: 1.42\n  continued here (criterion"
  ),
  indentedLabel: B.replace("**on**:", "   **on**:"),
  emptyOn: B.replace("**on**: `sims/r1-v1/status.json`", "**on**:"),
  decidedAfterResults: B.replace(
    '**Decided**\n- k = 10 seeds. — user, 2026-10-16\n- go — user, 2026-10-16: "go"\n**Results**\n- (none yet)',
    '**Results**\n- (none yet)\n**Decided**\n- k = 10 seeds. — user, 2026-10-16\n- go — user, 2026-10-16: "go"'
  ),
  starBullets: B.replace("- k = 10 seeds.", "* k = 10 seeds.").replace(
    "- (none yet)",
    "* (none yet)"
  ),
  blankInList: B.replace("**Decided**\n- k", "**Decided**\n\n- k"),
  deviationsOnly: B.replace(
    "**Results**\n- (none yet)",
    "**Results**\n- (none yet)\n**Deviations**\n- agent: Design silent on X; chose Y"
  ),
  userMultiline: B.replace('"C1 holds."', '"C1 holds,\nthe rest wrapped."'),
  fromRound: B.replace(
    "### C2 · not done\n",
    "### C2 · not done\n**from round 1**: C6 · open · results: (none)\n"
  ),
  bigNumbers: B.replace("### V2 · dropped", "### V10 · dropped"),
};

const STRUCTURAL = (problem: string): boolean =>
  !/ is [^ ]+( [^ ]+)? but has no |Log line does not start/.test(problem);

describe("the progress record parser agrees with upstream's progress.mjs", () => {
  for (const [name, text] of Object.entries(CASES)) {
    it(`${name}: same verdict on the structure, same cards, same fields`, () => {
      const rec = up.parseRecord(text);
      const structural: string[] = up.checkRecord(rec).filter(STRUCTURAL);
      const mine = parseProgressRecord(text);
      expect(mine.ok).toBe(structural.length === 0);
      if (!mine.ok) {
        expect(mine.messages).toEqual(structural);
        return;
      }
      const record = mine.record;
      expect(record.title).toBe(rec.title.trim());
      expect(record.log).toEqual(rec.log.map((l: { text: string }) => l.text.trim()));
      const order = (a: { id: string }, b: { id: string }) =>
        (a.id[0] === "V" ? 0 : 1) - (b.id[0] === "V" ? 0 : 1) ||
        Number(a.id.slice(1)) - Number(b.id.slice(1));
      const cards = (rec.cards as Array<{ id: string; status: string; body: string[] }>).sort(
        order
      );
      const mineCards = [...record.verifications, ...record.conjectures];
      expect(mineCards.map((c) => `${c.id}:${c.status}`)).toEqual(
        cards.map((c) => `${c.id}:${c.status}`)
      );
      for (const card of cards) {
        const body = card.body.join("\n");
        if (card.id.startsWith("V")) {
          const v = record.verifications.find((x) => x.id === card.id);
          expect(v?.on).toBe(up.field(body, "on"));
          expect(v?.design).toBe(up.field(body, "design"));
          const strip = (items: string[] | null) => (items ?? []).map((l) => l.slice(2));
          expect(v?.decided.map((d) => d.text)).toEqual(strip(upListField(card.body, "Decided")));
          expect(v?.results).toEqual(strip(upListField(card.body, "Results")));
          expect(v?.deviations).toEqual(strip(upListField(card.body, "Deviations")));
        } else {
          const c = record.conjectures.find((x) => x.id === card.id);
          expect(c?.result).toBe(up.field(body, "Result"));
          expect(c?.fingerprint).toBe(up.field(body, "claim + criterion"));
          expect(c?.user).toBe(up.field(body, "User"));
        }
      }
      // handed over: upstream's `status` line for a proposals folder holding exactly this record
      const cs = cards.filter((c) => /^C\d+$/.test(c.id));
      const upHanded = cs.length > 0 && cs.every((c) => upJudged.includes(c.status));
      expect(record.handedOver).toBe(upHanded);
    });
  }

  it("the carried-over line of initialRecord is read back (round and the text after the colon)", () => {
    const parsed = parseProgressRecord(INIT);
    if (!parsed.ok) throw new Error(parsed.messages.join("; "));
    const by = Object.fromEntries(parsed.record.conjectures.map((c) => [c.id, c.fromRound]));
    expect(by.C1).toEqual({ round: 1, text: "C6 · held · held" });
    expect(by.C2).toEqual({ round: 1, text: "→ no match" });
    expect(by.C3).toBeNull();
  });
});

describe("the vocabulary is upstream's", () => {
  it("the status words, the judged ones", () => {
    expect([...VERIFICATION_STATUSES]).toEqual(up.V_STATUSES);
    expect([...CONJECTURE_STATUSES]).toEqual(up.C_STATUSES);
    expect([...JUDGED_STATUSES]).toEqual(upJudged);
  });

  it("the refuting conditions are the three progress-format.md names", () => {
    expect(FORMAT).toContain("`refuting condition: met` or `not met`");
    expect(FORMAT).toContain("`refuting condition: cannot be read`");
    expect([...REFUTING_CONDITIONS]).toEqual(["met", "not met", "cannot be read"]);
    // and the script's own pattern for the Result line is only the label
    expect(SOURCE).toContain("refuting condition:");
  });
});

describe("go and → open, as progress-format.md writes them", () => {
  const decided = (item: string) => {
    const text = B.replace('- go — user, 2026-10-16: "go"', `- ${item}`);
    const parsed = parseProgressRecord(text);
    if (!parsed.ok) throw new Error(parsed.messages.join("; "));
    return parsed.record.verifications[0]?.decided.at(-1);
  };

  it.each([
    ['go — user, 2026-10-16: "Go for V1."', { go: true, open: false }],
    ["go — user, 2026-10-16", { go: true, open: false }],
    ["go → open", { go: false, open: true }],
    ["✗ storage → open", { go: false, open: true }],
    ["✗ storage → open  ", { go: false, open: true }],
    // a decision whose words merely begin with "go" is not the go
    ['Go with 8 seeds instead of 10 — user, 2026-10-16: "ok"', { go: false, open: false }],
    ["go with 8 seeds instead of 10 — user, 2026-10-16", { go: false, open: false }],
    ["going to need 30 runs — user, 2026-10-16", { go: false, open: false }],
    ["k = 10 seeds. — user, 2026-10-16", { go: false, open: false }],
    // a mid-line marker still counts as open: reading a marker as "decided" would hide an item from the user
    ["storage → open, then decided — user, 2026-10-16", { go: false, open: true }],
    ["✗ storage → open.", { go: false, open: true }],
    ["✗ storage -> Open (asked 2026-11-21)", { go: false, open: true }],
    ["use an open-ended sweep — user, 2026-10-16", { go: false, open: false }],
  ])("%s", (item, expected) => {
    expect(decided(item)).toMatchObject(expected);
  });

  it("the example layout's items read as the format says", () => {
    const parsed = parseProgressRecord(FORMAT_EXAMPLE);
    if (!parsed.ok) throw new Error(parsed.messages.join("; "));
    const items = parsed.record.verifications[0]?.decided ?? [];
    expect(items.map((d) => [d.go, d.open])).toEqual([
      [false, false],
      [false, false],
      [false, true],
      [true, false],
    ]);
  });
});
