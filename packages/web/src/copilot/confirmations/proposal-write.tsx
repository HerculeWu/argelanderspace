import type { CopilotConfirmation } from "@argelanderspace/contracts";
import { useTranslation } from "react-i18next";
import { RecordLines } from "../../research/RecordLines";
import { ExistingFindings } from "../../research/WriteControls";
import type { ConfirmationCardKind } from "./kind";

type JudgeCard = Extract<CopilotConfirmation, { action: "proposal_judge" }>;
type DecideCard = Extract<CopilotConfirmation, { action: "proposal_decide" }>;
type GoCard = Extract<CopilotConfirmation, { action: "proposal_go" }>;
type Card = JudgeCard | DecideCard | GoCard;

/**
 * The user's three decisions as a model or a command-line caller asks for them (sci-skills-alignment ticket 13; contracts clause 5):
 * the card shows the VERY LINES that will be written into the progress record, and the words the caller gave as the user's with
 * a note that they are not the user's own typing until the user has checked them. Only the user's click writes them.
 */
function Common({ card }: { card: Card }) {
  const { t } = useTranslation();
  return (
    <>
      <div className="copilot-confirmation-meta" data-ui="copilot-confirmation-proposal-meta">
        {t("copilot.confirmation.proposalMeta", { proposal: card.proposal, round: card.round, record: card.record })}
      </div>
      <RecordLines changes={card.changes} record={card.record} />
      <p className="copilot-confirmation-scope" data-ui="copilot-confirmation-date-note">{t("copilot.confirmation.proposalDateNote")}</p>
      <ExistingFindings findings={card.existingFindings} text={t("copilot.confirmation.proposalExisting", { count: card.existingFindings?.length ?? 0 })} />
      {card.words !== null ? (
        <div className="copilot-confirmation-words" data-ui="copilot-confirmation-words">
          <div className="copilot-confirmation-words-title">{t("copilot.confirmation.proposalWordsTitle")}</div>
          <blockquote className="copilot-confirmation-quote">{card.words}</blockquote>
          <p role="note" className="copilot-confirmation-caution" data-ui="copilot-confirmation-words-caution">{t("copilot.confirmation.proposalWordsCaution")}</p>
        </div>
      ) : (
        <p className="copilot-confirmation-scope" data-ui="copilot-confirmation-words-none">{t("copilot.confirmation.proposalWordsNone")}</p>
      )}
    </>
  );
}

function Field({ label, children, ui }: { label: string; children: string; ui: string }) {
  return (
    <div className="copilot-confirmation-field" data-ui={ui}>
      <div className="copilot-confirmation-field-label">{label}</div>
      <div className="copilot-confirmation-field-text">{children}</div>
    </div>
  );
}

function JudgeBody({ card }: { card: JudgeCard }) {
  const { t } = useTranslation();
  return (
    <>
      <h3 data-ui="copilot-confirmation-title">{t("copilot.confirmation.proposalJudge", { target: card.target, judgement: card.judgement })}</h3>
      {card.claim !== null && <Field ui="copilot-confirmation-claim" label={t("copilot.confirmation.proposalClaim")}>{card.claim}</Field>}
      {card.criterion !== null && <Field ui="copilot-confirmation-criterion" label={t("copilot.confirmation.proposalCriterion")}>{card.criterion}</Field>}
      {card.result !== null && <Field ui="copilot-confirmation-result" label={t("copilot.confirmation.proposalResult")}>{card.result}</Field>}
      <Common card={card} />
    </>
  );
}

function DecideBody({ card }: { card: DecideCard }) {
  const { t } = useTranslation();
  return (
    <>
      <h3 data-ui="copilot-confirmation-title">{t("copilot.confirmation.proposalDecide", { target: card.target })}</h3>
      <Field ui="copilot-confirmation-item" label={t("copilot.confirmation.proposalItem")}>{card.item}</Field>
      {card.alsoDecided > 0 && <p role="status" className="copilot-confirmation-scope" data-ui="copilot-confirmation-also">{t("copilot.confirmation.proposalAlso", { count: card.alsoDecided })}</p>}
      <Common card={card} />
    </>
  );
}

function GoBody({ card }: { card: GoCard }) {
  const { t } = useTranslation();
  return (
    <>
      <h3 data-ui="copilot-confirmation-title">{t("copilot.confirmation.proposalGo", { target: card.target })}</h3>
      {card.undecided.length > 0 ? (
        <div className="copilot-confirmation-undecided" data-ui="copilot-confirmation-undecided">
          <p role="status" className="copilot-confirmation-caution">{t("copilot.confirmation.proposalUndecided", { target: card.target, count: card.undecided.length })}</p>
          <ul>
            {card.undecided.map((item) => (
              <li key={`${item.field ?? ""}:${item.text}`}>
                {item.text}
                {item.maybeDecided !== undefined && (
                  <span className="rs-waiting-maybe" data-ui="copilot-confirmation-maybe">
                    {" "}
                    {t("research.waiting.maybeDecided", { line: item.maybeDecided })}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="copilot-confirmation-scope" data-ui="copilot-confirmation-undecided-none">{t("copilot.confirmation.proposalUndecidedNone", { target: card.target })}</p>
      )}
      {card.goLooksRefused && <p role="alert" className="copilot-confirmation-caution" data-ui="copilot-confirmation-go-refused">{t("copilot.confirmation.proposalGoRefused")}</p>}
      <Common card={card} />
    </>
  );
}

export const proposalJudge: ConfirmationCardKind<JudgeCard> = {
  Body: JudgeBody,
  confirmLabel: (t) => t("copilot.confirmation.proposalJudgeConfirm"),
  problemScope: "proposal",
};
export const proposalDecide: ConfirmationCardKind<DecideCard> = {
  Body: DecideBody,
  confirmLabel: (t) => t("copilot.confirmation.proposalDecideConfirm"),
  problemScope: "proposal",
};
export const proposalGo: ConfirmationCardKind<GoCard> = {
  Body: GoBody,
  confirmLabel: (t) => t("copilot.confirmation.proposalGoConfirm"),
  problemScope: "proposal",
};
