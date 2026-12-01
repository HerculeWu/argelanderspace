/**
 * `argument.replace` and `argument.clear` (sci-skills-alignment ticket 14): the Paper's whole-graph write waits for the
 * `replace_argument_graph` card with the Paper as its target. Synthetic Project; `paper.md`, `vN/` and `final/` are asserted
 * byte for byte unchanged after every outcome.
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  CopilotArgumentReplaceConfirmationSchema,
  CopilotConfirmationSchema,
  type SharedArgumentFile,
} from "@argelanderspace/contracts";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createConfirmationKinds } from "../src/copilot-confirmations/index.js";
import { digest } from "../src/copilot-tool-kit.js";
import { ExternalRequestQueue } from "../src/external-requests.js";
import { type OperationRuntime, runCatalogOperation } from "../src/operation-catalog.js";
import { makeDataDir } from "./helpers.js";
import { CLEAN_PAPER, VERSION_OUTLINE, writePapers } from "./papers-fixture.js";
import { writeSampleProject } from "./research-fixture.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

let dataDir: string;
let root: string;
beforeEach(() => {
  dataDir = makeDataDir();
  root = dirname(dataDir);
  writeSampleProject(root, { dataDirName: "data" });
  writePapers(root, { broken: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// biome-ignore lint/suspicious/noExplicitAny: answers are read field by field
type Json = any;
const runtimeOf = (extra: object = {}) =>
  ({
    research: { projectRoot: root, dataDir, researchSkillsDir: REPO_SCI_SKILLS },
    ...extra,
  }) as unknown as OperationRuntime;
const run = (runtime: OperationRuntime, id: string, params: object) =>
  runCatalogOperation(runtime, id as never, params as never, {}) as Promise<Json>;
const dirOf = (name: string) => join(root, "papers", name);
const argFile = (name: string) => join(dirOf(name), "argument.json");
const others = (name: string) => {
  const out: Record<string, string> = {};
  const walk = (dir: string, rel: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(dir, e.name), r);
      else if (r !== "argument.json") out[r] = readFileSync(join(dir, e.name), "utf8");
    }
  };
  walk(dirOf(name), "");
  return out;
};
const fingerprintOf = async (runtime: OperationRuntime, paper = "tail-width") =>
  (await run(runtime, "argument.read", { paper })).fingerprint as string;
const pc = (id: string) => ({
  id,
  kind: id.startsWith("e-") ? "end" : "native",
  title: `Title ${id}`,
  claim: `Claim ${id}.`,
  grounds: [{ text: "a ground" }],
  warrant: "a warrant",
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: [],
  cites: [],
  ...(id.startsWith("e-") ? { rank: "main", sentence: "One sentence.", reader: "Readers." } : {}),
});
/** A graph that fits the shared schema: the given Natives feeding one main End, "e-top". */
const graphOf = (natives: string[] = ["n-x"]) => ({
  arguments: [...natives.map(pc), pc("e-top")],
  edges: natives.map((from) => ({ from, to: "e-top", role: "grounds" })),
});

