import { fetchArgumentFile } from "../api/argument";
import { fetchArgumentGraph } from "../api/argument-graph";

/**
 * What a Work has as an argument graph in this project, for the Shelf's dialogs (sci-skills-alignment ticket 07): the Work's
 * own `argument.json` in the shared schema, or only a graph in the old format (read only, never converted), or none. A read
 * that cannot be made is its own answer, `unreadable`: it is never taken for "no graph".
 */
export type LocalGraph =
  | { state: "shared"; count: number }
  | { state: "legacy"; count: number }
  | { state: "none" }
  | { state: "unreadable" };

export async function localGraphOf(workId: string, signal?: AbortSignal): Promise<LocalGraph> {
  const file = await fetchArgumentFile(workId, signal);
  // The dialog that asked is gone (its effect aborted this read): no second request is sent for nobody
  if (signal?.aborted) throw new DOMException("aborted", "AbortError");
  if (file.kind === "ok" && file.read.argument !== null)
    return { state: "shared", count: file.read.argument.arguments.length };
  // No shared-schema graph (or the Work cannot have a folder: no cite key yet): look for an old-format one
  if (file.kind !== "ok" && file.kind !== "not-found" && file.kind !== "unusable") return { state: "unreadable" };
  const legacy = await fetchArgumentGraph(workId, signal);
  if (legacy.kind === "ok") return legacy.graph.arguments.length > 0 ? { state: "legacy", count: legacy.graph.arguments.length } : { state: "none" };
  if (legacy.kind === "not-found") return { state: "none" };
  return { state: "unreadable" };
}
