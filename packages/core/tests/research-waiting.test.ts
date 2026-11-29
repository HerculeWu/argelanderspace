/**
 * `waitingItems` group 1, the cases the second review of ticket 12 found missing an item (the dangerous direction: a
 * decision the user never sees). Every row: what the record's **Decided** lines say, what the card asks, what is listed.
 */
import { describe, expect, it } from "vitest";
import { parseProgressRecord } from "../src/research/record.js";
import { waitingItems } from "../src/research/waiting.js";

const STORAGE = "a storage allocation for 30 runs";
const SHIFT = "whether to keep the shift after removal or drop it";
const CONTROL = "which treatment is the control";
const GO = 'go — user, 2026-11-22: "go"';
const SIGNED_SHIFT = `${SHIFT} — user, 2026-11-21: "keep"`;
const SIGNED_CONTROL = `${CONTROL} — user, 2026-11-21: "T1 is the control."`;

const base = (card: Record<string, unknown>) =>
  ({
    goal: {},
    edges: [],
    cards: [
      { id: "V1", kind: "verification", cost: "costly", ...card },
      { id: "V2", kind: "verification", cost: "cheap" },
      { id: "C1", kind: "conjecture" },
    ],
  }) as never;

function listed(
  decided: string[],
  card: Record<string, unknown> = {},
  status = "not started"
): string[] {
  const record = parseProgressRecord(
    [
      "# Progress · p · round 1",
      "## Verifications",
      `### V1 · ${status}`,
      ...(decided.length ? ["**Decided**", ...decided.map((d) => `- ${d}`)] : []),
      "### V2 · not started",
      "## Conjectures",
      "### C1 · open",
      "## Log",
    ].join("\n")
  );
  if (!record.ok) throw new Error(record.messages.join("; "));
  return waitingItems(
    base({ for_user: [SHIFT, CONTROL], needs: [{ met: false, text: STORAGE }], ...card }),
    record.record
  ).map((w) =>
    w.type === "go"
      ? "GO"
      : w.type === "decision"
        ? `${w.source ?? "record"}:${w.text}${w.waitingOn ? ` [on ${w.waitingOn.join(",")}]` : ""}`
        : `${w.type}:${w.group}`
  );
}

describe("what waits on the user: nothing the user must decide is left out", () => {
  it("a fresh round lists every item, then the go", () => {
    expect(listed([])).toEqual([
      `for_user:${SHIFT}`,
      `for_user:${CONTROL}`,
      `need:${STORAGE}`,
      "GO",
    ]);
  });

  it.each([
    ["a closing full stop", `✗ ${STORAGE} → open.`],
    ["an ASCII arrow", `✗ ${STORAGE} -> open`],
    ["a capital Open", `✗ ${STORAGE} → Open`],
    ["a parenthesis after it", `✗ ${STORAGE} → open (asked 2026-11-21)`],
  ])("an open marker with %s is still open", (_label, line) => {
    expect(listed([line, SIGNED_SHIFT, SIGNED_CONTROL, GO])).toEqual([`record:${line}`]);
  });

  it("a narrative that is not signed by the user decides nothing", () => {
    expect(
      listed([
        `✗ ${STORAGE}: laid out the routes, waiting for the user`,
        SIGNED_SHIFT,
        SIGNED_CONTROL,
        GO,
      ])
    ).toEqual([`need:${STORAGE}`]);
  });

  it("a line the agent decided itself is not the user's decision", () => {
    expect(
      listed([`✗ ${STORAGE} → agent: used scratch space`, SIGNED_SHIFT, SIGNED_CONTROL, GO])
    ).toEqual([`need:${STORAGE}`]);
    expect(
      listed([`${STORAGE} — agent: used scratch space`, SIGNED_SHIFT, SIGNED_CONTROL, GO])
    ).toEqual([`need:${STORAGE}`]);
  });

  it("a Need that names another Verification is listed and says what it waits on", () => {
    expect(
      listed([SIGNED_SHIFT, SIGNED_CONTROL, GO], {
        needs: [{ met: false, text: "GPU hours on the queue V2 also uses" }],
      })
    ).toEqual(["need:GPU hours on the queue V2 also uses [on V2]"]);
    expect(
      listed([SIGNED_SHIFT, SIGNED_CONTROL, GO], {
        needs: [{ met: false, text: "the V1 profile (own) and V9 (not a card)" }],
      })
    ).toEqual(["need:the V1 profile (own) and V9 (not a card)"]);
  });

  it("a short for_user item is not settled by a letter inside an unrelated decision", () => {
    expect(
      listed(['bin width 0.5 kpc — user, 2026-11-22: "ok"'], { for_user: ["N", "dt"], needs: [] })
    ).toEqual(["for_user:N", "for_user:dt", "GO"]);
  });

  it("one line settles one item unless it names each", () => {
    // `which treatment` is part of two items: it settles neither
    expect(
      listed(['which treatment — user, 2026-11-21: "T1"'], {
        for_user: ["which treatment is the control", "which treatment gets the extra seeds"],
        needs: [],
      })
    ).toEqual([
      "for_user:which treatment is the control",
      "for_user:which treatment gets the extra seeds",
      "GO",
    ]);
    // a line that names both settles both
    expect(
      listed(
        [
          'which treatment is the control and which treatment gets the extra seeds — user, 2026-11-21: "T1, T2"',
        ],
        {
          for_user: ["which treatment is the control", "which treatment gets the extra seeds"],
          needs: [],
        }
      )
    ).toEqual(["GO"]);
    // a head that fits exactly one item settles it
    expect(
      listed(['whether to keep the shift — user, 2026-11-21: "keep"'], {
        for_user: [SHIFT],
        needs: [],
      })
    ).toEqual(["GO"]);
  });

  it("the user's decisions settle their items, the go ends the list", () => {
    expect(
      listed([SIGNED_SHIFT, SIGNED_CONTROL, `✗ ${STORAGE} — user, 2026-11-21: "ok"`, GO])
    ).toEqual([]);
  });

  it("an item is settled by words, not by letters inside other words", () => {
    expect(
      listed(['redundant reduction — user, 2026-11-21: "ok"'], { for_user: ["red"], needs: [] })
    ).toEqual(["for_user:red", "GO"]);
  });

  it("the upstream example `✗ storage → open` and a Need about storage is one entry", () => {
    expect(
      listed(["✗ storage → open", SIGNED_SHIFT, SIGNED_CONTROL], {
        needs: [{ met: false, text: "a storage allocation for 30 runs" }],
      })
    ).toEqual(["record:✗ storage → open", "GO"]);
    // two candidates for the short line: both stay (a duplicate is the safe side)
    expect(
      listed(["✗ storage → open", SIGNED_SHIFT, SIGNED_CONTROL], {
        needs: [
          { met: false, text: "a storage allocation for 30 runs" },
          { met: false, text: "storage for the snapshots" },
        ],
      })
    ).toEqual([
      "record:✗ storage → open",
      "need:a storage allocation for 30 runs",
      "need:storage for the snapshots",
      "GO",
    ]);
  });

  it("a signed line that also carries an open marker is not a decision", () => {
    expect(
      listed([`${SHIFT} → open, then decided — user, 2026-11-21`, SIGNED_CONTROL, GO], {
        needs: [],
      })
    ).toEqual([`record:${SHIFT} → open, then decided — user, 2026-11-21`]);
  });
});
