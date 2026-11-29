/**
 * Reading `proposals/` (sci-skills-alignment ticket 12): the list, a round, the progress record's structure, what waits on
 * the user and in which order, the change fingerprint, and opening a file a pointer names. Each way a file can fail is its
 * own reported category, and ENOENT alone is "absent". A tmp Project; the round files are validated by a stand-in
 * (the server's tests use the bundled schema).
 */
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { RESEARCH_LIMITS } from "@argelanderspace/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { readProjectText } from "../src/research/file.js";
import { proposalsFingerprint } from "../src/research/fingerprint.js";
import { listProposals, problemOf, readRound } from "../src/research/proposals.js";
import { parseProgressRecord } from "../src/research/record.js";
import { waitingItems } from "../src/research/waiting.js";
import { plantFifo, stopFifoHelpers } from "./fifo-fixture.js";

const roots: string[] = [];
const project = () => {
  const root = mkdtempSync(join(tmpdir(), "aspace-research-"));
  roots.push(root);
  return root;
};
afterEach(() => {
  stopFifoHelpers();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const put = (root: string, path: string, content: unknown) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), typeof content === "string" ? content : JSON.stringify(content));
};

const ok = { validate: () => [] as string[] };
const round = (cards: unknown[] = [], edges: unknown[] = []) => ({
  version: 1,
  name: "p",
  round: 1,
  goal: { question: "q", object: "o", levers: "l", quantities: "", notes: "" },
  cards,
  edges,
});
const V = (id: string, cost: "costly" | "cheap" = "cheap") => ({
  id,
  kind: "verification",
  cost,
  design: "d",
  needs: [],
  yields: "y",
});
const C = (id: string, extra: object = {}) => ({
  id,
  kind: "conjecture",
  claim: "c",
  warrant: "w",
  criterion: "r",
  ...extra,
});

const RECORD = `# Progress · p · round 1

Proposal: \`round-1.json\` · started 2026-10-15 · written by the agent; the user may edit it, the file wins over memory.

## Verifications

### V1 · waiting
**on**: \`sims/r1-v1/status.json\`
**design**: sha256:0f1d2428 (at in progress, 2026-10-16)
**Decided**
- k = 10 seeds. — user, 2026-10-16
- ✗ storage → open
- go — user, 2026-10-16: "Go for V1."
**Results**
- T3: \`sims/r1-v1-t3/report.json\`
**Deviations**
- agent: Design silent on X; chose Y.

### V2 · not started

## Conjectures

### C1 · held
**claim + criterion**: sha256:0f1d2428 (at result in, 2026-10-29)
**Result**: 1.42 (criterion: above 3 refutes it) · refuting condition: not met. \`out.csv\`
**User**: 2026-10-30: "C1 holds."

### C2 · result in
**claim + criterion**: sha256:aaaaaaaa (at result in, 2026-10-29)
**Result**: 5 (criterion: above 3 refutes it) · refuting condition: met.

### C3 · open
**from round 1**: C6 · open

## Log

- 2026-10-15 · Record created from the proposal.
- 2026-10-30 · C1 judged.
`;

describe("the progress record's structure", () => {
  it("reads statuses, decided items (open, go), results, deviations, result lines and the log", () => {
    const parsed = parseProgressRecord(RECORD);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const { record } = parsed;
    expect(record.verifications.map((v) => [v.id, v.status])).toEqual([
      ["V1", "waiting"],
      ["V2", "not started"],
    ]);
    const v1 = record.verifications[0];
    expect(v1?.on).toBe("`sims/r1-v1/status.json`");
    expect(v1?.design).toBe("sha256:0f1d2428 (at in progress, 2026-10-16)");
    expect(v1?.decided).toEqual([
      { text: "k = 10 seeds. — user, 2026-10-16", open: false, go: false },
      { text: "✗ storage → open", open: true, go: false },
      { text: 'go — user, 2026-10-16: "Go for V1."', open: false, go: true },
    ]);
    expect(v1?.results).toEqual(["T3: `sims/r1-v1-t3/report.json`"]);
    expect(v1?.deviations).toEqual(["agent: Design silent on X; chose Y."]);
    expect(record.conjectures.map((c) => [c.id, c.status, c.refuting])).toEqual([
      ["C1", "held", "not met"],
      ["C2", "result in", "met"],
      ["C3", "open", null],
    ]);
    expect(record.conjectures[0]?.user).toBe('2026-10-30: "C1 holds."');
    expect(record.conjectures[2]?.fromRound).toEqual({ round: 1, text: "C6 · open" });
    expect(record.log).toHaveLength(2);
    expect(record.handedOver).toBe(false);
  });

  it("is handed over when every Conjecture reads held, failed or not done", () => {
    const text = RECORD.replace("### C2 · result in", "### C2 · failed").replace(
      "### C3 · open",
      "### C3 · not done"
    );
    const parsed = parseProgressRecord(text);
    expect(parsed.ok && parsed.record.handedOver).toBe(true);
  });

  it("a record without a title, a section or with an unknown status is bad_format: each problem named, nothing parsed", () => {
    for (const [text, expected] of [
      ["no title\n## Verifications\n## Conjectures\n## Log\n", /first line is not/],
      ["# Progress · p · round 1\n## Verifications\n## Log\n", /no "## Conjectures" section/],
      [
        "# Progress · p · round 1\n## Verifications\n## Conjectures\n## Log\n## Extra\n",
        /unknown section/,
      ],
      [RECORD.replace("### V2 · not started", "### V2 · started"), /V2 has status "started"/],
      [RECORD.replace("### V2 · not started", "### V1 · not started"), /V1 appears twice/],
      [RECORD.replace("### C3 · open", "### Whatever"), /is not "### <V<n>\|C<n>> · <status>"/],
      [
        RECORD.replace("### C1 · held", "### V9 · done"),
        /V9 is outside "## Verifications"|outside/,
      ],
    ] as const) {
      const parsed = parseProgressRecord(text);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.messages.join("\n")).toMatch(expected);
    }
  });
});

