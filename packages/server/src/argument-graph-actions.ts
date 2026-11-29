/**
 * Argument-graph reads (ADR 0009): a thin wrapper over the core store. The old format is read only since the page moved
 * to the shared schema; the store's other writers are the Shelf's take and the Work merge (their own seams).
 */

import type { ArgumentGraph } from "@argelanderspace/contracts";
import { loadArgumentGraph } from "@argelanderspace/core";

export function readArgumentGraph(dataDir: string, workId: string): ArgumentGraph {
  return loadArgumentGraph(dataDir, workId);
}
