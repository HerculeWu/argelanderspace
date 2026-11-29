/**
 * The read-only routes of proposals and progress records (sci-skills-alignment ticket 12): the list, a round, the bundled
 * scripts' findings, and opening a file a pointer names. A synthetic Project (`research-fixture.ts`) in the formats the
 * pinned scripts check; the round files are validated with the bundled `proposal.schema.json`; the structure this build reads
 * out of a record is held to upstream's own `parseRecord`; a copy of the bundled skills that is not the pinned one makes
 * every round `unchecked`.
 */
import { copyFileSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  ProposalListResultSchema,
  ResearchFileResultSchema,
  RoundChecksResultSchema,
  RoundReadResultSchema,
} from "@argelanderspace/contracts";
import { libraryPaths, parseProgressRecord } from "@argelanderspace/core";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { statusDirFor } from "../src/deps.js";
import { JobRunner } from "../src/jobs.js";
import { toCheckRun } from "../src/research-routes.js";
import { plantFifo, stopFifoHelpers } from "./fifo-fixture.js";
import { makeDataDir, stubPipelines, stubSources } from "./helpers.js";
import { SAMPLE, writeSampleProject } from "./research-fixture.js";
import { copyOfSciSkills, editCopy, REPO_SCI_SKILLS } from "./sci-fixture.js";

let dataDir: string;
let root: string;
let app: Hono;
const build = (researchSkillsDir: string | null = REPO_SCI_SKILLS) =>
  createApp({
    paths: libraryPaths(dataDir),
    statusDir: statusDirFor(dataDir),
    makeSources: () => stubSources(),
    pipelines: stubPipelines(),
    runner: new JobRunner({ dir: join(dataDir, "jobs") }),
    broadcast: () => {},
    projectRoot: root,
    researchSkillsDir: researchSkillsDir ?? undefined,
  });

beforeEach(() => {
  dataDir = makeDataDir();
  root = dirname(dataDir);
  // makeDataDir puts the data directory inside a tmp folder: the Project folder is that folder
  writeSampleProject(root, { broken: true, dataDirName: "data" });
  app = build();
});
afterEach(() => {
  stopFifoHelpers();
  rmSync(root, { recursive: true, force: true });
});

// biome-ignore lint/suspicious/noExplicitAny: the answers are read field by field and then checked against the contract's schemas
type Json = any;

const get = async (path: string) => {
  const res = await app.request(path);
  return {
    status: res.status,
    cache: res.headers.get("cache-control"),
    body: (await res.json()) as Json,
  };
};

describe("GET /api/research/proposals", () => {
  test("lists every proposal with the standing of its highest round; the answer fits the contract", async () => {
    const { status, cache, body } = await get("/api/research/proposals");
    expect(status).toBe(200);
    expect(cache).toBe("no-store");
    expect(ProposalListResultSchema.safeParse(body).success).toBe(true);
    const by = Object.fromEntries(body.proposals.map((p: Json) => [p.name, p]));
    expect(Object.keys(by).sort()).toEqual([
      "bad-record",
      "canvas",
      "defects",
      "future",
      "not-json",
      "not-yet",
      "schema-bad",
      "tail-widths",
    ]);
    expect(by["tail-widths"]).toMatchObject({
      latest: 2,
      standing: { state: "judged", judged: 0, total: 5 },
      // V1's two open lines, its for_user item and Need that no line of the record repeats, its go, V3's Need, then C1 and C2;
      // "which treatment is the control" is listed too, with the signed line that may have decided it, and counted apart
      waiting: 8,
      maybeDecided: 1,
      table: { state: "present" },
    });
    expect(by["not-yet"]).toMatchObject({ standing: { state: "no_record" } });
    expect(by.future.rounds[0].proposal).toBe("unknown_version");
    expect(by["schema-bad"].rounds[0].proposal).toBe("schema_invalid");
    expect(by["not-json"].rounds[0].proposal).toBe("not_json");
    expect(by["bad-record"].rounds[0]).toMatchObject({ proposal: "present", record: "bad_format" });
    expect(by.canvas.rounds[0].proposal).toBe("canvas_only");
  });

  test("a project without proposals/ answers absent, not an error", async () => {
    rmSync(join(root, "proposals"), { recursive: true });
    const { body } = await get("/api/research/proposals");
    expect(body).toMatchObject({ ok: true, folder: { state: "absent" }, proposals: [] });
  });

  test("without a bundled copy to validate with, no round is trusted: unchecked, never silently accepted", async () => {
    app = build(null);
    const { body } = await get("/api/research/proposals");
    const tail = body.proposals.find((p: Json) => p.name === "tail-widths");
    expect(tail.rounds.map((r: Json) => r.proposal)).toEqual(["present", "unchecked"]);
    expect(tail.standing).toEqual({ state: "unknown" });
  });

  test("a bundled copy that is not the pinned one does the same", async () => {
    const copy = copyOfSciSkills();
    try {
      editCopy(copy, "skills/research-proposal/schema/proposal.schema.json", "{}", {
        keepRecord: true,
      });
      app = build(copy);
      const { body } = await get("/api/research/proposals");
      const tail = body.proposals.find((p: Json) => p.name === "tail-widths");
      expect(tail.rounds[1].proposal).toBe("unchecked");
    } finally {
      rmSync(dirname(copy), { recursive: true, force: true });
    }
  });
});

