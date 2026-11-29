import type { CopilotConfirmation } from "@argelanderspace/contracts";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { ConfirmationCardKind } from "./kind";

type ReplaceArgumentGraphConfirmation = Extract<CopilotConfirmation, { action: "replace_argument_graph" }>;

/**
 * The argument graph's replace/clear the model asked for (argument graph ticket 09, prototype C's card): the work, what the
 * graph holds now (it is lost) and what it will hold. The Clear dialog of the page, widened to a whole-graph write.
 */
/**
 * What the references of the argument library to this graph's cards come to. A replace breaks only the references to cards
 * the new graph no longer has, a clear all of them. A file that could not be read is said as "at least", never as zero.
 */
function citationsLine(t: TFunction, citations: Extract<ReplaceArgumentGraphConfirmation["citations"], { state: "member" }>, clearing: boolean): string {
  const cards = t(clearing ? "copilot.confirmation.argumentCitationsCardsAll" : "copilot.confirmation.argumentCitationsCardsGone");
  const { broken, unreadable = 0 } = citations;
  if (unreadable === 0) return broken === 0 ? t("copilot.confirmation.argumentCitationsMemberNone", { cards }) : t("copilot.confirmation.argumentCitationsMember", { count: broken, cards });
  const files = t("copilot.confirmation.libraryMemberFiles", { count: unreadable });
  return broken === 0 ? t("copilot.confirmation.argumentCitationsMemberUnknownOnly", { files, cards }) : t("copilot.confirmation.argumentCitationsMemberUnknown", { count: broken, files, cards });
}

function ReplaceArgumentGraphBody({ card }: { card: ReplaceArgumentGraphConfirmation }) {
  const { t } = useTranslation();
  const clearing = card.mode === "clear";
  return <>
    <h3 data-ui="copilot-confirmation-title">{t(clearing ? "copilot.confirmation.clearArgument" : "copilot.confirmation.replaceArgument")}</h3>
    <p data-ui="copilot-confirmation-work">{card.label}</p>
    <p data-ui="copilot-confirmation-scope">{t(clearing ? "copilot.confirmation.clearArgumentScope" : "copilot.confirmation.replaceArgumentScope", { currentArguments: card.current.arguments, currentFigures: card.current.figures, currentEdges: card.current.edges, nextArguments: card.next.arguments, nextFigures: card.next.figures, nextEdges: card.next.edges })}</p>
    {card.citations.state === "member" && <p data-ui="copilot-confirmation-citations">{citationsLine(t, card.citations, clearing)}</p>}
    {card.citations.state === "unknown" && <p data-ui="copilot-confirmation-citations">{t("copilot.confirmation.argumentCitationsUnknown")}</p>}
  </>;
}

export const replaceArgumentGraph: ConfirmationCardKind<ReplaceArgumentGraphConfirmation> = {
  Body: ReplaceArgumentGraphBody,
  confirmLabel: (t, card) => t(card.mode === "clear" ? "argument.edit.clearConfirm" : "copilot.confirmation.replaceArgumentConfirm"),
  tone: "danger",
  problemScope: "argument",
};
