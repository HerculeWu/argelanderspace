/**
 * Ticket 32, lane B: a truly concurrent user save and Copilot cell edit on one Writer manuscript, end to end on the
 * real seam (real Pi session, real HTTP routes, real Writer lock/store/disk). Only the model provider is scripted.
 * Cases are recorded in `.scratch/copilot/evidence/32/seams/README.md`.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  ConversationSnapshot,
  PageContext,
  WriterManuscript,
} from "@argelanderspace/contracts";
import { ensureWriterSandboxProbe } from "@argelanderspace/infra";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type CopilotFixture, openCopilotFixture } from "./copilot-host-fixture.js";

let fx: CopilotFixture;
const _choice = { provider: "openai", model: "gpt-4.1", thinking: null };
const M = "m_0000000a";

const manuscriptFile = () => join(fx.dataDir, "manuscripts", M, "manuscript.json");
const disk = (): WriterManuscript => JSON.parse(readFileSync(manuscriptFile(), "utf8"));
const seedManuscript = () => ({
  version: 1,
  id: M,
  rev: 3,
  template: "report",
  title: "Alpha manuscript",
  authors: [{ name: "A. Author", aff: "1" }],
  affiliations: ["Somewhere"],
  userPreamble: "",
  infoValues: {},
  cells: [
    {
      id: "c_00000001",
      type: "latex",
      data: { source: "\\section{Intro}\nFirst cell.", x_data: "keep-data" },
      x_cell: "keep-cell",
    },
    {
      id: "c_00000002",
      type: "figure",
      data: { caption: "A figure", label: "", placement: "center", width: 80, image: null },
    },
  ],
  comments: [],
  created_at: "2026-10-01T00:00:00.000Z",
  updated_at: "2026-10-01T00:00:00.000Z",
  x_top: { future: true },
});
const operations = (snapshot: ConversationSnapshot) =>
  snapshot.messages.flatMap((m) => m.operations ?? []).map((o) => `${o.action}:${o.status}`);

beforeEach(async () => {
  await ensureWriterSandboxProbe();
  fx = await openCopilotFixture({
    tool: "writer",
    library: {
      version: 1,
      project: { name: "S", short: "S", field: "" },
      works: [
        {
          id: "doi:10.1000/w1",
          title: "Work one",
          authors: ["Smith"],
          year: 2020,
          venue: "MNRAS",
          type: "article",
          doi: "10.1000/w1",
          cite_key: "smith2020",
          doc_ids: [],
        },
      ],
    },
  });
  mkdirSync(join(fx.dataDir, "manuscripts", M), { recursive: true });
  writeFileSync(manuscriptFile(), JSON.stringify(seedManuscript(), null, 2));
});
afterEach(async () => {
  await fx.close();
});

function editorPage(
  revision = 1,
  viewId: string = randomUUID(),
  draft: object | null = null
): PageContext {
  const saved = disk();
  return {
    version: 1,
    viewId,
    revision,
    paneId: 1,
    view: "write",
    status: "complete",
    otherPanes: [],
    plan: null,
    writer: {
      mode: "editor",
      list: null,
      editor: {
        manuscriptId: saved.id,
        phase: "ready",
        saved,
        saveState: "saved",
        draft: draft as never,
        template: {
          id: "report",
          label: "Report",
          found: true,
          types: ["latex", "figure", "table", "code", "ack", "appendix"],
        },
        unsupportedCellIds: [],
        activeCellId: null,
        editingCellId: null,
        caret: null,
        modal: null,
        preview: { status: "never", failed: false, warnings: 0, rendering: false },
      },
    },
  };
}
async function start(context: PageContext) {
  return { id: await fx.start(context, "Work on the manuscript") };
}
const settled = async (id: string) => {
  await vi.waitFor(
    async () => {
      const status = (await fx.host.snapshot(id)).conversation.run?.status;
      expect(["running", "waiting-for-user"]).not.toContain(status);
    },
    { timeout: 8000 }
  );
  return fx.host.snapshot(id);
};
const run = async (context: PageContext) => {
  const { id } = await start(context);
  return { id, snapshot: await settled(id) };
};

// ---- (a) the user's autosave and the agent's cell edit, truly concurrent ------------------------------------ //
test("(a) the user's whole-document PUT and the agent's update_cell on the same rev race at several offsets: exactly one wins each round, no field of either is lost to a blind overwrite", async () => {
  const winners: string[] = [];
  for (const [round, delay] of [null, 0, 1, 3, 8, 15].entries()) {
    const saved = disk();
    const rev = saved.rev;
    const edited = structuredClone(saved);
    (edited.cells[0] as unknown as { data: { source: string } }).data.source = `USER TEXT ${round}`;
    let userPut: Promise<Response> | Response | undefined;
    const send = () =>
      fx.app.request(`/api/writer/manuscripts/${M}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(edited),
      });
    fx.seen = [];
    fx.script = [
      () => {
        userPut =
          delay === null
            ? send()
            : new Promise<void>((resolve) => setTimeout(resolve, delay)).then(send);
        return {
          call: {
            action: "update_cell",
            manuscriptId: M,
            expectedRev: rev,
            cellId: "c_00000002",
            fields: { caption: `Agent caption ${round}` },
          },
        };
      },
      () => ({ text: "done" }),
    ];
    const { snapshot } = await run(editorPage());
    const put = await userPut;
    const after = disk();
    const caption = (after.cells[1] as unknown as { data: { caption: string } }).data.caption;
    const source = (after.cells[0] as unknown as { data: { source: string } }).data.source;
    const status = operations(snapshot)[0];
    if (put?.status === 200) {
      // the user's save landed first: the agent's stale edit is refused, nothing of the agent is in the file
      expect(status, `round ${round}`).toBe("update_cell:conflict");
      expect(source).toBe(`USER TEXT ${round}`);
      expect(caption).not.toBe(`Agent caption ${round}`);
      winners.push("user");
    } else {
      // the agent landed first: the user's stale document is refused 409 and cannot erase the agent's caption
      expect(put?.status, `round ${round}`).toBe(409);
      expect(status, `round ${round}`).toBe("update_cell:ok");
      expect(caption).toBe(`Agent caption ${round}`);
      expect(source).not.toBe(`USER TEXT ${round}`);
      winners.push("agent");
    }
    expect(after.rev, `round ${round}`).toBe(rev + 1);
    expect(after.x_top).toEqual({ future: true });
    expect(after.cells).toHaveLength(2);
  }
  expect(winners[0]).toBe("user");
  expect(winners).toContain("agent");
});
