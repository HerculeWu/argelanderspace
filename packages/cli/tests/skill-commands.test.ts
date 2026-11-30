/**
 * The drift check of the bundled operation guides (release-0.2 ticket 12): every `argelanderspace …` command in
 * `skills/<name>/SKILL.md` and `skills/README.md` is a command the program really has, with options it really takes, and every
 * operation id the guides name is in the catalog (on a table row whose command is the operation's own). The extraction
 * is `src/skill-commands.ts`, which ticket 15's e2e reuses to run the same commands.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import {
  buildProgram,
  checkSkillCommand,
  checkSkillGuide,
  extractOperationIds,
  extractSkillCommands,
} from "../src/index.js";

const SKILLS = fileURLToPath(new URL("../../../skills", import.meta.url));
/** The guide only the Agent plugin carries (sci-skills-alignment ticket 16): checked like the bundled ones. */
const PLUGIN_ONLY = fileURLToPath(new URL("../../../agent-plugin/skills", import.meta.url));

const guideFiles = (dir: string, withReadme: boolean): { file: string; text: string }[] =>
  [
    ...(withReadme ? ["README.md"] : []),
    ...readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => join(d.name, "SKILL.md")),
  ].map((file) => ({ file, text: readFileSync(join(dir, file), "utf8") }));

const guides = (): { file: string; text: string }[] => [
  ...guideFiles(SKILLS, true),
  ...guideFiles(PLUGIN_ONLY, false).map(({ file, text }) => ({
    file: join("agent-plugin", file),
    text,
  })),
];

test("every command and option the guides show exists in the CLI, every operation id in the catalog", () => {
  const found = guides();
  // the README, the seven operation guides and the plugin-only guide
  expect(found.map((g) => g.file).sort()).toEqual(
    [
      "README.md",
      ...[
        "argelander-argument-graph",
        "argelander-find-papers",
        "argelander-paper-ingest",
        "argelander-project-intake",
        "argelander-query-paper-library",
        "argelander-read-paper",
        "argelander-run-research-scripts",
      ].map((name) => join(name, "SKILL.md")),
      join("agent-plugin", "argelander-with-sci-skills", "SKILL.md"),
    ].sort()
  );
  const problems = found.flatMap(({ file, text }) =>
    checkSkillGuide(buildProgram(), text).map((p) => `${file}: ${p}`)
  );
  expect(problems).toEqual([]);
});

test("the guides carry real commands, so the check above is not vacuous", () => {
  for (const name of [
    "argelander-paper-ingest",
    "argelander-read-paper",
    "argelander-query-paper-library",
    "argelander-find-papers",
    "argelander-argument-graph",
    "argelander-project-intake",
    "argelander-run-research-scripts",
    join("..", "agent-plugin", "skills", "argelander-with-sci-skills"),
  ]) {
    const file = join(SKILLS, name, "SKILL.md");
    expect(existsSync(file), name).toBe(true);
    const text = readFileSync(file, "utf8");
    expect(extractSkillCommands(text).length, name).toBeGreaterThanOrEqual(2);
    expect(extractOperationIds(text).length, name).toBeGreaterThanOrEqual(1);
  }
});

test("find-papers searches through the catalog, not a script that reads a key file: the guide names the script only to say what replaces it", () => {
  const text = readFileSync(join(SKILLS, "argelander-find-papers", "SKILL.md"), "utf8");
  expect(text).toContain("argelanderspace discovery search-ads");
  // the pinned skill's `ads.mjs` is named (the table says which operation each of its commands becomes) but never run
  expect(text).toContain("`ads.mjs search");
  expect(text).toContain("`ads.mjs similar");
  expect(text).toContain("`ads.mjs useful");
  expect(text).toContain("is **not run here**");
  expect(text).not.toMatch(/\bnode [^\n`]*\.mjs/);
  expect(existsSync(join(SKILLS, "argelander-find-papers", "scripts"))).toBe(false);
});

test("the three guides that overlap a research skill carry no method, only the workbench side, and point at the skill", () => {
  const read = (name: string) => readFileSync(join(SKILLS, name, "SKILL.md"), "utf8");
  for (const [name, skill] of [
    ["argelander-find-papers", "find-papers"],
    ["argelander-read-paper", "read-a-paper"],
    ["argelander-argument-graph", "read-a-paper"],
  ] as const) {
    const text = read(name);
    expect(text, name).toContain(`\`${skill}\``);
    expect(text.length, name).toBeLessThan(18_000);
  }
  // the argument graph's method is gone from the guide: the six steps, the kinds, the End rule, the granularity, the JSON example
  const graph = read("argelander-argument-graph");
  for (const gone of [
    "Find the Native arguments",
    "Climb the intermediate chain",
    "Advance to the End arguments",
    "Granularity",
    "Short titles",
    '"kind": "native"',
    "Never refer to an argument by a number or letter code",
  ])
    expect(graph, gone).not.toContain(gone);
  // the reading rules are gone from the read guide, its interface reference stays
  const reading = read("argelander-read-paper");
  for (const gone of [
    "Answer workflow",
    "Common request types",
    "Accuracy rules",
    "Reading priority",
  ])
    expect(reading, gone).not.toContain(gone);
  expect(reading).toContain("[cite: ref-6 | Bok 1934]");
  // the ranking and reporting steps of find-papers are gone from its guide
  const find = read("argelander-find-papers");
  for (const gone of ["### 4. Rank and trim", "### 5. Report", "Find the seeds"])
    expect(find, gone).not.toContain(gone);
});

