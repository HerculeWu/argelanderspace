/**
 * The `argument_library` operations (sci-skills-alignment ticket 08): members, links and Audit Notes in the link list,
 * the rebuild of `library.json` through the bundled script, the staleness comparison, the left-out members and why, the
 * lookups, the reference count and the confirmed removal — against a temporary Project, with the real `library.mjs`
 * (the pinned copy in the repository) run by the same runner as `sci run-script-write`.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { argumentLibraryDir, libraryPaths, readLinkList } from "@argelanderspace/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  ARGUMENT_LIBRARY_HANDLERS,
  removalCard,
} from "../src/argument-library-catalog-handlers.js";
import {
  type ArgumentLibraryDeps,
  addMember,
  countReferences,
  describeRemoval,
  lookup,
  readArgumentLibrary,
  rebuildLibrary,
  removeMemberNow,
  writeLinks,
  writeNotes,
} from "../src/argument-library-operations.js";
import { copilotRequestOf } from "../src/confirmed-operation.js";
import type { Workbench } from "../src/copilot.js";
import { confirmationCard, createConfirmationKinds } from "../src/copilot-confirmations/index.js";
import { AsyncLock } from "../src/lock.js";
import { createSciScriptRunner } from "../src/sci-scripts.js";
import { KNOWN_WORK_ID, makeDataDir } from "./helpers.js";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

const A = "huisjes2025"; // arxiv:2603.03522
const B = "hunt2021"; // doi:10.1051/0004-6361/202039341
const B_WORK = "doi:10.1051/0004-6361/202039341";
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const end = (id: string) => ({
  id: "e-main",
  kind: "end",
  title: "Synthetic claim holds",
  claim: "The synthetic quantity scales with the synthetic parameter.",
  grounds: [{ text: "The synthetic setup is described in the paper." }],
  warrant: "A scaling law holds across the studied range.",
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: ["Sect. 2"],
  cites: [],
  rank: "main",
  sentence: "The synthetic quantity scales with the parameter.",
  reader: "Does it scale?",
  ...(id === "" ? {} : {}),
});

let root: string;
let dataDir: string;
let libraryDir: string;
let deps: ArgumentLibraryDeps;
let changes: string[];

/** A read paper in the argument library: valid for `library check`. */
function paper(
  key: string,
  title = `Paper ${key}`,
  over: { reading?: object | null; graph?: object | null } = {}
) {
  const dir = join(libraryDir, key);
  mkdirSync(dir, { recursive: true });
  if (over.graph !== null)
    writeFileSync(
      join(dir, "argument.json"),
      json(
        over.graph ?? {
          version: 1,
          paper: { id: key, title },
          arguments: [end("")],
          figures: [],
          edges: [],
        }
      )
    );
  if (over.reading !== null)
    writeFileSync(
      join(dir, "reading.json"),
      json(over.reading ?? { paper: { title, year: 2021 }, references: [], audit: [] })
    );
}

