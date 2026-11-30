/**
 * The counts of a Version's text (ticket 15, second round): why they are not given (one category each, no name outside the
 * Project), that a `.bak` is not a section, that a pathological text is stopped by the time limit and holds nothing else up,
 * and that the stamp the watcher takes covers `sections/`.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PAPER_LIMITS } from "@argelanderspace/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { versionStamp } from "../src/research/version-stamp.js";
import {
  computeParagraphs,
  stopVersionTextWorkers,
  tuneVersionText,
} from "../src/research/version-text.js";
import { readVersion } from "../src/research/versions.js";

const tmp: string[] = [];
afterEach(() => {
  stopVersionTextWorkers();
  tuneVersionText();
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true });
});
function project() {
  const root = mkdtempSync(join(tmpdir(), "aspace-vtext-"));
  tmp.push(root);
  const v = join(root, "papers", "p", "v1");
  mkdirSync(v, { recursive: true });
  writeFileSync(join(v, "outline.md"), "## A · Intro\n#### a.b\nbudget: 1-5\n- x\n");
  return { root, v, s: join(v, "sections") };
}
const para = (id: string, text = "some words here") =>
  `% outline: ${id}\n% source: written\n${text}\n`;
const textOf = async (root: string) => {
  const r = await readVersion(root, "p", "v1");
  if (!r.ok) throw new Error("read");
  return r.text;
};

describe("why the counts are not given", () => {
  it("a sections/ that is a symbolic link is said to be one, and is not followed (no name from outside the Project)", async () => {
    const { root, v } = project();
    const outside = mkdtempSync(join(tmpdir(), "aspace-vtext-out-"));
    tmp.push(outside);
    writeFileSync(join(outside, "SECRET-name.tex"), para("a.b"));
    symlinkSync(outside, join(v, "sections"));
    const text = await textOf(root);
    expect(text).toMatchObject({ state: "incomplete", cause: "sections_link" });
    expect(JSON.stringify(text)).not.toContain("SECRET");
    expect(JSON.stringify(text)).not.toContain(outside);
    // nothing outside was touched, and the link is as it was
    expect(readlinkSync(join(v, "sections"))).toBe(outside);
    expect(readdirSync(outside)).toEqual(["SECRET-name.tex"]);
  });

  it("a sections that is a regular file is not 'absent'", async () => {
    const { root, v } = project();
    writeFileSync(join(v, "sections"), "x");
    expect(await textOf(root)).toMatchObject({ state: "incomplete", cause: "sections_not_folder" });
  });

  it("no sections/ is absent; a file over its limit is too_large and named", async () => {
    const { root, s } = project();
    expect(await textOf(root)).toEqual({ state: "absent" });
    mkdirSync(s);
    writeFileSync(
      join(s, "big.tex"),
      `% outline: a.b\n${"w ".repeat(PAPER_LIMITS.sectionFileMaxBytes)}`
    );
    expect(await textOf(root)).toMatchObject({
      state: "incomplete",
      cause: "too_large",
      file: "big.tex",
    });
  });

  it("the files together over their total are too_large_total", async () => {
    const { root, s } = project();
    mkdirSync(s);
    const piece = "w ".repeat(PAPER_LIMITS.sectionFileMaxBytes / 2 - 30);
    for (let i = 0; i < 10; i++)
      writeFileSync(join(s, `s${i}.tex`), `% outline: a.b${i}\n${piece}\n`);
    expect(await textOf(root)).toMatchObject({ state: "incomplete", cause: "too_large_total" });
  });

  it("the file bound counts .tex files: 3 .tex and 39 backups are fine; 41 .tex are too many; 250 other entries are not a whole listing", async () => {
    const { root, s } = project();
    mkdirSync(s);
    for (let i = 0; i < 3; i++) writeFileSync(join(s, `s${i}.tex`), para(`a.b${i}`));
    for (let i = 0; i < 39; i++) writeFileSync(join(s, `s${i}.tex.bak${i}`), "x");
    expect(await textOf(root)).toMatchObject({ state: "ok" });
    for (let i = 3; i <= PAPER_LIMITS.maxSectionFiles; i++)
      writeFileSync(join(s, `s${i}.tex`), para(`a.b${i}`));
    expect(await textOf(root)).toMatchObject({ state: "incomplete", cause: "too_many_files" });
    rmSync(s, { recursive: true });
    mkdirSync(s);
    writeFileSync(join(s, "a.tex"), para("a.b"));
    for (let i = 0; i < PAPER_LIMITS.maxSectionEntries + 5; i++)
      writeFileSync(join(s, `n${i}.txt`), "x");
    expect(await textOf(root)).toMatchObject({ state: "incomplete", cause: "too_many_entries" });
  });

  it("a link or a non-UTF-8 file in place of a section names the file", async () => {
    const { root, v, s } = project();
    mkdirSync(s);
    writeFileSync(join(v, "b.txt"), para("a.b"));
    symlinkSync(join(v, "b.txt"), join(s, "a.tex"));
    expect(await textOf(root)).toMatchObject({
      state: "incomplete",
      cause: "file_problem",
      file: "a.tex",
    });
    rmSync(join(s, "a.tex"));
    writeFileSync(join(s, "c.tex"), Buffer.from([0x25, 0xff, 0x0a]));
    expect(await textOf(root)).toMatchObject({
      state: "incomplete",
      cause: "not_utf8",
      file: "c.tex",
    });
  });
});

describe("the time limit", () => {
  const pathological = `% outline: a.b\n${"\\cite[".repeat(120_000)}`;

  it("a pathological text is stopped at the limit: too_slow, and the event loop keeps turning meanwhile", async () => {
    let worst = 0;
    let last = performance.now();
    const tick = setInterval(() => {
      const now = performance.now();
      worst = Math.max(worst, now - last);
      last = now;
    }, 20);
    const t0 = performance.now();
    const out = await computeParagraphs([{ name: "a.tex", text: pathological }], 400);
    const took = performance.now() - t0;
    clearInterval(tick);
    expect(out).toMatchObject({ state: "incomplete", cause: "too_slow" });
    expect(took).toBeLessThan(3000);
    expect(worst).toBeLessThan(600);
  });

  it("the same input is answered from memory, and two askers share one run", async () => {
    const files = [{ name: "a.tex", text: `% outline: a.b\n${"\\cite[".repeat(110_000)}` }];
    const both = await Promise.all([computeParagraphs(files, 300), computeParagraphs(files, 300)]);
    expect(both[0]).toBe(both[1]);
    const t0 = performance.now();
    expect(await computeParagraphs(files, 300)).toBe(both[0]);
    expect(performance.now() - t0).toBeLessThan(50);
  });

  it("an ordinary text is counted in the worker, as the same numbers the script gives", async () => {
    const out = await computeParagraphs([{ name: "a.tex", text: para("a.b", "one two three") }]);
    expect(out).toEqual({
      state: "ok",
      paragraphs: [{ id: "a.b", file: "a.tex", source: "written", notWritten: false, words: 3 }],
    });
  });
});

describe("the stamp the watcher takes", () => {
  it("changes when a section is edited in place, added or removed, and does not follow a sections/ link", () => {
    const { v, s } = project();
    const at = () => versionStamp(v);
    const none = at();
    mkdirSync(s);
    const empty = at();
    expect(empty).not.toBe(none);
    writeFileSync(join(s, "a.tex"), para("a.b"));
    const one = at();
    expect(one).not.toBe(empty);
    writeFileSync(join(s, "a.tex"), para("a.b", "a longer text than before"));
    const edited = at();
    expect(edited).not.toBe(one);
    writeFileSync(join(s, "b.tex"), para("a.c"));
    const two = at();
    expect(two).not.toBe(edited);
    rmSync(join(s, "b.tex"));
    expect(at()).not.toBe(two);
    // a link is stamped as a link and what it points to is not listed
    rmSync(s, { recursive: true });
    const outside = mkdtempSync(join(tmpdir(), "aspace-vtext-out-"));
    tmp.push(outside);
    symlinkSync(outside, s);
    const linked = at();
    writeFileSync(join(outside, "x.tex"), "x");
    expect(at()).toBe(linked);
    expect(linked).toContain("sections=l");
  });

  it("a stamp is made of lstat only: reading it changes nothing", () => {
    const { v, s } = project();
    mkdirSync(s);
    writeFileSync(join(s, "a.tex"), para("a.b"));
    const before = [lstatSync(join(s, "a.tex")).mtimeMs, readFileSync(join(s, "a.tex"), "utf8")];
    versionStamp(v);
    expect([lstatSync(join(s, "a.tex")).mtimeMs, readFileSync(join(s, "a.tex"), "utf8")]).toEqual(
      before
    );
  });
});

describe("the referee's classification: what is not guessed", async () => {
  const { classifyReferee } = await import("../src/research/versions.js");
  const rest = (text: string) => classifyReferee(text);
  it("two markers at the start of one item leave the whole section unparsed", () => {
    expect(rest("## Classification\n\n- (a) (b) both\n- (c) x\n")).toMatchObject({
      state: "unparsed",
    });
    expect(rest("## Classification\n\n- **(a)** (b) both\n")).toMatchObject({ state: "unparsed" });
    // a marker later in the sentence is only words
    expect(rest("## Classification\n\n- (a) the graph, panel (b) of the figure\n")).toMatchObject({
      state: "parsed",
    });
  });
  it("a deeper heading ends the section: what follows is not folded into the last item", () => {
    const r = rest(
      "## Classification\n\n- (a) x\n\n### Notes\n\n- (b) not a class of this report\n"
    );
    expect(r).toMatchObject({ state: "parsed" });
    if (r.state === "parsed") expect(r.groups).toEqual([{ class: "a", items: ["(a) x"] }]);
    expect(rest("## Classification\n\n### Major\n- (a) x\n### Minor\n- (b) y\n")).toMatchObject({
      state: "unparsed",
    });
  });
  it("a list inside an item is not read (nested at any depth)", () => {
    expect(
      rest("## Classification\n\n- (a) top\n  - (b) nested child\n- (c) next\n")
    ).toMatchObject({ state: "unparsed" });
    expect(rest("## Classification\n\n- (a) top\n  - sub point without marker\n")).toMatchObject({
      state: "unparsed",
    });
    expect(rest("## Classification\n\n- (a) top\n    - deep child\n")).toMatchObject({
      state: "unparsed",
    });
    expect(rest("## Classification\n\n- (a) top\n\n  1. numbered child\n")).toMatchObject({
      state: "unparsed",
    });
  });
});

const one = (n: number) => [{ name: "a.tex", text: para("a.b", `word${n} ${"x ".repeat(n)}`) }];
function workerFile(body: string) {
  const dir = mkdtempSync(join(tmpdir(), "aspace-vtext-w-"));
  tmp.push(dir);
  const f = join(dir, "w.mjs");
  writeFileSync(f, body);
  return pathToFileURL(f);
}

describe("a computation that did not happen is not 'a file cannot be read'", () => {
  const expectNotComputed = (out: unknown) => {
    expect(out).toMatchObject({ state: "incomplete", cause: "not_computed" });
    expect(out).not.toHaveProperty("file");
    expect(JSON.stringify(out)).not.toContain(tmpdir());
  };

  it("a worker file that is not there", async () => {
    tuneVersionText({ workerUrl: pathToFileURL(join(tmpdir(), "aspace-no-such-worker.mjs")) });
    expectNotComputed(await computeParagraphs(one(1)));
  });

  it("a worker that throws", async () => {
    tuneVersionText({ workerUrl: workerFile(`throw new Error("boom at /home/someone/secret");`) });
    expectNotComputed(await computeParagraphs(one(2)));
  });

  it("a worker that ends without a message", async () => {
    tuneVersionText({ workerUrl: workerFile("export {};") });
    expectNotComputed(await computeParagraphs(one(3)));
  });

  it("a worker that runs out of memory is not 'too slow'", async () => {
    tuneVersionText({
      workerUrl: workerFile(
        `const keep = []; for (;;) keep.push(new Array(1e6).fill(keep.length));`
      ),
    });
    expectNotComputed(await computeParagraphs(one(4), 20_000));
  }, 30_000);

  it("is not remembered: the next request works again", async () => {
    tuneVersionText({ workerUrl: workerFile("export {};") });
    expect(await computeParagraphs(one(5))).toMatchObject({ cause: "not_computed" });
    tuneVersionText();
    expect(await computeParagraphs(one(5))).toMatchObject({ state: "ok" });
  });
});

describe("a timeout is remembered for a short time only", () => {
  it("the same input is worked out again after the time, and answered from memory before it", async () => {
    let now = 1_000;
    tuneVersionText({ now: () => now, tooSlowTtlMs: 60_000 });
    const files = [{ name: "a.tex", text: `% outline: a.b\n${"\\cite[".repeat(110_000)}` }];
    const first = await computeParagraphs(files, 200);
    expect(first).toMatchObject({ cause: "too_slow" });
    now += 59_000;
    expect(await computeParagraphs(files, 200)).toBe(first);
    now += 2_000;
    const again = await computeParagraphs(files, 200);
    expect(again).toMatchObject({ cause: "too_slow" });
    expect(again).not.toBe(first);
  });
});

describe("how many workers at once", () => {
  it("20 different inputs never have more than the limit alive, and all get an answer", async () => {
    // a worker file that records when it starts and ends
    const dir = mkdtempSync(join(tmpdir(), "aspace-vtext-c-"));
    tmp.push(dir);
    const log = join(dir, "log.txt");
    const url = workerFile(
      `import { appendFileSync } from "node:fs"; import { parentPort } from "node:worker_threads";
       appendFileSync(${JSON.stringify(log)}, "+\\n");
       setTimeout(() => { appendFileSync(${JSON.stringify(log)}, "-\\n"); parentPort.postMessage([]); }, 60);`
    );
    tuneVersionText({ workerUrl: url, maxWorkers: 2 });
    const outs = await Promise.all(
      Array.from({ length: 20 }, (_, i) => computeParagraphs(one(100 + i)))
    );
    expect(outs.filter((o) => o.state !== "ok")).toEqual([]);
    let now = 0;
    let peak = 0;
    for (const c of readFileSync(log, "utf8").trim().split("\n")) {
      now += c === "+" ? 1 : -1;
      peak = Math.max(peak, now);
    }
    expect(peak).toBeLessThanOrEqual(2);
    expect(peak).toBeGreaterThan(0);
  });

  it("waiting for a turn is not part of the compute limit; waiting past the total is not_computed, said as such", async () => {
    tuneVersionText({
      maxWorkers: 1,
      maxQueueMs: 150,
      workerUrl: workerFile(
        `import { parentPort } from "node:worker_threads"; setTimeout(() => parentPort.postMessage([]), 300);`
      ),
    });
    const [a, b, c] = await Promise.all([
      computeParagraphs(one(201), 2000),
      computeParagraphs(one(202), 2000),
      computeParagraphs(one(203), 2000),
    ]);
    expect(a).toMatchObject({ state: "ok" });
    // b waited 300 ms for a, which is more than the 150 ms wait allowed
    expect(b).toMatchObject({ cause: "not_computed", reason: expect.stringContaining("waited") });
    expect(c).toMatchObject({ cause: "not_computed" });
  });

  it("a wait shorter than the cap does not count against the limit of its own input", async () => {
    tuneVersionText({
      maxWorkers: 1,
      maxQueueMs: 5_000,
      workerUrl: workerFile(
        `import { parentPort } from "node:worker_threads"; setTimeout(() => parentPort.postMessage([]), 250);`
      ),
    });
    const [a, b] = await Promise.all([
      computeParagraphs(one(211), 400),
      computeParagraphs(one(212), 400),
    ]);
    expect([a.state, b.state]).toEqual(["ok", "ok"]);
  });
});

describe("the end of the workbench", () => {
  // the built module (`tsc` output): a child process that leaves a calculation in flight must end at once, not at the time limit
  const dist = new URL("../dist/research/version-text.js", import.meta.url);
  it.skipIf(!existsSync(dist))(
    "a calculation under way does not keep the process from ending (not at the 20 s limit)",
    () => {
      const script = `const vt = await import(${JSON.stringify(dist.href)});
        void vt.computeParagraphs([{ name: "a.tex", text: "% outline: a.b\\n" + "\\\\cite[".repeat(110000) }], 20000);`;
      const t0 = performance.now();
      const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
        timeout: 15_000,
      });
      expect(r.status).toBe(0);
      expect(performance.now() - t0).toBeLessThan(5_000);
    }
  );

  it("stopping ends the workers at work and releases the ones waiting", async () => {
    tuneVersionText({
      maxWorkers: 1,
      workerUrl: workerFile(`setInterval(() => {}, 1000);`),
    });
    const running = computeParagraphs(one(301), 20_000);
    const queued = computeParagraphs(one(302), 20_000);
    await new Promise((r) => setTimeout(r, 100));
    stopVersionTextWorkers();
    const [a, b] = await Promise.all([running, queued]);
    expect(a).toMatchObject({ cause: "not_computed" });
    expect(b).toMatchObject({ cause: "not_computed" });
  });
});
