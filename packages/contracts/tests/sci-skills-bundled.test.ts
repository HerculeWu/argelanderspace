/**
 * The two verbatim files this package keeps (`src/sci-skills/`) are the same bytes as their twins in the pinned
 * sci-skills copy that ships with the application (the repository's `sci-skills/`, sci-skills-alignment ticket 02): one
 * upstream commit, one set of bytes. Only the repository holds that folder.
 */

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const bundled = (path: string) => new URL(`../../../sci-skills/${path}`, import.meta.url);
const own = (name: string) => new URL(`../src/sci-skills/${name}`, import.meta.url);

describe("the bundled sci-skills copy and the assets of contracts", () => {
  it("is in the repository next to the packages", () => {
    expect(existsSync(fileURLToPath(bundled("PINNED.json")))).toBe(true);
  });

  for (const [name, upstream] of [
    ["argument.schema.json", "skills/build-paper-argument/schema/argument.schema.json"],
    ["json-schema.mjs", "skills/build-paper-argument/scripts/json-schema.mjs"],
  ] as const)
    it(`${name} is byte for byte the bundled ${upstream}`, () => {
      expect(readFileSync(own(name)).equals(readFileSync(bundled(upstream)))).toBe(true);
    });

  it("records the same upstream commit as UPSTREAM.md", () => {
    const pinned = JSON.parse(readFileSync(bundled("PINNED.json"), "utf8")) as { commit: string };
    expect(readFileSync(own("UPSTREAM.md"), "utf8")).toContain(pinned.commit);
  });
});