describe("what waits on the user", () => {
  it("lists decisions holding a Verification first, then judgements others depend on, then the rest, in card order", () => {
    const cards = [
      V("V1", "costly"),
      V("V2"),
      C("C1", { tags: ["benchmark"] }),
      C("C2"),
      C("C3"),
      C("C4"),
    ];
    // C3 feeds V2 (work stands on its outcome); C1 is a benchmark; C2 and C4 are the rest
    const edges = [{ from: "C3", to: "V2", role: "backing", outcome: "holds" }];
    const record = parseProgressRecord(
      [
        "# Progress · p · round 1",
        "## Verifications",
        "### V1 · not started",
        "**Decided**",
        "- ✗ storage → open",
        "- keep the shift → open",
        "### V2 · in progress",
        "**Decided**",
        "- ✗ an old one → open",
        "## Conjectures",
        "### C1 · result in",
        "### C2 · result in",
        "### C3 · result in",
        "### C4 · open",
        "## Log",
      ].join("\n")
    );
    if (!record.ok) throw new Error(record.messages.join("; "));
    expect(waitingItems(round(cards, edges) as never, record.record)).toMatchObject([
      { type: "decision", group: 1, verification: "V1", text: "✗ storage → open" },
      { type: "decision", group: 1, verification: "V1", text: "keep the shift → open" },
      { type: "go", group: 1, verification: "V1" },
      { type: "decision", group: 1, verification: "V2", text: "✗ an old one → open" },
      { type: "judgement", group: 2, conjecture: "C1" },
      { type: "judgement", group: 2, conjecture: "C3" },
      { type: "judgement", group: 3, conjecture: "C2" },
    ]);
  });

  it("a fresh round: the card's for_user items and unmet Needs wait, then the go; what the record already decided does not repeat", () => {
    const costly = {
      ...V("V1", "costly"),
      needs: [
        { met: true, text: "the synthetic code (`sims/code`)" },
        { met: false, text: "a storage allocation for 30 runs" },
        { met: false, text: "the V2 profile" },
      ],
      for_user: ["k = 10 seeds", "which snapshots to keep"],
    };
    // "the V2 profile" is another Verification's output: listed, marked `waitingOn: ["V2"]`
    // the record has no Decided lines at all: everything the card asks of the user waits, and then the go
    const fresh = parseProgressRecord(
      [
        "# Progress · p · round 1",
        "## Verifications",
        "### V1 · not started",
        "## Conjectures",
        "### C1 · open",
        "## Log",
      ].join("\n")
    );
    if (!fresh.ok) throw new Error("bad");
    expect(waitingItems(round([costly, V("V2"), C("C1")]) as never, fresh.record)).toMatchObject([
      { type: "decision", group: 1, verification: "V1", text: "k = 10 seeds", source: "for_user" },
      {
        type: "decision",
        group: 1,
        verification: "V1",
        text: "which snapshots to keep",
        source: "for_user",
      },
      {
        type: "decision",
        group: 1,
        verification: "V1",
        text: "a storage allocation for 30 runs",
        source: "need",
      },
      // a Need that names another Verification is listed all the same, marked with what it may wait on
      {
        type: "decision",
        group: 1,
        verification: "V1",
        text: "the V2 profile",
        source: "need",
        waitingOn: ["V2"],
      },
      { type: "go", group: 1, verification: "V1" },
    ]);
    // the record speaks of two of them: the decided one is listed with a note (its line is not the item letter for letter),
    // the open line is listed on its own and does not hide the Need it resembles
    const some = parseProgressRecord(
      [
        "# Progress · p · round 1",
        "## Verifications",
        "### V1 · not started",
        "**Decided**",
        '- k = 10 seeds. — user, 2026-10-16: "ok"',
        "- ✗ a storage allocation for 30 runs → open",
        "## Conjectures",
        "### C1 · open",
        "## Log",
      ].join("\n")
    );
    if (!some.ok) throw new Error("bad");
    expect(waitingItems(round([costly, V("V2"), C("C1")]) as never, some.record)).toMatchObject([
      {
        type: "decision",
        group: 1,
        verification: "V1",
        text: "✗ a storage allocation for 30 runs → open",
      },
      {
        type: "decision",
        group: 1,
        verification: "V1",
        text: "k = 10 seeds",
        source: "for_user",
        maybeDecided: 'k = 10 seeds. — user, 2026-10-16: "ok"',
      },
      {
        type: "decision",
        group: 1,
        verification: "V1",
        text: "which snapshots to keep",
        source: "for_user",
      },
      {
        type: "decision",
        group: 1,
        verification: "V1",
        text: "a storage allocation for 30 runs",
        source: "need",
      },
      {
        type: "decision",
        group: 1,
        verification: "V1",
        text: "the V2 profile",
        source: "need",
        waitingOn: ["V2"],
      },
      { type: "go", group: 1, verification: "V1" },
    ]);
  });

  it("a go the record already wrote as `go → open` is listed once, as that line", () => {
    const record = parseProgressRecord(
      [
        "# Progress · p · round 1",
        "## Verifications",
        "### V1 · not started",
        "**Decided**",
        "- go → open",
        "## Conjectures",
        "### C1 · open",
        "## Log",
      ].join("\n")
    );
    if (!record.ok) throw new Error("bad");
    expect(waitingItems(round([V("V1", "costly"), C("C1")]) as never, record.record)).toMatchObject(
      [{ type: "decision", group: 1, verification: "V1", text: "go → open" }]
    );
  });

  it("a decision that only begins with Go is not the go; a Conjecture whose outcome feeds an own argument is in group 3", () => {
    const record = parseProgressRecord(
      [
        "# Progress · p · round 1",
        "## Verifications",
        "### V1 · waiting",
        "**Decided**",
        '- Go with 8 seeds instead of 10 — user, 2026-10-16: "fine"',
        "## Conjectures",
        "### C2 · result in",
        "## Log",
      ].join("\n")
    );
    if (!record.ok) throw new Error("bad");
    const cards = [V("V1", "costly"), { id: "M1", kind: "motivation" }, C("C2")];
    const edges = [{ from: "C2", to: "M1", role: "grounds", outcome: "holds" }];
    expect(waitingItems(round(cards, edges) as never, record.record)).toMatchObject([
      { type: "go", group: 1, verification: "V1" },
      { type: "judgement", group: 3, conjecture: "C2" },
    ]);
  });

  it("a given go, a done or dropped Verification and a judged Conjecture wait on nothing", () => {
    const record = parseProgressRecord(
      [
        "# Progress · p · round 1",
        "## Verifications",
        "### V1 · waiting",
        "**Decided**",
        '- go — user, 2026-10-16: "go"',
        "### V2 · dropped",
        "**Decided**",
        "- ✗ x → open",
        "## Conjectures",
        "### C1 · held",
        "## Log",
      ].join("\n")
    );
    if (!record.ok) throw new Error("bad");
    expect(
      waitingItems(round([V("V1", "costly"), V("V2", "costly"), C("C1")]) as never, record.record)
    ).toEqual([]);
  });
});

