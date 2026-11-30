/**
 * The drift check of the bundled operation guides (release-0.2 ticket 12): every `argelanderspace …` command in
 * `skills/<name>/SKILL.md` and `skills/README.md` is a command the program really has, with options it really takes, and every
 * operation id the guides name is in the catalog (on a table row whose command is the operation's own). The extraction
 * is `src/skill-commands.ts`, which ticket 15's e2e reuses to run the same commands.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ArgumentToolGraphBodySchema,
  DiscoverySearchAdsSchema,
  ProposalDecideParamsSchema,
} from "@argelanderspace/contracts";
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

test("the find-papers guide's statement that the record order is ADS's ranking holds because the operation asks for it", () => {
  const text = readFileSync(join(SKILLS, "argelander-find-papers", "SKILL.md"), "utf8");
  expect(text).toContain("`sort: score desc`");
  const source = readFileSync(
    fileURLToPath(new URL("../../infra/src/sources/ads-search.ts", import.meta.url)),
    "utf8"
  );
  expect(source).toContain('sort: "score desc"');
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
  // the read guide carries no argument-graph method (that is `read-a-paper`'s), but it keeps the workbench's guidance for ordinary Q&A
  const reading = read("argelander-read-paper");
  for (const gone of [
    "Toulmin",
    "Native argument",
    "End argument",
    "Grounds",
    "Warrant",
    "Rebuttal",
  ])
    expect(reading, gone).not.toContain(gone);
  for (const kept of [
    "## Reading priority",
    "## Answer workflow",
    "## Common request types",
    "## Accuracy rules",
    "Never describe a cited external algorithm as this paper's contribution",
    "Do not treat every cited algorithm as proposed by this paper",
  ])
    expect(reading, kept).toContain(kept);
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

test("an operation of a domain whose name has an underscore is checked too (argument_library.*)", () => {
  const program = buildProgram();
  expect(
    extractOperationIds("`argument_library.read` and `argument_library.nope`").map((f) => f.id)
  ).toEqual(["argument_library.read", "argument_library.nope"]);
  expect(
    checkSkillGuide(program, "The operation `argument_library.read` lists the members.")
  ).toEqual([]);
  expect(checkSkillGuide(program, "The operation `argument_library.nope` does it.")[0]).toContain(
    "not in the catalog"
  );
});

test("an option whose values are words with a space (--judgement 'not done') is checked like any other: a value it does not take is reported, a listed set is checked value by value", () => {
  const program = buildProgram();
  const fence = (judgement: string) =>
    `\`\`\`bash\nargelanderspace proposal judge --name p --round 1 --conjecture C1 --judgement ${judgement} --words w\n\`\`\``;
  expect(checkSkillGuide(program, fence("held"))).toEqual([]);
  expect(checkSkillGuide(program, fence("'not done'"))).toEqual([]);
  expect(checkSkillGuide(program, fence("'held|failed|not done'"))).toEqual([]);
  expect(checkSkillGuide(program, fence("maybe"))[0]).toContain('not "maybe"');
  expect(checkSkillGuide(program, fence("'not finished'"))[0]).toContain('not "not finished"');
  expect(checkSkillGuide(program, fence("'held|failed|maybe'"))[0]).toContain('not "maybe"');
});

const PLUGIN_GUIDE = join(PLUGIN_ONLY, "argelander-with-sci-skills", "SKILL.md");
const pluginGuide = () => readFileSync(PLUGIN_GUIDE, "utf8");

test("the guides that ship together do not contradict each other about the argument library folder: only the plugin guide states the rule, the others limit their ban to the literature library", () => {
  const graph = readFileSync(join(SKILLS, "argelander-argument-graph", "SKILL.md"), "utf8");
  const plugin = pluginGuide();
  // the sentences the first round had: a ban on hand-reading and hand-writing the argument library folder
  for (const text of [graph, plugin]) {
    expect(text).not.toContain("do not write those files by hand or with a file tool");
    expect(text).not.toMatch(/never hand-read or hand-write files under `literatures\/`/);
  }
  // the plugin guide is the one place: external agents may read the folder by path and write it directly
  expect(plugin).toContain("**Write the folder directly**");
  expect(plugin).toContain(
    "only the argument library folder is for the research skills to read by path"
  );
  // the graph guide says the Copilot's own file tools refuse the folder, points external agents at the plugin guide, and
  // limits its ban to the literature library itself
  expect(graph).toContain("the Copilot writes the graph through the operations below");
  // ... except `shorts/` and `writing/`, which the Copilot's `write` and `edit` may write (2026-11-30)
  expect(graph).toContain(
    "except `<data dir>/argument-library/shorts/` and `<data dir>/argument-library/writing/`"
  );
  // the shell is not guarded (ADR 0011): the guide must not say it refuses the folder
  expect(graph).toContain("the shell is not guarded");
  expect(graph).not.toMatch(/`write`, the shell\) refuse/);
  expect(graph).toContain("write the folder directly");
  expect(graph).toContain("`argelander-with-sci-skills`");
  expect(graph).toContain("The argument library folder is not in that rule");
  // no guide in the folder forbids writing a whole `literatures/` tree without the exception
  for (const { file, text } of guides())
    expect(text, file).not.toMatch(
      /never (?:hand-)?(?:read or )?(?:hand-)?write (?:any )?files under `literatures\/`/i
    );
});

test("the plugin guide's `argument replace` example is runnable: the graph is the skill's argument.json without `version`, and that is exactly what the operation's parameter schema accepts", () => {
  const plugin = pluginGuide();
  expect(plugin).toContain("without its `version` key");
  const file = {
    version: 1,
    paper: { id: "2025arXiv250117225W", title: "A paper" },
    arguments: [{ id: "a1", claim: "c" }],
    figures: [],
    edges: [],
  };
  const { version: _version, ...graph } = file;
  expect(ArgumentToolGraphBodySchema.safeParse(graph).success).toBe(true);
  // the file as the skill writes it is refused: this is why the guide says to drop the key
  expect(ArgumentToolGraphBodySchema.safeParse(file).success).toBe(false);
  // the JSON block of the guide parses, has the three parameters and no `version`
  const block = /```json\n([\s\S]*?)\n```/.exec(plugin)?.[1] ?? "";
  const example = JSON.parse(block) as { graph: Record<string, unknown> };
  expect(Object.keys(example).sort()).toEqual(["expectedFingerprint", "graph", "workId"]);
  expect(example.graph).not.toHaveProperty("version");
  expect(ArgumentToolGraphBodySchema.safeParse(example.graph).success).toBe(true);
});

test("the plugin guide is true about what the workbench reads and limits: the folder rule is pointed at not half-listed, the ADS key file is read only on import, --field has its three forms, the query limit is the schema's", () => {
  const plugin = pluginGuide();
  // the `%XX` rule is not listed here (a list of some of the characters is wrong by omission): it names the rule's owner
  expect(plugin).not.toContain('`/ \\ : * ? " < > |`');
  expect(plugin).toContain("by a rule that is the workbench's and is not repeated here");
  expect(plugin).toContain("literatures/library/library.json");
  expect(plugin).toContain("has only a PDF Doc counts as having none");
  // ~/.ads/dev_key: read once, when the user chooses to import it
  expect(plugin).not.toContain("The workbench does not read that file:");
  expect(plugin).toContain("reads it once only when the user chooses to import it");
  // --field forms are the contract's pattern
  const field = ProposalDecideParamsSchema.shape.field;
  for (const form of ["for_user.0", "needs.1.text", "progress.decided.2"])
    expect(field.safeParse(form).success).toBe(true);
  expect(plugin).toContain("for_user.N, needs.N.text or progress.decided.N");
  // the query limit
  const ads = (n: number) =>
    DiscoverySearchAdsSchema.safeParse({ action: "search_ads", query: "x".repeat(n) }).success;
  expect([ads(500), ads(501)]).toEqual([true, false]);
  expect(plugin).toContain("at most 500 characters");
});
