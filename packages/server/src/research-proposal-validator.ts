/**
 * The validator of the proposal round files (shared by the page's routes, the operations and the write path, so none of them
 * imports another for it): the schema is taken from the bundled copy once, after its bytes are compared with `PINNED.json`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { schemaProblemLines } from "@argelanderspace/contracts";
import type { RoundValidator } from "@argelanderspace/core";
import { pinnedProblems } from "./sci-scripts.js";

const SCHEMA_FILE = "skills/research-proposal/schema/proposal.schema.json";

/**
 * The validator of one read: the schema is taken from the bundled copy once, after its bytes are compared with
 * `PINNED.json`. When no check is possible (no copy, not the pinned one, unreadable) every round is `unchecked`, and the
 * reason says which of those it is.
 */
export function proposalValidator(researchSkillsDir: string | null | undefined): RoundValidator {
  let schema: unknown;
  let why: string | null = null;
  if (!researchSkillsDir) {
    why = "this build has no bundled copy of the research skills to take the proposal schema from";
  } else {
    const pinned = pinnedProblems(researchSkillsDir, [SCHEMA_FILE]);
    if ("unreadable" in pinned) why = pinned.unreadable;
    else if (pinned.problems.length > 0)
      why = `the bundled research skills are not the pinned copy (${pinned.problems.join("; ")})`;
    else {
      try {
        schema = JSON.parse(readFileSync(join(researchSkillsDir, SCHEMA_FILE), "utf8"));
      } catch (err) {
        why = `the bundled proposal schema cannot be read (${(err as NodeJS.ErrnoException).code ?? "not valid JSON"})`;
      }
    }
  }
  const unusable = why;
  return (value) =>
    unusable === null ? schemaProblemLines(schema, value) : { unchecked: unusable };
}
