/**
 * The two-file write of a card whose id changed (`argument.json` and the Work's `reading.json` in one step): what the disk
 * holds, and what is answered, when the second step fails, when `reading.json` is changed from outside between the two
 * steps, and when the undo of the first step fails as well. Failures are injected into `renameSync` / the temp write
 * (`vi.mock` of `node:fs`), which no real directory layout can make happen at one chosen step.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SharedArgumentFile } from "@argelanderspace/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

const inject = vi.hoisted(() => ({
  /** Fail the nth rename whose target ends with this name (1-based), once armed. */
  renameTarget: "" as string,
  renameCalls: 0,
  failOnCall: 0,
  /** Fail writing a temp file named `.<name>.*` */
  writeTarget: "" as string,
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    renameSync: (from: string, to: string) => {
      if (inject.renameTarget && String(to).endsWith(inject.renameTarget)) {
        inject.renameCalls++;
        if (inject.renameCalls === inject.failOnCall)
          throw Object.assign(new Error("injected ENOSPC"), { code: "ENOSPC" });
      }
      return actual.renameSync(from, to);
    },
    openSync: (...a: Parameters<typeof actual.openSync>) => {
      if (inject.writeTarget && String(a[0]).includes(`.${inject.writeTarget}.`))
        throw Object.assign(new Error("injected EDQUOT"), { code: "EDQUOT" });
      return actual.openSync(...a);
    },
  };
});

const {
  argumentFingerprint,
  argumentFolderPath,
  serializeArgumentFile,
  writeArgumentAndReading,
  writeArgumentFile,
} = await import("../src/argument-library/store.js");

