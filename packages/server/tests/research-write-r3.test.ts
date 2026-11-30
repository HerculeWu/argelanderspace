/**
 * Ticket 13, repair round, on the server side: the date is the day of the approval (S6), `go → open` in the record (B1), the
 * digest binds what the go lists (NB3), a read-only record (S7), the refusal codes on the page's route, the Copilot tool's card
 * (`writeThroughCard`) and the card's own check (`proposalWriteKind.check`: a system error is an error, never a change; NB4).
 * Synthetic Project and the REAL bundled `progress.mjs`, as `research-write.test.ts`.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { RESEARCH_LIMITS } from "@argelanderspace/contracts";
import { libraryPaths } from "@argelanderspace/core";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createApp } from "../src/app.js";
import { proposalWriteKind } from "../src/copilot-confirmations/proposal-write.js";
import { createProposalTool } from "../src/copilot-proposal-tool.js";
import { statusDirFor } from "../src/deps.js";
import { JobRunner } from "../src/jobs.js";
import { pageWrite, prepareWrite } from "../src/research-write.js";
import { PROPOSAL_WRITE_HANDLERS } from "../src/research-write-operations.js";
import { createSciScriptRunner } from "../src/sci-scripts.js";
import { makeDataDir, stubPipelines, stubSources } from "./helpers.js";
import { writeSampleProject } from "./research-fixture.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

let dataDir: string;
let root: string;
let app: Hono;
const build = () =>
  createApp({
    paths: libraryPaths(dataDir),
    statusDir: statusDirFor(dataDir),
    makeSources: () => stubSources(),
    pipelines: stubPipelines(),
    runner: new JobRunner({ dir: join(dataDir, "jobs") }),
    broadcast: () => {},
    projectRoot: root,
    researchSkillsDir: REPO_SCI_SKILLS,
  });
const RECORD2 = () => join(root, "proposals", "tail-widths", "round-2.progress.md");
const PROPOSAL2 = () => join(root, "proposals", "tail-widths", "round-2.json");
const PROGRESS = join(REPO_SCI_SKILLS, "skills/implement-proposal/scripts/progress.mjs");
const upstream = (...args: string[]) =>
  spawnSync(process.execPath, [PROGRESS, ...args], { encoding: "utf8" });

// biome-ignore lint/suspicious/noExplicitAny: answers are read field by field
type Json = any;

beforeEach(() => {
  dataDir = makeDataDir();
  root = dirname(dataDir);
  writeSampleProject(root, { dataDirName: "data" });
  app = build();
});
afterEach(() => {
  try {
    chmodSync(RECORD2(), 0o644);
  } catch {
    /* replaced or gone */
  }
  rmSync(root, { recursive: true, force: true });
});

const post = async (round: number, body: unknown) => {
  const res = await app.request(`/api/research/proposals/tail-widths/rounds/${round}/write`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Json };
};
const fingerprintNow = async (): Promise<string> => {
  const res = await app.request("/api/research/proposals/tail-widths/rounds/2");
  return ((await res.json()) as Json).record.value.fingerprint;
};
const sci = () =>
  createSciScriptRunner({ researchSkillsDir: REPO_SCI_SKILLS, projectRoot: root, dataDir });
const deps = (today?: () => string) => ({
  projectRoot: root,
  dataDir,
  researchSkillsDir: REPO_SCI_SKILLS,
  sci: sci(),
  ...(today ? { today } : {}),
});
const GO_OPEN = "- go → open";
/** The sample record with the agent's `go → open` added to V1's Decided. */
const withGoOpen = (): string => {
  const text = readFileSync(RECORD2(), "utf8").replace(
    "### V1 · not started\n**Decided**\n",
    `### V1 · not started\n**Decided**\n${GO_OPEN}\n`
  );
  writeFileSync(RECORD2(), text);
  return text;
};
const goBody = (over: Json = {}, expectedFingerprint?: string) => ({
  write: {
    action: "go",
    name: "tail-widths",
    round: 2,
    verification: "V1",
    words: "Go for V1.",
    ...(expectedFingerprint ? { expectedFingerprint } : {}),
    ...over,
  },
});

// ---- B1 ------------------------------------------------------------------------------------------------ //

