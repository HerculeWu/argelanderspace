/**
 * Starting a research skill from a page button (sci-skills-alignment ticket 11; the same way the Library's intake entries start
 * a move-in, project-intake ticket 06). A page that wants a skill run asks the Copilot panel through the workspace:
 *
 *     ws.startSkill?.("read-a-paper", [{ kind: "work", id: work.id, label: launchLabel(work.title) }]);
 *
 * What happens: the panel opens, a NEW conversation is created, and ONE fixed message goes into it in the user's name,
 * visible like any other, carrying the skill and the objects (`launch`). The server puts the skill's text, the method's
 * vocabulary and the workbench's adaptation into that message (they are not in the prompt otherwise); the panel's skill menu
 * does the same through its chip. The panel reads the model catalog afresh, picks the model the way a move-in does, and when
 * the skill cannot start (the file and command permission is off, no model can run it, the copy is altered, the skill is not
 * ready) it shows a card saying why and sends nothing.
 *
 * The page gives only what is its own: `kind` (a lower-case word such as `work`, `proposal`, `round`), `id` (the object's id,
 * 200 characters at most, no control characters) and an optional `label` (page text such as a title, at most `SKILL_LAUNCH_LABEL_MAX`
 * code points: pass it through `launchLabel`, which is the one place the page shortens it; a longer label is refused whole).
 * The label is shown to the user and handed to the model as data; it is never part of the message text, so a title cannot
 * become an instruction. At most five objects. The page does not compose the message: its words are the panel's.
 */
import { shortenSkillLabel, type SkillLaunchObject } from "@argelanderspace/contracts";

export type { SkillLaunchObject };

/** One request: `seq` counts up, so the same skill asked twice is two requests. */
export interface SkillRequest {
  seq: number;
  skill: string;
  objects?: SkillLaunchObject[];
}

/** The page's call: what `Workspace.startSkill` is. */
export type StartSkill = (skill: string, objects?: SkillLaunchObject[]) => void;

/**
 * A page label as the launch takes it (`shortenSkillLabel` of the contracts, the cleaning the server applies too): control
 * characters, bidirectional controls, zero-width characters and line or paragraph separators out, at most
 * `SKILL_LAUNCH_LABEL_MAX` code points (the unit the schema counts in), cut between code points.
 */
export const launchLabel = (text: string): string => shortenSkillLabel(text);
