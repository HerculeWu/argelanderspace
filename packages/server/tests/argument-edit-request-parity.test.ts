/**
 * ADR 0005, the server half of the page parity (sci-skills-alignment ticket 06): the pure edit each `argument` write
 * operation applies (`applyEditRequest`, what `argument create | update | delete | undo_delete | add_edge | remove_edge` run
 * before they write) is exactly the contracts edit function of the same name on the same file. The web test
 * `argument-page-parity.test.tsx` compares what the page writes with those same contracts functions, so page and operation
 * meet at one function on both sides rather than the page being compared with itself.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  addCardEdge,
  createArgumentCard,
  deleteCard,
  removeCardEdge,
  restoreCard,
  type SharedArgumentFile,
  updateCard,
} from "@argelanderspace/contracts";
import { describe, expect, test } from "vitest";
import {
  type ArgumentOpDeps,
  ArgumentUndoRegistry,
  applyEditRequest,
} from "../src/copilot-argument-tool.js";

const SAMPLE = join(
  __dirname,
  "../../../tutorial-sample/literatures/argument-library/2021A&A...647A.137J/argument.json"
);
const start = (): SharedArgumentFile => JSON.parse(readFileSync(SAMPLE, "utf8"));
const WORK = "doi:10.1051/0004-6361/202039949";
const deps = { undo: new ArgumentUndoRegistry() } as unknown as ArgumentOpDeps;
const none = () => {};

describe("the operation's edit is the contracts edit", () => {
  test("update, create, add_edge, remove_edge", () => {
    const patch = { claim: "A changed claim." };
    expect(
      applyEditRequest(
        deps,
        {
          action: "update",
          workId: WORK,
          expectedFingerprint: null,
          id: "m-ap5s2k",
          patch,
        } as never,
        start(),
        none
      )
    ).toEqual(updateCard(start(), "m-ap5s2k", patch));

    const argument = {
      kind: "intro",
      title: "T",
      claim: "C",
      grounds: [{ text: "g" }],
      warrant: "w",
    };
    expect(
      applyEditRequest(
        deps,
        {
          action: "create",
          workId: WORK,
          expectedFingerprint: null,
          argument,
          id: "i-abcde",
        } as never,
        start(),
        none
      )
    ).toEqual(createArgumentCard(start(), argument as never, "i-abcde"));

    const edge = { from: "n-an9g1c", to: "m-ap5s2k", role: "backing" as const };
    expect(
      applyEditRequest(
        deps,
        { action: "add_edge", workId: WORK, expectedFingerprint: null, ...edge } as never,
        start(),
        none
      )
    ).toEqual(addCardEdge(start(), edge));

    const existing = { from: "n-an6b3x", to: "m-ap3c8w", role: "grounds" as const };
    expect(
      applyEditRequest(
        deps,
        { action: "remove_edge", workId: WORK, expectedFingerprint: null, ...existing } as never,
        start(),
        none
      )
    ).toEqual(removeCardEdge(start(), existing));
  });

  test("delete reports what it removed, and undo_delete restores exactly that", () => {
    let removed: unknown;
    const del = applyEditRequest(
      deps,
      { action: "delete", workId: WORK, expectedFingerprint: null, id: "r-ap8q2z" } as never,
      start(),
      (r) => {
        removed = r;
      }
    );
    const direct = deleteCard(start(), "r-ap8q2z");
    expect(del).toEqual(direct);
    expect(removed).toEqual((direct as { removed: unknown }).removed);
    const after = (del as { file: SharedArgumentFile }).file;
    (deps.undo as ArgumentUndoRegistry).remember(WORK, removed as never, "f".repeat(64));
    const undone = applyEditRequest(
      deps,
      {
        action: "undo_delete",
        workId: WORK,
        expectedFingerprint: "f".repeat(64),
        id: "r-ap8q2z",
      } as never,
      after,
      none
    );
    expect(undone).toEqual(restoreCard(after, removed as never));
    expect((undone as { file: SharedArgumentFile }).file).toEqual(start());
  });
});
