/**
 * `argument guide` (sci-skills-alignment ticket 21, ADR 0016): the method is the research skill's, handed over as the pinned
 * upstream text itself and followed by the workbench side, the one text written here. Held here: the upstream text is the
 * bundled file byte for byte (pages joined), a copy that does not match its record is refused with none of it, a Paper's
 * answer carries nothing of a skill only the user starts, every action the workbench side names is the tool's, and every
 * answer is bounded by the window.
 */
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { ARGUMENT_TOOL_ACTIONS } from "@argelanderspace/contracts";
import { expect, test } from "vitest";
import {
  ARGUMENT_WORKBENCH_RULES,
  GUIDE_FILES,
  GUIDE_PAGE_BYTES,
  GUIDE_PAPER_SKILL,
  GUIDE_SKILL,
  PAPER_METHOD_POINTER,
} from "../src/copilot-argument-guide.js";
import { ARGUMENT_PROMPT, createArgumentTool } from "../src/copilot-argument-tool.js";
import { RESEARCH_SKILL_TABLE } from "../src/research-launch.js";
import { copyOfSciSkills, editCopy, REPO_SCI_SKILLS } from "./sci-fixture.js";

const skillDoc = readFileSync(
  fileURLToPath(new URL("../../../skills/argelander-argument-graph/SKILL.md", import.meta.url)),
  "utf8"
);
const upstream = (file: string) => readFileSync(join(REPO_SCI_SKILLS, file), "utf8");

interface Page {
  ok: boolean;
  status: string;
  detail?: string;
  note?: string;
  guide?: {
    from: number;
    to: number;
    total: number;
    status: string;
    rules?: string;
    parts: { file: string; from: number; text: string }[];
    source: string;
  };
}

const tool = (root: string | null, room?: number) =>
  createArgumentTool({
    argument: {} as never,
    viewAction: async () => ({ ok: true }) as never,
    admitting: () => true,
    researchSkillsDir: () => root,
    ...(room === undefined ? {} : { budget: () => room }),
  });
async function guide(
  t: ReturnType<typeof tool>,
  params: Record<string, unknown> = {}
): Promise<{ page: Page; text: string }> {
  const result = await (
    t as unknown as {
      execute: (id: string, p: unknown) => Promise<{ content: { text: string }[] }>;
    }
  ).execute("g1", { action: "guide", ...params });
  const text = result.content[0]?.text ?? "{}";
  return { page: JSON.parse(text) as Page, text };
}
/** Every page of a Work's guide, from offset 0 on, as the model would follow `partial`. */
async function allPages(t: ReturnType<typeof tool>) {
  const pages: { page: Page; text: string }[] = [];
  let offset = 0;
  for (let i = 0; i < 200; i++) {
    const got = await guide(t, { offset });
    pages.push(got);
    expect(got.page.ok).toBe(true);
    const g = got.page.guide;
    if (!g || g.status === "complete") return pages;
    expect(g.to).toBeGreaterThan(g.from);
    offset = g.to;
  }
  throw new Error("the guide never completed");
}
const joined = (pages: { page: Page }[]) => {
  const files = new Map<string, string>();
  for (const { page } of pages)
    for (const part of page.guide?.parts ?? []) {
      const had = files.get(part.file) ?? "";
      expect(part.from, part.file).toBe(had.length);
      files.set(part.file, had + part.text);
    }
  return files;
};

test("a Work's guide is the pinned upstream text of read-a-paper and the files it points at, byte for byte, in pages", async () => {
  expect(RESEARCH_SKILL_TABLE[GUIDE_SKILL]?.userOnly).toBe(false);
  for (const room of [undefined, 40_000, 9_000]) {
    const pages = await allPages(tool(REPO_SCI_SKILLS, room));
    const files = joined(pages);
    expect([...files.keys()]).toEqual([...GUIDE_FILES]);
    for (const file of GUIDE_FILES)
      expect(Buffer.from(files.get(file) as string).equals(Buffer.from(upstream(file)))).toBe(true);
    if (room === 9_000) expect(pages.length).toBeGreaterThan(2);
    // the workbench side comes once, with the first page, never inside an upstream part
    expect(pages[0]?.page.guide?.rules).toBe(ARGUMENT_WORKBENCH_RULES);
    for (const { page } of pages.slice(1)) expect(page.guide?.rules).toBeUndefined();
    expect(pages[0]?.page.guide?.source).toContain("unmodified upstream");
    expect(pages.at(-1)?.page.note).toContain("complete");
    // no page is cut without saying so
    for (const { page } of pages.slice(0, -1)) expect(page.note).toContain("NOT read yet");
  }
});

