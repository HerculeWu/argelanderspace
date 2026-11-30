/**
 * Cite-key assignment and the argument library (ticket 07, second round; spec Q7: the key is the cite key, a bibcode when there
 * is one). Only a SYNTHETIC key (family + year + suffix) avoids a folder already standing in `argument-library/`; a key that
 * comes from the paper's own identity (its bibcode) or that the user wrote does not: a folder under a bibcode is that paper's
 * own graph (an external agent wrote it, or it is the Work's own after a round trip through the library).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  argumentFolderPath,
  readArgumentFolder,
  serializeArgumentFile,
} from "../src/argument-library/store.js";
import {
  addManualBibcodes,
  addManualBibText,
  addManualIdentifier,
} from "../src/library/add-manual.js";
import { rebuild } from "../src/library/build.js";
import type { MetadataSources } from "../src/library/sources.js";
import { libraryPaths } from "../src/library/store.js";

const P: Record<string, { bibcode: string; title: string; authors: string[]; year: number }> = {
  "10.1/k": {
    bibcode: "2010MNRAS.401..105K",
    title: "Tidal tails",
    authors: ["Kuepper, A."],
    year: 2010,
  },
  "10.1/j": {
    bibcode: "2016A&A...590A.107J",
    title: "Jerabkova tails",
    authors: ["Jerabkova, T."],
    year: 2016,
  },
  "10.1/x": {
    bibcode: "2001ApJ...550..100X",
    title: "Gamma paper",
    authors: ["X, Y."],
    year: 2001,
  },
};
const byBib = Object.fromEntries(Object.entries(P).map(([doi, p]) => [p.bibcode, { ...p, doi }]));
const bibtexOf = (bc: string) => {
  const p = byBib[bc] as (typeof byBib)[string];
  return `@ARTICLE{${bc},\n author = {${p.authors.join(" and ")}},\n title = "{${p.title}}",\n journal = {MNRAS},\n year = ${p.year},\n doi = {${p.doi}},\n adsurl = {https://ui.adsabs.harvard.edu/abs/${bc}}\n}\n`;
};
const sources = {
  ads: {
    status: "ok",
    resolve: async (q: { doi?: string }) => {
      const p = q.doi ? P[q.doi] : undefined;
      return p
        ? {
            bibcode: p.bibcode,
            doi: q.doi,
            title: p.title,
            authors: p.authors,
            year: p.year,
            venue: "MNRAS",
            citation_count: 1,
            abstract: null,
            references: [],
          }
        : null;
    },
    exportBibtex: async (bcs: string[]) =>
      bcs
        .filter((b) => byBib[b])
        .map(bibtexOf)
        .join("\n") || null,
  },
  crossref: { resolve: async () => null },
  oa: { resolve: async () => null, fetchMany: async () => [] },
} as unknown as MetadataSources;

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

const card = (id: string) => ({
  id,
  kind: id.startsWith("e-") ? "end" : "native",
  title: `title ${id}`,
  claim: `claim ${id}`,
  grounds: [{ text: "a measured quantity", source: "Sect. 3.2" }],
  warrant: "warrant",
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: [],
  cites: [],
  ...(id.startsWith("e-")
    ? { rank: "main", sentence: "The one sentence.", reader: "Readers." }
    : {}),
});
function putPaper(dataDir: string, key: string, title: string) {
  const dir = argumentFolderPath(dataDir, key);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "argument.json"),
    serializeArgumentFile({
      version: 1,
      paper: { id: key, title },
      arguments: [card("n-law"), card("e-main")],
      figures: [],
      edges: [{ from: "n-law", to: "e-main", role: "grounds" }],
    } as never)
  );
}
function fresh() {
  const dir = mkdtempSync(join(tmpdir(), "aspace-citekey-"));
  dirs.push(dir);
  const paths = libraryPaths(dir, join(dir, "project"));
  mkdirSync(paths.libraryDir, { recursive: true });
  writeFileSync(
    paths.libraryJson,
    JSON.stringify({ version: 1, project: { name: "S", short: "S", field: "" }, works: [] })
  );
  return paths;
}
type W = { doi: string; cite_key: string };
const lib = (p: ReturnType<typeof libraryPaths>) =>
  JSON.parse(readFileSync(p.libraryJson, "utf8")).works as W[];
const keyOf = (p: ReturnType<typeof libraryPaths>, doi: string) =>
  lib(p).find((w) => w.doi === doi)?.cite_key as string;
const graphTitle = (p: ReturnType<typeof libraryPaths>, key: string) =>
  readArgumentFolder(p.dataDir, key).argument?.file.paper.title ?? "(none)";
const KB = "2010MNRAS.401..105K";
const importBy = async (p: ReturnType<typeof libraryPaths>, how: string) => {
  if (how === "bibcode") await addManualBibcodes(p, sources, [KB]);
  if (how === "doi") await addManualIdentifier(p, sources, { kind: "doi", doi: "10.1/k" } as never);
  if (how === "build --bib") {
    const b = join(p.dataDir, "in.bib");
    writeFileSync(b, bibtexOf(KB));
    await rebuild(p, { sources, bibPath: b });
  }
  if (how === "bibtext") await addManualBibText(p, bibtexOf(KB));
};
const ROUTES = ["bibcode", "doi", "build --bib", "bibtext"];

describe("a bibcode key never steps aside for a folder of the same name", () => {
  for (const how of ROUTES) {
    it(`external agent's folder first, then import via ${how}: the bibcode key and that graph`, async () => {
      const p = fresh();
      putPaper(p.dataDir, KB, "written by the external agent");
      await importBy(p, how);
      expect(keyOf(p, "10.1/k")).toBe(KB);
      expect(graphTitle(p, KB)).toBe("written by the external agent");
    });
  }

  for (const how of ["bibcode", "doi", "build --bib"]) {
    it(`a Work with a bibcode key and a graph leaves the library and the paper is added again via ${how}: same key, same graph`, async () => {
      const p = fresh();
      await addManualBibcodes(p, sources, [KB]);
      putPaper(p.dataDir, keyOf(p, "10.1/k"), "own graph");
      const j = JSON.parse(readFileSync(p.libraryJson, "utf8"));
      j.works = [];
      writeFileSync(p.libraryJson, JSON.stringify(j));
      await importBy(p, how);
      expect(keyOf(p, "10.1/k")).toBe(KB);
      expect(graphTitle(p, KB)).toBe("own graph");
    });
  }

  it("a bibcode key is still refused when another Work in the library holds it (the baseline rule)", async () => {
    const p = fresh();
    await addManualBibcodes(p, sources, [KB]);
    const j = JSON.parse(readFileSync(p.libraryJson, "utf8"));
    j.works[0].doi = "10.7/other";
    j.works[0].id = "doi:10.7/other";
    j.works[0].bibcode = null;
    writeFileSync(p.libraryJson, JSON.stringify(j));
    await addManualIdentifier(p, sources, { kind: "doi", doi: "10.1/k" } as never);
    expect(keyOf(p, "10.1/k")).not.toBe(KB);
  });
});

describe("a synthetic key still steps aside for a standing folder (decoded, case-folded)", () => {
  const LATER =
    "@article{w,\n author={Zed, A},\n title={Fresh paper},\n year={2001},\n doi={10.9/z}\n}\n";
  it("the orphan folder of a synthetic key: the unrelated same-author-year paper gets a suffix and reads no graph; rebuilds keep it", async () => {
    const p = fresh();
    putPaper(p.dataDir, "zed2001", "orphan");
    const b = join(p.dataDir, "later.bib");
    writeFileSync(b, LATER);
    await rebuild(p, { sources, bibPath: b });
    const k = keyOf(p, "10.9/z");
    expect(k).toBe("zed2001a");
    expect(graphTitle(p, k)).toBe("(none)");
    await rebuild(p, { sources, bibPath: b });
    await rebuild(p, { sources, bibPath: null });
    expect(keyOf(p, "10.9/z")).toBe("zed2001a");
  });

  it("a key that needs escaping is compared by its decoded name", async () => {
    const p = fresh();
    // the encoded folder name of "zed2001" is "zed2001"; use a case-only difference to prove folding on the decoded name
    putPaper(p.dataDir, "ZED2001", "orphan, other case");
    const b = join(p.dataDir, "later.bib");
    writeFileSync(b, LATER);
    await rebuild(p, { sources, bibPath: b });
    expect(keyOf(p, "10.9/z").toLowerCase()).not.toBe("zed2001");
  });

  it("library.json lost: bibcode Works rebuilt from the bib get their keys and graphs back", async () => {
    const p = fresh();
    const b = join(p.dataDir, "in.bib");
    writeFileSync(
      b,
      Object.values(P)
        .map((x) => bibtexOf(x.bibcode))
        .join("\n")
    );
    await rebuild(p, { sources, bibPath: b });
    for (const w of lib(p)) putPaper(p.dataDir, w.cite_key, `graph of ${w.cite_key}`);
    const before = lib(p).map((w) => [w.doi, w.cite_key]);
    rmSync(p.libraryJson);
    rmSync(join(p.libraryDir, "library.bib"), { force: true });
    await rebuild(p, { sources, bibPath: b });
    for (const [doi, k] of before) {
      expect(keyOf(p, doi as string)).toBe(k);
      expect(graphTitle(p, k as string)).toBe(`graph of ${k}`);
    }
  });
});
