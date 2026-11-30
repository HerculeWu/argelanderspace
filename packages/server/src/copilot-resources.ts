/**
 * The ONE application resource loader of the Copilot's Pi sessions (copilot tickets 03, 08 and 30).
 *
 * Everything the model is instructed with comes through here and nowhere else: the base system prompt (small and
 * always present), the versioned instructions, which are held in memory (not Pi skills, not files), and the skills that
 * ship with the application (copilot ticket 58, ADR 0011), which are files. The instructions are NOT written into the
 * system prompt: they cost the window nothing until the model asks for one (the `text` tool's `load_instruction`),
 * and then the loader hands over exactly the version this application ships. Nothing is discovered from a file system, the
 * environment or the working directory, so no `.pi`, AGENTS file or skill directory of the machine can reach a
 * session (spec §8.1), and the instruction is part of the bundle rather than a loose asset. Two places a skill comes
 * from, both shipped with the application and both read only here, and only when the file tools are on (a skill is read
 * with the `read` tool): the bundled skills folder (`bundledSkillsDir`, the operation guides; the folder the desktop
 * app's "show the skills folder" opens) and the pinned sci-skills copy (`bundledResearchSkillsDir`, the research
 * method, sci-skills-alignment ticket 02). They are listed apart in the prompt.
 */

import { join } from "node:path";
import {
  type LoadSkillsResult,
  loadSkillsFromDir,
  type ResourceLoader,
} from "@earendil-works/pi-coding-agent";
import { PDF_TRANSCRIPTION_INSTRUCTION } from "./copilot-transcription-instruction.js";
import {
  isUserOnlySkill,
  RESEARCH_GLOSSARY_FILE,
  readResearchGlossary,
} from "./research-launch.js";

/**
 * The Copilot's skills from the folder that ships with the application: every bundled skill, nothing from any other
 * place. (Until release-0.2 an allow-list kept three of the six: the guides now describe each step as an operation with
 * its Copilot tool action beside the CLI command for external agents, so one guide serves both entries, ADR 0015's
 * revision of ADR 0011. Plan, Writer, Mail and the shelf have no guide; the Copilot uses those tools as before.)
 */
export function loadBundledSkills(dir: string | null | undefined): LoadSkillsResult {
  if (!dir) return { skills: [], diagnostics: [] };
  return loadSkillsFromDir({ dir, source: "bundled" });
}

/**
 * The research skills (sci-skills, pinned: sci-skills-alignment ticket 02, ADR 0016) of the copy that ships with the
 * application, `root` being its folder (infra `bundledResearchSkillsDir`: upstream's layout, the skills in `skills/`).
 * Nothing else is looked at; no folder, no skills. Pi marks a skill whose front matter says
 * `disable-model-invocation: true` and leaves it out of the model's list: only the user starts those.
 */
export function loadResearchSkills(root: string | null | undefined): LoadSkillsResult {
  if (!root) return { skills: [], diagnostics: [] };
  const loaded = loadSkillsFromDir({ dir: join(root, "skills"), source: "research" });
  // Who may start a skill is the workbench's table (research-launch.ts), not upstream's front matter alone: two skills the
  // user means to mark upstream are not marked yet, and the copy is never edited.
  return {
    ...loaded,
    skills: loaded.skills.map((skill) => ({
      ...skill,
      disableModelInvocation: skill.disableModelInvocation || isUserOnlySkill(skill.name),
    })),
  };
}

export { RESEARCH_GLOSSARY_FILE };

/**
 * The research method's vocabulary (`sci-skills/GLOSSARY.md` of the pinned copy, `root` being its folder) as a block of
 * text to put into a context, or null when the copy or the file is not there, cannot be read, or is not what
 * `PINNED.json` records. The text is the file as shipped, never edited (not even trimmed); the block says where it comes
 * from. A sub-session starts with it (sci-skills-alignment ticket 10, spec Q17); a conversation that starts a research
 * skill reads it with the same function, `readResearchGlossary`, under the same size limit.
 */
export function researchGlossaryBlock(root: string | null | undefined): string | null {
  const state = researchGlossaryState(root);
  return "block" in state ? state.block : null;
}

/**
 * The same, with the reason when the program has a copy and its vocabulary was not usable: `none` (no copy: nothing to say),
 * `block`, or `missing` (a sentence: the check against `PINNED.json` failed, the file cannot be read, or it is empty), which a
 * sub-session's brief and its result say instead of leaving the vocabulary out silently.
 */
export function researchGlossaryState(
  root: string | null | undefined
): { none: true } | { block: string } | { missing: string } {
  if (!root) return { none: true };
  const read = readResearchGlossary(root);
  if ("problem" in read)
    return {
      missing:
        read.problem === "altered"
          ? "its file differs from the pinned copy"
          : `its file cannot be read${read.code ? ` (${read.code})` : ""}`,
    };
  if (!read.text.trim()) return { missing: "its file is empty" };
  return {
    block: `<research_glossary source="sci-skills/${RESEARCH_GLOSSARY_FILE}">\n${read.text}\n</research_glossary>`,
  };
}

