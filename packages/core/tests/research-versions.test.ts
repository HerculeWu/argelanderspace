/**
 * Reading a Paper's Versions (ticket 15): a hand-made `papers/<paper>/vN/` tree with every kind of bad file, the outline and the
 * referee's classification parsed, the PDF's bytes read, and above all that NOTHING under `papers/` changes byte for byte.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PAPER_LIMITS } from "@argelanderspace/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { papersFingerprint } from "../src/research/papers.js";
import {
  classifyReferee,
  listVersions,
  outlineCards,
  parseVersionOutline,
  readVersion,
  readVersionPdf,
} from "../src/research/versions.js";

const tmp: string[] = [];
const project = () => {
  const dir = mkdtempSync(join(tmpdir(), "aspace-versions-"));
  tmp.push(dir);
  mkdirSync(join(dir, "papers", "alpha"), { recursive: true });
  return dir;
};
afterEach(() => {
  for (const dir of tmp.splice(0)) {
    try {
      chmodSync(join(dir, "papers", "alpha", "v4"), 0o755);
    } catch {
      /* not there */
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
const isRoot = typeof process.getuid === "function" && process.getuid() === 0;

/** Every file under `dir` with its bytes and mtime, for "nothing changed". */
function snapshot(dir: string): string {
  const out: string[] = [];
  const walk = (d: string, rel: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const stat = statSync(p, { throwIfNoEntry: false });
      if (stat === undefined) continue;
      if (stat.isDirectory()) {
        out.push(`${rel}${name}/ ${stat.mtimeMs}`);
        walk(p, `${rel}${name}/`);
      } else if (stat.isFile())
        out.push(`${rel}${name} ${stat.mtimeMs} ${readFileSync(p).toString("hex")}`);
      else out.push(`${rel}${name} special`);
    }
  };
  walk(dir, "");
  return out.join("\n");
}

const OUTLINE = `# Outline

## Introduction · Introduction

### Why the object matters

#### intro.stake
cards: e-main (Claim, Qualifier), n-law
kind: STAKE
role: headline
budget: 80–120
reader-question: Why does it matter?
- State the stake in one sentence.
- Name the object by the glossary's word.

## Results · simulation

#### results.width
cards: r-width (Claim, Grounds)
kind: CASE
role: headline
context: —
- Give the number with its Qualifier.

#### results.aside
cards: none
kind: CASE
role: aside
`;

const ALPHA = (project: string) => join(project, "papers", "alpha");

describe("outline parsing is upstream's", () => {
  it("returns what the bundled paper.mjs parseOutline and cardList return, entry by entry", async () => {
    const script = join(
      dirname(fileURLToPath(import.meta.url)),
      "../../../sci-skills/skills/write-paper/scripts/paper.mjs"
    );
    // biome-ignore lint/suspicious/noExplicitAny: an untyped upstream module, exercised by name
    const up: any = await import(pathToFileURL(script).href);
    const ours = parseVersionOutline(OUTLINE);
    const theirs = up.parseOutline(OUTLINE);
    expect(ours.entries.map((e) => e.id)).toEqual(theirs.entries.map((e: { id: string }) => e.id));
    for (const [i, entry] of ours.entries.entries()) {
      const upstream = theirs.entries[i];
      expect(entry.fields.map((f) => f.name)).toEqual(upstream.order);
      expect(Object.fromEntries(entry.fields.map((f) => [f.name, f.value]))).toEqual(
        upstream.fields
      );
      expect(entry.instructions).toEqual(upstream.instructions);
      expect(entry.line).toBe(upstream.line);
      expect(entry.section).toBe(upstream.section?.title ?? null);
      expect(entry.group).toBe(upstream.section?.group ?? null);
      expect(entry.cards).toEqual(up.cardList(upstream.fields.cards));
    }
    for (const value of ["none", "—", "-", "", "r-a (Claim), e-b, n-c (Qualifier, Rebuttal)", "x"])
      expect(outlineCards(value)).toEqual(up.cardList(value));
  });

  it("keeps the subsection above an entry and reports a cut outline", () => {
    const parsed = parseVersionOutline(OUTLINE);
    expect(parsed.entries[0]?.subsection).toBe("Why the object matters");
    expect(parsed.entries[1]?.subsection).toBeNull();
    const many = Array.from(
      { length: PAPER_LIMITS.maxOutlineEntries + 5 },
      (_, i) => `#### s.e${i}\ncards: r-x\n`
    ).join("\n");
    const cut = parseVersionOutline(`## S · g\n\n${many}`);
    expect(cut.entries).toHaveLength(PAPER_LIMITS.maxOutlineEntries);
    expect(cut.truncated).toBe(true);
  });
});

