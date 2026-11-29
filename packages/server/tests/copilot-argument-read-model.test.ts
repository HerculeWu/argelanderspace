/**
 * The `argument read` protocol against a model that does only what the notes say (argument graph ticket 09, review round
 * B; moved to the shared schema by sci-skills alignment ticket 05). Many files (none, normal, card-heavy, edge-dense, the
 * 500-card worst case, huge cards, Chinese and escape-dense text) x many rooms x the whole file and `ids` forms: the walk
 * always ends, every call that has something left delivers something new, nothing is read twice, the assembled result
 * equals the file on disk exactly, and no result is larger than the room it was given (UTF-8 bytes as the history counts
 * them). A room too small for the smallest part gets an honest `capacity` gap, never a result the window would have to
 * withdraw.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type SharedArgumentFile, sharedArgumentProblems } from "@argelanderspace/contracts";
import { describe, expect, test, vi } from "vitest";
import { ArgumentUndoRegistry, createArgumentTool } from "../src/copilot-argument-tool.js";
import { AsyncLock } from "../src/lock.js";
import { type Loose, walk } from "./argument-read-model.js";

// Each call would parse a file of megabytes from disk again: the first read is the disk's, the rest are the same object.
const CACHE = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@argelanderspace/core", async (original) => {
  const real = await original<Loose>();
  return {
    ...real,
    readArgumentFolder: (dir: string, key: string) => {
      const at = `${dir}\u0000${key}`;
      if (!CACHE.has(at)) CACHE.set(at, real.readArgumentFolder(dir, key));
      return CACHE.get(at);
    },
  };
});

const dataDir = mkdtempSync(join(tmpdir(), "arg-read-model-"));
const works = new Map<string, { id: string; title: string; citeKey: string; docIds: string[] }>();
let ROOM: number | undefined;
const deps = () => ({
  dataDir,
  lock: new AsyncLock(),
  onChanged: () => {},
  work: (id: string) => works.get(id) ?? null,
  undo: new ArgumentUndoRegistry(),
});
const tool = createArgumentTool({
  admitting: () => true,
  argument: deps(),
  viewAction: async () => ({ kind: "none" }) as never,
  budget: () => ROOM as number,
} as never);
const toolNoRoom = createArgumentTool({
  admitting: () => true,
  argument: deps(),
  viewAction: async () => ({ kind: "none" }) as never,
} as never);
let calls = 0;
const caller = async (params: Loose): Promise<string> => {
  const t = ROOM === undefined ? toolNoRoom : tool;
  const result = (await (t as Loose).execute(`c${calls++}`, params)) as Loose;
  return result.content[0].text as string;
};

const pattern = (tag: string, length: number) => {
  let out = "";
  for (let i = 0; out.length < length; i++) out += `${tag}${i}-`;
  return out.slice(0, length);
};
const repeatTo = (unit: string, length: number) =>
  unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
/** A card id: the schema allows lowercase letters, digits and hyphens after the kind's letter. */
const cid = (s: string) => `r-${s}`;
const A = (id: string, extra: Loose = {}) => ({
  id,
  kind: "result",
  title: `Title ${id}`.slice(0, 80),
  claim: `Claim ${id}`,
  grounds: [{ text: `Grounds ${id}`, source: "Section 1" }],
  warrant: `Warrant ${id}`,
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: [],
  cites: [],
  ...extra,
});
const END = {
  ...A("e-main", { kind: "end" }),
  rank: "main",
  sentence: "The main sentence.",
  reader: "The main reader line.",
};
const roles = ["grounds", "warrant", "backing", "rebuttal"] as const;
function pairs(ids: string[], count: number) {
  const out: Loose[] = [];
  outer: for (const role of roles)
    for (let d = 1; d < ids.length; d++)
      for (let i = 0; i < ids.length; i++) {
        if (out.length >= count) break outer;
        out.push({ from: ids[i], to: ids[(i + d) % ids.length], role });
      }
  return out;
}
const sources = (k: number, len: number, tag: string) =>
  Array.from({ length: k }, (_, i) => pattern(`${tag}${i}s`, len));
const grounds = (k: number, len: number, tag: string) =>
  Array.from({ length: k }, (_, i) => ({
    text: pattern(`${tag}${i}g`, len),
    source: pattern("s", 40),
  }));
const huge = (id: string, fieldLen = 20000, nSources = 50, sourceLen = 20000) =>
  A(id, {
    claim: pattern("c", fieldLen),
    grounds: grounds(3, fieldLen, "g"),
    warrant: pattern("w", fieldLen),
    backing: pattern("b", fieldLen),
    qualifier: pattern("q", fieldLen),
    rebuttal: pattern("r", fieldLen),
    sources: sources(nSources, sourceLen, id.slice(2, 5)),
  });
const CJK = "观测数据表明潮汐尾的形状与理论预言不符，";
const DENSE = '\u0000\u0001"\\\n\t';

