/**
 * The window arithmetic of one Copilot request, apart from the host.
 *
 * Two different numbers are called "output" and they are kept apart:
 *   - the **reserve** (`outputReserve`): what the window budget keeps free for a reply. `windowBytes`, `fits`, `room`
 *     and `deliver` size everything that enters the conversation against it, so a reply of at least this size always
 *     fits. It is small on purpose (at most 4096 tokens, a quarter of the window) because every byte of it is taken
 *     away from what the conversation may hold.
 *   - the **ceiling** (`replyCeiling`): the most the model is allowed to write in one request, sent as the request's
 *     maximum output. It is what is really left of the window for this request, so a long file or a whole argument
 *     graph is not cut at the reserve, and never more than the model's own limit or `REPLY_CEILING_TOKENS`.
 *
 * Bytes and tokens: the budget counts the history in JSON bytes and converts at two bytes per token (the
 * conservative end for text, and the same ratio `windowBytes` has always used; an image is counted by its token
 * charge times the same ratio), with 2048 tokens for the request's framing.
 */
export interface WindowModel {
  maxTokens: number;
  contextWindow: number;
}
/** The most one reply may be, whatever the window leaves (tokens). */
export const REPLY_CEILING_TOKENS = 32_768;
/**
 * What a budget-based thinking provider adds on top of the maximum output (tokens): the adapter layer (pi-ai
 * `anthropic-messages`) sends `max_tokens = min(maxTokens + thinking budget, model limit)`, and its largest budget (the
 * `high` level) is 16384. Always kept free, whatever the provider, so only a nearly full window lowers the ceiling.
 */
export const THINKING_HEADROOM_TOKENS = 16_384;
/** The budget's reservation for a reply, tokens: the model's limit, at most 4096 and at most a quarter of its window. */
export const outputReserve = (model: WindowModel): number =>
  Math.min(model.maxTokens, 4096, Math.max(256, Math.floor(model.contextWindow / 4)));
/** Bytes the window can hold once the reserve and the framing are kept free (the budget `fits` applies). */
export const windowBytes = (model: WindowModel): number =>
  Math.max(0, model.contextWindow - outputReserve(model) - 2048) * 2;
/**
 * The maximum output of one request whose input is `inputBytes` (as the budget measures it): what the window leaves
 * after the input, the framing and the thinking headroom, at least the reserve (an input within `windowBytes` leaves that much), at most
 * the model's own limit and `REPLY_CEILING_TOKENS`. While the input is within `windowBytes` and the result is above the reserve,
 * input + this + framing + thinking headroom never exceeds the window; at the reserve it is what it was before.
 */
export function replyCeiling(model: WindowModel, inputBytes: number): number {
  const reserve = outputReserve(model);
  const left =
    model.contextWindow - 2048 - THINKING_HEADROOM_TOKENS - Math.ceil(Math.max(0, inputBytes) / 2);
  return Math.max(reserve, Math.min(model.maxTokens, REPLY_CEILING_TOKENS, left));
}
