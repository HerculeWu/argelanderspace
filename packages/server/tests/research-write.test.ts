/**
 * The user's three decisions written into a progress record (sci-skills-alignment ticket 13), end to end on the synthetic
 * Project of `research-fixture.ts` and with the REAL bundled `progress.mjs`: the page's routes (preview, then write), the
 * card operations the CLI runs (declined or withdrawn: nothing written; approved: the lines the card showed), and the refusals
 * (a record changed under the writer, a read-only round, no record, a check that would not pass, a runner that is not there).
 * After every write the bundled `progress check` passes and `progress status` reads what the page reads.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  ProposalPageWriteResultSchema,
  ProposalWriteResultSchema,
} from "@argelanderspace/contracts";
import { libraryPaths } from "@argelanderspace/core";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createApp } from "../src/app.js";
import { statusDirFor } from "../src/deps.js";
import { JobRunner } from "../src/jobs.js";
import { localDate, pageWrite } from "../src/research-write.js";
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
const PROGRESS = join(REPO_SCI_SKILLS, "skills/implement-proposal/scripts/progress.mjs");
const upstream = (...args: string[]) =>
  spawnSync(process.execPath, [PROGRESS, ...args], { encoding: "utf8" });

beforeEach(() => {
  dataDir = makeDataDir();
  root = dirname(dataDir);
  writeSampleProject(root, { dataDirName: "data" });
  app = build();
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

// biome-ignore lint/suspicious/noExplicitAny: answers are read field by field
type Json = any;
const post = async (round: number, body: unknown, name = "tail-widths") => {
  const res = await app.request(`/api/research/proposals/${name}/rounds/${round}/write`, {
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
const lineDiff = (a: string, b: string) => {
  const x = a.split("\n");
  const y = b.split("\n");
  return { removed: x.filter((l) => !y.includes(l)), added: y.filter((l) => !x.includes(l)) };
};
const judgeBody = (over: Json = {}, expectedFingerprint?: string) => ({
  write: {
    action: "judge",
    name: "tail-widths",
    round: 2,
    conjecture: "C1",
    judgement: "held",
    words: "C1 holds, 1.9 is inside the scatter.",
    ...(expectedFingerprint ? { expectedFingerprint } : {}),
    ...over,
  },
});

describe("the page's write: a preview, then the write", () => {
  test("a judgement: the preview shows the lines and writes nothing; the write is those lines and only those", async () => {
    const before = readFileSync(RECORD2(), "utf8");
    const fp = await fingerprintNow();
    const preview = await post(2, { ...judgeBody({}, fp), preview: true });
    expect(preview.status).toBe(200);
    expect(ProposalPageWriteResultSchema.safeParse(preview.body).success).toBe(true);
    expect(preview.body.status).toBe("preview");
    expect(preview.body.changes.map((c: Json) => c.after)).toEqual([
      "### C1 · held",
      expect.stringMatching(
        /^\*\*User\*\*: \d{4}-\d{2}-\d{2}: "C1 holds, 1.9 is inside the scatter\."$/
      ),
    ]);
    expect(readFileSync(RECORD2(), "utf8")).toBe(before);
    expect(readdirSync(dirname(RECORD2())).filter((n) => n.startsWith("."))).toEqual([]);

    const done = await post(2, { ...judgeBody({}, fp), expectedDigest: preview.body.digest });
    expect(done.status).toBe(200);
    expect(ProposalWriteResultSchema.safeParse(done.body).success).toBe(true);
    const after = readFileSync(RECORD2(), "utf8");
    expect(lineDiff(before, after)).toEqual({
      removed: ["### C1 · result in"],
      added: ["### C1 · held", done.body.changes[1].after],
    });
    expect(done.body.changes).toEqual(
      preview.body.changes.map((c: Json, i: number) => ({ ...c, line: done.body.changes[i].line }))
    );
    // upstream's own reading of the file
    expect(upstream("check", RECORD2()).status).toBe(0);
    expect(upstream("status", join(root, "proposals")).stdout).toContain(
      "tail-widths · round 2 · 1 of 5 judged"
    );
    // and the page's: the item left what waits on the user
    const round = (await (
      await app.request("/api/research/proposals/tail-widths/rounds/2")
    ).json()) as Json;
    expect(round.record.value.conjectures.find((c: Json) => c.id === "C1").status).toBe("held");
    expect(round.waiting.some((w: Json) => w.type === "judgement" && w.conjecture === "C1")).toBe(
      false
    );
    expect(round.record.value.fingerprint).toBe(done.body.fingerprint);
  });

  test("not done on an open Conjecture; held on an open one is refused and nothing is written", async () => {
    const before = readFileSync(RECORD2(), "utf8");
    const refused = await post(2, judgeBody({ conjecture: "C3" }));
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ ok: false, status: "not_allowed" });
    expect(readFileSync(RECORD2(), "utf8")).toBe(before);
    const ok = await post(
      2,
      judgeBody({ conjecture: "C3", judgement: "not done", words: "Not this round." })
    );
    expect(ok.status).toBe(200);
    expect(upstream("check", RECORD2()).status).toBe(0);
  });

  test("a decision on a for_user item takes it out of 'waiting'; an open record line is replaced in place", async () => {
    const before = readFileSync(RECORD2(), "utf8");
    const item = "whether to keep the shift after removal or drop it";
    // the item has an open line in the record too: deciding the card item adds a line, the open line stays listed
    const d1 = await post(2, {
      write: {
        action: "decide",
        name: "tail-widths",
        round: 2,
        verification: "V1",
        field: "for_user.0",
        item,
        decision: "keep the shift",
        words: "Keep it.",
      },
    });
    expect(d1.status).toBe(200);
    const mid = readFileSync(RECORD2(), "utf8");
    expect(lineDiff(before, mid).added).toEqual([d1.body.changes[0].after]);
    expect(d1.body.changes[0].after).toMatch(
      /^- whether to keep the shift after removal or drop it → keep the shift — user, \d{4}-\d{2}-\d{2}: "Keep it\."$/
    );
    expect(upstream("check", RECORD2()).status).toBe(0);
    // the open record line (progress.decided.0 is "✗ a storage allocation for 30 runs → open")
    const open = await post(2, {
      write: {
        action: "decide",
        name: "tail-widths",
        round: 2,
        verification: "V1",
        field: "progress.decided.0",
        item: "✗ a storage allocation for 30 runs → open",
        decision: "use scratch",
      },
    });
    expect(open.status).toBe(200);
    const end = readFileSync(RECORD2(), "utf8");
    expect(end).toContain("- ✗ a storage allocation for 30 runs → use scratch — user,");
    expect(end).not.toContain("storage allocation for 30 runs → open");
    expect(upstream("check", RECORD2()).status).toBe(0);
    const round = (await (
      await app.request("/api/research/proposals/tail-widths/rounds/2")
    ).json()) as Json;
    const left = round.waiting
      .filter((w: Json) => w.type === "decision" && w.verification === "V1")
      .map((w: Json) => w.text);
    expect(left).not.toContain(item);
    // the open line is gone from the list and so is the Need it tracks: the record line's leading ✗ is the mark, not a word of the
    // Need's text (r4 A1; before, the Need stayed listed and a second decision on it was accepted)
    expect(left).not.toContain("✗ a storage allocation for 30 runs → open");
    expect(left).not.toContain("a storage allocation for 30 runs");
  });

  test("the go with items still waiting is refused with the list; acknowledged, it is written", async () => {
    const before = readFileSync(RECORD2(), "utf8");
    const body = {
      write: {
        action: "go",
        name: "tail-widths",
        round: 2,
        verification: "V1",
        words: "Go for V1.",
      },
    };
    const refused = await post(2, body);
    expect(refused.status).toBe(409);
    expect(refused.body.status).toBe("undecided");
    expect(refused.body.undecided.length).toBeGreaterThanOrEqual(2);
    expect(readFileSync(RECORD2(), "utf8")).toBe(before);
    const done = await post(2, { ...body, acknowledgeUndecided: true });
    expect(done.status).toBe(200);
    expect(readFileSync(RECORD2(), "utf8")).toContain("- go — user,");
    expect(readFileSync(RECORD2(), "utf8")).toContain(': "Go for V1."');
    expect(upstream("check", RECORD2()).status).toBe(0);
    // the second go is not written twice
    const again = await post(2, { ...body, acknowledgeUndecided: true });
    expect(again.status).toBe(409);
    expect(again.body.status).toBe("already_given");
  });

  test("the record changed since the user read it (an agent wrote it): refused, nothing written, the agent's line kept", async () => {
    const fp = await fingerprintNow();
    const agent = `${readFileSync(RECORD2(), "utf8")}- 2026-11-30 · the agent wrote this line meanwhile\n`;
    writeFileSync(RECORD2(), agent);
    const r = await post(2, judgeBody({}, fp));
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ ok: false, status: "changed" });
    expect(r.body.fingerprint).not.toBe(fp);
    expect(readFileSync(RECORD2(), "utf8")).toBe(agent);
  });

  test("a stale digest (the lines are not the ones shown) is refused", async () => {
    const fp = await fingerprintNow();
    const p = await post(2, { ...judgeBody({}, fp), preview: true });
    const r = await post(2, {
      ...judgeBody({ words: "different words" }, fp),
      expectedDigest: p.body.digest,
    });
    expect(r.status).toBe(409);
    expect(r.body.status).toBe("changed");
  });

  test("an earlier round is read-only once the next round's proposal exists", async () => {
    const r1 = join(root, "proposals", "tail-widths", "round-1.progress.md");
    const before = readFileSync(r1, "utf8");
    const r = await post(1, {
      write: {
        action: "judge",
        name: "tail-widths",
        round: 1,
        conjecture: "C1",
        judgement: "failed",
        words: "second thoughts",
      },
    });
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ ok: false, status: "read_only", latest: 2 });
    expect(readFileSync(r1, "utf8")).toBe(before);
  });

  test("a round with no record is refused and no record is made", async () => {
    rmSync(RECORD2());
    const r = await post(2, judgeBody());
    expect(r.status).toBe(403);
    expect(r.body.status).toBe("no_record");
    expect(r.body.detail).toContain("implement-proposal");
    expect(readdirSync(dirname(RECORD2())).filter((n) => n.includes("progress"))).toEqual([
      "round-1.progress.md",
    ]);
  });

  test("a bad request and a request for another round are 400", async () => {
    expect((await post(2, { write: { action: "judge" } })).status).toBe(400);
    expect((await post(2, judgeBody({ round: 3 }))).status).toBe(400);
    expect((await post(2, judgeBody({ judgement: "maybe" }))).status).toBe(400);
  });
});

describe("the check", () => {
  test("a check that does not pass writes nothing and gives the script's lines; a runner that is not there is a refusal too", async () => {
    const before = readFileSync(RECORD2(), "utf8");
    // a copy of the record that upstream would not read: judging into it adds a finding (the card has no Result line)
    const broken = before.replace(/\*\*Result\*\*: max deviation 1\.9[^\n]*\n/, "");
    writeFileSync(RECORD2(), broken);
    // the planner refuses first (no Result line): nothing is written either way
    const r = await post(2, judgeBody());
    expect(r.status).toBe(403);
    expect(readFileSync(RECORD2(), "utf8")).toBe(broken);
    // no runner: the record is not written, and it is not "passed"
    const sci = undefined;
    const handler = PROPOSAL_WRITE_HANDLERS["proposal.judge"];
    const never = vi.fn();
    const out = (await handler(
      {
        research: { projectRoot: root, dataDir, researchSkillsDir: REPO_SCI_SKILLS, sci },
        confirm: { ask: never },
      } as never,
      {
        name: "tail-widths",
        round: 2,
        conjecture: "C2",
        judgement: "failed",
        words: "no",
      } as never,
      {} as never
    )) as Json;
    expect(out.ok).toBe(false);
    // r4 B9: a check that could not run is not a check that did not accept the record
    expect(out.status).toBe("unavailable");
    expect(out.reason).toBe("check_unavailable");
    expect(out.findings[0]).toContain("could not run");
    expect(never).not.toHaveBeenCalled();
  });

  test("a finding the record already had does not block a write that adds none; one the write adds does", async () => {
    const before = readFileSync(RECORD2(), "utf8");
    // an agent's slip: V3 is waiting without its **on** line (upstream's check says so)
    const slip = before.replace("### V3 · waiting\n**on**: `V2 (profile)`", "### V3 · waiting");
    writeFileSync(RECORD2(), slip);
    expect(upstream("check", RECORD2()).status).not.toBe(0);
    const ok = await post(2, judgeBody());
    expect(ok.status).toBe(200);
    // the result says what the record already had, and that this write added nothing
    expect(ok.body.newFindings).toBe(0);
    expect(ok.body.existingFindings).toHaveLength(1);
    expect(ok.body.existingFindings[0]).toMatch(/V3/);
    const after = readFileSync(RECORD2(), "utf8");
    expect(lineDiff(slip, after).removed).toEqual(["### C1 · result in"]);
    // the old finding is still there, and only that one
    expect(upstream("check", RECORD2()).stderr.match(/error:/g)).toHaveLength(1);
  });
});

/** A runner that answers the check of the candidate (a `.tmp` file) and of the record as it is with the given error lines. */
const scriptedSci = (candidate: string[] | "crash", original: string[] | "crash") => ({
  run: async (_kind: string, request: { args?: string[] }) => {
    const path = request.args?.[0] ?? "";
    const lines = path.endsWith(".tmp") ? candidate : original;
    if (lines === "crash")
      return {
        ok: false as const,
        status: "timeout" as const,
        exitCode: null,
        timedOut: true,
        stdout: "",
        stderr: "",
        stdoutTruncated: false,
        stderrTruncated: false,
      };
    return lines.length === 0
      ? {
          ok: true as const,
          status: "ok" as const,
          exitCode: 0 as const,
          stdout: `ok ${path}\n`,
          stderr: "",
          stdoutTruncated: false,
          stderrTruncated: false,
        }
      : {
          ok: false as const,
          status: "failed" as const,
          exitCode: 1,
          timedOut: false,
          stdout: "",
          stderr: lines.map((l) => `error: ${path}: ${l}\n`).join(""),
          stdoutTruncated: false,
          stderrTruncated: false,
        };
  },
});
const judgeWith = async (sci: ReturnType<typeof scriptedSci>) =>
  (await PROPOSAL_WRITE_HANDLERS["proposal.judge"](
    {
      research: { projectRoot: root, dataDir, researchSkillsDir: REPO_SCI_SKILLS, sci },
      // the card is approved: the write itself is what these tests look at
      confirm: { ask: vi.fn(async () => ({ approved: true })) },
    } as never,
    { name: "tail-widths", round: 2, conjecture: "C1", judgement: "held", words: "ok" } as never,
    {} as never
  )) as Json;

