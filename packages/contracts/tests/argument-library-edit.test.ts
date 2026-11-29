import { describe, expect, test } from "vitest";
import {
  addCardEdge,
  CARD_ID_PREFIX,
  createArgumentCard,
  createFigureCard,
  deleteCard,
  emptyArgumentFile,
  nextCardId,
  proposedFile,
  removeCardEdge,
  restoreCard,
  type SharedArgumentFile,
  sharedArgumentProblems,
  sizeOfFile,
  updateCard,
} from "../src/index.js";

const card = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  kind: id.startsWith("e-") ? "end" : "result",
  title: `T ${id}`,
  claim: `claim ${id}`,
  grounds: [{ text: "something seen" }],
  warrant: "a rule",
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: [],
  cites: [],
  ...(id.startsWith("e-") ? { rank: "main", sentence: "The line.", reader: "A reader." } : {}),
  ...extra,
});
const file = (): SharedArgumentFile =>
  ({
    version: 1,
    paper: { id: "key", title: "A paper" },
    arguments: [card("r-a"), card("r-b"), card("e-top")],
    figures: [],
    edges: [
      { from: "r-a", to: "r-b", role: "grounds" },
      { from: "r-b", to: "e-top", role: "grounds" },
    ],
  }) as unknown as SharedArgumentFile;

describe("every edit is checked against the shared schema before it can be saved", () => {
  test("the fixture is a valid file", () => {
    expect(sharedArgumentProblems(file())).toEqual([]);
  });

  test("create appends a card with a fresh id of its kind's prefix; a taken id and a missing Claim are refused", () => {
    const base = file();
    const made = createArgumentCard(base, {
      kind: "method",
      title: "M",
      claim: "c",
      warrant: "w",
      grounds: [{ text: "g" }],
    });
    expect(made.ok).toBe(true);
    if (made.ok) {
      expect(made.id).toMatch(/^m-[a-z0-9]{5}$/);
      expect(made.file.arguments.at(-1)).toMatchObject({
        id: made.id,
        kind: "method",
        backing: "",
        cites: [],
      });
      expect(base.arguments).toHaveLength(3); // the input is not changed
    }
    expect(createArgumentCard(base, { kind: "result", title: "x" })).toMatchObject({
      ok: false,
      rejection: { code: "invalid" },
    });
    expect(
      createArgumentCard(
        base,
        { kind: "result", title: "x", claim: "c", warrant: "w", grounds: [{ text: "g" }] },
        "r-a"
      )
    ).toMatchObject({ ok: false, rejection: { code: "duplicate_id", id: "r-a" } });
    // an id that does not carry its kind's letter is the schema's problem
    const wrong = createArgumentCard(
      base,
      { kind: "result", title: "x", claim: "c", warrant: "w", grounds: [{ text: "g" }] },
      "m-oops"
    );
    expect(wrong.ok).toBe(false);
  });

  test("a first card of a Work with no file is valid only as its main End", () => {
    const empty = emptyArgumentFile("key", "A paper");
    expect(sizeOfFile(empty)).toEqual({ arguments: 0, figures: 0, edges: 0 });
    const result = createArgumentCard(empty, {
      kind: "result",
      title: "x",
      claim: "c",
      warrant: "w",
      grounds: [{ text: "g" }],
    });
    expect(result.ok).toBe(false);
    const end = createArgumentCard(empty, {
      kind: "end",
      title: "x",
      claim: "c",
      warrant: "w",
      grounds: [{ text: "g" }],
      rank: "main",
      sentence: "s",
      reader: "r",
    });
    expect(end.ok).toBe(true);
  });

  test("update merges fields, null removes the End-only ones, and it never changes the id", () => {
    const base = file();
    const changed = updateCard(base, "r-a", { claim: "new" });
    expect(changed.ok && changed.file.arguments[0]).toMatchObject({
      id: "r-a",
      claim: "new",
      title: "T r-a",
    });
    expect(updateCard(base, "r-a", { rank: "main" })).toMatchObject({
      ok: false,
      rejection: { code: "invalid" },
    });
    expect(updateCard(base, "e-top", { rank: null })).toMatchObject({ ok: false });
    expect(updateCard(base, "e-top", { sentence: "Another line." }).ok).toBe(true);
    expect(updateCard(base, "ghost", { claim: "x" })).toMatchObject({
      ok: false,
      rejection: { code: "not_found" },
    });
    // a kind change away from the id's prefix is refused
    expect(updateCard(base, "r-a", { kind: "method" }).ok).toBe(false);
  });

  test("figures are cards too: created with an f-/t- id, updated, deleted with their edges", () => {
    const made = createFigureCard(file(), { kind: "table", shows: "A table", file: null });
    expect(made.ok && made.id).toMatch(/^t-[a-z0-9]{5}$/);
    if (!made.ok) return;
    const edged = addCardEdge(made.file, { from: made.id, to: "r-a", role: "grounds" });
    expect(edged.ok).toBe(true);
    if (!edged.ok) return;
    const changed = updateCard(edged.file, made.id, { shows: "A better table" });
    expect(changed.ok && changed.file.figures[0]).toMatchObject({ shows: "A better table" });
    const gone = deleteCard(edged.file, made.id);
    expect(gone.ok && gone.removed).toMatchObject({ list: "figure", edges: [{ index: 2 }] });
    expect(gone.ok && gone.file.figures).toEqual([]);
  });

  test("delete takes the card's edges with it and restore puts both back where they were; the main End cannot be deleted", () => {
    const base = file();
    const gone = deleteCard(base, "r-a");
    if (!gone.ok) throw new Error("delete refused");
    expect(gone.file.arguments.map((a) => a.id)).toEqual(["r-b", "e-top"]);
    expect(gone.file.edges).toEqual([{ from: "r-b", to: "e-top", role: "grounds" }]);
    const back = restoreCard(gone.file, gone.removed);
    expect(back.ok && back.file).toEqual(base);
    expect(deleteCard(base, "e-top")).toMatchObject({ ok: false, rejection: { code: "invalid" } });
    expect(deleteCard(base, "ghost")).toMatchObject({
      ok: false,
      rejection: { code: "not_found" },
    });
    // a card put back twice is refused
    expect(restoreCard(base, gone.removed)).toMatchObject({
      ok: false,
      rejection: { code: "duplicate_id" },
    });
  });

  test("edges: unknown cards, self-loops and repeats are refused; an End is never the source; removal needs the edge", () => {
    const base = file();
    expect(addCardEdge(base, { from: "r-a", to: "ghost", role: "grounds" })).toMatchObject({
      ok: false,
      rejection: { code: "not_found", id: "ghost" },
    });
    expect(addCardEdge(base, { from: "r-a", to: "r-a", role: "grounds" })).toMatchObject({
      ok: false,
      rejection: { code: "self_loop" },
    });
    expect(addCardEdge(base, { from: "r-a", to: "r-b", role: "grounds" })).toMatchObject({
      ok: false,
      rejection: { code: "duplicate_edge" },
    });
    expect(addCardEdge(base, { from: "e-top", to: "r-a", role: "grounds" })).toMatchObject({
      ok: false,
      rejection: { code: "invalid" },
    });
    // a cycle is a graph rule, not a refusal
    expect(addCardEdge(base, { from: "r-b", to: "r-a", role: "warrant" }).ok).toBe(true);
    expect(removeCardEdge(base, { from: "r-a", to: "r-b", role: "grounds" }).ok).toBe(true);
    expect(removeCardEdge(base, { from: "r-b", to: "r-a", role: "grounds" })).toMatchObject({
      ok: false,
      rejection: { code: "edge_not_found" },
    });
  });

  test("the invalid rejection lists at most 50 problems and counts the rest", () => {
    const base = file();
    const many = {
      ...base,
      arguments: [
        ...base.arguments,
        ...Array.from({ length: 80 }, (_, i) => card(`r-x${i}`, { claim: "" })),
      ],
    } as unknown as SharedArgumentFile;
    const refused = createArgumentCard(many, { kind: "result", title: "x" });
    expect(refused.ok).toBe(false);
    if (!refused.ok && refused.rejection.code === "invalid") {
      expect(refused.rejection.problems).toHaveLength(50);
      expect(refused.rejection.more).toBeGreaterThan(0);
    }
  });
});

