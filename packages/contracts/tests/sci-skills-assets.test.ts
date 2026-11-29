/**
 * The verbatim sci-skills assets (ADR 0017): the shared argument schema and upstream's validator are copies, not
 * restatements. These hashes are the upstream files at commit 46f4b76 (`src/sci-skills/UPSTREAM.md`); a change to a copy
 * makes this fail, and taking a newer upstream is a deliberate edit of both.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SHARED_ARGUMENT_SCHEMA, SHARED_ARGUMENT_UPSTREAM } from "../src/argument-library.js";

const asset = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../src/sci-skills/${name}`, import.meta.url)));
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

describe("sci-skills assets", () => {
  it("argument.schema.json is byte for byte upstream's file", () => {
    expect(sha256(asset("argument.schema.json"))).toBe(
      "36e68e11ebf8cb2bfdaf7abe859a0051a655b0855d3ef9c38bb3e4192e3e97a6"
    );
  });

  it("json-schema.mjs is byte for byte upstream's validator", () => {
    expect(sha256(asset("json-schema.mjs"))).toBe(
      "8f374cc9e8e80da9b52c2b7646a5784a9dd0a9ac969080ca78d86cd5dc9ad716"
    );
  });

  it("the schema the code validates with is the parsed copy, and UPSTREAM.md names the commit and hashes", () => {
    expect(SHARED_ARGUMENT_SCHEMA).toEqual(
      JSON.parse(asset("argument.schema.json").toString("utf8"))
    );
    const note = asset("UPSTREAM.md").toString("utf8");
    expect(note).toContain(SHARED_ARGUMENT_UPSTREAM.commit);
    expect(note).toContain("36e68e11ebf8cb2bfdaf7abe859a0051a655b0855d3ef9c38bb3e4192e3e97a6");
    expect(note).toContain("8f374cc9e8e80da9b52c2b7646a5784a9dd0a9ac969080ca78d86cd5dc9ad716");
  });
});
