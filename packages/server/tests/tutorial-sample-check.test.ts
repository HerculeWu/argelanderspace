/**
 * Chapter 5 of the tutorial says how many problems the check lists at each step (1 at the start, 2 after the new card, 1
 * after it is used by the End, none after the orphan Native is used). The numbers in the copy are pinned here to what the
 * pinned upstream `library check` really reports on the sample's argument folder with the tutorial's own edits, so a change
 * of the sample, the script or the copy that makes them disagree fails.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sharedArgumentProblems } from "@argelanderspace/contracts";
import { afterEach, describe, expect, test } from "vitest";
import { REPO_SCI_SKILLS } from "./sci-fixture.js";

const REPO = join(import.meta.dirname, "..", "..", "..");
const SAMPLE_FOLDER = join(
  REPO,
  "tutorial-sample",
  "literatures",
  "argument-library",
  "2021A&A...647A.137J"
);
const SCRIPT = join(REPO_SCI_SKILLS, "skills", "build-argument-library", "scripts", "library.mjs");
const END = "e-ak4e7r";
const ORPHAN = "n-an2r5m";
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

type File = {
  arguments: { id: string }[];
  edges: { from: string; to: string; role: string }[];
} & Record<string, unknown>;
const locale = (lang: string) =>
  JSON.parse(readFileSync(join(REPO, "packages", "web", "src", "locales", `${lang}.json`), "utf8"))
    .tutorial.steps.argument;

/** The tutorial's card, made from the prepared text of 5.5 the way the page makes a card of its form. */
function tutorialCard(): Record<string, unknown> {
  const text: string = locale("en").create.prepared.text;
  const [title, claim, grounds, warrant] = text
    .split("\n")
    .map((l) => l.slice(l.indexOf(":") + 1).trim());
  return {
    id: "r-tut001",
    kind: "result",
    title,
    claim,
    grounds: [{ text: grounds }],
    warrant,
    warrant_implicit: false,
    backing: "",
    qualifier: "",
    rebuttal: "",
    sources: [],
    cites: [],
  };
}
/** The number of `error:` lines the check prints for the sample folder with `edit` applied (0 and exit 0: it passed). */
function problems(edit: (f: File) => void): {
  errors: number;
  /** `warning:` lines: the notices the chip lists beside the problems */
  warnings: number;
  graphRulesRan: boolean;
  exit: number;
} {
  const dir = mkdtempSync(join(tmpdir(), "aspace-tutorial-check-"));
  dirs.push(dir);
  cpSync(SAMPLE_FOLDER, join(dir, "p"), { recursive: true });
  const file = JSON.parse(readFileSync(join(dir, "p", "argument.json"), "utf8")) as File;
  edit(file);
  expect(sharedArgumentProblems(file)).toEqual([]);
  writeFileSync(join(dir, "p", "argument.json"), `${JSON.stringify(file, null, 2)}\n`);
  const run = spawnSync(process.execPath, [SCRIPT, "check", join(dir, "p")], { encoding: "utf8" });
  const errors = run.stderr.split("\n").filter((l) => l.startsWith("error: ")).length;
  const warnings = run.stderr.split("\n").filter((l) => l.startsWith("warning: ")).length;
  // every error the script prints here is a graph-rule line (it only reaches them when the earlier stages pass)
  const graphRulesRan = run.stderr
    .split("\n")
    .filter((l) => l.startsWith("error: "))
    .every((l) => /: argument\.json: (nothing uses |circular|.* has no path)/.test(l));
  return { errors, warnings, graphRulesRan, exit: run.status ?? -1 };
}

describe("chapter 5's check counts are what the check reports", () => {
  const steps = {
    start: (_f: File) => {},
    afterNewCard: (f: File) => f.arguments.push(tutorialCard() as never),
    afterLinkEnd: (f: File) => {
      f.arguments.push(tutorialCard() as never);
      f.edges.push({ from: "r-tut001", to: END, role: "grounds" });
    },
    afterLinkNative: (f: File) => {
      f.arguments.push(tutorialCard() as never);
      f.edges.push(
        { from: "r-tut001", to: END, role: "grounds" },
        { from: ORPHAN, to: "r-tut001", role: "grounds" }
      );
    },
  };
  const expected = { start: 1, afterNewCard: 2, afterLinkEnd: 1, afterLinkNative: 0 };

  test.each(Object.keys(steps) as (keyof typeof steps)[])(
    "%s: the script lists %i problems and the graph rules ran",
    (name) => {
      const got = problems(steps[name]);
      expect(got.errors).toBe(expected[name]);
      // the sample's wording gives the upstream check nothing to say about, so the chip at the end of the chapter is
      // "Check passed", not "0 problems, 8 notes" (the Qualifier and Rebuttal items that were paraphrases, not quotations of
      // the paper with a place, are not in the sample)
      expect(got.warnings).toBe(0);
      expect(got.graphRulesRan).toBe(true);
      expect(got.exit).toBe(expected[name] === 0 ? 0 : 1);
    }
  );

  test.each(["en", "zh-CN"])(
    "(%s) the copy of 5.4, 5.5 and 5.6 names those numbers, and 5.7 says it passes",
    (lang) => {
      const t = locale(lang);
      const number = (text: string) => Number(/(\d+)\s*(?:problem|个问题)/.exec(text)?.[1]);
      expect(number(t.audit.body)).toBe(expected.start);
      expect(number(t.create.body)).toBe(expected.afterNewCard);
      expect(number(t["link-end"].body)).toBe(expected.afterLinkEnd);
      expect(number(t["link-native"].body)).toBe(expected.afterLinkNative);
    }
  );
});
