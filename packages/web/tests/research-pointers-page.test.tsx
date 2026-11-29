// @vitest-environment happy-dom
import { pointerPaths, type ProgressRecord, type ProposalRound } from "@argelanderspace/contracts";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../src/i18n";
import { CardDetail, RecordPanel } from "../src/research/RoundPanels";

afterEach(cleanup);

/** Every text field of the record carries its own path in backticks: only the page's buttons may open, and the server agrees. */
const record = {
  title: "# Progress · demo · round 1",
  verifications: [
    {
      id: "V1",
      status: "waiting",
      on: "`sims/on.json`",
      design: "sha256:aa `sims/design.json`",
      decided: [
        { text: "k = 10 `notes/decided.md`", open: false, go: false },
        { text: "✗ x → open `notes/open.md`", open: true, go: false },
      ],
      results: ["`out/result.csv`"],
      deviations: ["seeds crashed `out/dev.txt` — user, 2026-11-20"],
    },
  ],
  conjectures: [
    {
      id: "C1",
      status: "result in",
      fingerprint: null,
      result: "1.2 `out/c1-result.csv`",
      refuting: null,
      user: "`out/c1-user.md` fine",
      fromRound: { round: 1, text: "was `out/from.md`" },
    },
  ],
  log: ["- 2026-11-20 · did `out/log.md`"],
  handedOver: false,
} as unknown as ProgressRecord;
const round = {
  version: 1,
  name: "demo",
  round: 1,
  goal: { question: "see `goal/q.md`" },
  cards: [
    { id: "V1", kind: "verification", design: "run `cards/design.md`", on: "`cards/on.md`", for_user: ["`cards/ask.md`"], needs: [] },
    { id: "C1", kind: "conjecture", claim: "a `cards/claim.md`", warrant: "w", criterion: "c" },
  ],
  edges: [],
} as unknown as ProposalRound;

describe("the links the page gives are exactly the paths the server opens", () => {
  it("the page's open buttons == pointerPaths(record), for every card and the record panel", () => {
    const given = new Set<string>();
    const collect = () => {
      for (const el of document.querySelectorAll('[data-ui="research-open-file"]'))
        given.add(el.getAttribute("data-ui-key") as string);
    };
    for (const id of ["V1", "C1", "goal"]) {
      const { unmount } = render(
        <CardDetail round={round} record={record} id={id} library={{ state: "absent", cards: {} }} onSelect={() => {}} onOpen={() => {}} />
      );
      collect();
      unmount();
    }
    const { unmount } = render(<RecordPanel record={record} onOpen={() => {}} onSelect={() => {}} />);
    collect();
    unmount();
    expect([...given].sort()).toEqual([...pointerPaths(record)].sort());
    // and the set is the five fields, not the rest
    expect([...pointerPaths(record)].sort()).toEqual(
      ["sims/on.json", "notes/decided.md", "notes/open.md", "out/result.csv", "out/dev.txt", "out/c1-result.csv"].sort()
    );
  });
});