describe("the list", () => {
  it("is absent when there is no proposals folder, and says so rather than empty-ok", () => {
    expect(listProposals(project(), ok)).toEqual({
      ok: true,
      folder: { state: "absent" },
      proposals: [],
      truncated: false,
    });
  });

  it("gives each proposal's rounds, the standing of the highest, its conjectures and what waits", () => {
    const root = project();
    put(root, "proposals/a/round-1.json", round([V("V1"), C("C1")]));
    put(root, "proposals/a/round-2.json", round([V("V1", "costly"), C("C1"), C("C2")]));
    put(
      root,
      "proposals/a/round-2.progress.md",
      "# Progress · a · round 2\n## Verifications\n### V1 · not started\n**Decided**\n- ✗ x → open\n## Conjectures\n### C1 · held\n### C2 · result in\n## Log\n"
    );
    put(root, "proposals/a/table.md", "# t\n");
    put(root, "proposals/b/round-1.json", round([V("V1"), C("C1")]));
    const list = listProposals(root, ok);
    const [a, b] = list.proposals;
    expect(a).toMatchObject({
      name: "a",
      latest: 2,
      standing: { state: "judged", judged: 1, total: 2 },
      waiting: 3,
      conjectures: { held: 1, "result in": 1 },
      table: { state: "present", bytes: 4 },
      rounds: [
        { round: 1, proposal: "present", record: "absent" },
        { round: 2, proposal: "present", record: "present" },
      ],
    });
    expect(b).toMatchObject({ name: "b", latest: 1, standing: { state: "no_record" }, waiting: 0 });
  });

  it("a handed-over round says so", () => {
    const root = project();
    put(root, "proposals/a/round-1.json", round([V("V1"), C("C1")]));
    put(
      root,
      "proposals/a/round-1.progress.md",
      "# Progress · a · round 1\n## Verifications\n### V1 · done\n## Conjectures\n### C1 · failed\n## Log\n"
    );
    expect(listProposals(root, ok).proposals[0]?.standing).toEqual({
      state: "handed_over",
      total: 1,
    });
  });

  it("reports each way a round file can fail by its own category and never as absent", () => {
    const root = project();
    put(root, "proposals/future/round-1.json", { ...round(), version: 2 });
    put(root, "proposals/notjson/round-1.json", "{ nope");
    put(root, "proposals/invalid/round-1.json", round());
    put(root, "proposals/bad/round-1.json", round());
    put(
      root,
      "proposals/bad/round-1.progress.md",
      "# Progress · bad · round 1\n## Verifications\n"
    );
    put(root, "proposals/canvas/round-1.canvas", "{}");
    put(root, "proposals/binary/round-1.json", "");
    writeFileSync(
      join(root, "proposals/binary/round-1.json"),
      Buffer.from([0xff, 0xfe, 0x00, 0x80])
    );
    const validate = () => ["/cards must be an array"];
    const entry = (name: string) =>
      listProposals(root, {
        validate: () => (name === "invalid" ? validate() : []),
      }).proposals.find((p) => p.name === name);
    expect(entry("future")?.rounds[0]?.proposal).toBe("unknown_version");
    expect(entry("notjson")?.rounds[0]?.proposal).toBe("not_json");
    expect(entry("invalid")?.rounds[0]?.proposal).toBe("schema_invalid");
    expect(entry("bad")?.rounds[0]).toMatchObject({ proposal: "present", record: "bad_format" });
    expect(entry("canvas")?.rounds[0]).toMatchObject({ proposal: "canvas_only" });
    expect(entry("binary")?.rounds[0]?.proposal).toBe("not_utf8");
    for (const name of ["future", "notjson", "invalid", "bad", "canvas", "binary"])
      expect(entry(name)?.standing).toEqual({ state: "unknown" });
  });

  it("a validator that cannot check leaves the file unchecked, untrusted", () => {
    const root = project();
    put(root, "proposals/a/round-1.json", round([V("V1"), C("C1")]));
    const list = listProposals(root, { validate: () => null });
    expect(list.proposals[0]?.rounds[0]?.proposal).toBe("unchecked");
    expect(list.proposals[0]?.standing).toEqual({ state: "unknown" });
  });

  it("never follows a link and never opens a pipe: a link folder, a link file and a FIFO are reported, not read", () => {
    const root = project();
    put(root, "outside/round-1.json", round([V("V1"), C("C1")]));
    mkdirSync(join(root, "proposals"), { recursive: true });
    symlinkSync(join(root, "outside"), join(root, "proposals", "linked"));
    put(root, "proposals/p/real.txt", "x");
    symlinkSync(
      join(root, "outside", "round-1.json"),
      join(root, "proposals", "p", "round-1.json")
    );
    plantFifo(join(root, "proposals", "p", "round-2.progress.md"), "# fake\n");
    put(root, "proposals/p/round-2.json", round([V("V1"), C("C1")]));
    const list = listProposals(root, ok);
    expect(list.proposals.find((p) => p.name === "linked")).toMatchObject({
      problem: { kind: "symbolic_link" },
      standing: { state: "unknown" },
    });
    const p = list.proposals.find((x) => x.name === "p");
    expect(p?.rounds).toEqual([
      { round: 1, proposal: "symbolic_link", record: "absent" },
      { round: 2, proposal: "present", record: "not_regular_file" },
    ]);
    expect(p?.standing).toEqual({ state: "unknown" });
  });

  it.skipIf(process.getuid?.() === 0)(
    "an unreadable file is unreadable with the system's code, not absent",
    () => {
      const root = project();
      put(root, "proposals/a/round-1.json", round([V("V1"), C("C1")]));
      chmodSync(join(root, "proposals/a/round-1.json"), 0o000);
      try {
        const entry = listProposals(root, ok).proposals[0];
        expect(entry?.rounds[0]?.proposal).toBe("unreadable");
        const read = readRound(root, "a", 1, ok);
        expect(read).toMatchObject({
          ok: true,
          proposal: { state: "problem", problem: { kind: "unreadable", code: "EACCES" } },
        });
      } finally {
        chmodSync(join(root, "proposals/a/round-1.json"), 0o600);
      }
    }
  );

  it("a file over the size limit is too_large and not read", () => {
    const root = project();
    put(root, "proposals/a/round-1.json", "");
    truncateSync(join(root, "proposals/a/round-1.json"), RESEARCH_LIMITS.fileMaxBytes + 1);
    expect(listProposals(root, ok).proposals[0]?.rounds[0]?.proposal).toBe("too_large");
  });

  it("is bounded: more proposal folders than the limit are cut and the answer says so; so are the entries of one folder", () => {
    const root = project();
    for (let i = 0; i < RESEARCH_LIMITS.maxProposals + 3; i++)
      mkdirSync(join(root, "proposals", `p${String(i).padStart(4, "0")}`), { recursive: true });
    const list = listProposals(root, ok);
    expect(list.proposals).toHaveLength(RESEARCH_LIMITS.maxProposals);
    expect(list.truncated).toBe(true);
  });

  it("unrelated files neither use up the entry limit nor make a round look absent", () => {
    const root = project();
    for (let i = 0; i < RESEARCH_LIMITS.maxEntries + 5; i++)
      put(root, `proposals/a/a${String(i).padStart(4, "0")}.txt`, "");
    put(root, "proposals/a/round-1.json", round([V("V1"), C("C1")]));
    put(root, "proposals/a/round-2.json", round([V("V1"), C("C1")]));
    const entry = listProposals(root, ok).proposals[0];
    expect(entry?.rounds.map((r) => r.round)).toEqual([1, 2]);
    expect(entry).toMatchObject({ latest: 2, standing: { state: "no_record" } });
    expect(entry?.truncated).toBeUndefined();
    expect(readRound(root, "a", 2, ok)).toMatchObject({ ok: true, round: 2, latest: 2 });
  });

  it("more files that matter than the limit are reported as too_many_entries, never as a missing round", () => {
    const root = project();
    // 505 records of rounds 1..505, then round 600's files: the listing cannot hold them all
    for (let i = 1; i <= RESEARCH_LIMITS.maxEntries + 5; i++)
      put(root, `proposals/a/round-${i}.progress.md`, "");
    put(root, "proposals/a/round-600.json", round([V("V1"), C("C1")]));
    const list = listProposals(root, ok).proposals[0];
    expect(list).toMatchObject({
      problem: { kind: "too_many_entries" },
      truncated: true,
      standing: { state: "unknown" },
      waiting: 0,
    });
    // a round that is there is found by its plain name even though the listing did not reach it
    expect(readRound(root, "a", 600, ok)).toMatchObject({ ok: true, round: 600, truncated: true });
    // one that cannot be found is not "not_found": it is not known
    expect(readRound(root, "a", 601, ok)).toMatchObject({ ok: false, status: "too_many_entries" });
  });

  it("does not enter a folder inside a proposal's folder (depth two)", () => {
    const root = project();
    put(root, "proposals/a/notes/round-9.json", round());
    put(root, "proposals/a/round-1.json", round([V("V1"), C("C1")]));
    expect(listProposals(root, ok).proposals[0]?.rounds.map((r) => r.round)).toEqual([1]);
  });
});