interface Case {
  key: string;
  workId: string;
  file: SharedArgumentFile | null;
  ids: string[][];
}
let counter = 0;
/** `args` and `edges` as the file's; the main End is added, so the file is valid. `null` args: the Work has no file. */
function make(
  args: Loose[] | null,
  edges: Loose[],
  over: { title?: string; docs?: string[]; ids?: string[][] } = {}
): Case {
  const key = `case${counter++}`;
  const workId = `w:${key}`;
  works.set(workId, {
    id: workId,
    title: over.title ?? `Work ${workId}`,
    citeKey: key,
    docIds: over.docs ?? ["d1", "d2"],
  });
  let file: SharedArgumentFile | null = null;
  if (args !== null) {
    file = {
      version: 1,
      paper: { id: key, title: "A paper" },
      arguments: [...args, END],
      figures: [],
      edges,
    } as unknown as SharedArgumentFile;
    expect(sharedArgumentProblems(file).slice(0, 3)).toEqual([]);
    mkdirSync(join(dataDir, "argument-library", key), { recursive: true });
    writeFileSync(join(dataDir, "argument-library", key, "argument.json"), JSON.stringify(file));
  }
  return { key, workId, file, ids: over.ids ?? [] };
}
const seq = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => cid(`${prefix}${i}`));

const cases: Record<string, () => Case> = {
  noFile: () => make(null, [], { ids: [["r-ghost"], ["r-g1", "r-g2", "r-g1"]] }),
  normal: () => {
    const ids = seq("a", 12);
    return make(
      ids.map((i) => A(i)),
      ids.slice(1).map((id, i) => ({ from: id, to: ids[i], role: "grounds" })),
      {
        ids: [
          [ids[3] as string, "r-ghost", ids[1] as string, ids[3] as string, ids[11] as string],
          ids,
        ],
      }
    );
  },
  argsHeavy: () => {
    const ids = seq("m", 200);
    return make(
      ids.map((i) => A(i, { claim: pattern(i, 1500), grounds: grounds(1, 300, "g") })),
      pairs(ids, 900),
      {
        ids: [
          ids.slice(0, 50),
          [...ids.slice(100, 120), "r-nope1", ...ids.slice(0, 20), "r-nope2", ids[100] as string],
        ],
      }
    );
  },
  denseEdges: () => {
    const ids = seq("d", 40);
    return make(
      ids.map((i) => A(i)),
      pairs(ids, 5000),
      { ids: [ids.slice(0, 30), [ids[0] as string]] }
    );
  },
  worst500: () => {
    const ids = Array.from(
      { length: 499 },
      (_, i) => `r-${"n".repeat(50)}${String(i).padStart(4, "0")}`
    );
    return make(
      ids.map((i, k) =>
        A(i, {
          title: "t".repeat(80),
          claim: pattern("c", 1500 + (k % 7) * 300),
          grounds: grounds(1, 900, "g"),
          warrant: pattern("w", 700),
          sources: sources(k % 4, 120, "x"),
        })
      ),
      pairs(ids, 5000),
      {
        title: "T".repeat(5000),
        docs: Array.from({ length: 300 }, (_, i) => `doc-${i}-${"d".repeat(400)}`),
        ids: [ids.slice(100, 150), ids.slice(0, 50).reverse()],
      }
    );
  },
  withHuge: () => {
    const ids = ["s0", "huge1", "s2", "s3", "huge2", "s5", "s6", "s7"].map(cid);
    return make(
      ids.map((i) =>
        i === "r-huge1"
          ? huge(i)
          : i === "r-huge2"
            ? huge(i, 9000, 30, 4000)
            : A(i, { claim: pattern(i, 800) })
      ),
      pairs(ids, 60),
      { ids: [["r-huge1"], ["r-s0", "r-huge2", "r-ghost", "r-huge1", "r-s7"]] }
    );
  },
  astral: () => {
    const big = "\u{1d465}".repeat(4000) + DENSE.repeat(800) + "论证".repeat(2000);
    return make(
      [
        A("r-u0"),
        A("r-u1", {
          claim: big,
          grounds: [
            { text: `a${big}`, source: big },
            { text: `b${big}`, source: "Section 2" },
          ],
          warrant: `ab${big}`,
          backing: `abc${big}`,
          sources: [`x${big}`, big],
        }),
        A("r-u2"),
      ],
      pairs(["r-u0", "r-u1", "r-u2"], 6),
      { ids: [["r-u1"]] }
    );
  },
  // Chinese: three bytes a character. 12 cards of 3000 characters filled a 90 000-token window before the ruler was bytes.
  cjk12: () => {
    const ids = seq("c", 12);
    return make(
      ids.map((i) =>
        A(i, {
          title: `论证 ${i}`,
          claim: repeatTo(CJK, 3000),
          grounds: [{ text: repeatTo(CJK, 1200), source: "第三节" }],
          warrant: repeatTo(CJK, 800),
        })
      ),
      ids.slice(1).map((id, i) => ({ from: id, to: ids[i], role: "grounds" })),
      { title: "关于潮汐尾的论证".repeat(40), ids: [ids.slice(0, 6)] }
    );
  },
  cjkHuge: () => {
    const text = (n: number) => repeatTo(`${CJK}\u{1f600}"\n`, n);
    return make(
      [
        A("r-z0", { claim: text(800) }),
        A("r-zhuge", {
          title: "极大的论证",
          claim: text(20000),
          grounds: [{ text: text(20000), source: text(500) }],
          warrant: text(20000),
          sources: Array.from({ length: 20 }, (_, i) => text(6000 + i)),
        }),
        A("r-z2", { claim: text(800) }),
      ],
      pairs(["r-z0", "r-zhuge", "r-z2"], 6),
      { ids: [["r-zhuge"]] }
    );
  },
  escapeDense: () => {
    const ids = seq("e", 30);
    return make(
      ids.map((i) =>
        A(i, {
          claim: repeatTo(DENSE, 3000),
          grounds: [{ text: repeatTo(`"quoted" \\ \n`, 2000), source: "Section 1" }],
        })
      ),
      pairs(ids, 200),
      { ids: [ids.slice(0, 10)] }
    );
  },
};

