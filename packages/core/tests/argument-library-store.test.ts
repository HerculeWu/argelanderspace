/**
 * The argument library store (ADR 0017, contracts 第一款) against tmp dirs: byte-exact round trip, schema-refused
 * writes that touch nothing, fingerprint conflicts, graph-rule problems that do not block a write, system-error
 * reads, the old-format files left alone, and the folders it writes accepted by sci-skills' own `check`.
 */

import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SharedArgumentFile } from "@argelanderspace/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { argumentGraphDir, replaceArgumentGraph } from "../src/argument-graphs/store.js";
import {
  ArgumentLibraryFileError,
  argumentFingerprint,
  argumentFolderPath,
  argumentLibraryDir,
  listArgumentKeys,
  readArgumentFolder,
  readLegacyArgumentGraph,
  serializeArgumentFile,
  writeArgumentFile,
} from "../src/argument-library/store.js";

const tmpDirs: string[] = [];
const tmpDataDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "aspace-arglib-"));
  tmpDirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const KEY = "2010MNRAS.401..105K";

function card(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    kind: id.startsWith("e-") ? "end" : id.startsWith("n-") ? "native" : "result",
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
    ...over,
  };
}

/** A graph sci-skills' `check` accepts: n-law -> r-width -> e-main, the figure cited by a Ground's source. */
function sample(paperId = KEY): SharedArgumentFile {
  return {
    version: 1,
    paper: { id: paperId, title: "A paper" },
    arguments: [
      card("n-law"),
      card("r-width", { grounds: [{ text: "widths over time", source: "f-widths" }] }),
      card("e-main"),
    ],
    figures: [
      {
        id: "f-widths",
        kind: "figure",
        file: `figures/${paperId}-f-widths.png`,
        shows: "Fig. 4: widths",
      },
    ],
    edges: [
      { from: "n-law", to: "r-width", role: "warrant" },
      { from: "r-width", to: "e-main", role: "grounds" },
    ],
  } as SharedArgumentFile;
}

const fileOf = (dataDir: string, key = KEY) =>
  join(argumentFolderPath(dataDir, key), "argument.json");
const bytesOf = (dataDir: string, key = KEY) => readFileSync(fileOf(dataDir, key));

function writeOk(dataDir: string, value: unknown, expected: string | null = null, key = KEY) {
  const out = writeArgumentFile(dataDir, key, value, expected);
  if (!("saved" in out)) throw new Error(`expected a save, got ${JSON.stringify(out)}`);
  return out.saved.fingerprint;
}