describe("one round", () => {
  it("answers the proposal, the record, the highest round number and what waits (only for the highest round)", () => {
    const root = project();
    put(root, "proposals/a/round-1.json", round([V("V1", "costly"), C("C1")]));
    put(
      root,
      "proposals/a/round-1.progress.md",
      "# Progress · a · round 1\n## Verifications\n### V1 · not started\n## Conjectures\n### C1 · open\n## Log\n"
    );
    put(root, "proposals/a/round-2.json", round([V("V1", "costly"), C("C1")]));
    const first = readRound(root, "a", 1, ok);
    const second = readRound(root, "a", 2, ok);
    expect(first).toMatchObject({ ok: true, latest: 2, record: { state: "ok" } });
    if (first.ok) expect(first.waiting).toEqual([]);
    expect(second).toMatchObject({ ok: true, round: 2, latest: 2, record: { state: "absent" } });
  });

  it("refuses a name that is not one folder, and says not_found for a missing proposal or round", () => {
    const root = project();
    put(root, "proposals/a/round-1.json", round());
    for (const name of ["", ".", "..", "../x", "a/b", ".hidden", "a\\b"])
      expect(readRound(root, name, 1, ok)).toMatchObject({ ok: false, status: "bad_name" });
    expect(readRound(root, "zzz", 1, ok)).toMatchObject({ ok: false, status: "not_found" });
    expect(readRound(root, "a", 7, ok)).toMatchObject({ ok: false, status: "not_found" });
  });

  it("reports a canvas-only round and an invalid file without returning its content", () => {
    const root = project();
    put(root, "proposals/a/round-1.canvas", "{}");
    put(root, "proposals/a/round-2.json", round());
    const canvas = readRound(root, "a", 1, ok);
    expect(canvas).toMatchObject({
      ok: true,
      proposal: { state: "problem", problem: { kind: "canvas_only" } },
    });
    const invalid = readRound(root, "a", 2, {
      validate: () => ["/cards is required", "/goal is required"],
    });
    expect(invalid).toMatchObject({
      ok: true,
      proposal: {
        state: "problem",
        problem: { kind: "schema_invalid", messages: ["/cards is required", "/goal is required"] },
      },
    });
  });
});