describe("B1: the agent wrote `go → open`; the page gives the go, in place", () => {
  test("the preview's undecided list leaves `go → open` out; the write replaces that line; nothing else moves; upstream's check passes", async () => {
    const before = withGoOpen();
    const fp = await fingerprintNow();
    const preview = await post(2, { ...goBody({}, fp), preview: true });
    expect(preview.status).toBe(200);
    const listed = preview.body.undecided.map((u: Json) => u.text);
    expect(listed).not.toContain("go → open");
    expect(listed).toEqual(
      expect.arrayContaining([
        "✗ a storage allocation for 30 runs → open",
        "whether to keep the shift after removal or drop it → open",
        "which treatment is the control",
      ])
    );
    expect(preview.body.changes).toHaveLength(1);
    expect(preview.body.changes[0]).toMatchObject({ before: GO_OPEN });
    const done = await post(2, {
      ...goBody({}, fp),
      expectedDigest: preview.body.digest,
      acknowledgeUndecided: true,
    });
    expect(done.status).toBe(200);
    const after = readFileSync(RECORD2(), "utf8");
    const a = before.split("\n");
    const b = after.split("\n");
    expect(b).toHaveLength(a.length);
    expect(a.filter((l, i) => l !== b[i])).toEqual([GO_OPEN]);
    expect(b.filter((l, i) => l !== a[i])).toEqual([
      expect.stringMatching(/^- go — user, \d{4}-\d{2}-\d{2}: "Go for V1\."$/),
    ]);
    expect(upstream("check", RECORD2()).status).toBe(0);
    // the other open items are exactly as they were: still waiting, none gone with the go
    const round = (await (
      await app.request("/api/research/proposals/tail-widths/rounds/2")
    ).json()) as Json;
    expect(round.waiting.some((w: Json) => w.type === "go" && w.verification === "V1")).toBe(false);
    const texts = (w: Json[]) =>
      w.filter((x) => x.type === "decision" && x.verification === "V1").map((x) => x.text);
    expect(texts(round.waiting)).toEqual(
      expect.arrayContaining(listed.filter((t: string) => t !== "go → open"))
    );
    expect(texts(round.waiting)).not.toContain("go → open");
    expect(texts(round.waiting)).toHaveLength(listed.length);
  });

  test("a go line that is already there: refused (already_given), nothing written", async () => {
    const text = withGoOpen().replace(GO_OPEN, `${GO_OPEN}\n- go — user, 2026-11-22: "Go."`);
    writeFileSync(RECORD2(), text);
    const r = await post(2, goBody());
    expect(r.body.status).toBe("already_given");
    expect(readFileSync(RECORD2(), "utf8")).toBe(text);
  });
});

// ---- S6 ------------------------------------------------------------------------------------------------ //

describe("round 6: an open line that begins with `go` but is not exactly `go → open`", () => {
  const LIKE = "- go: which cluster, A or B → open";
  const withLike = (): string => {
    const text = readFileSync(RECORD2(), "utf8").replace(
      "### V1 · not started\n**Decided**\n",
      `### V1 · not started\n**Decided**\n${LIKE}\n`
    );
    writeFileSync(RECORD2(), text);
    return text;
  };

  test("the preview lists the line as undecided; the go is appended, the line stays, upstream's check passes; the line is still listed, the go is given", async () => {
    const before = withLike();
    const fp = await fingerprintNow();
    const preview = await post(2, { ...goBody({}, fp), preview: true });
    expect(preview.status).toBe(200);
    expect(preview.body.undecided.map((u: Json) => u.text)).toContain(
      "go: which cluster, A or B → open"
    );
    expect(preview.body.changes).toHaveLength(1);
    expect(preview.body.changes[0].before).toBeNull();
    // the dialog needs the acknowledgement
    const noAck = await post(2, { ...goBody({}, fp), expectedDigest: preview.body.digest });
    expect(noAck.body.status).toBe("undecided");
    const done = await post(2, {
      ...goBody({}, fp),
      expectedDigest: preview.body.digest,
      acknowledgeUndecided: true,
    });
    expect(done.status).toBe(200);
    const after = readFileSync(RECORD2(), "utf8");
    expect(after).toContain(LIKE);
    expect(after.split("\n").filter((l) => !before.split("\n").includes(l))).toEqual([
      expect.stringMatching(/^- go — user, \d{4}-\d{2}-\d{2}: "Go for V1\."$/),
    ]);
    expect(upstream("check", RECORD2()).status).toBe(0);
    const round = (await (
      await app.request("/api/research/proposals/tail-widths/rounds/2")
    ).json()) as Json;
    const v1 = round.waiting.filter((w: Json) => w.verification === "V1");
    expect(v1.some((w: Json) => w.type === "go")).toBe(false);
    expect(v1.map((w: Json) => w.text)).toContain("go: which cluster, A or B → open");
    // a second go and a decision on the line: refused, the decision with the code the page words
    const again = await post(2, { ...goBody({}, await fingerprintNow()), preview: true });
    expect(again.body.status).toBe("already_given");
    const decide = await post(2, {
      write: {
        action: "decide",
        name: "tail-widths",
        round: 2,
        verification: "V1",
        field: `progress.decided.0`,
        item: "go: which cluster, A or B → open",
        decision: "cluster A",
      },
      preview: true,
    });
    expect(decide.body).toMatchObject({ ok: false, status: "not_allowed", reason: "open_go" });
    expect(decide.status).toBe(403);
    expect(decide.body.detail).toMatch(/hand/);
    expect(decide.body.detail).not.toMatch(/give the go instead/);
  });
});