describe("the check compares sets of finding texts (line numbers do not count)", () => {
  test("the same findings on other lines are not new: the write goes ahead, the old ones are listed", async () => {
    const out = (await pageWrite(
      {
        projectRoot: root,
        dataDir,
        researchSkillsDir: REPO_SCI_SKILLS,
        sci: scriptedSci(
          ["line 14: V3 is waiting without **on**"],
          ["line 12: V3 is waiting without **on**"]
        ),
      } as never,
      {
        kind: "judge",
        name: "tail-widths",
        round: 2,
        conjecture: "C1",
        judgement: "held",
        words: "ok",
      },
      { expectedFingerprint: null, expectedDigest: null, acknowledgeUndecided: false }
    )) as Json;
    expect(out).toMatchObject({ ok: true, status: "written", newFindings: 0 });
    expect(out.existingFindings).toEqual(["line 12: V3 is waiting without **on**"]);
  });

  test("a finding worded differently because of the write is new: refused, the record is not touched", async () => {
    const before = readFileSync(RECORD2(), "utf8");
    const out = await judgeWith(
      scriptedSci(
        ["line 14: V3 is waiting without **on** (and C1 is held)"],
        ["line 12: V3 is waiting without **on**"]
      )
    );
    expect(out).toMatchObject({ ok: false, status: "check_failed" });
    expect(out.findings).toHaveLength(1);
    expect(readFileSync(RECORD2(), "utf8")).toBe(before);
  });

  test("a record that cannot be checked as it is leaves nothing to compare with: refused, never passed", async () => {
    const before = readFileSync(RECORD2(), "utf8");
    const out = await judgeWith(scriptedSci(["line 14: V3 is odd"], "crash"));
    expect(out).toMatchObject({ ok: false, status: "unavailable", reason: "check_unavailable" });
    expect(out.findings[0]).toMatch(/could not be checked/);
    expect(readFileSync(RECORD2(), "utf8")).toBe(before);
  });
});

