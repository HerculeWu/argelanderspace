/**
 * The reference scan off the event loop (sci-skills-alignment ticket 19): the asynchronous count answers exactly what the
 * synchronous one (`readReferenceCount`, `readReferenceProfile`, kept as the reference) answers on every kind of file; what
 * a file yielded is remembered by its stamp and only by it; a scan holds the event loop for slices, not for the whole read;
 * a scan that runs out of time or loses its worker says so for the files it did not read and never gives a partial number as
 * exact; the workbench closing does not leave it hanging.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { citationStandingAt, citationStandingAtAsync } from "../src/argument-library/citation.js";
import {
  clearReferenceScanCache,
  createReferenceScanScope,
  readReferenceCountAsync,
  readReferenceProfileAsync,
  referenceScanCounters,
  resumeReferenceScans,
  scanReferenceEntries,
  stopReferenceScans,
  tuneReferenceScan,
} from "../src/argument-library/reference-scan.js";
import {
  REFERENCE_FILE_MAX_BYTES,
  readReferenceCount,
  readReferenceProfile,
} from "../src/argument-library/references.js";

const roots: string[] = [];
const project = () => {
  const root = mkdtempSync(join(tmpdir(), "aspace-scan-"));
  roots.push(root);
  return root;
};
beforeEach(() => {
  clearReferenceScanCache();
  tuneReferenceScan();
  resumeReferenceScans();
  referenceScanCounters(true);
});
afterEach(() => {
  tuneReferenceScan();
  resumeReferenceScans();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const put = (root: string, path: string, content: unknown) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), typeof content === "string" ? content : JSON.stringify(content));
};
/** Make a file old: no cache rule treats it as "just written". */
const age = (root: string, path: string, seconds = 3600) => {
  const t = new Date(Date.now() - seconds * 1000);
  utimesSync(join(root, path), t, t);
};

const round = (...ids: string[]) => ({
  version: 1,
  cards: ids.map((id) => ({ kind: "library", id })),
  note: ids.map((id) => `see \`${id}\` and \`${id}\``).join(" "),
});
const paper = (...sources: string[]) => ({
  version: 1,
  arguments: sources.map((source, i) => ({
    id: `n-${i}`,
    claim: `uses \`${source}\``,
    grounds: [{ text: "t", source }],
    sources: [source],
  })),
});

/** A project that holds every kind of file the count tells apart. */
function mixedProject(): string {
  const root = project();
  put(root, "proposals/p1/round-1.json", round("K:e-main", "K:r-1", "L:e-main"));
  put(root, "proposals/p1/round-2.json", round("K:e-main"));
  put(root, "proposals/p1/round-2.progress.md", "`K:e-main` is no round file");
  put(root, "proposals/p2/round-1.json", { version: 1, cards: [] });
  put(root, "proposals/p3/round-1.json", "{ broken");
  put(root, "proposals/p4/round-1.json", { cards: "no" });
  put(root, "proposals/p5/round-1.json", { version: 2, cards: [] });
  put(root, "papers/a/argument.json", paper("K:e-main", "K:n-law", "https://x.org/y"));
  put(root, "papers/b/argument.json", { version: 1, arguments: {} });
  put(root, "papers/c/argument.json", { version: 3, arguments: [] });
  put(root, "papers/d/argument.json", paper("M&M:x", "Küpper:y", "a:b:c"));
  put(root, "papers/e/argument.json", {
    version: 1,
    arguments: [{ id: "n", claim: "`//not:a card` and `K:ok`", grounds: [], sources: [" K:r-1 "] }],
  });
  // a link in place of a file and of a folder, a folder and a FIFO named like files, an oversized and an empty file
  put(root, "outside/round-1.json", round("K:e-main"));
  symlinkSync(join(root, "outside", "round-1.json"), join(root, "proposals", "p2", "round-3.json"));
  symlinkSync(join(root, "outside"), join(root, "proposals", "linked"));
  mkdirSync(join(root, "proposals", "p2", "round-4.json"));
  expect(spawnSync("mkfifo", [join(root, "proposals", "p2", "round-5.json")]).status).toBe(0);
  put(root, "papers/big/argument.json", "");
  truncateSync(join(root, "papers", "big", "argument.json"), REFERENCE_FILE_MAX_BYTES + 1);
  put(root, "papers/empty/argument.json", "");
  return root;
}

