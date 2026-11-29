/**
 * A synthetic Project for the tests of the `sci` operations (sci-skills-alignment ticket 03): a paper folder, a link list,
 * a proposal round, a paper's argument and a library folder with a `meta.json`, all invented here (nothing of
 * `sci-skills/` or of anyone's research), in the formats the pinned scripts check. Plus a copy of the bundled research
 * skills in a temporary folder, with a helper that edits one file of it and keeps `PINNED.json` consistent, so the tests
 * can exercise the timeout, the output limit and the environment with a script that behaves as they need, and the
 * integrity check with one that does not match its record. The repository's own `sci-skills/` is never written.
 */
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** The pinned copy that ships in the repository. */
export const REPO_SCI_SKILLS = join(import.meta.dirname, "..", "..", "..", "sci-skills");

/** The argument library inside the synthetic Project's data directory (`literatures/`), relative to the Project folder. */
export const LIBRARY = "literatures/argument-library";

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const ARGUMENT = (id: string, title: string) => ({
  version: 1,
  paper: { id, title },
  arguments: [
    {
      id: "e-main",
      kind: "end",
      title: "Synthetic claim holds",
      claim: "The synthetic quantity scales with the synthetic parameter.",
      grounds: [{ text: "The synthetic setup is described in the paper." }],
      warrant: "A scaling law holds across the studied range.",
      warrant_implicit: false,
      backing: "",
      qualifier: "",
      rebuttal: "",
      sources: ["Sect. 2"],
      cites: [],
      rank: "main",
      sentence: "The synthetic quantity scales with the parameter.",
      reader: "Does it scale?",
    },
  ],
  figures: [],
  edges: [],
});

const PAPER_ARGUMENT = {
  version: 1,
  paper: { id: "mine", title: "Our Synthetic Study" },
  arguments: [
    {
      id: "n-prior",
      kind: "native",
      title: "The prior scaling law is established",
      claim: "A scaling law was established for the synthetic quantity.",
      grounds: [{ text: "The published synthetic study reports the law.", source: "aa:e-main" }],
      warrant: "A peer-reviewed result can be relied on within its stated range.",
      warrant_implicit: false,
      backing: "",
      qualifier: "",
      rebuttal: "",
      sources: [],
      cites: ["2020SynPa...1....1T"],
    },
    {
      id: "e-main",
      kind: "end",
      title: "Scaling continues at twice the parameter",
      claim: "The scaling continues at twice the parameter value.",
      grounds: [{ text: "The synthetic rerun agrees with the prior law." }],
      warrant: "A law that held over a range is expected to continue one step beyond it.",
      warrant_implicit: false,
      backing: "",
      qualifier: "",
      rebuttal: "",
      sources: [],
      cites: [],
      rank: "main",
      sentence: "The scaling continues at twice the parameter value.",
      reader: "Does it continue?",
    },
  ],
  figures: [],
  edges: [{ from: "n-prior", to: "e-main", role: "grounds" }],
};

const ROUND = {
  version: 1,
  name: "demo",
  round: 1,
  goal: {
    question: "Does the synthetic quantity keep scaling at larger parameter values?",
    object: "the synthetic quantity",
    levers: "the synthetic parameter",
    quantities: "the scaling exponent",
    notes: "aligned once",
  },
  cards: [
    {
      id: "aa:e-main",
      kind: "library",
      category: "end",
      summary: "The synthetic quantity scales with the parameter.",
    },
    {
      id: "V1",
      kind: "verification",
      cost: "cheap",
      design: "Rerun the synthetic scaling measurement at twice the parameter value.",
      needs: [{ met: true, text: "the synthetic data at hand" }],
      yields: "the exponent at the larger value",
    },
    {
      id: "C1",
      kind: "conjecture",
      claim: "The exponent stays within 10 percent of the published value at twice the parameter.",
      warrant:
        "A scaling law that held over the studied range is expected to continue one step beyond it.",
      criterion: "The measured exponent differs from the published one by more than 10 percent.",
    },
  ],
  edges: [{ from: "V1", to: "C1", role: "grounds" }],
};

const CANVAS = {
  nodes: [
    {
      id: "g",
      type: "text",
      x: 0,
      y: 0,
      width: 300,
      height: 200,
      text: "# Goal · round 1\n\n**Question**: Does the synthetic quantity keep scaling?\n\n**Object**: the synthetic quantity\n\n**Levers**: the synthetic parameter",
    },
  ],
  edges: [],
};

export interface SciProject {
  /** The Project folder (the scripts' working directory). */
  root: string;
  /** The data directory, inside the Project folder. */
  dataDir: string;
}

/** A fresh Project folder holding the synthetic inputs of every whitelisted script. */
export function makeSciProject(): SciProject {
  // link-resolved: the scripts are given (and print) link-resolved paths, and a temporary folder may sit behind a link
  const root = realpathSync(mkdtempSync(join(tmpdir(), "aspace-sci-")));
  const dataDir = join(root, "literatures");
  mkdirSync(dataDir, { recursive: true });
  const put = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  put("papers/aa/argument.json", json(ARGUMENT("aa", "A Synthetic Paper")));
  put(
    "papers/aa/reading.json",
    json({ paper: { title: "A Synthetic Paper", year: 2020 }, references: [], audit: [] })
  );
  // the argument library of the data directory: where `library merge` reads its link list and writes `library.json`
  put(`${LIBRARY}/aa/argument.json`, json(ARGUMENT("aa", "A Synthetic Paper")));
  put(
    `${LIBRARY}/aa/reading.json`,
    json({ paper: { title: "A Synthetic Paper", year: 2020 }, references: [], audit: [] })
  );
  put(`${LIBRARY}/links.json`, json({ papers: [{ key: "aa", dir: "aa" }], links: [] }));
  put("proposals/demo/round-1.json", json(ROUND));
  put("proposals/canvas/round-1.canvas", json(CANVAS));
  put("papers/mine/argument.json", json(PAPER_ARGUMENT));
  put("papers/mine/paper.md", "**Library**: lib\n**Journal**: Synthetic Journal\n");
  put("lib/aa/meta.json", json({ bibcode: "2020SynPa...1....1T" }));
  return { root, dataDir };
}

/** A copy of the bundled research skills in a temporary folder, as a path. */
export function copyOfSciSkills(): string {
  const copy = join(mkdtempSync(join(tmpdir(), "aspace-sci-skills-")), "sci-skills");
  cpSync(REPO_SCI_SKILLS, copy, { recursive: true });
  return copy;
}

/** Replace one file of a copy, and (unless `keepRecord`) record the new bytes in the copy's `PINNED.json`. */
export function editCopy(
  copy: string,
  file: string,
  content: string,
  { keepRecord = false }: { keepRecord?: boolean } = {}
): void {
  writeFileSync(join(copy, file), content);
  if (keepRecord) return;
  const path = join(copy, "PINNED.json");
  const record = JSON.parse(readFileSync(path, "utf8")) as {
    files: { path: string; bytes: number; sha256: string }[];
  };
  const entry = record.files.find((f) => f.path === file);
  if (!entry) throw new Error(`${file} is not in PINNED.json`);
  const bytes = Buffer.from(content);
  entry.bytes = bytes.length;
  entry.sha256 = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(path, json(record));
}
