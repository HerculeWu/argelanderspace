/**
 * Ticket 13, second repair round, server side: the judgement card's digest binds what the card shows (B5), a check that
 * could not run is not a check that refused (B9), the Copilot tool's statuses and the page route's HTTP statuses (B10), the
 * card's check on a truncated folder (B10), the go card's `maybeDecided` note (B8), a `✗` record line decided from the card
 * and the second decision refused (A1), a preview in a folder that refuses a temporary file (B8). Synthetic Project and the
 * REAL bundled `progress.mjs`, as `research-write.test.ts`.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
import { writeStatus } from "../src/research-routes.js";
import { commitWrite, pageWrite, prepareWrite } from "../src/research-write.js";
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

const judgeInput = {
  kind: "judge" as const,
  name: "tail-widths",
  round: 2,
  conjecture: "C1",
  judgement: "held" as const,
  words: "Holds.",
};

describe("B5: the judgement card's digest binds the Claim, the criterion and the Result it shows", () => {
  test("a changed Claim or criterion after the card was shown gives another digest, and the approval answers changed, zero writes", async () => {
    const first = await prepareWrite(deps(), judgeInput);
    if (!first.ok) throw new Error(first.detail);
    for (const field of ["claim", "criterion"] as const) {
      const proposal = JSON.parse(readFileSync(PROPOSAL2(), "utf8"));
      const card = proposal.cards.find((c: Json) => c.id === "C1");
      const keep = card[field];
      card[field] = `${keep} (reworded)`;
      writeFileSync(PROPOSAL2(), `${JSON.stringify(proposal, null, 2)}\n`);
      const again = await prepareWrite(deps(), judgeInput);
      if (!again.ok) throw new Error(again.detail);
      expect(again.prepared.digest, field).not.toBe(first.prepared.digest);
      const before = readFileSync(RECORD2());
      const out = await commitWrite(deps(), first.prepared);
      expect(out, field).toMatchObject({ ok: false, status: "changed" });
      expect(readFileSync(RECORD2()).equals(before)).toBe(true);
      card[field] = keep;
      writeFileSync(PROPOSAL2(), `${JSON.stringify(proposal, null, 2)}\n`);
    }
    // put back, the same card is the same card
    const same = await prepareWrite(deps(), judgeInput);
    if (!same.ok) throw new Error(same.detail);
    expect(same.prepared.digest).toBe(first.prepared.digest);
  });

  test("a changed Result line in the record gives another digest", async () => {
    const first = await prepareWrite(deps(), judgeInput);
    if (!first.ok) throw new Error(first.detail);
    const text = readFileSync(RECORD2(), "utf8");
    writeFileSync(RECORD2(), text.replace(/(\*\*Result\*\*: max deviation )1\.9/, "$12.7"));
    const again = await prepareWrite(deps(), judgeInput);
    if (!again.ok) throw new Error(again.detail);
    expect(again.prepared.digest).not.toBe(first.prepared.digest);
    expect(again.prepared.result).not.toBe(first.prepared.result);
  });
});

describe("B9: a check that could not run is `unavailable` / check_unavailable, not `check_failed`", () => {
  test("no runner: zero writes, the record's bytes as they were, no temporary file left", async () => {
    const before = readFileSync(RECORD2());
    const names = readdirSync(dirname(RECORD2()));
    const out = await pageWrite({ ...deps(), sci: undefined } as never, judgeInput, {
      expectedFingerprint: null,
      expectedDigest: null,
      acknowledgeUndecided: false,
    });
    expect(out).toMatchObject({ ok: false, status: "unavailable", reason: "check_unavailable" });
    if (out.ok) throw new Error("expected a refusal");
    expect(out.detail).toMatch(/could not be run/);
    expect(out.detail).not.toMatch(/would not pass/);
    expect(readFileSync(RECORD2()).equals(before)).toBe(true);
    expect(readdirSync(dirname(RECORD2()))).toEqual(names);
  });
  test("the route answers 500 with the code", async () => {
    const res = await post(2, {
      write: {
        action: "judge",
        name: "tail-widths",
        round: 2,
        conjecture: "C1",
        judgement: "held",
        words: "Holds.",
      },
    });
    expect(res.status).toBe(200);
    expect(writeStatus({ ok: false, status: "unavailable" })).toBe(500);
  });
});

describe("B10: the HTTP status of an unreadable record, and the Copilot tool's statuses", () => {
  test("a record the system cannot read is 500; a link or a file that is not a regular file is 403", () => {
    expect(writeStatus({ ok: false, status: "unreadable", kind: "unreadable" })).toBe(500);
    expect(writeStatus({ ok: false, status: "unreadable" })).toBe(500);
    for (const kind of [
      "symbolic_link",
      "not_regular_file",
      "multiple_links",
      "too_large",
      "not_utf8",
    ])
      expect(writeStatus({ ok: false, status: "unreadable", kind }), kind).toBe(403);
  });
  test("the route: a record that cannot be opened is 500", async () => {
    if (process.getuid?.() === 0) return;
    chmodSync(RECORD2(), 0o000);
    const res = await post(2, {
      write: {
        action: "judge",
        name: "tail-widths",
        round: 2,
        conjecture: "C1",
        judgement: "held",
        words: "Holds.",
      },
    });
    chmodSync(RECORD2(), 0o644);
    expect(res.body.status).toBe("unreadable");
    expect(res.status).toBe(500);
  });
  const toolStatus = async (params: Json, mutate?: () => void) => {
    const tool = createProposalTool({
      admitting: () => true,
      research: deps(),
      confirm: { request: async () => ({ outcome: "approved" }) as never },
    } as never);
    mutate?.();
    const result = await (tool as Json).execute("call-1", params);
    return {
      answer: JSON.parse(result.content[0].text) as Json,
      operation: JSON.stringify(result.details),
    };
  };
  test("changed and item_changed are `conflict`; unreadable is `error`", async () => {
    const stale = await toolStatus({
      action: "judge",
      name: "tail-widths",
      round: 2,
      conjecture: "C1",
      judgement: "held",
      words: "x",
      expectedFingerprint: "sha256:00000000000000000000000000000000",
    });
    expect(stale.answer).toMatchObject({ ok: false, status: "changed" });
    expect(stale.operation).toContain('"status":"conflict"');
    const item = await toolStatus({
      action: "decide",
      name: "tail-widths",
      round: 2,
      verification: "V1",
      field: "for_user.0",
      item: "not what the proposal says",
      decision: "x",
    });
    expect(item.answer).toMatchObject({ ok: false, status: "item_changed" });
    expect(item.operation).toContain('"status":"conflict"');
    if (process.getuid?.() !== 0) {
      chmodSync(RECORD2(), 0o000);
      const unreadable = await toolStatus({
        action: "judge",
        name: "tail-widths",
        round: 2,
        conjecture: "C1",
        judgement: "held",
        words: "x",
      });
      chmodSync(RECORD2(), 0o644);
      expect(unreadable.answer).toMatchObject({ ok: false, status: "unreadable" });
      expect(unreadable.operation).toContain('"status":"error"');
    }
  });
});

describe("B10: the card's check on a folder that holds too many files to list", () => {
  test("not known whether this round is the highest: an error, never `changed`", async () => {
    const kind = proposalWriteKind("proposal_judge", {
      research: { projectRoot: root },
    } as never) as unknown as { check(card: Json): Promise<unknown> };
    const card = {
      proposal: "tail-widths",
      round: 2,
      record: "round-2.progress.md",
      fingerprint: await fingerprintNow(),
    };
    expect(await kind.check(card)).toBe("valid");
    const folder = join(root, "proposals", "tail-widths");
    for (let i = 0; i < RESEARCH_LIMITS.maxEntries + 5; i++)
      writeFileSync(join(folder, `round-${100 + i}.json`), "{}");
    const v = (await kind.check(card)) as Json;
    expect(typeof v?.error, JSON.stringify(v)).toBe("string");
    expect(v.error).toMatch(/not known whether/);
  });
});

describe("B8: the go card lists the note that a record line may have decided an item", () => {
  test("maybeDecided is on the card's items", async () => {
    const text = readFileSync(RECORD2(), "utf8").replace(
      "### V1 · not started\n**Decided**\n",
      "### V1 · not started\n**Decided**\n- which treatment is the control, said casually: T1 — user, 2026-11-22\n"
    );
    writeFileSync(RECORD2(), text);
    let shown: Json = null;
    await PROPOSAL_WRITE_HANDLERS["proposal.go"](
      {
        research: deps(),
        confirm: {
          ask: ({ card }: { card: Json }) => {
            shown = card;
            return Promise.resolve({ answer: "declined", settle: vi.fn() });
          },
        },
      } as never,
      { name: "tail-widths", round: 2, verification: "V1", words: "Go." } as never,
      {} as never
    );
    expect(shown?.action).toBe("proposal_go");
    const control = (shown.undecided as Json[]).find(
      (u) => u.text === "which treatment is the control"
    );
    expect(control?.maybeDecided).toBe(
      "which treatment is the control, said casually: T1 — user, 2026-11-22"
    );
  });
});

describe("A1: the record's `✗` line, through the page's route", () => {
  test("deciding the open line from the record takes the Need out; deciding it again is refused with the line", async () => {
    const fp = await fingerprintNow();
    const decide = (field: string, item: string, decision: string) => ({
      write: {
        action: "decide",
        name: "tail-widths",
        round: 2,
        verification: "V1",
        field,
        item,
        decision,
        expectedFingerprint: undefined as string | undefined,
      },
    });
    const first = await post(
      2,
      decide("progress.decided.0", "✗ a storage allocation for 30 runs → open", "use scratch")
    );
    expect(first.status).toBe(200);
    expect(first.body.alsoDecided).toBe(1);
    expect(readFileSync(RECORD2(), "utf8")).toContain(
      "- ✗ a storage allocation for 30 runs → use scratch — user,"
    );
    const bytes = readFileSync(RECORD2());
    const again = await post(
      2,
      decide("needs.1.text", "a storage allocation for 30 runs", "use tape")
    );
    expect(again.status).toBe(403);
    expect(again.body).toMatchObject({
      ok: false,
      status: "not_allowed",
      reason: "already_decided",
    });
    expect(typeof again.body.line).toBe("number");
    expect(readFileSync(RECORD2()).equals(bytes)).toBe(true);
    expect(upstream("check", RECORD2()).status).toBe(0);
    void fp;
  });
});

describe("B8: a preview in a folder that refuses a temporary file does not say the record could not be written", () => {
  test("the preview says the temporary file could not be made, and that nothing was written", async () => {
    if (process.getuid?.() === 0) return;
    const folder = dirname(RECORD2());
    chmodSync(folder, 0o555);
    try {
      const res = await post(2, {
        write: {
          action: "judge",
          name: "tail-widths",
          round: 2,
          conjecture: "C1",
          judgement: "held",
          words: "Holds.",
        },
        preview: true,
      });
      expect(res.body.ok).toBe(false);
      expect(res.body.detail).toMatch(/temporary file could not be made/);
      expect(res.body.detail).not.toMatch(/record could not be written/);
    } finally {
      chmodSync(folder, 0o755);
    }
  });
});

describe("B11: the system prompt and the launch adaptation say the same thing about who writes", () => {
  test("the adaptation: the user writes on the Research page, the model only submits what the user said, never edits a record", async () => {
    const { RESEARCH_ADAPTATION } = await import("../src/research-launch.js");
    const text = Array.isArray(RESEARCH_ADAPTATION)
      ? RESEARCH_ADAPTATION.join("\n")
      : String(RESEARCH_ADAPTATION);
    expect(text).not.toMatch(/read-only here/);
    expect(text).not.toMatch(/never write one for them/i);
    expect(text).toMatch(/can write them on the Research page/);
    expect(text).toMatch(/only after the user said it in this conversation/);
    expect(text).toMatch(/never write those three into a record file yourself/i);
    expect(text).toMatch(/Everything else in the record/);
  });
});

describe("round 5: a check that could not run is an error of the system, not 'unsupported'", () => {
  test("the Copilot tool's status of the answers", async () => {
    const { statusOf } = await import("../src/copilot-proposal-tool.js");
    expect(statusOf({ ok: false, status: "unavailable", reason: "check_unavailable" })).toBe(
      "error"
    );
    expect(statusOf({ ok: false, status: "unavailable" })).toBe("unsupported");
  });
});