describe("S6: the date is the day of the approval", () => {
  test("the page: a preview at 23:59 and the click after midnight: the line carries the new day, the digest still matches", async () => {
    const day1 = () => "2026-11-30";
    const day2 = () => "2026-12-01";
    const input = {
      kind: "judge",
      name: "tail-widths",
      round: 2,
      conjecture: "C1",
      judgement: "held",
      words: "Holds.",
    } as const;
    const prepared = await prepareWrite(deps(day1), input);
    if (!prepared.ok) throw new Error(prepared.detail);
    expect(prepared.prepared.changes[1]?.after).toBe('**User**: 2026-11-30: "Holds."');
    const written = await pageWrite(deps(day2), input, {
      expectedFingerprint: prepared.prepared.fingerprint,
      expectedDigest: prepared.prepared.digest,
      acknowledgeUndecided: false,
    });
    expect(written).toMatchObject({ ok: true, status: "written" });
    expect(readFileSync(RECORD2(), "utf8")).toContain('**User**: 2026-12-01: "Holds."');
    expect(readFileSync(RECORD2(), "utf8")).not.toContain('2026-11-30: "Holds."');
  });

  test("the digest binds everything but the date: another word changes it, another day does not", async () => {
    const base = {
      kind: "decide",
      name: "tail-widths",
      round: 2,
      verification: "V1",
      field: "for_user.1",
      item: "which treatment is the control",
      decision: "T1",
      words: null,
    } as const;
    const a = await prepareWrite(
      deps(() => "2026-11-30"),
      base
    );
    const b = await prepareWrite(
      deps(() => "2026-12-02"),
      base
    );
    const c = await prepareWrite(
      deps(() => "2026-11-30"),
      { ...base, decision: "T2" }
    );
    if (!a.ok || !b.ok || !c.ok) throw new Error("prepare");
    expect(a.prepared.digest).toBe(b.prepared.digest);
    expect(a.prepared.digest).not.toBe(c.prepared.digest);
    expect(a.prepared.changes[0]?.after).not.toBe(b.prepared.changes[0]?.after);
  });

  test("the card: approved after midnight, the line written carries the day of the approval", async () => {
    let now = "2026-11-30";
    const before = readFileSync(RECORD2(), "utf8");
    let shown: Json = null;
    const out = (await PROPOSAL_WRITE_HANDLERS["proposal.judge"](
      {
        research: deps(() => now),
        confirm: {
          ask: ({ card }: { card: Json }) => {
            shown = card;
            now = "2026-12-01"; // midnight passes while the card is up
            return Promise.resolve({ answer: "approved", settle: vi.fn() });
          },
        },
      } as never,
      {
        name: "tail-widths",
        round: 2,
        conjecture: "C2",
        judgement: "failed",
        words: "Fails.",
      } as never,
      {} as never
    )) as Json;
    expect(out).toMatchObject({ ok: true, status: "written" });
    // the card showed the day it was made, the file has the day of the click
    expect(shown.changes[1].after).toContain("2026-11-30");
    const after = readFileSync(RECORD2(), "utf8");
    expect(after).toContain('**User**: 2026-12-01: "Fails."');
    expect(after).not.toContain('2026-11-30: "Fails."');
    expect(out.changes[1].after).toContain("2026-12-01");
    expect(upstream("check", RECORD2()).status).toBe(0);
    expect(before).not.toBe(after);
  });
});

