import type { ArgumentLibraryRemoval } from "@argelanderspace/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { addLibraryMember, fetchLibraryFile, fetchRemoval, type LibraryFile, type LibraryRead, removeLibraryMember } from "../api/argument-library";
import { mdWithMath } from "../lib/mdWithMath";
import type { LibraryRef } from "../library/types";
import { ActionButton, Dialog, InlineMessage } from "../ui";

// ---- add a member ------------------------------------------------------------------------------------------- //

/**
 * Pick a Work of the literature library as a member of the argument library. The write names the fingerprint of
 * `links.json` the page read; when that file changed meanwhile nothing is written, the page reads again and the choice stays
 * open to be made again. A Work without a cite key cannot be a member (the key is the member's name); a Work with no
 * argument folder yet can, and is then listed with the reason it is not in `library.json`.
 */
export function AddMemberDialog({
  works,
  memberKeys,
  fingerprint,
  onClose,
  onWritten,
  onReload,
}: {
  works: readonly LibraryRef[];
  memberKeys: ReadonlySet<string>;
  /** `links.json`'s fingerprint as the page read it (null: no link list yet). */
  fingerprint: string | null;
  onClose: () => void;
  /** The member joined (the page reads again). */
  onWritten: (key: string) => void;
  onReload: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "warning" | "danger"; text: string } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return works.filter((w) => needle === "" || `${w.title} ${w.authors} ${w.cite} ${w.year}`.toLowerCase().includes(needle));
  }, [works, q]);

  const add = async (w: LibraryRef) => {
    if (busyId !== null) return;
    setBusyId(w.id);
    setMessage(null);
    const result = await addLibraryMember({ workId: w.id, expectedFingerprint: fingerprint });
    setBusyId(null);
    if (result.kind === "ok") return onWritten(w.cite);
    // nothing was written for these three; what the file holds now is read, and the person chooses again
    if (result.kind === "conflict") setMessage({ tone: "warning", text: t("argumentLibrary.add.conflict") });
    else if (result.kind === "unknown") setMessage({ tone: "warning", text: t("argumentLibrary.add.unknown") });
    else setMessage({ tone: "danger", text: t("argumentLibrary.add.refused", { detail: result.detail }) });
    await onReload();
  };

  return (
    <Dialog
      title={t("argumentLibrary.add.title")}
      description={t("argumentLibrary.add.description")}
      uiId="argument-library-add-dialog"
      closeLabel={t("common.close")}
      onClose={onClose}
      busy={busyId !== null}
      initialFocusRef={searchRef}
      width={520}
      footer={
        <ActionButton mode="text" label={t("common.close")} data-ui="close-argument-library-add" disabled={busyId !== null} onClick={onClose}>
          {t("common.close")}
        </ActionButton>
      }
    >
      <input ref={searchRef} className="ag-input" data-ui="argument-library-add-search" aria-label={t("argumentLibrary.add.search")} placeholder={t("argumentLibrary.add.search")} value={q} onChange={(e) => setQ(e.target.value)} />
      {message && (
        <InlineMessage tone={message.tone} uiId="argument-library-add-message">
          {message.text}
        </InlineMessage>
      )}
      <ul className="al-pick" data-ui="argument-library-add-list">
        {shown.map((w) => {
          const member = w.cite !== "" && memberKeys.has(w.cite);
          const noKey = w.cite === "";
          return (
            <li key={w.id} data-ui="argument-library-add-item" data-ui-key={w.id}>
              <div className="al-pick-body">
                <span className="al-pick-title">{w.title}</span>
                <span className="al-pick-meta mono">
                  {w.authors.split(/ (?:&|et) /)[0]?.replace(/,$/, "")} · {w.year}
                  {w.cite !== "" && ` · ${w.cite}`}
                </span>
              </div>
              {member ? (
                <span className="tag">{t("argumentLibrary.add.already")}</span>
              ) : noKey ? (
                <span className="tag">{t("argumentLibrary.add.noKey")}</span>
              ) : (
                <ActionButton mode="text" label={t("argumentLibrary.add.action")} tooltip={t("argumentLibrary.add.actionTooltip", { title: w.title })} data-ui="add-library-member" data-ui-key={w.id} busy={busyId === w.id} disabled={busyId !== null} onClick={() => void add(w)}>
                  {t("argumentLibrary.add.action")}
                </ActionButton>
              )}
            </li>
          );
        })}
        {shown.length === 0 && <li className="al-pick-empty">{t("argumentLibrary.add.none")}</li>}
      </ul>
    </Dialog>
  );
}