const escapeXml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

/**
 * How the model is told to run a research skill's scripts. With the `sci` tool (offered where the program has the bundled
 * copy) it gives the script's name and command; the skills' own `node <skill-dir>/scripts/…` lines are not run from
 * `bash`, because the desktop package's Node is not on `PATH` and the application does not change it (sci-skills-alignment
 * ticket 03). Without the tool, nothing can run them and the model is told to say so.
 */
const RESEARCH_SCRIPTS_SENTENCE = {
  runnable:
    "Run a skill's scripts with the sci tool (action run_script, or run_script_write for library merge, progress init and proposal convert): give the script's name (the file name without .mjs, e.g. `library`), its command, and the rest of the line as args, e.g. library check papers/x; never node <skill-dir>/scripts/…, which cannot be run here. find-papers' ads.mjs is not run: search ADS with the library tool's search_ads.",
  not_runnable:
    "Their scripts are not run from the Copilot in this version: say so when a step needs one.",
} as const;

/**
 * The listing of the research skills in the system prompt, apart from Pi's own `<available_skills>` block (the
 * operation guides): the model-invocable ones only, as name, description and file location, under a short paragraph.
 * Empty when there is none to list. The glossary is not in it: a skill points the model to `GLOSSARY.md` itself.
 */
export function formatResearchSkillsForPrompt(
  skills: LoadSkillsResult["skills"],
  scriptsRunnable = false
): string {
  const visible = skills.filter((skill) => !skill.disableModelInvocation);
  if (visible.length === 0) return "";
  const lines = [
    "",
    "",
    `The research skills below are the sci-skills method, one fixed copy that ships with the application and is never edited; they are apart from the application's own skills, which are listed separately. Read a skill's file with the read tool when the task matches its description, and resolve its relative paths against the skill's folder (the folder above them holds GLOSSARY.md). ${RESEARCH_SCRIPTS_SENTENCE[scriptsRunnable ? "runnable" : "not_runnable"]} Skills that only the user starts are not listed.`,
    "",
    "<research_skills>",
  ];
  for (const skill of visible) {
    lines.push("  <skill>");
    lines.push(`    <name>${escapeXml(skill.name)}</name>`);
    lines.push(`    <description>${escapeXml(skill.description)}</description>`);
    lines.push(`    <location>${escapeXml(skill.filePath)}</location>`);
    lines.push("  </skill>");
  }
  lines.push("</research_skills>");
  return lines.join("\n");
}

export interface AppInstruction {
  /** The name the model asks for. */
  name: string;
  /** The version of the instruction text this application ships; it changes whenever the text does. */
  version: number;
  /** One line: when to load it. */
  description: string;
  text: string;
}

/** Every instruction the application ships. A new one is added here and nowhere else. */
export const APP_INSTRUCTIONS: readonly AppInstruction[] = [PDF_TRANSCRIPTION_INSTRUCTION];

export type ApplicationResourceLoader = ResourceLoader & {
  /** The named instruction, or null: the model's `load_instruction` is answered from this and nothing else. */
  getInstruction(name: string): AppInstruction | null;
  /** The names of the instructions that can be loaded. */
  instructionNames(): string[];
};

/**
 * `extensions` is the (empty) runtime the session needs; `systemPrompt` builds the base instruction of the session
 * (which tools are present decides what it says). The instructions are held here in memory: never written to a file,
 * never in the prompt, never a Pi skill.
 */
export function createApplicationResourceLoader(options: {
  extensions: ReturnType<ResourceLoader["getExtensions"]>;
  systemPrompt: () => string;
  /** The bundled skills this session lists (`loadBundledSkills`); none when absent. */
  skills?: () => LoadSkillsResult;
  /** The research skills this session lists (`loadResearchSkills`), in a block of their own after the base prompt. */
  researchSkills?: () => LoadSkillsResult;
  /** Whether the `sci` tool is offered to this session: what the research skills' block says about their scripts. */
  researchScripts?: boolean;
  /** Throws what a session would when asked to extend its resources (nothing may add any). */
  refuseExtension: () => never;
}): ApplicationResourceLoader {
  return {
    getExtensions: () => options.extensions,
    // The versioned instructions are not Pi skills (a skill has a file path; they are not files): they are reachable only
    // through `getInstruction` (the `load_instruction` tool). The only skills are the bundled ones, given by the host.
    getSkills: () => options.skills?.() ?? { skills: [], diagnostics: [] },
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () =>
      options.systemPrompt() +
      formatResearchSkillsForPrompt(
        options.researchSkills?.().skills ?? [],
        options.researchScripts === true
      ),
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [],
    getAppendSystemPromptSources: () => [],
    extendResources: () => options.refuseExtension(),
    reload: async () => {},
    getInstruction: (name) => APP_INSTRUCTIONS.find((item) => item.name === name) ?? null,
    instructionNames: () => APP_INSTRUCTIONS.map((item) => item.name),
  };
}