// 3000 and 12000 are rooms too small for much of anything: a gap is the honest answer there. The rest must always read.
const ROOMS: (number | undefined)[] = [3_000, 12_000, 30_000, 60_000, 200_000, 400_000, undefined];
const MUST_READ_FROM = 12_000;

describe("a model that does only what the notes say reads every file, in every room, to the end", () => {
  let groups = 0;
  for (const [name, build] of Object.entries(cases)) {
    test(name, async () => {
      const { workId, file, ids: idForms } = build();
      const arguments_ = file?.arguments ?? [];
      const failures: string[] = [];
      for (const room of ROOMS)
        for (const named of [undefined, ...idForms]) {
          ROOM = room;
          const report = await walk(caller, workId, room, named);
          groups++;
          const label = `${name} room=${room ?? "none"} ${named ? `ids(${named.length})` : "all"}`;
          if (report.gap) {
            // a gap is only honest when the room really cannot hold the smallest part, and only in a tiny room
            if (room === undefined || room >= MUST_READ_FROM)
              failures.push(
                `${label}: gap in a room that must read: ${report.gap.detail.slice(0, 200)}`
              );
            else if (report.gap.bytes < room - 8)
              failures.push(`${label}: gap of ${report.gap.bytes} in a room of ${room}`);
            continue;
          }
          if (!report.ok) {
            failures.push(`${label}: ${report.problems.join(" | ").slice(0, 700)}`);
            continue;
          }
          const byId = new Map(arguments_.map((a) => [a.id, a]));
          const uniq = named ? [...new Set(named)] : undefined;
          const wantArgs = uniq
            ? uniq.filter((i) => byId.has(i)).map((i) => byId.get(i))
            : arguments_;
          const wantMissing = uniq ? uniq.filter((i) => !byId.has(i)) : [];
          const touching = named ? new Set(named) : undefined;
          const edges = file?.edges ?? [];
          const wantEdges = touching
            ? edges.filter((e) => touching.has(e.from) || touching.has(e.to))
            : edges;
          try {
            expect(report.got.arguments).toEqual(wantArgs);
            expect(report.got.notFound).toEqual(wantMissing);
            expect(report.got.edges).toEqual(wantEdges);
            expect(report.repeats).toBe(0);
            expect(report.emptyCalls).toBe(0);
          } catch (error) {
            failures.push(`${label}: ${String((error as Error).message).slice(0, 400)}`);
          }
        }
      expect(failures).toEqual([]);
      expect(groups).toBeGreaterThan(0);
    }, 300_000);
  }
});

describe("what the model does, summed over the worst files", () => {
  test("a 200-card x 1500-character, 900-edge file needs a handful of calls, none of them empty", async () => {
    const ids = seq("m", 200);
    const { workId } = make(
      ids.map((i) => A(i, { claim: pattern(i, 1500) })),
      pairs(ids, 900)
    );
    ROOM = undefined;
    const report = await walk(caller, workId, undefined, undefined);
    expect(report.problems).toEqual([]);
    expect(report.calls).toBeLessThan(10);
    expect(report.emptyCalls).toBe(0);
  });
  test("100 cards x 800 characters with 1600 edges ends in a 20 000-byte room", async () => {
    const ids = seq("q", 100);
    const { workId } = make(
      ids.map((i) => A(i, { claim: pattern(i, 800) })),
      pairs(ids, 1600)
    );
    ROOM = 20_000;
    const report = await walk(caller, workId, 20_000, undefined, 500);
    expect(report.problems).toEqual([]);
    expect(report.got.edges).toHaveLength(1600);
    expect(report.repeats).toBe(0);
    ROOM = undefined;
  });
});
