import { expect, test } from "vitest";
import {
  outputReserve,
  REPLY_CEILING_TOKENS,
  replyCeiling,
  THINKING_HEADROOM_TOKENS,
  windowBytes,
} from "../src/copilot-window.js";

const MODELS = [
  { contextWindow: 8_192, maxTokens: 4_096 },
  { contextWindow: 16_384, maxTokens: 8_192 },
  { contextWindow: 32_768, maxTokens: 4_096 },
  { contextWindow: 128_000, maxTokens: 16_384 },
  { contextWindow: 200_000, maxTokens: 64_000 },
  { contextWindow: 1_000_000, maxTokens: 384_000 },
  { contextWindow: 55_253, maxTokens: 55_253 },
];

test("the reserve is what the budget has always kept: the model's limit, 4096, a quarter of the window", () => {
  expect(outputReserve({ contextWindow: 8_192, maxTokens: 4_096 })).toBe(2_048);
  expect(outputReserve({ contextWindow: 128_000, maxTokens: 384_000 })).toBe(4_096);
  expect(outputReserve({ contextWindow: 128_000, maxTokens: 1_000 })).toBe(1_000);
  expect(windowBytes({ contextWindow: 128_000, maxTokens: 384_000 })).toBe(
    (128_000 - 4_096 - 2_048) * 2
  );
});

test("an empty request may write up to the ceiling; a big window is not held at 4096", () => {
  expect(replyCeiling({ contextWindow: 1_000_000, maxTokens: 384_000 }, 0)).toBe(
    REPLY_CEILING_TOKENS
  );
  expect(replyCeiling({ contextWindow: 200_000, maxTokens: 64_000 }, 100_000)).toBe(
    REPLY_CEILING_TOKENS
  );
  // the model's own limit is never exceeded
  expect(replyCeiling({ contextWindow: 200_000, maxTokens: 8_192 }, 0)).toBe(8_192);
});

test("small windows keep at least what they had, and what is left of the window caps a fuller one", () => {
  // 8k: the reserve (2048) is also the most an empty request may write there
  expect(replyCeiling({ contextWindow: 8_192, maxTokens: 4_096 }, 0)).toBeGreaterThanOrEqual(2_048);
  // 16k: the thinking headroom (16384) takes all of it, so the ceiling is the old fixed 4096
  expect(replyCeiling({ contextWindow: 16_384, maxTokens: 8_192 }, 0)).toBe(4_096);
  // a 100k window half full leaves what the window has after the input, framing and the thinking headroom
  const half = { contextWindow: 100_000, maxTokens: 60_000 };
  expect(replyCeiling(half, 100_000)).toBe(100_000 - 2_048 - THINKING_HEADROOM_TOKENS - 50_000);
});

test("input plus the maximum output never exceeds the window, for any input the budget admits", () => {
  for (const model of MODELS) {
    const limit = windowBytes(model);
    const sizes = new Set([0, 1, Math.floor(limit / 3), Math.floor(limit / 2), limit - 1, limit]);
    for (let k = 1; k < 40; k++) sizes.add(Math.floor((limit * k) / 40));
    for (const size of sizes) {
      const out = replyCeiling(model, size);
      expect(out).toBeGreaterThanOrEqual(outputReserve(model));
      expect(out).toBeLessThanOrEqual(model.maxTokens);
      expect(out).toBeLessThanOrEqual(REPLY_CEILING_TOKENS);
      // the budget counts two bytes per token and keeps 2048 tokens of framing; a budget-based thinking provider adds
      // its thinking budget on top of the maximum output, so the fixed headroom is kept too, unless the output has
      // already fallen back to the reserve (the same as before the headroom existed)
      if (out > outputReserve(model))
        expect(Math.ceil(size / 2) + out + 2_048 + THINKING_HEADROOM_TOKENS).toBeLessThanOrEqual(
          model.contextWindow
        );
    }
  }
});

test("the ceiling never falls below the old fixed value", () => {
  for (const model of MODELS) {
    const old = Math.min(model.maxTokens, 4096, Math.max(256, Math.floor(model.contextWindow / 4)));
    for (const size of [0, windowBytes(model) / 2, windowBytes(model)])
      expect(replyCeiling(model, size)).toBeGreaterThanOrEqual(old);
  }
});

test("the thinking headroom is the adapter layer's largest thinking budget", () => {
  expect(THINKING_HEADROOM_TOKENS).toBe(16_384);
});

test("review probe P1: a 120k window at the high thinking level, nearly full, never asks for more than the window leaves", () => {
  const model = { contextWindow: 120_000, maxTokens: 64_000 };
  for (const fraction of [0.5, 0.7, 0.85, 0.95, 1]) {
    const size = Math.floor(windowBytes(model) * fraction);
    const out = replyCeiling(model, size);
    // the adapter adds up to 16384 (high) to the maximum output; the sum stays inside the window or the output is the reserve
    const atHigh = out + 16_384;
    expect(
      out === outputReserve(model) || Math.ceil(size / 2) + atHigh + 2_048 <= model.contextWindow
    ).toBe(true);
  }
});
