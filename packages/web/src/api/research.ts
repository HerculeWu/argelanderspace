import {
  type ProposalListResult,
  type ProposalPageWriteRequest,
  type ProposalPageWriteResult,
  ProposalPageWriteResultSchema,
  ProposalListResultSchema,
  type ResearchFailure,
  type ResearchFileResult,
  ResearchFileResultSchema,
  type RoundChecksResult,
  RoundChecksResultSchema,
  type RoundResult,
  RoundReadResultSchema,
} from "@argelanderspace/contracts";
import { HttpError, apiRequest } from "./request";

/**
 * Reads of proposals and their progress records (sci-skills-alignment ticket 12), read-only. A failure keeps its kind:
 * `unreachable` (no server), `refused` (the server answered with a refusal; `detail` is its word) or `unreadable` (an answer
 * this build cannot read). Nothing here is cached: the files are the authority and the page asks again when they change.
 */
export type ResearchRead<T> =
  | { ok: true; data: T }
  | { ok: false; kind: "unreachable" | "refused" | "unreadable"; detail: string; status: number };

type Parser<T> = { safeParse(value: unknown): { success: true; data: T } | { success: false } };

async function read<T>(path: string, schema: Parser<T>, signal?: AbortSignal): Promise<ResearchRead<T>> {
  try {
    const body = await apiRequest<unknown>(path, { cache: "no-store" }, signal ? { signal } : {});
    const parsed = schema.safeParse(body);
    return parsed.success
      ? { ok: true, data: parsed.data }
      : { ok: false, kind: "unreadable", detail: "the answer is not in the expected shape", status: 200 };
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "AbortError") throw error;
    if (error instanceof HttpError) {
      // a refusal that carries the contract's body (a missing proposal, a file that will not open) is read as the answer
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

export const fetchProposals = (signal?: AbortSignal): Promise<ResearchRead<ProposalListResult>> =>
  read("/api/research/proposals", ProposalListResultSchema, signal);

export const fetchRound = (
  name: string,
  round: number,
  signal?: AbortSignal
): Promise<ResearchRead<RoundResult | ResearchFailure>> =>
  read(`/api/research/proposals/${encodeURIComponent(name)}/rounds/${round}`, RoundReadResultSchema, signal);

export const fetchRoundChecks = (
  name: string,
  round: number,
  signal?: AbortSignal
): Promise<ResearchRead<RoundChecksResult>> =>
  read(`/api/research/proposals/${encodeURIComponent(name)}/rounds/${round}/checks`, RoundChecksResultSchema, signal);

/**
 * One file of the Project. Outside `proposals/` the server opens only a file that the named round's proposal or record
 * points at (it reads that round again to check), so a pointer is opened with the proposal and round it was read from.
 */
export const fetchProjectFile = (
  path: string,
  round: { name: string; round: number } | { paper: string } | null,
  signal?: AbortSignal
): Promise<ResearchRead<ResearchFileResult>> =>
  read(
    `/api/research/file?path=${encodeURIComponent(path)}${round ? ("paper" in round ? `&paper=${encodeURIComponent(round.paper)}` : `&proposal=${encodeURIComponent(round.name)}&round=${round.round}`) : ""}`,
    ResearchFileResultSchema,
    signal
  );

/**
 * The page's own write of the user's judgement, decision or go (ticket 13): `preview` plans and checks and writes nothing; the
 * second call (no `preview`) writes. Every refusal (a changed record, a read-only round, a check that would not pass) is an
 * answer of the contract with `ok: false`, never a thrown error; only a server that does not answer is `unreachable`.
 */
export async function postResearchWrite(
  name: string,
  round: number,
  request: ProposalPageWriteRequest
): Promise<ResearchRead<ProposalPageWriteResult>> {
  try {
    const body = await apiRequest<unknown>(`/api/research/proposals/${encodeURIComponent(name)}/rounds/${round}/write`, { method: "POST", json: request, cache: "no-store" });
    const parsed = ProposalPageWriteResultSchema.safeParse(body);
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, kind: "unreadable", detail: "the answer is not in the expected shape", status: 200 };
  } catch (error) {
    if (error instanceof HttpError) {
      const parsed = ProposalPageWriteResultSchema.safeParse(error.body);
      if (parsed.success) return { ok: true, data: parsed.data };
      const detail = (error.body as { detail?: unknown } | null)?.detail;
      return { ok: false, kind: error.status === 0 ? "unreachable" : "refused", detail: typeof detail === "string" ? detail : error.code, status: error.status };
    }
    return { ok: false, kind: "unreachable", detail: String(error), status: 0 };
  }
}
