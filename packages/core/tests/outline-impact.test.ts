/**
 * What a change to a Paper's graph does to the Versions' outlines (ticket 22): the count of outline entries that list the cards
 * that go dangling, in its three states, on hand-made `papers/<paper>/vN/` trees; and that nothing under `papers/` changes.
 */
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PAPER_LIMITS } from "@argelanderspace/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { outlineImpact } from "../src/research/outline-impact.js";
import { parseVersionOutline, readVersionFiles } from "../src/research/versions.js";

const tmp: string[] = [];
const project = () => {
  const dir = mkdtempSync(join(tmpdir(), "aspace-outline-impact-"));
  tmp.push(dir);
  mkdirSync(join(dir, "papers", "alpha"), { recursive: true });
  return dir;
};
afterEach(() => {
  for (const dir of tmp.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const isRoot = typeof process.getuid === "function" && process.getuid() === 0;

const entry = (id: string, cards: string, extra = "") =>
  `#### ${id}\ncards: ${cards}\nbudget: 80-120\n- say it${extra}\n`;
const outline = (...sections: [string, string[]][]) =>
  sections.map(([title, entries]) => `## ${title} · results\n\n${entries.join("\n")}`).join("\n");
const put = (root: string, version: string, text: string) => {
  mkdirSync(join(root, "papers", "alpha", version), { recursive: true });
  writeFileSync(join(root, "papers", "alpha", version, "outline.md"), text);
};

/** Every file under `dir` with its bytes, for "nothing changed". */
function snapshot(dir: string): string {
  const out: string[] = [];
  const walk = (d: string, rel: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p, `${rel}${name}/`);
      else out.push(`${rel}${name}:${readFileSync(p).toString("hex")}`);
    }
  };
  walk(dir, "");
  return out.join("\n");
}

describe("outlineImpact: an exact count", () => {
  it("counts the entries that list a card, per Version, final first then newest first", async () => {
    const root = project();
    put(root, "v1", outline(["Intro", [entry("a", "r-width (Claim)"), entry("b", "none")]]));
    put(
      root,
      "v2",
      outline(["Intro", [entry("a", "r-width, e-x")]], ["Results", [entry("c", "e-x (Grounds)")]])
    );
    put(
      root,
      "v3",
      outline(["Results", [entry("c", "r-width (Claim), e-x"), entry("d", "r-other")]])
    );
    put(root, "final", outline(["Results", [entry("c", "r-width")]]));
    const impact = await outlineImpact(root, "alpha", ["r-width", "e-x"]);
    expect(impact.state).toBe("exact");
    expect(impact.count).toBe(5);
    expect(impact.versions).toEqual([
      { version: "final", count: 1 },
      { version: "v3", count: 1 },
      { version: "v2", count: 2 },
      { version: "v1", count: 1 },
    ]);
    expect(impact.unread).toEqual([]);
    // an entry that lists two of the asked cards is one entry
    expect(impact.entries.find((e) => e.version === "v3")).toMatchObject({
      id: "c",
      section: "Results",
      cards: ["r-width", "e-x"],
    });
  });

  it("agrees with parseVersionOutline on what lists a card", async () => {
    const root = project();
    const text = outline(
      ["One", [entry("a", "r-x (Claim, Grounds), r-y"), entry("b", "—"), entry("c", "e-z")]],
      ["Two", [entry("d", "r-y")]]
    );
    put(root, "v1", text);
    const parsed = parseVersionOutline(text);
    const expected = parsed.entries.filter((e) => e.cards.some((c) => c.id === "r-y")).length;
    const impact = await outlineImpact(root, "alpha", ["r-y"]);
    expect(impact.count).toBe(expected);
    expect(impact.count).toBe(2);
  });

  it("says 0 exactly when no outline lists the cards, and when no Version has an outline", async () => {
    const root = project();
    put(root, "v1", outline(["One", [entry("a", "e-z")]]));
    mkdirSync(join(root, "papers", "alpha", "v2")); // no outline.md: no entries, not unread
    expect(await outlineImpact(root, "alpha", ["r-x"])).toMatchObject({
      state: "exact",
      count: 0,
      versions: [],
      unread: [],
    });
    const bare = project();
    expect(await outlineImpact(bare, "alpha", ["r-x"])).toMatchObject({ state: "exact", count: 0 });
  });

  it("asks nothing and opens nothing for no ids", async () => {
    const root = project();
    put(root, "v1", "\u0000binary");
    expect(await outlineImpact(root, "alpha", [])).toMatchObject({
      state: "exact",
      count: 0,
      unread: [],
    });
  });

  it("lists a bounded number of entries and counts the rest", async () => {
    const root = project();
    const many = Array.from({ length: PAPER_LIMITS.maxImpactEntries + 7 }, (_, i) =>
      entry(`s${i}`, "r-x")
    );
    put(root, "v1", outline(["One", many]));
    const impact = await outlineImpact(root, "alpha", ["r-x"]);
    expect(impact.count).toBe(PAPER_LIMITS.maxImpactEntries + 7);
    expect(impact.entries).toHaveLength(PAPER_LIMITS.maxImpactEntries);
    expect(impact.entriesOmitted).toBe(7);
    expect(impact.state).toBe("exact");
  });
});

describe("outlineImpact: at least, naming the Versions not read", () => {
  it("a Version whose outline is a link, not text, a folder, or not a file", async () => {
    const root = project();
    put(root, "v1", outline(["One", [entry("a", "r-x")]]));
    put(root, "v2", "x");
    rmSync(join(root, "papers", "alpha", "v2", "outline.md"));
    writeFileSync(
      join(root, "papers", "alpha", "target.md"),
      outline(["One", [entry("a", "r-x")]])
    );
    symlinkSync(
      join(root, "papers", "alpha", "target.md"),
      join(root, "papers", "alpha", "v2", "outline.md")
    );
    put(root, "v3", "\u0000\u0001 not text");
    mkdirSync(join(root, "papers", "alpha", "v4", "outline.md"), { recursive: true }); // a folder named outline.md
    symlinkSync(join(root, "papers", "alpha", "v1"), join(root, "papers", "alpha", "v5")); // a Version that is a link
    const impact = await outlineImpact(root, "alpha", ["r-x"]);
    expect(impact.state).toBe("at_least");
    expect(impact.count).toBe(1);
    expect(Object.fromEntries(impact.unread.map((u) => [u.version, u.reason]))).toEqual({
      v5: "folder",
      v4: "unreadable",
      v3: "not_utf8",
      v2: "unreadable",
    });
  });

  it.skipIf(isRoot)("a file the system refuses to read", async () => {
    const root = project();
    put(root, "v1", outline(["One", [entry("a", "r-x")]]));
    const file = join(root, "papers", "alpha", "v1", "outline.md");
    chmodSync(file, 0o000);
    try {
      const impact = await outlineImpact(root, "alpha", ["r-x"]);
      expect(impact).toMatchObject({
        state: "at_least",
        count: 0,
        unread: [{ version: "v1", reason: "unreadable" }],
      });
    } finally {
      chmodSync(file, 0o644);
    }
  });

  it("a file with several hard links is refused, not read", async () => {
    const root = project();
    put(root, "v1", outline(["One", [entry("a", "r-x")]]));
    linkSync(join(root, "papers", "alpha", "v1", "outline.md"), join(root, "elsewhere.md"));
    const impact = await outlineImpact(root, "alpha", ["r-x"]);
    expect(impact.state).toBe("at_least");
    expect(impact.unread).toEqual([{ version: "v1", reason: "unreadable" }]);
  });

  it("an outline over its size limit", async () => {
    const root = project();
    put(
      root,
      "v1",
      `${outline(["One", [entry("a", "r-x")]])}\n${"x".repeat(PAPER_LIMITS.versionTextMaxBytes)}`
    );
    expect(await outlineImpact(root, "alpha", ["r-x"])).toMatchObject({
      state: "at_least",
      unread: [{ version: "v1", reason: "too_large" }],
    });
  });

  it("an outline cut at the entry limit counts what was read and says it was cut", async () => {
    const root = project();
    const many = Array.from({ length: PAPER_LIMITS.maxOutlineEntries + 5 }, (_, i) =>
      entry(`s${i}`, "r-x")
    );
    put(root, "v1", outline(["One", many]));
    const impact = await outlineImpact(root, "alpha", ["r-x"]);
    expect(impact.state).toBe("at_least");
    expect(impact.count).toBe(PAPER_LIMITS.maxOutlineEntries);
    expect(impact.unread).toEqual([{ version: "v1", reason: "entries_cut" }]);
  });

  it("Versions past the examined newest ones (olderOmitted)", async () => {
    const root = project();
    for (let n = 1; n <= PAPER_LIMITS.maxVersions + 3; n++)
      put(root, `v${n}`, n <= 3 ? outline(["One", [entry("a", "r-x")]]) : "");
    const impact = await outlineImpact(root, "alpha", ["r-x"]);
    expect(impact).toMatchObject({ state: "at_least", olderOmitted: 3, count: 0 });
  });

  it("a Paper folder holding more entries than are listed", async () => {
    const root = project();
    put(root, "v1", outline(["One", [entry("a", "r-x")]]));
    for (let i = 0; i < PAPER_LIMITS.maxEntries + 5; i++)
      writeFileSync(join(root, "papers", "alpha", `f${i}`), "");
    const impact = await outlineImpact(root, "alpha", ["r-x"]);
    expect(impact.state).toBe("at_least");
    expect(impact.listingCut).toBe(true);
  });

  it("past the total byte budget the Versions left are named, not guessed", async () => {
    const root = project();
    const chunk = "x".repeat(PAPER_LIMITS.versionTextMaxBytes - 4096);
    for (let n = 1; n <= 18; n++)
      put(root, `v${n}`, `${outline(["One", [entry("a", "r-x")]])}\n<!-- ${chunk} -->`);
    const impact = await outlineImpact(root, "alpha", ["r-x"]);
    expect(impact.state).toBe("at_least");
    expect(impact.unread.length + (impact.unreadOmitted ?? 0)).toBeGreaterThan(0);
    expect(impact.unread[0]?.reason).toBe("budget");
    expect(impact.count).toBeGreaterThan(0);
  });

  it("names at most maxImpactUnread Versions and counts the rest", async () => {
    const root = project();
    for (let n = 1; n <= PAPER_LIMITS.maxImpactUnread + 4; n++) put(root, `v${n}`, "\u0000");
    const impact = await outlineImpact(root, "alpha", ["r-x"]);
    expect(impact.unread).toHaveLength(PAPER_LIMITS.maxImpactUnread);
    expect(impact.unreadOmitted).toBe(4);
  });
});

describe("outlineImpact: not known", () => {
  it("when the Paper's folder cannot be listed", async () => {
    if (isRoot) return;
    const root = project();
    put(root, "v1", outline(["One", [entry("a", "r-x")]]));
    chmodSync(join(root, "papers", "alpha"), 0o000);
    try {
      const impact = await outlineImpact(root, "alpha", ["r-x"]);
      expect(impact.state).toBe("unknown");
      expect(impact.count).toBeUndefined();
    } finally {
      chmodSync(join(root, "papers", "alpha"), 0o755);
    }
  });

  it("when there is no such Paper", async () => {
    const root = project();
    expect((await outlineImpact(root, "nope", ["r-x"])).state).toBe("unknown");
  });
});

describe("outlineImpact: read only, bounded, not blocking", () => {
  it("changes nothing under papers/", async () => {
    const root = project();
    put(root, "v1", outline(["One", [entry("a", "r-x")]]));
    put(root, "final", outline(["One", [entry("a", "r-x")]]));
    const before = snapshot(join(root, "papers"));
    await outlineImpact(root, "alpha", ["r-x"]);
    expect(snapshot(join(root, "papers"))).toBe(before);
  });

  it("100 Versions of 2000 entries: the count is right, the loop is given back between Versions, and it finishes", async () => {
    const root = project();
    const entries = Array.from({ length: PAPER_LIMITS.maxOutlineEntries }, (_, i) =>
      entry(`s${i}`, i % 4 === 0 ? "r-x (Claim)" : "e-q")
    );
    const text = outline(["One", entries]);
    for (let n = 1; n <= PAPER_LIMITS.maxVersions; n++) put(root, `v${n}`, text);
    let turns = 0;
    const timer = setInterval(() => {
      turns += 1;
    }, 0);
    const t0 = performance.now();
    const impact = await outlineImpact(root, "alpha", ["r-x"]);
    const ms = performance.now() - t0;
    clearInterval(timer);
    const read = impact.versions.length;
    expect(read).toBe(PAPER_LIMITS.maxVersions);
    expect(impact.state).toBe("exact"); // 100 x ~100 KB is under the total byte budget
    expect(impact.count).toBe(read * (PAPER_LIMITS.maxOutlineEntries / 4));
    expect(turns).toBeGreaterThan(0);
    expect(ms).toBeLessThan(20000); // measured ~0.6 s; the bound only catches a runaway
  }, 60000);
});

describe("outlineImpact and the page's outline are upstream's on a byte-order mark (ticket 22 fix round)", () => {
  // upstream reads the file as `readFileSync(path, "utf-8")`, which keeps U+FEFF in the text: `\uFEFF#### id` on the first line is
  // not an entry for its `parseOutline`, so it is not one here either
  const cases: Record<string, string> = {
    bomEntryFirst: "\uFEFF#### a\ncards: r-a\n#### b\ncards: r-a\n",
    bomSectionFirst: "\uFEFF## A\n#### a\ncards: r-a\n",
    bomThenBlank: "\uFEFF\n## A\n#### a\ncards: r-a\n",
    noBom: "## A\n#### a\ncards: r-a\n",
  };
  for (const [name, text] of Object.entries(cases))
    it(`${name}: the same count as upstream's, and the same entries on the page`, async () => {
      const root = project();
      put(root, "v1", text);
      const script = join(
        dirname(fileURLToPath(import.meta.url)),
        "../../../sci-skills/skills/write-paper/scripts/paper.mjs"
      );
      // biome-ignore lint/suspicious/noExplicitAny: an untyped upstream module, exercised by name
      const up: any = await import(pathToFileURL(script).href);
      const raw = readFileSync(join(root, "papers", "alpha", "v1", "outline.md"), "utf-8");
      const theirs = up
        .parseOutline(raw)
        // biome-ignore lint/suspicious/noExplicitAny: upstream's entry
        .entries.filter((e: any) =>
          up.cardList(e.fields.cards).some((c: { id: string }) => c.id === "r-a")
        ).length;
      expect((await outlineImpact(root, "alpha", ["r-a"])).count).toBe(theirs);
      const page = readVersionFiles(root, "alpha", "v1");
      expect(page.ok && page.outline ? page.outline.entries.length : -1).toBe(
        up.parseOutline(raw).entries.length
      );
    });
});