describe("GET /api/research/proposals/:name/rounds/:n", () => {
  test("a round: the proposal, the record, what waits in upstream's order, the table", async () => {
    const { status, body } = await get("/api/research/proposals/tail-widths/rounds/2");
    expect(status).toBe(200);
    expect(RoundReadResultSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ name: "tail-widths", round: 2, latest: 2 });
    expect(body.proposal.value.cards.map((c: Json) => c.id)).toEqual(
      SAMPLE.ROUND_2.cards.map((c) => c.id)
    );
    expect(body.record.value.conjectures.map((c: Json) => [c.id, c.status])).toEqual([
      ["C1", "result in"],
      ["C2", "result in"],
      ["C3", "open"],
      ["C4", "open"],
      ["C5", "open"],
    ]);
    expect(body.waiting).toMatchObject([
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
        text: "whether to keep the shift after removal or drop it → open",
      },
      {
        type: "decision",
        verification: "V1",
        source: "for_user",
        text: "whether to keep the shift after removal or drop it",
      },
      {
        type: "decision",
        verification: "V1",
        source: "for_user",
        text: "which treatment is the control",
        maybeDecided: 'which treatment is the control — user, 2026-11-21: "T1 is the control."',
      },
      {
        type: "decision",
        verification: "V1",
        source: "need",
        text: "a storage allocation for 30 runs",
      },
      { type: "go", group: 1, verification: "V1" },
      {
        type: "decision",
        group: 1,
        verification: "V3",
        text: "the V2 profile",
        source: "need",
        waitingOn: ["V2"],
      },
      { type: "judgement", group: 2, conjecture: "C1" },
      { type: "judgement", group: 3, conjecture: "C2" },
    ]);
    expect(body.table.state).toBe("present");
  });

  test("library cards are resolved at read time: found, a dangling card named as such, unresolved without a library.json", async () => {
    const { body } = await get("/api/research/proposals/defects/rounds/1");
    expect(body.library).toEqual({
      state: "ok",
      cards: { "Delta2024:gone": "missing_paper", "Alpha2020:A_setup": "found" },
    });
    writeFileSync(
      join(root, "data/argument-library/library.json"),
      JSON.stringify({
        version: 1,
        papers: [{ key: "Delta2024" }],
        arguments: [],
        figures: [],
        edges: [],
      })
    );
    const again = await get("/api/research/proposals/defects/rounds/1");
    expect(again.body.library.cards).toEqual({
      "Delta2024:gone": "missing_card",
      "Alpha2020:A_setup": "missing_paper",
    });
    rmSync(join(root, "data/argument-library/library.json"));
    const none = await get("/api/research/proposals/defects/rounds/1");
    expect(none.body.library).toEqual({ state: "absent", cards: {} });
    writeFileSync(join(root, "data/argument-library/library.json"), "{ nope");
    const bad = await get("/api/research/proposals/defects/rounds/1");
    expect(bad.body.library).toMatchObject({ state: "problem", problem: { kind: "not_json" } });
  });

  test("an earlier round is readable and has nothing waiting; a handed-over round is handed over", async () => {
    const { body } = await get("/api/research/proposals/tail-widths/rounds/1");
    expect(body.latest).toBe(2);
    expect(body.waiting).toEqual([]);
    expect(body.record.value.handedOver).toBe(true);
  });

  test("a broken file is reported by category with the checker's messages and its content is not returned", async () => {
    const schema = await get("/api/research/proposals/schema-bad/rounds/1");
    expect(schema.body.proposal).toMatchObject({
      state: "problem",
      problem: { kind: "schema_invalid" },
    });
    expect(schema.body.proposal.problem.messages.length).toBeGreaterThan(0);
    expect(schema.body.proposal.value).toBeUndefined();
    const record = await get("/api/research/proposals/bad-record/rounds/1");
    expect(record.body.proposal.state).toBe("ok");
    expect(record.body.record).toMatchObject({ state: "problem", problem: { kind: "bad_format" } });
    expect(record.body.record.problem.messages.join("\n")).toContain('status "started"');
    const future = await get("/api/research/proposals/future/rounds/1");
    expect(future.body.proposal.problem.kind).toBe("unknown_version");
  });

  test("bad names are 400, a missing proposal or round is 404", async () => {
    expect((await get("/api/research/proposals/..%2Fx/rounds/1")).status).toBe(400);
    expect((await get("/api/research/proposals/tail-widths/rounds/abc")).status).toBe(400);
    expect((await get("/api/research/proposals/nope/rounds/1")).status).toBe(404);
    expect((await get("/api/research/proposals/tail-widths/rounds/9")).status).toBe(404);
  });

  test("nothing under proposals/ is written by any read", async () => {
    const before = JSON.stringify(
      (await get("/api/research/proposals")).body.proposals.map((p: Json) => p.rounds)
    );
    const { statSync } = await import("node:fs");
    const stamp = () => statSync(join(root, "proposals/tail-widths/round-2.progress.md")).mtimeMs;
    const mtime = stamp();
    await get("/api/research/proposals/tail-widths/rounds/2");
    await get("/api/research/proposals/tail-widths/rounds/2/checks");
    expect(stamp()).toBe(mtime);
    expect(
      JSON.stringify(
        (await get("/api/research/proposals")).body.proposals.map((p: Json) => p.rounds)
      )
    ).toBe(before);
  });
});

