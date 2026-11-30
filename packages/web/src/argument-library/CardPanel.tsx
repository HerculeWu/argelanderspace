import type { LibraryGraphCard, LibraryMember } from "@argelanderspace/contracts";
import { useTranslation } from "react-i18next";
import { Md } from "../argument/ArgumentPanel";
import { KIND_COLOR, KIND_GLYPH } from "../argument/canvasModel";
import { Icon } from "../lib/icons";
import { ActionButton, Badge, InlineMessage } from "../ui";
import { keyOfCard, kindNameOf, localCardId, type ReadOk, roleNameOf, standingOf } from "./model";

type Neighbour = { id: string; role: string; cross: boolean };

/**
 * One card of the library, read only: its Toulmin elements, the Audit Notes that name it, and what it stands on and what
 * stands on it (one step each way; a step across a paper boundary is marked and names the other paper). A card is written in
 * its own paper's graph, so the page offers to open it there rather than editing it here.
 */
export function CardPanel({
  card,
  paperLabel,
  member,
  neighbours,
  cardOf,
  labelOf,
  overlay,
  hasShort,
  stale,
  onSelect,
  onClose,
  onOpenGraph,
  onOpenShort,
}: {
  card: LibraryGraphCard;
  paperLabel: string;
  member: LibraryMember | null;
  neighbours: { standsOn: Neighbour[]; usedBy: Neighbour[] };
  cardOf: (id: string) => LibraryGraphCard | null;
  labelOf: (key: string) => string;
  overlay: boolean;
  hasShort: boolean;
  /** `library.json` may be older than the files: what this card shows is what it held. */
  stale: boolean;
  onSelect: (id: string) => void;
  onClose: () => void;
  onOpenGraph: (workId: string) => void;
  onOpenShort: (name: string) => void;
}) {
  const { t } = useTranslation();
  const kindName = (kind: string) => kindNameOf(t as never, kind);
  const roleName = (role: string) => roleNameOf(t as never, role);
  const kc = (KIND_COLOR as Record<string, string>)[card.kind] ?? "var(--ag-normal)";
  const link = (n: Neighbour) => {
    const other = cardOf(n.id);
    return (
      <li key={`${n.id}:${n.role}`}>
        <button type="button" className="ag-source link al-neighbour" data-ui="argument-library-neighbour" data-ui-key={n.id} data-cross={n.cross} onClick={() => onSelect(n.id)}>
          <Icon name={n.cross ? "git-branch" : "corner-down-right"} cls="ico-sm" />
          <span className="al-neighbour-title">{other?.title ?? localCardId(n.id)}</span>
        </button>
        <span className={`ag-role-chip role-${n.role}`}>{roleName(n.role)}</span>
        {n.cross && <span className="tag" data-ui="argument-library-cross-tag">{t("argumentLibrary.card.otherPaper", { label: labelOf(keyOfCard(n.id)) })}</span>}
      </li>
    );
  };
  const section = (name: string, body: string) => body.trim() !== "" && (
    <section className="ag-section" data-ui="argument-library-field" data-ui-key={name.toLowerCase()}>
      <div className="ag-section-head"><h4>{name}</h4></div>
      <Md text={body} />
    </section>
  );
  return (
    <aside className={`ref-detail ag-panel${overlay ? " ag-panel-overlay" : ""}`} data-ui="argument-library-card" data-ui-key={card.id} data-placement={overlay ? "overlay" : "side"} aria-label={t("argumentLibrary.card.label")}>
      <div className="ref-detail-scroll">
        <div className="ref-detail-head">
          <span className="ag-panel-kind">
            <span className="ag-kind-chip" style={{ "--kc": kc } as React.CSSProperties}>
              <i>{(KIND_GLYPH as Record<string, string>)[card.kind] ?? "?"}</i>
              {kindName(card.kind)}
            </span>
            <span className="tag mono">{localCardId(card.id)}</span>
            {card.rank && <span className={`ag-rank rank-${card.rank}`}>{card.rank}</span>}
          </span>
          <div className="ref-detail-actions">
            <ActionButton unstyled mode="icon" iconSize="small" iconName="x" className="btn icon ghost" data-ui="close-argument-library-card" label={t("common.close")} tooltip={t("common.close")} onClick={onClose} />
          </div>
        </div>
        <h3 className="ref-detail-title" data-ui="argument-library-card-title">{card.title}</h3>
        {stale && <InlineMessage tone="warning" uiId="argument-library-card-stale">{t("argumentLibrary.card.stale")}</InlineMessage>}
        <div className="ag-owner" data-ui="argument-library-card-owner">
          <div className="ag-owner-row"><Icon name="book-open" cls="ico-sm" /><b>{paperLabel}</b><span className="mono">{keyOfCard(card.id)}</span></div>
          <div className="ag-owner-actions">
            {member?.workId ? (
              <ActionButton mode="text" label={t("argumentLibrary.card.openGraph")} tooltip={t("argumentLibrary.card.openGraphTooltip")} data-ui="open-library-owner-graph" onClick={() => onOpenGraph(member.workId as string)}>
                <Icon name="workflow" cls="ico-sm" />
                {t("argumentLibrary.card.openGraph")}
              </ActionButton>
            ) : (
              <span className="ag-hint" data-ui="argument-library-card-no-work">{t(member?.workState === "unreadable" ? "argumentLibrary.work.unreadable" : "argumentLibrary.work.none")}</span>
            )}
            {hasShort && (
              <ActionButton mode="text" label={t("argumentLibrary.terms.short")} data-ui="open-library-short" onClick={() => onOpenShort(`shorts/${keyOfCard(card.id)}.md`)}>
                <Icon name="file-text" cls="ico-sm" />
                {t("argumentLibrary.terms.short")}
              </ActionButton>
            )}
          </div>
        </div>

        {card.audit.length > 0 && (
          <section className="ag-section" data-ui="argument-library-card-audit">
            <div className="ag-section-head"><h4>{t("argumentLibrary.terms.auditNote")}</h4><Badge tone="neutral">{card.audit.length}</Badge></div>
            {card.audit.map((n, i) => <div key={i} className="ag-audit-note"><div className="al-note-text">{n}</div></div>)}
          </section>
        )}

        {section("Claim", card.claim)}
        {card.kind === "end" && (
          <>
            {card.reader !== undefined && card.reader.trim() !== "" && (
              <div className="ag-end-row"><span>{t("argumentLibrary.card.reader")}</span><b data-ui="argument-library-card-reader">{card.reader}</b></div>
            )}
            {card.sentence !== undefined && card.sentence.trim() !== "" && (
              <section className="ag-section" data-ui="argument-library-card-sentence">
                <div className="ag-section-head"><h4>Sentence</h4></div>
                <blockquote className="ag-sentence"><Md text={card.sentence} /><small>{t("argumentLibrary.card.sentenceNote")}</small></blockquote>
              </section>
            )}
          </>
        )}
        <section className="ag-section" data-ui="argument-library-field" data-ui-key="grounds">
          <div className="ag-section-head"><h4>Grounds</h4></div>
          <ol className="ag-grounds">
            {card.grounds.map((g, i) => (
              <li key={i} data-ui="argument-library-ground" data-ui-key={i}>
                <Md text={g.text} />
                <div className="ag-source-list">{g.source ? <span className="ag-source mono">{g.source}</span> : <span className="ag-hint">{t("argument.view.panel.noSource")}</span>}</div>
              </li>
            ))}
            {card.grounds.length === 0 && <li className="ag-hint">{t("argument.view.panel.notFilled")}</li>}
          </ol>
        </section>
        {section("Qualifier", card.qualifier)}
        {section("Warrant", card.warrant)}
        {section("Backing", card.backing)}
        {section("Rebuttal", card.rebuttal)}

        <section className="ag-section" data-ui="argument-library-stands-on">
          <div className="ag-section-head"><h4>{t("argumentLibrary.card.standsOn")}</h4></div>
          {neighbours.standsOn.length === 0 ? <div className="ag-hint">{t("argumentLibrary.card.standsOnNone")}</div> : <ul className="ag-links al-links">{neighbours.standsOn.map(link)}</ul>}
        </section>
        <section className="ag-section" data-ui="argument-library-used-by">
          <div className="ag-section-head"><h4>{t("argument.view.panel.usedBy")}</h4></div>
          {neighbours.usedBy.length === 0 ? <div className="ag-hint">{t("argument.view.panel.usedByNone")}</div> : <ul className="ag-links al-links">{neighbours.usedBy.map(link)}</ul>}
        </section>
        {card.references.length > 0 && (
          <section className="ag-section" data-ui="argument-library-card-references">
            <div className="ag-section-head"><h4>{t("argument.view.panel.references")}</h4></div>
            <ul className="ag-links">{card.references.map((r, i) => <li key={i} className="ag-hint">{r}</li>)}</ul>
          </section>
        )}
      </div>
    </aside>
  );
}