describe("reading", () => {
  it("a Work without a folder reads as no graph, and nothing is created", () => {
    const dataDir = tmpDataDir();
    const state = readArgumentFolder(dataDir, KEY);
    expect(state).toEqual({
      key: KEY,
      folder: KEY,
      argument: null,
      reading: { state: "absent" },
      readingFingerprint: null,
      figures: [],
    });
    expect(existsSync(argumentLibraryDir(dataDir))).toBe(false);
  });

  it("returns the file, its fingerprint over the exact bytes, reading.json and the figure names", () => {
    const dataDir = tmpDataDir();
    const fp = writeOk(dataDir, sample());
    const dir = argumentFolderPath(dataDir, KEY);
    mkdirSync(join(dir, "figures"));
    writeFileSync(join(dir, "figures", "b.png"), "x");
    writeFileSync(join(dir, "figures", "a.png"), "x");
    mkdirSync(join(dir, "figures", "sub"));
    writeFileSync(
      join(dir, "reading.json"),
      JSON.stringify({ paper: { title: "A paper", year: 2010 }, references: [], audit: [] })
    );
    const state = readArgumentFolder(dataDir, KEY);
    expect(state.argument?.file).toEqual(sample());
    expect(state.argument?.fingerprint).toBe(fp);
    expect(fp).toBe(argumentFingerprint(bytesOf(dataDir)));
    expect(state.reading.state).toBe("ok");
    expect(state.figures).toEqual(["a.png", "b.png"]);
  });

  it("reports reading.json trouble without failing the read", () => {
    const dataDir = tmpDataDir();
    writeOk(dataDir, sample());
    const rf = join(argumentFolderPath(dataDir, KEY), "reading.json");
    writeFileSync(rf, "{ nope");
    expect(readArgumentFolder(dataDir, KEY).reading).toEqual({
      state: "invalid",
      problems: ["reading.json is not valid JSON"],
    });
    writeFileSync(rf, JSON.stringify({ paper: {} }));
    const r = readArgumentFolder(dataDir, KEY).reading;
    expect(r.state).toBe("invalid");
  });

  it("a reading.json that exists but cannot be read is reported unreadable with no fingerprint, never as 'none'; a readable one carries the fingerprint of the bytes parsed", () => {
    const dataDir = tmpDataDir();
    writeOk(dataDir, sample());
    const rf = join(argumentFolderPath(dataDir, KEY), "reading.json");
    // a directory where the file should be (EISDIR) and a file with no read permission (EACCES)
    mkdirSync(rf);
    expect(readArgumentFolder(dataDir, KEY)).toMatchObject({
      reading: { state: "unreadable", code: "EISDIR" },
      readingFingerprint: null,
    });
    rmSync(rf, { recursive: true });
    writeFileSync(rf, JSON.stringify({ paper: { title: "A paper" } }));
    chmodSync(rf, 0o000);
    try {
      expect(readArgumentFolder(dataDir, KEY)).toMatchObject({
        reading: { state: "unreadable", code: "EACCES" },
        readingFingerprint: null,
      });
    } finally {
      chmodSync(rf, 0o644);
    }
    const state = readArgumentFolder(dataDir, KEY);
    expect(state.reading.state).toBe("ok");
    expect(state.readingFingerprint).toBe(argumentFingerprint(readFileSync(rf)));
  });

  it("a file that cannot be used is a system error, never 'no graph', and is not touched", () => {
    const dataDir = tmpDataDir();
    const dir = argumentFolderPath(dataDir, KEY);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "argument.json");
    const cases: [string, string, string][] = [
      ["not json", "{ broken", "not_json"],
      ["wrong shape", JSON.stringify({ version: 1 }), "schema"],
      ["a rev (an unknown key)", JSON.stringify({ ...sample(), rev: 2 }), "schema"],
      [
        "a version this build does not know",
        JSON.stringify({ ...sample(), version: 2 }),
        "future_version",
      ],
      ["half a file", serializeArgumentFile(sample()).slice(0, 120), "not_json"],
    ];
    for (const [, text, reason] of cases) {
      writeFileSync(file, text);
      let caught: unknown;
      try {
        readArgumentFolder(dataDir, KEY);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ArgumentLibraryFileError);
      expect((caught as ArgumentLibraryFileError).problem.reason).toBe(reason);
      expect(readFileSync(file, "utf8")).toBe(text);
      // a write cannot get past it either, whatever fingerprint the writer presents: nobody could have read it
      const mtime = statSync(file, { bigint: true }).mtimeNs;
      for (const expected of [null, argumentFingerprint(text)]) {
        let thrown: unknown;
        try {
          writeArgumentFile(dataDir, KEY, sample(), expected);
        } catch (err) {
          thrown = err;
        }
        expect(thrown).toBeInstanceOf(ArgumentLibraryFileError);
        expect((thrown as ArgumentLibraryFileError).problem.reason).toBe(reason);
        expect(readFileSync(file, "utf8")).toBe(text);
        expect(statSync(file, { bigint: true }).mtimeNs).toBe(mtime);
        expect(readdirSync(dir)).toEqual(["argument.json"]);
      }
    }
  });

  it("a directory where the file should be is a system error (EISDIR)", () => {
    const dataDir = tmpDataDir();
    mkdirSync(join(argumentFolderPath(dataDir, KEY), "argument.json"), { recursive: true });
    expect(() => readArgumentFolder(dataDir, KEY)).toThrow(ArgumentLibraryFileError);
    expect(() => writeArgumentFile(dataDir, KEY, sample(), null)).toThrow(ArgumentLibraryFileError);
  });

  it.skipIf(process.getuid?.() === 0)("an unreadable file is a system error", () => {
    const dataDir = tmpDataDir();
    writeOk(dataDir, sample());
    const file = fileOf(dataDir);
    chmodSync(file, 0o000);
    try {
      expect(() => readArgumentFolder(dataDir, KEY)).toThrow(/could not be read/);
    } finally {
      chmodSync(file, 0o600);
    }
  });

  it("a key that cannot be a folder is unsafe_key", () => {
    const dataDir = tmpDataDir();
    expect(() => readArgumentFolder(dataDir, "")).toThrow(ArgumentLibraryFileError);
    expect(() => writeArgumentFile(dataDir, "shorts", sample(), null)).toThrow(
      ArgumentLibraryFileError
    );
    expect(existsSync(argumentLibraryDir(dataDir))).toBe(false);
  });
});

