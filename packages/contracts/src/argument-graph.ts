/**
 * The argument graph (论证图) — Work-owned project data, ADR 0009.
 *
 * One graph per Work, stored as `<dataDir>/argument-graphs/<encoded work id>.json`
 * (core `argument-graphs/store.ts`). This module holds the shared, pure parts:
 * the `version: 1` zod schema, the write-time structural rules, and the six
 * 论证审计 findings. Web and server import the same functions.
 *
 * Structural rules (a violation is a write failure, `ArgumentGraphSchema`
 * reports it as a zod issue): ids unique; short title non-empty after trim;
 * both ends of every edge exist; no self-loop; at most one edge per
 * (from, to, role); size limits ({@link ARGUMENT_GRAPH_LIMITS}, lengths in UTF-16 code units). Cycles, a
 * missing Claim/Grounds/Warrant, an End with out-edges and a Native with
 * in-edges are NOT write failures — they are audit findings, computed from
 * the graph on demand and never persisted ({@link auditArgumentGraph}).
 */

import { z } from "zod";

// ---- Limits (user-approved 2026-10-12) ------------------------------------- //

export const ARGUMENT_GRAPH_LIMITS = {
  arguments: 500,
  edges: 5000,
  titleChars: 80,
  fieldChars: 20_000,
  sourcesPerArgument: 50,
  idChars: 64,
  /** `doc_id` and `anchor` of a source target. */
  targetChars: 512,
} as const;

const L = ARGUMENT_GRAPH_LIMITS;

/**
 * The fixed wording the server's `GET /api/works/:id/argument-graph` answers a graph file it cannot read with (HTTP 500,
 * `detail` = this prefix + ` (<kind>)`). The web view tells "corrupt" from any other server failure by it, so both ends
 * name this one constant.
 */
export const ARGUMENT_GRAPH_UNREADABLE_PREFIX = "argument graph file is unreadable";

// ---- Pieces ----------------------------------------------------------------- //

/**
 * The field-level custom rules (a refinement on a value, not a structural rule of the whole graph). Like
 * {@link ArgumentGraphStructureRule} they travel in the issue's `params.rule`, so a consumer words its own message
 * without parsing ours.
 */
export type ArgumentGraphFieldRule = "blank_title" | "target_anchor_or_page";

export const ArgumentKindSchema = z.enum(["native", "end", "normal"]);

/** Which Toulmin element the edge's source Claim plays in the target argument. */
export const ArgumentEdgeRoleSchema = z.enum(["grounds", "warrant", "backing", "rebuttal"]);

/**
 * Where a Source points. A shared-IR Doc: `doc_id` + structural `anchor`
 * (`sec-3`, `eq-2`, …); a PDF Doc: `doc_id` + `page` (1-based). Reference
 * only: never validated against the Work's Docs.
 */
export const ArgumentSourceTargetSchema = z
  .strictObject({
    doc_id: z.string().min(1).max(L.targetChars),
    anchor: z.string().min(1).max(L.targetChars).optional(),
    page: z.number().int().positive().optional(),
  })
  .refine((t) => (t.anchor === undefined) !== (t.page === undefined), {
    message: "a source target carries exactly one of anchor or page",
    params: { rule: "target_anchor_or_page" satisfies ArgumentGraphFieldRule },
  });

export const ArgumentSourceSchema = z.strictObject({
  /** Display text, e.g. `Section 3.2` (never `§`). */
  text: z.string().min(1).max(L.fieldChars),
  target: ArgumentSourceTargetSchema.optional(),
});

const field = () => z.string().max(L.fieldChars).default("");

export const ArgumentSchema = z.strictObject({
  /** Stable id; any non-empty string (agents may write their own). */
  id: z.string().min(1).max(L.idChars),
  /** Short title: required, shown on the canvas node. */
  title: z
    .string()
    .max(L.titleChars)
    .refine((s) => s.trim().length > 0, {
      message: "title must not be blank",
      params: { rule: "blank_title" satisfies ArgumentGraphFieldRule },
    }),
  claim: field(),
  grounds: field(),
  warrant: field(),
  backing: field(),
  qualifier: field(),
  rebuttal: field(),
  warrant_implicit: z.boolean().default(false),
  kind: ArgumentKindSchema.default("normal"),
  sources: z.array(ArgumentSourceSchema).max(L.sourcesPerArgument).default([]),
});

