/**
 * `argument read` in a real window (argument graph ticket 09, review round B): the real host counts the window in UTF-8
 * bytes, and the tool's ceilings, batches, cuts and field reads use the same ruler. A Chinese graph (three bytes a
 * character; four for an emoji; escape-dense text twice over) is read to the end in windows of many sizes, with only a
 * scripted provider: the task never fails with `capacity` because of a `read`, and what the model assembled is the
 * graph on disk, character for character. A window with no room for the smallest part gets an honest gap.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { sharedArgumentProblems } from "@argelanderspace/contracts";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  argumentFilePath,
  disk,
  endOf,
  H,
  type Loose,
  setup,
  start,
  teardown,
  until,
  viewing,
  WORK,
} from "./argument-host-harness.js";

beforeEach(setup);
afterEach(teardown);

async function withWindow<T>(tokens: number, fn: () => Promise<T>): Promise<T> {
  const model = (await H.settings.getRuntime())
    .getModels("openai")
    .find((candidate: Loose) => candidate.id === "gpt-4.1") as Loose;
  const original = { contextWindow: model.contextWindow, maxTokens: model.maxTokens };
  model.contextWindow = tokens;
  model.maxTokens = 1024;
  try {
    return await fn();
  } finally {
    Object.assign(model, original);
  }
}

const repeatTo = (unit: string, length: number) =>
  unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
const CJK = "观测数据表明潮汐尾的形状与理论预言不符，";
const GRAPHS: Record<string, string> = {
  cjk: CJK,
  // four-byte characters and the escapes JSON doubles
  emoji: "\u{1f600}星系\u{1f4a5}",
  escapes: '"引用"\\\n\t观测',
  ascii: "evidence ",
};

/** What a model that follows the notes does: read, then call again as the note says, and read each cut text to its end. */
function followNotes(sink: {
  results: Loose[];
  args: Map<number, Loose>;
  edges: Map<number, Loose>;
  /** `id|field` of the cut texts whose rest has not been read (yet). */
  pending: Set<string>;
}) {
  const jobs: Loose[] = [];
  let field: {
    id: string;
    name: string;
    at: number;
    acc: string;
    into: Loose;
    key: string;
  } | null = null;
  let previous: Loose | null = null;
  return (context: { messages: Loose[] }): { call?: Loose; text?: string } => {
    const last = context.messages.filter((m) => m.role === "toolResult").at(-1);
    if (!last) return { call: { action: "read", workId: WORK } };
    const result = JSON.parse(last.content[0].text) as Loose;
    sink.results.push(result);
    if (result.status !== "ok") return { text: "stop" };
    if (field && result.field) {
      field.acc += result.field.text;
      if (result.field.status === "partial") {
        field.at = result.field.to;
        return {
          call: {
            action: "read",
            workId: WORK,
            ids: [field.id],
            field: field.name,
            offset: field.at,
          },
        };
      }
      const source = /^sources\.(\d+)$/.exec(field.name);
      const ground = /^grounds\.(\d+)(\.source)?$/.exec(field.name);
      if (source) {
        const index = Number(source[1]);
        field.into.sources[index] = (field.into.sources[index] ?? "") + field.acc;
      } else if (ground) {
        const at = Number(ground[1]);
        const item = field.into.grounds[at] ?? { text: "", source: "" };
        field.into.grounds[at] = item;
        item[ground[2] ? "source" : "text"] += field.acc;
      } else field.into[field.name] += field.acc;
      sink.pending.delete(`${field.id}|${field.name}`);
      field = null;
    } else if (result.batch) {
      previous = result;
      for (let p = result.batch.from; p < result.batch.to; p++)
        sink.args.set(p, result.arguments[p - result.batch.from]);
      for (let i = result.edgesBatch.from; i < result.edgesBatch.to; i++)
        sink.edges.set(i, result.edges[i - result.edgesBatch.from]);
      for (const clip of (result.batch.clipped ?? []) as Loose[]) {
        const target = result.arguments.find((a: Loose) => a.id === clip.id) as Loose;
        if (clip.field === "sources" || clip.field === "grounds") {
          for (let n = clip.shown; n < clip.chars; n++) {
            const names =
              clip.field === "sources" ? [`sources.${n}`] : [`grounds.${n}`, `grounds.${n}.source`];
            for (const name of names) {
              jobs.push({ id: clip.id, name, at: 0, into: target });
              sink.pending.add(`${clip.id}|${name}`);
            }
          }
        } else {
          jobs.push({ id: clip.id, name: clip.field, at: clip.shown, into: target });
          sink.pending.add(`${clip.id}|${clip.field}`);
        }
      }
    }
    const next = jobs.shift();
    if (next) {
      field = { ...next, acc: "", key: "" } as never;
      return {
        call: { action: "read", workId: WORK, ids: [next.id], field: next.name, offset: next.at },
      };
    }
    const r = previous as Loose;
    if (r.batch.status === "partial" || r.edgesBatch.status === "partial") {
      // exactly what the note says: both positions
      return {
        call: { action: "read", workId: WORK, offset: r.batch.to, edgeOffset: r.edgesBatch.to },
      };
    }
    return { text: "read it all" };
  };
}

