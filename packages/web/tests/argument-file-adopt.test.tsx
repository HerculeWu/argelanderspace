/**
 * Restored from the old format's `argument-graph-rev` and `argument-writes-latest` (ticket 06), now on fingerprints: the page
 * never goes back to a file older than the one it has taken. The answer to its own write does not let a read that began
 * before it put the old file back (the broadcast that follows brings the newer one), a read that begins after the last adopt
 * is the server's word (a file restored by hand), and a render that still carries the previous read does not put it over the
 * answer to a write already taken.
 */
import { type ArgumentFolderRead, updateCard } from "@argelanderspace/contracts";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n";
import { useArgumentFile } from "../src/argument/useArgumentFile";
import { useArgumentWrites } from "../src/argument/useArgumentWrites";
import { argumentChanged } from "./fake-ws";
import { readOf, sharedFile } from "./fixtures/argument-files";

vi.mock("../src/api/ws", async () => (await import("./fake-ws")).wsModule());

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
const fp = (n: number) => `f${n}`.padEnd(64, "0");
const at = (n: number): ArgumentFolderRead => readOf(sharedFile(), { fingerprint: fp(n) });
let served: ArgumentFolderRead;
let hold: boolean;
let reads: { release: (r: ArgumentFolderRead) => void }[];
beforeEach(() => {
  served = at(1);
  hold = false;
  reads = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => (hold ? new Promise<Response>((resolve) => reads.push({ release: (r) => resolve(json(r)) })) : json(served)))
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const shown = (r: { current: { state: { phase: string } } }) => (r.current.state.phase === "ready" ? (r.current.state as unknown as { read: ArgumentFolderRead }).read.fingerprint : null);

describe("useArgumentFile.adopt", () => {
  it("the answer to a write is shown at once, and a read that began before it does not put the older file back", async () => {
    const { result } = renderHook(() => useArgumentFile("w"));
    await waitFor(() => expect(shown(result)).toBe(fp(1)));
    hold = true;
    await act(async () => argumentChanged("w")); // a change from elsewhere: a read starts
    await waitFor(() => expect(reads).toHaveLength(1));
    act(() => result.current.adopt(at(2))); // the answer to our own PUT
    expect(shown(result)).toBe(fp(2));
    await act(async () => reads[0]!.release(at(1))); // that read began before the adopt: it may be older
    expect(shown(result)).toBe(fp(2));
  });

  it("the same answer adopted again does not change what is shown", async () => {
    const { result } = renderHook(() => useArgumentFile("w"));
    await waitFor(() => expect(shown(result)).toBe(fp(1)));
    act(() => result.current.adopt(at(2)));
    const state = result.current.state;
    act(() => result.current.adopt(at(2)));
    expect(result.current.state).toBe(state);
  });

  it("a read that started after the last adopt is the server's current word (a file restored by hand)", async () => {
    const { result } = renderHook(() => useArgumentFile("w"));
    await waitFor(() => expect(shown(result)).toBe(fp(1)));
    act(() => result.current.adopt(at(2)));
    hold = true;
    await act(async () => argumentChanged("w"));
    await waitFor(() => expect(reads).toHaveLength(1));
    await act(async () => reads[0]!.release(at(0)));
    await waitFor(() => expect(shown(result)).toBe(fp(0)));
  });

  it("a read that is still under way when the Work changes is dropped", async () => {
    const { result, rerender } = renderHook(({ id }) => useArgumentFile(id), { initialProps: { id: "w" } });
    await waitFor(() => expect(shown(result)).toBe(fp(1)));
    hold = true;
    await act(async () => argumentChanged("w"));
    await waitFor(() => expect(reads).toHaveLength(1));
    hold = false;
    served = at(5);
    rerender({ id: "other" });
    await waitFor(() => expect(shown(result)).toBe(fp(5)));
    await act(async () => reads[0]!.release(at(1)));
    expect(shown(result)).toBe(fp(5));
  });
});

describe("useArgumentWrites latest file", () => {
  it("a re-render with the unchanged (older) read does not put it back over the written one", async () => {
    const first = at(1);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        expect(JSON.parse(String(init?.body)).expected_fingerprint).toBe(fp(1));
        return json({ fingerprint: fp(2), changed: true });
      })
    );
    const adopt = vi.fn();
    const { result, rerender } = renderHook(({ read }) => useArgumentWrites({ workId: "w", read, adopt, refresh: () => {} }), { initialProps: { read: first as ArgumentFolderRead | null } });
    await act(async () => {
      const outcome = await result.current.commit((file) => updateCard(file!, "m-sim", { title: "x" }));
      expect(outcome.kind).toBe("ok");
    });
    expect(result.current.latest.current?.fingerprint).toBe(fp(2));
    rerender({ read: first }); // the page has not adopted the answer yet: the prop is still the old read
    expect(result.current.latest.current?.fingerprint).toBe(fp(2));
    // a changed prop (the page adopted something, or read the file again) is followed
    rerender({ read: at(5) });
    expect(result.current.latest.current?.fingerprint).toBe(fp(5));
  });
});