export const ArgumentEdgeSchema = z.strictObject({
  from: z.string().min(1),
  to: z.string().min(1),
  role: ArgumentEdgeRoleSchema,
});

// ---- Structural validation --------------------------------------------------- //

/** Which structural rule an issue is about (stable; consumers such as the CLI word their own message from it). */
export type ArgumentGraphStructureRule =
  | "duplicate_id"
  | "unknown_argument"
  | "self_loop"
  | "duplicate_edge";

export interface ArgumentGraphStructureIssue {
  path: (string | number)[];
  message: string;
  rule: ArgumentGraphStructureRule;
}

/** Write-time rules beyond field shapes. Returns every violation found. */
export function checkArgumentGraphStructure(graph: {
  arguments: readonly { id: string }[];
  edges: readonly { from: string; to: string; role: string }[];
}): ArgumentGraphStructureIssue[] {
  const issues: ArgumentGraphStructureIssue[] = [];
  const ids = new Set<string>();
  graph.arguments.forEach((a, i) => {
    if (ids.has(a.id)) {
      issues.push({
        path: ["arguments", i, "id"],
        message: `duplicate argument id ${a.id}`,
        rule: "duplicate_id",
      });
    }
    ids.add(a.id);
  });
  const seen = new Set<string>();
  graph.edges.forEach((e, i) => {
    for (const end of ["from", "to"] as const) {
      if (!ids.has(e[end])) {
        issues.push({
          path: ["edges", i, end],
          message: `edge ${end} refers to unknown argument ${e[end]}`,
          rule: "unknown_argument",
        });
      }
    }
    if (e.from === e.to) {
      issues.push({
        path: ["edges", i],
        message: `self-loop on argument ${e.from}`,
        rule: "self_loop",
      });
    }
    const key = JSON.stringify([e.from, e.to, e.role]);
    if (seen.has(key)) {
      issues.push({
        path: ["edges", i],
        message: `duplicate ${e.role} edge from ${e.from} to ${e.to}`,
        rule: "duplicate_edge",
      });
    }
    seen.add(key);
  });
  return issues;
}

// ---- The graph ----------------------------------------------------------------- //

/**
 * One Work's graph. `rev` is the persisted optimistic-lock version: a write
 * must carry the rev it read, and the store bumps it. A Work without a graph
 * reads as the empty graph at rev 0.
 */
export const ArgumentGraphSchema = z
  .strictObject({
    version: z.literal(1),
    rev: z.number().int().nonnegative(),
    work_id: z.string().min(1),
    arguments: z.array(ArgumentSchema).max(L.arguments),
    edges: z.array(ArgumentEdgeSchema).max(L.edges),
  })
  .superRefine((graph, ctx) => {
    for (const issue of checkArgumentGraphStructure(graph)) {
      ctx.addIssue({
        code: "custom",
        path: issue.path,
        message: issue.message,
        params: { rule: issue.rule },
      });
    }
  });

// ---- WebSocket message (server → client) ------------------------------------------ //

/**
 * Fired when the Shelf's take or a Work merge wrote an old-format graph file, or the poller spotted an external write to
 * one (the `PUT` is refused since the old format is read only; `cause: "put"` is kept so older recordings still parse).
 * No page listens to it any more (the argument view follows `argument.changed`); kept for compatibility. `work_id`
 * names the Work (the raw id, not the file-name encoding).
 */
export const WsArgumentGraphChangedSchema = z.object({
  type: z.literal("argument-graph.changed"),
  cause: z.enum(["put", "external"]).optional(),
  work_id: z.string(),
  /** ISO-8601 timestamp. */
  at: z.string(),
});

// ---- Work merge note ---------------------------------------------------------------- //