describe("the referee's classification", () => {
  const REPORT =
    "# Referee\n\nRecommendation: major revision.\n\n## Major points\n\n1. The width claim is too strong.\n\n";
  it("groups the items by their (a)-(d) marker", () => {
    const text = `${REPORT}## Classification\n\n- Major 1 (b): the text claims more than the card.\n- Major 2 (a) the graph is wrong here,\n  continued on a second line.\n* Minor 1 — (d) the referee misread the figure.\n- Minor 2 (c): needs a new run.\n- Minor 3 (b) another.\n`;
    const result = classifyReferee(text);
    expect(result.state).toBe("parsed");
    if (result.state !== "parsed") return;
    expect(result.groups.map((g) => [g.class, g.items.length])).toEqual([
      ["a", 1],
      ["b", 2],
      ["c", 1],
      ["d", 1],
    ]);
    expect(result.groups[0]?.items[0]).toContain("continued on a second line");
  });

  it("does not guess: an item without a marker, with two, or a section without a list is unparsed; no section is none", () => {
    expect(
      classifyReferee(
        `${REPORT}## Classification\n\n- Major 1: the text claims more\n- Minor (a)\n`
      ).state
    ).toBe("unparsed");
    expect(
      classifyReferee(`${REPORT}## Classification\n\n- Major 1 (a) and (b) both\n`).state
    ).toBe("unparsed");
    expect(classifyReferee(`${REPORT}## Classification\n\nProse only, no list.\n`).state).toBe(
      "unparsed"
    );
    expect(classifyReferee(REPORT)).toEqual({ state: "none" });
    expect(classifyReferee("")).toEqual({ state: "none" });
    // the section ends at the next heading of the same level: a marker below it is not read
    const after = classifyReferee(
      `## Classification\n\n- Major 1 (a).\n\n## Notes\n\n- no marker here\n`
    );
    expect(after.state).toBe("parsed");
  });
});

function tree(root: string) {
  const alpha = ALPHA(root);
  mkdirSync(join(alpha, "v1", "build"), { recursive: true });
  writeFileSync(join(alpha, "v1", "outline.md"), OUTLINE);
  writeFileSync(join(alpha, "v1", "REPORT.md"), "# Report\n\nsome text\n");
  writeFileSync(
    join(alpha, "v1", "REFEREE.md"),
    "# Referee\n\n## Classification\n\n- M1 (a) wrong graph\n"
  );
  writeFileSync(join(alpha, "v1", "build", "main.pdf"), "%PDF-1.4\n%fake\n");
  writeFileSync(join(alpha, "v1", "extra.pdf"), "%PDF-1.4\n");
  mkdirSync(join(alpha, "v2"));
  writeFileSync(join(alpha, "v2", "main.pdf"), "%PDF-1.4\n");
  writeFileSync(join(alpha, "v2", "REVIEW.md"), "review\n");
  mkdirSync(join(alpha, "v3"));
  mkdirSync(join(alpha, "v10"));
  mkdirSync(join(alpha, "final"));
  writeFileSync(join(alpha, "final", "REPORT.md"), "final report\n");
}