describe("a Chinese graph in a real window", () => {
  const seed = (unit: string) => {
    const ids = Array.from({ length: 12 }, (_, i) => `r-a${i}`);
    const graph = {
      version: 1,
      paper: { id: "author1", title: "A paper" },
      arguments: [
        ...ids.map((id) => ({
          id,
          kind: "result",
          title: `论证 ${id}`,
          claim: repeatTo(unit, 3000),
          grounds: [{ text: repeatTo(unit, 600), source: "第三节" }],
          warrant: repeatTo(unit, 400),
          warrant_implicit: false,
          backing: "",
          qualifier: "",
          rebuttal: "",
          sources: [repeatTo(unit, 300)],
          cites: [],
        })),
        endOf(),
      ],
      figures: [],
      edges: ids.slice(1).map((id, i) => ({ from: id, to: ids[i], role: "grounds" })),
    };
    expect(sharedArgumentProblems(graph)).toEqual([]);
    mkdirSync(dirname(argumentFilePath()), { recursive: true });
    writeFileSync(argumentFilePath(), JSON.stringify(graph, null, 2));
  };
  const walkIt = async (tokens: number) => {
    const sink = {
      results: [] as Loose[],
      args: new Map<number, Loose>(),
      edges: new Map<number, Loose>(),
      pending: new Set<string>(),
    };
    const step = followNotes(sink);
    await withWindow(tokens, async () => {
      H.script = Array.from({ length: 80 }, () => step as never);
      H.seen = [];
      const id = await start(viewing(), "read the graph");
      await until(id, ["completed", "failed", "stopped"]);
      const snapshot = await H.host.snapshot(id);
      sink.results.push({
        run: snapshot.conversation.run?.status,
        error: snapshot.conversation.run?.error,
      });
      sink.results.push(
        ...snapshot.messages
          .flatMap((m) => m.operations ?? [])
          .map((o) => ({ operation: o.status }))
      );
    });
    return sink;
  };
  const delivered = (sink: { args: Map<number, Loose>; edges: Map<number, Loose> }) => ({
    args: [...sink.args.entries()].sort(([a], [b]) => a - b).map(([, v]) => v),
    edges: [...sink.edges.entries()].sort(([a], [b]) => a - b).map(([, v]) => v),
  });

  // The graph does not fit these windows whole (the window is the instruction, the history and the room). Whatever the
  // task reads is exact; what it cannot read is an honest gap; the run itself never fails because of a read.
  // the smallest window carries the footprint shift too (ticket 09 fix rounds: +237, footprint 91509 B): 50_000 has no room left at 91509 B
  for (const [kind, unit] of Object.entries(GRAPHS))
    for (const tokens of [50_542, 60_000, 75_000, 90_000, 110_000, 150_000]) {
      test(`${kind}: ${tokens}-token window: the run completes, every read is ok or an honest gap, what came is exact`, async () => {
        seed(unit);
        const sink = await walkIt(tokens);
        const run = sink.results.find((r) => r.run !== undefined) as Loose;
        expect({ status: run.run, error: run.error }).toEqual({ status: "completed", error: null });
        for (const r of sink.results.filter((x) => x.status !== undefined && x.status !== "ok"))
          expect({ status: r.status, capacity: String(r.detail).startsWith("capacity") }).toEqual({
            status: "rejected",
            capacity: true,
          });
        const got = delivered(sink);
        const unfinished = new Set([...sink.pending].map((key) => key.split("|")[0]));
        const whole = got.args.map((a, i) => (unfinished.has(a.id) ? disk().arguments[i] : a));
        expect(whole).toEqual(disk().arguments.slice(0, got.args.length));
        expect(got.edges).toEqual(disk().edges.slice(0, got.edges.length));
      }, 120_000);
    }

  // A window with room for the graph several times over: all of it, exactly.
  for (const [kind, unit] of Object.entries(GRAPHS))
    for (const tokens of [300_000, 500_000]) {
      test(`${kind}: ${tokens}-token window: the whole graph is read, character for character`, async () => {
        seed(unit);
        const sink = await walkIt(tokens);
        const run = sink.results.find((r) => r.run !== undefined) as Loose;
        expect({ status: run.run, error: run.error }).toEqual({ status: "completed", error: null });
        expect(sink.results.filter((r) => r.status !== undefined && r.status !== "ok")).toEqual([]);
        expect(
          sink.results.filter((r) => r.operation !== undefined && r.operation !== "ok")
        ).toEqual([]);
        const got = delivered(sink);
        expect(got.args).toEqual(disk().arguments);
        expect(got.edges).toEqual(disk().edges);
      }, 120_000);
    }

  test("a window with almost no room left gets an honest capacity gap, and the task still completes", async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `r-a${i}`);
    const graph = {
      version: 1,
      paper: { id: "author1", title: "A paper" },
      arguments: [
        ...ids.map((id) => ({
          id,
          kind: "result",
          title: `论证 ${id}`,
          claim: repeatTo(CJK, 3000),
          grounds: [{ text: "evidence", source: "Section 1" }],
          warrant: "rule",
          warrant_implicit: false,
          backing: "",
          qualifier: "",
          rebuttal: "",
          sources: [],
          cites: [],
        })),
        endOf(),
      ],
      figures: [],
      edges: [],
    };
    expect(sharedArgumentProblems(graph)).toEqual([]);
    mkdirSync(dirname(argumentFilePath()), { recursive: true });
    writeFileSync(argumentFilePath(), JSON.stringify(graph, null, 2));
    // 45 000 + 512 tokens (release-0.2 ticket 09: search_ads, footprint +896 B x 4/7) + 777 (sci-skills-alignment ticket 10: the subsession tool, footprint +1359 B x 4/7) + 65 (its repair round: the subsession description, footprint +114 B x 4/7) + 1715 (sci-skills-alignment ticket 08: the argument_library tool, footprint +3002 B x 4/7) + 139 (its repair round: the tool's parameter schema got the bounds of the catalog's zod, footprint +243 B x 4/7, final footprint 86667 B) + 175 (its second repair round: the tool description tells the new read fields, footprint +306 B x 4/7, footprint 86973 B) + 328 (sci-skills-alignment ticket 05: the argument tool in the shared schema, footprint +574 B x 4/7) + 19 (its fix round: the argument prompt names read_legacy, footprint +34 B x 4/7); both tickets merged, final footprint 87581 B: the instruction and tool schemas take almost all of it
    // + 994 for sci-skills-alignment ticket 12 (the proposal tool, footprint 87581 -> 89321 B, +1740 B x 4/7; ticket 06 adds its own delta in parallel): 48730 -> 49724
    // second review of ticket 12: + 398 (footprint 89321 -> 90017 B; total delta over baseline 87581 B is +2436 B x 4/7 = +1392): 49724 -> 50122
    // third review of ticket 12: + 369 (footprint 90017 -> 90662 B; total delta over baseline 87581 B is +3081 B x 4/7 = +1761): 50122 -> 50491
    // fourth review of ticket 12: + 228 (footprint 90662 -> 91062 B, the proposal tool's description says maybeDecided items are still undecided, what an unknown waitingState means and which counts are named alike; total delta over baseline 87581 B is +3481 B x 4/7 = +1989): 50491 -> 50719
    // tickets 12 and 06 merged: + 19 for ticket 06 (the argument prompt sentence, footprint +33 B) on top of ticket 12; footprint 91062 + 33 = 91095 B, total delta over the 87581 B baseline +3514 B x 4/7 = +2008: 50719 -> 50738
    // ticket 09 (fix rounds): + 237 (footprint 91509 B, +414 B over the 91095 baseline of tickets 12 and 06 merged, x 4/7): 50738 -> 50975
    // ticket 14, cumulative over the c6003cf baseline: footprint 92042 B, +533 B over 91509, x 4/7 = +305; ticket 13 moves the same constants in parallel: add the deltas when merging: 50975 -> 51280; the smallest window of this file 50237 -> 50542
    await withWindow(Number(process.env.GAP_WINDOW ?? 51_280), async () => {
      const results: Loose[] = [];
      H.script = [
        () => ({ call: { action: "read", workId: WORK } }),
        ((context: { messages: Loose[] }) => {
          const last = context.messages.filter((m) => m.role === "toolResult").at(-1);
          results.push(JSON.parse(last?.content[0].text ?? "{}"));
          return { text: "answer" };
        }) as never,
      ];
      H.seen = [];
      const id = await start(viewing(), "read the graph");
      await until(id, ["completed", "failed", "stopped"]);
      const snapshot = await H.host.snapshot(id);
      expect({
        run: snapshot.conversation.run?.status,
        error: snapshot.conversation.run?.error,
        results,
      }).toMatchObject({
        run: "completed",
      });
      expect(results[0]).toMatchObject({ ok: false, status: "rejected" });
      expect(String(results[0]?.detail)).toContain("capacity");
    });
  }, 60_000);
});