describe("writing", () => {
  it("first write creates the folder; the file is the schema's fields, pretty JSON with a final newline", () => {
    const dataDir = tmpDataDir();
    expect(existsSync(argumentLibraryDir(dataDir))).toBe(false);
    const fp = writeOk(dataDir, sample());
    const text = readFileSync(fileOf(dataDir), "utf8");
    expect(text).toBe(`${JSON.stringify(sample(), null, 2)}\n`);
    expect(text).toBe(serializeArgumentFile(sample()));
    expect(fp).toBe(argumentFingerprint(text));
    expect(Object.keys(JSON.parse(text))).toEqual([
      "version",
      "paper",
      "arguments",
      "figures",
      "edges",
    ]);
    expect(readdirSync(argumentFolderPath(dataDir, KEY))).toEqual(["argument.json"]); // no temp file left
  });

  it("a canonically formatted file round trips byte for byte, through read and write", () => {
    const dataDir = tmpDataDir();
    const canonical = serializeArgumentFile(sample());
    mkdirSync(argumentFolderPath(dataDir, KEY), { recursive: true });
    writeFileSync(fileOf(dataDir), canonical);
    const state = readArgumentFolder(dataDir, KEY);
    // the same value written back (nothing changed) is not written at all
    const same = writeArgumentFile(
      dataDir,
      KEY,
      state.argument?.file,
      state.argument?.fingerprint ?? null
    );
    expect(same).toEqual({ unchanged: { fingerprint: argumentFingerprint(canonical) } });
    expect(readFileSync(fileOf(dataDir), "utf8")).toBe(canonical);
    // a change and the change undone give the original bytes again
    const changed = structuredClone(sample());
    changed.paper.title = "Another title";
    const fp2 = writeOk(dataDir, changed, state.argument?.fingerprint ?? null);
    expect(fp2).not.toBe(state.argument?.fingerprint);
    const fp3 = writeOk(dataDir, sample(), fp2);
    expect(readFileSync(fileOf(dataDir), "utf8")).toBe(canonical);
    expect(fp3).toBe(argumentFingerprint(canonical));
  });

  it("saving what the file already holds leaves a hand-formatted file's bytes alone", () => {
    const dataDir = tmpDataDir();
    const handFormatted = `${JSON.stringify(sample(), null, 4)}`; // 4 spaces, no final newline
    mkdirSync(argumentFolderPath(dataDir, KEY), { recursive: true });
    writeFileSync(fileOf(dataDir), handFormatted);
    const fp = argumentFingerprint(handFormatted);
    const before = statSync(fileOf(dataDir), { bigint: true }).mtimeNs;
    const out = writeArgumentFile(dataDir, KEY, sample(), fp);
    expect(out).toEqual({ unchanged: { fingerprint: fp } });
    expect(readFileSync(fileOf(dataDir), "utf8")).toBe(handFormatted);
    expect(statSync(fileOf(dataDir), { bigint: true }).mtimeNs).toBe(before);
  });

  it("non-ASCII text and math survive as written", () => {
    const dataDir = tmpDataDir();
    const g = sample();
    g.arguments[1] = card("r-width", {
      claim: "宽度 $\\alpha$ 增大 35% — “quoted”",
      grounds: [{ text: "x", source: "f-widths" }],
    }) as never;
    writeOk(dataDir, g);
    const state = readArgumentFolder(dataDir, KEY);
    expect(state.argument?.file.arguments[1]?.claim).toBe("宽度 $\\alpha$ 增大 35% — “quoted”");
    expect(bytesOf(dataDir).toString("utf8")).toContain("宽度 $\\\\alpha$ 增大 35% — “quoted”");
  });

  const refusals: [string, (g: Record<string, unknown>) => unknown][] = [
    ["a missing required key", (g) => ({ ...g, edges: undefined })],
    ["an unknown top-level key", (g) => ({ ...g, rev: 1 })],
    [
      "a jump target on a card",
      (g) => ({ ...g, arguments: [{ ...(g.arguments as object[])[0], target: {} }] }),
    ],
    [
      "an unknown kind",
      (g) => ({ ...g, arguments: [{ ...(g.arguments as object[])[0], kind: "normal" }] }),
    ],
    [
      "an id prefix that disagrees with kind",
      (g) => ({ ...g, arguments: [{ ...(g.arguments as object[])[0], id: "r-law" }] }),
    ],
    [
      "a long title",
      (g) => ({ ...g, arguments: [{ ...(g.arguments as object[])[0], title: "x".repeat(81) }] }),
    ],
    [
      "empty Grounds",
      (g) => ({ ...g, arguments: [{ ...(g.arguments as object[])[0], grounds: [] }] }),
    ],
    [
      "a numeric Ground without a source",
      (g) => ({
        ...g,
        arguments: [{ ...(g.arguments as object[])[0], grounds: [{ text: "29 pc" }] }],
      }),
    ],
    [
      "no main End",
      (g) => ({
        ...g,
        arguments: (g.arguments as { rank?: string }[]).map((a) =>
          a.rank ? { ...a, rank: "side" } : a
        ),
      }),
    ],
    [
      "a bad bibcode",
      (g) => ({ ...g, arguments: [{ ...(g.arguments as object[])[0], cites: ["nope"] }] }),
    ],
    [
      "a bad edge role",
      (g) => ({ ...g, edges: [{ from: "n-law", to: "r-width", role: "claim" }] }),
    ],
    [
      "a figure with an id that is neither f- nor t-",
      (g) => ({ ...g, figures: [{ ...(g.figures as object[])[0], id: "x-widths" }] }),
    ],
    [
      "a figure with an unknown kind",
      (g) => ({ ...g, figures: [{ ...(g.figures as object[])[0], kind: "plot" }] }),
    ],
    [
      "a figure whose file is a number",
      (g) => ({ ...g, figures: [{ ...(g.figures as object[])[0], file: 3 }] }),
    ],
    [
      "a figure without shows",
      (g) => ({ ...g, figures: [{ ...(g.figures as object[])[0], shows: " " }] }),
    ],
    [
      "an extra key on a figure",
      (g) => ({ ...g, figures: [{ ...(g.figures as object[])[0], caption: "x" }] }),
    ],
    ["an extra key on paper", (g) => ({ ...g, paper: { ...(g.paper as object), year: 2010 } })],
    [
      "an extra key on a Ground",
      (g) => ({
        ...g,
        arguments: [
          {
            ...(g.arguments as object[])[0],
            grounds: [{ text: "a measured quantity", note: "x" }],
          },
        ],
      }),
    ],
    [
      "an End without a sentence",
      (g) => ({
        ...g,
        arguments: (g.arguments as { rank?: string }[]).map((a) => {
          if (!a.rank) return a;
          const { sentence: _s, ...rest } = a as Record<string, unknown>;
          return rest;
        }),
      }),
    ],
    [
      "an End without a reader",
      (g) => ({
        ...g,
        arguments: (g.arguments as { rank?: string }[]).map((a) => {
          if (!a.rank) return a;
          const { reader: _r, ...rest } = a as Record<string, unknown>;
          return rest;
        }),
      }),
    ],
    [
      "a rank on a card that is not an End",
      (g) => ({
        ...g,
        arguments: [
          { ...(g.arguments as object[])[0], rank: "side" },
          ...(g.arguments as object[]).slice(1),
        ],
      }),
    ],
    ["version 2", (g) => ({ ...g, version: 2 })],
    ["null", () => null],
    ["an array", () => []],
  ];
  for (const [name, mutate] of refusals) {
    it(`refuses ${name} and writes nothing`, () => {
      const dataDir = tmpDataDir();
      const bad = mutate(structuredClone(sample()) as unknown as Record<string, unknown>);
      // nothing existed: no folder, no library directory
      const out = writeArgumentFile(dataDir, KEY, bad, null);
      expect("invalid" in out && out.invalid.length > 0).toBe(true);
      expect(existsSync(argumentLibraryDir(dataDir))).toBe(false);
      // a file existed: its bytes and mtime are untouched
      const fp = writeOk(dataDir, sample());
      const before = bytesOf(dataDir);
      const mtime = statSync(fileOf(dataDir), { bigint: true }).mtimeNs;
      const again = writeArgumentFile(dataDir, KEY, bad, fp);
      expect("invalid" in again).toBe(true);
      expect(bytesOf(dataDir).equals(before)).toBe(true);
      expect(statSync(fileOf(dataDir), { bigint: true }).mtimeNs).toBe(mtime);
      expect(readdirSync(argumentFolderPath(dataDir, KEY))).toEqual(["argument.json"]);
    });
  }

  it("a stale fingerprint is a conflict that names the current one and writes nothing", () => {
    const dataDir = tmpDataDir();
    const fp1 = writeOk(dataDir, sample());
    const second = structuredClone(sample());
    second.paper.title = "second";
    const fp2 = writeOk(dataDir, second, fp1);
    const third = structuredClone(sample());
    third.paper.title = "third";
    const out = writeArgumentFile(dataDir, KEY, third, fp1);
    expect(out).toEqual({ conflict: { fingerprint: fp2 } });
    expect(bytesOf(dataDir).toString("utf8")).toBe(serializeArgumentFile(second));
  });

  it("'there was no file' is a conflict once a file exists; a fingerprint is a conflict once it is gone", () => {
    const dataDir = tmpDataDir();
    const fp = writeOk(dataDir, sample());
    expect(writeArgumentFile(dataDir, KEY, sample(), null)).toEqual({
      conflict: { fingerprint: fp },
    });
    rmSync(fileOf(dataDir));
    expect(writeArgumentFile(dataDir, KEY, sample(), fp)).toEqual({
      conflict: { fingerprint: null },
    });
    expect(existsSync(fileOf(dataDir))).toBe(false);
  });

  it("an external edit between read and write is caught by the fingerprint", () => {
    const dataDir = tmpDataDir();
    const fp = writeOk(dataDir, sample());
    const handEdited = serializeArgumentFile(sample()).replace("A paper", "A paper (edited)");
    writeFileSync(fileOf(dataDir), handEdited);
    const mine = structuredClone(sample());
    mine.paper.title = "mine";
    expect(writeArgumentFile(dataDir, KEY, mine, fp)).toEqual({
      conflict: { fingerprint: argumentFingerprint(handEdited) },
    });
    expect(readFileSync(fileOf(dataDir), "utf8")).toBe(handEdited);
  });

  it("graph-rule problems do not block a write: a cycle, an unused non-End card, a dangling edge, a self loop", () => {
    const dataDir = tmpDataDir();
    const g = sample();
    g.arguments.push(card("r-b") as never, card("d-loose", { kind: "discussion" }) as never);
    g.edges.push(
      { from: "r-width", to: "r-b", role: "grounds" },
      { from: "r-b", to: "r-width", role: "grounds" }, // a cycle
      { from: "r-b", to: "r-ghost", role: "backing" }, // names no card
      { from: "r-b", to: "r-b", role: "rebuttal" } // a self loop
    );
    const fp = writeOk(dataDir, g);
    expect(readArgumentFolder(dataDir, KEY).argument?.fingerprint).toBe(fp);
  });

  it("a failed write leaves no temp file and no folder it created", () => {
    const dataDir = tmpDataDir();
    // make the rename fail: the target path is a non-empty directory ... but then the read throws first; use a
    // read-only library directory instead (skipped for root)
    if (process.getuid?.() === 0) return;
    mkdirSync(argumentLibraryDir(dataDir), { recursive: true });
    chmodSync(argumentLibraryDir(dataDir), 0o500);
    try {
      expect(() => writeArgumentFile(dataDir, KEY, sample(), null)).toThrow();
    } finally {
      chmodSync(argumentLibraryDir(dataDir), 0o700);
    }
    expect(readdirSync(argumentLibraryDir(dataDir))).toEqual([]);
  });
});