// ---- NB3 ----------------------------------------------------------------------------------------------- //

describe("NB3: the go card is bound to the items it lists", () => {
  test("the proposal gains an item that waits: same record, same lines, another digest", async () => {
    const input = {
      kind: "go",
      name: "tail-widths",
      round: 2,
      verification: "V1",
      words: "Go.",
    } as const;
    const a = await prepareWrite(deps(), input);
    if (!a.ok) throw new Error(a.detail);
    const proposal = JSON.parse(readFileSync(PROPOSAL2(), "utf8"));
    const v1 = proposal.cards.find((c: Json) => c.id === "V1");
    v1.for_user.push("whether the 30 runs may share one node");
    writeFileSync(PROPOSAL2(), JSON.stringify(proposal, null, 2));
    const b = await prepareWrite(deps(), input);
    if (!b.ok) throw new Error(b.detail);
    expect(b.prepared.fingerprint).toBe(a.prepared.fingerprint);
    expect(b.prepared.changes).toEqual(a.prepared.changes);
    expect(b.prepared.undecided.length).toBe(a.prepared.undecided.length + 1);
    expect(b.prepared.digest).not.toBe(a.prepared.digest);
    // the page's write against the old digest is refused
    const refused = await pageWrite(deps(), input, {
      expectedFingerprint: a.prepared.fingerprint,
      expectedDigest: a.prepared.digest,
      acknowledgeUndecided: true,
    });
    expect(refused).toMatchObject({ ok: false, status: "changed" });
  });
});

// ---- S7 ------------------------------------------------------------------------------------------------ //

describe("S7: a record without write permission", () => {
  test("the page: refused and said read-only, bytes, mode and folder as they were", async () => {
    chmodSync(RECORD2(), 0o444);
    const before = readFileSync(RECORD2());
    const names = readdirSync(dirname(RECORD2()));
    for (const preview of [true, false]) {
      const r = await post(2, {
        write: {
          action: "judge",
          name: "tail-widths",
          round: 2,
          conjecture: "C1",
          judgement: "held",
          words: "Holds.",
        },
        ...(preview ? { preview: true } : {}),
      });
      expect(r.status).toBe(403);
      expect(r.body).toMatchObject({ ok: false, status: "not_allowed", reason: "read_only_file" });
      expect(r.body.detail).toMatch(/read-only/);
    }
    expect(readFileSync(RECORD2()).equals(before)).toBe(true);
    expect((await import("node:fs")).statSync(RECORD2()).mode & 0o777).toBe(0o444);
    expect(readdirSync(dirname(RECORD2()))).toEqual(names);
  });

  test("the card operation: no card is asked for a write that cannot happen", async () => {
    chmodSync(RECORD2(), 0o444);
    const ask = vi.fn();
    const out = (await PROPOSAL_WRITE_HANDLERS["proposal.judge"](
      { research: deps(), confirm: { ask } } as never,
      { name: "tail-widths", round: 2, conjecture: "C1", judgement: "held", words: "x" } as never,
      {} as never
    )) as Json;
    expect(out).toMatchObject({ ok: false, status: "not_allowed", reason: "read_only_file" });
    expect(ask).not.toHaveBeenCalled();
  });
});

// ---- the refusal codes on the route ------------------------------------------------------------------- //

