/**
 * A stateful fake of the server's argument route for component tests of the page (ticket 06's restored protections): the
 * file and its fingerprint live in `srv`, a PUT is accepted only on the fingerprint the file has (409 otherwise, as the real
 * route answers), a test changes the file "from elsewhere" with `srv.setFile`. Use with
 *   vi.mock("../src/api/ws", async () => (await import("./fake-ws")).wsModule());
 * and `installServer()` in a `beforeEach`.
 */
import { ARGUMENT_FOLDER_UNREADABLE_PREFIX, type SharedArgumentFile } from "@argelanderspace/contracts";
import { render, waitFor } from "@testing-library/react";
import { expect, vi } from "vitest";
import i18n from "../../src/i18n";
import { ArgumentGraphMode } from "../../src/argument/ArgumentGraphMode";
import type { ArgumentPage } from "../../src/argument/page";
import type { LibraryRef } from "../../src/library/types";
import { argumentChanged } from "../fake-ws";
import { readOf, sharedFile } from "./argument-files";

export const WORK_ID = "arxiv:0000.00001";
export const WORK = { id: WORK_ID, title: "合成星团论文", authors: "Zhang, Li & Wang", year: 2024, venue: "ApJ", type: "article", cite: "zhang2024", tags: [], pdf: false, read: false, star: false, doc_ids: [] } as unknown as LibraryRef;

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

export type PutBody = { argument: SharedArgumentFile; expected_fingerprint: string | null };
export const srv = {
  mode: "ok" as "ok" | "corrupt" | "404",
  file: sharedFile() as SharedArgumentFile | null,
  n: 1,
  puts: [] as PutBody[],
  /** Held impact reads (the question before a rename or delete): a save waits for them, so something can change meanwhile. */
  holdImpact: false,
  heldImpact: [] as (() => void)[],
  /** Held PUTs: the test releases them to decide what finishes first. */
  holdPuts: false,
  /** The next PUT is answered the way the server does when it could not confirm its own undo (409, `uncertain`). */
  uncertainNext: false,
  held: [] as (() => void)[],
  check: { findings: [] as unknown[], graphRules: "ran" as const },
  fingerprint(): string | null {
    return this.file ? `fp-${this.n}`.padEnd(64, "0") : null;
  },
  /** A change from elsewhere: a new file, a new fingerprint, the broadcast the page listens to. */
  setFile(file: SharedArgumentFile | null, broadcast = true) {
    this.file = file;
    this.n++;
    if (broadcast) argumentChanged(WORK_ID);
  },
  reset() {
    this.mode = "ok";
    this.file = sharedFile();
    this.n = 1;
    this.puts = [];
    this.holdPuts = false;
    this.uncertainNext = false;
    this.held = [];
    this.holdImpact = false;
    this.heldImpact = [];
  },
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export function installServer() {
  void i18n.changeLanguage("en");
  vi.stubGlobal("ResizeObserver", RO);
  srv.reset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const base = `/api/works/${encodeURIComponent(WORK_ID)}/argument`;
      const method = init?.method ?? "GET";
      if (url === base && method === "GET") {
        if (srv.mode === "404") return json(404, { detail: "no such work" });
        if (srv.mode === "corrupt") return json(500, { detail: `${ARGUMENT_FOLDER_UNREADABLE_PREFIX}: x` });
        return json(200, { ...readOf(srv.file), fingerprint: srv.fingerprint() });
      }
      if (url === base && method === "PUT") {
        const body = JSON.parse(String(init?.body)) as PutBody;
        srv.puts.push(body);
        if (srv.holdPuts) await new Promise<void>((resolve) => srv.held.push(resolve));
        if (srv.mode === "404") return json(404, { detail: "no such work" });
        if (srv.mode === "corrupt") return json(500, { detail: `${ARGUMENT_FOLDER_UNREADABLE_PREFIX}: x` });
        if (srv.uncertainNext) {
          srv.uncertainNext = false;
          return json(409, { detail: "fingerprint mismatch", uncertain: true, fingerprint: srv.fingerprint() });
        }
        if (body.expected_fingerprint !== srv.fingerprint()) return json(409, { detail: "fingerprint mismatch", fingerprint: srv.fingerprint() });
        srv.file = body.argument;
        srv.n++;
        return json(200, { fingerprint: srv.fingerprint(), changed: true });
      }
      if (url === `${base}/legacy`) return json(200, { work_id: WORK_ID, legacy: null });
      if (url === `${base}/check`) return json(200, { ...srv.check, fingerprint: srv.fingerprint() ?? "none" });
      if (url === `${base}/impact`) {
        if (srv.holdImpact) await new Promise<void>((resolve) => srv.heldImpact.push(resolve));
        return json(200, { fingerprint: srv.fingerprint(), gone: [], renamed: [], citations: { state: "member", broken: 0 }, reading: { state: "absent", dangling: { notes: 0, references: 0 }, rewritten: { notes: 0, references: 0 } } });
      }
      return json(404, {});
    })
  );
}

export const q = (root: ParentNode, selector: string) => root.querySelector<HTMLElement>(selector);
export const ui = (root: ParentNode, id: string) => [...root.querySelectorAll<HTMLElement>(`[data-ui="${id}"]`)];
export const byKey = (root: ParentNode, id: string, key: string) => ui(root, id).find((e) => e.getAttribute("data-ui-key") === key);

export function mount(extra: { onOpenDoc?: (docId: string, anchor: string | null) => void } = {}) {
  const pages: (ArgumentPage | null)[] = [];
  const exits: number[] = [];
  const view = render(<ArgumentGraphMode workId={WORK_ID} work={WORK} onExit={() => exits.push(1)} onOpenDoc={extra.onOpenDoc ?? (() => {})} onPage={(p) => pages.push(p)} />);
  return { ...view, pages, exits };
}
export const ready = async (c: HTMLElement) => waitFor(() => expect(ui(c, "argument-node").length).toBeGreaterThan(0));
export const titleOf = (id: string) => srv.file?.arguments.find((a) => a.id === id)?.title;
