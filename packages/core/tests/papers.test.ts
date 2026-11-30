/**
 * `papers/` (ticket 14): the bounded, honest read and the one write of a Paper's `argument.json`, against tmp Projects.
 * Every write path has a test that is red without its guard: a file changed between the read and the write, a broken file,
 * a link, a FIFO, no permission, a link for the Paper's folder or for `papers/`, a failure in the middle (no temporary file
 * left), and the paths a write must never touch (`paper.md`, `vN/`, `final/`) unchanged byte for byte.
 */

import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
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
import { join } from "node:path";
import { PAPER_LIMITS, type SharedArgumentFile, versionStanding } from "@argelanderspace/contracts";
import { afterEach, describe, expect, it } from "vitest";
import {
  listPapers,
  papersFingerprint,
  readPaper,
  resolvePaperFolder,
  versionsFromListing,
  writePaperArgument,
} from "../src/research/papers.js";

const tmp: string[] = [];
const project = () => {
  const dir = mkdtempSync(join(tmpdir(), "aspace-papers-"));
  tmp.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of tmp.splice(0)) {
    try {
      chmodSync(join(dir, "papers", "alpha"), 0o755);
    } catch {
      /* not there */
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

const isRoot = typeof process.getuid === "function" && process.getuid() === 0;

function card(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    kind: id.startsWith("e-") ? "end" : id.startsWith("n-") ? "native" : "result",
    title: `title ${id}`,
    claim: `claim ${id}`,
    grounds: [{ text: "a measured quantity", source: "n-law" }],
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
    ...over,
  };
}

const sample = (id = "alpha"): SharedArgumentFile =>
  ({
    version: 1,
    paper: { id, title: "A paper" },
    arguments: [card("n-law"), card("r-width"), card("e-main")],
    figures: [],
    edges: [
      { from: "n-law", to: "r-width", role: "warrant" },
      { from: "r-width", to: "e-main", role: "grounds" },
    ],
  }) as SharedArgumentFile;

const folder = (root: string, name = "alpha") => join(root, "papers", name);
const arg = (root: string, name = "alpha") => join(folder(root, name), "argument.json");

function makePaper(root: string, name = "alpha", value: unknown = sample(name)) {
  mkdirSync(folder(root, name), { recursive: true });
  writeFileSync(arg(root, name), `${JSON.stringify(value, null, 2)}\n`);
  writeFileSync(join(folder(root, name), "paper.md"), "# Title\n\n<script>alert(1)</script>\n");
  mkdirSync(join(folder(root, name), "v1", "sections"), { recursive: true });
  writeFileSync(join(folder(root, name), "v1", "outline.md"), "outline\n");
  mkdirSync(join(folder(root, name), "final"), { recursive: true });
  writeFileSync(join(folder(root, name), "final", "main.tex"), "tex\n");
}

/** Every file below `papers/` but `argument.json` of the Paper: path to bytes. */
function untouched(root: string, name = "alpha"): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string, rel: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const r = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(path, r);
      else if (r !== "argument.json") out[r] = readFileSync(path, "utf8");
    }
  };
  walk(folder(root, name), "");
  return out;
}

