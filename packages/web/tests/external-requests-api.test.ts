/**
 * The page's read of the external requests list (ticket 22 fix round): one record that does not fit the schema is one
 * unreadable request, never the whole list gone.
 */
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const body = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("../src/api/request", () => ({
  apiRequest: async () => body.value,
  HttpError: class HttpError extends Error {},
}));
import { fetchExternalRequests } from "../src/api/external-requests";

const good = {
  id: "00000000-0000-4000-8000-000000000001", state: "pending", receivedAt: "2026-12-01T00:00:00.000Z", client: null,
  card: {
    id: "00000000-0000-4000-8000-0000000000cc", runId: "00000000-0000-4000-8000-0000000000cc", toolCallId: "external", action: "delete_doc",
    object: { kind: "doc", id: "doc-1" }, format: "latex", works: [{ id: "w1", title: "First work", main: true, remaining: 1 }],
    impact: { annotations: "known", count: 4 }, baseRev: 3, objectDigest: "d".repeat(64),
  },
};
beforeEach(() => { body.value = null; });
afterEach(() => { body.value = null; });

test("a bad record in the middle (or in front) is one unreadable request; the good ones are read as before", async () => {
  const bad = { id: "00000000-0000-4000-8000-000000000002", state: "withdrawn", receivedAt: "x", client: null, card: { action: "replace_argument_graph", outline: { ids: Array(2100).fill("r-x") } } };
  body.value = { requests: [bad, good, { nonsense: true }] };
  const list = await fetchExternalRequests();
  expect(list).toHaveLength(3);
  expect(list[0]).toMatchObject({ id: bad.id, state: "withdrawn", card: null });
  expect(list[1]).toMatchObject({ id: good.id, state: "pending" });
  expect(list[1]?.card).not.toBeNull();
  expect(list[2]).toMatchObject({ id: "", state: "pending", card: null });
});

test("a body that is not a list gives no cards, as before", async () => {
  body.value = { requests: "nope" };
  expect(await fetchExternalRequests()).toEqual([]);
  body.value = null;
  expect(await fetchExternalRequests()).toEqual([]);
});