test("every page stays within the ceiling, the window's room, and says how much is left", async () => {
  const total = GUIDE_FILES.reduce((sum, file) => sum + upstream(file).length, 0);
  for (const room of [undefined, 400_000, 30_000, 9_000]) {
    for (const { page, text } of await allPages(tool(REPO_SCI_SKILLS, room))) {
      expect(Buffer.byteLength(text)).toBeLessThanOrEqual(GUIDE_PAGE_BYTES);
      // what the window can really take of one result: the room less the record that travels with it
      if (room !== undefined) expect(Buffer.byteLength(text)).toBeLessThanOrEqual(room - 1_538);
      expect(page.guide?.total).toBe(total);
    }
  }
  // past the end: refused, never an empty "complete"
  const past = (await guide(tool(REPO_SCI_SKILLS), { offset: total + 1 })).page;
  expect(past).toMatchObject({ ok: false, status: "out_of_range" });
  // a window that cannot hold even the frame: capacity, not a cut sentence
  const tiny = (await guide(tool(REPO_SCI_SKILLS, 1_700))).page;
  expect(tiny).toMatchObject({ ok: false, status: "capacity" });
  expect(tiny.guide).toBeUndefined();
});

test("a copy that does not match its record is refused, and none of the upstream text is returned", async () => {
  const copy = copyOfSciSkills();
  const file = GUIDE_FILES[1] as string;
  const marker = "ALTERED-BY-SOMEONE";
  editCopy(copy, file, `${marker}\n${upstream(file)}`, { keepRecord: true });
  const { page, text } = await guide(tool(copy));
  expect(page).toMatchObject({ ok: false, status: "unavailable" });
  expect(page.detail).toContain("does not match its record");
  expect(page.detail).toContain(file);
  expect(text).not.toContain(marker);
  expect(page.guide).toMatchObject({ source: "workbench" });
  expect((page.guide as { parts?: unknown }).parts).toBeUndefined();
  // not even the unaltered files of that copy are given out beside it
  for (const other of GUIDE_FILES.filter((f) => f !== file))
    expect(text).not.toContain(upstream(other).slice(200, 280));
  // a record that lists no such file is the same refusal
  const unlisted = copyOfSciSkills();
  editCopy(unlisted, "PINNED.json", '{"files": []}', { keepRecord: true });
  expect((await guide(tool(unlisted))).page).toMatchObject({
    ok: false,
    status: "unavailable",
    reason: "altered",
  });
});

test("a program with no bundled copy says so and gives only the workbench side", async () => {
  const { page } = await guide(tool(null));
  expect(page.ok).toBe(true);
  expect(page.note).toContain("no bundled research skills");
  expect(page.guide).toMatchObject({ source: "workbench", rules: ARGUMENT_WORKBENCH_RULES });
  expect((page.guide as { parts?: unknown }).parts).toBeUndefined();
});

test("a Paper's guide carries nothing of the skill only the user starts: the workbench side and a pointer", async () => {
  expect(RESEARCH_SKILL_TABLE[GUIDE_PAPER_SKILL]?.userOnly).toBe(true);
  const secret = upstream(`skills/${GUIDE_PAPER_SKILL}/SKILL.md`);
  // the lines only that skill has (the two skills share a few sentences, which a Work's guide rightly carries)
  const handedOut = GUIDE_FILES.map((file) => upstream(file)).join("\n");
  const lines = secret.split("\n").filter((line) => line.length >= 50 && !handedOut.includes(line));
  expect(lines.length).toBeGreaterThan(10);
  const answers = [
    await guide(tool(REPO_SCI_SKILLS), { paper: "tail-width" }),
    ...(await allPages(tool(REPO_SCI_SKILLS))),
    await guide(tool(REPO_SCI_SKILLS, 9_000), { paper: "x" }),
  ];
  for (const { text } of answers) {
    for (const line of lines) expect(text).not.toContain(JSON.stringify(line).slice(1, -1));
    expect(text).not.toContain(`skills/${GUIDE_PAPER_SKILL}/SKILL.md`);
  }
  const paper = answers[0]?.page as Page;
  expect(paper.ok).toBe(true);
  expect(paper.note).toBe(PAPER_METHOD_POINTER);
  expect(paper.note).toContain("the user starts from the skill menu");
  expect(paper.guide?.rules).toBe(ARGUMENT_WORKBENCH_RULES);
  expect(paper.guide?.parts).toBeUndefined();
  // the upstream files of a Work's guide are not the user-only skill's either
  for (const file of GUIDE_FILES) expect(file).not.toContain(GUIDE_PAPER_SKILL);
});

