/**
 * `schemaProblemLines` words a proposal's schema problems exactly as upstream's `proposal.mjs` `schemaProblems` does
 * (sci-skills-alignment ticket 12), over the bundled copy of the script and its schema: a card with an id, a card without,
 * a problem at the top of the file, a nested one.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, test } from "vitest";
import { schemaProblemLines } from "../src/index.js";

const SKILL = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../sci-skills/skills/research-proposal"
);
// biome-ignore lint/suspicious/noExplicitAny: an untyped upstream module
const up: any = await import(pathToFileURL(join(SKILL, "scripts/proposal.mjs")).href);
const schema = JSON.parse(readFileSync(join(SKILL, "schema/proposal.schema.json"), "utf8"));

const base = {
  version: 1,
  name: "p",
  round: 1,
  goal: { question: "q", object: "o", levers: "l", quantities: "", notes: "" },
  cards: [] as unknown[],
  edges: [] as unknown[],
};

describe("the schema problems read as upstream's do", () => {
  const cases: Record<string, unknown> = {
    "a card with an id and a missing field": {
      ...base,
      cards: [
        {
          id: "V1",
          kind: "verification",
          cost: "costly",
          design: "d",
          needs: [],
          yields: "y",
          scale: 3,
        },
      ],
    },
    "a card without an id": { ...base, cards: [{ kind: "verification" }] },
    "the file itself": { version: 1, name: "p" },
    "a nested problem": {
      ...base,
      cards: [{ id: "C1", kind: "conjecture", claim: 1, warrant: "w", criterion: "c" }],
      edges: [{ from: "V1" }],
    },
    "not an object": [],
  };
  for (const [name, value] of Object.entries(cases))
    test(name, () => {
      expect(schemaProblemLines(schema, value)).toEqual(up.schemaProblems(value));
    });
});