/**
 * What a Work merge (a record that matched two stored Works; the later one is
 * folded into the first) did with the absorbed Work's argument graph. Only
 * produced when the absorbed Work HAD a graph file with at least one argument
 * (a missing file or a zero-argument graph counts as "no graph" and is not
 * reported). One note per fold, in the order the folds happened.
 *
 * - `moved`: the survivor had no graph (no file, or a zero-argument one); it now
 *   holds the absorbed graph (`work_id` rewritten) at `survivor_file` and the
 *   absorbed file was removed. When the removal failed the graph is on both
 *   files and `absorbed_file_left` is true.
 * - `kept_survivor`: both had one; the survivor's file is untouched, the
 *   absorbed one stays at `absorbed_file`, not shown and not deleted. When the
 *   survivor's file could not be read (it is never overwritten), `survivor_unreadable`.
 * - `transfer_failed`: the survivor had none but the move could not be done
 *   (`error`); the absorbed graph is intact at `absorbed_file`.
 *
 * Paths: absolute from core and the CLI (a local command line); the HTTP layer
 * rewrites them relative to the data directory (`argument-graphs/<name>.json`),
 * so no response carries an absolute path. `error` is a fixed kind, never a raw
 * system message.
 */
export const ArgumentGraphMergeErrorKindSchema = z.enum([
  /** The absorbed graph file could not be read or is not a valid graph of that Work. */
  "absorbed_unreadable",
  /** The surviving Work's id cannot be used as a graph file name. */
  "survivor_name_unusable",
  /** Writing or publishing the survivor's file failed. */
  "write_failed",
]);
export const ArgumentGraphMergeNoteSchema = z.object({
  outcome: z.enum(["moved", "kept_survivor", "transfer_failed"]),
  absorbed_id: z.string(),
  survivor_id: z.string(),
  /** Location of the absorbed Work's graph file (after `moved` it no longer exists unless `absorbed_file_left`). */
  absorbed_file: z.string(),
  /** Location of the survivor's graph file; "" only when the survivor's id cannot be a file name. */
  survivor_file: z.string(),
  error: ArgumentGraphMergeErrorKindSchema.optional(),
  /** `kept_survivor` only: the survivor's file exists but could not be read, so it was not replaced. */
  survivor_unreadable: z.boolean().optional(),
  /** `moved` only: the graph is published at the survivor's name but the absorbed file could not be removed. */
  absorbed_file_left: z.boolean().optional(),
});
export type ArgumentGraphMergeNote = z.infer<typeof ArgumentGraphMergeNoteSchema>;

// ---- Audit ---------------------------------------------------------------------------- //

export type ArgumentGraph = z.infer<typeof ArgumentGraphSchema>;
export type Argument = z.infer<typeof ArgumentSchema>;
export type ArgumentEdge = z.infer<typeof ArgumentEdgeSchema>;
export type ArgumentEdgeRole = z.infer<typeof ArgumentEdgeRoleSchema>;
export type ArgumentKind = z.infer<typeof ArgumentKindSchema>;
export type ArgumentSource = z.infer<typeof ArgumentSourceSchema>;
export type ArgumentSourceTarget = z.infer<typeof ArgumentSourceTargetSchema>;
export type WsArgumentGraphChanged = z.infer<typeof WsArgumentGraphChangedSchema>;

export type ArgumentIncompleteField = "claim" | "grounds" | "warrant";

export interface ArgumentAudit {
  /**
   * 1. Cycles: one entry per strongly connected component of two or more
   * arguments (ids in graph order) with the edges inside it.
   */
  cycles: { arguments: string[]; edges: ArgumentEdge[] }[];
  /**
   * 2. Non-End arguments with no path to any End argument (edges followed
   * from → to). Empty when the graph has no End at all: `noEnd` reports that.
   */
  noPathToEnd: string[];
  /** 3. The graph has arguments but none is an End. An empty graph has no findings. */
  noEnd: boolean;
  /** 4. End arguments that have an out-edge. */
  endWithOutEdge: string[];
  /** 5. Native arguments that have an in-edge. */
  nativeWithInEdge: string[];
  /**
   * 6. Incomplete arguments: no Claim text, or Grounds / Warrant with neither
   * text nor an in-edge of that role. `warrant_implicit` does not satisfy
   * the Warrant (the inferred warrant is still written down).
   */
  incomplete: { id: string; missing: ArgumentIncompleteField[] }[];
}

