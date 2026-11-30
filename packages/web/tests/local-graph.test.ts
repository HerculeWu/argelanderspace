import { afterEach, describe, expect, it, vi } from "vitest";
import { localGraphOf } from "../src/shelf/local-graph";

afterEach(() => vi.unstubAllGlobals());

describe("localGraphOf", () => {
  it("sends no second request (the old-format graph) once the caller aborted during the first", async () => {
    const controller = new AbortController();
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(String(input));
        controller.abort(); // the dialog closes while the first answer is on its way
        return new Response(JSON.stringify({ detail: "not found" }), { status: 404, headers: { "Content-Type": "application/json" } });
      })
    );
    await expect(localGraphOf("doi:10.1/a", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/\/argument$/);
  });
});
