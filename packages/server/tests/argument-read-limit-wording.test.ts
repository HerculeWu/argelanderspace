/**
 * One wording for a file over its read limit (sci-skills-alignment ticket 20, repair round): the answers of the argument
 * operations (the CLI's `argument …` commands and the Copilot tool share them) call it `too_large` and name the file and the
 * limit, whichever file it is: `argument.json`, `reading.json`, the old-format graph.
 */
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ARGUMENT_LIBRARY_READ_LIMITS } from "@argelanderspace/contracts";
import { argumentFolderPath, argumentGraphPath } from "@argelanderspace/core";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  type ArgumentOpDeps,
  ArgumentUndoRegistry,
  legacyAnswer,
  readingAnswer,
  writeReadingAnswer,
} from "../src/copilot-argument-tool.js";
import { AsyncLock } from "../src/lock.js";

const SAMPLE_ARGUMENT = fileURLToPath(
  new URL(
    "../../../tutorial-sample/literatures/argument-library/2021A&A...647A.137J/argument.json",
    import.meta.url
  )
);
const KEY = "2010MNRAS.401..105K";
const WORK = "doi:10.1/x";
let dataDir: string;
let deps: ArgumentOpDeps;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "aspace-wording-"));
  deps = {
    dataDir,
    lock: new AsyncLock(),
    onChanged: () => undefined,
    work: (id) => (id === WORK ? { id, title: "T", citeKey: KEY } : null),
    undo: new ArgumentUndoRegistry(),
  } as ArgumentOpDeps;
  const folder = argumentFolderPath(dataDir, KEY);
  mkdirSync(folder, { recursive: true });
  copyFileSync(SAMPLE_ARGUMENT, join(folder, "argument.json"));
  writeFileSync(join(folder, "reading.json"), "{}");
});
afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

const detailOf = (answer: { payload: object }) => (answer.payload as { detail: string }).detail;

describe("a file over its limit is said as too_large, with its name and the limit", () => {
  test("reading.json: read-reading and write-reading", async () => {
    truncateSync(
      join(argumentFolderPath(dataDir, KEY), "reading.json"),
      ARGUMENT_LIBRARY_READ_LIMITS.readingBytes + 1
    );
    const read = readingAnswer(deps, WORK);
    expect(read.status).toBe("error");
    expect(detailOf(read)).toContain("reading.json is over the 16 MiB read limit and was not read");
    expect(detailOf(read)).not.toContain("ETOOBIG");
    const written = await writeReadingAnswer(
      deps,
      {
        action: "write_reading",
        workId: WORK,
        expectedFingerprint: "none",
        reading: { paper: { title: "x" }, references: [], audit: [] },
      } as never,
      () => true
    );
    expect(written.status).toBe("error");
    expect(detailOf(written)).toContain("reading.json is over the 16 MiB read limit");
  });

  test("argument.json: names argument.json, not 'argument.json or reading.json'", () => {
    const file = join(argumentFolderPath(dataDir, KEY), "argument.json");
    truncateSync(file, ARGUMENT_LIBRARY_READ_LIMITS.argumentBytes + 1);
    const read = readingAnswer(deps, WORK);
    expect(detailOf(read)).toContain(
      "argument.json is over the 16 MiB read limit and was not read"
    );
    expect(detailOf(read)).not.toContain("argument.json or reading.json");
  });

  test("the old-format graph is told apart from a file that cannot be read", () => {
    const file = argumentGraphPath(dataDir, WORK);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "");
    truncateSync(file, ARGUMENT_LIBRARY_READ_LIMITS.legacyGraphBytes + 1);
    const legacy = legacyAnswer(deps, WORK);
    expect(legacy.status).toBe("error");
    expect(detailOf(legacy)).toMatch(/\.json is over the 16 MiB read limit and was not read/);
  });
});
