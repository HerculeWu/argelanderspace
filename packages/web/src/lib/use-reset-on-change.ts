import { useCallback, useState } from "react";

/**
 * State that goes back to `initial` whenever `key` changes: a hand-made override of an automatic choice, valid until
 * the automatic choice's class changes. The reset is made during render (React's "adjust state when an input changes"),
 * not in an effect: an effect runs after the commit, and a hand-made change landing between that commit and the effect
 * (a click, a Copilot action) would be overwritten by the reset. `key` is compared with `Object.is`.
 *
 * `set` takes a value or an updater; the updater also gets the key of the state it applies to (the committed or already
 * processed one), so a setter that depends on the automatic choice needs no ref to read it. An update queued in the same
 * batch as a change of `key` sees the old key, and the reset then overrides its result.
 */
export function useResetOnChange<S, K>(key: K, initial: S): [S, (next: S | ((previous: S, key: K) => S)) => void] {
  const [held, setHeld] = useState<{ key: K; value: S }>({ key, value: initial });
  const stale = !Object.is(held.key, key);
  if (stale) setHeld({ key, value: initial });
  // `value` only matters in the render that asks for the reset: React discards that render and runs again at once
  const value = stale ? initial : held.value;
  const set = useCallback((next: S | ((previous: S, key: K) => S)) => setHeld((h) => ({ key: h.key, value: typeof next === "function" ? (next as (previous: S, key: K) => S)(h.value, h.key) : next })), []);
  return [value, set];
}