describe("refusals carry a code the page words (S2, S3, S5, characters) and write nothing", () => {
  const body = (write: Json) => ({ write: { name: "tail-widths", round: 2, ...write } });
  const same = () => readFileSync(RECORD2(), "utf8");

  test("S5: a decision that is not one", async () => {
    const before = same();
    for (const decision of ["待定", "TBD", "?", "open"]) {
      const r = await post(
        2,
        body({
          action: "decide",
          verification: "V1",
          field: "for_user.1",
          item: "which treatment is the control",
          decision,
        })
      );
      expect(r.status).toBe(400);
      expect(r.body).toMatchObject({ status: "invalid", reason: "not_a_decision" });
    }
    expect(same()).toBe(before);
  });

  test("S3 and S2", async () => {
    const text = same().replace(
      "- whether to keep the shift after removal or drop it → open",
      "- whether to keep the shift after removal or drop it → open — ask the PI first"
    );
    writeFileSync(RECORD2(), text);
    const tail = await post(
      2,
      body({
        action: "decide",
        verification: "V1",
        field: "for_user.0",
        item: "whether to keep the shift after removal or drop it",
        decision: "keep it",
      })
    );
    expect(tail.body).toMatchObject({ ok: false, reason: "open_tail" });
    expect(same()).toBe(text);
    // S2: C1 is held with a note under its User line; changing the judgement would drop the note
    const held = text
      .replace("### C1 · result in", "### C1 · held")
      .replace(
        /(\*\*Result\*\*: max deviation 1\.9[^\n]*\n)/,
        '$1**User**: 2026-11-26: "Holds."\n  and look at the 400 Myr snapshot too\n'
      );
    writeFileSync(RECORD2(), held);
    const note = await post(
      2,
      body({ action: "judge", conjecture: "C1", judgement: "failed", words: "No." })
    );
    expect(note.body).toMatchObject({
      ok: false,
      status: "not_allowed",
      reason: "user_note_continuation",
    });
    expect(same()).toBe(held);
  });

  test("characters: a bidirectional control and a line break", async () => {
    const before = same();
    for (const [words, reason] of [
      ["Holds.‮", "forbidden_character"],
      ["Holds.\nTwo lines", "line_break"],
    ] as const) {
      const r = await post(
        2,
        body({ action: "judge", conjecture: "C1", judgement: "held", words })
      );
      expect(r.status).toBe(400);
      expect(r.body.reason).toBe(reason);
    }
    expect(same()).toBe(before);
  });
});

// ---- the Copilot's card ---------------------------------------------------------------------------------- //

describe("writeThroughCard: the Copilot tool asks a card, writes only after the click", () => {
  type Outcome =
    | { outcome: "approved" }
    | { outcome: "declined" }
    | { outcome: "expired"; reason: string; detail?: string };
  const toolFor = (outcome: Outcome, asked: Json[], onAsk?: () => void, today?: () => string) =>
    createProposalTool({
      admitting: () => true,
      research: deps(today),
      confirm: {
        request: async (entry: Json) => {
          asked.push(entry);
          onAsk?.();
          return outcome as never;
        },
      },
    } as never);
  const run = async (tool: ReturnType<typeof toolFor>, params: Json) => {
    const result = await (tool as Json).execute("call-1", params);
    return JSON.parse(result.content[0].text) as Json;
  };
  const judgeCall = {
    action: "judge",
    name: "tail-widths",
    round: 2,
    conjecture: "C2",
    judgement: "failed",
    words: "It fails.",
  };

  test("approved: the card named the lines, then they are written with the day of the click", async () => {
    let now = "2026-11-30";
    const asked: Json[] = [];
    const out = await run(
      toolFor(
        { outcome: "approved" },
        asked,
        () => {
          now = "2026-12-01";
        },
        () => now
      ),
      judgeCall
    );
    expect(out).toMatchObject({ ok: true, status: "written", target: "C2" });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      action: "proposal_judge",
      proposal: "tail-widths",
      round: 2,
      target: "C2",
      words: "It fails.",
    });
    expect(readFileSync(RECORD2(), "utf8")).toContain('**User**: 2026-12-01: "It fails."');
    expect(upstream("check", RECORD2()).status).toBe(0);
  });

  test("declined, expired or a system error at the click: zero writes, bytes unchanged", async () => {
    const before = readFileSync(RECORD2());
    for (const outcome of [
      { outcome: "declined" },
      { outcome: "expired", reason: "stale" },
      { outcome: "expired", reason: "error", detail: "round-2.progress.md unreadable" },
    ] as const) {
      const out = await run(toolFor(outcome as Outcome, []), judgeCall);
      expect(out.ok).toBe(false);
      expect(out.detail).toMatch(/nothing was written|written/);
    }
    expect(readFileSync(RECORD2()).equals(before)).toBe(true);
    expect(readdirSync(dirname(RECORD2())).filter((n) => n.startsWith("."))).toEqual([]);
  });

  test("a go card lists the items that still wait, and not the agent's `go → open`", async () => {
    withGoOpen();
    const asked: Json[] = [];
    const out = await run(toolFor({ outcome: "approved" }, asked), {
      action: "go",
      name: "tail-widths",
      round: 2,
      verification: "V1",
      words: "Go.",
    });
    expect(out).toMatchObject({ ok: true, status: "written" });
    expect(asked[0].undecided.map((u: Json) => u.text)).not.toContain("go → open");
    expect(asked[0].undecided.length).toBeGreaterThan(0);
    expect(readFileSync(RECORD2(), "utf8")).not.toContain("go → open");
  });

  test("a read-only round and a record that is not there: no card is asked", async () => {
    const asked: Json[] = [];
    const early = await run(toolFor({ outcome: "approved" }, asked), { ...judgeCall, round: 1 });
    expect(early).toMatchObject({ ok: false, status: "read_only" });
    rmSync(RECORD2());
    const none = await run(toolFor({ outcome: "approved" }, asked), judgeCall);
    expect(none).toMatchObject({ ok: false, status: "no_record" });
    expect(asked).toEqual([]);
  });
});