describe("the change fingerprint", () => {
  it("changes per proposal when a round, a record or the table is written, and not for other files or dot files", () => {
    const root = project();
    put(root, "proposals/a/round-1.json", round());
    put(root, "proposals/b/round-1.json", round());
    const before = proposalsFingerprint(root);
    put(root, "proposals/a/notes.txt", "x");
    put(root, "proposals/a/.round-1.json.tmp", "x");
    expect(proposalsFingerprint(root)).toEqual(before);
    put(root, "proposals/a/round-1.progress.md", "# x\n");
    const after = proposalsFingerprint(root);
    expect(after.get("a")).not.toBe(before.get("a"));
    expect(after.get("b")).toBe(before.get("b"));
    expect(after.get("")).toBe(before.get(""));
  });

  it("a changed size is a change even with an unchanged name; a missing folder has one fixed value", () => {
    const root = project();
    expect(proposalsFingerprint(root).get("")).toBe("-");
    put(root, "proposals/a/round-1.json", "aaaa");
    const before = proposalsFingerprint(root);
    put(root, "proposals/a/round-1.json", "bbbbbbbb");
    expect(proposalsFingerprint(root).get("a")).not.toBe(before.get("a"));
    expect(before.get("")).toBe("d");
  });

  it("stamps a pipe and a link without opening or following them", () => {
    const root = project();
    plantFifo(join(root, "proposals-fifo-source"), "x");
    mkdirSync(join(root, "proposals", "a"), { recursive: true });
    plantFifo(join(root, "proposals", "a", "round-1.json"), JSON.stringify(round()));
    symlinkSync(join(root, "elsewhere"), join(root, "proposals", "a", "table.md"));
    const stamps = proposalsFingerprint(root).get("a") ?? "";
    expect(stamps).toContain("round-1.json=x");
    expect(stamps).toContain("table.md=l");
  });

  it("picks the folders first, like the reader: plain files at the top take no place and are never named", () => {
    const root = project();
    for (let i = 0; i < RESEARCH_LIMITS.maxProposals + 3; i++)
      put(root, `proposals/a${String(i).padStart(4, "0")}.txt`, "");
    put(root, "proposals/zz/round-1.json", "{}");
    const before = proposalsFingerprint(root);
    expect([...before.keys()].sort()).toEqual(["", "zz"]);
    put(root, "proposals/another.txt", "x");
    const after = proposalsFingerprint(root);
    expect([...after.entries()]).toEqual([...before.entries()]);
  });

  it("in a folder the files that matter are picked first: unrelated files do not use up the entry limit", () => {
    const root = project();
    for (let i = 0; i < RESEARCH_LIMITS.maxEntries + 5; i++)
      put(root, `proposals/a/a${String(i).padStart(4, "0")}.txt`, "");
    put(root, "proposals/a/round-1.json", "{}");
    const before = proposalsFingerprint(root).get("a");
    expect(before).toContain("round-1.json=");
    put(root, "proposals/a/round-1.json", '{"x":1}');
    expect(proposalsFingerprint(root).get("a")).not.toBe(before);
  });

  it("is bounded like the reader: at most maxProposals folders are stamped", () => {
    const root = project();
    for (let i = 0; i < RESEARCH_LIMITS.maxProposals + 3; i++)
      mkdirSync(join(root, "proposals", `p${String(i).padStart(4, "0")}`), { recursive: true });
    expect(proposalsFingerprint(root).size).toBe(RESEARCH_LIMITS.maxProposals + 1);
  });
});

