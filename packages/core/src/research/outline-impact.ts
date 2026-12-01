/**
 * What a change to a Paper's graph does to the Versions' outlines (sci-skills-alignment ticket 22): of the cards that go
 * dangling (a deleted card, the old id of a card whose kind changed, the old ids a replacement lacks, all of them for a clear),
 * how many outline ENTRIES (`outline.md`, `cards` field) of the Paper's Versions (`final/` included) list at least one, and from
 * which Versions. The one count behind the page's confirmation dialog and the replace/clear card, so the two say the same.
 *
 * READ ONLY, and only `outline.md` of each Version, read with the Version reader's guards (`readBytesUnderRoot`) and parsed by
 * `parseVersionOutline` (the one reader of an outline; nothing is parsed twice in two ways). Honest in three states:
 * - `exact`: every Version's outline was read whole (a Version with no `outline.md` has no entries: 0, not unread);
 * - `at_least`: some Version's outline could not be read whole (a link, too big, not text, cut at the entry limit, a folder that
 *   cannot be taken, past the total byte budget), or Versions beyond the examined ones exist (`olderOmitted`, a cut listing): the
 *   count is what was read, and the Versions not read are named;
 * - `unknown`: the Paper's folder could not be listed: nothing is known.
 *
 * Bounded: at most `maxVersions` + `final` outlines, each at most `versionTextMaxBytes` and `maxOutlineEntries`, all of them
 * together at most `outlineImpactMaxBytes`; control goes back to the event loop between Versions.
 */

import { join } from "node:path";
import {
  type OutlineImpact,
  type OutlineUnreadReason,
  PAPER_FINAL_DIR,
  PAPER_LIMITS,
  PAPER_VERSION_PATTERN,
} from "@argelanderspace/contracts";
import { pinRoot, readBytesUnderRoot } from "./file.js";
import { resolvePaperFolder } from "./papers.js";
import { decode } from "./proposals.js";
import { folderProblem, parseVersionOutline, versionNamesOf } from "./versions.js";

const UNKNOWN: OutlineImpact = { state: "unknown", versions: [], unread: [], entries: [] };

const yieldToLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** `final` first, then the newest Version first. */
const order = (names: readonly string[], hasFinal: boolean): string[] => {
  const number = (n: string) => Number(PAPER_VERSION_PATTERN.exec(n)?.[1]);
  return [
    ...(hasFinal ? [PAPER_FINAL_DIR] : []),
    ...[...names].sort((a, b) => number(b) - number(a)),
  ];
};

export async function outlineImpact(
  projectRoot: string,
  paper: string,
  ids: Iterable<string>
): Promise<OutlineImpact> {
  const asked = new Set(ids);
  // nothing goes dangling: nothing to look for, so nothing is listed or opened
  if (asked.size === 0) return { state: "exact", count: 0, versions: [], unread: [], entries: [] };
  const folder = resolvePaperFolder(projectRoot, paper);
  if (!folder.ok) return UNKNOWN;
  const found = versionNamesOf(folder.dir);
  if ("unlisted" in found) return UNKNOWN;
  const pinned = pinRoot(projectRoot);
  if (pinned === null) return UNKNOWN;

  const perVersion: { version: string; count: number }[] = [];
  const unread: { version: string; reason: OutlineUnreadReason }[] = [];
  const entries: OutlineImpact["entries"] = [];
  let count = 0;
  let entriesOmitted = 0;
  let spent = 0;
  const notRead = (version: string, reason: OutlineUnreadReason) =>
    unread.push({ version, reason });

  const names = order(found.names, found.hasFinal);
  for (const [i, version] of names.entries()) {
    if (i > 0) await yieldToLoop();
    if (folderProblem(join(folder.dir, version)) !== null) {
      notRead(version, "folder");
      continue;
    }
    const remaining = PAPER_LIMITS.outlineImpactMaxBytes - spent;
    if (remaining <= 0) {
      notRead(version, "budget");
      continue;
    }
    const read = readBytesUnderRoot(pinned.real, ["papers", paper, version, "outline.md"], {
      maxBytes: Math.min(PAPER_LIMITS.versionTextMaxBytes, remaining),
      pinned,
    });
    if (!read.ok) {
      if (read.status === "not_found") continue; // no outline.md: no entries
      const kind = read.problem?.kind;
      if (kind === "too_large")
        // over the limit this read was given: the total budget when that was the smaller one
        notRead(version, remaining < PAPER_LIMITS.versionTextMaxBytes ? "budget" : "too_large");
      else
        notRead(
          version,
          kind === "not_utf8" || read.status === "binary" ? "not_utf8" : "unreadable"
        );
      continue;
    }
    spent += read.bytes.length;
    const text = read.bytes.subarray(0, 8192).includes(0) ? null : decode(read.bytes);
    if (text === null || text.state !== "ok") {
      notRead(version, "not_utf8");
      continue;
    }
    const outline = parseVersionOutline(text.value);
    if (outline.truncated) notRead(version, "entries_cut");
    let here = 0;
    for (const entry of outline.entries) {
      const hit = entry.cards.map((c) => c.id).filter((id) => asked.has(id));
      if (hit.length === 0) continue;
      here += 1;
      if (entries.length < PAPER_LIMITS.maxImpactEntries)
        entries.push({
          version,
          id: entry.id,
          section: entry.section,
          subsection: entry.subsection,
          cards: [...new Set(hit)],
        });
      else entriesOmitted += 1;
    }
    if (here > 0) perVersion.push({ version, count: here });
    count += here;
  }
  const exact = unread.length === 0 && found.olderOmitted === 0 && !found.truncated;
  return {
    state: exact ? "exact" : "at_least",
    count,
    versions: perVersion,
    unread: unread.slice(0, PAPER_LIMITS.maxImpactUnread),
    ...(unread.length > PAPER_LIMITS.maxImpactUnread
      ? { unreadOmitted: unread.length - PAPER_LIMITS.maxImpactUnread }
      : {}),
    ...(found.olderOmitted > 0 ? { olderOmitted: found.olderOmitted } : {}),
    ...(found.truncated ? { listingCut: true as const } : {}),
    entries,
    ...(entriesOmitted > 0 ? { entriesOmitted } : {}),
  };
}
