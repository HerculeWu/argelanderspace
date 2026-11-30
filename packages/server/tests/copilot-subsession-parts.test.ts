/**
 * The pieces of a sub-session that need no host (sci-skills-alignment ticket 10): the brief text, the report's fit to
 * the window left, the record on disk, and the vocabulary block that a sub-session starts with (and a conversation that
 * starts a research skill is given through the same function).
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SUBSESSION_STATUSES,
  type SubsessionTranscript,
  subsessionCallId,
  subsessionOfCall,
} from "@argelanderspace/contracts";
import { afterEach, beforeEach, expect, test } from "vitest";
import { researchGlossaryBlock, researchGlossaryState } from "../src/copilot-resources.js";
import {
  BRIEF_MAX_CHARS,
  briefText,
  fitReport,
  REPORT_MAX_CHARS,
  SubsessionStore,
} from "../src/copilot-subsession.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "subsession-parts-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const CONVERSATION = "11111111-1111-4111-8111-111111111111";
const transcript = (
  id: string,
  over: Partial<SubsessionTranscript> = {}
): SubsessionTranscript => ({
  version: 1,
  id,
  conversationId: CONVERSATION,
  toolCallId: "call_1",
  runId: "22222222-2222-4222-8222-222222222222",
  status: "completed",
  brief: "the brief",
  report: "the report",
  startedAt: "2026-11-28T10:00:00.000Z",
  endedAt: "2026-11-28T10:01:00.000Z",
  steps: 1,
  messages: [{ id: "m1", role: "assistant", text: "the report" }],
  ...over,
});

test("the brief carries the paths as text, in order, and reads none of them", () => {
  expect(briefText("Read it.")).toBe("Read it.");
  expect(briefText("Read it.", ["a/b.md", "c.tex"])).toBe(
    "Read it.\n\nFiles named in the brief (paths only; read them yourself):\n- a/b.md\n- c.tex"
  );
  expect(BRIEF_MAX_CHARS).toBeGreaterThan(1000);
});

test("a report that fits the room goes back whole; a longer one is cut at the cap or at the room and says so", () => {
  expect(fitReport("short", undefined)).toEqual({ text: "short", cut: false });
  expect(fitReport("short", 50)).toEqual({ text: "short", cut: false });
  const long = "x".repeat(REPORT_MAX_CHARS + 500);
  const capped = fitReport(long, undefined);
  expect(capped.cut).toBe(true);
  expect(capped.text.startsWith("x".repeat(REPORT_MAX_CHARS))).toBe(true);
  expect(capped.text).toContain("report cut here");
  const small = fitReport("y".repeat(30_000), 10_000);
  expect(small.cut).toBe(true);
  expect(small.text.length).toBeLessThan(10_000);
  // never below the floor, whatever the room says
  expect(fitReport("z".repeat(5_000), 0).text.length).toBeGreaterThanOrEqual(2_000);
});

test("a tool call id is scoped by its sub-session, and only a scoped one says which", () => {
  const id = "33333333-3333-4333-8333-333333333333";
  expect(subsessionOfCall(subsessionCallId(id, "call_1"))).toBe(id);
  expect(subsessionOfCall("call_1")).toBeNull();
  expect(subsessionOfCall(`sub:${id.slice(1)}:x`)).toBeNull();
  expect(SUBSESSION_STATUSES).toContain("interrupted");
});

test("the record round-trips, lists oldest first by conversation, and a damaged or foreign file is not a record", () => {
  const store = new SubsessionStore(join(dir, "subsessions"));
  const a = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const b = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  store.write(transcript(b, { startedAt: "2026-11-28T11:00:00.000Z" }));
  store.write(transcript(a));
  store.write(
    transcript("cccccccc-cccc-4ccc-8ccc-cccccccccccc", {
      conversationId: "99999999-9999-4999-8999-999999999999",
    })
  );
  expect(store.read(CONVERSATION, a)).toEqual(transcript(a));
  expect(store.list(CONVERSATION).map((s) => s.id)).toEqual([a, b]);
  expect(store.list(CONVERSATION)[0]).not.toHaveProperty("messages");
  expect(store.read(CONVERSATION, "not-an-id")).toBeNull();
  // a file whose content names another sub-session is never shown as this one
  writeFileSync(
    join(dir, "subsessions", `${CONVERSATION}.dddddddd-dddd-4ddd-8ddd-dddddddddddd.json`),
    JSON.stringify(transcript(a))
  );
  expect(store.read(CONVERSATION, "dddddddd-dddd-4ddd-8ddd-dddddddddddd")).toBeNull();
  writeFileSync(
    join(dir, "subsessions", `${CONVERSATION}.eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.json`),
    "{bad"
  );
  expect(store.read(CONVERSATION, "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee")).toBeNull();
  expect(store.list(CONVERSATION).map((s) => s.id)).toEqual([a, b]);
  expect(new SubsessionStore(join(dir, "nowhere")).list(CONVERSATION)).toEqual([]);
});

/** A copy's PINNED.json for the files it has: the record the vocabulary is checked against (sci-skills-alignment ticket 11). */
const pin = (folder: string, files: Record<string, string>) =>
  writeFileSync(
    join(folder, "PINNED.json"),
    JSON.stringify({
      commit: "test",
      files: Object.entries(files).map(([path, text]) => ({
        path,
        bytes: Buffer.byteLength(text),
        sha256: createHash("sha256").update(text).digest("hex"),
      })),
    })
  );

