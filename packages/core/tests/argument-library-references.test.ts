/**
 * The reference counter of the Argument Library (sci-skills-alignment ticket 08): which places cite a member's key or one
 * card, in proposal round files and Paper argument files, with keys that carry `&`, `+` or non-ASCII letters, and files that
 * cannot be read counted as unknown, never as zero.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  countInPaperArgument,
  countInProposal,
  namesTarget,
  parseReferenceTarget,
  REFERENCE_FILE_MAX_BYTES,
  readReferenceCount,
  readReferenceProfile,
} from "../src/argument-library/references.js";

const roots: string[] = [];
const project = () => {
  const root = mkdtempSync(join(tmpdir(), "aspace-refs-"));
  roots.push(root);
  return root;
};
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const put = (root: string, path: string, content: unknown) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), typeof content === "string" ? content : JSON.stringify(content));
};

describe("naming a target", () => {
  it("splits at the first colon, and a key alone is every card of the member", () => {
    expect(parseReferenceTarget("Smith2021")).toEqual({ key: "Smith2021" });
    expect(parseReferenceTarget("Smith2021:e-main")).toEqual({ key: "Smith2021", card: "e-main" });
    expect(parseReferenceTarget("")).toBeNull();
    expect(parseReferenceTarget(":x")).toBeNull();
    expect(parseReferenceTarget("k:")).toBeNull();
  });

  it("matches by string, so & + and non-ASCII letters need no escaping, and a longer key never matches a shorter one", () => {
    for (const key of ["2003A&A...400..903K", "2012ApJ...751...5+", "Küpper2010", "a.b_c-d"]) {
      expect(namesTarget(`${key}:n-x`, { key })).toBe(true);
      expect(namesTarget(`${key}:n-x`, { key, card: "n-x" })).toBe(true);
      expect(namesTarget(`${key}:n-y`, { key, card: "n-x" })).toBe(false);
    }
    expect(namesTarget("Smith2021b:n-x", { key: "Smith2021" })).toBe(false);
    expect(namesTarget("Smith:n-x", { key: "Smith2021" })).toBe(false);
    expect(namesTarget("Smith2021", { key: "Smith2021" })).toBe(false); // a bare key is no card name
  });
});

describe("which backticked text is a card name (the shape the upstream scripts read)", () => {
  const card = (id: string) => ({ id: "V", kind: "verification", design: `uses ${id}` });
  const inProposal = (text: string) => countInProposal({ cards: [card(text)] }, { key: "K" });
  const inPaper = (text: string) =>
    countInPaperArgument({ arguments: [{ id: "n", claim: text }] }, { key: "K" });

  it("no whitespace inside the backticks, and a URL after the colon is not a card name (proposal: CARD_REF, Paper: LIBRARY_REF)", () => {
    for (const count of [inProposal, inPaper]) {
      expect(count("`K:e-main`")).toBe(1);
      expect(count("`K:e-main` and `K:n-law`")).toBe(2);
      expect(count("`K: e-main`")).toBe(0);
      expect(count("` K:e-main `")).toBe(0);
      expect(count("`K:e main`")).toBe(0);
      expect(count("`K://example.org/x`")).toBe(0);
    }
    // the Paper pattern also refuses a name that starts with a slash; the proposal one only a "//"
    expect(inProposal("`K:/e`")).toBe(1);
    expect(inPaper("`K:/e`")).toBe(0);
  });

  it("never fewer than the upstream scripts: a name whose key they do not accept, right before one they do, does not eat its opening backtick", () => {
    for (const count of [inProposal, inPaper]) {
      expect(count("`röser2019:x`K:e-main`")).toBe(1);
      expect(count("`A&A:x`K:e-main`")).toBe(1);
      expect(count("`(see)`K:e-main`")).toBe(1);
      expect(count("``K:e-main``")).toBe(1);
      expect(count("`K:a``K:b`")).toBe(2);
    }
  });
});

describe("counting in the parsed files", () => {
  const key = "2003A&A...400..903K";
  it("proposal: library cards by id, and backticked names in any text; not other backticks, not a prefix of another key", () => {
    const round = {
      version: 1,
      cards: [
        { id: `${key}:e-main`, kind: "library", summary: `repeats \`${key}:e-main\`` },
        { id: `${key}:n-law`, kind: "library" },
        { id: `${key}x:e-main`, kind: "library" },
        {
          id: "V1",
          kind: "verification",
          design: `compare with \`${key}:n-law\` and \`a/b:c\` and ${key}:n-law unquoted`,
        },
      ],
      goal: { quantities: `width (\`${key}:e-main\`)` },
      edges: [],
    };
    expect(countInProposal(round, { key })).toBe(5);
    expect(countInProposal(round, { key, card: "e-main" })).toBe(3);
    expect(countInProposal(round, { key, card: "n-law" })).toBe(2);
    expect(countInProposal(round, { key: "nobody" })).toBe(0);
  });

  it("Paper: Ground sources, `sources` entries and backticked names in text, each place once", () => {
    const argument = {
      version: 1,
      arguments: [
        {
          id: "r-a",
          claim: `As in \`${key}:e-main\`.`,
          grounds: [
            { text: "a", source: `${key}:e-main` },
            { text: "b", source: "r-b" },
            { text: `see \`${key}:n-law\``, source: `${key}:n-law` },
          ],
          sources: [`${key}:e-main`, "figures/x.png"],
          qualifier: "",
        },
      ],
    };
    expect(countInPaperArgument(argument, { key })).toBe(5);
    expect(countInPaperArgument(argument, { key, card: "e-main" })).toBe(3);
  });
});

describe("the Project's files", () => {
  it("counts per file; zero-count files are not listed; the rest of the Project is not read", () => {
    const root = project();
    put(root, "proposals/p/round-1.json", { version: 1, cards: [{ id: "K:e", kind: "library" }] });
    put(root, "proposals/p/round-2.json", {
      version: 1,
      cards: [
        { id: "K:e", kind: "library" },
        { id: "K:f", kind: "library" },
      ],
    });
    put(root, "proposals/p/round-2.progress.md", "`K:e` in a progress file is not counted");
    put(root, "proposals/q/round-1.json", { version: 1, cards: [{ id: "L:e", kind: "library" }] });
    put(root, "papers/x/argument.json", {
      version: 1,
      arguments: [{ id: "n-a", grounds: [{ text: "t", source: "K:f" }], sources: [] }],
    });
    put(root, "notes/round-1.json", { cards: [{ id: "K:e", kind: "library" }] });
    const count = readReferenceCount(root, { key: "K" });
    expect(count).toMatchObject({ known: 4, unknown: 0, target: { key: "K", card: null } });
    expect(count.files).toEqual([
      { kind: "proposal", path: "proposals/p/round-1.json", count: 1 },
      { kind: "proposal", path: "proposals/p/round-2.json", count: 2 },
      { kind: "paper", path: "papers/x/argument.json", count: 1 },
    ]);
  });

  it("an unreadable, non-JSON, misshapen or unknown-version file is unknown with its reason, never zero", () => {
    const root = project();
    put(root, "proposals/a/round-1.json", "{ broken");
    put(root, "proposals/b/round-1.json", { cards: "no" });
    put(root, "proposals/c/round-1.json", { version: 2, cards: [] });
    put(root, "papers/d/argument.json", { version: 1, arguments: {} });
    put(root, "proposals/e/round-1.json", { version: 1, cards: [{ id: "K:e", kind: "library" }] });
    const count = readReferenceCount(root, { key: "K" });
    expect(count.known).toBe(1);
    expect(count.unknown).toBe(4);
    const problems = Object.fromEntries(count.files.map((f) => [f.path, f.problem ?? null]));
    expect(problems).toMatchObject({
      "proposals/a/round-1.json": "not_json",
      "proposals/b/round-1.json": "bad_shape",
      "proposals/c/round-1.json": "unknown_version",
      "papers/d/argument.json": "bad_shape",
      "proposals/e/round-1.json": null,
    });
  });

  it("a symbolic link in place of a file or a folder is reported, not followed", () => {
    const root = project();
    put(root, "outside/round-1.json", { version: 1, cards: [{ id: "K:e", kind: "library" }] });
    mkdirSync(join(root, "proposals", "p"), { recursive: true });
    symlinkSync(
      join(root, "outside", "round-1.json"),
      join(root, "proposals", "p", "round-1.json")
    );
    symlinkSync(join(root, "outside"), join(root, "proposals", "q"));
    const count = readReferenceCount(root, { key: "K" });
    expect(count.known).toBe(0);
    expect(count.unknown).toBe(2);
    expect(count.files.map((f) => f.problem).sort()).toEqual(["symbolic_link", "symbolic_link"]);
  });

  it("a proposals or papers folder that is itself a link is not followed: unknown with its reason", () => {
    const root = project();
    put(root, "elsewhere/p/round-1.json", { version: 1, cards: [{ id: "K:e", kind: "library" }] });
    put(root, "elsewhere2/x/argument.json", {
      version: 1,
      arguments: [{ id: "n", grounds: [{ text: "t", source: "K:e" }] }],
    });
    symlinkSync(join(root, "elsewhere"), join(root, "proposals"));
    symlinkSync(join(root, "elsewhere2"), join(root, "papers"));
    expect(readReferenceCount(root, { key: "K" })).toEqual({
      target: { key: "K", card: null },
      known: 0,
      unknown: 2,
      files: [
        { kind: "proposal", path: "proposals", count: null, problem: "symbolic_link" },
        { kind: "paper", path: "papers", count: null, problem: "symbolic_link" },
      ],
    });
  });

  it("a thing named like a round or argument file that is not a regular file (a folder, a FIFO) is unknown, not skipped", () => {
    const root = project();
    mkdirSync(join(root, "proposals", "p", "round-1.json"), { recursive: true });
    mkdirSync(join(root, "papers", "x", "argument.json"), { recursive: true });
    const fifo = join(root, "proposals", "p", "round-2.json");
    expect(spawnSync("mkfifo", [fifo]).status).toBe(0);
    const count = readReferenceCount(root, { key: "K" });
    expect(count.known).toBe(0);
    expect(count.unknown).toBe(3);
    expect(count.files.map((f) => [f.path, f.problem])).toEqual([
      ["proposals/p/round-1.json", "not_regular_file"],
      ["proposals/p/round-2.json", "not_regular_file"],
      ["papers/x/argument.json", "not_regular_file"],
    ]);
  });

  it("no proposals or papers folder: nothing, known zero", () => {
    expect(readReferenceCount(project(), { key: "K" })).toEqual({
      target: { key: "K", card: null },
      known: 0,
      unknown: 0,
      files: [],
    });
  });
});

describe("a reference file over the size limit is read by no one", () => {
  it("is unknown with the reason too_large (never zero, never read into memory), in the count and in the profile", () => {
    const root = project();
    put(root, "proposals/p/round-1.json", { version: 1, cards: [{ kind: "library", id: "K:e" }] });
    // a sparse file: the size is real, the disk and the memory it would take are not
    put(root, "papers/x/argument.json", "");
    truncateSync(join(root, "papers", "x", "argument.json"), REFERENCE_FILE_MAX_BYTES + 1);
    const count = readReferenceCount(root, { key: "K" });
    expect(count.known).toBe(1);
    expect(count.unknown).toBe(1);
    expect(count.files.find((f) => f.kind === "paper")).toEqual({
      kind: "paper",
      path: "papers/x/argument.json",
      count: null,
      problem: "too_large",
    });
    expect(readReferenceProfile(root, "K")).toMatchObject({ cards: { e: 1 }, unknown: 1 });
  });

  it("the limit is generous: 32 MB, so a real round or argument file is far below it", () => {
    expect(REFERENCE_FILE_MAX_BYTES).toBe(32 * 1024 * 1024);
  });
});