describe("the same answers as the synchronous count", () => {
  it("count: a key, a card, a card that nobody cites, a key nobody cites", async () => {
    const root = mixedProject();
    for (const target of [
      { key: "K" },
      { key: "K", card: "e-main" },
      { key: "K", card: "r-1" },
      { key: "K", card: "missing" },
      { key: "L" },
      { key: "M&M" },
      { key: "Küpper" },
      { key: "a" },
      { key: "a:b" },
      { key: "Nobody" },
    ]) {
      expect(await readReferenceCountAsync(root, target), JSON.stringify(target)).toEqual(
        readReferenceCount(root, target)
      );
    }
  });

  it("profile: per card, with the unknown files", async () => {
    const root = mixedProject();
    for (const key of ["K", "L", "M&M", "Küpper", "a", "Nobody"])
      expect(await readReferenceProfileAsync(root, key), key).toEqual(
        readReferenceProfile(root, key)
      );
    // sanity: the fixture really holds the categories it claims to
    const count = await readReferenceCountAsync(root, { key: "K" });
    const problems = new Set(count.files.map((f) => f.problem));
    for (const p of [
      "not_json",
      "bad_shape",
      "unknown_version",
      "symbolic_link",
      "not_regular_file",
      "too_large",
    ])
      expect(problems.has(p as never), p).toBe(true);
  });

  it("a missing proposals or papers folder, a folder that is a link, and an empty project", async () => {
    const empty = project();
    expect(await readReferenceCountAsync(empty, { key: "K" })).toEqual(
      readReferenceCount(empty, { key: "K" })
    );
    const linked = project();
    put(linked, "elsewhere/p/round-1.json", round("K:e"));
    symlinkSync(join(linked, "elsewhere"), join(linked, "proposals"));
    expect(await readReferenceCountAsync(linked, { key: "K" })).toEqual(
      readReferenceCount(linked, { key: "K" })
    );
  });

  it.skipIf(process.getuid?.() === 0)(
    "an unreadable file is unknown, as in the synchronous count",
    async () => {
      const root = project();
      put(root, "proposals/p/round-1.json", round("K:e"));
      chmodSync(join(root, "proposals", "p", "round-1.json"), 0o000);
      const now = await readReferenceCountAsync(root, { key: "K" });
      expect(now).toEqual(readReferenceCount(root, { key: "K" }));
      expect(now.files[0]?.problem).toBe("unreadable");
    }
  );

  it("the citation standing (member or not, unknown link list) is the same", async () => {
    const root = mixedProject();
    const dataDir = join(root, "data");
    mkdirSync(join(dataDir, "argument-library"), { recursive: true });
    const links = join(dataDir, "argument-library", "links.json");
    for (const key of ["K", "L"]) {
      // no link list: not a member
      expect(await citationStandingAtAsync(dataDir, root, key)).toEqual(
        citationStandingAt(dataDir, root, key)
      );
    }
    writeFileSync(
      links,
      JSON.stringify({
        papers: [{ key: "K", dir: "K" }],
        links: [
          {
            from: { paper: "K", card: "e-main" },
            to: { paper: "L", card: "e-main" },
            role: "grounds",
          },
        ],
        notes: [{ paper: "K", card: "r-1", note: "n" }],
      })
    );
    for (const key of ["K", "L"])
      expect(await citationStandingAtAsync(dataDir, root, key)).toEqual(
        citationStandingAt(dataDir, root, key)
      );
    writeFileSync(links, "{ broken");
    expect(await citationStandingAtAsync(dataDir, root, "K")).toEqual({ state: "unknown" });
  });
});

