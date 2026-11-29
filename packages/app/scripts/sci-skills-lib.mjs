// The check of a copy of the pinned sci-skills against its own record (sci-skills-alignment ticket 02), shared by the
// repository's test, the build (copy-assets.mjs) and the package smokes. Pure file reading; nothing is written.
//
// `PINNED.json` (written by scripts/sci-skills-sync.mjs) names the upstream commit and lists every file of the copy with
// its size and SHA-256. A copy is right when exactly those files are there, byte for byte, and nothing else but
// PINNED.json itself: the workbench edits none of the upstream text or scripts (contracts, "与 sci-skills 对齐" 第七款).

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const PINNED_FILE = "PINNED.json";

/** The record of the copy in `dir`, or null when it has none or it does not parse. */
export function readPinned(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, PINNED_FILE), "utf8"));
  } catch {
    return null;
  }
}

function listFiles(dir, base = "") {
  return readdirSync(join(dir, base), { withFileTypes: true }).flatMap((entry) => {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    return entry.isDirectory() ? listFiles(dir, rel) : [rel];
  });
}

/**
 * What is wrong with the copy in `dir`, one sentence each; empty when it is exactly its record: the commit is a full
 * SHA-1, every listed file is there with the recorded size and SHA-256, and no file is there that the record does not
 * list (PINNED.json excepted).
 */
export function pinnedCopyProblems(dir) {
  const pinned = readPinned(dir);
  if (!pinned) return [`${PINNED_FILE} is missing or unreadable in ${dir}`];
  const problems = [];
  if (!/^[0-9a-f]{40}$/.test(pinned.commit ?? ""))
    problems.push(`the recorded commit is not a full commit id: ${pinned.commit}`);
  if (!Array.isArray(pinned.files) || pinned.files.length === 0)
    return [...problems, "the record lists no file"];
  const listed = new Set();
  for (const entry of pinned.files) {
    listed.add(entry.path);
    const file = join(dir, entry.path);
    if (!existsSync(file) || !statSync(file).isFile()) {
      problems.push(`missing: ${entry.path}`);
      continue;
    }
    const bytes = readFileSync(file);
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (bytes.length !== entry.bytes || hash !== entry.sha256)
      problems.push(`differs from the pinned commit: ${entry.path}`);
  }
  for (const found of listFiles(dir))
    if (found !== PINNED_FILE && !listed.has(found)) problems.push(`not in the record: ${found}`);
  return problems;
}