describe("the date is the user's local calendar day", () => {
  const TZ0 = process.env.TZ;
  afterEach(() => {
    if (TZ0 === undefined) delete process.env.TZ;
    else process.env.TZ = TZ0;
  });
  test("the same instant is two different days in two time zones, and a midnight crossing changes the day", () => {
    // 2026-11-30 16:30 UTC: already 12-01 in Shanghai (UTC+8), still 11-30 in Los Angeles (UTC-8)
    const instant = new Date("2026-11-30T16:30:00Z");
    process.env.TZ = "Asia/Shanghai";
    expect(localDate(instant)).toBe("2026-12-01");
    process.env.TZ = "America/Los_Angeles";
    expect(localDate(instant)).toBe("2026-11-30");
    // across local midnight (UTC is not the clock): 23:59 and 00:01 in Shanghai are two days
    process.env.TZ = "Asia/Shanghai";
    expect(localDate(new Date("2026-11-30T15:59:00Z"))).toBe("2026-11-30");
    expect(localDate(new Date("2026-11-30T16:01:00Z"))).toBe("2026-12-01");
  });
});

describe("a check that reports a finding the write adds", () => {
  test("the script's own lines come back, the record is not touched, no temporary file is left", async () => {
    const before = readFileSync(RECORD2(), "utf8");
    let calls = 0;
    const sci = {
      run: async (_kind: string, request: { args?: string[] }) => {
        calls++;
        const path = request.args?.[0] ?? "";
        // the candidate (a temporary file) fails with a new finding; the record as it is passes
        return path.endsWith(".tmp")
          ? {
              ok: false as const,
              status: "failed" as const,
              exitCode: 1,
              timedOut: false,
              stdout: "",
              stderr: `error: ${path}: line 9: C1 is held but has no **User** line\n`,
              stdoutTruncated: false,
              stderrTruncated: false,
            }
          : {
              ok: true as const,
              status: "ok" as const,
              exitCode: 0 as const,
              stdout: `ok ${path}\n`,
              stderr: "",
              stdoutTruncated: false,
              stderrTruncated: false,
            };
      },
    };
    const handler = PROPOSAL_WRITE_HANDLERS["proposal.judge"];
    const ask = vi.fn();
    const out = (await handler(
      {
        research: { projectRoot: root, dataDir, researchSkillsDir: REPO_SCI_SKILLS, sci },
        confirm: { ask },
      } as never,
      { name: "tail-widths", round: 2, conjecture: "C1", judgement: "held", words: "ok" } as never,
      {} as never
    )) as Json;
    expect(calls).toBeGreaterThan(0);
    expect(out).toMatchObject({ ok: false, status: "check_failed" });
    expect(out.findings).toEqual(["error: <record>: line 9: C1 is held but has no **User** line"]);
    expect(ask).not.toHaveBeenCalled();
    expect(readFileSync(RECORD2(), "utf8")).toBe(before);
    expect(readdirSync(dirname(RECORD2())).filter((n) => n.startsWith("."))).toEqual([]);
  });
});