describe("the record structure agrees with upstream's own parser", () => {
  test("every card of the sample records has the same id and status as progress.mjs's parseRecord", async () => {
    const upstream = await import(
      pathToFileURL(join(REPO_SCI_SKILLS, "skills/implement-proposal/scripts/progress.mjs")).href
    );
    for (const text of [SAMPLE.RECORD_1, SAMPLE.RECORD_2]) {
      const theirs = upstream
        .parseRecord(text)
        .cards.map((c: Json) => `${c.id}:${c.status}`)
        .sort();
      const parsed = parseProgressRecord(text);
      if (!parsed.ok) throw new Error(parsed.messages.join("; "));
      const mine = [...parsed.record.verifications, ...parsed.record.conjectures]
        .map((c) => `${c.id}:${c.status}`)
        .sort();
      expect(mine).toEqual(theirs);
    }
  });

  test("the status words are upstream's lists", async () => {
    const upstream = await import(
      pathToFileURL(join(REPO_SCI_SKILLS, "skills/implement-proposal/scripts/progress.mjs")).href
    );
    const { VERIFICATION_STATUSES, CONJECTURE_STATUSES } = await import(
      "@argelanderspace/contracts"
    );
    expect([...VERIFICATION_STATUSES]).toEqual(upstream.V_STATUSES);
    expect([...CONJECTURE_STATUSES]).toEqual(upstream.C_STATUSES);
  });
});