/** Audit findings computed from the graph; pure, never persisted. */
export function auditArgumentGraph(graph: {
  arguments: readonly Argument[];
  edges: readonly ArgumentEdge[];
}): ArgumentAudit {
  const args = graph.arguments;
  const order = new Map(args.map((a, i) => [a.id, i]));
  const out = new Map<string, string[]>();
  const into = new Map<string, ArgumentEdge[]>();
  const outCount = new Map<string, number>();
  for (const a of args) {
    out.set(a.id, []);
    into.set(a.id, []);
    outCount.set(a.id, 0);
  }
  for (const e of graph.edges) {
    if (!order.has(e.from) || !order.has(e.to)) continue; // audit never throws on a dangling edge
    out.get(e.from)?.push(e.to);
    into.get(e.to)?.push(e);
    outCount.set(e.from, (outCount.get(e.from) ?? 0) + 1);
  }

  // 1. Cycles: Tarjan SCC, iterative (500 arguments but a chain can be deep).
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  let counter = 0;
  for (const root of args) {
    if (index.has(root.id)) continue;
    const work: { id: string; next: number }[] = [{ id: root.id, next: 0 }];
    index.set(root.id, counter);
    low.set(root.id, counter);
    counter++;
    stack.push(root.id);
    onStack.add(root.id);
    while (work.length > 0) {
      const frame = work[work.length - 1] as { id: string; next: number };
      const succ = out.get(frame.id) as string[];
      if (frame.next < succ.length) {
        const w = succ[frame.next++] as string;
        if (!index.has(w)) {
          index.set(w, counter);
          low.set(w, counter);
          counter++;
          stack.push(w);
          onStack.add(w);
          work.push({ id: w, next: 0 });
        } else if (onStack.has(w)) {
          low.set(frame.id, Math.min(low.get(frame.id) as number, index.get(w) as number));
        }
      } else {
        work.pop();
        const parent = work[work.length - 1];
        if (parent) {
          low.set(parent.id, Math.min(low.get(parent.id) as number, low.get(frame.id) as number));
        }
        if (low.get(frame.id) === index.get(frame.id)) {
          const comp: string[] = [];
          let w: string;
          do {
            w = stack.pop() as string;
            onStack.delete(w);
            comp.push(w);
          } while (w !== frame.id);
          components.push(comp);
        }
      }
    }
  }
  const byOrder = (a: string, b: string) => (order.get(a) as number) - (order.get(b) as number);
  const cycles = components
    .filter((c) => c.length > 1)
    .map((c) => c.slice().sort(byOrder))
    .sort((a, b) => byOrder(a[0] as string, b[0] as string))
    .map((ids) => {
      const set = new Set(ids);
      return {
        arguments: ids,
        edges: graph.edges.filter((e) => set.has(e.from) && set.has(e.to)),
      };
    });

  // 2/3. Reachability to an End: reverse BFS from every End.
  const ends = args.filter((a) => a.kind === "end");
  const reaches = new Set<string>(ends.map((a) => a.id));
  const queue = [...reaches];
  while (queue.length > 0) {
    const id = queue.pop() as string;
    for (const e of into.get(id) ?? []) {
      if (!reaches.has(e.from)) {
        reaches.add(e.from);
        queue.push(e.from);
      }
    }
  }
  // Without any End the graph-level `noEnd` says it all; listing every
  // argument as "no path" would only repeat it (approved prototype).
  const noPathToEnd =
    ends.length === 0
      ? []
      : args.filter((a) => a.kind !== "end" && !reaches.has(a.id)).map((a) => a.id);

  // 4/5. End with an out-edge, Native with an in-edge.
  const endWithOutEdge = ends.filter((a) => (outCount.get(a.id) ?? 0) > 0).map((a) => a.id);
  const nativeWithInEdge = args
    .filter((a) => a.kind === "native" && (into.get(a.id) ?? []).length > 0)
    .map((a) => a.id);

  // 6. Incomplete.
  const incomplete: ArgumentAudit["incomplete"] = [];
  for (const a of args) {
    const missing: ArgumentIncompleteField[] = [];
    const roles = new Set((into.get(a.id) ?? []).map((e) => e.role));
    if (a.claim.trim() === "") missing.push("claim");
    if (a.grounds.trim() === "" && !roles.has("grounds")) missing.push("grounds");
    if (a.warrant.trim() === "" && !roles.has("warrant")) missing.push("warrant");
    if (missing.length > 0) incomplete.push({ id: a.id, missing });
  }

  return {
    cycles,
    noPathToEnd,
    noEnd: args.length > 0 && ends.length === 0,
    endWithOutEdge,
    nativeWithInEdge,
    incomplete,
  };
}
