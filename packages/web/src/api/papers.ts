import {
  type PaperCheckResult,
  PaperCheckResultSchema,
  type PaperListResult,
  PaperListResultSchema,
  type PaperReadResult,
  PaperReadResultSchema,
  type SharedArgumentFile,
  type SharedArgumentProblem,
} from "@argelanderspace/contracts";
import { apiRequest, HttpError } from "./request";
import type { ResearchRead } from "./research";

/**
 * Reads and the one write of a Project's Papers (sci-skills-alignment ticket 14): the files under `papers/` are the
 * authority; nothing is cached, and the page asks again when `papers.changed` arrives. A failure keeps its kind
 * (`unreachable`, `refused`, `unreadable`), as the research reads do.
 */
type Parser<T> = { safeParse(value: unknown): { success: true; data: T } | { success: false } };

async function read<T>(path: string, schema: Parser<T>, signal?: AbortSignal): Promise<ResearchRead<T>> {
  try {
    const body = await apiRequest<unknown>(path, { cache: "no-store" }, signal ? { signal } : {});
    const parsed = schema.safeParse(body);
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, kind: "unreadable", detail: "the answer is not in the expected shape", status: 200 };
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "AbortError") throw error;
    if (error instanceof HttpError) {
      // a refusal that carries the contract's body (a missing Paper, a file that cannot be taken) is the answer
      const parsed = schema.safeParse(error.body);
      if (parsed.success) return { ok: true, data: parsed.data };
      const detail = (error.body as { detail?: unknown } | null)?.detail;
      return { ok: false, kind: error.status === 0 ? "unreachable" : "refused", detail: typeof detail === "string" ? detail : error.code, status: error.status };
    }
    return { ok: false, kind: "unreachable", detail: String(error), status: 0 };
  }
}

export const fetchPapers = (signal?: AbortSignal): Promise<ResearchRead<PaperListResult>> => read("/api/research/papers", PaperListResultSchema, signal);
export const fetchPaper = (name: string, signal?: AbortSignal): Promise<ResearchRead<PaperReadResult>> => read(`/api/research/papers/${encodeURIComponent(name)}`, PaperReadResultSchema, signal);
export const fetchPaperCheck = (name: string, signal?: AbortSignal): Promise<ResearchRead<PaperCheckResult>> => read(`/api/research/papers/${encodeURIComponent(name)}/check`, PaperCheckResultSchema, signal);

export type PaperWrite =
  | { kind: "ok"; fingerprint: string; unchanged: boolean }
  /** The file is not what the page read; `current` is what it holds now (null: it holds nothing usable). */
  | { kind: "conflict"; fingerprint: string | null; current: SharedArgumentFile | null }
  | { kind: "invalid"; detail: string; problems: SharedArgumentProblem[]; more: number }
  /** The folder or the file cannot be used and is never overwritten; `detail` is the server's word. */
  | { kind: "refused"; detail: string }
  | { kind: "error"; unreachable: boolean; detail: string };

/** `PUT /api/research/papers/:name/argument`: the graph, on the fingerprint the page read (`null`: it saw none). */
export async function putPaperArgument(name: string, value: SharedArgumentFile, expectedFingerprint: string | null): Promise<PaperWrite> {
  try {
    const body = await apiRequest<{ status: string; fingerprint: string }>(`/api/research/papers/${encodeURIComponent(name)}/argument`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value, expectedFingerprint }),
    });
    return { kind: "ok", fingerprint: body.fingerprint, unchanged: body.status === "unchanged" };
  } catch (error) {
    if (error instanceof HttpError) {
      const b = (error.body ?? {}) as { status?: string; detail?: string; fingerprint?: string | null; current?: SharedArgumentFile | null; problems?: SharedArgumentProblem[]; more?: number };
      if (error.status === 0) return { kind: "error", unreachable: true, detail: "" };
      if (b.status === "conflict") return { kind: "conflict", fingerprint: b.fingerprint ?? null, current: b.current ?? null };
      if (b.status === "invalid") return { kind: "invalid", detail: b.detail ?? "", problems: b.problems ?? [], more: b.more ?? 0 };
      if (b.status === "refused" || b.status === "paper_id" || b.status === "folder_changed") return { kind: "refused", detail: b.detail ?? "" };
      return { kind: "error", unreachable: false, detail: b.detail ?? error.code };
    }
    return { kind: "error", unreachable: true, detail: String(error) };
  }
}