describe("folders", () => {
  it("a key with & + . and non-ASCII letters is its own folder name", () => {
    const dataDir = tmpDataDir();
    for (const key of ["2003A&A...400..903K", "2021ApJ...908L..30+", "Küpper2010"]) {
      writeOk(dataDir, sample(key), null, key);
      expect(readdirSync(argumentLibraryDir(dataDir))).toContain(key);
    }
    expect(listArgumentKeys(dataDir)).toEqual([
      "2003A&A...400..903K",
      "2021ApJ...908L..30+",
      "Küpper2010",
    ]);
    expect(readArgumentFolder(dataDir, "Küpper2010").folder).toBe("Küpper2010");
  });

  it("an unsafe key is written under its escaped name and listed as the key", () => {
    const dataDir = tmpDataDir();
    const key = "a b/c";
    writeOk(dataDir, sample(key), null, key);
    expect(readdirSync(argumentLibraryDir(dataDir))).toEqual(["a%20b%2Fc"]);
    expect(readArgumentFolder(dataDir, key).argument?.file.paper.id).toBe(key);
    expect(listArgumentKeys(dataDir)).toEqual([key]);
  });

  it("lists only paper folders: not strays, shorts/, writing/, library.json", () => {
    const dataDir = tmpDataDir();
    writeOk(dataDir, sample());
    const lib = argumentLibraryDir(dataDir);
    mkdirSync(join(lib, "shorts"));
    writeFileSync(join(lib, "shorts", "x.md"), "");
    mkdirSync(join(lib, "writing"));
    writeFileSync(join(lib, "library.json"), "{}");
    mkdirSync(join(lib, "empty2020"));
    mkdirSync(join(lib, "has space"));
    writeFileSync(join(lib, "has space", "argument.json"), "{}");
    mkdirSync(join(lib, "readingonly2020"));
    writeFileSync(join(lib, "readingonly2020", "reading.json"), "{}");
    expect(listArgumentKeys(dataDir)).toEqual([KEY, "readingonly2020"]);
    expect(listArgumentKeys(join(dataDir, "nowhere"))).toEqual([]);
  });

  it("the same folder listed in decomposed Unicode is not a lookalike", () => {
    const dataDir = tmpDataDir();
    const nfc = "K\u00fcpper2010";
    const nfd = nfc.normalize("NFD");
    expect(nfd).not.toBe(nfc);
    mkdirSync(join(argumentLibraryDir(dataDir), nfd), { recursive: true });
    // no collision is reported (on Linux the NFC folder simply does not exist: no graph yet)
    expect(readArgumentFolder(dataDir, nfc).argument).toBeNull();
    expect(writeArgumentFile(dataDir, nfc, sample(nfc), null)).toHaveProperty("saved");
    // while a differently cased name still is one
    expect(() => readArgumentFolder(dataDir, "k\u00fcpper2010")).toThrow(/case-insensitive/);
  });

  it("a folder that a case-insensitive filesystem would open for another key is refused, not used", () => {
    const dataDir = tmpDataDir();
    writeOk(dataDir, sample("Lee2024"), null, "Lee2024");
    expect(() => readArgumentFolder(dataDir, "lee2024")).toThrow(/case-insensitive/);
    let caught: unknown;
    try {
      writeArgumentFile(dataDir, "lee2024", sample("lee2024"), null);
    } catch (err) {
      caught = err;
    }
    expect((caught as ArgumentLibraryFileError).kind).toBe("name_collision");
    expect(readdirSync(argumentLibraryDir(dataDir))).toEqual(["Lee2024"]);
    // the exact key still works
    expect(readArgumentFolder(dataDir, "Lee2024").argument).not.toBeNull();
  });
});