// ---- the card's own check -------------------------------------------------------------------------------- //

describe("proposalWriteKind.check: gone or changed is `changed`; a system error is `{ error }`", () => {
  const card = async () => ({
    proposal: "tail-widths",
    round: 2,
    record: "round-2.progress.md",
    fingerprint: await fingerprintNow(),
  });
  const kind = () =>
    proposalWriteKind("proposal_judge", {
      research: { projectRoot: root },
    } as never) as unknown as {
      check(card: Json): Promise<unknown>;
    };

  test("unchanged is valid, also for a read-only record", async () => {
    const c = await card();
    expect(await kind().check(c)).toBe("valid");
    chmodSync(RECORD2(), 0o444);
    expect(await kind().check(c)).toBe("valid");
  });

  test("changed content, a record that is gone, a later round: changed", async () => {
    const c = await card();
    writeFileSync(RECORD2(), `${readFileSync(RECORD2(), "utf8")}- 2026-11-30 · agent line\n`);
    expect(await kind().check(c)).toBe("changed");
    const c2 = await card();
    rmSync(RECORD2());
    expect(await kind().check(c2)).toBe("changed");
    const c3 = { ...c, round: 2 };
    writeFileSync(join(dirname(RECORD2()), "round-3.json"), "{}");
    expect(await kind().check(c3)).toBe("changed");
  });

  test("no workbench research deps: changed (nothing to read from)", async () => {
    const none = proposalWriteKind("proposal_go", undefined) as unknown as {
      check(c: Json): Promise<unknown>;
    };
    expect(await none.check(await card())).toBe("changed");
  });

  const isError = (v: unknown): boolean =>
    typeof v === "object" &&
    v !== null &&
    "error" in v &&
    typeof (v as { error: unknown }).error === "string";

  // a root process opens a file with mode 000: skipped there (reported as skipped, never as passed)
  test.skipIf(process.getuid?.() === 0)("EACCES (a record that cannot be opened)", async () => {
    const c = await card();
    chmodSync(RECORD2(), 0o000);
    const v = await kind().check(c);
    chmodSync(RECORD2(), 0o644);
    expect(isError(v), JSON.stringify(v)).toBe(true);
  });

  test("EISDIR (a folder where the record was)", async () => {
    const c = await card();
    rmSync(RECORD2());
    mkdirSync(RECORD2());
    expect(isError(await kind().check(c))).toBe(true);
  });

  test("a symbolic link", async () => {
    const c = await card();
    const target = join(dirname(RECORD2()), "elsewhere.md");
    writeFileSync(target, readFileSync(RECORD2()));
    rmSync(RECORD2());
    symlinkSync(target, RECORD2());
    expect(isError(await kind().check(c))).toBe(true);
  });

  test("a pipe", async () => {
    const c = await card();
    rmSync(RECORD2());
    spawnSync("mkfifo", [RECORD2()]);
    expect(isError(await kind().check(c))).toBe(true);
  });

  test("over the size limit, and not UTF-8", async () => {
    const c = await card();
    truncateSync(RECORD2(), RESEARCH_LIMITS.fileMaxBytes + 1);
    expect(isError(await kind().check(c))).toBe(true);
    writeFileSync(RECORD2(), Buffer.from([0xff, 0xfe, 0xfa, 0xc3, 0x28]));
    expect(isError(await kind().check(c))).toBe(true);
  });
});