test("the extraction reads fenced blocks (continuations, comments, pipes) and inline code, and nothing else", () => {
  const md = [
    "Run `argelanderspace library read-jobs --ref-id <id>` or `argelanderspace` alone.",
    "Install with `npm i -g argelanderspace`; the folder is argelanderspace-intake.md.",
    "```bash",
    "argelanderspace search | head -3",
    "argelanderspace argument replace \\",
    "  --json /tmp/g.json   # a comment",
    "cat g.json | argelanderspace argument put <workId> - --rev 3 [--replace]",
    "node /repo/bin.js search",
    "```",
    "| `argelanderspace read <docId> [--manifest refs\\|bib]` | markdown |",
  ].join("\n");
  expect(extractSkillCommands(md).map((c) => c.argv)).toEqual([
    ["library", "read-jobs", "--ref-id", "<id>"],
    ["search"],
    ["argument", "replace", "--json", "/tmp/g.json"],
    ["argument", "put", "<workId>", "-", "--rev", "3", "--replace"],
    ["read", "<docId>", "--manifest", "refs|bib"],
  ]);
});

test("a command that does not exist is reported: unknown command, option, choice, argument count", () => {
  const program = buildProgram();
  const check = (line: string) =>
    checkSkillCommand(program, extractSkillCommands(line)[0]?.argv ?? []);
  expect(check("`argelanderspace library read-jobs --ref-id <id> --limit 5`")).toEqual([]);
  expect(
    check("`argelanderspace discovery search-ads --query q --limit 5 --fields title`")
  ).toEqual([]);
  expect(check("`argelanderspace argument replace --json plan.json`")).toEqual([]);
  // the retired commands take nothing: a guide that still shows their old options is reported
  expect(
    check("`argelanderspace argument put <workId> g.json --rev 0 --replace`").length
  ).toBeGreaterThan(0);
  expect(check("`argelanderspace library --help`")).toEqual([]);
  expect(check("`argelanderspace <group> --help`")).toEqual([]);
  expect(check("`argelanderspace library nope`")[0]).toContain('unknown command "nope"');
  expect(check("`argelanderspace discovery similar --bibcode x`")[0]).toContain(
    'unknown command "similar"'
  );
  expect(check("`argelanderspace discovery search-ads --rows 5`")[0]).toContain(
    "unknown option --rows"
  );
  expect(check("`argelanderspace annotation create-pdf --kind circle`")[0]).toContain("takes");
  expect(check("`argelanderspace read`")[0]).toContain("needs 1 argument");
  expect(check("`argelanderspace list extra`")[0]).toContain("takes 0 argument");
  expect(check("`argelanderspace note w1 some words here`")).toEqual([]);
});

test("a file name that begins like a domain is not an operation id", () => {
  expect(
    extractOperationIds(
      "The files `argument.json`, `library.json` and `argument.read` and `library.read_jobs`."
    ).map((found) => found.id)
  ).toEqual(["argument.read", "library.read_jobs"]);
});

test("an operation id must exist, and its row must show its own command", () => {
  const program = buildProgram();
  const guide = (row: string) => checkSkillGuide(program, row);
  expect(guide("| `library.read_jobs` | `argelanderspace library read-jobs` |")).toEqual([]);
  expect(guide("| `workspace.open_doc` | `argelanderspace open doc --doc-id d` |")).toEqual([]);
  expect(
    guide("| `reader.create_pdf_annotation` | `argelanderspace annotation create-pdf` |")
  ).toEqual([]);
  expect(guide("| `library.nope` | x |")[0]).toContain("not in the catalog");
  expect(
    guide("| `library.read_jobs` | `argelanderspace library read-ads-library` |")[0]
  ).toContain("is the command of library.read_ads_library");
  // the older commands beside an operation are not another operation's
  expect(guide("| `argument.read` | `argelanderspace argument get <workId>` |")).toEqual([]);
  // a dotted name that is not a domain (a file name, a version) is prose
  expect(guide("see `config.toml` and `ads.mjs`")).toEqual([]);
});