describe("GET /api/research/proposals/:name/rounds/:n/checks", () => {
  test("runs the bundled scripts: ok where the files agree", async () => {
    const { status, body } = await get("/api/research/proposals/tail-widths/rounds/2/checks");
    expect(status).toBe(200);
    expect(RoundChecksResultSchema.safeParse(body).success).toBe(true);
    expect(body.proposal).toMatchObject({ state: "ok" });
    // the warning stays a warning: it does not fail the check
    expect(body.proposal.warnings).toEqual([]);
    expect(body.record).toMatchObject({ state: "ok" });
    expect(body.align).toMatchObject({ state: "ok", lines: ["aligned"] });
  });

  test("shows the findings of the script itself (the dangling card, the missing Verification, the warning), no path of the Project", async () => {
    const { body } = await get("/api/research/proposals/defects/rounds/1/checks");
    expect(body.proposal.state).toBe("findings");
    const text = body.proposal.lines.join("\n");
    expect(text).toContain('card "Delta2024:gone": no such card in the library');
    expect(text).toContain('card "C1": no Verification grounds this Conjecture');
    expect(text).not.toContain(root);
    expect(body.record).toMatchObject({ state: "not_run", reason: "there is no progress record" });
    expect(body.align.state).toBe("not_run");
  });

  test("a record the script rejects is findings; a record changed since a fingerprint is align's findings", async () => {
    const bad = await get("/api/research/proposals/bad-record/rounds/1/checks");
    expect(bad.body.record.state).toBe("findings");
    expect(bad.body.record.lines.join("\n")).toContain('status "started"');
    writeFileSync(
      join(root, "proposals/tail-widths/round-2.progress.md"),
      SAMPLE.RECORD_2.replace("T1 and T2 done; T3 running", "T3 running").replace(
        /sha256:[0-9a-f]{8} \(at result in, 2026-11-25\)/,
        "sha256:00000000 (at result in, 2026-11-25)"
      )
    );
    const changed = await get("/api/research/proposals/tail-widths/rounds/2/checks");
    expect(changed.body.align.state).toBe("findings");
    expect(changed.body.align.lines.join("\n")).toContain("changed: C1");
  });

  test("with no library.json the proposal check says it was not run, and why: never a pass", async () => {
    rmSync(join(root, "data/argument-library/library.json"));
    const { body } = await get("/api/research/proposals/tail-widths/rounds/2/checks");
    expect(body.proposal.state).toBe("not_run");
    expect(body.proposal.reason).toContain("library.json");
    expect(body.record.state).toBe("ok");
  });

  test("without a bundled copy no script is run: not_run for each, with the reason", async () => {
    app = build(null);
    const { body } = await get("/api/research/proposals/tail-widths/rounds/2/checks");
    for (const run of [body.proposal, body.record, body.align]) {
      expect(run.state).toBe("not_run");
      expect(run.reason).toContain("cannot run the research skills");
    }
  });
});

