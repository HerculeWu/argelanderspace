import {
  type ArgumentLibraryGraphResult,
  ArgumentLibraryGraphResultSchema,
  type ArgumentLibraryReadResult,
  ArgumentLibraryReadResultSchema,
  type ArgumentLibraryRemoval,
  ArgumentLibraryRemovalSchema,
} from "@argelanderspace/contracts";
import { apiRequest, HttpError } from "./request";

/**
 * The Library page's argument-library mode talks to the server here (sci-skills-alignment ticket 09). Reads keep how they
 * failed: `unreachable` (no server), `refused` (the server answered with a refusal; `detail` is its word) or `unreadable`
 * (an answer this build cannot read). A write names the fingerprint of `links.json` the page read; every way a write can end
 * is its own outcome, and `unknown` (no answer at all) is never taken for "not written".
 */
export type LibraryRead<T> =
  | { ok: true; data: T }
  | { ok: false; kind: "unreachable" | "refused" | "unreadable"; detail: string; status: number };

type Parser<T> = { safeParse(value: unknown): { success: true; data: T } | { success: false } };

async function read<T>(path: string, schema: Parser<T>, signal?: AbortSignal): Promise<LibraryRead<T>> {
  try {
    const body = await apiRequest<unknown>(path, { cache: "no-store" }, signal ? { signal } : {});
    const parsed = schema.safeParse(body);
    return parsed.success
      ? { ok: true, data: parsed.data }
      : { ok: false, kind: "unreadable", detail: "the answer is not in the expected shape", status: 200 };
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "AbortError") throw error;
    if (error instanceof HttpError) {
      // a refusal that carries the contract's body is read as the answer
      const parsed = schema.safeParse(error.body);
      if (parsed.success) return { ok: true, data: parsed.data };
      const detail = (error.body as { detail?: unknown } | null)?.detail;
      return {
        ok: false,
        kind: error.status === 0 ? "unreachable" : "refused",
        detail: typeof detail === "string" ? detail : error.code,
        status: error.status,
      };
    }
    return { ok: false, kind: "unreachable", detail: String(error), status: 0 };
  }
}

/** `GET /api/argument-library`: members, links, Audit Notes, how `library.json` stands, the fingerprint of `links.json`. */
export const fetchLibraryRead = (signal?: AbortSignal): Promise<LibraryRead<ArgumentLibraryReadResult>> =>
  read("/api/argument-library", ArgumentLibraryReadResultSchema, signal);

/** `GET /api/argument-library/graph`: the cards and edges of `library.json`. */
export const fetchLibraryGraph = (signal?: AbortSignal): Promise<LibraryRead<ArgumentLibraryGraphResult>> =>
  read("/api/argument-library/graph", ArgumentLibraryGraphResultSchema, signal);

/** `GET /api/argument-library/removal`: the numbers a removal dialog shows, read now. */
export const fetchRemoval = (
  key: string,
  fingerprint: string,
  signal?: AbortSignal
): Promise<LibraryRead<ArgumentLibraryRemoval>> =>
  read(
    `/api/argument-library/removal?key=${encodeURIComponent(key)}&fingerprint=${encodeURIComponent(fingerprint)}`,
    ArgumentLibraryRemovalSchema,
    signal
  );

/** What a write can end as. `conflict` and `expired` wrote nothing; the page reads again and keeps what the user had. */
export type LibraryWrite =
  | { kind: "ok"; status: "ok" | "noop"; fingerprint: string; body: Record<string, unknown> }
  /** 409 `conflict`: `links.json` is not what the page read; `fingerprint` is what it is now. */
  | { kind: "conflict"; fingerprint: string | null }
  /** 409 `expired`: what a removal dialog showed no longer holds. Nothing was removed. */
  | { kind: "expired"; detail: string }
  /** The server refused (not found, invalid, unusable file, no bundled scripts): nothing was written. */
  | { kind: "refused"; status: number; detail: string }
  /** The server did not answer: the write may or may not have happened. */
  | { kind: "unknown" };

async function write(method: "POST" | "DELETE", path: string, json: unknown): Promise<LibraryWrite> {
  try {
    const body = await apiRequest<Record<string, unknown>>(path, { method, ...(json === undefined ? {} : { json }) });
    if (body?.ok === true)
      return {
        kind: "ok",
        status: body.status === "noop" ? "noop" : "ok",
        fingerprint: typeof body.fingerprint === "string" ? body.fingerprint : "",
        body,
      };
    return { kind: "refused", status: 200, detail: typeof body?.detail === "string" ? body.detail : "refused" };
  } catch (error) {
    if (error instanceof HttpError) {
      if (error.status === 0) return { kind: "unknown" };
      const body = (error.body ?? {}) as { status?: unknown; detail?: unknown; fingerprint?: unknown };
      const detail = typeof body.detail === "string" ? body.detail : error.code;
      if (error.status === 409 && body.status === "conflict")
        return { kind: "conflict", fingerprint: typeof body.fingerprint === "string" ? body.fingerprint : null };
      if (error.status === 409 && body.status === "expired") return { kind: "expired", detail };
      return { kind: "refused", status: error.status, detail };
    }
    return { kind: "unknown" };
  }
}

export const addLibraryMember = (p: { workId: string; label?: string; year?: number; expectedFingerprint: string | null }) =>
  write("POST", "/api/argument-library/members", p);

export const removeLibraryMember = (key: string, p: { expectedFingerprint: string; digest: string; workUnreadable: boolean }) =>
  write("DELETE", `/api/argument-library/members/${encodeURIComponent(key)}`, p);

export const rebuildLibrary = () => write("POST", "/api/argument-library/rebuild", undefined);

/** One file of `shorts/` or `writing/` as text, or why it is not given (the server's category, never "empty"). */
export type LibraryFile = { ok: true; name: string; text: string } | { ok: false; reason: string; detail: string };

/** The server's refusal (the research page's file read) as one of the page's words. */
function fileReason(status: string, problem: unknown): string {
  if (status === "problem") return problem === "too_large" ? "too_large" : problem === "unreadable" ? "unreadable" : "not_allowed";
  if (status === "binary") return "not_text";
  if (status === "multiple_links") return "hard_linked";
  if (status === "outside_project") return "not_allowed";
  return status;
}

export async function fetchLibraryFile(name: string, signal?: AbortSignal): Promise<LibraryFile> {
  const shape = (body: unknown): LibraryFile | null => {
    const b = body as { ok?: unknown; status?: unknown; detail?: unknown; text?: unknown; name?: unknown; problem?: { kind?: unknown } } | null;
    if (b?.ok === true && typeof b.text === "string") return { ok: true, name: typeof b.name === "string" ? b.name : name, text: b.text };
    if (b?.ok === false && typeof b.status === "string") return { ok: false, reason: fileReason(b.status, b.problem?.kind), detail: typeof b.detail === "string" ? b.detail : "" };
    return null;
  };
  try {
    const body = await apiRequest<unknown>(`/api/argument-library/file?name=${encodeURIComponent(name)}`, { cache: "no-store" }, signal ? { signal } : {});
    return shape(body) ?? { ok: false, reason: "unreadable", detail: "the answer is not in the expected shape" };
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "AbortError") throw error;
    if (error instanceof HttpError) {
      if (error.status === 0) return { ok: false, reason: "unreachable", detail: error.code };
      return shape(error.body) ?? { ok: false, reason: "refused", detail: error.code };
    }
    return { ok: false, reason: "unreachable", detail: String(error) };
  }
}
