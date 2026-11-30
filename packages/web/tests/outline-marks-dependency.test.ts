/** The graph (`src/argument/`) does not depend on the Versions view (`src/research/`): the view depends on the graph. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("the dependency direction between the graph and the Versions view", () => {
  it("no file of src/argument/ imports from ../research", () => {
    const dir = join(__dirname, "..", "src", "argument");
    const offenders = readdirSync(dir)
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .filter((f) => /from\s+["']\.\.\/research/.test(readFileSync(join(dir, f), "utf8")));
    expect(offenders).toEqual([]);
  });
});
