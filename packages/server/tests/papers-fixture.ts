/**
 * Synthetic Papers under a Project's `papers/` (sci-skills-alignment ticket 14), in the format `build-paper-argument` writes
 * (`argument-output.md`): all invented here. `writePapers` goes with `research-fixture.ts`'s `writeSampleProject`, whose
 * `tail-widths` round 1 holds the judgement the clean Paper cites, whose `analysis/out/v2_profile_t1.csv` is the file it names
 * and whose `library.json` holds the library card. Used by the tests and by the browser evidence script (Node strips the types
 * of this file: keep it to erasable syntax, with only `node:` imports).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const card = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: id.startsWith("e-") ? "end" : id.startsWith("n-") ? "native" : "result",
  title: `Title of ${id}`,
  claim: `The claim of ${id}.`,
  grounds: [{ text: "a measured quantity", source: "n-law" }],
  warrant: "If the widths differ by more than the scatter, the treatment changed them.",
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: [] as string[],
  cites: [] as string[],
  ...(id.startsWith("e-")
    ? {
        rank: "main",
        sentence: "The tails are narrower with the new treatment.",
        reader: "Dynamicists.",
      }
    : {}),
  ...over,
});

/** A Paper that `paper-argument check` passes: the four forms of a Ground's source, and an End carrying Rank, Sentence, Reader. */
export const CLEAN_PAPER = {
  version: 1,
  paper: { id: "tail-width", title: "Tail widths with the new treatment" },
  arguments: [
    card("n-law", { grounds: [{ text: "a textbook law", source: "Alpha2020:e-main" }] }),
    card("r-width", {
      title: "Widths within 1.2 sigma",
      claim: "The widths agree within 1.2 sigma at 4 kpc.",
      grounds: [
        {
          text: "held: max deviation 1.2 sigma in the 4 kpc bin.",
          source: "tail-widths/round-1:C1",
        },
        { text: "The widths at 4 kpc are 0.42 kpc.", source: "analysis/out/v2_profile_t1.csv" },
        { text: "The law of the native card.", source: "n-law" },
      ],
      sources: ["tail-widths/round-1:C1", "analysis/out/v2_profile_t1.csv"],
    }),
    card("e-main"),
    card("e-side", {
      rank: "side",
      sentence: "A side remark.",
      reader: "Everyone.",
      grounds: [{ text: "the result", source: "r-width" }],
    }),
  ],
  figures: [],
  edges: [
    { from: "n-law", to: "r-width", role: "warrant" },
    { from: "r-width", to: "e-main", role: "grounds" },
    { from: "r-width", to: "e-side", role: "grounds" },
  ],
};

/** A Paper `check` fails (a card nothing uses and that is no End) and flags (a title number its card does not state). */
export const FAULTY_PAPER = {
  version: 1,
  paper: { id: "faulty", title: "A Paper with problems" },
  arguments: [
    card("n-law"),
    card("r-orphan", {
      title: "Tails 26 % closer",
      claim: "The tails are closer.",
      kind: "result",
    }),
    card("e-main"),
  ],
  figures: [],
  edges: [{ from: "n-law", to: "e-main", role: "grounds" }],
};

export interface PapersOptions {
  /** Also write a Paper whose argument.json is broken in each way the read reports. */
  broken?: boolean;
}

/** Write `papers/` under a Project folder. */
export function writePapers(root: string, options: PapersOptions = {}): void {
  const put = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  put("papers/tail-width/argument.json", json(CLEAN_PAPER));
  put(
    "papers/tail-width/paper.md",
    "# Tail widths\n\nThe abstract says <b>bold</b> and <script>window.__pwned = 1</script>.\n\n- one\n- two\n"
  );
  put("papers/tail-width/v1/outline.md", "# Outline\n");
  put("papers/tail-width/v1/sections/intro.tex", "\\section{Introduction}\n");
  put("papers/faulty/argument.json", json(FAULTY_PAPER));
  put("papers/draft-only/paper.md", "Notes before any graph exists.\n");
  if (options.broken) {
    put("papers/not-json/argument.json", "{ this is not json");
    put(
      "papers/future/argument.json",
      json({ ...CLEAN_PAPER, paper: { id: "future", title: "x" }, version: 2 })
    );
    put("papers/schema-bad/argument.json", json({ version: 1, paper: { id: "schema-bad" } }));
  }
}

// ---- Versions (ticket 15) ---------------------------------------------------------------------------------------------- //

/** A small valid PDF of `pages` pages, each with a line of text (built by hand, offsets computed), for tests and the evidence script. */
export function miniPdf(pages: number, title = "A Version"): Buffer {
  const objects: string[] = [];
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i * 2} 0 R`).join(" ");
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
  for (let i = 0; i < pages; i++) {
    const content = `BT /F1 28 Tf 72 700 Td (${title} - page ${i + 1}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + i * 2} 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>`
    );
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

export const VERSION_OUTLINE = `# Outline of the versioned paper