describe("the checks say what is really the matter", () => {
  const checks = (name: string, n = 1) => get(`/api/research/proposals/${name}/rounds/${n}/checks`);

  test("a round file with a leading zero (upstream accepts round-01.json) is checked, not reported as absent", async () => {
    mkdirSync(join(root, "proposals/zero"), { recursive: true });
    copyFileSync(
      join(root, "proposals/tail-widths/round-2.json"),
      join(root, "proposals/zero/round-01.json")
    );
    copyFileSync(
      join(root, "proposals/tail-widths/round-2.progress.md"),
      join(root, "proposals/zero/round-01.progress.md")
    );
    const { body } = await checks("zero");
    expect(body.proposal.state).toBe("ok");
    expect(body.record.state).toBe("ok");
    expect(body.align.state).toBe("ok");
  });

  test("library.json that is a link, a pipe or unreadable is not 'build the argument library first'", async () => {
    const library = join(root, "data/argument-library/library.json");
    const real = join(root, "data/argument-library/library.real");
    copyFileSync(library, real);
    rmSync(library);
    symlinkSync(real, library);
    const link = await checks("tail-widths", 2);
    expect(link.body.proposal.state).toBe("not_run");
    expect(link.body.proposal.reason).toContain("symbolic link");
    expect(link.body.proposal.reason).not.toContain("build the argument library");
    rmSync(library);
    plantFifo(library, "{}");
    const pipe = await checks("tail-widths", 2);
    expect(pipe.body.proposal.reason).toContain("not a regular file");
    expect(pipe.body.proposal.reason).not.toContain("build the argument library");
    rmSync(library);
    const none = await checks("tail-widths", 2);
    expect(none.body.proposal.reason).toContain("build the argument library");
  });

  test("a round file that is a symbolic link is said to be one, and a missing record is said to be missing", async () => {
    const round = join(root, "proposals/tail-widths/round-2.json");
    const real = join(root, "proposals/tail-widths/round-2.real");
    copyFileSync(round, real);
    rmSync(round);
    symlinkSync(real, round);
    const { body } = await checks("tail-widths", 2);
    expect(body.proposal.reason).toContain("symbolic link");
    expect(body.align.reason).toContain("symbolic link");
    expect(body.record.state).toBe("ok");
  });

  test("a script that ends non-zero with no error: line crashed; it did not find problems in the file", () => {
    const base = {
      ok: false as const,
      timedOut: false,
      stdoutTruncated: false,
      stderrTruncated: false,
    };
    expect(
      toCheckRun(
        {
          ...base,
          status: "failed",
          exitCode: 1,
          stdout: "",
          stderr: "TypeError: x is not a function\n    at run (progress.mjs:9)",
        },
        []
      )
    ).toMatchObject({ state: "failed", reason: expect.stringContaining("exit code 1") });
    expect(
      toCheckRun(
        { ...base, status: "failed", exitCode: 2, stdout: "", stderr: "usage: progress.mjs …" },
        []
      )
    ).toMatchObject({ state: "failed" });
    expect(
      toCheckRun(
        {
          ...base,
          status: "failed",
          exitCode: 1,
          stdout: "",
          stderr: "error: /p/x: first line is not …",
        },
        []
      )
    ).toMatchObject({ state: "findings" });
  });

  test("no path of the Project is in the lines when the Project folder is entered through a symbolic link", async () => {
    const alias = join(dirname(root), `alias-${Date.now()}`);
    symlinkSync(root, alias);
    try {
      app = createApp({
        paths: libraryPaths(dataDir),
        statusDir: statusDirFor(dataDir),
        makeSources: () => stubSources(),
        pipelines: stubPipelines(),
        runner: new JobRunner({ dir: join(dataDir, "jobs") }),
        broadcast: () => {},
        projectRoot: alias,
        researchSkillsDir: REPO_SCI_SKILLS,
      });
      const { body } = await checks("defects");
      expect(body.proposal.state).toBe("findings");
      const text = JSON.stringify(body);
      expect(text).not.toContain(root);
      expect(text).not.toContain(alias);
      expect(body.proposal.lines.join("\n")).toContain("proposals/defects/round-1.json");
    } finally {
      rmSync(alias, { force: true });
    }
  });

  test("a round that cannot be checked says WHY: no bundled copy, a copy that is not the pinned one", async () => {
    app = build(null);
    const none = await get("/api/research/proposals/tail-widths/rounds/2");
    expect(none.body.proposal.problem.kind).toBe("unchecked");
    expect(none.body.proposal.problem.messages.join(" ")).toContain("no bundled copy");
    const copy = copyOfSciSkills();
    try {
      editCopy(copy, "skills/research-proposal/schema/proposal.schema.json", "{}", {
        keepRecord: true,
      });
      app = build(copy);
      const edited = await get("/api/research/proposals/tail-widths/rounds/2");
      expect(edited.body.proposal.problem.messages.join(" ")).toContain("not the pinned copy");
    } finally {
      rmSync(dirname(copy), { recursive: true, force: true });
    }
  });
});