/** A member that is not drawn (not in `library.json`): why, in the script's own words, and what the user can do. */
export function MemberPanel({
  member,
  library,
  tooLarge,
  overlay,
  hasShort,
  onClose,
  onOpenGraph,
  onOpenShort,
}: {
  member: LibraryMember;
  /** How `library.json` reads (the member's standing may be "not known" for a reason of its own). */
  library?: ReadOk["library"];
  /** The library is too large to expand a paper, and this paper (and maybe a card of it) was asked for: say why it is not opened. */
  tooLarge?: { card: string | null };
  overlay: boolean;
  hasShort: boolean;
  onClose: () => void;
  onOpenGraph: (workId: string, card?: string) => void;
  onOpenShort: (name: string) => void;
}) {
  const { t } = useTranslation();
  const st = standingOf(member, library);
  const key = st.kind === "left_out" ? st.reason : st.kind;
  return (
    <aside className={`ref-detail ag-panel${overlay ? " ag-panel-overlay" : ""}`} data-ui="argument-library-member-detail" data-ui-key={member.key} data-placement={overlay ? "overlay" : "side"} aria-label={t("argumentLibrary.member.label")}>
      <div className="ref-detail-scroll">
        <div className="ref-detail-head">
          <span className="ag-panel-kind"><span className="tag mono">{member.key}</span></span>
          <div className="ref-detail-actions">
            <ActionButton unstyled mode="icon" iconSize="small" iconName="x" className="btn icon ghost" data-ui="close-argument-library-card" label={t("common.close")} tooltip={t("common.close")} onClick={onClose} />
          </div>
        </div>
        <h3 className="ref-detail-title">{member.label}</h3>
        <p data-ui="argument-library-member-standing"><b>{t(`argumentLibrary.standing.${key}`)}</b></p>
        <p className="ag-hint">{t(`argumentLibrary.standingHint.${key}`)}</p>
        {st.kind === "left_out" && st.lines.length > 0 && (
          <ul className="al-problems" data-ui="argument-library-member-problems">{st.lines.slice(0, 20).map((l, i) => <li key={i} className="mono">{l}</li>)}</ul>
        )}
        {tooLarge && (
          <InlineMessage tone="info" uiId="argument-library-too-large-jump">{t(tooLarge.card === null ? "argumentLibrary.tooLargeJump.paper" : "argumentLibrary.tooLargeJump.card", { card: tooLarge.card === null ? "" : localCardId(tooLarge.card) })}</InlineMessage>
        )}
        <div className="ag-owner-actions">
          {member.workId && tooLarge?.card != null && (
            <ActionButton mode="text" appearance="primary" label={t("argumentLibrary.tooLargeJump.open")} tooltip={t("argumentLibrary.card.openGraphTooltip")} data-ui="open-argument-library-graph-at-card" onClick={() => onOpenGraph(member.workId as string, localCardId(tooLarge.card as string))}>
              <Icon name="workflow" cls="ico-sm" />
              {t("argumentLibrary.tooLargeJump.open")}
            </ActionButton>
          )}
          {member.workId && (
            <ActionButton mode="text" label={t("argumentLibrary.card.openGraph")} tooltip={t("argumentLibrary.card.openGraphTooltip")} data-ui="open-library-member-graph" onClick={() => onOpenGraph(member.workId as string)}>
              <Icon name="workflow" cls="ico-sm" />
              {t("argumentLibrary.card.openGraph")}
            </ActionButton>
          )}
          {hasShort && <ActionButton mode="text" label={t("argumentLibrary.terms.short")} data-ui="open-library-short" onClick={() => onOpenShort(`shorts/${member.key}.md`)}><Icon name="file-text" cls="ico-sm" />{t("argumentLibrary.terms.short")}</ActionButton>}
        </div>
        {!member.workId && <p className="ag-hint">{t(member.workState === "unreadable" ? "argumentLibrary.work.unreadable" : "argumentLibrary.work.none")}</p>}
      </div>
    </aside>
  );
}