describe("opening a file a pointer names", () => {
  const dataOf = (root: string) => join(root, "data");
  const open = (
    root: string,
    path: string,
    extra: { pointed?: string[]; platform?: NodeJS.Platform; forbidden?: string[] } = {}
  ) =>
    readProjectText(root, path, {
      forbidden: extra.forbidden ?? [dataOf(root)],
      ...(extra.pointed ? { pointed: new Set(extra.pointed) } : {}),
      ...(extra.platform ? { platform: extra.platform } : {}),
    });

  it("returns the text of a regular file inside proposals/, with a normalized path", () => {
    const root = project();
    put(root, "proposals/p/table.md", "# t\n");
    expect(open(root, "./proposals//p/table.md")).toEqual({
      ok: true,
      path: "proposals/p/table.md",
      text: "# t\n",
      bytes: 4,
    });
  });

  it("opens a path outside proposals/ only when the round points at it", () => {
    const root = project();
    put(root, "sims/r1/status.json", '{"done":true}\n');
    put(root, "sims/r1/other.json", "{}");
    expect(open(root, "sims/r1/status.json")).toMatchObject({ ok: false, status: "not_allowed" });
    expect(open(root, "sims/r1/other.json", { pointed: ["sims/r1/status.json"] })).toMatchObject({
      ok: false,
      status: "not_allowed",
    });
    expect(open(root, "./sims//r1/status.json", { pointed: ["sims/r1/status.json"] })).toEqual({
      ok: true,
      path: "sims/r1/status.json",
      text: '{"done":true}\n',
      bytes: 14,
    });
  });

  it("refuses a Project file the pointers do not name: .env, .git, .scratch and any dot part", () => {
    const root = project();
    put(root, ".env", "SECRET=1");
    put(root, ".git/config", "[core]");
    put(root, ".scratch/a.md", "x");
    put(root, "proposals/p/.hidden", "x");
    for (const path of [".env", ".git/config", ".scratch/a.md", "proposals/p/.hidden"])
      expect(open(root, path, { pointed: [path] })).toMatchObject({
        ok: false,
        status: "not_allowed",
      });
  });

  it("refuses the data directory even when a pointer names it, and every spelling of it", () => {
    const root = project();
    put(root, "data/library.json", "{}");
    put(root, "data/argument-library/library.json", "{}");
    for (const path of ["data/library.json", "data/argument-library/library.json"])
      expect(open(root, path, { pointed: [path] })).toMatchObject({
        ok: false,
        status: "outside_project",
      });
    // reached through a link: the data directory given by its alias, the file asked for by its real name
    const alias = join(project(), "alias");
    symlinkSync(dataOf(root), alias);
    expect(
      open(root, "data/library.json", { pointed: ["data/library.json"], forbidden: [alias] })
    ).toMatchObject({ ok: false, status: "outside_project" });
  });

  it("folds names by the platform's rules: a case variant of the data directory is refused on a case-insensitive disk", () => {
    const root = project();
    put(root, "data/library.json", "{}");
    const asked = open(root, "Data/library.json", {
      pointed: ["Data/library.json"],
      platform: "win32",
    });
    expect(asked).toMatchObject({ ok: false, status: "outside_project" });
    // on this (case-sensitive) platform the variant is a different, absent file
    expect(open(root, "Data/library.json", { pointed: ["Data/library.json"] })).toMatchObject({
      ok: false,
      status: "not_found",
    });
  });

  it("refuses an absolute path, .. , a link anywhere on the way, a binary file and a big one", () => {
    const root = project();
    put(root, "real/a.txt", "x");
    symlinkSync(join(root, "real"), join(root, "linkdir"));
    symlinkSync(join(root, "real", "a.txt"), join(root, "linkfile"));
    put(root, "bin.dat", "");
    writeFileSync(join(root, "bin.dat"), Buffer.from([1, 2, 0, 3]));
    put(root, "big.txt", "");
    truncateSync(join(root, "big.txt"), RESEARCH_LIMITS.openMaxBytes + 1);
    const pointed = ["linkdir/a.txt", "linkfile", "bin.dat", "big.txt", "real", "nothing.txt"];
    const read = (path: string) => open(root, path, { pointed });
    expect(read("/etc/passwd")).toMatchObject({ ok: false, status: "outside_project" });
    expect(read("C:/x")).toMatchObject({ ok: false, status: "outside_project" });
    expect(read("../x")).toMatchObject({ ok: false, status: "outside_project" });
    expect(read("real/../data/library.json")).toMatchObject({
      ok: false,
      status: "outside_project",
    });
    expect(read("linkdir/a.txt")).toMatchObject({
      ok: false,
      status: "problem",
      problem: { kind: "symbolic_link" },
    });
    expect(read("linkfile")).toMatchObject({
      ok: false,
      status: "problem",
      problem: { kind: "symbolic_link" },
    });
    expect(read("bin.dat")).toMatchObject({ ok: false, status: "binary" });
    expect(read("big.txt")).toMatchObject({
      ok: false,
      status: "problem",
      problem: { kind: "too_large" },
    });
    expect(read("real")).toMatchObject({
      ok: false,
      status: "problem",
      problem: { kind: "not_regular_file" },
    });
    expect(read("nothing.txt")).toMatchObject({ ok: false, status: "not_found" });
    expect(open(root, "")).toMatchObject({ ok: false, status: "bad_path" });
  });

  it("never opens a pipe", () => {
    const root = project();
    plantFifo(join(root, "pipe.txt"), "would be read if opened");
    expect(open(root, "pipe.txt", { pointed: ["pipe.txt"] })).toMatchObject({
      ok: false,
      status: "problem",
      problem: { kind: "not_regular_file" },
    });
  });
});