test("GUIDE_FILES are the files the pinned read-a-paper SKILL.md points at (a changed upstream is looked at here)", () => {
  const folder = `skills/${GUIDE_SKILL}`;
  const links = new Set<string>();
  for (const file of GUIDE_FILES.slice(0, 3)) {
    const text = upstream(file);
    for (const [, target] of text.matchAll(/\]\(([^)#\s]+\.md)\)/g))
      links.add(posix.join(posix.dirname(file), target as string));
    for (const [, target] of text.matchAll(/`((?:\.\.\/)+[A-Za-z0-9_.-]+\.md)`/g))
      links.add(posix.join(folder, target as string));
  }
  // what is pointed at and not handed over: the schema README, which sits in the folder of a skill only the user starts
  const refused = new Set([`skills/${GUIDE_PAPER_SKILL}/schema/README.md`]);
  const handed = new Set(GUIDE_FILES);
  expect([...links].filter((l) => !handed.has(l) && !refused.has(l))).toEqual([]);
  expect([...GUIDE_FILES.slice(1)].filter((f) => !links.has(f) && f !== "GLOSSARY.md")).toEqual([]);
  expect(links.has("GLOSSARY.md")).toBe(true);
});

test("the workbench side names only the tool's own actions, the skill's Copilot row says them too, and no CLI", () => {
  const actions = new Set<string>(ARGUMENT_TOOL_ACTIONS);
  // `argument <action>` and the action lists after a colon or "for"
  const named = new Set<string>();
  for (const [, name] of ARGUMENT_WORKBENCH_RULES.matchAll(/\bargument (?!tool\b)([a-z_]+)/g))
    named.add(name as string);
  for (const [, name] of ARGUMENT_WORKBENCH_RULES.matchAll(
    /\b(create|update|delete|undo_delete|add_edge|remove_edge|write_reading|read_reading|replace|clear|check|open|read)\b/g
  ))
    named.add(name as string);
  expect(named.size).toBeGreaterThanOrEqual(10);
  expect([...named].filter((name) => !actions.has(name))).toEqual([]);
  // the guide for the same Copilot reader speaks of the same operations
  for (const name of ["replace", "write_reading", "read_reading", "check", "undo_delete"])
    expect(skillDoc).toContain(name);
  for (const phrase of ["expectedFingerprint", "confirmation card", "reader", "sci tool"])
    expect(ARGUMENT_WORKBENCH_RULES.toLowerCase()).toContain(phrase.toLowerCase());
  expect(ARGUMENT_WORKBENCH_RULES).not.toMatch(/argelanderspace|argument put|argument get|--rev/);
  // it is short: the workbench writes no method
  expect(Buffer.byteLength(ARGUMENT_WORKBENCH_RULES)).toBeLessThan(3_000);
  for (const word of ["Toulmin", "Native", "Qualifier", "Rebuttal", "End argument"])
    expect(ARGUMENT_WORKBENCH_RULES).not.toContain(word);
});

test("the method is returned on demand: the tool description and the base prompt hold none of it", () => {
  const t = createArgumentTool({} as never) as unknown as {
    description: string;
    parameters: unknown;
  };
  for (const phrase of ["Toulmin", "Find the Native arguments", "Climb the intermediate chain"]) {
    expect(t.description).not.toContain(phrase);
    expect(ARGUMENT_PROMPT).not.toContain(phrase);
  }
  expect(t.description).toContain("guide {offset}");
  const bytes = (text: string) => Buffer.byteLength(text);
  const total = bytes(t.description) + bytes(JSON.stringify(t.parameters)) + bytes(ARGUMENT_PROMPT);
  // what a session always carries for the tool (3 438 before ticket 21; the guide sentence is a few bytes longer)
  expect(total).toBeLessThan(3_500);
});