// ---- remove a member ---------------------------------------------------------------------------------------- //

type Impact = Extract<ArgumentLibraryRemoval, { ok: true }>["impact"];

type Loaded =
  | { state: "loading" }
  | { state: "ready"; impact: Impact }
  /** The numbers could not be read: the removal is not offered on numbers nobody has seen. */
  | { state: "failed"; why: "unreachable" | "refused" | "unreadable" | "answer"; detail: string };

/** The same sentences the Copilot's confirmation card says, so every entrance tells a removal in the same words. */
export function removalLines(impact: Impact, t: (key: string, o?: Record<string, unknown>) => string): { scope: string; references: string; work: string } {
  const { known, unknown } = impact.references;
  const files = t("copilot.confirmation.libraryMemberFiles", { count: unknown });
  return {
    work: impact.work ? t("copilot.confirmation.libraryMemberWork", { title: impact.work.title || impact.work.id }) : impact.workUnreadable ? t("copilot.confirmation.libraryMemberWorkUnknown") : t("argumentLibrary.remove.workNone"),
    scope: t("copilot.confirmation.libraryMemberScope", { links: t("copilot.confirmation.libraryMemberLinks", { count: impact.links }), notes: t("copilot.confirmation.libraryMemberNotes", { count: impact.notes }) }),
    references:
      unknown === 0
        ? known === 0
          ? t("argumentLibrary.remove.referencesNone")
          : t("copilot.confirmation.libraryMemberReferences", { count: known })
        : known === 0
          ? t("copilot.confirmation.libraryMemberReferencesUnknownOnly", { files })
          : t("copilot.confirmation.libraryMemberReferencesUnknown", { count: known, files }),
  };
}

/**
 * The page's own confirmation of a removal. The numbers are read when the dialog opens (links, Audit Notes, and how many
 * references of proposals and Papers will stop resolving; a count that cannot be read is "at least" or "not known", never
 * 0). Pressing the button sends the digest of the numbers shown: the server counts again, and if anything differs nothing
 * is removed (`expired`), the dialog shows the new numbers and asks again.
 */
