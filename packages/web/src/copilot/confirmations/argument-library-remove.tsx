import type { CopilotConfirmation } from "@argelanderspace/contracts";
import { useTranslation } from "react-i18next";
import type { ConfirmationCardKind } from "./kind";
import { removalSentences } from "./library-removal-sentences";

type RemoveMemberConfirmation = Extract<CopilotConfirmation, { action: "argument_library_remove_member" }>;

/**
 * Removing a member from the Project's argument library (sci-skills-alignment ticket 08): what leaves the link list with it
 * and how many references of proposals and Papers to its cards will dangle. A count of references that cannot be read is
 * said as "at least", never as zero.
 */
function RemoveMemberBody({ card }: { card: RemoveMemberConfirmation }) {
  const { t } = useTranslation();
  const lines = removalSentences({ links: card.links, notes: card.notes, references: card.references, work: card.work, workUnknown: card.workUnknown }, t as never);
  return <>
    <h3 data-ui="copilot-confirmation-title">{t("copilot.confirmation.removeLibraryMember", { label: card.label })}</h3>
    {lines.work !== null && <p data-ui={card.work ? "copilot-confirmation-work" : "copilot-confirmation-work-unknown"}>{lines.work}</p>}
    <p data-ui="copilot-confirmation-scope">{lines.scope}</p>
    <p role="status" data-ui="copilot-confirmation-count">{lines.references}</p>
    <div className="copilot-confirmation-meta">{card.object.id}</div>
  </>;
}

export const argumentLibraryRemoveMember: ConfirmationCardKind<RemoveMemberConfirmation> = {
  Body: RemoveMemberBody,
  confirmLabel: (t) => t("copilot.confirmation.removeLibraryMemberConfirm"),
  tone: "danger",
  problemScope: "argumentLibrary",
};
