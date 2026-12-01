/**
 * The HTTP side of the argument library (sci-skills-alignment ticket 08): `GET /api/argument-library` (the page's read,
 * the same answer as the operation), `GET /api/argument-library/references`, the change message a write of the link list
 * broadcasts, and the card kind's click-time check against the real files. Hono `app.request`, tmp Project.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  ArgumentLibraryReadResultSchema,
  type CopilotConfirmation,
} from "@argelanderspace/contracts";
import { libraryPaths } from "@argelanderspace/core";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { describeRemoval } from "../src/argument-library-operations.js";
import { createConfirmationKinds } from "../src/copilot-confirmations/index.js";
import { statusDirFor } from "../src/deps.js";
import { JobRunner } from "../src/jobs.js";
import {
  collectBroadcasts,
  KNOWN_WORK_ID,
  makeDataDir,
  stubPipelines,
  stubSources,
} from "./helpers.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

const TOKEN = "t".repeat(64);
let dataDir: string;
let app: Hono;
let messages: ReturnType<typeof collectBroadcasts>["messages"];

beforeEach(() => {
  dataDir = makeDataDir();
  const collector = collectBroadcasts();
  messages = collector.messages;
  app = createApp({
    paths: libraryPaths(dataDir),
    statusDir: statusDirFor(dataDir),
    makeSources: () => stubSources(),
    pipelines: stubPipelines(),
    runner: new JobRunner({ dir: join(dataDir, "jobs") }),
    broadcast: collector.broadcast,
    projectRoot: dirname(dataDir),
    researchSkillsDir: REPO_SCI_SKILLS,
    operations: { token: TOKEN },
  });
});
afterEach(() => rmSync(dirname(dataDir), { recursive: true, force: true }));

const run = (id: string, params: unknown) =>
  app.request("/api/operations/run", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ id, params }),
  });

describe("GET /api/argument-library", () => {
  test("an empty library reads as no link list, members none, nothing created; the answer fits the contract's schema", async () => {
    const res = await app.request("/api/argument-library");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(ArgumentLibraryReadResultSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      ok: true,
      linkList: { state: "absent", fingerprint: null },
      members: [],
      library: { state: "absent" },
    });
  });

  test("a member added through the operation route shows in the read, and the write is broadcast", async () => {
    const added = await run("argument_library.add_member", {
      workId: KNOWN_WORK_ID,
      expectedFingerprint: null,
    });
    expect(added.status).toBe(200);
    expect(await added.json()).toMatchObject({ ok: true, members: 1 });
    expect(messages.filter((m) => m.type === "argument-library.changed")).toEqual([
      expect.objectContaining({ parts: ["links"] }),
    ]);
    const body = (await (await app.request("/api/argument-library")).json()) as {
      members: unknown[];
    };
    expect(body.members).toEqual([
      expect.objectContaining({
        key: "huisjes2025",
        workId: KNOWN_WORK_ID,
        inLibrary: null,
        leftOut: expect.objectContaining({ reason: "check_failed" }),
      }),
    ]);
  });

  test("references: a key or a card; a bad name is 400", async () => {
    const dir = dirname(dataDir);
    mkdirSync(join(dir, "proposals", "p"), { recursive: true });
    writeFileSync(
      join(dir, "proposals", "p", "round-1.json"),
      JSON.stringify({
        version: 1,
        cards: [{ id: "2003A&A...400..903K:e-main", kind: "library" }],
        edges: [],
      })
    );
    const ok = await app.request(
      `/api/argument-library/references?id=${encodeURIComponent("2003A&A...400..903K")}`
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, references: { known: 1, unknown: 0 } });
    expect((await app.request("/api/argument-library/references")).status).toBe(400);
  });
});

describe("the card kind's check at the click", () => {
  const workbench = () =>
    ({
      argumentLibrary: {
        paths: libraryPaths(dataDir),
        projectRoot: dirname(dataDir),
        lock: { run: (f: () => unknown) => Promise.resolve(f()) },
      },
    }) as never;

  test("valid while the link list and the reference count are what the card showed; changed otherwise; unreadable is not a change", async () => {
    await run("argument_library.add_member", { workId: KNOWN_WORK_ID, expectedFingerprint: null });
    const kind = createConfirmationKinds(workbench()).argument_library_remove_member;
    const deps = (workbench() as { argumentLibrary: Parameters<typeof describeRemoval>[0] })
      .argumentLibrary;
    const read = (await (await app.request("/api/argument-library")).json()) as {
      linkList: { fingerprint: string };
    };
    const fp = read.linkList.fingerprint;
    const described = await describeRemoval(deps, "huisjes2025", fp);
    if (!described.ok) throw new Error("not described");
    const card = {
      action: "argument_library_remove_member",
      object: { kind: "library_member", id: "huisjes2025" },
      objectDigest: described.impact.digest,
    } as unknown as Extract<CopilotConfirmation, { action: "argument_library_remove_member" }>;
    expect(await kind.check(card)).toBe("valid");
    const dir = dirname(dataDir);
    mkdirSync(join(dir, "proposals", "p"), { recursive: true });
    writeFileSync(
      join(dir, "proposals", "p", "round-1.json"),
      JSON.stringify({ version: 1, cards: [{ id: "huisjes2025:e-main", kind: "library" }] })
    );
    expect(await kind.check(card)).toBe("changed");
    expect(
      await createConfirmationKinds(undefined).argument_library_remove_member.check(card)
    ).toBe("changed");
  });
});
