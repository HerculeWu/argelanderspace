import {
  ARGUMENT_FOLDER_UNREADABLE_PREFIX,
  ARGUMENT_GRAPH_UNREADABLE_PREFIX,
  type ArgumentImpact,
  ArgumentImpactSchema,
  type ArgumentFolderRead,
  ArgumentFolderReadSchema,
  type ArgumentGraph,
  ArgumentGraphSchema,
  type DocIr,
  type SharedArgumentFile,
  type SharedArgumentProblem,
} from "@argelanderspace/contracts";
import { apiRequest, HttpError } from "./request";

/**
 * The Work's argument file in the shared schema (ADR 0017, ticket 06). Every way a read can end is its own outcome: an
 * unreadable file is never an empty graph, and a Work with no file is `ok` with `file: null`.
 */
export type ArgumentFileLoad =
  | { kind: "ok"; read: ArgumentFolderRead }
  /** The Work is not in the library (404). */
  | { kind: "not-found" }
  /** The Work cannot have an argument folder: no cite key yet, a key that cannot name a folder, or a name clash (409). */
  | { kind: "unusable" }
  /** The file exists but cannot be read or is of a version this build does not know (500 with the fixed wording). */
  | { kind: "corrupt" }
  /** Anything else: no answer, another server failure, an answer that does not have the shape. */
  | { kind: "error"; unreachable: boolean };

/** `GET /api/works/:workId/argument`; the Work id is URL-encoded (it holds `:` and `/`). */
export async function fetchArgumentFile(workId: string, signal?: AbortSignal): Promise<ArgumentFileLoad> {
  try {
    const body = await apiRequest<unknown>(`/api/works/${encodeURIComponent(workId)}/argument`, {}, { signal });
    const parsed = ArgumentFolderReadSchema.safeParse(body);
    return parsed.success ? { kind: "ok", read: parsed.data } : { kind: "error", unreachable: false };
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "AbortError") throw error;
    if (error instanceof HttpError) {
      if (error.status === 404) return { kind: "not-found" };
      if (error.status === 409) return { kind: "unusable" };
      const detail = (error.body as { detail?: unknown } | null)?.detail;
      if (error.status === 500 && typeof detail === "string" && detail.startsWith(ARGUMENT_FOLDER_UNREADABLE_PREFIX)) return { kind: "corrupt" };
      return { kind: "error", unreachable: error.status === 0 };
    }
    return { kind: "error", unreachable: false };
  }
}

/** What writing the Work's argument file can end as. The server never overwrites on anything but `ok`. */
export type ArgumentFileWrite =
  | { kind: "ok"; fingerprint: string; changed: boolean; reading?: "rewritten" | "untouched" | "unusable"; readingFingerprint?: string | null }
  /** 409 `fingerprint mismatch`: the file is not what the page read; `fingerprint` is what it is now (null: gone). */
  /** 409. `uncertain`: the server undid a two-file write and could not confirm what `argument.json` holds now; the page reads again at once and treats every write queued before it as a conflict. */
  | { kind: "conflict"; fingerprint: string | null; uncertain?: true }
  /** 400: the schema refused the file (`problems`, the validator's own words) or `paper.id` is not the Work's cite key. */
  | { kind: "invalid"; problems: SharedArgumentProblem[]; more: number; detail: string }
  | { kind: "not-found" }
  | { kind: "unusable" }
  | { kind: "corrupt" }
  /** 500 `rolled_back`: the second file could not be written and the first was undone: both files are as they were (the draft stays; try again). */
  | { kind: "rolled-back"; fingerprint: string | null; readingFingerprint: string | null }
  /** 500 `partial`: `argument.json` holds the new ids, `reading.json` could not be updated and still names the old ones; these are the two files' fingerprints now. */
  | { kind: "partial"; fingerprint: string | null; readingFingerprint: string | null }
  | { kind: "error"; unreachable: boolean };

/**
 * `PUT /api/works/:workId/argument`: the whole file, naming the fingerprint of the file the page read (`null`: there was
 * none). The only way the page writes (see `argument/commit.ts`).
 */