describe("the listing", () => {
  it("lists versions in numeric order with each file's presence, the PDFs main-first, and final", () => {
    const root = project();
    tree(root);
    const result = listVersions(root, "alpha");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.versions.map((v) => v.name)).toEqual(["v1", "v2", "v3", "v10"]);
    const v1 = result.versions[0];
    expect(v1?.files["outline.md"]).toEqual({
      state: "present",
      bytes: Buffer.byteLength(OUTLINE),
    });
    expect(v1?.files["REFEREE.md"].state).toBe("present");
    expect(v1?.files["CALIBRATION.md"]).toEqual({ state: "absent" });
    expect(v1?.pdfs.map((p) => p.path)).toEqual(["build/main.pdf", "extra.pdf"]);
    expect(result.versions[1]?.pdfs.map((p) => p.path)).toEqual(["main.pdf"]);
    expect(result.versions[2]?.pdfs).toEqual([]);
    expect(result.final?.files["REPORT.md"].state).toBe("present");
  });

  it("lists a Version that is a link or a file WITH its problem and never enters it", () => {
    const root = project();
    tree(root);
    const outside = mkdtempSync(join(tmpdir(), "aspace-outside-"));
    tmp.push(outside);
    writeFileSync(join(outside, "REPORT.md"), "secret\n");
    symlinkSync(outside, join(ALPHA(root), "v5"));
    writeFileSync(join(ALPHA(root), "v6"), "not a folder");
    const result = listVersions(root, "alpha");
    if (!result.ok) throw new Error("list");
    const v5 = result.versions.find((v) => v.name === "v5");
    expect(v5?.problem?.kind).toBe("symbolic_link");
    expect(v5?.files["REPORT.md"]).toEqual({
      state: "problem",
      problem: { kind: "symbolic_link" },
    });
    expect(result.versions.find((v) => v.name === "v6")?.problem?.kind).toBe("not_regular_file");
    const read = readVersion(root, "alpha", "v5");
    expect(read.ok && read.problem?.kind).toBe("symbolic_link");
    expect(JSON.stringify(read)).not.toContain("secret");
  });

  it.skipIf(isRoot)("says a Version folder that cannot be listed is unlisted, not empty", () => {
    const root = project();
    tree(root);
    mkdirSync(join(ALPHA(root), "v4"));
    chmodSync(join(ALPHA(root), "v4"), 0o000);
    const result = listVersions(root, "alpha");
    if (!result.ok) throw new Error("list");
    const v4 = result.versions.find((v) => v.name === "v4");
    expect(v4?.unlisted).toBe("EACCES");
    expect(v4?.files["outline.md"].state).toBe("problem");
  });

  it("does not answer for a Paper that is missing or whose name is off", () => {
    const root = project();
    expect(listVersions(root, "nope")).toMatchObject({ ok: false, status: "not_found" });
    expect(listVersions(root, "../x")).toMatchObject({ ok: false, status: "bad_name" });
  });
});

