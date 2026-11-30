/**
 * Every write the argument page makes goes through here (ticket 06): one serial queue over the commit path (`commit.ts`).
 * Each queued write applies its pure edit to the newest file the page holds (the server's answer to the write before it is
 * adopted at once), so two quick edits never race on a stale fingerprint, and a 409 is reported, never overwritten: the
 * page reads the latest file again and tells the person the change was not written.
 */
import { type ArgumentFolderRead, type CardEditResult, renameInReading } from "@argelanderspace/contracts";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ArgumentFileClear } from "../api/argument";
import { type ArgumentTarget, workTarget } from "./target";
import { type CommitOutcome, type StaleEdit, commitArgumentEdit } from "./commit";
import { rejectionMessages, serverInvalidText } from "./editText";

export interface ArgumentNotice {
  id: number;
  tone: "info" | "warning" | "danger";
  text: string;
  /** One button on the notice (Undo). */
  action?: { label: string; busyLabel?: string; run: () => void };
  /** Milliseconds until it goes away by itself; 0 stays until dismissed. */
  ttl: number;
}

export function useArgumentWrites({ workId, read, adopt, refresh, target: given }: { workId: string; read: ArgumentFolderRead | null; adopt: (read: ArgumentFolderRead) => void; refresh: () => void; target?: ArgumentTarget }) {
  const { t } = useTranslation();
  const target = useMemo(() => given ?? workTarget(workId), [given, workId]);
  // The newest read the page holds. It follows the `read` prop only when the prop changes (a layout effect, not the render
  // body): a render that still carries the previous read must not write it back over the answer to a write already taken.
  const latest = useRef<ArgumentFolderRead | null>(read);
  useLayoutEffect(() => {
    latest.current = read;
  }, [read]);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  // Bumped when the server could not say what the file holds (an undo it could not confirm): every write queued before that
  // is a conflict, whatever fingerprint it would have carried.
  const epoch = useRef(0);
  const [pending, setPending] = useState(0);
  const [notices, setNotices] = useState<ArgumentNotice[]>([]);
  const seq = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
    setNotices((list) => list.filter((n) => n.id !== id));
  }, []);
  const notify = useCallback(
    (tone: ArgumentNotice["tone"], text: string, extra: Partial<Pick<ArgumentNotice, "action" | "ttl">> = {}): number => {
      const id = ++seq.current;
      const ttl = extra.ttl ?? (tone === "info" ? 5000 : 9000);
      setNotices((list) => [...list.filter((n) => n.text !== text), { id, tone, text, ...extra, ttl }]);
      if (ttl > 0) timers.current.set(id, setTimeout(() => dismiss(id), ttl));
      return id;
    },
    [dismiss]
  );
  useEffect(
    () => () => {
      for (const timer of timers.current.values()) clearTimeout(timer);
    },
    []
  );

  /**
   * Applies `edit` to the newest file and writes it. `base` overrides the file it is applied to (undo applies to the file its
   * delete produced, so a file that moved on in between is a conflict, not a silent overwrite).
   */
  const commit = useCallback(
    <T extends object>(edit: (file: ArgumentFolderRead["argument"]) => CardEditResult<T> | StaleEdit, base?: ArgumentFolderRead): Promise<CommitOutcome<T>> => {
      setPending((n) => n + 1);
      const askedAt = epoch.current;
      const run = queue.current.then(async (): Promise<CommitOutcome<T>> => {
        if (askedAt !== epoch.current) {
          refresh();
          return { kind: "conflict", fingerprint: latest.current?.fingerprint ?? null };
        }
        const from = base ?? latest.current;
        if (!from) return { kind: "error", unreachable: false };
        const outcome = await commitArgumentEdit(workId, { file: from.argument, fingerprint: from.fingerprint, readingFingerprint: from.reading_fingerprint ?? null }, edit, target);
        if (outcome.kind === "ok") {
          let next: ArgumentFolderRead = { ...from, argument: outcome.file, fingerprint: outcome.fingerprint };
          // the Work's own reading.json followed the renamed cards in the same write: the page's copy follows too (the broadcast reads it again)
          const renames = (outcome as { renames?: { from: string; to: string }[] }).renames ?? [];
          if (outcome.reading === "rewritten" && from.reading.state === "ok")
            next = { ...next, reading: { state: "ok", reading: renameInReading(from.reading.reading, new Map(renames.map((r) => [r.from, r.to]))) }, reading_fingerprint: outcome.readingFingerprint ?? null };
          latest.current = next;
          adopt(next);
        } else if (outcome.kind === "conflict" && outcome.uncertain) {
          // what argument.json holds is not known: the page takes the server's fresh read before anything queued runs
          epoch.current++;
          const load = await target.readFile();
          if (load.kind === "ok") {
            latest.current = load.read;
            adopt(load.read);
          } else refresh();
        } else if (outcome.kind === "conflict") refresh();
        else if (outcome.kind === "partial") {
          // argument.json holds the new ids and reading.json the old ones: the page shows exactly that (the server's fingerprints), then reads both again
          const next: ArgumentFolderRead = { ...from, argument: outcome.file, fingerprint: outcome.fingerprint, reading_fingerprint: outcome.readingFingerprint };
          latest.current = next;
          adopt(next);
          refresh();
        }
        return outcome;
      });
      queue.current = run.then(
        () => undefined,
        () => undefined
      );
      return run.finally(() => setPending((n) => n - 1));
    },
    [workId, target, adopt, refresh]
  );

  /** What a person is told when a write other than a form save did not go through (null: it did). */
  const failureText = useCallback(
    (outcome: CommitOutcome<object>): string | null => {
      switch (outcome.kind) {
        case "ok":
          return null;
        case "rejected":
          return rejectionMessages(t, outcome.rejection).join(" ");
        case "conflict":
          return t(outcome.uncertain ? "argument.edit.writeUncertain" : "argument.edit.writeConflict");
        case "invalid":
          return serverInvalidText(t, outcome.problems, outcome.more, outcome.detail).join(" ");
        case "not-found":
          return t("argument.edit.writeNotFound");
        case "unusable":
          return t("argument.edit.writeUnusable");
        case "corrupt":
          return t("argument.edit.writeCorrupt");
        case "rolled-back":
          return t("argument.edit.writeRolledBack");
        case "partial":
          return t("argument.edit.writePartial");
        case "error":
          return outcome.unreachable ? t("argument.edit.writeUnreachable") : t("argument.edit.writeError");
      }
    },
    [t]
  );

  /** Writes and, if it did not go through, tells the person why. */
  const perform = useCallback(
    async <T extends object>(edit: (file: ArgumentFolderRead["argument"]) => CardEditResult<T> | StaleEdit, base?: ArgumentFolderRead): Promise<CommitOutcome<T>> => {
      const outcome = await commit(edit, base);
      const failure = failureText(outcome);
      if (failure) notify(outcome.kind === "rejected" ? "warning" : "danger", failure);
      return outcome;
    },
    [commit, failureText, notify]
  );

  /**
   * Reads the file again for a person who asked for it (the conflict box's Reload); the answer becomes the current one. It
   * waits its turn in the write queue, so it never overtakes a write in flight (the answer to that write would then land
   * after it and put an older file back).
   */
  const reload = useCallback((): Promise<ArgumentFolderRead | null> => {
    const run = queue.current.then(async (): Promise<ArgumentFolderRead | null> => {
      const load = await target.readFile();
      if (load.kind !== "ok") {
        notify("danger", load.kind === "error" && load.unreachable ? t("argument.edit.writeUnreachable") : t("argument.edit.writeError"));
        return null;
      }
      latest.current = load.read;
      adopt(load.read);
      return load.read;
    });
    queue.current = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }, [target, adopt, notify, t]);

  /**
   * Clears the Work's graph (removes `argument.json`) on the fingerprint the page read, in its turn in the write queue. A
   * mismatch or any failure removes nothing and says so; on success the page holds a file-less read (reading.json and figures
   * stay as they are).
   */
  const clear = useCallback(
    (fingerprint: string): Promise<ArgumentFileClear> => {
      setPending((n) => n + 1);
      const run = queue.current.then(async (): Promise<ArgumentFileClear> => {
        const from = latest.current;
        if (!from) return { kind: "error", unreachable: false };
        const outcome = await target.clearFile(fingerprint);
        if (outcome.kind === "ok") {
          const next: ArgumentFolderRead = { ...from, argument: null, fingerprint: null };
          latest.current = next;
          adopt(next);
        } else {
          if (outcome.kind === "conflict") refresh();
          notify(
            "danger",
            outcome.kind === "conflict"
              ? t("argument.edit.clear.conflict")
              : outcome.kind === "refused"
                ? t("argument.edit.clear.refused")
                : outcome.kind === "not-found"
                  ? t("argument.edit.writeNotFound")
                  : outcome.kind === "unusable"
                    ? t("argument.edit.writeUnusable")
                    : outcome.kind === "corrupt"
                      ? t("argument.edit.writeCorrupt")
                      : outcome.unreachable
                        ? t("argument.edit.writeUnreachable")
                        : t("argument.edit.writeError")
          );
        }
        return outcome;
      });
      queue.current = run.then(
        () => undefined,
        () => undefined
      );
      return run.finally(() => setPending((n) => n - 1));
    },
    [target, adopt, refresh, notify, t]
  );

  return { commit, perform, reload, clear, failureText, notices, notify, dismiss, writing: pending > 0, latest };
}