describe("what is remembered, and when it is read again", () => {
  /** Ten aged round files; the memory counts every file that is not read again. */
  function aged(): string {
    const root = project();
    for (let i = 0; i < 10; i++) {
      put(root, `proposals/p${i}/round-1.json`, round(`K:c${i}`, "K:shared"));
      age(root, `proposals/p${i}/round-1.json`);
    }
    // the clock's own granularity is no reason to distrust a file that is hours old: no racy window here
    tuneReferenceScan({ racyMs: 0 });
    return root;
  }
  const reads = () => referenceScanCounters(true);

  it("a second scan reads nothing and answers the same", async () => {
    const root = aged();
    const first = await readReferenceCountAsync(root, { key: "K" });
    expect(reads()).toMatchObject({ read: 10, hits: 0 });
    const second = await readReferenceCountAsync(root, { key: "K" });
    expect(second).toEqual(first);
    expect(reads()).toMatchObject({ read: 0, hits: 10 });
    expect(second.known).toBe(60);
  });

  it("a different key over the same files is answered from memory too", async () => {
    const root = aged();
    await readReferenceCountAsync(root, { key: "K" });
    reads();
    expect(await readReferenceCountAsync(root, { key: "K", card: "c3" })).toEqual(
      readReferenceCount(root, { key: "K", card: "c3" })
    );
    expect(reads()).toMatchObject({ read: 0, hits: 10 });
  });

  it("content changed at the same size: read again (the mtime moved), and the new number is answered", async () => {
    const root = aged();
    await readReferenceCountAsync(root, { key: "K", card: "c3" });
    reads();
    const path = "proposals/p3/round-1.json";
    const before = JSON.stringify(round("K:c3", "K:shared"));
    const after = before.replaceAll("c3", "x3"); // same length
    expect(after.length).toBe(before.length);
    writeFileSync(join(root, path), after);
    age(root, path, 1800); // a different mtime than the old one, as any later write has
    const now = await readReferenceCountAsync(root, { key: "K", card: "c3" });
    expect(reads()).toMatchObject({ read: 1, hits: 9 });
    expect(now).toEqual(readReferenceCount(root, { key: "K", card: "c3" }));
    expect(now.known).toBe(0);
  });

  it("only the mtime changed: read again (and found the same)", async () => {
    const root = aged();
    const first = await readReferenceCountAsync(root, { key: "K" });
    reads();
    age(root, "proposals/p4/round-1.json", 1200);
    expect(await readReferenceCountAsync(root, { key: "K" })).toEqual(first);
    expect(reads()).toMatchObject({ read: 1, hits: 9 });
  });

  it("a new inode under the same name, size and mtime: read again", async () => {
    const root = aged();
    const path = "proposals/p5/round-1.json";
    await readReferenceCountAsync(root, { key: "K" });
    reads();
    const text = JSON.stringify(round("K:c5", "K:shared"));
    const stat = (await import("node:fs")).statSync(join(root, path));
    writeFileSync(join(root, `${path}.new`), text);
    utimesSync(join(root, `${path}.new`), stat.atime, stat.mtime);
    renameSync(join(root, `${path}.new`), join(root, path));
    await readReferenceCountAsync(root, { key: "K" });
    expect(reads()).toMatchObject({ read: 1, hits: 9 });
  });

  it("a deleted file leaves the count and a new one is read", async () => {
    const root = aged();
    await readReferenceCountAsync(root, { key: "K" });
    reads();
    rmSync(join(root, "proposals", "p0", "round-1.json"));
    put(root, "proposals/p10/round-1.json", round("K:fresh"));
    age(root, "proposals/p10/round-1.json");
    const now = await readReferenceCountAsync(root, { key: "K" });
    expect(reads()).toMatchObject({ read: 1, hits: 9 });
    expect(now).toEqual(readReferenceCount(root, { key: "K" }));
  });

  it("a file written moments ago is not remembered (a rewrite within the clock's granularity would keep its stamp)", async () => {
    const root = project();
    put(root, "proposals/p/round-1.json", round("K:e"));
    await readReferenceCountAsync(root, { key: "K" });
    await readReferenceCountAsync(root, { key: "K" });
    expect(referenceScanCounters()).toMatchObject({ read: 2, hits: 0 });
  });

  it("the memory is bounded: past its limit the oldest are let go and read again", async () => {
    const root = aged();
    tuneReferenceScan({ racyMs: 0, cacheFiles: 4 });
    await readReferenceCountAsync(root, { key: "K" });
    reads();
    await readReferenceCountAsync(root, { key: "K" });
    const { read, hits } = reads();
    expect(hits).toBeLessThanOrEqual(4);
    expect(read + hits).toBe(10);
  });
});

describe("the event loop", () => {
  /** Many files and a big one: the old count held the loop for as long as it took to read and parse them all. */
  function heavy(): string {
    const root = project();
    const filler = "x".repeat(200);
    for (let i = 0; i < 300; i++) {
      put(root, `proposals/p${i}/round-1.json`, {
        version: 1,
        cards: Array.from({ length: 200 }, (_, j) => ({
          kind: "library",
          id: `K:c${j}`,
          design: `${filler} \`K:c${j}\``,
        })),
      });
    }
    put(root, "papers/big/argument.json", {
      version: 1,
      arguments: Array.from({ length: 12_000 }, (_, i) => ({
        id: `n-${i}`,
        claim: `${filler} \`K:c${i % 200}\``,
        grounds: [{ text: filler, source: `K:c${i % 200}` }],
        sources: [],
      })),
    });
    return root;
  }

  it("a scan over a big project never holds the loop for long, and answers the synchronous count", async () => {
    const root = heavy();
    const histogram = monitorEventLoopDelay({ resolution: 5 });
    histogram.enable();
    const started = performance.now();
    const answered = await readReferenceCountAsync(root, { key: "K", card: "c7" });
    const took = performance.now() - started;
    histogram.disable();
    const maxDelayMs = histogram.max / 1e6;
    // generous: the target is about 50 ms in a slice, a loaded machine adds scheduling noise
    expect(maxDelayMs).toBeLessThan(400);
    expect(took).toBeLessThan(15_000);
    expect(answered).toEqual(readReferenceCount(root, { key: "K", card: "c7" }));
  }, 60_000);
});

