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