describe("the old format", () => {
  const oldGraph = {
    version: 1 as const,
    rev: 3,
    work_id: "doi:10.1/x",
    arguments: [],
    edges: [],
  };

  it("reads as null when there is none, and as the graph when there is; nothing is written either way", () => {
    const dataDir = tmpDataDir();
    expect(readLegacyArgumentGraph(dataDir, "doi:10.1/x")).toBeNull();
    expect(existsSync(argumentGraphDir(dataDir))).toBe(false);
    const saved = replaceArgumentGraph(dataDir, { ...oldGraph, rev: 0 });
    expect("saved" in saved).toBe(true);
    expect(readLegacyArgumentGraph(dataDir, "doi:10.1/x")?.rev).toBe(1);
  });

  it("only a missing file is 'no old graph': a plain file where the directory should be is a system error", () => {
    const dataDir = tmpDataDir();
    writeFileSync(argumentGraphDir(dataDir), "not a directory");
    expect(() => readLegacyArgumentGraph(dataDir, "doi:10.1/x")).toThrow(/could not be read/);
    expect(readFileSync(argumentGraphDir(dataDir), "utf8")).toBe("not a directory");
  });

  it.skipIf(process.getuid?.() === 0)(
    "a directory that cannot be searched is a system error, not 'no old graph'",
    () => {
      const dataDir = tmpDataDir();
      replaceArgumentGraph(dataDir, { ...oldGraph, rev: 0 });
      chmodSync(argumentGraphDir(dataDir), 0o000);
      try {
        expect(() => readLegacyArgumentGraph(dataDir, "doi:10.1/x")).toThrow(/could not be read/);
      } finally {
        chmodSync(argumentGraphDir(dataDir), 0o700);
      }
    }
  );

  it("old files stay byte for byte through new reads and writes", () => {
    const dataDir = tmpDataDir();
    replaceArgumentGraph(dataDir, { ...oldGraph, rev: 0 });
    const dir = argumentGraphDir(dataDir);
    const snapshot = () =>
      readdirSync(dir).map((n) => [
        n,
        readFileSync(join(dir, n)).toString("base64"),
        statSync(join(dir, n), { bigint: true }).mtimeNs,
      ]);
    const before = snapshot();
    const fp = writeOk(dataDir, sample());
    readArgumentFolder(dataDir, KEY);
    readLegacyArgumentGraph(dataDir, "doi:10.1/x");
    const changed = structuredClone(sample());
    changed.paper.title = "t2";
    writeOk(dataDir, changed, fp);
    expect(snapshot()).toEqual(before);
  });
});