export async function putArgumentFile(
  workId: string,
  argument: SharedArgumentFile,
  expectedFingerprint: string | null,
  /** Cards this file gives a new id: the Work's own reading.json follows them in the same step, on its own fingerprint. */
  rename?: { renames: { from: string; to: string }[]; expectedReadingFingerprint: string | null }
): Promise<ArgumentFileWrite> {
  try {
    const body = await apiRequest<{ fingerprint?: unknown; changed?: unknown; reading?: unknown; reading_fingerprint?: unknown }>(`/api/works/${encodeURIComponent(workId)}/argument`, {
      method: "PUT",
      json: { argument, expected_fingerprint: expectedFingerprint, ...(rename && rename.renames.length > 0 ? { renames: rename.renames, expected_reading_fingerprint: rename.expectedReadingFingerprint } : {}) },
    });
    if (typeof body?.fingerprint !== "string") return { kind: "error", unreachable: false };
    return {
      kind: "ok",
      fingerprint: body.fingerprint,
      changed: body.changed !== false,
      ...(body.reading === "rewritten" || body.reading === "untouched" || body.reading === "unusable" ? { reading: body.reading } : {}),
      ...(typeof body.reading_fingerprint === "string" || body.reading_fingerprint === null ? { readingFingerprint: body.reading_fingerprint } : {}),
    };
  } catch (error) {
    if (error instanceof HttpError) {
      const b = (error.body ?? {}) as { detail?: unknown; fingerprint?: unknown; problems?: unknown; more?: unknown; rolled_back?: unknown; partial?: unknown; reading_fingerprint?: unknown };
      if (error.status === 404) return { kind: "not-found" };
      if (error.status === 409 && b.detail === "fingerprint mismatch")
        return { kind: "conflict", fingerprint: typeof b.fingerprint === "string" ? b.fingerprint : null, ...((b as { uncertain?: unknown }).uncertain === true ? { uncertain: true as const } : {}) };
      if (error.status === 409) return { kind: "unusable" };
      if (error.status === 400)
        return { kind: "invalid", problems: Array.isArray(b.problems) ? (b.problems as SharedArgumentProblem[]) : [], more: typeof b.more === "number" ? b.more : 0, detail: typeof b.detail === "string" ? b.detail : "" };
      if (error.status === 500 && (b.rolled_back === true || b.partial === true)) {
        const fp = typeof b.fingerprint === "string" ? b.fingerprint : null;
        const rfp = typeof b.reading_fingerprint === "string" ? b.reading_fingerprint : null;
        return b.partial === true ? { kind: "partial", fingerprint: fp, readingFingerprint: rfp } : { kind: "rolled-back", fingerprint: fp, readingFingerprint: rfp };
      }
      if (error.status === 500 && typeof b.detail === "string" && b.detail.startsWith(ARGUMENT_FOLDER_UNREADABLE_PREFIX)) return { kind: "corrupt" };
      return { kind: "error", unreachable: error.status === 0 };
    }
    return { kind: "error", unreachable: false };
  }
}

/** The old-format graph of a Work, read only (`GET /api/works/:workId/argument/legacy`); `null`: the Work never had one. */
export type LegacyGraphLoad =
  | { kind: "ok"; graph: ArgumentGraph | null }
  | { kind: "not-found" }
  /** The old file exists but cannot be read or is of a version this build does not know (500 with the fixed wording): not "no graph". */
  | { kind: "corrupt" }
  /** No answer, another server failure, an answer that does not have the shape. */
  | { kind: "error"; unreachable: boolean };
export async function fetchLegacyGraph(workId: string, signal?: AbortSignal): Promise<LegacyGraphLoad> {
  try {
    const body = await apiRequest<{ legacy?: unknown }>(`/api/works/${encodeURIComponent(workId)}/argument/legacy`, {}, { signal });
    if (body?.legacy === null) return { kind: "ok", graph: null };
    const parsed = ArgumentGraphSchema.safeParse(body?.legacy);
    return parsed.success ? { kind: "ok", graph: parsed.data } : { kind: "error", unreachable: false };
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "AbortError") throw error;
    if (error instanceof HttpError) {
      if (error.status === 404) return { kind: "not-found" };
      const detail = (error.body as { detail?: unknown } | null)?.detail;
      if (error.status === 500 && typeof detail === "string" && detail.startsWith(ARGUMENT_GRAPH_UNREADABLE_PREFIX)) return { kind: "corrupt" };
      return { kind: "error", unreachable: error.status === 0 };
    }
    return { kind: "error", unreachable: false };
  }
}

/** One line of the check: from the bundled `library check` (`library_check`) or the workbench's own rules (`workbench`). */
export interface ArgumentFinding {
  severity: "error" | "warning";
  source: "library_check" | "workbench" | "paper_fault";
  message: string;
  /** The cards the message names (that exist in the file). */
  cards: string[];
}
/** Whether the check reached the graph rules (cycles, Ends, paths): only `ran` says it did. */
export type GraphRules = "ran" | "partial" | "not_run";
export interface ArgumentCheck {
  findings: ArgumentFinding[];
  graphRules: GraphRules;
  /** The fingerprint of the file the check ran on (`"none"` for a Work without a file). */
  fingerprint: string | null;
  /** The server's own words on what ran and what did not (a timeout, an interruption, no runner, a stop at an earlier finding). */
  note: string | null;
  at: number;
}
/** Why a check did not come back: no answer (`unreachable`), the server's refusal or failure (`server`, with its own `note`). */
export type ArgumentCheckLoad = { kind: "ok"; check: ArgumentCheck } | { kind: "error"; reason: "unreachable" | "server"; note: string | null };

