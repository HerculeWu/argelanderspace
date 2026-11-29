/**
 * What a Copilot model request does between the host's admission checks and the provider (shared by a conversation's
 * run and a sub-session): the request is streamed so that it ends exactly once (a provider that ignores the abort
 * signal cannot hang Stop), and a provider's own diagnostic never crosses into the history, only a stable category.
 */
import {
  type Api,
  type AssistantMessage,
  type AssistantMessageEventStream,
  createAssistantMessageEventStream,
  isRetryableAssistantError,
  type Model,
  type SimpleStreamOptions,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import type { ProviderSettings } from "./providers.js";

/** What a provider's failure is reduced to (`providerErrorCode`). */
export type ProviderRunErrorCode =
  | "provider_capacity"
  | "rate_limit"
  | "transient"
  | "quota"
  | "unavailable";

export type CapturedConversation = Awaited<ReturnType<ProviderSettings["captureConversation"]>>;

/**
 * One streamed request to the provider. `retryAfter` hears the delay (ms) a failure asks the next request to wait.
 * Provider diagnostics can contain endpoint credentials: only a stable error crosses into the SDK's history.
 */
export function openProviderStream(input: {
  current: CapturedConversation;
  auth: NonNullable<CapturedConversation["auth"]>;
  model: Model<Api>;
  transcript: TranscriptContext;
  options: SimpleStreamOptions | undefined;
  maxTokens: number;
  thinking: string;
  retryAfter: (ms: number) => void;
}): AssistantMessageEventStream {
  const { current, auth, model: frozenModel, transcript, options, maxTokens, thinking } = input;
  const stream = createAssistantMessageEventStream();
  let last: AssistantMessage = {
    role: "assistant",
    content: [],
    api: frozenModel.api,
    provider: frozenModel.provider,
    model: frozenModel.id,
    timestamp: Date.now(),
    stopReason: "error",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
  // The stream ends exactly once. A provider that ignores the abort signal cannot keep Stop hanging.
  let ended = false;
  const push = (event: Parameters<typeof stream.push>[0]) => {
    if (ended) return;
    if (event.type === "done" || event.type === "error") ended = true;
    stream.push(event);
  };
  const onAbort = () =>
    push({
      type: "error",
      reason: "aborted",
      error: { ...last, stopReason: "aborted", errorMessage: "aborted" },
    });
  if (options?.signal?.aborted) onAbort();
  else options?.signal?.addEventListener("abort", onAbort, { once: true });
  void (async () => {
    try {
      const source = current.provider.streamSimple(frozenModel, transcript, {
        ...options,
        maxTokens,
        reasoning: thinking === "off" ? undefined : (thinking as never),
        apiKey: auth.auth.apiKey,
        headers: auth.auth.headers,
        env: auth.env,
      });
      for await (const event of source) {
        if (ended) break;
        if (event.type === "error") {
          const safe = safeProviderError(event.error);
          input.retryAfter(safeRetryAfterMs(safe.errorMessage ?? ""));
          push({ ...event, error: safe });
        } else {
          const message =
            "partial" in event ? event.partial : "message" in event ? event.message : null;
          if (message) {
            last = message;
            if (message.errorMessage) message.errorMessage = "provider unavailable";
          }
          push(event);
        }
      }
    } catch (error) {
      const diagnostic = error instanceof Error ? error.message : "provider unavailable";
      const safe = safeProviderError({
        ...last,
        stopReason: "error",
        errorMessage: diagnostic,
      });
      input.retryAfter(safeRetryAfterMs(safe.errorMessage ?? ""));
      push({ type: "error", reason: "error", error: safe });
    } finally {
      options?.signal?.removeEventListener("abort", onAbort);
    }
  })();
  return stream;
}

export function safeRetryAfterMs(message: string): number {
  const match = /retry[ _-]?after\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(ms|milliseconds|seconds?|s)?/i.exec(
    message
  );
  if (!match) return 0;
  return Math.min(300_000, Number(match[1]) * (match[2]?.toLowerCase().startsWith("m") ? 1 : 1000));
}
/** A provider's refusal because the request was too large for the model (never a rate limit or quota). */
const PROVIDER_TOO_LARGE =
  /context[ _-]?(length|window)|maximum context|prompt is too long|request[ _-]?too[ _-]?large|payload too large|too many tokens|exceeds? (the )?(model|context|maximum)|\b413\b/i;
export function safeProviderError(message: AssistantMessage): AssistantMessage {
  const diagnostic = message.errorMessage ?? "";
  const tooLarge =
    PROVIDER_TOO_LARGE.test(diagnostic) && !/429|rate.?limit|quota|billing/i.test(diagnostic);
  const retryable = !tooLarge && isRetryableAssistantError(message);
  const category = tooLarge
    ? "provider capacity"
    : retryable
      ? /429|rate.?limit|too many requests/i.test(diagnostic)
        ? "provider rate limit 429"
        : "provider overloaded"
      : /quota|billing|budget|usage.?limit|available balance/i.test(diagnostic)
        ? "provider quota exceeded"
        : "provider unavailable";
  const retryAfter = retryable ? safeRetryAfterMs(diagnostic) : 0;
  return {
    role: "assistant",
    api: message.api,
    provider: message.provider,
    model: message.model,
    timestamp: message.timestamp,
    usage: message.usage,
    content: [],
    stopReason: message.stopReason,
    errorMessage: category + (retryAfter ? `; retry after ${retryAfter / 1000} seconds` : ""),
  };
}
export function providerErrorCode(message: string): ProviderRunErrorCode {
  return message.startsWith("provider capacity")
    ? "provider_capacity"
    : message.startsWith("provider rate limit")
      ? "rate_limit"
      : message.startsWith("provider overloaded")
        ? "transient"
        : message.startsWith("provider quota")
          ? "quota"
          : "unavailable";
}
