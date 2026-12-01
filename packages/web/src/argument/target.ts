/**
 * What the argument page reads and writes (sci-skills-alignment ticket 14): the one page of ticket 06 serves a Work's graph
 * and a Paper's. A target answers, for ONE graph, where it is and how it is read, written, checked and told about: the
 * file with its content fingerprint, the whole-file write that names the fingerprint it read, the check, how many references
 * a change would break, the removal of the file, and the moment the server says it changed. The page, its queue of writes, its
 * drafts and its conflict handling know nothing else about where the graph lives.
 *
 * `workTarget` is a Work (the data directory's argument folder, `reading.json` beside the graph, an old-format graph to show
 * when there is no file); `paperTarget` (`paper-target.ts`) is a Paper of the Project (`papers/<name>/argument.json`: no
 * `reading.json`, no old format, the checks `paper-argument`'s, the references are Versions' outlines). Every answer has the
 * shapes `api/argument.ts` defines, so the page's outcomes (conflict, invalid, unusable, ...) are one set.
 */
import {
  type ArgumentCheckLoad,
  type ArgumentFileClear,
  type ArgumentFileLoad,
  type ArgumentFileWrite,
  type ArgumentImpactLoad,
  clearArgumentFile,
  fetchArgumentCheck,
  fetchArgumentFile,
  fetchArgumentImpact,
  putArgumentFile,
} from "../api/argument";
import { onArgumentChanged } from "../api/ws";
import type { SharedArgumentFile } from "@argelanderspace/contracts";
import type { ParseKeys } from "i18next";

/**
 * The i18n keys a target gives where the page's default wording is about a Work (absent: the default). The page asks the target
 * for the wording; it never asks which kind of target it has.
 */
export interface ArgumentTargetTexts {
  /** The Clear dialog's scope sentence (`{{cards}}`, `{{figures}}`, `{{edges}}`): what is deleted and what stays. */
  readonly clearScope?: ParseKeys;
  /** The empty state when there is no graph yet. */
  readonly emptyTitle?: ParseKeys;
  readonly emptyHint?: ParseKeys;
  /** A figure card that names an image file this page cannot show (`{{file}}`). */
  readonly figureNoImage?: ParseKeys;
  /** What the confirmation dialog says when the question "what would this leave dangling" got no answer (the request failed). */
  readonly impactFailed?: ParseKeys;
}

export interface ArgumentTarget {
  readonly kind: "work" | "paper";
  /** Wording that differs from a Work's (absent: the page's own). */
  readonly texts?: ArgumentTargetTexts;
  /** The Work's id, or the Paper's folder name. */
  readonly id: string;
  /** Whether a `reading.json` sits beside the graph (a Work: yes; a Paper: no). A kind change renames cards in it only then. */
  readonly hasReading: boolean;
  /** Whether an old-format graph may be shown when there is no file (a Work only). */
  readonly hasLegacy: boolean;
  readFile(signal?: AbortSignal): Promise<ArgumentFileLoad>;
  /** The whole file, naming the fingerprint of the one the page read (`null`: there was none). */
  writeFile(argument: SharedArgumentFile, expectedFingerprint: string | null, rename?: { renames: { from: string; to: string }[]; expectedReadingFingerprint: string | null }): Promise<ArgumentFileWrite>;
  check(signal?: AbortSignal): Promise<ArgumentCheckLoad>;
  /** What a change that removes or renames these cards would break. */
  impact(ask: { gone: readonly string[]; renamed: readonly string[] }, signal?: AbortSignal): Promise<ArgumentImpactLoad>;
  clearFile(expectedFingerprint: string): Promise<ArgumentFileClear>;
  /** `handler` runs when the server says this graph's files changed; `onResync` when a change may have been missed (a reconnect). */
  onChanged(handler: () => void, onResync: () => void): () => void;
}

/** A Work: the very functions the page called before there was a target. */
export function workTarget(workId: string): ArgumentTarget {
  return {
    kind: "work",
    id: workId,
    hasReading: true,
    hasLegacy: true,
    readFile: (signal) => fetchArgumentFile(workId, signal),
    writeFile: (argument, expected, rename) => putArgumentFile(workId, argument, expected, rename),
    check: (signal) => fetchArgumentCheck(workId, signal),
    impact: (ask, signal) => fetchArgumentImpact(workId, ask, signal),
    clearFile: (expected) => clearArgumentFile(workId, expected),
    onChanged: (handler, onResync) =>
      onArgumentChanged((msg) => {
        if (msg.work_id === workId || msg.work_id === null) handler();
      }, onResync),
  };
}
