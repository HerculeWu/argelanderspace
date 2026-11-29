import type { CopilotConfirmation } from "@argelanderspace/contracts";
import { useTranslation } from "react-i18next";
import type { ConfirmationCardKind } from "./kind";

type RemoveMemberConfirmation = Extract<CopilotConfirmation, { action: "argument_library_remove_member" }>;

/**
 * Removing a member from the Project's argument library (sci-skills-alignment ticket 08): what leaves the link list with it
 * and how many references of proposals and Papers to its cards will dangle. A count of references that cannot be read is
 * said as "at least", never as zero.
 */
function RemoveMemberBody({ card }: { card: RemoveMemberConfirmation }) {
  const { t } = useTranslation();
  const { known, unknown } = card.references;
  const files = t("copilot.confirmation.libraryMemberFiles", { count: unknown });
  return <>
    <h3 data-ui="copilot-confirmation-title">{t("copilot.confirmation.removeLibraryMember", { label: card.label })}</h3>
    {card.work
      ? <p data-ui="copilot-confirmation-work">{t("copilot.confirmation.libraryMemberWork", { title: card.work.title || card.work.id })}</p>
      : card.workUnknown && <p data-ui="copilot-confirmation-work-unknown">{t("copilot.confirmation.libraryMemberWorkUnknown")}</p>}
    <p data-ui="copilot-confirmation-scope">{t("copilot.confirmation.libraryMemberScope", { links: t("copilot.confirmation.libraryMemberLinks", { count: card.links }), notes: t("copilot.confirmation.libraryMemberNotes", { count: card.notes }) })}</p>
    <p role="status" data-ui="copilot-confirmation-count">{unknown === 0 ? t("copilot.confirmation.libraryMemberReferences", { count: known }) : known === 0 ? t("copilot.confirmation.libraryMemberReferencesUnknownOnly", { files }) : t("copilot.confirmation.libraryMemberReferencesUnknown", { count: known, files })}</p>
    <div className="copilot-confirmation-meta">{card.object.id}</div>
  </>;
}

export const argumentLibraryRemoveMember: ConfirmationCardKind<RemoveMemberConfirmation> = {
  Body: RemoveMemberBody,
  confirmLabel: (t) => t("copilot.confirmation.removeLibraryMemberConfirm"),
  tone: "danger",
  problemScope: "argumentLibrary",
};
