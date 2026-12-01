/**
 * Where the references to a paper of the argument library stand (contracts "与 sci-skills 对齐" 第一款: told before an action
 * that makes cards disappear, never repaired). The one place that counts them: the confirmation cards of a replaced or cleared
 * graph and of a removed member, the argument page's dialogs and the Work merge's note all say the same numbers.
 *
 * Only reads. A file that cannot be read is counted apart (`unreadable`), never taken for "no citations"; a link list that
 * cannot be read leaves even the membership unknown.
 */
import type { CitationImpact, Link, Note } from "@argelanderspace/contracts";
import { readLinkList } from "./link-list.js";
import { type ReferenceScanScope, readReferenceProfileAsync } from "./reference-scan.js";
import { brokenBy, type ReferenceProfile, readReferenceProfile } from "./references.js";

/**
 * What of the link list points at a member's cards: every cross-paper link with an end on the key (the key's end cards of
 * it, one or two) and every Audit Note on one of its cards.
 */
export interface LinkTouch {
  links: string[][];
  notes: string[];
}

export function linkTouch(
  list: { links: readonly Link[]; notes: readonly Note[] },
  key: string
): LinkTouch {
  return {
    links: list.links
      .filter((l) => l.from.paper === key || l.to.paper === key)
      .map((l) => [
        ...(l.from.paper === key ? [l.from.card] : []),
        ...(l.to.paper === key ? [l.to.card] : []),
      ]),
    notes: list.notes.filter((n) => n.paper === key).map((n) => n.card),
  };
}

/**
 * What a Work's cite key stands for in the argument library: the places of proposals and Papers that cite its cards (counted
 * by card) whether or not it is a member (the link list may not list it while a reference still names it), and for a member
 * the links and Audit Notes of the link list on its cards. A digest of the whole of it binds a confirmation card, so any
 * change of what the user was told expires it. `unknown`: the link list could not be read or is not usable, so even
 * membership is not known.
 */
export type CitationStanding =
  | { state: "not_member"; profile: ReferenceProfile }
  | ({ state: "member"; profile: ReferenceProfile } & LinkTouch)
  | { state: "unknown" };

/**
 * The impact for a standing: a clear breaks every citation, link and Audit Note of the cards, a replace those of cards the
 * new graph no longer has (`surviving`). A link counts once even when both ends are of this key, and is broken when either
 * end is gone. Counts of zero are left out, as is `unreadable` when every file could be read.
 */
export function citationImpactOf(
  standing: CitationStanding,
  surviving: ReadonlySet<string> = new Set()
): CitationImpact {
  if (standing.state === "unknown") return standing;
  const broken = brokenBy(standing.profile, surviving);
  const unreadable = standing.profile.unknown > 0 ? { unreadable: standing.profile.unknown } : {};
  if (standing.state === "not_member")
    return { state: "not_member", ...(broken > 0 ? { broken } : {}), ...unreadable };
  const links = standing.links.filter((ends) => ends.some((card) => !surviving.has(card))).length;
  const notes = standing.notes.filter((card) => !surviving.has(card)).length;
  return {
    state: "member",
    broken,
    ...unreadable,
    ...(links > 0 ? { links } : {}),
    ...(notes > 0 ? { notes } : {}),
  };
}

/**
 * Where the references to `key` stand: the proposals and Papers of `projectRoot` are always counted, member or not (a
 * reference names a key, not a membership); a link list that cannot be read or used leaves everything unknown, never "not a
 * member".
 */
export function citationStandingAt(
  dataDir: string,
  projectRoot: string,
  key: string
): CitationStanding {
  const list = readLinkList(dataDir);
  if (list.state === "invalid") return { state: "unknown" };
  const profile = readReferenceProfile(projectRoot, key);
  return standingOf(list, profile, key);
}

/**
 * {@link citationStandingAt} with the Project's files counted off the event loop (`reference-scan.ts`); the same answer. The
 * link list is read first and a list that cannot be used ends it before any file is looked at, as in the synchronous one.
 */
export async function citationStandingAtAsync(
  dataDir: string,
  projectRoot: string,
  key: string,
  scope?: ReferenceScanScope
): Promise<CitationStanding> {
  const list = readLinkList(dataDir);
  if (list.state === "invalid") return { state: "unknown" };
  const profile = await readReferenceProfileAsync(projectRoot, key, scope);
  // the link list is read once more after the wait: a change made meanwhile is what the answer says
  return standingOf(readLinkList(dataDir), profile, key);
}

function standingOf(
  list: ReturnType<typeof readLinkList>,
  profile: ReferenceProfile,
  key: string
): CitationStanding {
  if (list.state === "invalid") return { state: "unknown" };
  if (list.state === "absent" || !list.list.papers.some((p) => p.key === key))
    return { state: "not_member", profile };
  return { state: "member", profile, ...linkTouch(list.list, key) };
}
