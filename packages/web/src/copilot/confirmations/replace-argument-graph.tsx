import type { CopilotConfirmation, OutlineImpactCard } from "@argelanderspace/contracts";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { ConfirmationCardKind } from "./kind";

type ReplaceArgumentGraphConfirmation = Extract<CopilotConfirmation, { action: "replace_argument_graph" }>;

type Citations = NonNullable<ReplaceArgumentGraphConfirmation["citations"]>;

/**
 * What the references of proposals and Papers to this graph's cards come to. A replace breaks only the references to cards
 * the new graph no longer has, a clear all of them. A file that could not be read is said as "at least", never as zero. A Work
 * outside the link list is said so (its references are counted all the same).
 */
export function citationsLine(t: TFunction, citations: Exclude<Citations, { state: "unknown" }>, cards: string): string | null {
  const { broken = 0, unreadable = 0 } = citations;
  const files = t("copilot.confirmation.libraryMemberFiles", { count: unreadable });
  if (citations.state === "not_member") {
    if (broken === 0 && unreadable === 0) return null;
    if (unreadable === 0) return t("copilot.confirmation.argumentCitationsNotMember", { count: broken, cards });
    return broken === 0 ? t("copilot.confirmation.argumentCitationsNotMemberUnknownOnly", { files, cards }) : t("copilot.confirmation.argumentCitationsNotMemberUnknown", { count: broken, files, cards });
  }
  if (unreadable === 0) return broken === 0 ? t("copilot.confirmation.argumentCitationsMemberNone", { cards }) : t("copilot.confirmation.argumentCitationsMember", { count: broken, cards });
  return broken === 0 ? t("copilot.confirmation.argumentCitationsMemberUnknownOnly", { files, cards }) : t("copilot.confirmation.argumentCitationsMemberUnknown", { count: broken, files, cards });
}

/**
 * The links and Audit Notes of the link list that point at cards which will be gone, in the member-removal card's words
 * (the same count fragments); nothing when none does.
 */
export function linkListLine(t: TFunction, citations: Extract<Citations, { state: "member" }>, cards: string): string | null {
  const { links = 0, notes = 0 } = citations;
  if (links === 0 && notes === 0) return null;
  return t("copilot.confirmation.argumentCitationsLinkList", { links: t("copilot.confirmation.libraryMemberLinks", { count: links }), notes: t("copilot.confirmation.libraryMemberNotes", { count: notes }), cards });
}

/**
 * The argument graph's replace/clear the model asked for (argument graph ticket 09, prototype C's card): the work, what the
 * graph holds now (it is lost) and what it will hold, and what of the argument library would dangle. The Clear dialog of
 * the page, widened to a whole-graph write.
 */
function ReplaceArgumentGraphBody({ card }: { card: ReplaceArgumentGraphConfirmation }) {
  const { t } = useTranslation();
  const clearing = card.mode === "clear";
  const citations = card.citations;
  const cards = t(clearing ? "copilot.confirmation.argumentCitationsCardsAll" : "copilot.confirmation.argumentCitationsCardsGone");
  const references = citations === undefined || citations.state === "unknown" ? null : citationsLine(t, citations, cards);
  const linkList = citations?.state === "member" ? linkListLine(t, citations, cards) : null;
  return <>
    <h3 data-ui="copilot-confirmation-title">{t(clearing ? "copilot.confirmation.clearArgument" : "copilot.confirmation.replaceArgument")}</h3>
    <p data-ui="copilot-confirmation-work">{card.label}</p>
    <p data-ui="copilot-confirmation-scope">{t(clearing ? (card.object.kind === "paper" ? "copilot.confirmation.paperClearArgumentScope" : "copilot.confirmation.clearArgumentScope") : "copilot.confirmation.replaceArgumentScope", { currentArguments: card.current.arguments, currentFigures: card.current.figures, currentEdges: card.current.edges, nextArguments: card.next.arguments, nextFigures: card.next.figures, nextEdges: card.next.edges })}</p>
    {references !== null && <p data-ui="copilot-confirmation-citations">{references}</p>}
    {linkList !== null && <p data-ui="copilot-confirmation-link-list">{linkList}</p>}
    {card.object.kind === "paper" && card.outline !== undefined && outlineLines(t, card.outline, cards).map((line, i) => <p key={i} data-ui="copilot-confirmation-outline">{line}</p>)}
    {card.object.kind === "paper" && card.versionsState !== undefined && <p data-ui="copilot-confirmation-versions">{card.outline === undefined ? versionsLine(t, card.versionsState, card.versions) : versionFoldersLine(t, card.versionsState, card.versions)}</p>}
    {citations?.state === "unknown" && <p data-ui="copilot-confirmation-citations">{t("copilot.confirmation.argumentCitationsUnknown")}</p>}
  </>;
}

