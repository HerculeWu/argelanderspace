/**
 * Restored from the old format's `argument-copilot-parity` (ticket 06), for the page the view publishes to the Copilot: a
 * file past the budget is published partial (every card listed by id, kind and which fields have text, only the selected
 * card in full) and its note points at the argument tool's `read` on the new store for the rest, never at the old format; a
 * file within the budget is the whole page. The page's own shape and budget are tested in contracts
 * (`argument-ops.test.ts`); the note names its Work by the placeholder `{workId}` that the guide uses for the tool's parameter. This is the view's side.
 */
import { ARGUMENT_PAGE_FULL_MAX, ArgumentPageSchema, type SharedArgumentFile } from "@argelanderspace/contracts";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sharedFile } from "./fixtures/argument-files";
import { byKey, installServer, mount, ready, srv, WORK_ID } from "./fixtures/argument-harness";

const last = <T,>(list: T[]): T => list[list.length - 1] as T;

vi.mock("../src/api/ws", async () => (await import("./fake-ws")).wsModule());
beforeEach(installServer);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const bigFile = (): SharedArgumentFile => {
  const file = sharedFile();
  file.arguments = file.arguments.map((a) => ({ ...a, claim: "x".repeat(20000) }));
  expect(JSON.stringify(file).length).toBeGreaterThan(ARGUMENT_PAGE_FULL_MAX);
  return file;
};

describe("the page published to the Copilot", () => {
  it("a file within the budget is the whole page", async () => {
    const { container, pages } = mount();
    await ready(container);
    await waitFor(() => expect(last(pages)).toMatchObject({ phase: "ready", partial: false }));
    const page = last(pages)!;
    expect(page.graph?.arguments).toHaveLength(6);
    expect(ArgumentPageSchema.safeParse(page).success).toBe(true);
  });

  it("a file past the budget is published partial: every card listed, only the selected one in full, and the note says how to read the rest", async () => {
    srv.file = bigFile();
    const { container, pages } = mount();
    await ready(container);
    await waitFor(() => expect(last(pages)?.partial).toBe(true));
    const page = last(pages)!;
    expect(ArgumentPageSchema.safeParse(page).success).toBe(true);
    expect(page).toMatchObject({ graph: null, selected: null, selectedId: null });
    expect(page.outline?.length).toBe(page.counts.arguments);
    expect(page.edges?.length).toBe(page.counts.edges);
    expect(JSON.stringify(page.outline)).not.toContain("xxxxxxxx");
    // the note points at the argument tool's `read` on the new store (the Work is the page's own `work.id`), never at the old format
    expect(page.work.id).toBe(WORK_ID);
    expect(page.note).toContain("argument tool, read {workId}");
    expect(page.note).not.toMatch(/read_legacy|argument-graph|\brev\b/);

    fireEvent.keyDown(byKey(container, "argument-node", "e-main")!, { key: "Enter" });
    await waitFor(() => expect(last(pages)?.selected?.id).toBe("e-main"));
    expect(last(pages)!.selected?.claim).toHaveLength(20000);
    expect(JSON.stringify(last(pages)!.outline)).not.toContain("xxxxxxxx");
  });
});