## Introduction · Introduction

### Why the width matters

#### intro.stake
cards: e-main (Claim, Qualifier), n-law
kind: STAKE
role: headline
tone: flat
voice: we
budget: 80–120
follows: —
reader-question: Why does the tail width matter?
reader-takeaway: The width tells whether the treatment changed the tails.
context: —
- State the stake in one sentence.
- Name the object by the glossary's word.

## Results · simulation

#### results.width
cards: r-width (Claim, Grounds), e-side
kind: CASE
role: headline
tone: flat
voice: we
budget: 90–130
follows: consequence of intro.stake
reader-question: Is the width difference larger than the scatter between seeds?
reader-takeaway: The widths agree within the scatter.
figure: figures/r2/widths.png — caption states the verdict
context: —
- Give the number with its Qualifier in one sentence.

#### results.aside
cards: none
kind: CASE
role: aside
tone: hedged
voice: free
budget: 30–50
follows: consequence of results.width
reader-question: Does this hold at other masses?
reader-takeaway: Not tested.
context: ?
- Say what was not tested.

## Conclusions · Conclusions

#### conclusions.main
cards: e-main (Sentence, Qualifier), r-ghost
kind: CLOSE
role: headline
tone: flat
voice: we
budget: 60–90
follows: consequence of results.width
reader-question: What does the paper deliver?
reader-takeaway: The tails are narrower with the new treatment.
context: —
- Restate the main Sentence word for word.
`;

/** Write a Paper with Versions: v1 (every file, a classified referee report, a PDF), v2 (an unclassified report, no PDF), v3 (bad files), `final/`. */
export function writeVersionedPaper(root: string, name = "versioned"): void {
  const put = (path: string, content: string | Buffer) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const base = `papers/${name}`;
  put(
    `${base}/argument.json`,
    json({ ...CLEAN_PAPER, paper: { id: name, title: "Tail widths, versioned" } })
  );
  put(`${base}/paper.md`, "# Tail widths\n\n**Group**: simulation\n");
  put(`${base}/v1/outline.md`, VERSION_OUTLINE);
  put(
    `${base}/v1/OUTLINE-REPORT.md`,
    "# Outline report\n\n- 3 sections, 4 paragraphs\n- Reader questions in order:\n  1. Why does the tail width matter?\n\n`?` on results.aside.\n"
  );
  put(
    `${base}/v1/REPORT.md`,
    "# Report\n\nThe text has **3** pages.\n\n| copied | imitated | written |\n| --- | --- | --- |\n| 2 | 1 | 1 |\n\n<script>window.__pwned = 1</script>\n\n![remote](https://example.invalid/track.png)\n\n[a link](https://example.invalid/out)\n"
  );
  put(`${base}/v1/CALIBRATION.md`, "# Calibration\n\nPronouns resolved: 4.\n");
  put(
    `${base}/v1/REVIEW.md`,
    "# Review\n\n1. results.width: budget exceeded (text)\n2. e-main: Qualifier softened in the abstract (card)\n"
  );
  put(
    `${base}/v1/REFEREE.md`,
    "# Referee report\n\nRecommendation: major revision.\n\n## Major points\n\n1. The width claim rests on one mass.\n2. The scatter is not defined.\n3. The figure does not show seeds.\n4. The comparison with earlier work is unfair.\n\n## Classification\n\n- (b) Major 1: the text claims more than its card says.\n- (a) Major 2: the graph is wrong; r-width lacks the seed card.\n- (c) Major 3: needs a new run with more seeds.\n- (d) Major 4: the referee is wrong, the comparison is in the library.\n"
  );
  put(`${base}/v1/main.tex`, "\\documentclass{article}\\begin{document}x\\end{document}\n");
  put(`${base}/v1/build/main.pdf`, miniPdf(3, "Version one"));
  put(`${base}/v2/outline.md`, VERSION_OUTLINE.replace("results.aside", "results.other"));
  put(`${base}/v2/REPORT.md`, "# Report v2\n\nNo PDF was built.\n");
  put(
    `${base}/v2/REFEREE.md`,
    "# Referee report\n\n## Classification\n\n- Major 1 is probably about the graph.\n- Major 2 (b)\n"
  );
  put(`${base}/v3/REPORT.md`, "# Report v3\n");
  put(`${base}/v3/REVIEW.md`, Buffer.from([0xff, 0xfe, 0x41, 0x80]));
  put(`${base}/final/REPORT.md`, "# Final report\n");
  put(`${base}/final/main.pdf`, miniPdf(2, "Final"));
}