export function RemoveMemberDialog({
  memberKey,
  label,
  fingerprint,
  onClose,
  onRemoved,
  onReload,
}: {
  memberKey: string;
  label: string;
  fingerprint: string;
  onClose: () => void;
  onRemoved: () => void;
  onReload: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "warning" | "danger"; text: string } | null>(null);
  const [previous, setPrevious] = useState<string[] | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const load = async (signal?: AbortSignal): Promise<Impact | null> => {
    const r: LibraryRead<ArgumentLibraryRemoval> = await fetchRemoval(memberKey, fingerprint, signal);
    if (!r.ok) {
      setLoaded({ state: "failed", why: r.kind, detail: r.detail });
      return null;
    }
    if (!r.data.ok) {
      setLoaded({ state: "failed", why: "answer", detail: r.data.detail });
      return null;
    }
    setLoaded({ state: "ready", impact: r.data.impact });
    return r.data.impact;
  };

  useEffect(() => {
    const controller = new AbortController();
    setLoaded({ state: "loading" });
    load(controller.signal).catch(() => undefined);
    return () => controller.abort();
    // one read per opened dialog (and per fingerprint it is asked on)
  }, [memberKey, fingerprint]);

  const confirm = async () => {
    if (busy || loaded.state !== "ready") return;
    const shown = loaded.impact;
    setBusy(true);
    setNote(null);
    const result = await removeLibraryMember(memberKey, { expectedFingerprint: shown.fingerprint, digest: shown.digest, workUnreadable: shown.workUnreadable });
    if (result.kind === "ok") {
      setBusy(false);
      onRemoved();
      return;
    }
    if (result.kind === "expired" || result.kind === "conflict") {
      // what the dialog showed is not what is on disk: nothing was removed; the numbers are read again and shown, and the
      // person decides again on those
      const before = removalLines(shown, t as never);
      const fresh = await load();
      setBusy(false);
      await onReload();
      if (fresh) {
        const after = removalLines(fresh, t as never);
        setPrevious([before.scope, before.references]);
        setNote({ tone: "warning", text: t(after.scope === before.scope && after.references === before.references ? "argumentLibrary.remove.changedSame" : "argumentLibrary.remove.changed") });
      } else setNote({ tone: "warning", text: t("argumentLibrary.remove.changedUnreadable") });
      return;
    }
    setBusy(false);
    if (result.kind === "unknown") {
      setNote({ tone: "warning", text: t("argumentLibrary.remove.unknown") });
      await onReload();
    } else setNote({ tone: "danger", text: t("argumentLibrary.remove.refused", { detail: result.detail }) });
  };

  const lines = loaded.state === "ready" ? removalLines(loaded.impact, t as never) : null;
  return (
    <Dialog
      title={t("argumentLibrary.remove.title", { label })}
      uiId="argument-library-remove-dialog"
      closeLabel={t("common.close")}
      onClose={onClose}
      busy={busy}
      initialFocusRef={cancelRef}
      width={500}
      footer={
        <>
          <ActionButton ref={cancelRef} mode="text" label={t("common.cancel")} data-ui="cancel-remove-library-member" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </ActionButton>
          <ActionButton mode="text" appearance="primary" tone="danger" label={t("argumentLibrary.remove.confirm")} data-ui="confirm-remove-library-member" busy={busy} disabled={loaded.state !== "ready"} onClick={() => void confirm()}>
            {t("argumentLibrary.remove.confirm")}
          </ActionButton>
        </>
      }
    >
      <div data-ui="argument-library-remove-body">
        {loaded.state === "loading" && <p role="status">{t("argumentLibrary.remove.loading")}</p>}
        {loaded.state === "failed" && (
          <InlineMessage tone="danger" uiId="argument-library-remove-failed">
            {t("argumentLibrary.remove.failed", { detail: loaded.detail })}
          </InlineMessage>
        )}
        {note && (
          <InlineMessage tone={note.tone} uiId="argument-library-remove-note">
            {note.text}
          </InlineMessage>
        )}
        {lines && (
          <>
            <p data-ui="argument-library-remove-work">{lines.work}</p>
            <p data-ui="argument-library-remove-scope">{lines.scope}</p>
            <p role="status" data-ui="argument-library-remove-references">
              {lines.references}
            </p>
            {previous && (
              <p className="ag-hint" data-ui="argument-library-remove-before">
                {t("argumentLibrary.remove.before", { scope: previous[0], references: previous[1] })}
              </p>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

// ---- a file of shorts/ or writing/ -------------------------------------------------------------------------- //

/** A Short or a calibration product, opened as text (a Markdown file is rendered, anything else is shown as it is). */
export function FileDialog({ name, onClose }: { name: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [file, setFile] = useState<LibraryFile | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setFile(null);
    fetchLibraryFile(name, controller.signal).then(setFile, () => undefined);
    return () => controller.abort();
  }, [name]);
  return (
    <Dialog
      title={name.split("/").pop() ?? name}
      description={<span className="mono">{name}</span>}
      uiId="argument-library-file-dialog"
      closeLabel={t("common.close")}
      onClose={onClose}
      width={600}
      footer={
        <ActionButton mode="text" label={t("common.close")} data-ui="close-argument-library-file" onClick={onClose}>
          {t("common.close")}
        </ActionButton>
      }
    >
      {file === null && <p role="status">{t("argumentLibrary.file.loading")}</p>}
      {file && !file.ok && (
        <InlineMessage tone="danger" uiId="argument-library-file-failed">
          {file.reason === "not_found" ? t("argumentLibrary.file.reason.not_found") : file.reason === "too_large" ? t("argumentLibrary.file.reason.too_large") : file.reason === "not_allowed" ? t("argumentLibrary.file.reason.not_allowed") : file.reason === "unreachable" ? t("argumentLibrary.file.reason.unreachable") : t("argumentLibrary.file.reason.other")}
        </InlineMessage>
      )}
      {file?.ok && name.endsWith(".md") && <div className="plan-md-body ag-md al-file-md" data-ui="argument-library-file-text" dangerouslySetInnerHTML={{ __html: mdWithMath(file.text, { safe: true }) }} />}
      {file?.ok && !name.endsWith(".md") && (
        <pre className="al-file-pre mono" data-ui="argument-library-file-text">
          {file.text}
        </pre>
      )}
    </Dialog>
  );
}