function withCards() {
  const queue = new ExternalRequestQueue({ onChanged: () => {} });
  const cardShown = async () => {
    for (let i = 0; i < 200; i++) {
      const front = queue.list()[0];
      if (front) return front;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("no card was shown");
  };
  return { queue, runtime: runtimeOf({ confirm: queue }), cardShown };
}

describe("a Paper that has no graph", () => {
  test("replace writes at once; clear answers noop; neither asks", async () => {
    const runtime = runtimeOf();
    const clear = await run(runtime, "argument.clear", {
      paper: "draft-only",
      expectedFingerprint: null,
    });
    expect(clear).toMatchObject({ ok: true, status: "noop" });
    expect(existsSync(argFile("draft-only"))).toBe(false);
    const mdBefore = others("draft-only");
    const put = await run(runtime, "argument.replace", {
      paper: "draft-only",
      expectedFingerprint: null,
      graph: graphOf(),
    });
    expect(put).toMatchObject({ ok: true, status: "ok" });
    expect(existsSync(argFile("draft-only"))).toBe(true);
    expect(others("draft-only")).toEqual(mdBefore);
  });
});

describe("a Paper that has a graph", () => {
  test("without a running workbench: workbench_required, nothing written, byte for byte", async () => {
    const runtime = runtimeOf();
    const fp = await fingerprintOf(runtime);
    const before = readFileSync(argFile("tail-width"), "utf8");
    const rest = others("tail-width");
    for (const [id, params] of [
      ["argument.replace", { paper: "tail-width", expectedFingerprint: fp, graph: graphOf() }],
      ["argument.clear", { paper: "tail-width", expectedFingerprint: fp }],
    ] as const) {
      expect(await run(runtime, id, params)).toMatchObject({
        ok: false,
        status: "workbench_required",
      });
      expect(readFileSync(argFile("tail-width"), "utf8")).toBe(before);
      expect(others("tail-width")).toEqual(rest);
    }
  });

  test("a wrong fingerprint or a bad proposal is answered before any card; the stored file is untouched", async () => {
    const { runtime, queue } = withCards();
    const fp = await fingerprintOf(runtime);
    expect(
      await run(runtime, "argument.clear", {
        paper: "tail-width",
        expectedFingerprint: "0".repeat(64),
      })
    ).toMatchObject({ ok: false, status: "conflict", currentFingerprint: fp });
    expect(
      await run(runtime, "argument.replace", {
        paper: "tail-width",
        expectedFingerprint: fp,
        graph: { arguments: [], edges: [] },
      })
    ).toMatchObject({ ok: false, status: "invalid" });
    expect(
      await run(runtime, "argument.replace", {
        paper: "tail-width",
        expectedFingerprint: fp,
        graph: { ...graphOf(), paper: { id: "other" } },
      })
    ).toMatchObject({ ok: false, status: "rejected" });
    expect(queue.list()).toHaveLength(0);
  });

  test("replace: the card names the Paper, what is lost and what comes, the Versions; approved writes; the Paper's other files stay", async () => {
    const { runtime, queue, cardShown } = withCards();
    const fp = await fingerprintOf(runtime);
    const before = JSON.parse(readFileSync(argFile("tail-width"), "utf8")) as SharedArgumentFile;
    const rest = others("tail-width");
    const waiting = run(runtime, "argument.replace", {
      paper: "tail-width",
      expectedFingerprint: fp,
      graph: graphOf(["n-x", "n-y"]),
    });
    const request = await cardShown();
    expect(request.card).toMatchObject({
      action: "replace_argument_graph",
      mode: "replace",
      object: { kind: "paper", id: "tail-width" },
      label: "tail-width",
      current: {
        arguments: before.arguments.length,
        figures: before.figures.length,
        edges: before.edges.length,
      },
      next: { arguments: 3, figures: 0, edges: 2 },
      versions: 1,
      baseRev: 0,
    });
    expect(request.card).not.toHaveProperty("citations");
    expect(JSON.parse(readFileSync(argFile("tail-width"), "utf8"))).toEqual(before);
    await queue.decide(request.id, "approve");
    expect(await waiting).toMatchObject({
      ok: true,
      status: "ok",
      counts: { arguments: 3, edges: 2 },
    });
    const after = JSON.parse(readFileSync(argFile("tail-width"), "utf8")) as SharedArgumentFile;
    expect(after.arguments.map((a) => a.id)).toEqual(["n-x", "n-y", "e-top"]);
    expect(others("tail-width")).toEqual(rest);
  });

  test("clear: the card says clear and the next graph is empty; approved removes argument.json only", async () => {
    const { runtime, queue, cardShown } = withCards();
    const fp = await fingerprintOf(runtime);
    const rest = others("tail-width");
    const waiting = run(runtime, "argument.clear", {
      paper: "tail-width",
      expectedFingerprint: fp,
    });
    const request = await cardShown();
    expect(request.card).toMatchObject({
      mode: "clear",
      object: { kind: "paper", id: "tail-width" },
      next: { arguments: 0, figures: 0, edges: 0 },
      versions: 1,
    });
    await queue.decide(request.id, "approve");
    expect(await waiting).toMatchObject({ ok: true, status: "ok" });
    expect(existsSync(argFile("tail-width"))).toBe(false);
    expect(others("tail-width")).toEqual(rest);
    // reading it now says there is no graph, not an error
    expect(await run(runtime, "argument.read", { paper: "tail-width" })).toMatchObject({
      ok: true,
    });
  });

  test("denied: nothing is written", async () => {
    const { runtime, queue, cardShown } = withCards();
    const fp = await fingerprintOf(runtime);
    const before = readFileSync(argFile("tail-width"), "utf8");
    const waiting = run(runtime, "argument.clear", {
      paper: "tail-width",
      expectedFingerprint: fp,
    });
    await queue.decide((await cardShown()).id, "deny");
    expect(await waiting).toMatchObject({ ok: false, status: "denied" });
    expect(readFileSync(argFile("tail-width"), "utf8")).toBe(before);
  });

  test("the file changes while the card waits: expired, nothing written (the card is spent)", async () => {
    const { runtime, queue, cardShown } = withCards();
    const fp = await fingerprintOf(runtime);
    const waiting = run(runtime, "argument.replace", {
      paper: "tail-width",
      expectedFingerprint: fp,
      graph: graphOf(),
    });
    const request = await cardShown();
    const changed = JSON.parse(readFileSync(argFile("tail-width"), "utf8"));
    changed.paper.title = "Edited by someone";
    writeFileSync(argFile("tail-width"), `${JSON.stringify(changed)}\n`);
    const edited = readFileSync(argFile("tail-width"), "utf8");
    await queue.decide(request.id, "approve");
    expect(await waiting).toMatchObject({ ok: false, status: "expired" });
    expect(readFileSync(argFile("tail-width"), "utf8")).toBe(edited);
  });

  test("a Version folder appearing while the card waits ends it too (the digest binds the Versions)", async () => {
    const { runtime, queue, cardShown } = withCards();
    const fp = await fingerprintOf(runtime);
    const waiting = run(runtime, "argument.clear", {
      paper: "tail-width",
      expectedFingerprint: fp,
    });
    const request = await cardShown();
    mkdirSync(join(dirOf("tail-width"), "v2"));
    await queue.decide(request.id, "approve");
    const answer = await waiting;
    expect(answer).toMatchObject({ ok: false, status: "expired" });
    // the graph did not change: the answer says what did
    expect(answer.detail).toMatch(/Version folders changed/);
    expect(answer.detail).not.toMatch(/argument file changed/);
    expect(existsSync(argFile("tail-width"))).toBe(true);
  });

  test("the file is gone at the click: expired; unreadable at the click: error, never a change", async () => {
    for (const how of ["gone", "unreadable"] as const) {
      const { runtime, queue, cardShown } = withCards();
      const fp = await fingerprintOf(runtime);
      const waiting = run(runtime, "argument.clear", {
        paper: "tail-width",
        expectedFingerprint: fp,
      });
      const request = await cardShown();
      const keep = readFileSync(argFile("tail-width"));
      if (how === "gone") rmSync(argFile("tail-width"));
      else chmodSync(argFile("tail-width"), 0o000);
      await queue.decide(request.id, "approve");
      const answer = await waiting;
      if (how === "gone") expect(answer).toMatchObject({ ok: false, status: "expired" });
      else if (process.getuid?.() === 0) expect(answer.ok).toBeDefined();
      else expect(answer).toMatchObject({ ok: false, status: "error" });
      if (how === "unreadable") {
        chmodSync(argFile("tail-width"), 0o644);
        expect(readFileSync(argFile("tail-width"))).toEqual(keep);
      } else writeFileSync(argFile("tail-width"), keep);
    }
  });

  test("a graph that cannot be taken is never replaced or cleared", async () => {
    const runtime = runtimeOf({ confirm: new ExternalRequestQueue({ onChanged: () => {} }) });
    const before = readFileSync(argFile("schema-bad"), "utf8");
    for (const [id, params] of [
      ["argument.clear", { paper: "schema-bad", expectedFingerprint: "none" }],
      ["argument.replace", { paper: "schema-bad", expectedFingerprint: "none", graph: graphOf() }],
    ] as const)
      expect(await run(runtime, id, params)).toMatchObject({ ok: false, status: "error" });
    expect(readFileSync(argFile("schema-bad"), "utf8")).toBe(before);
  });
});

describe("the card kind's check at the click", () => {
  test("valid on the same file and Versions, changed otherwise, an error when it cannot be read; the record carries the Paper", async () => {
    const kinds = createConfirmationKinds({ research: { projectRoot: root, dataDir } } as never);
    const kind = kinds.replace_argument_graph;
    const runtime = runtimeOf();
    const fp = await fingerprintOf(runtime);
    const { runtime: carded, queue, cardShown } = withCards();
    const waiting = run(carded, "argument.clear", {
      paper: "tail-width",
      expectedFingerprint: fp,
    });
    const request = await cardShown();
    const card = CopilotConfirmationSchema.parse({
      ...request.card,
      id: "11111111-1111-4111-8111-111111111111",
      runId: "22222222-2222-4222-8222-222222222222",
      toolCallId: "t1",
    });
    if (card.action !== "replace_argument_graph") throw new Error("wrong card");
    expect(await kind.check(card)).toBe("valid");
    expect(kind.record(card)).toEqual({ action: "replace_argument_graph", paper: "tail-width" });
    mkdirSync(join(dirOf("tail-width"), "v9"));
    expect(await kind.check(card)).toBe("changed");
    rmSync(join(dirOf("tail-width"), "v9"), { recursive: true });
    expect(await kind.check(card)).toBe("valid");
    rmSync(argFile("tail-width"));
    expect(await kind.check(card)).toBe("changed");
    writeFileSync(argFile("tail-width"), "{ not json");
    expect(await kind.check(card)).toMatchObject({ error: expect.any(String) });
    await queue.decide(request.id, "deny");
    await waiting;
  });
});

describe("the Versions standing on the card: exact, at least N, or not known", () => {
  const cardOf = async (runtimeAndCards: ReturnType<typeof withCards>) => {
    const { runtime, queue, cardShown } = runtimeAndCards;
    const fp = await fingerprintOf(runtime);
    const waiting = run(runtime, "argument.clear", {
      paper: "tail-width",
      expectedFingerprint: fp,
    });
    const request = await cardShown();
    const card = request.card as Json;
    await queue.decide(request.id, "deny");
    await waiting;
    return card;
  };
  test("a folder whose entries are all examined says exact, and the card validates", async () => {
    const card = await cardOf(withCards());
    expect(card).toMatchObject({ versions: 1, versionsState: "exact" });
    expect(CopilotArgumentReplaceConfirmationSchema.safeParse(card).success).toBe(true);
  });
  test("a folder with more entries than are examined says at least N, and the digest differs from the exact card's", async () => {
    const exact = await cardOf(withCards());
    for (let i = 0; i < 520; i++)
      writeFileSync(join(dirOf("tail-width"), `x-${String(i).padStart(4, "0")}.txt`), "");
    const cut = await cardOf(withCards());
    expect(cut).toMatchObject({ versionsState: "at_least" });
    expect(CopilotArgumentReplaceConfirmationSchema.safeParse(cut).success).toBe(true);
    expect(cut.versions).toBeGreaterThanOrEqual(1);
    expect(cut.objectDigest).not.toBe(exact.objectDigest);
  });
  test.skipIf(process.getuid?.() === 0)(
    "a folder that cannot be listed says not known, with no count, and the card is still shown (never 0 Versions)",
    async () => {
      chmodSync(dirOf("tail-width"), 0o311);
      try {
        const card = await cardOf(withCards());
        expect(card).toMatchObject({ versionsState: "unknown" });
        expect(card).not.toHaveProperty("versions");
        expect(CopilotArgumentReplaceConfirmationSchema.safeParse(card).success).toBe(true);
      } finally {
        chmodSync(dirOf("tail-width"), 0o755);
      }
    }
  );
  test("the folder becoming listable between the card and the click expires the card (the digest binds the standing)", async () => {
    const { runtime, queue, cardShown } = withCards();
    const fp = await fingerprintOf(runtime);
    const waiting = run(runtime, "argument.clear", {
      paper: "tail-width",
      expectedFingerprint: fp,
    });
    const request = await cardShown();
    for (let i = 0; i < 520; i++)
      writeFileSync(join(dirOf("tail-width"), `y-${String(i).padStart(4, "0")}.txt`), "");
    await queue.decide(request.id, "approve");
    expect(await waiting).toMatchObject({ ok: false, status: "expired" });
    expect(existsSync(argFile("tail-width"))).toBe(true);
  });
});

describe("the outline entries on the card (ticket 22)", () => {
  const outlinePath = () => join(dirOf("tail-width"), "v1", "outline.md");
  /** `tail-width` has `v1/outline.md` listing: intro.stake (e-main, n-law), results.width (r-width, e-side), conclusions.main (e-main). */
  beforeEach(() => writeFileSync(outlinePath(), VERSION_OUTLINE));
  const shown = async (
    cards: ReturnType<typeof withCards>,
    action: "clear" | "replace",
    graph?: object
  ) => {
    const { runtime, queue, cardShown } = cards;
    const fp = await fingerprintOf(runtime);
    const waiting = run(runtime, `argument.${action}`, {
      paper: "tail-width",
      expectedFingerprint: fp,
      ...(graph ? { graph } : {}),
    });
    return { request: await cardShown(), queue, waiting, runtime };
  };

  test("clear counts the entries that list ANY card of the graph, per Version, and names the ids it counted", async () => {
    const { request, queue, waiting } = await shown(withCards(), "clear");
    const card = request.card as Json;
    expect(card.outline).toMatchObject({
      state: "exact",
      count: 3,
      versions: [{ version: "v1", count: 3 }],
      unread: [],
      ids: ["e-main", "e-side", "n-law", "r-width"],
    });
    expect(card.outline).not.toHaveProperty("entries");
    // the Version folders' count stays on the card
    expect(card).toMatchObject({ versions: 1, versionsState: "exact" });
    expect(CopilotArgumentReplaceConfirmationSchema.safeParse(card).success).toBe(true);
    await queue.decide(request.id, "deny");
    await waiting;
  });

  test("replace counts only the cards the new graph lacks; a graph that keeps every card leaves nothing dangling", async () => {
    // the new graph keeps n-law (and adds n-new, e-top): e-main, e-side and r-width go
    const first = await shown(withCards(), "replace", graphOf(["n-law", "n-new"]));
    expect((first.request.card as Json).outline).toMatchObject({
      state: "exact",
      count: 3,
      ids: ["e-main", "e-side", "r-width"],
    });
    await first.queue.decide(first.request.id, "deny");
    await first.waiting;
    const same = JSON.parse(readFileSync(argFile("tail-width"), "utf8"));
    const keepAll = { arguments: same.arguments, edges: same.edges, figures: same.figures };
    const second = await shown(withCards(), "replace", keepAll);
    expect((second.request.card as Json).outline).toMatchObject({
      state: "exact",
      count: 0,
      versions: [],
      ids: [],
    });
    await second.queue.decide(second.request.id, "deny");
    await second.waiting;
  });

  test("an outline that could not be read whole makes it at least, naming the Version; a Version with no outline.md does not", async () => {
    mkdirSync(join(dirOf("tail-width"), "v2")); // no outline.md: zero entries, not unread
    mkdirSync(join(dirOf("tail-width"), "v3"));
    writeFileSync(join(dirOf("tail-width"), "v3", "outline.md"), "\u0000\u0001 not text");
    const { request, queue, waiting } = await shown(withCards(), "clear");
    const card = request.card as Json;
    expect(card.outline).toMatchObject({
      state: "at_least",
      count: 3,
      unread: [{ version: "v3", reason: "not_utf8" }],
    });
    expect(CopilotArgumentReplaceConfirmationSchema.safeParse(card).success).toBe(true);
    await queue.decide(request.id, "deny");
    await waiting;
  });

  test.skipIf(process.getuid?.() === 0)(
    "a folder that cannot be listed says not known: no count, never 0",
    async () => {
      chmodSync(dirOf("tail-width"), 0o311);
      try {
        const { request, queue, waiting } = await shown(withCards(), "clear");
        const card = request.card as Json;
        expect(card.outline).toMatchObject({ state: "unknown", versions: [] });
        expect(card.outline).not.toHaveProperty("count");
        expect(CopilotArgumentReplaceConfirmationSchema.safeParse(card).success).toBe(true);
        await queue.decide(request.id, "deny");
        await waiting;
      } finally {
        chmodSync(dirOf("tail-width"), 0o755);
      }
    }
  );

  test("the card is bound to the count: an entry added after it was shown expires it, says the outline changed, writes nothing", async () => {
    const { request, queue, waiting } = await shown(withCards(), "clear");
    const bytes = readFileSync(argFile("tail-width"), "utf8");
    writeFileSync(outlinePath(), `${VERSION_OUTLINE}\n#### results.more\ncards: r-width\n- more\n`);
    const changed = others("tail-width");
    await queue.decide(request.id, "approve");
    const answer = await waiting;
    expect(answer).toMatchObject({ ok: false, status: "expired" });
    expect(answer.detail).toMatch(/outline entries that list these cards changed/);
    expect(readFileSync(argFile("tail-width"), "utf8")).toBe(bytes);
    expect(others("tail-width")).toEqual(changed);
  });

  test("an outline that turns unreadable after the card expires it; an entry that lists none of the cards does not", async () => {
    const quiet = await shown(withCards(), "clear");
    writeFileSync(
      outlinePath(),
      `${VERSION_OUTLINE}\n#### results.other\ncards: r-elsewhere\n- other\n`
    );
    await quiet.queue.decide(quiet.request.id, "approve");
    expect(await quiet.waiting).toMatchObject({ ok: true, status: "ok" });

    // the graph is cleared now: put it back, then show a card and break the outline under it
    writeFileSync(argFile("tail-width"), JSON.stringify(JSON.parse(JSON.stringify(CLEAN_PAPER))));
    const broken = await shown(withCards(), "clear");
    writeFileSync(outlinePath(), "\u0000\u0001 not text");
    await broken.queue.decide(broken.request.id, "approve");
    expect(await broken.waiting).toMatchObject({ ok: false, status: "expired" });
    expect(existsSync(argFile("tail-width"))).toBe(true);
  });

  test("the card kind's check recounts from the card alone; a card of before ticket 22 keeps its digest", async () => {
    const kind = createConfirmationKinds({
      research: { projectRoot: root, dataDir },
    } as never).replace_argument_graph;
    const { request, queue, waiting } = await shown(
      withCards(),
      "replace",
      graphOf(["n-law", "n-new"])
    );
    const card = CopilotConfirmationSchema.parse({
      ...request.card,
      id: "11111111-1111-4111-8111-111111111111",
      runId: "22222222-2222-4222-8222-222222222222",
      toolCallId: "t1",
    });
    if (card.action !== "replace_argument_graph") throw new Error("wrong card");
    expect(await kind.check(card)).toBe("valid");
    const original = readFileSync(outlinePath(), "utf8");
    writeFileSync(
      outlinePath(),
      original.replace("cards: e-main (Claim, Qualifier), n-law", "cards: n-law")
    );
    expect(await kind.check(card)).toBe("changed");
    writeFileSync(outlinePath(), original);
    expect(await kind.check(card)).toBe("valid");
    // a card written before the outline was counted: no outline field, the digest of the file and the Versions alone
    const { outline: _outline, ...old } = card;
    const fingerprint = await fingerprintOf(runtimeOf());
    const legacy = {
      ...old,
      objectDigest: digest({ fingerprint, versions: { state: "exact", count: 1 } }),
    };
    expect(CopilotConfirmationSchema.safeParse(legacy).success).toBe(true);
    expect(await kind.check(legacy as never)).toBe("valid");
    await queue.decide(request.id, "deny");
    await waiting;
  });

  test("approved: the Paper's other files, every Version's outline included, are byte for byte what they were", async () => {
    const { request, queue, waiting } = await shown(withCards(), "clear");
    const rest = others("tail-width");
    await queue.decide(request.id, "approve");
    expect(await waiting).toMatchObject({ ok: true, status: "ok" });
    expect(others("tail-width")).toEqual(rest);
  });
});