describe("reading papers/", () => {
  it("no papers folder is `absent`, not an error", () => {
    expect(listPapers(project())).toEqual({ folder: "absent", papers: [], total: 0, unread: 0 });
  });

  it("lists each Paper with what it holds, and a plain file or a dot name is no Paper", () => {
    const root = project();
    makePaper(root, "alpha");
    mkdirSync(folder(root, "beta"), { recursive: true });
    mkdirSync(folder(root, ".hidden"), { recursive: true });
    writeFileSync(join(root, "papers", "notes.txt"), "x");
    const list = listPapers(root);
    expect(list.folder).toBe("ok");
    expect(list.papers.map((p) => p.name)).toEqual(["alpha", "beta"]);
    expect(list.papers[0]).toMatchObject({
      argument: "present",
      paperMd: "present",
      versions: 1,
      final: true,
    });
    expect(list.papers[1]).toMatchObject({
      argument: "absent",
      paperMd: "absent",
      versions: 0,
      final: false,
    });
  });

  it("reads one Paper: the graph with its fingerprint, paper.md as text, the Versions and final/", () => {
    const root = project();
    makePaper(root);
    const read = readPaper(root, "alpha");
    if (!read.ok) throw new Error("expected ok");
    expect(read.argument.state).toBe("ok");
    expect(read.paperMd).toMatchObject({ state: "ok" });
    expect(read.versions).toEqual(["v1"]);
    expect(read.final).toEqual({ state: "dir" });
  });

  it("a Paper that is not there is not_found; a bad name is bad_name", () => {
    const root = project();
    makePaper(root);
    expect(readPaper(root, "nope")).toMatchObject({ ok: false, status: "not_found" });
    expect(readPaper(root, "../alpha")).toMatchObject({ ok: false, status: "bad_name" });
    expect(readPaper(root, ".git")).toMatchObject({ ok: false, status: "bad_name" });
    expect(readPaper(project(), "alpha")).toMatchObject({ ok: false, status: "not_found" });
  });

  it("each way a graph cannot be taken is reported by its own category, and the content is not returned", () => {
    const root = project();
    const cases: Record<string, string> = {
      garbage: "{not json",
      future: JSON.stringify({ ...sample("future"), version: 9 }),
      offschema: JSON.stringify({ version: 1, paper: { id: "offschema" } }),
    };
    for (const [name, text] of Object.entries(cases)) {
      mkdirSync(folder(root, name), { recursive: true });
      writeFileSync(arg(root, name), text);
    }
    mkdirSync(folder(root, "binary"), { recursive: true });
    writeFileSync(arg(root, "binary"), Buffer.from([0xff, 0xfe, 0x00, 0x80]));
    const kinds = Object.fromEntries(
      Object.keys({ ...cases, binary: 1 }).map((name) => {
        const r = readPaper(root, name);
        if (!r.ok) throw new Error(name);
        return [name, r.argument.state === "problem" ? r.argument.problem.kind : r.argument.state];
      })
    );
    expect(kinds).toEqual({
      garbage: "not_json",
      future: "unknown_version",
      offschema: "schema_invalid",
      binary: "not_utf8",
    });
    const off = readPaper(root, "offschema");
    expect(JSON.stringify(off)).not.toContain('"file"');
    // the list says the same thing in a word
    const list = listPapers(root);
    expect(Object.fromEntries(list.papers.map((p) => [p.name, p.argument]))).toMatchObject({
      garbage: "not_json",
      future: "unknown_version",
      offschema: "schema_invalid",
      binary: "not_utf8",
    });
  });

  it("an unreadable argument.json is `unreadable` with its code, never absent", () => {
    if (isRoot) return;
    const root = project();
    makePaper(root);
    chmodSync(arg(root), 0o000);
    const r = readPaper(root, "alpha");
    if (!r.ok) throw new Error("expected ok");
    expect(r.argument).toMatchObject({
      state: "problem",
      problem: { kind: "unreadable", code: "EACCES" },
    });
    chmodSync(arg(root), 0o644);
  });

  it("a symbolic link where a file, the Paper's folder or papers/ belongs is reported and not followed", () => {
    const root = project();
    makePaper(root);
    const real = join(root, "elsewhere.json");
    writeFileSync(real, JSON.stringify(sample("linked")));
    mkdirSync(folder(root, "linked"), { recursive: true });
    symlinkSync(real, arg(root, "linked"));
    const l = readPaper(root, "linked");
    expect(l.ok && l.argument).toMatchObject({
      state: "problem",
      problem: { kind: "symbolic_link" },
    });
    // the Paper's folder is a link
    symlinkSync(folder(root, "alpha"), folder(root, "folderlink"));
    expect(readPaper(root, "folderlink")).toMatchObject({
      ok: false,
      status: "problem",
      problem: { kind: "symbolic_link" },
    });
    expect(listPapers(root).papers.find((p) => p.name === "folderlink")?.problem?.kind).toBe(
      "symbolic_link"
    );
    // papers/ itself
    const other = project();
    mkdirSync(join(other, "real"), { recursive: true });
    symlinkSync(join(other, "real"), join(other, "papers"));
    expect(listPapers(other)).toMatchObject({ folder: "symbolic_link" });
    expect(readPaper(other, "alpha")).toMatchObject({ ok: false, status: "problem" });
  });

  it("a FIFO in argument.json's place is not opened (the read does not hang) and is reported", () => {
    const root = project();
    makePaper(root);
    rmSync(arg(root));
    const made = spawnSync("mkfifo", [arg(root)]);
    if (made.status !== 0) return; // no mkfifo here
    const r = readPaper(root, "alpha");
    if (!r.ok) throw new Error("expected ok");
    expect(r.argument).toMatchObject({ state: "problem", problem: { kind: "not_regular_file" } });
  });

  it("a file over the limit is too_large, not absent", () => {
    const root = project();
    makePaper(root);
    writeFileSync(join(folder(root), "paper.md"), "x".repeat(PAPER_LIMITS.paperMdMaxBytes + 1));
    const r = readPaper(root, "alpha");
    if (!r.ok) throw new Error("expected ok");
    expect(r.paperMd).toMatchObject({ state: "problem", problem: { kind: "too_large" } });
  });

  it("past the limits the answer says it was cut and counts, it does not pretend", () => {
    const root = project();
    for (let i = 0; i < PAPER_LIMITS.maxPapers + 5; i++)
      mkdirSync(folder(root, `p${String(i).padStart(4, "0")}`), { recursive: true });
    const list = listPapers(root);
    expect(list.papers).toHaveLength(PAPER_LIMITS.maxPapers);
    expect(list.total).toBe(PAPER_LIMITS.maxPapers + 5);
    expect(list.unread).toBe(5);
    // a Paper past the first ones is still readable by name
    expect(
      readPaper(root, `p${String(PAPER_LIMITS.maxPapers + 2).padStart(4, "0")}`)
    ).toMatchObject({
      ok: true,
      argument: { state: "absent" },
    });
  });

  it("a Paper folder with more entries than the bound says its Versions are partial", () => {
    const root = project();
    makePaper(root);
    for (let i = 0; i < PAPER_LIMITS.maxEntries + 3; i++)
      writeFileSync(join(folder(root), `a-${String(i).padStart(5, "0")}.txt`), "");
    const r = readPaper(root, "alpha");
    if (!r.ok) throw new Error("expected ok");
    expect(r.truncated).toBe(true);
    // argument.json is read by name, so a long folder never turns it into "absent"
    expect(r.argument.state).toBe("ok");
  });

  it("the Versions count is exact, at least N (the listing was cut) or not known (the listing failed), never 0 for what was not seen", () => {
    const dir = (name: string) => ({ name, kind: "dir" as const });
    expect(
      versionStanding({
        versions: versionsFromListing({ entries: [dir("v1"), dir("v2")], more: false }).versions,
      })
    ).toEqual({ state: "exact", count: 2 });
    const cut = versionsFromListing({ entries: [dir("v1")], more: true });
    expect(versionStanding(cut)).toEqual({ state: "at_least", count: 1 });
    const failed = versionsFromListing({ error: "EACCES" });
    expect(failed).toEqual({ versions: [], truncated: false, unreadable: "EACCES" });
    expect(
      versionStanding({ versions: failed.versions, versionsUnreadable: failed.unreadable })
    ).toEqual({ state: "unknown" });
  });

  it.skipIf(isRoot)(
    "a Paper folder that cannot be listed says its Versions are not known (read and list), and still reads argument.json",
    () => {
      const root = project();
      makePaper(root);
      chmodSync(folder(root), 0o311); // traversable, not listable
      const r = readPaper(root, "alpha");
      if (!r.ok) throw new Error("expected ok");
      expect(r.versionsUnreadable).toBe("EACCES");
      expect(r.versions).toEqual([]);
      expect(r.argument.state).toBe("ok");
      const entry = listPapers(root).papers.find((p) => p.name === "alpha");
      expect(entry?.versionsUnreadable).toBe("EACCES");
      chmodSync(folder(root), 0o755);
      const ok = readPaper(root, "alpha");
      if (!ok.ok) throw new Error("expected ok");
      expect(ok.versionsUnreadable).toBeUndefined();
      expect(ok.versions).toEqual(["v1"]);
    }
  );

  it.skipIf(isRoot)(
    "a papers/ that cannot be listed is not 'no lookalike': the name is not resolved, and a write is refused",
    () => {
      const root = project();
      makePaper(root);
      chmodSync(join(root, "papers"), 0o311);
      try {
        const r = resolvePaperFolder(root, "alpha");
        expect(r).toMatchObject({ ok: false, status: "problem" });
        expect(readPaper(root, "alpha")).toMatchObject({ ok: false, status: "problem" });
        const before = readFileSync(arg(root), "utf8");
        expect(writePaperArgument(root, "alpha", sample(), "x")).toMatchObject({
          refused: { reason: "folder" },
        });
        expect(readFileSync(arg(root), "utf8")).toBe(before);
      } finally {
        chmodSync(join(root, "papers"), 0o755);
      }
    }
  );

  it("two folders that differ only by case are both listed with each other named; opening one is refused where the exact name is not there", () => {
    const root = project();
    makePaper(root, "Alpha");
    makePaper(root, "alpha");
    const list = listPapers(root);
    expect(list.papers.find((p) => p.name === "Alpha")?.lookalikes).toEqual(["alpha"]);
    expect(readPaper(root, "Alpha").ok).toBe(true);
    expect(readPaper(root, "ALPHA")).toMatchObject({ ok: false, status: "name_collision" });
  });

  it("past the name listing's bound the lookalike check is not made, and the read says so", () => {
    const root = project();
    makePaper(root);
    expect(readPaper(root, "alpha")).not.toHaveProperty("collisionCheck");
    for (let i = 0; i < 5001; i++) mkdirSync(join(root, "papers", `bulk-${i}`));
    expect(readPaper(root, "alpha")).toMatchObject({ ok: true, collisionCheck: "not_run" });
  });

  it("the fingerprint notices a changed graph, a new Version and a vanished papers/", () => {
    const root = project();
    makePaper(root);
    const a = papersFingerprint(root);
    expect(papersFingerprint(root)).toEqual(a);
    mkdirSync(join(folder(root), "v2"));
    const b = papersFingerprint(root);
    expect(b.get("alpha")).not.toBe(a.get("alpha"));
    rmSync(join(root, "papers"), { recursive: true });
    expect(papersFingerprint(root).get("")).toBe("-");
  });
});

