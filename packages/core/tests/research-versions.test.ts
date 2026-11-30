/**
 * Reading a Paper's Versions (ticket 15): a hand-made `papers/<paper>/vN/` tree with every kind of bad file, the outline and the
 * referee's classification parsed, the PDF's bytes read, and above all that NOTHING under `papers/` changes byte for byte.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PAPER_LIMITS, versionStanding } from "@argelanderspace/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { papersFingerprint, versionsFromListing } from "../src/research/papers.js";
import { paragraphsOf, prose, wordCount } from "../src/research/version-text.js";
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
      // `lstat` and `readlink`: a link swapped for another, or removed, must show (a followed link would hide it)
      const stat = lstatSync(p, { throwIfNoEntry: false });
      if (stat === undefined) continue;
      if (stat.isSymbolicLink()) out.push(`${rel}${name} -> ${readlinkSync(p)}`);
      else if (stat.isDirectory()) {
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
    const text = `${REPORT}## Classification\n\n- (b) Major 1: the text claims more than the card.\n- (a) Major 2 the graph is wrong here,\n  continued on a second line.\n* (d) Minor 1 — the referee misread the figure.\n- (c) Minor 2: needs a new run.\n- (b) Minor 3 another.\n`;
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
      `## Classification\n\n- (a) Major 1.\n\n## Notes\n\n- no marker here\n`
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
    "# Referee\n\n## Classification\n\n- (a) M1 wrong graph\n"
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

  it("lists a Version that is a link or a file WITH its problem and never enters it", async () => {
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
    const read = await readVersion(root, "alpha", "v5");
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
  it("reads the six files, parses the outline and the classification, and lists the PDFs", async () => {
    const root = project();
    tree(root);
    const read = await readVersion(root, "alpha", "v1");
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
    expect(await readVersion(root, "alpha", "v3")).toMatchObject({
      ok: true,
      outline: null,
      referee: null,
    });
    expect(await readVersion(root, "alpha", "v99")).toMatchObject({
      ok: false,
      status: "not_found",
    });
    expect(await readVersion(root, "alpha", "v1/..")).toMatchObject({
      ok: false,
      status: "bad_version",
    });
    expect(await readVersion(root, "alpha", "final")).toMatchObject({ ok: true, version: "final" });
  });

  it("reports each bad file by its category, and only ENOENT is absent", async () => {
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
    const read = await readVersion(root, "alpha", "v2");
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
    async () => {
      const root = project();
      tree(root);
      const file = join(ALPHA(root), "v2", "REVIEW.md");
      chmodSync(file, 0o000);
      const read = await readVersion(root, "alpha", "v2");
      chmodSync(file, 0o644);
      if (!read.ok) throw new Error("read");
      expect(read.files["REVIEW.md"]).toEqual({
        state: "problem",
        problem: { kind: "unreadable", code: "EACCES" },
      });
    }
  );

  it.skipIf(spawnSync("mkfifo", ["--version"]).error !== undefined)(
    "does not open a pipe in a file's place",
    async () => {
      const root = project();
      tree(root);
      const made = spawnSync("mkfifo", [join(ALPHA(root), "v2", "CALIBRATION.md")]);
      expect(made.status).toBe(0);
      const read = await readVersion(root, "alpha", "v2");
      if (!read.ok) throw new Error("read");
      expect(read.files["CALIBRATION.md"]).toEqual({
        state: "problem",
        problem: { kind: "not_regular_file" },
      });
    }
  );

  it("a Paper folder that is a link is not entered", async () => {
    const root = project();
    const other = mkdtempSync(join(tmpdir(), "aspace-other-"));
    tmp.push(other);
    mkdirSync(join(other, "v1"));
    writeFileSync(join(other, "v1", "REPORT.md"), "elsewhere\n");
    symlinkSync(other, join(root, "papers", "beta"));
    expect(await readVersion(root, "beta", "v1")).toMatchObject({ ok: false, status: "problem" });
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

  // a sparse file, so the test does not write 64 MiB; where `truncate` is missing the test is SKIPPED, not passed
  it.skipIf(spawnSync("truncate", ["--version"]).error !== undefined)(
    "a PDF over the limit is too_large, not read",
    () => {
      const root = project();
      tree(root);
      const big = join(ALPHA(root), "v1", "big.pdf");
      writeFileSync(big, "");
      expect(
        spawnSync("truncate", ["-s", String(PAPER_LIMITS.versionPdfMaxBytes + 1), big]).status
      ).toBe(0);
      expect(statSync(big).size).toBeGreaterThan(PAPER_LIMITS.versionPdfMaxBytes);
      expect(readVersionPdf(root, "alpha", "v1", "big.pdf")).toMatchObject({
        ok: false,
        status: "problem",
        problem: { kind: "too_large" },
      });
    }
  );
});

describe("a read changes nothing", () => {
  it("leaves every byte and time under papers/ as it was, whatever is asked", async () => {
    const root = project();
    tree(root);
    writeFileSync(join(ALPHA(root), "v1", "CALIBRATION.md"), Buffer.from([0xff, 0xfe]));
    symlinkSync("/nonexistent", join(ALPHA(root), "v3", "REPORT.md"));
    const before = snapshot(join(root, "papers"));
    const rootFiles = readdirSync(root).sort();
    listVersions(root, "alpha");
    for (const v of ["v1", "v2", "v3", "v10", "final", "v99"]) await readVersion(root, "alpha", v);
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

describe("a Paper with more Versions than are listed", () => {
  const many = (root: string, n: number) => {
    for (let i = 1; i <= n; i++) mkdirSync(join(ALPHA(root), `v${i}`), { recursive: true });
  };
  it("keeps the NEWEST Versions and says the older ones are not shown", () => {
    const root = project();
    many(root, PAPER_LIMITS.maxVersions + 30);
    const result = listVersions(root, "alpha");
    if (!result.ok) throw new Error("expected ok");
    expect(result.versions).toHaveLength(PAPER_LIMITS.maxVersions);
    expect(result.versions[0]?.name).toBe("v31");
    expect(result.versions.at(-1)?.name).toBe(`v${PAPER_LIMITS.maxVersions + 30}`);
    expect(result.olderOmitted).toBe(30);
    expect(result.truncated).not.toBe(true);
  });

  it("says nothing is omitted when every Version is listed", () => {
    const root = project();
    many(root, 5);
    const result = listVersions(root, "alpha");
    if (!result.ok) throw new Error("expected ok");
    expect(result.olderOmitted).toBeUndefined();
  });

  it("the Paper read keeps the newest too and turns the count into 'at least N' (the three states stay)", () => {
    const dir = (name: string) => ({ name, kind: "dir" as const });
    const entries = Array.from({ length: PAPER_LIMITS.maxVersions + 30 }, (_, i) =>
      dir(`v${i + 1}`)
    );
    const read = versionsFromListing({ entries, more: false });
    expect(read.versions).toHaveLength(PAPER_LIMITS.maxVersions);
    expect(read.versions.at(-1)).toBe(`v${PAPER_LIMITS.maxVersions + 30}`);
    expect(read.truncated).toBe(true);
    expect(versionStanding(read)).toEqual({ state: "at_least", count: PAPER_LIMITS.maxVersions });
    expect(
      versionStanding(versionsFromListing({ entries: entries.slice(0, 3), more: false }))
    ).toEqual({ state: "exact", count: 3 });
    const failed = versionsFromListing({ error: "EACCES" });
    expect(
      versionStanding({ versions: failed.versions, versionsUnreadable: failed.unreadable })
    ).toEqual({ state: "unknown" });
  });

  it("watches the newest Versions only (the ones the page lists): an edit in an older one is not stamped", () => {
    const root = project();
    many(root, PAPER_LIMITS.maxVersions + 5);
    writeFileSync(join(ALPHA(root), "v1", "REPORT.md"), "old\n");
    writeFileSync(join(ALPHA(root), `v${PAPER_LIMITS.maxVersions + 5}`, "REPORT.md"), "new\n");
    const before = papersFingerprint(root).get("alpha");
    const later = new Date(Date.now() + 5000);
    utimesSync(join(ALPHA(root), "v1", "REPORT.md"), later, later);
    expect(papersFingerprint(root).get("alpha")).toBe(before);
    utimesSync(join(ALPHA(root), `v${PAPER_LIMITS.maxVersions + 5}`, "REPORT.md"), later, later);
    expect(papersFingerprint(root).get("alpha")).not.toBe(before);
  });
});

describe("a build/ that is not a folder", () => {
  it("is reported by its category, not as 'this Version has no PDF'", async () => {
    const root = project();
    const v1 = join(ALPHA(root), "v1");
    mkdirSync(v1, { recursive: true });
    mkdirSync(join(root, "elsewhere"));
    writeFileSync(join(root, "elsewhere", "main.pdf"), "%PDF-1.4\n");
    symlinkSync(join(root, "elsewhere"), join(v1, "build"));
    const listed = listVersions(root, "alpha");
    if (!listed.ok) throw new Error("expected ok");
    expect(listed.versions[0]?.pdfs).toEqual([
      { path: "build", problem: { kind: "symbolic_link" } },
    ]);
    const read = await readVersion(root, "alpha", "v1");
    if (!read.ok) throw new Error("expected ok");
    expect(read.pdfs).toEqual([{ path: "build", problem: { kind: "symbolic_link" } }]);
    // a file named build
    mkdirSync(join(ALPHA(root), "v2"));
    writeFileSync(join(ALPHA(root), "v2", "build"), "x");
    const again = listVersions(root, "alpha");
    if (!again.ok) throw new Error("expected ok");
    expect(again.versions[1]?.pdfs).toEqual([
      { path: "build", problem: { kind: "not_regular_file" } },
    ]);
  });
});

describe("the classification's heading and items (final rule)", () => {
  const head = (h: string) =>
    `# Referee\n\n${h}\n\n- (a) the graph is wrong\n- (d) the referee erred\n`;
  it("takes a heading that is the word Classification, in any case, with numbering or a colon", () => {
    for (const h of [
      "## Classification",
      "## classification",
      "## CLASSIFICATION",
      "## 3. Classification",
      "## 3) Classification:",
      "### Classification:",
      "## **Classification**",
    ])
      expect(classifyReferee(head(h)).state, h).toBe("parsed");
  });
  it("does not take a heading that merely contains the word", () => {
    for (const h of [
      "## Classification of galaxies",
      "## Our classification scheme",
      "## Misclassification",
      "## Classified points",
    ])
      expect(classifyReferee(head(h)), h).toEqual({ state: "none" });
  });
  it("reads a marker only at the START of a list item: 'panel (a)' inside a sentence is not one", () => {
    const text =
      "## Classification\n\n- the figure in panel (a) is wrong (b)\n- (c) needs a new run\n";
    expect(classifyReferee(text).state).toBe("unparsed");
    const ok = classifyReferee(
      "## Classification\n\n- (a) in panel (b) the axis is off\n- (c) new run\n"
    );
    expect(ok.state).toBe("parsed");
    if (ok.state !== "parsed") return;
    expect(ok.groups.map((g) => g.class)).toEqual(["a", "c"]);
  });
  it("gives an item its continuation lines, indented or lazy (not indented)", () => {
    const text =
      "## Classification\n\n- (a) the graph is wrong\n  and a second line\nand a lazy line\n- (b) text\n";
    const r = classifyReferee(text);
    expect(r.state).toBe("parsed");
    if (r.state !== "parsed") return;
    expect(r.groups[0]?.items[0]).toContain("second line");
    expect(r.groups[0]?.items[0]).toContain("lazy line");
  });
  it("a marker only on a continuation line does not count: an item without a leading marker is unparsed", () => {
    expect(
      classifyReferee("## Classification\n\n- Major 1 text\n  (a) on the second line\n").state
    ).toBe("unparsed");
  });
});

describe("outline parsing is upstream's, on the edges", () => {
  // each input is parsed by upstream's own `parseOutline` and by ours: the entries must be the same, field by field
  const CASES: Record<string, string> = {
    missingFields: "## S\n#### s.a\n- only instruction\n#### s.b\n",
    dupIds: "## S · G\n#### s.a\ncards: r-a\n#### s.a\ncards: r-b\n",
    dupField: "## S · G\n#### s.a\ncards: r-a\ncards: r-b\n- x\n",
    cardsForms:
      "## S · G\n#### s.a\ncards: r-a(Claim),e-b (Sentence,  title ), n-c ()\n#### s.b\ncards: —\n#### s.c\ncards: -\n#### s.d\ncards:\n#### s.e\ncards: R-Upper, r_under, x-1, r-a.b, rr-x, r-é\n#### s.f\ncards: `r-a` and [e-b](x)\n#### s.g\nCards: r-a\n",
    indent:
      "## S · G\n####   s.a  \n  cards: r-a\ncards: r-b\n  - indented instr\n- real instr\nkind: after-instr\n",
    crlf: "## S · G\r\n#### s.a\r\ncards: r-a (Claim)\r\n- x\r\n",
    bom: "\uFEFF## S · G\n#### s.a\ncards: r-a\n",
    bomEntry: "\uFEFF#### s.a\ncards: r-a\n",
    noSection: "#### s.a\ncards: r-a\n## Later · G\n#### s.b\ncards: e-b\n",
    afterInstructionField:
      "## S · G\n#### s.a\ncards: r-a\n- do it\nkind: after-instruction\nrole: x\n",
    subsections:
      "## S · G\n### Sub one\n#### s.a\ncards: r-a\n### Sub two\nkind: ignored\n#### s.b\ncards: e-b\n",
    hashes: "## S · A · B\n##No space\n#####  deep\n#### s.a\ncards: r-a\n",
    tabs: "##\tTab · G\n####\ts.a\ncards:\tr-a\n",
    fence: "## S · G\n```\n#### not.entry\ncards: r-z\n```\n",
    numberedInstr: "## S · G\n#### s.a\ncards: r-a\n1. numbered\n* star\n- dash\n",
    beforeFirstSection: "#### early\ncards: r-a\n## S · G\n#### s.a\ncards: r-b\n",
  };
  for (const [name, text] of Object.entries(CASES))
    it(`${name}: the same entries as upstream`, async () => {
      const script = join(
        dirname(fileURLToPath(import.meta.url)),
        "../../../sci-skills/skills/write-paper/scripts/paper.mjs"
      );
      // biome-ignore lint/suspicious/noExplicitAny: an untyped upstream module, exercised by name
      const up: any = await import(pathToFileURL(script).href);
      const ours = parseVersionOutline(text).entries.map((e) => ({
        id: e.id,
        section: e.section,
        group: e.group,
        line: e.line,
        fields: Object.fromEntries(e.fields.map((f) => [f.name, f.value])),
        order: e.fields.map((f) => f.name),
        instructions: e.instructions,
        cards: e.cards,
      }));
      const theirs = up.parseOutline(text).entries.map(
        // biome-ignore lint/suspicious/noExplicitAny: upstream's entry
        (e: any) => ({
          id: e.id,
          section: e.section?.title ?? null,
          group: e.section?.group ?? null,
          line: e.line,
          fields: e.fields,
          order: e.order,
          instructions: e.instructions,
          cards: up.cardList(e.fields.cards),
        })
      );
      expect(ours).toEqual(theirs);
    });
});

describe("the paragraphs of a Version's text are upstream's", () => {
  const TEX = {
    "01-intro.tex":
      "\\section{Introduction}\n% outline: intro.stake\n% source: copy Kupper2010 §4.2 ¶3\nWe measure the width $w$ of the tail~\\cite{Kupper2010} in 12 runs (see Fig.~\\ref{f:w}).\n\\begin{figure}\ncaption words that do not count\n\\end{figure}\n\n% outline: intro.again\n% source: imitate Dinnbier2020a §5 ¶2\nThe “quoted” text, with a 3.5 \\% rate and \\emph{emphasis}.\n",
    "02-results.tex":
      "% outline: results.width\n% source: written\n% not written: context ?\n\n% outline: results.x\nNo source line here.\n% source: imitated badly\n",
  };
  const files = Object.entries(TEX).map(([name, text]) => ({ name, text }));
  it("returns what the bundled paper.mjs units, prose and wordCount return", async () => {
    const script = join(
      dirname(fileURLToPath(import.meta.url)),
      "../../../sci-skills/skills/write-paper/scripts/paper.mjs"
    );
    // biome-ignore lint/suspicious/noExplicitAny: an untyped upstream module, exercised by name
    const up: any = await import(pathToFileURL(script).href);
    for (const { text } of files) {
      expect(prose(text)).toBe(up.prose(text));
      expect(wordCount(prose(text))).toBe(up.wordCount(up.prose(text)));
    }
    const theirs = up
      .units(files)
      .map(
        (u: {
          id: string;
          file: string;
          notWritten: boolean;
          prose: string;
          source: string | null;
        }) => ({
          id: u.id,
          file: u.file,
          notWritten: u.notWritten,
          words: up.wordCount(u.prose),
          rawSource: u.source,
        })
      );
    const ours = paragraphsOf(files);
    expect(
      ours.map((p) => ({ id: p.id, file: p.file, notWritten: p.notWritten, words: p.words }))
    ).toEqual(theirs.map(({ rawSource: _r, ...rest }: { rawSource: string | null }) => rest));
    // the class of each, by upstream's own pattern on its own `source`
    const classOf = (raw: string | null) => {
      const m = /^(copy|imitate)\s+([A-Za-z0-9._-]+)\b|^written\b/.exec(raw ?? "");
      return m ? (m[1] ?? "written") : null;
    };
    expect(ours.map((p) => p.source)).toEqual(
      theirs.map((t: { rawSource: string | null }) => classOf(t.rawSource))
    );
    expect(ours.map((p) => p.source)).toEqual(["copy", "imitate", "written", null]);
  });

  it("is read from sections/ in name order; no count when a file cannot be taken or there are too many", async () => {
    const root = project();
    tree(root);
    const sections = join(ALPHA(root), "v2", "sections");
    mkdirSync(sections);
    for (const [name, text] of Object.entries(TEX)) writeFileSync(join(sections, name), text);
    const ok = await readVersion(root, "alpha", "v2");
    if (!ok.ok) throw new Error("read");
    expect(ok.text).toMatchObject({ state: "ok" });
    if (ok.text?.state === "ok")
      expect(ok.text.paragraphs.map((p) => p.id)).toEqual([
        "intro.stake",
        "intro.again",
        "results.width",
        "results.x",
      ]);
    // no sections/ at all
    const none = await readVersion(root, "alpha", "v1");
    if (!none.ok) throw new Error("read");
    expect(none.text).toEqual({ state: "absent" });
    // a file that is not UTF-8: no counts, said so
    writeFileSync(join(sections, "03-bad.tex"), Buffer.from([0xff, 0xfe, 0x41]));
    const bad = await readVersion(root, "alpha", "v2");
    if (!bad.ok) throw new Error("read");
    expect(bad.text).toMatchObject({ state: "incomplete" });
    rmSync(join(sections, "03-bad.tex"));
    // a link in a file's place
    symlinkSync(join(sections, "01-intro.tex"), join(sections, "04-link.tex"));
    const linked = await readVersion(root, "alpha", "v2");
    if (!linked.ok) throw new Error("read");
    expect(linked.text).toMatchObject({ state: "incomplete" });
    rmSync(join(sections, "04-link.tex"));
    // too many files
    for (let i = 0; i <= PAPER_LIMITS.maxSectionFiles; i++)
      writeFileSync(join(sections, `x${String(i).padStart(3, "0")}.tex`), "");
    const many = await readVersion(root, "alpha", "v2");
    if (!many.ok) throw new Error("read");
    expect(many.text).toMatchObject({ state: "incomplete" });
  });
});