/** `GET /api/works/:workId/argument/check`: computed now, never stored. */
export async function fetchArgumentCheck(workId: string, signal?: AbortSignal): Promise<ArgumentCheckLoad> {
  try {
    const body = await apiRequest<{ findings?: unknown; graphRules?: unknown; fingerprint?: unknown; note?: unknown }>(`/api/works/${encodeURIComponent(workId)}/argument/check`, {}, { signal });
    if (!Array.isArray(body?.findings) || (body.graphRules !== "ran" && body.graphRules !== "partial" && body.graphRules !== "not_run")) return { kind: "error", reason: "server", note: null };
    const findings: ArgumentFinding[] = [];
    for (const f of body.findings as Record<string, unknown>[]) {
      if (typeof f?.message !== "string") continue;
      findings.push({
        severity: f.severity === "warning" ? "warning" : "error",
        source: f.source === "workbench" ? "workbench" : "library_check",
        message: f.message,
        cards: Array.isArray(f.cards) ? f.cards.filter((c): c is string => typeof c === "string") : [],
      });
    }
    return { kind: "ok", check: { findings, graphRules: body.graphRules, fingerprint: typeof body.fingerprint === "string" ? body.fingerprint : null, note: typeof body.note === "string" ? body.note : null, at: Date.now() } };
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "AbortError") throw error;
    if (error instanceof HttpError) {
      const b = (error.body ?? {}) as { note?: unknown; detail?: unknown };
      const said = typeof b.note === "string" ? b.note : typeof b.detail === "string" ? b.detail : null;
      return { kind: "error", reason: error.status === 0 ? "unreachable" : "server", note: said };
    }
    return { kind: "error", reason: "unreachable", note: null };
  }
}

/** What saving a draft that removes or renames cards would leave dangling (`POST .../argument/impact`, the ids in the body: a clear names every card). */
export type ArgumentImpactLoad = { kind: "ok"; impact: ArgumentImpact } | { kind: "error"; unreachable: boolean };
export async function fetchArgumentImpact(workId: string, ask: { gone: readonly string[]; renamed: readonly string[] }, signal?: AbortSignal): Promise<ArgumentImpactLoad> {
  try {
    const body = await apiRequest<unknown>(`/api/works/${encodeURIComponent(workId)}/argument/impact`, { method: "POST", json: { gone: ask.gone, renamed: ask.renamed } }, { signal });
    const parsed = ArgumentImpactSchema.safeParse(body);
    return parsed.success ? { kind: "ok", impact: parsed.data } : { kind: "error", unreachable: false };
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "AbortError") throw error;
    return { kind: "error", unreachable: error instanceof HttpError && error.status === 0 };
  }
}

/** What clearing the Work's graph (`DELETE .../argument`) can end as. Nothing is removed on anything but `ok`. */
export type ArgumentFileClear =
  | { kind: "ok" }
  | { kind: "conflict"; fingerprint: string | null }
  /** 400: the stored file names another paper than the Work's cite key; fix it by hand first. */
  | { kind: "refused"; detail: string }
  | { kind: "not-found" }
  | { kind: "unusable" }
  | { kind: "corrupt" }
  | { kind: "error"; unreachable: boolean };
export async function clearArgumentFile(workId: string, expectedFingerprint: string): Promise<ArgumentFileClear> {
  try {
    await apiRequest<unknown>(`/api/works/${encodeURIComponent(workId)}/argument?expected_fingerprint=${encodeURIComponent(expectedFingerprint)}`, { method: "DELETE" });
    return { kind: "ok" };
  } catch (error) {
    if (error instanceof HttpError) {
      const b = (error.body ?? {}) as { detail?: unknown; fingerprint?: unknown };
      if (error.status === 404) return { kind: "not-found" };
      if (error.status === 409 && b.detail === "fingerprint mismatch") return { kind: "conflict", fingerprint: typeof b.fingerprint === "string" ? b.fingerprint : null };
      if (error.status === 409) return { kind: "unusable" };
      if (error.status === 400) return { kind: "refused", detail: typeof b.detail === "string" ? b.detail : "" };
      if (error.status === 500 && typeof b.detail === "string" && b.detail.startsWith(ARGUMENT_FOLDER_UNREADABLE_PREFIX)) return { kind: "corrupt" };
      return { kind: "error", unreachable: error.status === 0 };
    }
    return { kind: "error", unreachable: false };
  }
}

/** A Doc's IR for resolving Source strings (`resolveArgumentSource`); null when it cannot be read or is not a shared-IR Doc (a PDF Doc has none). */
export async function fetchDocIr(docId: string, signal?: AbortSignal): Promise<DocIr | null> {
  try {
    const ir = await apiRequest<{ sections?: unknown }>(`/api/paper/${encodeURIComponent(docId)}/ir`, {}, { signal });
    return Array.isArray(ir?.sections) ? (ir as unknown as DocIr) : null;
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "AbortError") throw error;
    return null;
  }
}

/** Where the page loads a figure's image from (the server serves only `figures/<name>` of this Work's folder). */
export const argumentFigureUrl = (workId: string, file: string): string => `/api/works/${encodeURIComponent(workId)}/argument/figure?file=${encodeURIComponent(file)}`;