describe("reading one Version", () => {
  it("reads the six files, parses the outline and the classification, and lists the PDFs", () => {
    const root = project();
    tree(root);
    const read = readVersion(root, "alpha", "v1");
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.files["outline.md"].state).toBe("ok");
    expect(read.files["OUTLINE-REPORT.md"]).toEqual({ state: "absent" });
    expect(read.outline?.entries.map((e) => e.id)).toEqual([
      "intro.stake",
      "results.width",
      "results.aside",
    ]);
    expect(read.outline?.entries[0]?.cards).toEqual([
      { id: "e-main", parts: ["Claim", "Qualifier"] },
      { id: "n-law", parts: [] },
    ]);
    expect(read.referee?.state).toBe("parsed");
    expect(read.pdfs.map((p) => p.path)).toEqual(["build/main.pdf", "extra.pdf"]);
    expect(readVersion(root, "alpha", "v3")).toMatchObject({
      ok: true,
      outline: null,
      referee: null,
    });
    expect(readVersion(root, "alpha", "v99")).toMatchObject({ ok: false, status: "not_found" });
    expect(readVersion(root, "alpha", "v1/..")).toMatchObject({ ok: false, status: "bad_version" });
    expect(readVersion(root, "alpha", "final")).toMatchObject({ ok: true, version: "final" });
  });

  it("reports each bad file by its category, and only ENOENT is absent", () => {
    const root = project();
    tree(root);
    const v = join(ALPHA(root), "v2");
    // a link, a folder, a file that is not UTF-8, one over the limit, one with several hard links
    const outside = mkdtempSync(join(tmpdir(), "aspace-outside-"));
    tmp.push(outside);
    writeFileSync(join(outside, "x.md"), "outside\n");
    symlinkSync(join(outside, "x.md"), join(v, "outline.md"));
    mkdirSync(join(v, "REFEREE.md"));
    writeFileSync(join(v, "OUTLINE-REPORT.md"), Buffer.from([0xff, 0xfe, 0x41, 0x80]));
    writeFileSync(
      join(v, "CALIBRATION.md"),
      Buffer.alloc(PAPER_LIMITS.versionTextMaxBytes + 1, 0x61)
    );
    writeFileSync(join(v, "REPORT.md"), "has a second name\n");
    linkSync(join(v, "REPORT.md"), join(outside, "second-name.md"));
    const read = readVersion(root, "alpha", "v2");
    if (!read.ok) throw new Error("read");
    expect(read.files["outline.md"]).toEqual({
      state: "problem",
      problem: { kind: "symbolic_link" },
    });
    expect(read.files["REFEREE.md"]).toEqual({
      state: "problem",
      problem: { kind: "not_regular_file" },
    });
    expect(read.files["OUTLINE-REPORT.md"]).toEqual({
      state: "problem",
      problem: { kind: "not_utf8" },
    });
    expect(read.files["CALIBRATION.md"]).toEqual({
      state: "problem",
      problem: { kind: "too_large" },
    });
    expect(read.files["REPORT.md"]).toEqual({
      state: "problem",
      problem: { kind: "unreadable", code: "EMULTILINK" },
    });
    expect(read.files["REVIEW.md"]).toEqual({ state: "ok", text: "review\n", bytes: 7 });
    expect(read.outline).toBeNull();
    expect(JSON.stringify(read)).not.toContain("outside");
  });

  it.skipIf(isRoot)(
    "a file the system will not give is unreadable with its code, not absent",
    () => {
      const root = project();
      tree(root);
      const file = join(ALPHA(root), "v2", "REVIEW.md");
      chmodSync(file, 0o000);
      const read = readVersion(root, "alpha", "v2");
      chmodSync(file, 0o644);
      if (!read.ok) throw new Error("read");
      expect(read.files["REVIEW.md"]).toEqual({
        state: "problem",
        problem: { kind: "unreadable", code: "EACCES" },
      });
    }
  );

  it("does not open a pipe in a file's place", () => {
    const root = project();
    tree(root);
    const made = spawnSync("mkfifo", [join(ALPHA(root), "v2", "CALIBRATION.md")]);
    if (made.status !== 0) return;
    const read = readVersion(root, "alpha", "v2");
    if (!read.ok) throw new Error("read");
    expect(read.files["CALIBRATION.md"]).toEqual({
      state: "problem",
      problem: { kind: "not_regular_file" },
    });
  });

  it("a Paper folder that is a link is not entered", () => {
    const root = project();
    const other = mkdtempSync(join(tmpdir(), "aspace-other-"));
    tmp.push(other);
    mkdirSync(join(other, "v1"));
    writeFileSync(join(other, "v1", "REPORT.md"), "elsewhere\n");
    symlinkSync(other, join(root, "papers", "beta"));
    expect(readVersion(root, "beta", "v1")).toMatchObject({ ok: false, status: "problem" });
    expect(listVersions(root, "beta")).toMatchObject({ ok: false, status: "problem" });
  });
});