describe("ids", () => {
  test("nextCardId is the kind's prefix and five base-36 characters, never one the file holds", () => {
    const base = file();
    for (const kind of Object.keys(CARD_ID_PREFIX) as (keyof typeof CARD_ID_PREFIX)[])
      expect(nextCardId(base, kind)).toMatch(new RegExp(`^${CARD_ID_PREFIX[kind]}-[a-z0-9]{5}$`));
    expect(nextCardId(base, "figure")).toMatch(/^f-/);
    // a pinned source that keeps drawing a taken id is lengthened by a counter, not looped on
    const pinned = () => 0;
    const taken = { ...base, arguments: [card("r-00000")] } as unknown as SharedArgumentFile;
    expect(nextCardId(taken, "result", pinned)).toBe("r-000001");
  });
});

describe("a proposed replacement", () => {
  const body = { arguments: file().arguments, edges: file().edges };
  test("fills in the cite key and the Work's title", () => {
    const built = proposedFile("key", "The Work", body);
    expect(built.ok && built.file).toMatchObject({
      version: 1,
      paper: { id: "key", title: "The Work" },
      figures: [],
    });
  });
  test("a paper.id that is not the cite key is refused whatever else is wrong", () => {
    expect(proposedFile("key", "T", { ...body, paper: { id: "other" } })).toEqual({
      ok: false,
      paperIdMismatch: { expected: "key", got: "other" },
    });
    expect(
      proposedFile("key", "T", { ...body, paper: { id: "key", title: "Own title" } })
    ).toMatchObject({
      ok: true,
      file: { paper: { id: "key", title: "Own title" } },
    });
  });
  test("an invalid body is the schema's problems", () => {
    expect(proposedFile("key", "T", { arguments: [], edges: [] })).toMatchObject({
      ok: false,
      rejection: { code: "invalid" },
    });
  });
});
