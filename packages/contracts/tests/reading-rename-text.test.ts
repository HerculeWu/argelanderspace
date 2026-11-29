import { describe, expect, it } from "vitest";
import { renameInReadingText } from "../src/argument-library-edit.js";

const R = new Map([["r-a", "m-a"]]);

describe("renameInReadingText", () => {
  it("replaces only the ids, keeping key order, unknown keys and whitespace byte for byte", () => {
    const text =
      '{"x_future":{"a":[1,2],"card":"r-a"},\n  "audit":[{"note":"r-a","cards":["r-a","e-1"],"zz":1}],\n"paper":{"title":"T r-a"},\n\t"references":[{"entry":"r-a","card":"r-a"}]}\n';
    const out = renameInReadingText(text, R);
    expect(out).toBe(
      '{"x_future":{"a":[1,2],"card":"r-a"},\n  "audit":[{"note":"r-a","cards":["m-a","e-1"],"zz":1}],\n"paper":{"title":"T r-a"},\n\t"references":[{"entry":"r-a","card":"m-a"}]}\n'
    );
  });
  it("handles escaped and unicode ids and refuses text that is not JSON", () => {
    expect(
      renameInReadingText('{"paper":{"title":"T"},"audit":[{"cards":["r\\u002da"],"note":"n"}]}', R)
    ).toBe('{"paper":{"title":"T"},"audit":[{"cards":["m-a"],"note":"n"}]}');
    expect(renameInReadingText("{ broken", R)).toBeNull();
    expect(renameInReadingText('{"a":1} x', R)).toBeNull();
  });
});
