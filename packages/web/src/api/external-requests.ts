import {
  EXTERNAL_REQUESTS_PATH,
  type ExternalRequest,
  ExternalRequestSchema,
} from "@argelanderspace/contracts";
import { apiRequest, HttpError } from "./request";

/**
 * A request of the list that this page cannot read (its card does not fit the schema this page knows: an older or newer server, or
 * a card that should never have been queued). Its id and state are still known, so it can be closed: a withdrawn one is dismissed,
 * a waiting one is denied (the command line is told `denied`; nothing is done), never approved.
 */
export interface UnreadableExternalRequest {
  id: string;
  state: "pending" | "withdrawn";
  receivedAt: string;
  client: null;
  card: null;
}
export type ExternalRequestItem = ExternalRequest | UnreadableExternalRequest;

/** The confirmation cards external agents raised through the CLI (release-0.2 ticket 04), in arrival order. */
export async function fetchExternalRequests(): Promise<ExternalRequestItem[]> {
  const body = await apiRequest<unknown>(EXTERNAL_REQUESTS_PATH, { cache: "no-store" });
  const list = (body as { requests?: unknown } | null)?.requests;
  // A list that is not a list is not guessed at: no cards is the safe reading (the CLI keeps waiting). A record of it that
  // cannot be read is one unreadable request, never the whole list gone: the cards behind it must still show.
  if (!Array.isArray(list)) return [];
  return list.map((raw): ExternalRequestItem => {
    const parsed = ExternalRequestSchema.safeParse(raw);
    if (parsed.success) return parsed.data;
    const record = (raw !== null && typeof raw === "object" ? raw : {}) as { id?: unknown; state?: unknown; receivedAt?: unknown };
    return {
      id: typeof record.id === "string" ? record.id : "",
      state: record.state === "withdrawn" ? "withdrawn" : "pending",
      receivedAt: typeof record.receivedAt === "string" ? record.receivedAt : new Date().toISOString(),
      client: null,
      card: null,
    };
  });
}

/** How a decision ended for the page: the operation's own result when approved. */
export type ExternalDecision =
  | { state: "approved"; result: unknown }
  | { state: "denied" }
  /** The request is gone, was withdrawn or is not the first any more: nothing was done. */
  | { state: "stale" };

export async function decideExternalRequest(id: string, decision: "approve" | "deny"): Promise<ExternalDecision> {
  try {
    const body = await apiRequest<{ state?: string; result?: unknown }>(`${EXTERNAL_REQUESTS_PATH}/${encodeURIComponent(id)}/decision`, { method: "POST", json: { decision } });
    return body.state === "approved" ? { state: "approved", result: body.result } : { state: "denied" };
  } catch (reason) {
    if (reason instanceof HttpError && (reason.status === 404 || reason.status === 409)) return { state: "stale" };
    throw reason;
  }
}

/** The user closes a withdrawn card. A request already gone is the same outcome. */
export async function dismissExternalRequest(id: string): Promise<void> {
  try {
    await apiRequest<unknown>(`${EXTERNAL_REQUESTS_PATH}/${encodeURIComponent(id)}/dismiss`, { method: "POST" });
  } catch (reason) {
    if (!(reason instanceof HttpError && reason.status === 404)) throw reason;
  }
}