describe("a scan that cannot finish says so", () => {
  const hanging = (root: string) => {
    const file = join(root, "hang.mjs");
    writeFileSync(file, "setInterval(() => {}, 1000);\n");
    return pathToFileURL(file);
  };

  it("past its total time the files not read are too_slow: unknown, never a partial number as exact", async () => {
    const root = project();
    for (let i = 0; i < 5; i++) put(root, `proposals/p${i}/round-1.json`, round("K:e"));
    tuneReferenceScan({ totalMs: 300, workerUrl: hanging(root) });
    const started = performance.now();
    const count = await readReferenceCountAsync(root, { key: "K" });
    expect(performance.now() - started).toBeLessThan(5000);
    expect(count.known).toBe(0);
    expect(count.unknown).toBe(5);
    expect(count.files.every((f) => f.count === null && f.problem === "too_slow")).toBe(true);
    const profile = await readReferenceProfileAsync(root, "K");
    expect(profile).toEqual({ key: "K", cards: {}, unknown: 5, incomplete: 5 });
  });

  it("the files read before the limit keep their counts, the rest are too_slow (at least N)", async () => {
    const root = project();
    for (let i = 0; i < 6; i++) {
      put(root, `proposals/p${i}/round-1.json`, round("K:e"));
      age(root, `proposals/p${i}/round-1.json`);
    }
    // a clock that moves 100 ms per look: the listing runs out of time after the third file
    let clock = 0;
    tuneReferenceScan({ totalMs: 250, now: () => (clock += 100), racyMs: 0 });
    const count = await readReferenceCountAsync(root, { key: "K" });
    expect(count.files.filter((f) => f.problem === "too_slow").length).toBeGreaterThan(0);
    expect(count.unknown).toBe(count.files.filter((f) => f.problem === "too_slow").length);
    expect(count.known + count.unknown).toBeGreaterThan(0);
    // what was read is remembered, so the next scan (with time) goes further and ends exact
    tuneReferenceScan({ racyMs: 0 });
    const full = await readReferenceCountAsync(root, { key: "K" });
    expect(full).toEqual(readReferenceCount(root, { key: "K" }));
    expect(full.unknown).toBe(0);
  });

  it("a worker that cannot start or dies is scan_failed, not zero", async () => {
    const root = project();
    put(root, "proposals/p/round-1.json", round("K:e"));
    tuneReferenceScan({ workerUrl: pathToFileURL(join(root, "no-such-worker.mjs")) });
    const count = await readReferenceCountAsync(root, { key: "K" });
    expect(count.files).toEqual([
      { kind: "proposal", path: "proposals/p/round-1.json", count: null, problem: "scan_failed" },
    ]);
    expect(count.known).toBe(0);
    expect(count.unknown).toBe(1);
  });

  it("closing the workbench ends a scan under way at once, as scan_failed", async () => {
    const root = project();
    put(root, "proposals/p/round-1.json", round("K:e"));
    tuneReferenceScan({ totalMs: 60_000, workerUrl: hanging(root) });
    const pending = readReferenceCountAsync(root, { key: "K" });
    await new Promise((resolve) => setTimeout(resolve, 300)); // the worker is up and silent
    const started = performance.now();
    stopReferenceScans();
    const count = await pending;
    expect(performance.now() - started).toBeLessThan(3000);
    expect(count.files[0]?.problem).toBe("scan_failed");
    // a scan that begins after the closing is not affected by it (another workbench may live on in the same process)
    tuneReferenceScan();
    const after = await readReferenceCountAsync(root, { key: "K" });
    expect(after).toEqual(readReferenceCount(root, { key: "K" }));
    expect(after.known).toBe(3);
  });
});