beforeEach(() => {
  const data = makeDataDir();
  // the Project folder holds the data directory (the runner reads in the Project folder and in argument-library/)
  root = dirname(data);
  dataDir = data;
  libraryDir = argumentLibraryDir(dataDir);
  mkdirSync(libraryDir, { recursive: true });
  const lock = new AsyncLock();
  changes = [];
  deps = {
    paths: libraryPaths(dataDir),
    projectRoot: root,
    lock,
    sci: createSciScriptRunner({
      researchSkillsDir: REPO_SCI_SKILLS,
      projectRoot: root,
      dataDir,
      libraryLock: lock,
    }),
    onChanged: (part) => changes.push(part),
  };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const fingerprint = (): string | null => {
  const read = readLinkList(dataDir);
  return read.state === "ok" ? read.fingerprint : null;
};
const read = async () => {
  const result = await readArgumentLibrary(deps);
  if (!result.ok) throw new Error(result.detail);
  return result;
};
const add = (workId: string) => addMember(deps, { workId, expectedFingerprint: fingerprint() });
const rebuild = async () => {
  const result = await rebuildLibrary(deps);
  if (!result.ok) throw new Error(result.detail);
  return result;
};

describe("members", () => {
  test("add a Work: its cite key joins `papers` with the key's folder; the file is created", async () => {
    expect(existsSync(join(libraryDir, "links.json"))).toBe(false);
    const result = await add(KNOWN_WORK_ID);
    expect(result).toMatchObject({
      ok: true,
      status: "ok",
      members: 1,
      member: { key: A, dir: A },
    });
    expect(JSON.parse(readFileSync(join(libraryDir, "links.json"), "utf8"))).toEqual({
      papers: [{ key: A, dir: A }],
      links: [],
      notes: [],
    });
    expect(changes).toEqual(["links"]);
  });

  test("adding a member again changes nothing and says so; a stale fingerprint is a conflict, nothing written", async () => {
    await add(KNOWN_WORK_ID);
    const before = readFileSync(join(libraryDir, "links.json"), "utf8");
    expect(await add(KNOWN_WORK_ID)).toMatchObject({ ok: true, status: "noop", members: 1 });
    expect(await addMember(deps, { workId: B_WORK, expectedFingerprint: null })).toMatchObject({
      ok: false,
      status: "conflict",
      fingerprint: fingerprint(),
    });
    expect(readFileSync(join(libraryDir, "links.json"), "utf8")).toBe(before);
  });

  test("an unknown Work, and a Work without a cite key, are refused", async () => {
    expect(
      await addMember(deps, { workId: "doi:10.0/none", expectedFingerprint: null })
    ).toMatchObject({
      ok: false,
      status: "not_found",
    });
    const file = join(dataDir, "library", "library.json");
    const library = JSON.parse(readFileSync(file, "utf8"));
    library.works[0].cite_key = "";
    writeFileSync(file, json(library));
    expect(
      await addMember(deps, { workId: KNOWN_WORK_ID, expectedFingerprint: null })
    ).toMatchObject({
      ok: false,
      status: "rejected",
    });
  });

  test("a link list that is not usable is reported and never reset or overwritten", async () => {
    writeFileSync(join(libraryDir, "links.json"), "{ not json");
    const result = await addMember(deps, { workId: KNOWN_WORK_ID, expectedFingerprint: null });
    expect(result).toMatchObject({ ok: false, status: "error" });
    expect(readFileSync(join(libraryDir, "links.json"), "utf8")).toBe("{ not json");
    const library = await read();
    expect(library.linkList).toMatchObject({ state: "invalid", reason: "not_json" });
    // wrong shape: no `papers`
    writeFileSync(join(libraryDir, "links.json"), json({ papers: "x" }));
    expect((await read()).linkList).toMatchObject({ state: "invalid", reason: "shape" });
    expect(await writeLinks(deps, { links: [], expectedFingerprint: fingerprint() })).toMatchObject(
      {
        ok: false,
        status: "error",
      }
    );
    expect(JSON.parse(readFileSync(join(libraryDir, "links.json"), "utf8"))).toEqual({
      papers: "x",
    });
  });

  test("a hand-written link list keeps its unknown keys when a member is added", async () => {
    writeFileSync(
      join(libraryDir, "links.json"),
      json({ note: "mine", papers: [{ key: A, dir: A, extra: 1 }], links: [] })
    );
    await addMember(deps, {
      workId: B_WORK,
      label: "Hunt 2021",
      year: 2021,
      expectedFingerprint: fingerprint(),
    });
    expect(JSON.parse(readFileSync(join(libraryDir, "links.json"), "utf8"))).toEqual({
      note: "mine",
      papers: [
        { key: A, dir: A, extra: 1 },
        { key: B, dir: B, label: "Hunt 2021", year: 2021 },
      ],
      links: [],
    });
  });
});

describe("links and Audit Notes", () => {
  beforeEach(async () => {
    paper(A);
    paper(B);
    await add(KNOWN_WORK_ID);
    await add(B_WORK);
  });
  const link = {
    from: { paper: A, card: "e-main" },
    to: { paper: B, card: "e-main" },
    role: "grounds" as const,
  };

  test("write_links replaces the list; both ends must be members and in two papers", async () => {
    expect(
      await writeLinks(deps, { links: [link], expectedFingerprint: fingerprint() })
    ).toMatchObject({
      ok: true,
      links: 1,
      members: 2,
    });
    expect(
      await writeLinks(deps, {
        links: [{ ...link, to: { paper: "nobody", card: "x" } }],
        expectedFingerprint: fingerprint(),
      })
    ).toMatchObject({
      ok: false,
      status: "invalid",
    });
    expect(
      await writeLinks(deps, {
        links: [{ ...link, to: { paper: A, card: "e-main" } }],
        expectedFingerprint: fingerprint(),
      })
    ).toMatchObject({ ok: false, status: "invalid" });
    expect((await read()).links).toEqual([link]);
    expect(
      await writeLinks(deps, { links: [], expectedFingerprint: "0".repeat(64) })
    ).toMatchObject({
      ok: false,
      status: "conflict",
    });
  });

  test("write_notes replaces the list; the paper must be a member; an unchanged list writes nothing", async () => {
    const notes = [{ paper: B, card: "e-main", note: "Cites A for ..., which A qualifies." }];
    expect(await writeNotes(deps, { notes, expectedFingerprint: fingerprint() })).toMatchObject({
      ok: true,
      notes: 1,
    });
    expect(await writeNotes(deps, { notes, expectedFingerprint: fingerprint() })).toMatchObject({
      ok: true,
      status: "noop",
    });
    expect(
      await writeNotes(deps, {
        notes: [{ paper: "x", card: "c", note: "n" }],
        expectedFingerprint: fingerprint(),
      })
    ).toMatchObject({ ok: false, status: "invalid" });
    expect((await read()).notes).toEqual(notes);
  });
});

describe("rebuild", () => {
  async function setUpTwo() {
    paper(A);
    paper(B);
    await add(KNOWN_WORK_ID);
    await add(B_WORK);
    await writeLinks(deps, {
      links: [
        { from: { paper: A, card: "e-main" }, to: { paper: B, card: "e-main" }, role: "grounds" },
      ],
      expectedFingerprint: fingerprint(),
    });
    await writeNotes(deps, {
      notes: [{ paper: B, card: "e-main", note: "B restates A more strongly than A argued." }],
      expectedFingerprint: fingerprint(),
    });
  }
  const script = join(REPO_SCI_SKILLS, "skills/build-argument-library/scripts/library.mjs");
  const direct = (list: string, out: string) =>
    spawnSync(process.execPath, [script, "merge", list, out], { encoding: "utf8" });

  test("library.json is byte for byte what the bundled script writes from the same link list", async () => {
    await setUpTwo();
    const result = await rebuild();
    expect(result).toMatchObject({
      included: [A, B],
      excluded: [],
      droppedLinks: 0,
      droppedNotes: 0,
    });
    expect(result.wrote).toMatch(
      /^wrote .*library\.json: 2 papers, 2 arguments, 0 figures, 1 cross-paper links$/
    );
    const expected = join(root, "expected-library.json");
    const run = direct(join(libraryDir, "links.json"), expected);
    expect(run.status).toBe(0);
    expect(readFileSync(join(libraryDir, "library.json"))).toEqual(readFileSync(expected));
    expect(changes).toContain("library");
    // no temporary file is left in the library folder
    expect(readdirSync(libraryDir).filter((n) => n.startsWith("."))).toEqual([]);
  });

  test("a member that fails check is left out and listed; its links and notes are not merged; the rest is the script's output on the filtered list", async () => {
    await setUpTwo();
    // B's reading.json is not usable: the script's check refuses the folder
    writeFileSync(join(libraryDir, B, "reading.json"), "{}");
    const result = await rebuild();
    expect(result.included).toEqual([A]);
    expect(result.excluded).toEqual([
      {
        key: B,
        leftOut: {
          reason: "check_failed",
          problems: expect.arrayContaining([expect.stringContaining("reading.json")]),
        },
      },
    ]);
    expect(result.droppedLinks).toBe(1);
    expect(result.droppedNotes).toBe(1);
    // the same output as the script gives on a hand-filtered list in the same folder
    const filtered = join(libraryDir, "filtered.json");
    writeFileSync(filtered, json({ papers: [{ key: A, dir: A }], links: [], notes: [] }));
    const expected = join(root, "expected.json");
    expect(direct(filtered, expected).status).toBe(0);
    expect(readFileSync(join(libraryDir, "library.json"))).toEqual(readFileSync(expected));
    // the link list on disk is untouched
    expect((await read()).members.map((m) => m.key)).toEqual([A, B]);
    const state = await read();
    expect(state.members[1]?.leftOut).toMatchObject({ reason: "check_failed" });
    expect(state.members[0]).toMatchObject({ inLibrary: true });
  });

  test("a key the upstream script does not accept (&, +, a non-ASCII letter) is left out as such, never rewritten", async () => {
    await setUpTwo();
    const file = join(dataDir, "library", "library.json");
    const works = JSON.parse(readFileSync(file, "utf8"));
    works.works.find((w: { id: string }) => w.id === B_WORK).cite_key = "2003A&A...400..903K";
    writeFileSync(file, json(works));
    paper("2003A&A...400..903K");
    expect(
      await addMember(deps, { workId: B_WORK, expectedFingerprint: fingerprint() })
    ).toMatchObject({ ok: true });
    await writeLinks(deps, { links: [], expectedFingerprint: fingerprint() });
    const state = await read();
    const member = state.members.find((m) => m.key === "2003A&A...400..903K");
    expect(member?.leftOut).toMatchObject({ reason: "upstream_key_rule" });
    expect(member?.leftOut && "detail" in member.leftOut && member.leftOut.detail).toMatch(
      /not accepted yet/
    );
    const result = await rebuild();
    expect(result.excluded).toEqual([
      {
        key: "2003A&A...400..903K",
        leftOut: expect.objectContaining({ reason: "upstream_key_rule" }),
      },
    ]);
    // the library holds the others; the bundled script was not changed to take the key
    expect(
      JSON.parse(readFileSync(join(libraryDir, "library.json"), "utf8")).papers.map(
        (p: { key: string }) => p.key
      )
    ).toEqual([A, B]);
  });

  test("nothing to merge, no link list, an unusable one, no scripts: said, nothing written", async () => {
    expect(await rebuildLibrary(deps)).toMatchObject({ ok: false, status: "not_found" });
    writeFileSync(join(libraryDir, "links.json"), json({ papers: [] }));
    expect(await rebuildLibrary(deps)).toMatchObject({ ok: false, status: "rejected" });
    writeFileSync(join(libraryDir, "links.json"), "oops");
    expect(await rebuildLibrary(deps)).toMatchObject({ ok: false, status: "error" });
    expect(existsSync(join(libraryDir, "library.json"))).toBe(false);
    expect(await rebuildLibrary({ ...deps, sci: undefined })).toMatchObject({
      ok: false,
      status: "unavailable",
    });
  });

  test("card and uses print what the script prints", async () => {
    await setUpTwo();
    await rebuild();
    const card = await lookup(deps, "card", `${A}:e-main`);
    expect(card).toMatchObject({ ok: true });
    expect(card.ok && card.text).toContain(`# ${A}:e-main`);
    const uses = await lookup(deps, "uses", `${A}:e-main`);
    expect(uses.ok && uses.text).toBe(`1 ${B}:e-main (grounds of ${A}:e-main)\n`);
    expect(await lookup(deps, "card", `${A}:nothing`)).toMatchObject({
      ok: false,
      status: "not_found",
    });
  });

  test("card and uses without a library.json say so", async () => {
    expect(await lookup(deps, "card", `${A}:e-main`)).toMatchObject({
      ok: false,
      status: "not_found",
    });
  });
});

describe("staleness (content, not modification time)", () => {
  async function built() {
    paper(A);
    paper(B);
    await add(KNOWN_WORK_ID);
    await add(B_WORK);
    await writeLinks(deps, {
      links: [
        { from: { paper: A, card: "e-main" }, to: { paper: B, card: "e-main" }, role: "grounds" },
      ],
      expectedFingerprint: fingerprint(),
    });
    await rebuild();
  }
  const state = async () => (await read()).library;

  test("a library the script just wrote is current, whatever the modification times", async () => {
    await built();
    expect(await state()).toMatchObject({ state: "current" });
    // touching an input changes its mtime and nothing else
    const future = new Date(Date.now() + 3_600_000);
    const { utimesSync } = await import("node:fs");
    utimesSync(join(libraryDir, A, "argument.json"), future, future);
    utimesSync(join(libraryDir, "links.json"), future, future);
    expect(await state()).toMatchObject({ state: "current" });
  });

  test("each kind of change to an input makes it stale, named", async () => {
    await built();
    const edit = (key: string, file: string, change: (v: Record<string, unknown>) => void) => {
      const path = join(libraryDir, key, file);
      const value = JSON.parse(readFileSync(path, "utf8"));
      change(value);
      writeFileSync(path, json(value));
    };
    const reasons = async () => {
      const s = await state();
      return s.state === "stale" ? s.reasons : [];
    };
    edit(A, "argument.json", (v) => {
      const first = (v.arguments as { claim: string }[])[0];
      if (first) first.claim = "A changed claim.";
    });
    expect(await reasons()).toEqual([{ kind: "member_changed", key: A, what: "arguments" }]);
    await rebuild();
    edit(B, "reading.json", (v) => {
      v.audit = [{ cards: ["e-main"], note: "The paper contradicts itself." }];
    });
    expect(await reasons()).toEqual([{ kind: "member_changed", key: B, what: "audit" }]);
    await rebuild();
    edit(B, "reading.json", (v) => {
      (v.paper as { title: string }).title = "A New Title";
    });
    expect(await reasons()).toEqual([{ kind: "member_changed", key: B, what: "identity" }]);
    await rebuild();
    await writeLinks(deps, { links: [], expectedFingerprint: fingerprint() });
    expect(await reasons()).toEqual([{ kind: "links_changed" }]);
    await rebuild();
    expect(await state()).toMatchObject({ state: "current" });
    await writeNotes(deps, {
      notes: [{ paper: A, card: "e-main", note: "A note." }],
      expectedFingerprint: fingerprint(),
    });
    expect(await reasons()).toEqual([{ kind: "member_changed", key: A, what: "audit" }]);
  });

  test("a member added or removed since is stale; a member whose folder cannot be read is unknown, never current", async () => {
    await built();
    paper("cantatgaudin2020");
    await addMember(deps, {
      workId: "doi:10.1051/0004-6361/202038192",
      expectedFingerprint: fingerprint(),
    });
    expect(await state()).toMatchObject({
      state: "stale",
      reasons: [{ kind: "member_missing", key: "cantatgaudin2020" }],
    });
    const removal = describeRemoval(deps, "cantatgaudin2020", fingerprint());
    expect(removal.ok).toBe(true);
    if (removal.ok) await removeMemberNow(deps, removal.impact);
    expect(await state()).toMatchObject({ state: "current" });
    const second = describeRemoval(deps, B, fingerprint());
    if (second.ok) await removeMemberNow(deps, second.impact);
    expect(await state()).toMatchObject({
      state: "stale",
      reasons: expect.arrayContaining([{ kind: "member_removed", key: B }]),
    });
    // unreadable input
    await add(B_WORK);
    await writeLinks(deps, {
      links: [
        { from: { paper: A, card: "e-main" }, to: { paper: B, card: "e-main" }, role: "grounds" },
      ],
      expectedFingerprint: fingerprint(),
    });
    await rebuild();
    writeFileSync(join(libraryDir, B, "argument.json"), "{ broken");
    expect(await state()).toMatchObject({ state: "unknown", unreadable: [B] });
  });

  describe("an Audit Note that was removed from an input is noticed (the library holds more than the inputs now give)", () => {
    const edit = (key: string, file: string, change: (v: Record<string, unknown>) => void) => {
      const path = join(libraryDir, key, file);
      const value = JSON.parse(readFileSync(path, "utf8"));
      change(value);
      writeFileSync(path, json(value));
    };
    const audit = async () => {
      const s = await state();
      return s.state === "stale" ? s.reasons : s;
    };

    test("the only note of links.json deleted: stale, not current", async () => {
      await built();
      await writeNotes(deps, {
        notes: [{ paper: B, card: "e-main", note: "B restates A more strongly." }],
        expectedFingerprint: fingerprint(),
      });
      await rebuild();
      expect(await state()).toMatchObject({ state: "current" });
      await writeNotes(deps, { notes: [], expectedFingerprint: fingerprint() });
      expect(await audit()).toEqual([{ kind: "member_changed", key: B, what: "audit" }]);
    });

    test("the audit of reading.json deleted: stale", async () => {
      await built();
      edit(A, "reading.json", (v) => {
        v.audit = [{ cards: ["e-main"], note: "The abstract departs from the body." }];
      });
      await rebuild();
      expect(await state()).toMatchObject({ state: "current" });
      edit(A, "reading.json", (v) => {
        v.audit = [];
      });
      expect(await audit()).toEqual([{ kind: "member_changed", key: A, what: "audit" }]);
    });

    test("two notes on one card, the second deleted: stale", async () => {
      await built();
      await writeNotes(deps, {
        notes: [
          { paper: B, card: "e-main", note: "First." },
          { paper: B, card: "e-main", note: "Second." },
        ],
        expectedFingerprint: fingerprint(),
      });
      await rebuild();
      expect(await state()).toMatchObject({ state: "current" });
      await writeNotes(deps, {
        notes: [{ paper: B, card: "e-main", note: "First." }],
        expectedFingerprint: fingerprint(),
      });
      expect(await audit()).toEqual([{ kind: "member_changed", key: B, what: "audit" }]);
    });

    test("the cycle note merge appends for a real cross-paper cycle does not make it stale", async () => {
      await built();
      await writeLinks(deps, {
        links: [
          { from: { paper: A, card: "e-main" }, to: { paper: B, card: "e-main" }, role: "grounds" },
          { from: { paper: B, card: "e-main" }, to: { paper: A, card: "e-main" }, role: "grounds" },
        ],
        expectedFingerprint: fingerprint(),
      });
      const result = await rebuild();
      expect(result.cycles).toHaveLength(1);
      const library = JSON.parse(readFileSync(join(libraryDir, "library.json"), "utf8"));
      expect(JSON.stringify(library.arguments)).toContain("Circular dependency across papers");
      expect(await state()).toMatchObject({ state: "current" });
    });

    test("an extra note that is not a cycle note, appended by hand to library.json, is stale", async () => {
      await built();
      const file = join(libraryDir, "library.json");
      const library = JSON.parse(readFileSync(file, "utf8"));
      library.arguments[0].audit.push("Something added by hand.");
      writeFileSync(file, json(library));
      expect(await audit()).toEqual(
        expect.arrayContaining([expect.objectContaining({ kind: "member_changed", what: "audit" })])
      );
    });
  });

  test("no library.json: absent; a broken one: unreadable; read never writes or rebuilds", async () => {
    paper(A);
    await add(KNOWN_WORK_ID);
    expect(await state()).toEqual({ state: "absent" });
    const before = readdirSync(libraryDir).sort();
    await read();
    expect(readdirSync(libraryDir).sort()).toEqual(before);
    writeFileSync(join(libraryDir, "library.json"), "nope");
    expect(await state()).toEqual({ state: "unreadable", reason: "not_json" });
    expect(readFileSync(join(libraryDir, "library.json"), "utf8")).toBe("nope");
  });
});

describe("a member's dir is the one folder read, checked and merged", () => {
  const writeList = (papers: object[], extra: object = {}) =>
    writeFileSync(join(libraryDir, "links.json"), json({ papers, links: [], notes: [], ...extra }));
  const edit = (dir: string, file: string, change: (v: Record<string, unknown>) => void) => {
    const path = join(libraryDir, dir, file);
    const value = JSON.parse(readFileSync(path, "utf8"));
    change(value);
    writeFileSync(path, json(value));
  };
  const reasonsOf = async () => {
    const s = (await read()).library;
    return s.state === "stale" ? s.reasons : s.state;
  };
  const firstClaim = (v: Record<string, unknown>, text: string) => {
    const first = (v.arguments as { claim: string }[])[0];
    if (first) first.claim = text;
  };

  test("a dir that names another folder inside the library: that folder makes it stale, the key's folder is not looked at", async () => {
    paper("other-folder", "Other");
    paper(A, "The key folder");
    paper(B);
    writeList([
      { key: A, dir: "other-folder" },
      { key: B, dir: B },
    ]);
    await rebuild();
    expect(await reasonsOf()).toBe("current");
    edit(A, "argument.json", (v) => firstClaim(v, "Changed in the wrong folder."));
    expect(await reasonsOf()).toBe("current");
    edit("other-folder", "argument.json", (v) => firstClaim(v, "Changed in the member's folder."));
    expect(await reasonsOf()).toEqual([{ kind: "member_changed", key: A, what: "arguments" }]);
  });

  test("a member whose check cannot run is left out by read as rebuild leaves it out, not reported as a missing member", async () => {
    paper(A);
    paper(B);
    writeList([{ key: A, dir: A }]);
    await rebuild();
    writeList([
      { key: A, dir: A },
      { key: B, dir: B },
    ]);
    const without = await readArgumentLibrary({ ...deps, sci: undefined });
    expect(without.ok && without.members[1]?.leftOut).toMatchObject({
      reason: "check_unavailable",
    });
    expect(without.ok && without.library).toMatchObject({ state: "current" });
    const rebuilt = await rebuildLibrary({
      ...deps,
      sci: { run: async () => ({ ok: false, status: "rejected", detail: "no" }) } as never,
    });
    expect(rebuilt).toMatchObject({
      ok: false,
      status: "rejected",
      detail: expect.stringContaining("check_unavailable"),
    });
  });

  test("a dir that is absolute, has .., or goes through a link: the member is left out with its own reason, the others merge, and read agrees with rebuild", async () => {
    paper(A);
    const copyPaper = (to: string) => {
      mkdirSync(to, { recursive: true });
      cpSync(join(libraryDir, A), to, { recursive: true });
    };
    copyPaper(join(root, "outside-abs"));
    copyPaper(join(dataDir, "outside-dd"));
    copyPaper(join(root, "outside-ln"));
    symlinkSync(join(root, "outside-ln"), join(libraryDir, "linked"));
    writeList(
      [
        { key: A, dir: A },
        { key: "abskey", dir: join(root, "outside-abs") },
        { key: "ddkey", dir: "../outside-dd" },
        { key: "lnkey", dir: "linked" },
      ],
      {
        links: [
          {
            from: { paper: A, card: "e-main" },
            to: { paper: "lnkey", card: "e-main" },
            role: "grounds",
          },
        ],
        notes: [{ paper: "abskey", card: "e-main", note: "A note on a member that is left out." }],
      }
    );
    const before = await read();
    for (const key of ["abskey", "ddkey", "lnkey"])
      expect(before.members.find((m) => m.key === key)?.leftOut).toMatchObject({
        reason: "dir_outside_library",
      });
    const result = await rebuild();
    expect(result.included).toEqual([A]);
    expect(result.excluded.map((e) => [e.key, e.leftOut.reason])).toEqual([
      ["abskey", "dir_outside_library"],
      ["ddkey", "dir_outside_library"],
      ["lnkey", "dir_outside_library"],
    ]);
    expect(result.droppedLinks).toBe(1);
    expect(result.droppedNotes).toBe(1);
    expect(
      JSON.parse(readFileSync(join(libraryDir, "library.json"), "utf8")).papers.map(
        (p: { key: string }) => p.key
      )
    ).toEqual([A]);
    // read agrees: current, and it lists the same members as left out, for the same reason
    const after = await read();
    expect(after.library).toMatchObject({ state: "current" });
    expect(after.members.filter((m) => m.leftOut).map((m) => [m.key, m.leftOut?.reason])).toEqual(
      result.excluded.map((e) => [e.key, e.leftOut.reason])
    );
  });
});

describe("read", () => {
  test("members with their Work, why one is not in library.json, counts, shorts and writing", async () => {
    paper(A);
    paper(B, "B", { reading: null });
    await add(KNOWN_WORK_ID);
    await add(B_WORK);
    mkdirSync(join(libraryDir, "shorts"), { recursive: true });
    writeFileSync(join(libraryDir, "shorts", `${A}.md`), "short");
    const state = await read();
    expect(state.stats).toMatchObject({
      members: 2,
      inLibrary: 0,
      leftOut: 1,
      links: 0,
      notes: 0,
      cards: null,
    });
    expect(state.members[0]).toMatchObject({
      key: A,
      workId: KNOWN_WORK_ID,
      inLibrary: null,
      leftOut: { reason: "not_rebuilt" },
    });
    expect(state.members[1]).toMatchObject({
      key: B,
      workId: B_WORK,
      leftOut: { reason: "check_failed" },
    });
    expect(state.shorts).toEqual([`${A}.md`]);
    expect(state.writing).toEqual([]);
    expect(state.linkList).toEqual({ state: "ok", fingerprint: fingerprint() });
  });

  test("a shorts/ that cannot be listed is said so, not shown as empty; only a missing folder is empty", async () => {
    paper(A);
    await add(KNOWN_WORK_ID);
    expect(await read()).toMatchObject({ shorts: [], writing: [] });
    expect(await read()).not.toHaveProperty("unreadableFolders");
    writeFileSync(join(libraryDir, "shorts"), "a file where the folder should be");
    mkdirSync(join(libraryDir, "writing"));
    expect(await read()).toMatchObject({ shorts: [], writing: [], unreadableFolders: ["shorts"] });
  });

  test("a library.json of a version this build does not know is unknown, never current", async () => {
    paper(A);
    await add(KNOWN_WORK_ID);
    await rebuild();
    expect((await read()).library).toMatchObject({ state: "current" });
    const file = join(libraryDir, "library.json");
    const library = JSON.parse(readFileSync(file, "utf8"));
    library.version = 2;
    writeFileSync(file, json(library));
    expect((await read()).library).toMatchObject({
      state: "unknown",
      problem: "unknown_version",
      version: 2,
    });
  });

  test("a member whose Work is gone is listed with no Work; with no scripts the check is said to be unavailable", async () => {
    paper(A);
    writeFileSync(
      join(libraryDir, "links.json"),
      json({
        papers: [
          { key: "ghost2020", dir: "ghost2020" },
          { key: A, dir: A },
        ],
        links: [],
        notes: [],
      })
    );
    const state = await readArgumentLibrary({ ...deps, sci: undefined });
    expect(state.ok && state.members[0]).toMatchObject({
      key: "ghost2020",
      workId: null,
      leftOut: { reason: "check_unavailable" },
    });
  });
});

describe("references", () => {
  test("a key and a card are counted in proposals and Papers; an unreadable file is unknown", async () => {
    const put = (path: string, content: string) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    };
    put(
      "proposals/p/round-1.json",
      json({
        version: 1,
        name: "p",
        round: 1,
        cards: [
          { id: `${A}:e-main`, kind: "library" },
          { id: "V1", kind: "verification", design: `uses \`${A}:n-x\`` },
        ],
        edges: [],
      })
    );
    put(
      "papers/x/argument.json",
      json({
        version: 1,
        paper: { id: "x", title: "X" },
        arguments: [
          {
            id: "n-a",
            grounds: [{ text: "t", source: `${A}:e-main` }],
            sources: [`${A}:e-main`],
            claim: `see \`${A}:e-main\``,
          },
        ],
        figures: [],
        edges: [],
      })
    );
    put("papers/bad/argument.json", "{");
    const key = countReferences(deps, A);
    expect(key).toMatchObject({ ok: true });
    expect(key.ok && key.references).toMatchObject({ known: 5, unknown: 1 });
    const card = countReferences(deps, `${A}:e-main`);
    expect(card.ok && card.references).toMatchObject({ known: 4, unknown: 1 });
    expect(countReferences(deps, "")).toMatchObject({ ok: false, status: "invalid" });
  });
});

describe("remove_member through the CLI's card channel", () => {
  async function setUp() {
    paper(A);
    paper(B);
    await add(KNOWN_WORK_ID);
    await add(B_WORK);
    await writeLinks(deps, {
      links: [
        { from: { paper: A, card: "e-main" }, to: { paper: B, card: "e-main" }, role: "grounds" },
      ],
      expectedFingerprint: fingerprint(),
    });
    await writeNotes(deps, {
      notes: [
        { paper: B, card: "e-main", note: "n" },
        { paper: A, card: "e-main", note: "m" },
      ],
      expectedFingerprint: fingerprint(),
    });
    mkdirSync(join(root, "proposals", "p"), { recursive: true });
    writeFileSync(
      join(root, "proposals", "p", "round-1.json"),
      json({ version: 1, cards: [{ id: `${A}:e-main`, kind: "library" }], edges: [] })
    );
  }
  const remove = (runtime: object, key = A, expected: string | null = fingerprint()) =>
    ARGUMENT_LIBRARY_HANDLERS["argument_library.remove_member"](
      { library: {} as never, argumentLibrary: deps, ...runtime } as never,
      { key, expectedFingerprint: expected },
      {}
    );

  test("approved: the member, its links and notes leave; the card carried the numbers; the paper's own folder stays", async () => {
    await setUp();
    const asked: unknown[] = [];
    const settle = vi.fn();
    const runtime = {
      confirm: {
        ask: (input: { card: unknown }) => {
          asked.push(input.card);
          return Promise.resolve({ answer: "approved", settle });
        },
      },
    };
    const result = await remove(runtime);
    expect(result).toMatchObject({
      ok: true,
      status: "ok",
      members: 1,
      links: 0,
      notes: 1,
      removed: { key: A, links: 1, notes: 1, references: { known: 1, unknown: 0 } },
    });
    expect(asked).toEqual([
      expect.objectContaining({
        action: "argument_library_remove_member",
        label: A,
        links: 1,
        notes: 1,
        references: expect.objectContaining({ known: 1 }),
      }),
    ]);
    expect(settle).toHaveBeenCalledOnce();
    expect(JSON.parse(readFileSync(join(libraryDir, "links.json"), "utf8"))).toEqual({
      papers: [{ key: B, dir: B }],
      links: [],
      notes: [{ paper: B, card: "e-main", note: "n" }],
    });
    expect(existsSync(join(libraryDir, A, "argument.json"))).toBe(true);
  });

  test("denied: nothing changes. Not a member, or a stale fingerprint: answered without asking. No workbench: workbench_required", async () => {
    await setUp();
    const before = readFileSync(join(libraryDir, "links.json"), "utf8");
    const deny = {
      confirm: { ask: () => Promise.resolve({ answer: "denied", settle: () => {} }) },
    };
    expect(await remove(deny)).toMatchObject({ ok: false, status: "denied" });
    const never = { confirm: { ask: vi.fn() } };
    expect(await remove(never, "nobody")).toMatchObject({ ok: false, status: "not_found" });
    expect(await remove(never, A, "0".repeat(64))).toMatchObject({ ok: false, status: "conflict" });
    expect(never.confirm.ask).not.toHaveBeenCalled();
    expect(await remove({})).toMatchObject({ ok: false, status: "workbench_required" });
    expect(readFileSync(join(libraryDir, "links.json"), "utf8")).toBe(before);
  });

  test("the references changed while the card waited: expired, nothing removed", async () => {
    await setUp();
    const before = readFileSync(join(libraryDir, "links.json"), "utf8");
    const runtime = {
      confirm: {
        ask: () => {
          writeFileSync(
            join(root, "proposals", "p", "round-2.json"),
            json({ version: 1, cards: [{ id: `${A}:e-main`, kind: "library" }], edges: [] })
          );
          return Promise.resolve({ answer: "approved", settle: () => {} });
        },
      },
    };
    expect(await remove(runtime)).toMatchObject({ ok: false, status: "expired" });
    expect(readFileSync(join(libraryDir, "links.json"), "utf8")).toBe(before);
  });
});

describe("remove_member: what is looked at again after the click (changed, or an error when it cannot be read)", () => {
  async function setUp() {
    paper(A);
    paper(B);
    await add(KNOWN_WORK_ID);
    await add(B_WORK);
    mkdirSync(join(root, "proposals", "p"), { recursive: true });
    writeFileSync(
      join(root, "proposals", "p", "round-1.json"),
      json({ version: 1, cards: [{ id: `${A}:e-main`, kind: "library" }], edges: [] })
    );
  }
  const kind = () =>
    createConfirmationKinds({ argumentLibrary: deps } as unknown as Workbench)
      .argument_library_remove_member;
  /** The card for removing A as it is now, and what the click's check says of it later. */
  function card() {
    const described = describeRemoval(deps, A, fingerprint());
    if (!described.ok) throw new Error(described.answer.detail);
    return confirmationCard(
      kind() as never,
      "c1",
      "r1",
      copilotRequestOf(removalCard(described.impact), "call") as never
    );
  }
  const check = (shown: ReturnType<typeof card>) => kind().check(shown as never);
  const linksFile = () => join(libraryDir, "links.json");

  test("nothing changed: valid; the link list or the references changed, or the list is gone: changed", async () => {
    await setUp();
    expect(await check(card())).toBe("valid");
    const shown = card();
    writeFileSync(
      join(root, "proposals", "p", "round-2.json"),
      json({ version: 1, cards: [], edges: [] })
    );
    expect(await check(shown)).toBe("valid"); // a file without a citation does not move the count
    writeFileSync(
      join(root, "proposals", "p", "round-2.json"),
      json({ version: 1, cards: [{ id: `${A}:e-main`, kind: "library" }], edges: [] })
    );
    expect(await check(shown)).toBe("changed");
    const second = card();
    await writeNotes(deps, {
      notes: [{ paper: B, card: "e-main", note: "n" }],
      expectedFingerprint: fingerprint(),
    });
    expect(await check(second)).toBe("changed");
    const third = card();
    rmSync(linksFile());
    expect(await check(third)).toBe("changed");
  });

  test("a link list that cannot be read is a system error, never a change (and so is one that is not usable)", async () => {
    await setUp();
    const shown = card();
    const bytes = readFileSync(linksFile());
    rmSync(linksFile());
    mkdirSync(linksFile()); // EISDIR on read
    expect(await check(shown)).toEqual({ error: expect.stringContaining("could not be read") });
    rmSync(linksFile(), { recursive: true });
    writeFileSync(linksFile(), "{ not json");
    expect(await check(shown)).toEqual({ error: expect.stringContaining("not valid JSON") });
    writeFileSync(linksFile(), bytes);
    expect(await check(shown)).toBe("valid");
  });

  test("a proposal or Paper file that can no longer be read moves the count's unknown figure: that is a change the card told of", async () => {
    await setUp();
    const shown = card();
    rmSync(join(root, "proposals", "p", "round-1.json"));
    mkdirSync(join(root, "proposals", "p", "round-1.json")); // a folder named like a round file: unknown
    expect(await check(shown)).toBe("changed");
  });

  test("the literature library cannot be read: the card says the Work is unknown; a card that knew the Work gets an error, not a change", async () => {
    await setUp();
    const known = card();
    expect(known).toMatchObject({ work: { id: KNOWN_WORK_ID } });
    expect(known).toMatchObject({ workUnknown: false });
    const works = join(dataDir, "library", "library.json");
    const good = readFileSync(works);
    writeFileSync(works, "{ not json");
    expect(await check(known)).toEqual({ error: expect.stringContaining("literature library") });
    const unknown = card();
    expect(unknown).toMatchObject({ work: null, workUnknown: true });
    expect(await check(unknown)).toBe("valid"); // unreadable then and now: what the card showed
    writeFileSync(works, good);
    expect(await check(unknown)).toBe("changed"); // readable now: the card's "unknown" is out of date
  });

  test("read does not call a Work 'none' when the literature library cannot be read", async () => {
    await setUp();
    expect((await read()).members.map((m) => [m.workId, m.workState])).toEqual([
      [KNOWN_WORK_ID, "found"],
      [B_WORK, "found"],
    ]);
    writeFileSync(join(dataDir, "library", "library.json"), "{ not json");
    expect((await read()).members.map((m) => [m.workId, m.workState])).toEqual([
      [null, "unreadable"],
      [null, "unreadable"],
    ]);
  });

  test("through the CLI's card channel: the link list or the Works unreadable after the click answer error and remove nothing; a changed list answers expired", async () => {
    await setUp();
    const remove = (during: () => void) =>
      ARGUMENT_LIBRARY_HANDLERS["argument_library.remove_member"](
        {
          library: {} as never,
          argumentLibrary: deps,
          confirm: {
            ask: () => {
              during();
              return Promise.resolve({ answer: "approved", settle: () => {} });
            },
          },
        } as never,
        { key: A, expectedFingerprint: fingerprint() },
        {}
      );
    const before = readFileSync(linksFile());
    expect(
      await remove(() => {
        rmSync(linksFile());
        mkdirSync(linksFile());
      })
    ).toMatchObject({ ok: false, status: "error" });
    rmSync(linksFile(), { recursive: true });
    writeFileSync(linksFile(), before);
    const works = join(dataDir, "library", "library.json");
    const good = readFileSync(works);
    expect(await remove(() => writeFileSync(works, "{ not json"))).toMatchObject({
      ok: false,
      status: "error",
      detail: expect.stringContaining("literature library"),
    });
    writeFileSync(works, good);
    expect(
      await remove(() => {
        writeFileSync(linksFile(), json({ ...JSON.parse(before.toString()), note: "changed" }));
      })
    ).toMatchObject({ ok: false, status: "expired" });
    expect(readdirSync(libraryDir).filter((n) => n.startsWith("."))).toEqual([]);
    expect(JSON.parse(readFileSync(linksFile(), "utf8")).papers).toHaveLength(2);
  });
});

describe("the operations without an argument library", () => {
  test("a runtime that has none answers unavailable, not a crash", async () => {
    const answer = await ARGUMENT_LIBRARY_HANDLERS["argument_library.read"](
      { library: {} as never } as never,
      {},
      {}
    );
    expect(answer).toMatchObject({ ok: false, status: "unavailable" });
  });
});