/**
 * What the card and the page's dialog say of the outline entries of a Paper's Versions that list the cards that go (ticket 22):
 * how many and from which Versions; when some outline was not read whole, which; when the count is not known, that. Never zero
 * for what was not read. `cards` names the cards ("this card", "the cards of this graph").
 */
export function outlineLines(t: TFunction, outline: Omit<OutlineImpactCard, "ids">, cards: string): string[] {
  if (outline.state === "unknown") return [t("copilot.confirmation.outlineUnknown", { cards })];
  const count = outline.count ?? 0;
  const versions = outline.versions.map((v) => t("copilot.confirmation.outlineVersionPart", { version: v.version, count: v.count })).join(t("copilot.confirmation.outlineSep"));
  const lines: string[] = [];
  if (outline.state === "exact") lines.push(count === 0 ? t("copilot.confirmation.outlineNone", { cards }) : t("copilot.confirmation.outlineExact", { count, cards, versions }));
  else lines.push(count === 0 ? t("copilot.confirmation.outlineAtLeastNone", { cards }) : t("copilot.confirmation.outlineAtLeast", { count, cards, versions }));
  if (outline.unread.length > 0) {
    const parts = outline.unread.map((u) => t("copilot.confirmation.outlineUnreadPart", { version: u.version, reason: t(`copilot.confirmation.outlineUnreadReason.${u.reason}`) })).join(t("copilot.confirmation.outlineSep"));
    const more = outline.unreadOmitted === undefined ? "" : t("copilot.confirmation.outlineUnreadMore", { count: outline.unreadOmitted });
    lines.push(t("copilot.confirmation.outlineUnread", { parts, more }));
  }
  if (outline.olderOmitted !== undefined) lines.push(t("copilot.confirmation.outlineOlder", { count: outline.olderOmitted }));
  if (outline.listingCut) lines.push(t("copilot.confirmation.outlineListingCut"));
  return lines;
}

/** What the card and the page's dialog say of a Paper's Version folders: the exact number, "at least N", or that it is not known (never "none" for what was not seen). */
export function versionsLine(t: TFunction, state: "exact" | "at_least" | "unknown", count: number | undefined): string {
  if (state === "unknown" || count === undefined) return t("copilot.confirmation.paperVersionsUnknown");
  if (state === "at_least") return t("copilot.confirmation.paperVersionsAtLeast", { count });
  return t(count === 0 ? "copilot.confirmation.paperNoVersions" : "copilot.confirmation.paperVersions", { count });
}

/** The Version folders as a plain fact, beside the outline entries (which are what is counted): the exact number, "at least N", or not known. */
export function versionFoldersLine(t: TFunction, state: "exact" | "at_least" | "unknown", count: number | undefined): string {
  if (state === "unknown" || count === undefined) return t("copilot.confirmation.versionFoldersUnknown");
  if (state === "at_least") return t("copilot.confirmation.versionFoldersAtLeast", { count });
  return t("copilot.confirmation.versionFolders", { count });
}

export const replaceArgumentGraph: ConfirmationCardKind<ReplaceArgumentGraphConfirmation> = {
  Body: ReplaceArgumentGraphBody,
  confirmLabel: (t, card) => t(card.mode === "clear" ? "argument.edit.clearConfirm" : "copilot.confirmation.replaceArgumentConfirm"),
  tone: "danger",
  problemScope: "argument",
};
