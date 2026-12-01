/**
 * The Copilot's replace/clear card says how many references of the argument library stop resolving (sci-skills-alignment
 * ticket 05's `citations`, filled by the library data layer), on the real host with the Project folder set to the
 * fixture. For a replace only the references to cards the new graph lacks break; a clear breaks all of them; what cannot be
 * read is never counted as zero; the card is bound to every reference, and a change (or a link list that cannot be read
 * at the click) ends it.
 */
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tuneReferenceScan } from "@argelanderspace/core";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  addReference,
  type CitationScenario,
  EXPECTED,
  HAS_UNREADABLE,
  linksOf,
  notesOf,
  setCitationScenario,
  writeLinkList,
} from "./argument-citations-fixture.js";
import {
  answer,
  bytes,
  call,
  card,
  cardOf,
  endOf,
  fileOfIds,
  H,
  KEY,
  setup,
  start,
  teardown,
  until,
  userPuts,
  viewing,
} from "./argument-host-harness.js";

beforeEach(async () => {
  await setup({ appOptions: (_host, fixture) => ({ projectRoot: fixture.root }) });
});
afterEach(async () => {
  tuneReferenceScan();
  await teardown();
});

const seeded = async () => (await userPuts(fileOfIds(["a", "b"]), null)).fingerprint;
/** `r-x` feeding the main End `e-top`: `e-top` survives a replace, `r-a` and `r-b` do not. */
const replacement = {
  arguments: [cardOf("x"), endOf("top")],
  edges: [{ from: "r-x", to: "e-top", role: "grounds" }],
};
const operations = async (id: string) =>
  (await H.host.snapshot(id)).messages.flatMap((m) => m.operations ?? []);