describe("whether what waits on the user is known (fourth review)", () => {
  const askV = {
    ...V("V1", "costly"),
    for_user: ["which disk"],
    needs: [{ text: "GPU hours", met: false }],
  };
  it("a round with no record yet lists what the cards ask: for_user, unmet needs, the go", () => {
    const root = project();
    put(root, "proposals/a/round-1.json", round([askV, C("C1")]));
    const r = readRound(root, "a", 1, ok);
    expect(r).toMatchObject({ ok: true, waitingState: { state: "known" } });
    if (r.ok)
      expect(r.waiting.map((w) => (w.type === "decision" ? w.field : w.type))).toEqual([
        "for_user.0",
        "needs.0.text",
        "go",
      ]);
    expect(listProposals(root, ok).proposals[0]).toMatchObject({
      standing: { state: "no_record" },
      waiting: 3,
      waitingState: { state: "known" },
    });
  });
  it("a record that cannot be taken, a proposal that cannot be taken, an older round: unknown, with the reason", () => {
    const root = project();
    put(root, "proposals/a/round-1.json", round([askV, C("C1")]));
    put(root, "proposals/a/round-1.progress.md", "not a record");
    const bad = readRound(root, "a", 1, ok);
    expect(bad).toMatchObject({
      ok: true,
      waiting: [],
      waitingState: { state: "unknown", reason: "record_bad_format" },
    });
    expect(listProposals(root, ok).proposals[0]).toMatchObject({
      waitingState: { state: "unknown", reason: "record_bad_format" },
    });
    put(root, "proposals/b/round-1.json", "{not json");
    expect(readRound(root, "b", 1, ok)).toMatchObject({ waitingState: { state: "unknown" } });
    put(root, "proposals/a/round-2.json", round([askV, C("C1")]));
    expect(readRound(root, "a", 1, ok)).toMatchObject({
      waitingState: { state: "unknown", reason: "not_latest" },
    });
  });
  it("a record with no entry for a card still lists that card's asks", () => {
    const root = project();
    put(root, "proposals/a/round-1.json", round([askV, C("C1")]));
    put(
      root,
      "proposals/a/round-1.progress.md",
      "# Progress · a · round 1\n## Verifications\n## Conjectures\n### C1 · open\n## Log\n"
    );
    const r = readRound(root, "a", 1, ok);
    if (r.ok) expect(r.waiting).toHaveLength(3);
  });
});

describe("the round, the record and table.md are opened without following a link, and with hard links allowed", () => {
  it("a file with a second name (a backed-up Project) is read", () => {
    const root = project();
    put(root, "proposals/a/round-1.json", round([V("V1"), C("C1")]));
    linkSync(join(root, "proposals/a/round-1.json"), join(root, "proposals/a/copy.json"));
    expect(readRound(root, "a", 1, ok)).toMatchObject({ ok: true, proposal: { state: "ok" } });
  });
  it("ELOOP from the open itself reads as a symbolic link", () => {
    expect(problemOf(Object.assign(new Error("x"), { code: "ELOOP" }))).toEqual({
      kind: "symbolic_link",
    });
  });
});
