/**
 * The shared argument file contract (ADR 0017): validation is the upstream schema's, each class of violation is
 * reported, rules the schema cannot state (cycles, unused non-End cards) are not violations, and the HTTP / WS shapes.
 */

import { describe, expect, it } from "vitest";
import {
  ArgumentFolderPutRequestSchema,
  ArgumentFolderReadSchema,
  isSharedArgumentFile,
  ReadingFileSchema,
  type SharedArgument,
  type SharedArgumentFile,
  sharedArgumentProblemLine,
  sharedArgumentProblems,
  WsArgumentChangedSchema,
} from "../src/argument-library.js";
import { WsServerMessageSchema } from "../src/jobs.js";

const card = (id: string, over: Partial<SharedArgument> = {}): SharedArgument => ({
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
});

const validFile = (): SharedArgumentFile => ({
  version: 1,
  paper: { id: "lee2024", title: "A paper" },
  arguments: [card("n-law"), card("r-width"), card("e-main")],
  figures: [
    {
      id: "f-widths",
      kind: "figure",
      file: "figures/lee2024-f-widths.png",
      shows: "Fig. 4: widths",
    },
  ],
  edges: [
    { from: "n-law", to: "r-width", role: "warrant" },
    { from: "r-width", to: "e-main", role: "grounds" },
  ],
});

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

describe("sharedArgumentProblems", () => {
  it("accepts a file that fits the schema", () => {
    expect(sharedArgumentProblems(validFile())).toEqual([]);
    expect(isSharedArgumentFile(validFile())).toBe(true);
  });

  const violations: [string, (f: SharedArgumentFile) => unknown, string][] = [
    ["not an object", () => "x", ""],
    ["a missing top-level key", (f) => ({ ...f, figures: undefined }), ""],
    ["an unknown top-level key (a rev)", (f) => ({ ...f, rev: 3 }), ""],
    ["a version other than 1", (f) => ({ ...f, version: 2 }), "/version"],
    ["a blank paper id", (f) => ({ ...f, paper: { ...f.paper, id: "  " } }), "/paper/id"],
    [
      "no main End",
      (f) => ({ ...f, arguments: f.arguments.map((a) => (a.rank ? { ...a, rank: "side" } : a)) }),
      "/arguments",
    ],
    ["a kind outside the six", (f) => patch(f, 1, { kind: "normal" }), "/arguments/1/kind"],
    [
      "an id prefix that disagrees with kind",
      (f) => patch(f, 1, { id: "m-width" }),
      "/arguments/1/id",
    ],
    [
      "a title over 80 characters",
      (f) => patch(f, 1, { title: "x".repeat(81) }),
      "/arguments/1/title",
    ],
    ["an empty Claim", (f) => patch(f, 1, { claim: "" }), "/arguments/1/claim"],
    ["no Grounds", (f) => patch(f, 1, { grounds: [] }), "/arguments/1/grounds"],
    [
      "a Ground with a number and no source",
      (f) => patch(f, 1, { grounds: [{ text: "29 pc" }] }),
      "/arguments/1/grounds/0",
    ],
    ["a blank Warrant", (f) => patch(f, 1, { warrant: " " }), "/arguments/1/warrant"],
    [
      "an unknown card key (a jump target)",
      (f) => patch(f, 1, { target: "sec-3" }),
      "/arguments/1/target",
    ],
    [
      "a bibcode that is not 19 characters",
      (f) => patch(f, 1, { cites: ["short"] }),
      "/arguments/1/cites/0",
    ],
    [
      "rank on a card that is not an End",
      (f) => patch(f, 1, { rank: "main" }),
      "/arguments/1/rank",
    ],
    ["an End without sentence", (f) => patch(f, 2, { sentence: undefined }), "/arguments/2"],
    [
      "a figure id with the wrong prefix",
      (f) => ({ ...f, figures: [{ ...f.figures[0], id: "x-1" }] }),
      "/figures/0/id",
    ],
    [
      "an edge role outside the four",
      (f) => ({ ...f, edges: [{ from: "n-law", to: "r-width", role: "claim" }] }),
      "/edges/0/role",
    ],
    [
      "an edge leaving an End",
      (f) => ({ ...f, edges: [{ from: "e-main", to: "r-width", role: "grounds" }] }),
      "/edges/0/from",
    ],
  ];
  for (const [name, mutate, at] of violations) {
    it(`reports ${name}`, () => {
      const problems = sharedArgumentProblems(mutate(clone(validFile())));
      expect(problems.length).toBeGreaterThan(0);
      expect(problems.some((p) => p.path === at || p.path.startsWith(`${at}/`))).toBe(true);
    });
  }

  it("a cycle, an unused non-End card and a dangling edge are graph findings, not schema problems", () => {
    const f = validFile();
    f.edges.push({ from: "r-width", to: "r-other", role: "grounds" }); // r-other does not exist
    f.arguments.push(card("r-other", { kind: "result" }));
    f.edges.push({ from: "r-other", to: "r-width", role: "grounds" }); // a cycle r-width <-> r-other
    f.arguments.push(card("d-loose")); // wrong prefix is a schema problem, so use a matching kind
    f.arguments[f.arguments.length - 1] = card("d-loose", { kind: "discussion" }); // nothing uses it, not an End
    f.edges.push({ from: "r-width", to: "r-width", role: "backing" }); // a self loop
    expect(sharedArgumentProblems(f)).toEqual([]);
  });

  it("words a problem as one line the way upstream's check does", () => {
    const [p] = sharedArgumentProblems({ ...validFile(), version: 2 });
    expect(p && sharedArgumentProblemLine(p)).toMatch(/^\/version is 2, not 1/);
  });
});

