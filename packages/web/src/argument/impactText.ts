/**
 * What the argument page tells before a save or a delete leaves something pointing at nothing (sci-skills-alignment ticket 06):
 * the server's impact of the card ids that go (or get a new id), worded with the fragments the replace/clear confirmation card
 * and the member-removal card already use (`copilot.confirmation.*`), so the three say the same numbers in the same words,
 * plus what the Work's own `reading.json` names. A count that is not known (a file that could not be read, an unreadable link
 * list) is said as "at least" or "not known", never as zero.
 */
import type { ArgumentImpact } from "@argelanderspace/contracts";
import type { TFunction } from "i18next";
import { citationsLine, linkListLine, outlineLines, versionsLine } from "../copilot/confirmations/replace-argument-graph";

/** Whether anything is, or may be, left dangling: any count above zero, or a count that is not known. */
export function impactNeedsAsking(impact: ArgumentImpact): boolean {
  const c = impact.citations;
  // a Paper's Versions (ticket 22): an outline entry that lists a card that goes, or a count that is not whole (an outline not read,
  // Versions not examined, a folder that could not be listed), is a reason to ask; a whole count of zero is not
  if (impact.outline !== undefined) {
    if (impact.outline.state !== "exact" || (impact.outline.count ?? 0) > 0) return true;
  } else if ((impact.versions ?? 0) > 0 || (impact.versionsState !== undefined && impact.versionsState !== "exact")) return true;
  if (c.state === "unknown") return true;
  if ((c.broken ?? 0) > 0 || (c.unreadable ?? 0) > 0) return true;
  if (c.state === "member" && ((c.links ?? 0) > 0 || (c.notes ?? 0) > 0)) return true;
  // a reading.json that cannot be read is a count that is not known: it may name this card, and it is not rewritten
  if (impact.reading.state === "unusable") return true;
  return impact.reading.dangling.notes > 0 || impact.reading.dangling.references > 0;
}

/** The sentences of the dialog, one per kind of thing; `cards` names the cards in question ("this card", "the cards of this graph"). */
export function impactLines(t: TFunction, impact: ArgumentImpact, cards: string): string[] {
  const lines: string[] = [];
  const c = impact.citations;
  // a Paper: the outline entries of its Versions that list what goes (ticket 22); from an answer without the count, the Version folders
  if (impact.outline !== undefined) lines.push(...outlineLines(t, impact.outline, cards));
  else if ((impact.versions ?? 0) > 0 || (impact.versionsState !== undefined && impact.versionsState !== "exact"))
    lines.push(versionsLine(t, impact.versionsState ?? "exact", impact.versions));
  if (c.state === "unknown") lines.push(t("copilot.confirmation.argumentCitationsUnknown"));
  else {
    // a member with nothing broken is not worth a sentence here ("No reference ... will stop resolving")
    const quiet = c.state === "member" && (c.broken ?? 0) === 0 && (c.unreadable ?? 0) === 0;
    const refs = quiet ? null : citationsLine(t, c, cards);
    if (refs) lines.push(refs);
    if (c.state === "member") {
      const list = linkListLine(t, c, cards);
      if (list) lines.push(list);
    }
  }
  const { notes, references } = impact.reading.dangling;
  if (notes > 0 || references > 0)
    lines.push(t("argument.edit.impact.reading", { notes: t("copilot.confirmation.libraryMemberNotes", { count: notes }), references: t("argument.edit.impact.referenceEntries", { count: references }), cards }));
  const moved = impact.reading.rewritten;
  if (impact.renamed.length > 0 && (moved.notes > 0 || moved.references > 0))
    lines.push(t("argument.edit.impact.readingFollows", { notes: t("copilot.confirmation.libraryMemberNotes", { count: moved.notes }), references: t("argument.edit.impact.referenceEntries", { count: moved.references }) }));
  if (impact.reading.state === "unusable") lines.push(t("argument.edit.impact.readingUnusable"));
  return lines;
}