const tmpDirs: string[] = [];
afterEach(() => {
  inject.renameTarget = "";
  inject.renameCalls = 0;
  inject.failOnCall = 0;
  inject.writeTarget = "";
  for (const dir of tmpDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const KEY = "2010MNRAS.401..105K";
const card = (id: string, kind: string): Record<string, unknown> => ({
  id,
  kind,
  title: `t ${id}`,
  claim: "c",
  grounds: [{ text: "g" }],
  warrant: "w",
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: [],
  cites: [],
  ...(kind === "end" ? { rank: "main", sentence: "s", reader: "r" } : {}),
});
const file = (middleId: string, middleKind: string): SharedArgumentFile =>
  ({
    version: 1,
    paper: { id: KEY, title: "A paper" },
    arguments: [card("e-main", "end"), card(middleId, middleKind)],
    figures: [],
    edges: [{ from: middleId, to: "e-main", role: "grounds" }],
  }) as unknown as SharedArgumentFile;
const OLD = file("r-aaaaaa", "result");
const NEW = file("m-bbbbbb", "method");
const READING_TEXT =
  '{"x_future":{"a":[1,2]},\n  "audit":[{"note":"n","cards":["r-aaaaaa","e-main"],"zz":1}],\n"paper":{"title":"T"},\n  "references":[{"entry":"E","card":"r-aaaaaa"}]}';
const READING_NEW_TEXT = READING_TEXT.replace(/r-aaaaaa/g, "m-bbbbbb");

function setup(): {
  dir: string;
  folder: string;
  argumentBytes: string;
  argumentFp: string;
  readingFp: string;
} {
  const dir = mkdtempSync(join(tmpdir(), "aspace-two-file-"));
  tmpDirs.push(dir);
  const written = writeArgumentFile(dir, KEY, OLD, null) as { saved: { fingerprint: string } };
  if (!("saved" in written)) throw new Error(JSON.stringify(written));
  const folder = argumentFolderPath(dir, KEY);
  writeFileSync(join(folder, "reading.json"), READING_TEXT);
  return {
    dir,
    folder,
    argumentBytes: readFileSync(join(folder, "argument.json"), "utf8"),
    argumentFp: written.saved.fingerprint,
    readingFp: argumentFingerprint(READING_TEXT),
  };
}
const readingValue = () => JSON.parse(READING_NEW_TEXT) as unknown;
const folderTemps = (folder: string) => readdirSync(folder).filter((n) => n.endsWith(".tmp"));

describe("writeArgumentAndReading", () => {
  it("writes both files, the reading text with only the ids replaced", () => {
    const s = setup();
    const out = writeArgumentAndReading(s.dir, KEY, NEW, s.argumentFp, {
      value: readingValue(),
      expected: s.readingFp,
      text: READING_NEW_TEXT,
    });
    expect(out).toEqual({
      saved: {
        fingerprint: argumentFingerprint(serializeArgumentFile(NEW)),
        reading: argumentFingerprint(READING_NEW_TEXT),
      },
    });
    expect(readFileSync(join(s.folder, "reading.json"), "utf8")).toBe(READING_NEW_TEXT);
    expect(JSON.parse(readFileSync(join(s.folder, "argument.json"), "utf8")).arguments[1].id).toBe(
      "m-bbbbbb"
    );
    expect(folderTemps(s.folder)).toEqual([]);
  });

  it("a rename of reading.json that fails leaves both files as they were and says so (rolledBack)", () => {
    const s = setup();
    inject.renameTarget = "reading.json";
    inject.failOnCall = 1;
    const out = writeArgumentAndReading(s.dir, KEY, NEW, s.argumentFp, {
      value: readingValue(),
      expected: s.readingFp,
      text: READING_NEW_TEXT,
    });
    expect(out).toEqual({
      rolledBack: {
        reason: "write_failed",
        code: "ENOSPC",
        fingerprint: s.argumentFp,
        reading: s.readingFp,
      },
    });
    expect(readFileSync(join(s.folder, "argument.json"), "utf8")).toBe(s.argumentBytes);
    expect(readFileSync(join(s.folder, "reading.json"), "utf8")).toBe(READING_TEXT);
    expect(folderTemps(s.folder)).toEqual([]);
  });

  it("a reading.json that cannot be staged fails before either file is touched (a throw, nothing written)", () => {
    const s = setup();
    inject.writeTarget = "reading.json";
    expect(() =>
      writeArgumentAndReading(s.dir, KEY, NEW, s.argumentFp, {
        value: readingValue(),
        expected: s.readingFp,
      })
    ).toThrow(/EDQUOT/);
    expect(readFileSync(join(s.folder, "argument.json"), "utf8")).toBe(s.argumentBytes);
    expect(readFileSync(join(s.folder, "reading.json"), "utf8")).toBe(READING_TEXT);
    expect(folderTemps(s.folder)).toEqual([]);
  });

  it("an argument.json rename that fails is a throw with both files as they were", () => {
    const s = setup();
    inject.renameTarget = "argument.json";
    inject.failOnCall = 1;
    expect(() =>
      writeArgumentAndReading(s.dir, KEY, NEW, s.argumentFp, {
        value: readingValue(),
        expected: s.readingFp,
      })
    ).toThrow(/ENOSPC/);
    expect(readFileSync(join(s.folder, "argument.json"), "utf8")).toBe(s.argumentBytes);
    expect(readFileSync(join(s.folder, "reading.json"), "utf8")).toBe(READING_TEXT);
    expect(folderTemps(s.folder)).toEqual([]);
  });

  it("reading.json changed from outside between the two steps: the first is undone, nothing of ours is written (reading_moved)", () => {
    const s = setup();
    const outside = READING_TEXT.replace('"T"', '"Edited elsewhere"');
    const out = writeArgumentAndReading(
      s.dir,
      KEY,
      NEW,
      s.argumentFp,
      { value: readingValue(), expected: s.readingFp },
      { betweenSteps: () => writeFileSync(join(s.folder, "reading.json"), outside) }
    );
    expect(out).toEqual({
      rolledBack: {
        reason: "reading_moved",
        fingerprint: s.argumentFp,
        reading: argumentFingerprint(outside),
      },
    });
    expect(readFileSync(join(s.folder, "argument.json"), "utf8")).toBe(s.argumentBytes);
    expect(readFileSync(join(s.folder, "reading.json"), "utf8")).toBe(outside);
    expect(folderTemps(s.folder)).toEqual([]);
  });

  it("when the undo fails as well the answer is partial and names what each file holds now", () => {
    const s = setup();
    inject.renameTarget = "reading.json";
    inject.failOnCall = 1;
    const out = writeArgumentAndReading(
      s.dir,
      KEY,
      NEW,
      s.argumentFp,
      { value: readingValue(), expected: s.readingFp },
      {
        beforeRollback: () => {
          throw Object.assign(new Error("injected EIO"), { code: "EIO" });
        },
      }
    );
    expect(out).toEqual({
      partial: {
        code: "ENOSPC",
        fingerprint: argumentFingerprint(serializeArgumentFile(NEW)),
        reading: s.readingFp,
      },
    });
    expect(JSON.parse(readFileSync(join(s.folder, "argument.json"), "utf8")).arguments[1].id).toBe(
      "m-bbbbbb"
    );
    expect(readFileSync(join(s.folder, "reading.json"), "utf8")).toBe(READING_TEXT);
    expect(folderTemps(s.folder)).toEqual([]);
  });

  it("a stale fingerprint of either file writes neither", () => {
    const s = setup();
    expect(
      writeArgumentAndReading(s.dir, KEY, NEW, s.argumentFp, {
        value: readingValue(),
        expected: "f".repeat(64),
      })
    ).toEqual({ conflict: { fingerprint: s.argumentFp, reading: s.readingFp } });
    expect(readFileSync(join(s.folder, "argument.json"), "utf8")).toBe(s.argumentBytes);
  });

  it("a reading.json that is a symbolic link is replaced by a regular file, never written through", () => {
    const s = setup();
    const outside = join(s.dir, "outside-reading.json");
    writeFileSync(outside, READING_TEXT);
    rmSync(join(s.folder, "reading.json"));
    symlinkSync(outside, join(s.folder, "reading.json"));
    const out = writeArgumentAndReading(s.dir, KEY, NEW, s.argumentFp, {
      value: readingValue(),
      expected: s.readingFp,
      text: READING_NEW_TEXT,
    });
    expect("saved" in out).toBe(true);
    expect(readFileSync(outside, "utf8")).toBe(READING_TEXT);
    expect(existsSync(join(s.folder, "reading.json"))).toBe(true);
    expect(readFileSync(join(s.folder, "reading.json"), "utf8")).toBe(READING_NEW_TEXT);
  });
});

void mkdirSync;