function patch(f: SharedArgumentFile, i: number, over: Record<string, unknown>) {
  const out = clone(f) as unknown as { arguments: Record<string, unknown>[] };
  out.arguments[i] = { ...out.arguments[i], ...over };
  return out;
}

describe("reading.json shape", () => {
  it("accepts the documented shape and ignores keys it does not know", () => {
    const ok = ReadingFileSchema.safeParse({
      paper: {
        title: "T",
        authors: "Lee, J.",
        year: 2024,
        doi: "10.1/x",
        arxiv: "2401.01234",
        bibcode: "",
        extra: 1,
      },
      references: [{ card: "n-law", entry: "Küpper 2010", uncited: false }],
      audit: [{ cards: ["r-a", "r-b"], note: "Circular dependency" }],
      later: true,
    });
    expect(ok.success).toBe(true);
  });

  it("needs a paper title, and a non-empty note and cards in an Audit Note", () => {
    expect(ReadingFileSchema.safeParse({ paper: { title: " " } }).success).toBe(false);
    expect(
      ReadingFileSchema.safeParse({ paper: { title: "T" }, audit: [{ cards: [], note: "x" }] })
        .success
    ).toBe(false);
    expect(
      ReadingFileSchema.safeParse({ paper: { title: "T" }, audit: [{ cards: ["a"], note: "" }] })
        .success
    ).toBe(false);
    expect(ReadingFileSchema.safeParse({ paper: { title: "T", year: 2024.5 } }).success).toBe(
      false
    );
  });
});

describe("HTTP and WS shapes", () => {
  it("the read response carries the file, its fingerprint and the state of reading.json", () => {
    const ok = ArgumentFolderReadSchema.safeParse({
      work_id: "w",
      key: "lee2024",
      folder: "lee2024",
      argument: validFile(),
      fingerprint: "ab".repeat(32),
      reading: { state: "absent" },
      figures: [],
    });
    expect(ok.success).toBe(true);
    const absent = ArgumentFolderReadSchema.safeParse({
      work_id: "w",
      key: "k",
      folder: "k",
      argument: null,
      fingerprint: null,
      reading: { state: "invalid", problems: ["x"] },
      figures: [],
    });
    expect(absent.success).toBe(true);
  });

  it("a put names the fingerprint it read, null for a file that did not exist", () => {
    expect(
      ArgumentFolderPutRequestSchema.safeParse({ argument: {}, expected_fingerprint: null }).success
    ).toBe(true);
    expect(ArgumentFolderPutRequestSchema.safeParse({ argument: {} }).success).toBe(false);
  });

  it("argument.changed is a server message", () => {
    const msg = {
      type: "argument.changed",
      cause: "external",
      work_id: null,
      key: "k",
      at: "2026-11-28T00:00:00Z",
    };
    expect(WsArgumentChangedSchema.safeParse(msg).success).toBe(true);
    expect(WsServerMessageSchema.safeParse(msg).success).toBe(true);
    expect(WsServerMessageSchema.safeParse({ ...msg, cause: "other" }).success).toBe(false);
  });
});
