/**
 * The panel of one card (ticket 06; read first, then edit). Reading shows the kind, id and, on an End, its rank, reader and
 * Sentence; the Claim; the Grounds item by item, each with its source (a place of the paper that resolves to a jump, or just
 * text) and, where a Ground names a figure by id, the figure itself inside the card (a figure is never a node); Qualifier,
 * Warrant, Backing and Rebuttal with the cards that feed them; "used by"; sources; cites; the Audit Notes that name the card
 * and the check's findings, kept apart.
 *
 * Editing swaps the text for inputs over a draft the page owns (so it survives closing the panel and selecting another card;
 * prototype decision 11). The draft is the person's: an update from elsewhere never replaces it, a stale base shows the
 * conflict box with a way to re-apply the text onto the new version, and a refused save keeps it. Save is enabled only when
 * the file the draft would make fits the schema, and says which item does not. Linking (a picker, a drag on the canvas),
 * removing a link and delete are their own writes, not part of the draft.
 */
import { ENTRIES_SHOWN_IN_PANEL, type OutlineUse } from "../research/versions-model";
import type { ParseKeys } from "i18next";
import { SHARED_ARGUMENT_TITLE_MAX, type SharedArgument, type SharedArgumentFile, type SharedArgumentKind, type SharedEdge, type SharedEdgeRole } from "@argelanderspace/contracts";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { argumentFigureUrl } from "../api/argument";
import { Icon } from "../lib/icons";
import { mdWithMath } from "../lib/mdWithMath";
import { ActionButton, InlineMessage, Select } from "../ui";
import { ArgumentPicker } from "./ArgumentPicker";
import { KIND_COLOR, KIND_GLYPH } from "./canvasModel";
import { problemLines } from "./editText";
import { KINDS, RANKS, ROLES, ROLE_NAME, type CardForm, type Clashes, canSave, cardLayers, draftFile, figuresOf, fileProblems, sameForm } from "./model";
import type { SourceResolver } from "./useSourceResolver";

/** The draft of one card, as the page holds it. */
export interface DraftEntry {
  form: CardForm;
  /** What the form held when the draft was opened: "nothing typed" is the form equal to it (a first End starts as `main`, not as a blank card). */
  initial: CardForm;
  /** The id a new card, or a card whose kind changed, is announced with and saved under (chosen once per kind). */
  reserved: { kind: SharedArgumentKind; id: string } | null;
  /** Fields the other writer changed too, to a different value than the person's: what they wrote, shown beside the person's kept text. */
  clashes: Clashes;
  /** The stored card the draft started from (null: a new card). */
  base: SharedArgument | null;
  /** The edges around `base` when the draft started (or was last rebased): what tells a card that was given another kind elsewhere from an unrelated new one. */
  baseEdges?: SharedEdge[];
  /** A write of this draft was refused because the file moved on (409). */
  conflict: boolean;
  /** What the last refused save said. */
  messages: string[];
}

/** What the panel's Save came back with (the page's commit, already in words the panel can show). */
export type PanelSaveOutcome = { kind: "ok" } | { kind: "conflict" } | { kind: "refused"; messages: string[] } | { kind: "cancelled" };

export const Md = ({ text }: { text: string }) => <div className="plan-md-body ag-md" dangerouslySetInnerHTML={{ __html: mdWithMath(text, { safe: true }) }} />;

/** A line the panel shows about this card: a check finding, or the kind-against-graph hint. */
export interface CardHint {
  severity: "error" | "warning" | "info";
  text: string;
  /** From the bundled check script (its sentence is in English whatever the interface language). */
  fromCheck?: boolean;
}

const IMAGE_FILE = /^figures\/[^/]+\.(png|jpe?g|gif|webp|svg)$/i;

function Figure({ workId, id, kind, file, shows, urlOf, noImage }: { workId: string; id: string; kind: string; file: string | null; shows: string; urlOf?: ((file: string) => string | null) | undefined; noImage?: ParseKeys | undefined }) {
  const { t } = useTranslation();
  const [broken, setBroken] = useState(false);
  const url = file === null ? null : urlOf ? urlOf(file) : argumentFigureUrl(workId, file);
  const show = url !== null && file !== null && IMAGE_FILE.test(file) && !broken;
  return (
    <figure className="ag-fig" data-ui="card-figure" data-ui-key={id}>
      {show ? <img src={url} alt={shows} loading="lazy" onError={() => setBroken(true)} /> : <div className="ag-fig-none">{noImage && file !== null ? t(noImage, { file }) : t(file !== null && IMAGE_FILE.test(file) ? "argument.view.panel.figureMissing" : "argument.view.panel.figureNoImage")}</div>}
      <figcaption>
        <span className="mono">{id}</span> {shows}
        {file && <span className="ag-fig-file mono">{file}</span>}
        <span className="ag-fig-kind">{kind}</span>
      </figcaption>
    </figure>
  );
}

