/**
 * A write whose undo the server could not confirm (409 `uncertain`): the page takes the server's fresh read at once, and
 * every write queued before that is a conflict too, never sent on the fingerprint it carried (the first write's file is
 * not known to be what is on disk).
 */
import type { CardEditResult, SharedArgumentFile } from "@argelanderspace/contracts";
import { renderHook, waitFor, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useArgumentWrites } from "../src/argument/useArgumentWrites";
import { installServer, srv, WORK_ID } from "./fixtures/argument-harness";
import { readOf, sharedFile } from "./fixtures/argument-files";

vi.mock("../src/api/ws", async () => (await import("./fake-ws")).wsModule());
beforeEach(installServer);
afterEach(() => vi.unstubAllGlobals());

describe("useArgumentWrites after an uncertain answer", () => {
  it("adopts the fresh read and treats the write queued behind it as a conflict (nothing more is sent)", async () => {
    const initial = { ...readOf(sharedFile()), fingerprint: srv.fingerprint()! };
    const adopted: string[] = [];
    const { result } = renderHook(() =>
      useArgumentWrites({ workId: WORK_ID, read: initial as never, adopt: (r) => adopted.push(r.fingerprint ?? "none"), refresh: () => {} })
    );
    const change = (file: SharedArgumentFile | null): CardEditResult<Record<never, never>> => ({ ok: true as const, file: { ...file!, paper: { ...file!.paper, title: "x" } } });
    srv.holdPuts = true;
    srv.uncertainNext = true;
    let first!: Promise<{ kind: string }>;
    let second!: Promise<{ kind: string }>;
    act(() => {
      first = result.current.commit(change);
      second = result.current.commit(change); // queued behind the first, on the same old fingerprint
    });
    await waitFor(() => expect(srv.puts).toHaveLength(1));
    srv.holdPuts = false;
    await act(async () => srv.held.forEach((release) => release()));
    expect((await first).kind).toBe("conflict");
    expect((await second).kind).toBe("conflict");
    expect(srv.puts).toHaveLength(1);
    expect(adopted.length).toBeGreaterThan(0);
  });
});
