import { expect, test } from "vitest";
import {
  outputReserve,
  REPLY_CEILING_TOKENS,
  replyCeiling,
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
  // 16k with an empty history: no more than the model's 8192, never below the old 4096
  expect(replyCeiling({ contextWindow: 16_384, maxTokens: 8_192 }, 0)).toBe(8_192);
  // a 32k window half full leaves about 14 000 tokens for the reply
  const half = { contextWindow: 32_768, maxTokens: 30_000 };
  expect(replyCeiling(half, 32_768)).toBe(32_768 - 2_048 - 16_384);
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
      // the budget counts two bytes per token and keeps 2048 tokens of framing
      expect(Math.ceil(size / 2) + out + 2_048).toBeLessThanOrEqual(model.contextWindow);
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