test("the vocabulary block is the shipped file, byte for byte, named; nothing when the copy, the file, its record or a regular file is missing or the bytes differ", () => {
  expect(researchGlossaryBlock(null)).toBeNull();
  expect(researchGlossaryBlock(join(dir, "none"))).toBeNull();
  mkdirSync(join(dir, "copy"), { recursive: true });
  expect(researchGlossaryBlock(join(dir, "copy"))).toBeNull();
  const text = "# Words\n\n- **Claim**: the conclusion.\n";
  writeFileSync(join(dir, "copy", "GLOSSARY.md"), text);
  // a file without a record is not what the copy ships: refused, as a skill start refuses it
  expect(researchGlossaryBlock(join(dir, "copy"))).toBeNull();
  pin(join(dir, "copy"), { "GLOSSARY.md": text });
  // the text is not trimmed: its own final newline stays, the block adds its own
  expect(researchGlossaryBlock(join(dir, "copy"))).toBe(
    `<research_glossary source="sci-skills/GLOSSARY.md">\n${text}\n</research_glossary>`
  );
  // bytes that differ from the record
  writeFileSync(join(dir, "copy", "GLOSSARY.md"), `${text}changed\n`);
  expect(researchGlossaryBlock(join(dir, "copy"))).toBeNull();
  // not a regular file (a folder in its place): not read, not waited on
  mkdirSync(join(dir, "folder", "GLOSSARY.md"), { recursive: true });
  pin(join(dir, "folder"), { "GLOSSARY.md": text });
  expect(researchGlossaryBlock(join(dir, "folder"))).toBeNull();
});

test("the vocabulary state says why it is not usable: nothing to say without a copy, a sentence otherwise", () => {
  expect(researchGlossaryState(null)).toEqual({ none: true });
  const text = "# Words\n";
  mkdirSync(join(dir, "state"), { recursive: true });
  writeFileSync(join(dir, "state", "GLOSSARY.md"), text);
  pin(join(dir, "state"), { "GLOSSARY.md": text });
  expect(researchGlossaryState(join(dir, "state"))).toHaveProperty("block");
  writeFileSync(join(dir, "state", "GLOSSARY.md"), `${text}changed\n`);
  expect(researchGlossaryState(join(dir, "state"))).toEqual({
    missing: "its file differs from the pinned copy",
  });
  mkdirSync(join(dir, "dirstate", "GLOSSARY.md"), { recursive: true });
  pin(join(dir, "dirstate"), { "GLOSSARY.md": text });
  expect(researchGlossaryState(join(dir, "dirstate"))).toEqual({
    missing: "its file cannot be read (EISDIR)",
  });
});
