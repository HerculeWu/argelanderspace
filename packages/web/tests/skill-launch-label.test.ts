/**
 * The page's label of a launch object and the contract's schema count the same thing (code points, one constant), so a title
 * with characters outside the BMP is shortened by the page, never refused whole; the page and the host clean the same set.
 */
import { SKILL_LAUNCH_LABEL_MAX, SkillLaunchRequestSchema } from "@argelanderspace/contracts";
import { expect, test } from "vitest";
import { launchLabel } from "../src/copilot/skill-launch";

const request = (label: string) => SkillLaunchRequestSchema.safeParse({ skill: "read-a-paper", objects: [{ kind: "work", id: "w1", label }] });

test("a long title of astral characters is cut at the shared limit, between code points, and accepted by the schema", () => {
  const title = "𝒜".repeat(300); // each is two UTF-16 units and one code point
  const label = launchLabel(title);
  expect([...label]).toHaveLength(SKILL_LAUNCH_LABEL_MAX);
  expect(label.length).toBe(2 * SKILL_LAUNCH_LABEL_MAX);
  expect(label).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/); // no half of a pair
  expect(request(label).success).toBe(true);
  // not shortened by the page: refused whole, as the contract says
  expect(request("x".repeat(SKILL_LAUNCH_LABEL_MAX + 1)).success).toBe(false);
  expect(request("𝒜".repeat(SKILL_LAUNCH_LABEL_MAX + 1)).success).toBe(false);
  expect(request("𝒜".repeat(SKILL_LAUNCH_LABEL_MAX)).success).toBe(true);
});

test("control, bidirectional, zero-width and separator characters are replaced by a space", () => {
  expect(launchLabel("a‮b​c d e⁦f⁩g‏h\u0000i\u001Fj")).toBe("a b c d e f g h i j");
  expect(launchLabel("  title\n")).toBe("title");
});

test("every invisible format character goes, tag characters and U+061C included; ZWJ and ZWNJ between characters stay", () => {
  const tags = String.fromCodePoint(0xe0001, 0xe0049, 0xe0067, 0xe007f); // a hidden "Ig" behind the title
  expect(launchLabel(`Title${tags}`)).toBe("Title");
  expect(launchLabel("a؜b")).toBe("a b");
  expect(launchLabel("a­b")).toBe("ab");
  expect(launchLabel("a⁥b\u{E0100}c﻿d᠎e⁢f")).toBe("a b c d e f");
  // emoji sequences and Persian are not taken apart
  expect(launchLabel("👨‍👩‍👧 family")).toBe("👨‍👩‍👧 family");
  expect(launchLabel("می‌خواهم")).toBe("می‌خواهم");
  // a run of joiners (bits hidden in a title) or one at an edge does not stay
  expect(launchLabel("a‍‌‍‌b")).toBe("a b");
  expect(launchLabel("‍title‌")).toBe("title");
  // a label with nothing visible left is empty (the callers keep none)
  expect(launchLabel("​‮\u{E0041}")).toBe("");
});