describe("the PDF", () => {
  it("gives the bytes of a PDF the Version holds and refuses a bad path, a link, a folder and a missing file", () => {
    const root = project();
    tree(root);
    const ok = readVersionPdf(root, "alpha", "v1", "build/main.pdf");
    expect(ok.ok && ok.bytes.toString("latin1")).toBe("%PDF-1.4\n%fake\n");
    expect(readVersionPdf(root, "alpha", "v1", "../v2/main.pdf")).toMatchObject({
      ok: false,
      status: "bad_request",
    });
    expect(readVersionPdf(root, "alpha", "v1", "/etc/passwd")).toMatchObject({
      ok: false,
      status: "bad_request",
    });
    expect(readVersionPdf(root, "alpha", "v1", "outline.md")).toMatchObject({
      ok: false,
      status: "bad_request",
    });
    expect(readVersionPdf(root, "alpha", "v1", "missing.pdf")).toMatchObject({
      ok: false,
      status: "not_found",
    });
    const outside = mkdtempSync(join(tmpdir(), "aspace-outside-"));
    tmp.push(outside);
    writeFileSync(join(outside, "o.pdf"), "%PDF-1.4\n");
    symlinkSync(join(outside, "o.pdf"), join(ALPHA(root), "v1", "link.pdf"));
    expect(readVersionPdf(root, "alpha", "v1", "link.pdf")).toMatchObject({
      ok: false,
      status: "problem",
      problem: { kind: "symbolic_link" },
    });
    const listed = listVersions(root, "alpha");
    if (!listed.ok) throw new Error("list");
    expect(listed.versions[0]?.pdfs.find((p) => p.path === "link.pdf")?.problem?.kind).toBe(
      "symbolic_link"
    );
    mkdirSync(join(ALPHA(root), "v1", "dir.pdf"));
    expect(readVersionPdf(root, "alpha", "v1", "dir.pdf")).toMatchObject({
      ok: false,
      status: "problem",
      problem: { kind: "not_regular_file" },
    });
  });

  it("a PDF over the limit is too_large, not read", () => {
    const root = project();
    tree(root);
    // a sparse file, so the test does not write 64 MiB
    const big = join(ALPHA(root), "v1", "big.pdf");
    writeFileSync(big, "");
    spawnSync("truncate", ["-s", String(PAPER_LIMITS.versionPdfMaxBytes + 1), big]);
    if (statSync(big).size <= PAPER_LIMITS.versionPdfMaxBytes) return;
    expect(readVersionPdf(root, "alpha", "v1", "big.pdf")).toMatchObject({
      ok: false,
      status: "problem",
      problem: { kind: "too_large" },
    });
  });
});

describe("a read changes nothing", () => {
  it("leaves every byte and time under papers/ as it was, whatever is asked", () => {
    const root = project();
    tree(root);
    writeFileSync(join(ALPHA(root), "v1", "CALIBRATION.md"), Buffer.from([0xff, 0xfe]));
    symlinkSync("/nonexistent", join(ALPHA(root), "v3", "REPORT.md"));
    const before = snapshot(join(root, "papers"));
    const rootFiles = readdirSync(root).sort();
    listVersions(root, "alpha");
    for (const v of ["v1", "v2", "v3", "v10", "final", "v99"]) readVersion(root, "alpha", v);
    readVersionPdf(root, "alpha", "v1", "build/main.pdf");
    readVersionPdf(root, "alpha", "v1", "nope.pdf");
    papersFingerprint(root);
    expect(snapshot(join(root, "papers"))).toBe(before);
    expect(readdirSync(root).sort()).toEqual(rootFiles);
  });
});

describe("watching", () => {
  it("notices a report edited in place and a PDF replaced, which change no folder's time", () => {
    const root = project();
    tree(root);
    const before = papersFingerprint(root).get("alpha");
    const file = join(ALPHA(root), "v1", "REPORT.md");
    writeFileSync(file, "# Report\n\nsome text\n");
    const later = new Date(Date.now() + 5000);
    utimesSync(file, later, later);
    const edited = papersFingerprint(root).get("alpha");
    expect(edited).not.toBe(before);
    const pdf = join(ALPHA(root), "v1", "build", "main.pdf");
    utimesSync(pdf, later, later);
    expect(papersFingerprint(root).get("alpha")).not.toBe(edited);
  });
});