describe("writing a Paper's argument.json", () => {
  const read = (root: string) => {
    const r = readPaper(root, "alpha");
    if (!r.ok || r.argument.state !== "ok") throw new Error("expected a graph");
    return r.argument;
  };

  it("saves on the fingerprint that was read, as a same-folder temp file renamed over, with no temp left", () => {
    const root = project();
    makePaper(root);
    const before = untouched(root);
    const held = read(root);
    const next = { ...(held.file as SharedArgumentFile), paper: { id: "alpha", title: "Renamed" } };
    const out = writePaperArgument(root, "alpha", next, held.fingerprint);
    expect(out).toMatchObject({ saved: { fingerprint: expect.any(String) } });
    expect(JSON.parse(readFileSync(arg(root), "utf8")).paper.title).toBe("Renamed");
    expect(readdirSync(folder(root)).filter((n) => n.endsWith(".tmp"))).toEqual([]);
    // paper.md, v1/ and final/ are byte for byte what they were
    expect(untouched(root)).toEqual(before);
  });

  it("writes the same content as `unchanged`, and a Paper with no graph yet is written on `null`", () => {
    const root = project();
    makePaper(root);
    const held = read(root);
    expect(writePaperArgument(root, "alpha", held.file, held.fingerprint)).toMatchObject({
      unchanged: { fingerprint: held.fingerprint },
    });
    mkdirSync(folder(root, "beta"), { recursive: true });
    expect(writePaperArgument(root, "beta", sample("beta"), null)).toMatchObject({ saved: {} });
    expect(existsSync(arg(root, "beta"))).toBe(true);
  });

  it("a file that was changed after the read is a conflict and nothing is written", () => {
    const root = project();
    makePaper(root);
    const held = read(root);
    const other = { ...sample("alpha"), paper: { id: "alpha", title: "Changed by an agent" } };
    writeFileSync(arg(root), `${JSON.stringify(other, null, 2)}\n`);
    const bytes = readFileSync(arg(root), "utf8");
    const out = writePaperArgument(
      root,
      "alpha",
      { ...sample("alpha"), paper: { id: "alpha", title: "Mine" } },
      held.fingerprint
    );
    expect(out).toMatchObject({ conflict: { fingerprint: expect.any(String) } });
    expect(readFileSync(arg(root), "utf8")).toBe(bytes);
  });

  it("a file that appeared (the writer saw none) or vanished (it saw one) is a conflict", () => {
    const root = project();
    makePaper(root);
    expect(writePaperArgument(root, "alpha", sample(), null)).toMatchObject({ conflict: {} });
    const held = read(root);
    rmSync(arg(root));
    expect(writePaperArgument(root, "alpha", sample(), held.fingerprint)).toMatchObject({
      conflict: { fingerprint: null },
    });
    expect(existsSync(arg(root))).toBe(false);
  });

  it("a value off the schema, or with another paper.id, is refused and nothing is written", () => {
    const root = project();
    makePaper(root);
    const held = read(root);
    const before = readFileSync(arg(root), "utf8");
    expect(writePaperArgument(root, "alpha", { version: 1 }, held.fingerprint)).toMatchObject({
      invalid: expect.any(Array),
    });
    expect(writePaperArgument(root, "alpha", sample("beta"), held.fingerprint)).toEqual({
      paper_id: { expected: "alpha", got: "beta" },
    });
    expect(readFileSync(arg(root), "utf8")).toBe(before);
  });

  it("a broken file is never overwritten, whatever fingerprint is presented", () => {
    const root = project();
    makePaper(root);
    for (const text of [
      "{not json",
      JSON.stringify({ ...sample(), version: 7 }),
      JSON.stringify({ version: 1 }),
    ]) {
      writeFileSync(arg(root), text);
      const fp = "0".repeat(64);
      for (const expected of [null, fp]) {
        const out = writePaperArgument(root, "alpha", sample(), expected);
        expect(out).toMatchObject({ refused: { reason: "file" } });
      }
      expect(readFileSync(arg(root), "utf8")).toBe(text);
    }
  });

  it("a link, a FIFO or a directory in argument.json's place is refused and left alone", () => {
    const root = project();
    makePaper(root);
    const real = join(root, "target.json");
    writeFileSync(real, "SECRET");
    rmSync(arg(root));
    symlinkSync(real, arg(root));
    expect(writePaperArgument(root, "alpha", sample(), null)).toMatchObject({
      refused: { reason: "file", problem: { kind: "symbolic_link" } },
    });
    expect(readFileSync(real, "utf8")).toBe("SECRET");
    rmSync(arg(root));
    if (spawnSync("mkfifo", [arg(root)]).status === 0)
      expect(writePaperArgument(root, "alpha", sample(), null)).toMatchObject({
        refused: { reason: "file", problem: { kind: "not_regular_file" } },
      });
    rmSync(arg(root));
    mkdirSync(arg(root));
    expect(writePaperArgument(root, "alpha", sample(), null)).toMatchObject({
      refused: { reason: "file" },
    });
  });

  it("a Paper whose folder is a symbolic link, or under a papers/ that is one, is not written through", () => {
    const root = project();
    mkdirSync(join(root, "real", "alpha"), { recursive: true });
    mkdirSync(join(root, "papers"));
    symlinkSync(join(root, "real", "alpha"), folder(root, "alpha"));
    expect(writePaperArgument(root, "alpha", sample(), null)).toMatchObject({
      refused: { reason: "folder", status: "problem" },
    });
    expect(readdirSync(join(root, "real", "alpha"))).toEqual([]);
    const second = project();
    mkdirSync(join(second, "real", "alpha"), { recursive: true });
    symlinkSync(join(second, "real"), join(second, "papers"));
    expect(writePaperArgument(second, "alpha", sample(), null)).toMatchObject({
      refused: { reason: "folder", status: "problem" },
    });
    expect(readdirSync(join(second, "real", "alpha"))).toEqual([]);
  });

  it("a Paper that does not exist is not created, and a bad or lookalike name is refused", () => {
    const root = project();
    makePaper(root);
    expect(writePaperArgument(root, "gamma", sample("gamma"), null)).toMatchObject({
      refused: { reason: "folder", status: "not_found" },
    });
    expect(existsSync(folder(root, "gamma"))).toBe(false);
    expect(writePaperArgument(root, "../x", sample("../x"), null)).toMatchObject({
      refused: { reason: "folder", status: "bad_name" },
    });
    expect(writePaperArgument(root, "ALPHA", sample("ALPHA"), null)).toMatchObject({
      refused: { reason: "folder", status: "name_collision" },
    });
  });

  it("a write that fails in the middle leaves no temporary file and the file unchanged, and says so by throwing", () => {
    const root = project();
    makePaper(root);
    const held = read(root);
    const before = readFileSync(arg(root), "utf8");
    expect(() =>
      writePaperArgument(
        root,
        "alpha",
        { ...(held.file as SharedArgumentFile), paper: { id: "alpha", title: "X" } },
        held.fingerprint,
        {
          beforeRename: () => {
            throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
          },
        }
      )
    ).toThrow("disk full");
    expect(readFileSync(arg(root), "utf8")).toBe(before);
    expect(readdirSync(folder(root)).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });

  it("the folder swapped for a link between the staging and the rename: nothing written, no temp file", () => {
    const root = project();
    makePaper(root);
    const held = read(root);
    const outside = join(root, "outside");
    mkdirSync(outside);
    const out = writePaperArgument(
      root,
      "alpha",
      { ...(held.file as SharedArgumentFile), paper: { id: "alpha", title: "X" } },
      held.fingerprint,
      {
        beforeRename: () => {
          renameFolderAway(root);
          symlinkSync(outside, folder(root, "alpha"));
        },
      }
    );
    expect(out).toEqual({ folder_changed: true });
    expect(readdirSync(outside)).toEqual([]);
  });

  it("a temporary file a killed write left (older than ten minutes) is swept by the next successful write; a young one, and any other file, stays", () => {
    const root = project();
    makePaper(root);
    const stale = join(folder(root), ".argument.json.0123456789abcdef.tmp");
    const young = join(folder(root), ".argument.json.fedcba9876543210.tmp");
    const other = join(folder(root), ".argument.json.notours.tmp");
    // the argument library's other writer names its files alike; they are not this writer's to remove
    const reading = join(folder(root), ".reading.json.0123456789abcdef.tmp");
    for (const f of [stale, young, other, reading]) writeFileSync(f, "half");
    const old = new Date(Date.now() - 20 * 60 * 1000);
    utimesSync(stale, old, old);
    utimesSync(other, old, old);
    utimesSync(reading, old, old);
    const fp = readPaper(root, "alpha");
    if (!fp.ok || fp.argument.state !== "ok") throw new Error("fixture");
    const next = { ...sample(), paper: { id: "alpha", title: "Changed" } };
    expect(writePaperArgument(root, "alpha", next, fp.argument.fingerprint)).toHaveProperty(
      "saved"
    );
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(young)).toBe(true);
    expect(existsSync(other)).toBe(true);
    expect(existsSync(reading)).toBe(true);
  });

  it("the folder swapped for a link before the temporary file is made: not a byte of the content is written outside, nothing is left there", () => {
    const root = project();
    makePaper(root);
    const held = read(root);
    const outside = join(root, "outside");
    mkdirSync(outside);
    let sizeWhenMade = -1;
    const out = writePaperArgument(
      root,
      "alpha",
      { ...(held.file as SharedArgumentFile), paper: { id: "alpha", title: "X" } },
      held.fingerprint,
      {
        beforeCreate: () => {
          renameFolderAway(root);
          symlinkSync(outside, folder(root, "alpha"));
        },
        afterCreate: (tmp) => {
          sizeWhenMade = statSync(tmp).size;
        },
      }
    );
    expect(out).toEqual({ folder_changed: true });
    expect(sizeWhenMade).toBe(0);
    expect(readdirSync(outside)).toEqual([]);
  });

  it("keeps the permission bits of the file it replaces", () => {
    const root = project();
    makePaper(root);
    chmodSync(arg(root), 0o640);
    const held = read(root);
    writePaperArgument(
      root,
      "alpha",
      { ...(held.file as SharedArgumentFile), paper: { id: "alpha", title: "Y" } },
      held.fingerprint
    );
    expect(statSync(arg(root)).mode & 0o777).toBe(0o640);
  });

  it("a hard-linked argument.json is replaced by a new file; the other name keeps its old content", () => {
    const root = project();
    makePaper(root);
    const other = join(root, "backup.json");
    linkSync(arg(root), other);
    const old = readFileSync(other, "utf8");
    const held = read(root);
    writePaperArgument(
      root,
      "alpha",
      { ...(held.file as SharedArgumentFile), paper: { id: "alpha", title: "Z" } },
      held.fingerprint
    );
    expect(readFileSync(other, "utf8")).toBe(old);
  });

  it("an unwritable folder fails without a temp file and without a reported save", () => {
    if (isRoot) return;
    const root = project();
    makePaper(root);
    const held = read(root);
    chmodSync(folder(root), 0o555);
    expect(() =>
      writePaperArgument(
        root,
        "alpha",
        { ...(held.file as SharedArgumentFile), paper: { id: "alpha", title: "Q" } },
        held.fingerprint
      )
    ).toThrow();
    chmodSync(folder(root), 0o755);
    expect(readdirSync(folder(root)).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });
});

import { renameSync } from "node:fs";

function renameFolderAway(root: string) {
  renameSync(folder(root, "alpha"), join(root, "alpha-moved"));
}