describe("the card operations (the CLI): the real user decides, nothing is written before", () => {
  const runtime = (answer: "approved" | "denied" | "withdrawn", onAsk?: (card: Json) => void) => {
    const settle = vi.fn();
    const sci = createSciScriptRunner({
      researchSkillsDir: REPO_SCI_SKILLS,
      projectRoot: root,
      dataDir,
    });
    return {
      settle,
      runtime: {
        research: { projectRoot: root, dataDir, researchSkillsDir: REPO_SCI_SKILLS, sci },
        confirm: {
          ask: ({ card }: { card: Json }) => {
            onAsk?.(card);
            return Promise.resolve({ answer, settle });
          },
        },
      },
    };
  };
  const judge = PROPOSAL_WRITE_HANDLERS["proposal.judge"];
  const decide = PROPOSAL_WRITE_HANDLERS["proposal.decide"];
  const go = PROPOSAL_WRITE_HANDLERS["proposal.go"];
  const params = {
    name: "tail-widths",
    round: 2,
    conjecture: "C2",
    judgement: "failed",
    words: "The 1.4 sigma step is real, it fails.",
  };

  test("the card shows the lines to be written and the words the caller gave; approved: written, and settled with the result", async () => {
    const before = readFileSync(RECORD2(), "utf8");
    let shown: Json = null;
    const { runtime: rt, settle } = runtime("approved", (card) => {
      shown = card;
      // nothing is written while the card is up
      expect(readFileSync(RECORD2(), "utf8")).toBe(before);
    });
    const out = (await judge(rt as never, params as never, {} as never)) as Json;
    expect(out).toMatchObject({ ok: true, status: "written", target: "C2" });
    expect(shown.action).toBe("proposal_judge");
    expect(shown.changes.map((c: Json) => c.after)).toEqual(out.changes.map((c: Json) => c.after));
    expect(shown.words).toBe(params.words);
    expect(shown.claim).toContain("monotonic");
    expect(shown.criterion).toContain("non-monotonic");
    expect(shown.result).toContain("refuting condition: met");
    expect(shown.object).toEqual({ kind: "proposal_record", id: "tail-widths/round-2:C2" });
    expect(settle).toHaveBeenCalledOnce();
    expect(readFileSync(RECORD2(), "utf8")).toContain("### C2 · failed");
    expect(upstream("check", RECORD2()).status).toBe(0);
  });

  test("denied and withdrawn: zero writes", async () => {
    const before = readFileSync(RECORD2(), "utf8");
    for (const answer of ["denied", "withdrawn"] as const) {
      const out = (await judge(
        runtime(answer).runtime as never,
        params as never,
        {} as never
      )) as Json;
      expect(out.ok).toBe(false);
      expect(out.detail).toContain("nothing was written");
    }
    expect(readFileSync(RECORD2(), "utf8")).toBe(before);
    expect(readdirSync(dirname(RECORD2())).filter((n) => n.startsWith("."))).toEqual([]);
  });

  test("the record changed between the card and the click: nothing is written", async () => {
    const { runtime: rt } = runtime("approved", () => {
      writeFileSync(RECORD2(), `${readFileSync(RECORD2(), "utf8")}- 2026-11-30 · agent line\n`);
    });
    const out = (await judge(rt as never, params as never, {} as never)) as Json;
    expect(out).toMatchObject({ ok: false, status: "changed" });
    expect(readFileSync(RECORD2(), "utf8")).not.toContain("### C2 · failed");
  });

  test("no workbench: workbench_required and nothing is written, no card asked", async () => {
    const before = readFileSync(RECORD2(), "utf8");
    const sci = createSciScriptRunner({
      researchSkillsDir: REPO_SCI_SKILLS,
      projectRoot: root,
      dataDir,
    });
    const rt = {
      research: { projectRoot: root, dataDir, researchSkillsDir: REPO_SCI_SKILLS, sci },
    };
    for (const [h, p] of [
      [judge, params],
      [
        decide,
        {
          name: "tail-widths",
          round: 2,
          verification: "V1",
          field: "for_user.1",
          item: "which treatment is the control",
          decision: "T1",
        },
      ],
      [go, { name: "tail-widths", round: 2, verification: "V1" }],
    ] as const) {
      const out = (await (h as Json)(rt as never, p as never, {} as never)) as Json;
      expect(out).toMatchObject({ ok: false, status: "workbench_required" });
    }
    expect(readFileSync(RECORD2(), "utf8")).toBe(before);
  });

  test("decide and go: the card lists what the line does; the go card lists what still waits", async () => {
    let decideCard: Json = null;
    const d = (await decide(
      runtime("approved", (c) => (decideCard = c)).runtime as never,
      {
        name: "tail-widths",
        round: 2,
        verification: "V1",
        field: "for_user.0",
        item: "whether to keep the shift after removal or drop it",
        decision: "keep it",
        words: "Keep.",
      } as never,
      {} as never
    )) as Json;
    expect(d.ok).toBe(true);
    expect(decideCard.action).toBe("proposal_decide");
    // the item has its own open line in the record (the agent's `<item> → open`): the decision replaces that line in place
    expect(decideCard.changes[0].before).toBe(
      "- whether to keep the shift after removal or drop it → open"
    );
    let goCard: Json = null;
    const g = (await go(
      runtime("approved", (c) => (goCard = c)).runtime as never,
      { name: "tail-widths", round: 2, verification: "V1", words: "Go." } as never,
      {} as never
    )) as Json;
    expect(g.ok).toBe(true);
    expect(goCard.action).toBe("proposal_go");
    expect(goCard.undecided.map((u: Json) => u.text)).toContain(
      "✗ a storage allocation for 30 runs → open"
    );
    expect(upstream("check", RECORD2()).status).toBe(0);
  });

  test("a read-only round is refused before any card is asked", async () => {
    const ask = vi.fn();
    const sci = createSciScriptRunner({
      researchSkillsDir: REPO_SCI_SKILLS,
      projectRoot: root,
      dataDir,
    });
    const out = (await judge(
      {
        research: { projectRoot: root, dataDir, researchSkillsDir: REPO_SCI_SKILLS, sci },
        confirm: { ask },
      } as never,
      { name: "tail-widths", round: 1, conjecture: "C1", judgement: "failed", words: "x" } as never,
      {} as never
    )) as Json;
    expect(out).toMatchObject({ ok: false, status: "read_only" });
    expect(ask).not.toHaveBeenCalled();
  });
});