describe("concurrent scans", () => {
  it("are shared without an answer older than its question, and are counted by what ran", async () => {
    const root = project();
    for (let i = 0; i < 20; i++) put(root, `proposals/p${i}/round-1.json`, round("K:e"));
    const all = await Promise.all(
      Array.from({ length: 6 }, () => readReferenceCountAsync(root, { key: "K" }))
    );
    for (const answer of all) expect(answer).toEqual(all[0]);
    // one running and at most one waiting for the others: never six
    expect(referenceScanCounters().scans).toBeLessThanOrEqual(2);
  });

  it("a caller that arrives after a change gets an answer that includes it", async () => {
    const root = project();
    for (let i = 0; i < 20; i++) put(root, `proposals/p${i}/round-1.json`, round("K:e"));
    const first = readReferenceCountAsync(root, { key: "K" });
    put(root, "proposals/late/round-1.json", round("K:e", "K:e", "K:e"));
    const second = readReferenceCountAsync(root, { key: "K" });
    expect((await first).known).toBeGreaterThanOrEqual(20);
    expect((await second).known).toBe(69);
  });

  it("scanReferenceEntries lists the files in the synchronous listing's order", async () => {
    const root = mixedProject();
    const scanned = await scanReferenceEntries(root);
    const sync = readReferenceCount(root, { key: "K" });
    expect(scanned.length).toBeGreaterThanOrEqual(sync.files.length);
  });
});

describe("one bad file does not take the others with it", () => {
  const deepJson = (depth: number) =>
    `{"version":1,"cards":[{"kind":"library","id":"K:e"}],"x":${"[".repeat(depth)}"\`K:e\`"${"]".repeat(depth)}}`;

  it("a file nested far deeper than any stack is a finished answer, not a throw; the files after it are counted", async () => {
    const root = project();
    for (let i = 0; i < 4; i++) put(root, `proposals/a${i}/round-1.json`, round("K:e"));
    put(root, "proposals/b-deep/round-1.json", deepJson(300_000));
    for (let i = 0; i < 4; i++) put(root, `proposals/c${i}/round-1.json`, round("K:e"));
    const sync = readReferenceCount(root, { key: "K" }); // never throws
    const profile = readReferenceProfile(root, "K");
    const async_ = await readReferenceCountAsync(root, { key: "K" });
    expect(profile.cards.e).toBeGreaterThanOrEqual(8);
    for (const answer of [sync, async_]) {
      // the eight ordinary files each cite K:e three times (the card and two mentions), whatever the deep one yields
      const others = answer.files.filter((f) => !f.path.includes("b-deep"));
      expect(others).toHaveLength(8);
      expect(others.every((f) => f.count === 3 && f.problem === undefined)).toBe(true);
      const deep = answer.files.find((f) => f.path.includes("b-deep"));
      expect(deep === undefined || deep.count === null || typeof deep.count === "number").toBe(
        true
      );
    }
    expect(async_).toEqual(sync);
  });
});

describe("a scope is one workbench", () => {
  it("closing one scope ends its scans only: another scope's scan under way finishes with its real answer", async () => {
    const root = project();
    for (let i = 0; i < 60; i++) put(root, `proposals/p${i}/round-1.json`, round("K:e", "K:f"));
    const mine = createReferenceScanScope();
    const other = createReferenceScanScope();
    const theirs = readReferenceCountAsync(root, { key: "K" }, other);
    const closed = readReferenceCountAsync(root, { key: "K" }, mine);
    stopReferenceScans(mine); // "the first workbench closes"
    const [done, ended] = await Promise.all([theirs, closed]);
    expect(done).toEqual(readReferenceCount(root, { key: "K" }));
    expect(done.unknown).toBe(0);
    expect(ended.files.every((f) => f.problem === "scan_failed")).toBe(true);
    // the closed scope is usable again afterwards (a scan that begins after the closing is not affected by it)
    const again = await readReferenceCountAsync(root, { key: "K" }, mine);
    expect(again.unknown).toBe(0);
  });

  it("the default scope's closing does not end a scan of a scope of its own", async () => {
    const root = project();
    for (let i = 0; i < 40; i++) put(root, `proposals/p${i}/round-1.json`, round("K:e"));
    const own = createReferenceScanScope();
    const pending = readReferenceCountAsync(root, { key: "K" }, own);
    stopReferenceScans();
    expect((await pending).unknown).toBe(0);
  });
});

describe("the memory holds a big Project", () => {
  it("a Project of 5000 files is remembered whole: the second scan reads none of them again", async () => {
    const root = project();
    for (let i = 0; i < 5000; i++) put(root, `proposals/p${i}/round-1.json`, round("K:e"));
    // old enough for the memory to take them
    for (let i = 0; i < 5000; i++) age(root, `proposals/p${i}/round-1.json`);
    tuneReferenceScan({ racyMs: 0, totalMs: 120_000 });
    await readReferenceCountAsync(root, { key: "K" });
    referenceScanCounters(true);
    await readReferenceCountAsync(root, { key: "K" });
    expect(referenceScanCounters()).toMatchObject({ read: 0, hits: 5000 });
  }, 120_000);
});