describe("GET /api/research/file", () => {
  const enc = encodeURIComponent;
  const file = (path: string, round: string | null = "tail-widths/2") =>
    get(
      `/api/research/file?path=${enc(path)}${
        round ? `&proposal=${enc(round.split("/")[0] as string)}&round=${round.split("/")[1]}` : ""
      }`
    );
  /** A proposal whose record points at the given paths (as Log lines), to see what a pointer can and cannot reach. */
  const pointingAt = (...paths: string[]) => {
    mkdirSync(join(root, "proposals/leak"), { recursive: true });
    writeFileSync(
      join(root, "proposals/leak/round-1.json"),
      JSON.stringify({ ...SAMPLE.ROUND_1, name: "leak" })
    );
    writeFileSync(
      join(root, "proposals/leak/round-1.progress.md"),
      SAMPLE.RECORD_1.replace("# Progress · tail-widths", "# Progress · leak").replace(
        "**Results**\n",
        `**Results**\n- see ${paths.map((p) => `\`${p}\``).join(" and ")}.\n`
      )
    );
  };

  test("opens a file inside proposals/, and a file the round's pointers name, and says why it will not open anything else", async () => {
    const ok = await file("analysis/out/v2_profile_t1.csv");
    expect(ok.status).toBe(200);
    expect(ResearchFileResultSchema.safeParse(ok.body).success).toBe(true);
    expect(ok.body.text).toContain("bin_kpc");
    const table = await file("proposals/tail-widths/table.md", null);
    expect(table.body.text).toContain("# Papers opened");
    expect((await file("proposals/tail-widths/nope.txt", null)).status).toBe(404);
    expect((await file("..%2Fetc%2Fpasswd".replace("%2F", "/"), null)).body.status).toBe(
      "outside_project"
    );
    expect((await file("/etc/passwd", null)).body.status).toBe("outside_project");
    symlinkSync("/etc/hostname", join(root, "proposals/tail-widths/link.txt"));
    const link = await file("proposals/tail-widths/link.txt", null);
    expect(link.status).toBe(403);
    expect(link.body).toMatchObject({ ok: false, problem: { kind: "symbolic_link" } });
    mkdirSync(join(root, "proposals/tail-widths/d"), { recursive: true });
    expect((await file("proposals/tail-widths/d", null)).body).toMatchObject({
      ok: false,
      problem: { kind: "not_regular_file" },
    });
  });

  test("a path written in the Log, a card's text, design or the user's words is shown as text and is not opened", async () => {
    mkdirSync(join(root, "proposals/leak"), { recursive: true });
    writeFileSync(
      join(root, "proposals/leak/round-1.json"),
      JSON.stringify({
        ...SAMPLE.ROUND_1,
        name: "leak",
        goal: { ...SAMPLE.ROUND_1.goal, question: "see `notes-in-goal.md`" },
      })
    );
    writeFileSync(
      join(root, "proposals/leak/round-1.progress.md"),
      SAMPLE.RECORD_1.replace("# Progress · tail-widths", "# Progress · leak")
        .replace("**Results**\n", "**Results**\n- `analysis/out/v2_profile_t1.csv`\n")
        .replace("## Log\n", "## Log\n\n- 2026-11-02 · looked at `in-log.md`.\n")
        .replace('"C1 holds, the setup is sound."', '"C1 holds, `in-user.md`"')
    );
    for (const name of ["in-log.md", "in-user.md", "notes-in-goal.md"])
      writeFileSync(join(root, name), "x");
    expect((await file("analysis/out/v2_profile_t1.csv", "leak/1")).status).toBe(200);
    for (const name of ["in-log.md", "in-user.md", "notes-in-goal.md"])
      expect((await file(name, "leak/1")).status).toBe(403);
  });

  test("a Project file no pointer of the named round names is refused: .env, .git, .scratch, any dot name, any other file", async () => {
    for (const [path, content] of [
      [".env", "TOKEN=1"],
      [".git/config", "[core]"],
      [".scratch/notes.md", "private"],
      ["other.txt", "not named"],
    ] as const) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
      for (const round of [null, "tail-widths/2"]) {
        const res = await file(path, round);
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ ok: false, status: "not_allowed" });
        expect(JSON.stringify(res.body)).not.toContain(content);
      }
    }
    // the pointer files of ANOTHER round do not open from this one
    expect((await file("analysis/out/v1_widths.csv", "tail-widths/2")).status).toBe(403);
  });

  test("the data directory is never opened, even when a pointer names it", async () => {
    pointingAt("data/argument-library/library.json", "data/workbench.json", "data/x.json");
    writeFileSync(join(root, "data/workbench.json"), '{"token":"secret"}');
    for (const path of ["data/argument-library/library.json", "data/workbench.json"]) {
      const res = await file(path, "leak/1");
      expect(res.status).toBe(403);
      expect(res.body.status).toBe("outside_project");
      expect(JSON.stringify(res.body)).not.toContain("secret");
    }
  });

  test("a data directory entered through a symbolic link alias is still not opened", async () => {
    const alias = join(root, "alias-to-data");
    symlinkSync(join(root, "data"), alias);
    writeFileSync(join(root, "data/workbench.json"), '{"token":"secret"}');
    // the workbench is started with the alias; the pointers name the file by its real folder name, and by the alias
    app = createApp({
      paths: libraryPaths(alias),
      statusDir: statusDirFor(dataDir),
      makeSources: () => stubSources(),
      pipelines: stubPipelines(),
      runner: new JobRunner({ dir: join(dataDir, "jobs") }),
      broadcast: () => {},
      projectRoot: root,
      researchSkillsDir: REPO_SCI_SKILLS,
    });
    pointingAt("data/workbench.json", "alias-to-data/workbench.json");
    for (const path of ["data/workbench.json", "alias-to-data/workbench.json"]) {
      const res = await file(path, "leak/1");
      expect(res.body.text).toBeUndefined();
      expect([403]).toContain(res.status);
    }
  });
});