export function ArgumentPanel({
  workId,
  file,
  cite,
  workTitle,
  card,
  entry,
  isNew,
  hints,
  auditNotes,
  references,
  outline,
  resolveSource,
  renderSource,
  figureUrl,
  figureNoImage,
  stale,
  movedTo,
  onOpenSource,
  onSelect,
  onClose,
  overlay = false,
  busy = false,
  unavailable = null,
  onStartEdit,
  onChange,
  onSave,
  onDiscard,
  onDelete,
  onAddEdge,
  onRemoveEdge,
  onReapply,
}: {
  workId: string;
  /** The Work's stored file (null: it has none yet). */
  file: SharedArgumentFile | null;
  /** The Work's cite key and title: the header of a file that does not exist yet. */
  cite: string;
  workTitle: string;
  /** The stored card shown; null for a card that is only a draft (new, or deleted elsewhere). */
  card: SharedArgument | null;
  entry: DraftEntry | null;
  isNew: boolean;
  hints: readonly CardHint[];
  auditNotes: readonly string[];
  references: readonly string[];
  /** A Paper's (ticket 15): the entries of the shown Version's outline that list this card; absent where no Version's outline is shown. */
  outline?: { version: string; entries: readonly OutlineUse[]; onOpen?: (entryId: string) => void };
  resolveSource: SourceResolver;
  /** How a source string is shown, when the caller knows better than the Work's main Doc (a Paper's four forms); null: the default. */
  renderSource?: (text: string, key: string | number) => React.ReactNode | null;
  /** Where an image file of a figure card is served (absent: the Work's figures folder). */
  figureUrl?: (file: string) => string | null;
  /** The i18n key of what a figure card says when it names an image file this page cannot show (`{{file}}`); absent: the default wording. */
  figureNoImage?: ParseKeys;
  /** What the stored card has become since the draft started: the draft stays, saving waits for a re-apply. */
  stale: "changed" | "gone" | "moved" | null;
  /** With `stale: "moved"`: the id the card has now (its kind was changed elsewhere). */
  movedTo?: string | null;
  onOpenSource: (docId: string, anchor: string) => void;
  onSelect: (id: string) => void;
  onClose: () => void;
  /** Floats over the canvas's right edge (a pane too narrow to hold it beside). */
  overlay?: boolean;
  /** A write is in flight: the controls that would start another wait. */
  busy?: boolean;
  /** Why nothing can be written now (the file is unreadable, the Work is gone): the draft stays, Save is off and this says why. */
  unavailable?: string | null;
  onStartEdit: () => void;
  onChange: (form: CardForm) => void;
  onSave: () => Promise<PanelSaveOutcome>;
  /** Drops the draft ("discard"); for an unchanged one it just leaves edit mode. */
  onDiscard: () => void;
  onDelete: () => void;
  onAddEdge: (edge: SharedEdge) => void;
  onRemoveEdge: (edge: SharedEdge) => void;
  /** Reads the file again and re-bases the draft on the card as it is now (the text stays). */
  onReapply: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const [adding, setAdding] = useState<SharedEdgeRole | "use" | null>(null);
  const [saving, setSaving] = useState(false);
  const [reapplying, setReapplying] = useState(false);
  const editing = entry !== null;
  const form = entry?.form ?? null;
  const shownKind: SharedArgumentKind = form ? form.kind : (card?.kind ?? "result");
  const kindName = (k: SharedArgumentKind) => t(`argument.view.kind.${k}` as "argument.view.kind.native");
  const byId = useMemo(() => new Map((file?.arguments ?? []).map((a) => [a.id, a])), [file]);
  const titleOf = (id: string) => byId.get(id)?.title || t("argument.view.panel.untitled");
  const cardId = card?.id ?? entry?.base?.id ?? null;
  const incoming = file && cardId ? file.edges.filter((e) => e.to === cardId && byId.has(e.from)) : [];
  const outgoing = file && cardId ? file.edges.filter((e) => e.from === cardId && byId.has(e.to)) : [];

  // what saving would write, and what the schema says about it
  const preview = useMemo(() => (form ? draftFile(file, cite, workTitle, form, entry?.base?.id ?? null, undefined, entry?.reserved?.kind === form.kind ? entry.reserved.id : null) : null), [file, cite, workTitle, form, entry?.base?.id, entry?.reserved]);
  const problems = useMemo(() => (preview ? fileProblems(preview.file) : []), [preview]);
  const lines = useMemo(() => problemLines(t, problems), [t, problems]);
  const dirty = !!form && !!entry && !sameForm(form, entry.initial);
  const conflicted = stale !== null || entry?.conflict === true;
  const saveable = canSave({ problems, dirty, busy: busy || saving, conflicted, unavailable: unavailable !== null });
  const titleOverLimit = !!form && form.title.length > SHARED_ARGUMENT_TITLE_MAX;

  const layerOf = useMemo(() => (file ? cardLayers(file) : {}), [file]);
  const here = cardId ? (layerOf[cardId] ?? 0) : 0;
  const others = (file?.arguments ?? []).filter((a) => a.id !== cardId);
  const hasEdge = (from: string, to: string, role: SharedEdgeRole) => !!file?.edges.some((e) => e.from === from && e.to === to && e.role === role);
  const below = (list: SharedArgument[]) => list.filter((a) => layerOf[a.id] === here - 1);
  const above = (list: SharedArgument[]) => list.filter((a) => layerOf[a.id] === here + 1);

  const save = async () => {
    if (!saveable) return;
    setSaving(true);
    try {
      await onSave();
    } finally {
      setSaving(false);
    }
  };
  const reapply = async () => {
    setReapplying(true);
    try {
      await onReapply();
    } finally {
      setReapplying(false);
    }
  };
  const set = <K extends keyof CardForm>(key: K, value: CardForm[K]) => form && onChange({ ...form, [key]: value });
  /** A field the other writer changed too: the person's text stays, what the other wrote is shown here (and can be taken). */
  const clash = (field: keyof CardForm) => {
    const theirs = entry?.clashes[field];
    if (!form || theirs === undefined || JSON.stringify(form[field]) === JSON.stringify(theirs)) return null;
    const text =
      field === "grounds"
        ? (theirs as CardForm["grounds"]).map((g) => (g.source ? `${g.text} (${g.source})` : g.text)).join(" · ")
        : field === "kind"
          ? kindName(theirs as SharedArgumentKind)
          : field === "rank"
            ? t(`argument.view.rank.${theirs as string}` as "argument.view.rank.main")
            : String(theirs);
    return (
      <div className="ag-clash" data-ui="argument-clash" data-ui-key={field} role="note">
        <Icon name="triangle-alert" cls="ico-sm" />
        <span>
          {t("argument.edit.clash")} <q data-ui="argument-clash-theirs">{text}</q>
        </span>
        <ActionButton mode="text" label={t("argument.edit.takeTheirs")} tooltip={t("argument.edit.takeTheirs")} data-ui="take-their-value" data-ui-key={field} onClick={() => onChange({ ...form, [field]: theirs })}>
          {t("argument.edit.takeTheirs")}
        </ActionButton>
      </div>
    );
  };
  /** A radiogroup moves with the arrow keys: the checked option is the one tab stop, an arrow selects and focuses the next. */
  const rankKeys = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!form || !["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    // `currentTarget` is gone once the handler returns: keep the group for the frame that focuses
    const group = e.currentTarget;
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
    const next = RANKS[(RANKS.indexOf(form.rank) + step + RANKS.length) % RANKS.length] as (typeof RANKS)[number];
    onChange({ ...form, rank: next });
    requestAnimationFrame(() => group.querySelector<HTMLElement>(`[data-ui-key="${next}"]`)?.focus());
  };
  const setGround = (i: number, patch: Partial<CardForm["grounds"][number]>) => form && onChange({ ...form, grounds: form.grounds.map((g, j) => (j === i ? { ...g, ...patch } : g)) });

  /** A source or a Ground's source: a place that resolves to a jump is a button, a card or figure id is its own text, the rest is text. */
  const source = (text: string, key: string | number) => {
    if (text.trim() === "") return null;
    const custom = renderSource?.(text, key);
    if (custom) return custom;
    const jump = resolveSource(text);
    return jump ? (
      <button key={key} type="button" className="ag-source link" data-ui="open-argument-source" data-ui-key={key} title={t("argument.view.panel.openSource")} onClick={() => onOpenSource(jump.docId, jump.anchor)}>
        <Icon name="file-text" cls="ico-sm" />
        {text}
      </button>
    ) : (
      <span key={key} className="ag-source" data-ui="argument-source-text" data-ui-key={key}>
        {text}
      </span>
    );
  };

  const linkRow = (e: SharedEdge, otherId: string, chip: React.ReactNode, icon: string) => (
    <div className="ag-link" key={`${e.from}>${e.to}:${e.role}`} data-ui="argument-link" data-ui-key={chip === null ? otherId : `${otherId}:${e.role}`}>
      <button type="button" className="ag-link-title" data-ui="select-linked-argument" onClick={() => onSelect(otherId)}>
        <Icon name={icon} cls="ico-sm" />
        <span>{titleOf(otherId)}</span>
      </button>
      {chip}
      <ActionButton unstyled mode="icon" iconName="x" className="btn icon ghost" data-ui="remove-argument-link" data-ui-key={`${otherId}:${e.role}`} label={t("argument.edit.removeLink", { title: titleOf(otherId) })} tooltip={t("argument.edit.removeLink", { title: titleOf(otherId) })} disabled={busy} onClick={() => onRemoveEdge(e)} />
    </div>
  );
  const linkToggle = (which: SharedEdgeRole | "use", label: string, uiId: string, key?: string) => (
    <ActionButton unstyled mode="icon" iconName="link" className="btn icon ghost" data-ui={uiId} data-ui-key={key} label={label} tooltip={isNew || !cardId ? t("argument.edit.linkNeedsSave") : label} disabled={isNew || !cardId} aria-expanded={adding === which} onClick={() => setAdding(adding === which ? null : which)} />
  );
  const roleSection = (role: SharedEdgeRole, text: string, extra?: React.ReactNode) => {
    const links = incoming.filter((e) => e.role === role);
    const name = ROLE_NAME[role];
    const field = role === "grounds" ? null : (role as "warrant" | "backing" | "rebuttal");
    const editingText = editing && field !== null;
    if (!editing && field !== null && field !== "warrant" && !text.trim() && links.length === 0 && adding !== role) return null;
    return (
      <section className="ag-section" key={role} data-ui="argument-field" data-ui-key={role}>
        <div className="ag-section-head">
          <h4>{name}</h4>
          {extra}
          <span className="ag-spacer" />
          {linkToggle(role, t("argument.edit.addFrom", { role: name }), "add-argument-link", role)}
        </div>
        {editingText && form ? (
          <>
            <textarea className="ag-input area" data-ui="argument-field-input" data-ui-key={field} aria-label={name} rows={2} value={form[field]} onChange={(e) => set(field, e.target.value)} />
            {clash(field)}
          </>
        ) : role !== "grounds" ? (
          text.trim() ? (
            <Md text={text} />
          ) : (
            links.length === 0 && (
              <div className="ag-hint" data-ui="argument-field-empty">
                {t("argument.view.panel.notFilled")}
              </div>
            )
          )
        ) : null}
        {links.length > 0 && <div className="ag-links">{links.map((e) => linkRow(e, e.from, null, "corner-down-right"))}</div>}
        {adding === role &&
          (() => {
            const free = others.filter((o) => !hasEdge(o.id, cardId!, role));
            return <ArgumentPicker uiKey={role} near={below(free)} all={free} nearLabel={t("argument.edit.pickBelow")} countLabel={(n) => t("argument.edit.pickCountBelow", { n })} roleName={(r) => ROLE_NAME[r]} busy={busy} onPick={(id) => { onAddEdge({ from: id, to: cardId!, role }); setAdding(null); }} />;
          })()}
      </section>
    );
  };

  const shown = card ?? entry?.base ?? null;
  const rank = form ? (form.kind === "end" ? form.rank : null) : (shown?.rank ?? null);
  const figures = file && shown ? figuresOf(file, shown) : [];

  return (
    <aside className={`ref-detail ag-panel${overlay ? " ag-panel-overlay" : ""}`} data-ui="argument-detail" data-ui-key={isNew ? "new" : (cardId ?? "draft")} data-placement={overlay ? "overlay" : "side"} data-mode={editing ? "edit" : "read"} aria-label={t("argument.view.panel.label")}>
      <div className="ref-detail-scroll">
        <div className="ref-detail-head">
          <span className="ag-panel-kind">
            <span className="ag-kind-chip" data-ui="argument-kind-badge" style={{ "--kc": KIND_COLOR[shownKind] } as React.CSSProperties}>
              <i>{KIND_GLYPH[shownKind]}</i>
              {kindName(shownKind)}
            </span>
            {cardId && <span className="tag mono">{cardId}</span>}
            {rank && <span className={`ag-rank rank-${rank}`} data-ui="argument-rank">{t(`argument.view.rank.${rank}` as "argument.view.rank.main")}</span>}
          </span>
          <div className="ref-detail-actions">
            {!editing && card && <ActionButton unstyled mode="icon" iconSize="small" iconName="pencil" className="btn icon ghost" data-ui="edit-argument" label={t("argument.edit.edit")} tooltip={t("argument.edit.edit")} disabled={unavailable !== null} onClick={onStartEdit} />}
            {!isNew && card && <ActionButton unstyled mode="icon" iconSize="small" iconName="trash-2" className="btn icon ghost" data-ui="delete-argument" label={t("argument.edit.delete")} tooltip={t("argument.edit.delete")} disabled={busy} onClick={onDelete} />}
            <ActionButton unstyled mode="icon" iconSize="small" iconName="x" className="btn icon ghost" data-ui="close-argument-detail" label={editing ? t("argument.edit.closeKeepDraft") : t("argument.view.panel.close")} tooltip={editing ? t("argument.edit.closeKeepDraft") : t("argument.view.panel.close")} onClick={onClose} />
          </div>
        </div>

        {editing && dirty && !isNew && (
          <div className="ag-draft-banner" data-ui="draft-banner">
            <Icon name="pencil-line" cls="ico-sm" />
            {t("argument.edit.draftBanner")}
          </div>
        )}

        {editing && form ? (
          <>
            <div className="ag-row2">
              <div>
                <div className="ag-field-label" id={`${titleId}-kind`}>
                  {t("argument.edit.kind")}
                </div>
                {clash("kind")}
                <Select variant="field" data-ui="argument-kind" aria-label={t("argument.edit.kind")} value={form.kind} onChange={(v) => set("kind", v as SharedArgumentKind)} options={KINDS.map((k) => ({ value: k, label: kindName(k) }))} />
              </div>
            </div>
            {preview?.renamedFrom && (
              <div className="ag-hint" data-ui="argument-kind-rename">
                {t("argument.edit.kindRename", { from: preview.renamedFrom, to: preview.id })}
              </div>
            )}
            <label className="ag-field-label" htmlFor={titleId}>
              {t("argument.edit.title")}
            </label>
            <input id={titleId} className="ag-input title" data-ui="argument-title-input" value={form.title} placeholder={t("argument.edit.titleHint")} onChange={(e) => set("title", e.target.value)} />
            <span className={`ag-count mono${titleOverLimit ? " over" : ""}`}>{form.title.length}/{SHARED_ARGUMENT_TITLE_MAX}</span>
            {clash("title")}
          </>
        ) : (
          <h1 className="ref-detail-title serif" data-ui="argument-detail-title">
            {shown?.title || t("argument.view.panel.untitled")}
          </h1>
        )}

        {!editing && (hints.length > 0 || auditNotes.length > 0) && (
          <div className="ag-findings" data-ui="argument-findings">
            {hints.length > 0 && (
              <InlineMessage tone="warning" title={t("argument.view.panel.findings")}>
                {!i18n.language.startsWith("en") && hints.some((h) => h.fromCheck) && (
                  <p className="ag-hint tiny" data-ui="argument-findings-english">{t("argument.check.englishNote")}</p>
                )}
                <ul>
                  {hints.map((h, i) => (
                    <li key={i} data-ui="argument-finding" data-severity={h.severity}>
                      {h.text}
                    </li>
                  ))}
                </ul>
              </InlineMessage>
            )}
            {auditNotes.map((note, i) => (
              <div key={i} className="ag-audit-note" data-ui="audit-note">
                <b>Audit Note</b>
                <Md text={note} />
              </div>
            ))}
          </div>
        )}

        {/* an End: its rank, who reads it and the one line that goes verbatim into the abstract and conclusions */}
        {(editing ? form?.kind === "end" : shown?.kind === "end") && (
          <div className="ag-end-box" data-ui="end-fields">
            {editing && form ? (
              <>
                <div className="ag-field-label">{t("argument.edit.rank")}</div>
                <div className="ag-seg" role="radiogroup" aria-label={t("argument.edit.rank")} data-ui="argument-rank-input" onKeyDown={rankKeys}>
                  {RANKS.map((r) => (
                    <button key={r} type="button" role="radio" aria-checked={form.rank === r} tabIndex={form.rank === r ? 0 : -1} className={form.rank === r ? "on" : ""} data-ui="argument-rank-option" data-ui-key={r} onClick={() => set("rank", r)}>
                      {t(`argument.view.rank.${r}` as "argument.view.rank.main")}
                    </button>
                  ))}
                </div>
                {clash("rank")}
                {preview && preview.demoted.length > 0 && (
                  <div className="ag-hint warn" data-ui="argument-demote-note">
                    {t("argument.edit.demoteNote", { title: preview.demoted.map((id) => byId.get(id)?.title ?? id).join("”, “") })}
                  </div>
                )}
                <div className="ag-field-label">Sentence</div>
                <textarea className="ag-input area" rows={2} data-ui="argument-sentence-input" aria-label="Sentence" value={form.sentence} onChange={(e) => set("sentence", e.target.value)} />
                {clash("sentence")}
                <div className="ag-field-label">{t("argument.edit.reader")}</div>
                <input className="ag-input" data-ui="argument-reader-input" aria-label={t("argument.edit.reader")} value={form.reader} onChange={(e) => set("reader", e.target.value)} />
                {clash("reader")}
              </>
            ) : (
              shown && (
                <>
                  <div className="ag-end-row">
                    <span>{t("argument.view.panel.reader")}</span>
                    <b data-ui="argument-reader">{shown.reader}</b>
                  </div>
                  <blockquote className="ag-sentence" data-ui="argument-sentence">
                    <Md text={shown.sentence ?? ""} />
                    <small>{t("argument.view.panel.sentenceNote")}</small>
                  </blockquote>
                </>
              )
            )}
          </div>
        )}

        <section className="ag-section" data-ui="argument-field" data-ui-key="claim">
          <div className="ag-section-head">
            <h4>Claim</h4>
          </div>
          {editing && form ? <><textarea className="ag-input area" data-ui="argument-field-input" data-ui-key="claim" aria-label="Claim" rows={3} value={form.claim} onChange={(e) => set("claim", e.target.value)} />{clash("claim")}</> : shown?.claim.trim() ? <Md text={shown.claim} /> : <div className="ag-hint">{t("argument.view.panel.notFilled")}</div>}
        </section>

        <section className="ag-section" data-ui="argument-field" data-ui-key="grounds">
          <div className="ag-section-head">
            <h4>Grounds</h4>
            <span className="ag-spacer" />
            {linkToggle("grounds", t("argument.edit.addFrom", { role: "Grounds" }), "add-argument-link", "grounds")}
          </div>
          {editing && form ? (
            <>
              {form.grounds.map((g, i) => (
                <div key={i} className="ag-ground-edit" data-ui="argument-ground-edit" data-ui-key={i}>
                  <textarea className="ag-input area" rows={2} aria-label={t("argument.edit.groundText", { n: i + 1 })} data-ui="argument-ground-text" value={g.text} onChange={(e) => setGround(i, { text: e.target.value })} />
                  <div className="ag-ground-src">
                    <input className="ag-input mono" aria-label={t("argument.edit.groundSource", { n: i + 1 })} data-ui="argument-ground-source" placeholder={t("argument.edit.groundSourceHint")} value={g.source} onChange={(e) => setGround(i, { source: e.target.value })} />
                    <ActionButton unstyled mode="icon" iconSize="small" iconName="trash-2" className="btn icon ghost" data-ui="remove-argument-ground" data-ui-key={i} label={t("argument.edit.groundRemove", { n: i + 1 })} tooltip={t("argument.edit.groundRemove", { n: i + 1 })} onClick={() => onChange({ ...form, grounds: form.grounds.filter((_, j) => j !== i) })} />
                  </div>
                </div>
              ))}
              {clash("grounds")}
              <button type="button" className="ag-add" data-ui="add-argument-ground" onClick={() => onChange({ ...form, grounds: [...form.grounds, { text: "", source: "" }] })}>
                <Icon name="plus" cls="ico-sm" />
                {t("argument.edit.groundAdd")}
              </button>
            </>
          ) : (
            <ol className="ag-grounds">
              {(shown?.grounds ?? []).map((g, i) => {
                const fig = g.source && file ? file.figures.find((f) => f.id === g.source) : undefined;
                return (
                  <li key={i} data-ui="argument-ground" data-ui-key={i}>
                    <Md text={g.text} />
                    {fig && <Figure workId={workId} id={fig.id} kind={fig.kind} file={fig.file} shows={fig.shows} urlOf={figureUrl} noImage={figureNoImage} />}
                    <div className="ag-source-list">
                      {g.source ? source(g.source, `g${i}`) : <span className="ag-hint">{t("argument.view.panel.noSource")}</span>}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          {!editing && figures.length > 0 && <div className="ag-hint tiny">{t("argument.view.panel.figuresIn", { count: figures.length })}</div>}
          {incoming.filter((e) => e.role === "grounds").length > 0 && <div className="ag-links">{incoming.filter((e) => e.role === "grounds").map((e) => linkRow(e, e.from, null, "corner-down-right"))}</div>}
          {adding === "grounds" &&
            (() => {
              const free = others.filter((o) => !hasEdge(o.id, cardId!, "grounds"));
              return <ArgumentPicker uiKey="grounds" near={below(free)} all={free} nearLabel={t("argument.edit.pickBelow")} countLabel={(n) => t("argument.edit.pickCountBelow", { n })} roleName={(r) => ROLE_NAME[r]} busy={busy} onPick={(id) => { onAddEdge({ from: id, to: cardId!, role: "grounds" }); setAdding(null); }} />;
            })()}
        </section>

        {(editing || !!shown?.qualifier.trim()) && (
          <section className="ag-section" data-ui="argument-field" data-ui-key="qualifier">
            <div className="ag-section-head">
              <h4>Qualifier</h4>
            </div>
            {editing && form ? <><textarea className="ag-input area" data-ui="argument-field-input" data-ui-key="qualifier" aria-label="Qualifier" rows={2} value={form.qualifier} onChange={(e) => set("qualifier", e.target.value)} />{clash("qualifier")}</> : <Md text={shown?.qualifier ?? ""} />}
          </section>
        )}

        {roleSection(
          "warrant",
          shown?.warrant ?? "",
          editing && form ? (
            <label className="ag-check">
              <input type="checkbox" data-ui="argument-warrant-implicit-input" checked={form.warrantImplicit} onChange={(e) => set("warrantImplicit", e.target.checked)} />
              {t("argument.edit.implicitCheck")}
            </label>
          ) : (
            shown?.warrant_implicit && (
              <span className="tag" data-ui="argument-warrant-implicit" title={t("argument.view.panel.implicitLabel")}>
                {t("argument.view.panel.implicit")}
              </span>
            )
          )
        )}
        {roleSection("backing", shown?.backing ?? "")}
        {roleSection("rebuttal", shown?.rebuttal ?? "")}

        <section className="ag-section" data-ui="argument-used-by">
          <div className="ag-section-head">
            <h4>{t("argument.view.panel.usedBy")}</h4>
            <span className="ag-spacer" />
            {linkToggle("use", t("argument.edit.addUse"), "add-argument-use")}
          </div>
          {outgoing.length === 0 && adding !== "use" && <div className="ag-hint">{t("argument.view.panel.usedByNone")}</div>}
          <div className="ag-links">{outgoing.map((e) => linkRow(e, e.to, <span className={`ag-role-chip role-${e.role}`}>{t("argument.view.panel.asRole", { role: ROLE_NAME[e.role] })}</span>, "corner-up-right"))}</div>
          {adding === "use" &&
            (() => {
              const free = others.filter((o) => ROLES.some((r) => !hasEdge(cardId!, o.id, r)));
              return <ArgumentPicker uiKey="use" withRole near={above(free)} all={free} nearLabel={t("argument.edit.pickAbove")} countLabel={(n) => t("argument.edit.pickCountAbove", { n })} roleName={(r) => ROLE_NAME[r]} disabledFor={(id, role) => hasEdge(cardId!, id, role)} busy={busy} onPick={(id, role) => { onAddEdge({ from: cardId!, to: id, role }); setAdding(null); }} />;
            })()}
        </section>

        <section className="ag-section" data-ui="argument-sources">
          <div className="ag-section-head">
            <h4>{t("argument.edit.sources")}</h4>
          </div>
          {editing && form ? (
            <>
              <textarea className="ag-input area" data-ui="argument-sources-input" aria-label={t("argument.edit.sources")} rows={2} placeholder={t("argument.edit.sourcesHint")} value={form.sources} onChange={(e) => set("sources", e.target.value)} />
              {clash("sources")}
            </>
          ) : (shown?.sources.length ?? 0) === 0 ? (
            <div className="ag-hint">{t("argument.view.panel.sourcesNone")}</div>
          ) : (
            <div className="ag-source-list">{shown?.sources.map((s, i) => source(s, `s${i}`))}</div>
          )}
        </section>

        <section className="ag-section" data-ui="argument-cites">
          <div className="ag-section-head">
            <h4>{t("argument.edit.cites")}</h4>
          </div>
          {editing && form ? (
            <>
              <input className="ag-input mono" data-ui="argument-cites-input" aria-label={t("argument.edit.cites")} placeholder={t("argument.edit.citesHint")} value={form.cites} onChange={(e) => set("cites", e.target.value)} />
              {clash("cites")}
            </>
          ) : (shown?.cites.length ?? 0) === 0 ? (
            <div className="ag-hint">{t("argument.view.panel.citesNone")}</div>
          ) : (
            <div className="ag-source-list">
              {shown?.cites.map((c) => (
                <span key={c} className="ag-source mono" data-ui="argument-cite">
                  {c}
                </span>
              ))}
            </div>
          )}
        </section>

        {!editing && references.length > 0 && (
          <section className="ag-section" data-ui="argument-references">
            <div className="ag-section-head">
              <h4>{t("argument.view.panel.references")}</h4>
            </div>
            <ul className="ag-refs">
              {references.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </section>
        )}
        {!editing && outline && (
          <section className="ag-section" data-ui="argument-outline-uses" data-ui-key={outline.version}>
            <div className="ag-section-head">
              <h4>{t("argument.view.panel.outlineUses", { version: outline.version })}</h4>
            </div>
            {outline.entries.length === 0 ? (
              <p className="rs-muted">{t("argument.view.panel.outlineNone", { version: outline.version })}</p>
            ) : (
              <ul className="ag-outline-uses">
                {outline.entries.slice(0, ENTRIES_SHOWN_IN_PANEL).map((u) => (
                  <li key={u.id}>
                    <ActionButton unstyled mode="text" className="ag-outline-use" data-ui="argument-outline-use" data-ui-key={u.id} label={u.id} tooltip={t("argument.view.panel.outlineOpen", { id: u.id })} disabled={!outline.onOpen} onClick={() => outline.onOpen?.(u.id)}>
                      <code>{u.id}</code>
                      {u.section ? <span className="rs-muted"> · {u.section}</span> : null}
                    </ActionButton>
                  </li>
                ))}
                {outline.entries.length > ENTRIES_SHOWN_IN_PANEL && <li className="rs-muted">{t("argument.view.panel.outlineMore", { count: outline.entries.length - ENTRIES_SHOWN_IN_PANEL })}</li>}
              </ul>
            )}
          </section>
        )}
        {editing && <p className="ag-hint rule">{t("argument.edit.rule")}</p>}
      </div>

      {editing && (
        <div className="detail-footer ag-editor-foot" data-ui="argument-editor-footer">
          {unavailable && (
            <InlineMessage tone="danger" uiId="argument-save-unavailable">
              {unavailable}
            </InlineMessage>
          )}
          {conflicted && (
            <InlineMessage tone="danger" title={t("argument.edit.conflictTitle")} uiId="argument-save-conflict">
              {stale === "moved" ? t("argument.edit.conflictMoved", { id: movedTo ?? "" }) : stale === "gone" ? t("argument.edit.conflictGone") : stale === "changed" ? t("argument.edit.conflictStale") : t("argument.edit.conflictBody")}
              <div style={{ marginTop: 6 }}>
                <ActionButton mode="text" label={t("argument.edit.reapply")} tooltip={t("argument.edit.reapplyTooltip")} data-ui="reload-argument-graph" busy={reapplying} busyLabel={t("argument.edit.reloading")} onClick={reapply}>
                  {t("argument.edit.reapply")}
                </ActionButton>
              </div>
            </InlineMessage>
          )}
          {entry && entry.messages.length > 0 && (
            <InlineMessage tone="danger" uiId="argument-save-invalid">
              <ul className="ag-issue-list">
                {entry.messages.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            </InlineMessage>
          )}
          {dirty && lines.length > 0 && (
            <div className="ag-foot-problems" data-ui="argument-schema-problems" role="status">
              <div className="ag-foot-state err">
                <Icon name="circle-alert" cls="ico-sm" />
                {t("argument.edit.problemsCount", { count: lines.length })}
              </div>
              <ul className="ag-issue-list">
                {lines.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </div>
          )}
          {dirty && lines.length === 0 && !conflicted && (
            <div className="ag-foot-state ok" role="status" data-ui="argument-schema-ok">
              {t("argument.edit.fitsSchema")}
            </div>
          )}
          <div className="ag-footer-actions">
            <ActionButton mode="text" label={dirty || isNew ? t("argument.edit.discardDraft") : t("argument.edit.cancel")} tooltip={dirty || isNew ? t("argument.edit.discardDraft") : t("argument.edit.cancel")} data-ui={isNew ? "cancel-argument-edit" : "discard-argument-draft"} onClick={onDiscard}>
              {dirty || isNew ? t("argument.edit.discardDraft") : t("argument.edit.cancel")}
            </ActionButton>
            <ActionButton mode="text" appearance="primary" label={t("argument.edit.save")} tooltip={t("argument.edit.save")} data-ui="save-argument" disabled={!saveable} busy={saving} busyLabel={t("argument.edit.saving")} onClick={save}>
              {t("argument.edit.save")}
            </ActionButton>
          </div>
        </div>
      )}
    </aside>
  );
}