describe("the Copilot card's citations", () => {
  for (const [scenario, what, replaced, cleared] of EXPECTED) {
    for (const action of ["replace", "clear"] as const) {
      test(`${action} with ${what}`, async () => {
        const fp = await seeded();
        setCitationScenario(H.root, H.dataDir, KEY, scenario);
        H.script = [
          () =>
            call(action, {
              expectedFingerprint: fp,
              ...(action === "replace" ? { graph: replacement } : {}),
            }),
          () => ({ text: "done" }),
        ];
        const view = viewing();
        const id = await start(view);
        const shown = await card(id);
        expect(shown).toMatchObject({
          action: "replace_argument_graph",
          mode: action,
          citations: action === "replace" ? replaced : cleared,
        });
        if (!HAS_UNREADABLE.includes(scenario))
          expect(shown).not.toHaveProperty("citations.unreadable");
        const before = bytes();
        await answer(shown, view, "decline");
        await until(id, ["completed"]);
        expect(bytes()).toBe(before);
      });
    }
  }

  test("a reference added after the card was shown ends it: the click is refused and nothing is written", async () => {
    const fp = await seeded();
    setCitationScenario(H.root, H.dataDir, KEY, "member");
    H.script = [
      () => call("replace", { expectedFingerprint: fp, graph: replacement }),
      () => ({ text: "done" }),
    ];
    const view = viewing();
    const id = await start(view);
    const shown = await card(id);
    const before = bytes();
    addReference(H.root, KEY);
    expect((await answer(shown, view, "approve")).status).toBeGreaterThanOrEqual(400);
    await until(id, ["completed"]);
    expect(bytes()).toBe(before);
    expect((await operations(id)).map((o) => o.status)).toEqual(["expired"]);
  });

  test("a reference file that turns unreadable after the card was shown is a change of what it told", async () => {
    const fp = await seeded();
    setCitationScenario(H.root, H.dataDir, KEY, "member");
    H.script = [() => call("clear", { expectedFingerprint: fp }), () => ({ text: "done" })];
    const view = viewing();
    const id = await start(view);
    const shown = await card(id);
    const before = bytes();
    writeFileSync(join(H.root, "papers", "x", "argument.json"), "garbled");
    expect((await answer(shown, view, "approve")).status).toBeGreaterThanOrEqual(400);
    await until(id, ["completed"]);
    expect(bytes()).toBe(before);
    expect((await operations(id)).map((o) => o.status)).toEqual(["expired"]);
  });

  test("a link list that cannot be read at the click, though the card knew it, is a system error, not a change", async () => {
    const fp = await seeded();
    setCitationScenario(H.root, H.dataDir, KEY, "member");
    H.script = [
      () => call("replace", { expectedFingerprint: fp, graph: replacement }),
      () => ({ text: "done" }),
    ];
    const view = viewing();
    const id = await start(view);
    const shown = await card(id);
    const before = bytes();
    writeFileSync(join(H.dataDir, "argument-library", "links.json"), "{ broken");
    expect((await answer(shown, view, "approve")).status).toBeGreaterThanOrEqual(400);
    await until(id, ["completed"]);
    expect(bytes()).toBe(before);
    expect((await operations(id)).map((o) => o.status)).toEqual(["error"]);
  });

  test("a count that did not finish at the click is a system error, not a change: nothing written, the card is not spent", async () => {
    const fp = await seeded();
    setCitationScenario(H.root, H.dataDir, KEY, "member");
    H.script = [
      () => call("replace", { expectedFingerprint: fp, graph: replacement }),
      () => ({ text: "done" }),
    ];
    const view = viewing();
    const id = await start(view);
    const shown = await card(id);
    const before = bytes();
    tuneReferenceScan({ totalMs: -1 }); // every file of the count is "too slow": the number is not known now
    expect((await answer(shown, view, "approve")).status).toBeGreaterThanOrEqual(400);
    await until(id, ["completed"]);
    expect(bytes()).toBe(before);
    expect((await operations(id)).map((o) => o.status)).toEqual(["error"]); // never "expired"
  });

  test("a card drawn with an unreadable link list stays valid while it stays unreadable, and with it fixed it is a change", async () => {
    const fp = await seeded();
    setCitationScenario(H.root, H.dataDir, KEY, "list_unreadable" satisfies CitationScenario);
    H.script = [() => call("clear", { expectedFingerprint: fp }), () => ({ text: "done" })];
    const view = viewing();
    const id = await start(view);
    const shown = await card(id);
    expect(shown).toMatchObject({ citations: { state: "unknown" } });
    rmSync(join(H.dataDir, "argument-library", "links.json"));
    expect((await answer(shown, view, "approve")).status).toBeGreaterThanOrEqual(400);
    await until(id, ["completed"]);
    expect((await operations(id)).map((o) => o.status)).toEqual(["expired"]);
  });

  for (const change of ["a link", "an Audit Note"] as const) {
    test(`${change} added to the link list after the card was shown ends it: expired, nothing written`, async () => {
      const fp = await seeded();
      setCitationScenario(H.root, H.dataDir, KEY, "member_no_refs");
      H.script = [
        () => call("replace", { expectedFingerprint: fp, graph: replacement }),
        () => ({ text: "done" }),
      ];
      const view = viewing();
      const id = await start(view);
      const shown = await card(id);
      expect(shown).toMatchObject({ citations: { state: "member", broken: 0 } });
      const before = bytes();
      writeLinkList(
        H.dataDir,
        KEY,
        change === "a link"
          ? { links: linksOf(KEY).slice(0, 1) }
          : { notes: notesOf(KEY).slice(0, 1) }
      );
      expect((await answer(shown, view, "approve")).status).toBeGreaterThanOrEqual(400);
      await until(id, ["completed"]);
      expect(bytes()).toBe(before);
      expect((await operations(id)).map((o) => o.status)).toEqual(["expired"]);
    });
  }

  test("a reference that appears for a Work outside the link list after the card was shown ends it too", async () => {
    const fp = await seeded();
    setCitationScenario(H.root, H.dataDir, KEY, "not_member_no_refs");
    H.script = [
      () => call("replace", { expectedFingerprint: fp, graph: replacement }),
      () => ({ text: "done" }),
    ];
    const view = viewing();
    const id = await start(view);
    const shown = await card(id);
    expect(shown).toMatchObject({ citations: { state: "not_member" } });
    expect(shown).not.toHaveProperty("citations.broken");
    const before = bytes();
    addReference(H.root, KEY);
    expect((await answer(shown, view, "approve")).status).toBeGreaterThanOrEqual(400);
    await until(id, ["completed"]);
    expect(bytes()).toBe(before);
    expect((await operations(id)).map((o) => o.status)).toEqual(["expired"]);
  });
});