describe("sci-skills' own check on what the store wrote", () => {
  const fixtures = fileURLToPath(new URL("./fixtures/sci-skills-46f4b76", import.meta.url));
  const library = join(fixtures, "build-argument-library/scripts/library.mjs");
  const check = (folder: string) =>
    spawnSync(process.execPath, [library, "check", folder], { encoding: "utf8" });

  it("the fixture's schema and validator are the copies the contracts package validates with", () => {
    for (const [fixture, contracts] of [
      ["build-paper-argument/schema/argument.schema.json", "argument.schema.json"],
      ["build-paper-argument/scripts/json-schema.mjs", "json-schema.mjs"],
    ] as const) {
      const here = readFileSync(join(fixtures, fixture));
      const there = readFileSync(
        fileURLToPath(new URL(`../../contracts/src/sci-skills/${contracts}`, import.meta.url))
      );
      expect(here.equals(there)).toBe(true);
    }
  });

  const reading = {
    paper: { title: "A paper", authors: "Küpper, A.", year: 2010, bibcode: KEY },
    references: [{ card: "n-law", entry: "Küpper A. H. W., et al., 2010, MNRAS, 401, 105" }],
    audit: [],
  };

  it("passes on a folder the store wrote, with reading.json and the figure image beside it", () => {
    const dataDir = tmpDataDir();
    writeOk(dataDir, sample());
    const dir = argumentFolderPath(dataDir, KEY);
    writeFileSync(join(dir, "reading.json"), `${JSON.stringify(reading, null, 2)}\n`);
    mkdirSync(join(dir, "figures"));
    writeFileSync(join(dir, "figures", `${KEY}-f-widths.png`), "png");
    const run = check(dir);
    expect(run.stderr).toBe("");
    expect(run.stdout).toContain(`ok ${dir}`);
    expect(run.status).toBe(0);
  });

  it("a reading.json that check accepts is not shown as invalid by the workbench", () => {
    const dataDir = tmpDataDir();
    writeOk(dataDir, sample());
    const dir = argumentFolderPath(dataDir, KEY);
    mkdirSync(join(dir, "figures"));
    writeFileSync(join(dir, "figures", `${KEY}-f-widths.png`), "png");
    // check looks only at paper.title / paper.year, references[].card|entry|uncited, audit[].cards|note
    const lax = {
      paper: {
        title: "A paper",
        authors: ["Küpper, A.", "Lee, B."],
        doi: 10,
        arxiv: null,
        extra: 1,
      },
      references: [{ card: "n-law", entry: "Küpper 2010", unknown: { a: 1 } }],
      audit: [],
      somethingElse: true,
    };
    writeFileSync(join(dir, "reading.json"), JSON.stringify(lax));
    expect(check(dir).status).toBe(0);
    expect(readArgumentFolder(dataDir, KEY).reading.state).toBe("ok");
  });

  it("passes for a key with & and non-ASCII letters, where the folder is the key", () => {
    const dataDir = tmpDataDir();
    for (const key of ["2003A&A...400..903K", "Küpper2010"]) {
      writeOk(dataDir, sample(key), null, key);
      const dir = argumentFolderPath(dataDir, key);
      writeFileSync(join(dir, "reading.json"), `${JSON.stringify(reading)}\n`);
      mkdirSync(join(dir, "figures"));
      writeFileSync(join(dir, "figures", `${key}-f-widths.png`), "png");
      const run = check(dir);
      expect(run.stdout).toContain("ok ");
      expect(run.status).toBe(0);
    }
  });

  it("a cycle the store accepted is what check wants an Audit Note for, and passes once one names it", () => {
    const dataDir = tmpDataDir();
    const g = sample();
    g.arguments.push(card("r-b") as never);
    g.edges.push(
      { from: "r-width", to: "r-b", role: "grounds" },
      { from: "r-b", to: "r-width", role: "grounds" }
    );
    writeOk(dataDir, g); // the store does not refuse a cycle
    const dir = argumentFolderPath(dataDir, KEY);
    mkdirSync(join(dir, "figures"));
    writeFileSync(join(dir, "figures", `${KEY}-f-widths.png`), "png");
    writeFileSync(join(dir, "reading.json"), JSON.stringify(reading));
    const silent = check(dir);
    expect(silent.status).toBe(1);
    expect(silent.stderr).toMatch(/circular dependency through r-b, r-width/);
    writeFileSync(
      join(dir, "reading.json"),
      JSON.stringify({
        ...reading,
        audit: [
          { cards: ["r-b", "r-width"], note: "Circular dependency: each is the other's Ground." },
        ],
      })
    );
    expect(check(dir).status).toBe(0);
  });

  it("agrees with the store on the schema: a file check refuses, the store refuses to write", () => {
    const dataDir = tmpDataDir();
    const bad = structuredClone(sample()) as unknown as { arguments: { title: string }[] };
    bad.arguments.splice(0, 1, { title: "x".repeat(81) });
    expect("invalid" in writeArgumentFile(dataDir, KEY, bad, null)).toBe(true);
    const dir = join(dataDir, "handmade");
    mkdirSync(dir);
    writeFileSync(join(dir, "argument.json"), JSON.stringify(bad));
    writeFileSync(join(dir, "reading.json"), JSON.stringify(reading));
    const run = check(dir);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("/arguments/0/title has 81 characters");
  });
});
