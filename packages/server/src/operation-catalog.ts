/**
 * Execution of the operation catalog (contracts `operation-catalog.ts`; ADR 0015, release-0.2 ticket 01): one handler
 * per catalog entry, run by the Copilot tool and by the CLI. A handler is the business code itself
 * (`readLibrary`, `applyLibraryOperation`), so both entrances give the same answer. Adding a catalog entry without a
 * handler here is a type error (`OperationHandlers` is keyed by every catalog id).
 */
import {
  ARGUMENT_TARGET_REFUSAL,
  type CatalogOperation,
  type ExternalRequestClient,
  OPERATION_CATALOG,
  type OperationDef,
  type OperationId,
} from "@argelanderspace/contracts";
import { acquireContext, runAttachArxivOperation } from "./acquisition-operations.js";
import { ARGUMENT_LIBRARY_HANDLERS } from "./argument-library-catalog-handlers.js";
import type { ArgumentLibraryDeps } from "./argument-library-operations.js";
import {
  runArgumentCheck,
  runArgumentEdit,
  runArgumentRead,
  runArgumentReadLegacy,
  runArgumentReadReading,
  runArgumentReplace,
  runArgumentWriteReading,
} from "./argument-operations.js";
import type { ArgumentOpDeps } from "./copilot-argument-tool.js";
import type { ReaderOpDeps } from "./copilot-reader-tool.js";
import { exploreSeed, searchAds } from "./discovery-actions.js";
import { runDeleteDocOperation } from "./doc-delete-operation.js";
import type { ExternalAsk, ExternalCardFields } from "./external-requests.js";
import {
  applyAcquireArxivPdf,
  applyAttachLocalPdf,
  applyLibraryImport,
  applyLibraryOperation,
  type LibraryOpDeps,
  listAdsLibraries,
  readAdsLibrary,
  readJobs,
  readLibrary,
} from "./library-actions.js";
import { runNavigationOperation } from "./navigation-operation.js";
import {
  paperOpCheck,
  paperOpEdit,
  paperOpJudgements,
  paperOpList,
  paperOpRead,
  paperOpShape,
} from "./paper-catalog-operations.js";
import { NO_PAPERS } from "./paper-operations.js";
import { runPaperReplace } from "./paper-replace.js";
import {
  CATALOG_PDF_SCOPE,
  runPdfWrite,
  runReaderRead,
  runReaderWrite,
  runReadImage,
  runReadPageImage,
  runReadSvgImage,
  runTextReadSource,
  type TextSourceReader,
} from "./reader-operations.js";
import {
  NO_RESEARCH,
  proposalList,
  proposalRead,
  type ResearchOpDeps,
} from "./research-operations.js";
import { PROPOSAL_WRITE_HANDLERS } from "./research-write-operations.js";
import { runSciOperation, type SciScriptRunner } from "./sci-scripts.js";
import type { NavigationPort } from "./workbench-windows.js";

/**
 * Where an operation with `confirm: "card"` puts its card for the real user (release-0.2 ticket 04). Only the running
 * workbench has one (the external requests queue); the in-process runtime of a CLI command has none, so such an
 * operation refuses there instead of running unconfirmed.
 */
export interface OperationConfirmPort {
  /** `null`: too many cards already wait. */
  ask(input: {
    card: ExternalCardFields;
    client?: ExternalRequestClient | undefined;
    signal?: AbortSignal | undefined;
  }): Promise<ExternalAsk> | null;
}

/** What handlers may use. Domains add their deps here as the catalog grows. */
export interface OperationRuntime {
  library: LibraryOpDeps;
  /** The argument graph store (release-0.2 ticket 08): its own lock, Work lookup, change notice and undo memory. */
  argument?: ArgumentOpDeps;
  /** Present in the running workbench only. */
  confirm?: OperationConfirmPort;
  /** Present in the running workbench only: opens somewhere in its most recently active window (ticket 05). */
  navigate?: NavigationPort;
  /**
   * The Reader's data seam (release-0.2 ticket 07): the annotations access path, the PDF access path and the reads of
   * a Doc. The workbench passes the one its Copilot `reader` tool uses; a CLI command in its own process builds the
   * same seam over its own locks (`createReaderOps`).
   */
  reader?: ReaderOpDeps;
  /** The text Doc service's source read (release-0.2 ticket 07). */
  text?: TextSourceReader;
  /**
   * Runs the bundled research skills' scripts (sci-skills-alignment ticket 03): the workbench's, or the one a CLI command
   * makes for itself. A runtime without one answers `unavailable`.
   */
  sci?: SciScriptRunner;
  /** The Project's argument library (sci-skills-alignment ticket 08): link list, rebuild, lookups. Absent: those operations answer `unavailable`. */
  argumentLibrary?: ArgumentLibraryDeps;
  /** The Project folder's `proposals/` for the `proposal` operations (sci-skills-alignment ticket 12). Absent: they answer `unavailable`. */
  research?: ResearchOpDeps;
  /** Cancels a read that is waiting on ADS (the Copilot's Stop); a CLI request's abort comes as `OperationCall.signal`. */
  signal?: AbortSignal | undefined;
  /**
   * The longest an acquisition operation waits for its job before answering `pending` (the job goes on). Absent: the
   * acquisition port's own bound. The workbench's route sets one below the HTTP client's header timeout; the in-process
   * runtime sets none and waits for the end (`docs/operation-catalog.md`, "Long tasks without a workbench").
   */
  jobWaitMs?: number;
}

/** Who asked and whether they are still there; given by the operation route, absent for a Copilot tool call. */
export interface OperationCall {
  client?: ExternalRequestClient | undefined;
  /** Aborts when the asker leaves (the CLI's Ctrl-C, a lost connection, the workbench closing). */
  signal?: AbortSignal | undefined;
}

type ParamsOf<Id extends OperationId> = Extract<CatalogOperation, { id: Id }>["params"]["_output"];

/** The Paper operations' deps: the Project folder (the `research` deps) and the runtime's script runner. */
const papersOf = (runtime: OperationRuntime) => ({
  projectRoot: (runtime.research as ResearchOpDeps).projectRoot,
  dataDir: (runtime.research as ResearchOpDeps).dataDir,
  sci: runtime.sci,
});

/**
 * The argument operations that take a Work (`workId`) or a Paper (`paper`): exactly one. The parameter rule refuses anything
 * else at every entrance; this answers the same way for a caller that skipped it.
 */
async function onTarget(
  runtime: OperationRuntime,
  params: { workId?: string | undefined; paper?: string | undefined },
  run: {
    work: () => unknown;
    paper: (deps: ReturnType<typeof papersOf>) => unknown;
  }
): Promise<unknown> {
  if ((params.workId === undefined) === (params.paper === undefined))
    return { ok: false, status: "unsupported", detail: ARGUMENT_TARGET_REFUSAL };
  if (params.paper === undefined) return run.work();
  return runtime.research ? run.paper(papersOf(runtime)) : NO_PAPERS;
}

const editOf = (
  runtime: OperationRuntime,
  action: "create" | "update" | "delete" | "add_edge" | "remove_edge",
  params: { workId?: string | undefined; paper?: string | undefined }
) =>
  onTarget(runtime, params, {
    work: () => runArgumentEdit(runtime, { action, ...params } as never),
    paper: (deps) => paperOpEdit(deps, action, params as never),
  });

export type OperationHandlers = {
  [Id in OperationId]: (
    runtime: OperationRuntime,
    params: ParamsOf<Id>,
    call: OperationCall
  ) => Promise<unknown>;
};

export const OPERATION_HANDLERS: OperationHandlers = {
  "library.read": (runtime, params) => readLibrary(runtime.library, { action: "read", ...params }),
  "library.set_main_doc": (runtime, params) =>
    applyLibraryOperation(runtime.library, { action: "set_main_doc", ...params }),
  "library.delete_doc": (runtime, params, call) => runDeleteDocOperation(runtime, params, call),
  "workspace.open_doc": (runtime, params, call) =>
    runNavigationOperation(runtime, { op: "workspace.open_doc", params }, call),
  "library.open_work": (runtime, params, call) =>
    runNavigationOperation(runtime, { op: "library.open_work", params }, call),
  "argument.open": (runtime, params, call) =>
    runNavigationOperation(runtime, { op: "argument.open", params }, call),
  "library.import_works": (runtime, params) =>
    applyLibraryImport(runtime.library, { action: "import_works", ...params }),
  "library.attach_local_pdf": (runtime, params, call) =>
    applyAttachLocalPdf(
      runtime.library,
      { action: "attach_local_pdf", ...params },
      acquireContext(runtime, call)
    ),
  "library.list_ads_libraries": (runtime, _params, call) =>
    listAdsLibraries(runtime.library, call.signal ?? runtime.signal),
  "library.read_ads_library": (runtime, params, call) =>
    readAdsLibrary(
      runtime.library,
      { action: "read_ads_library", ...params },
      call.signal ?? runtime.signal
    ),
  "library.acquire_arxiv_pdf": (runtime, params, call) =>
    applyAcquireArxivPdf(runtime.library, params.refId, acquireContext(runtime, call)),
  "library.attach_arxiv": (runtime, params, call) => runAttachArxivOperation(runtime, params, call),
  "library.read_jobs": (runtime, params) =>
    Promise.resolve(readJobs(runtime.library, { action: "read_jobs", ...params })),
  "discovery.search_ads": (runtime, params, call) =>
    searchAds(runtime.library, params, call?.signal ?? runtime.signal),
  "discovery.explore": (runtime, params, call) =>
    exploreSeed(runtime.library, params, call?.signal ?? runtime.signal),
  "argument.read": async (runtime, params) =>
    onTarget(runtime, params, {
      work: () => runArgumentRead(runtime, { action: "read", ...params } as never),
      paper: (deps) => paperOpRead(deps, params as never),
    }),
  "argument.create": (runtime, params) => editOf(runtime, "create", params),
  "argument.update": (runtime, params) => editOf(runtime, "update", params),
  "argument.delete": (runtime, params) => editOf(runtime, "delete", params),
  "argument.undo_delete": (runtime, params) =>
    runArgumentEdit(runtime, { action: "undo_delete", ...params }),
  "argument.add_edge": (runtime, params) => editOf(runtime, "add_edge", params),
  "argument.remove_edge": (runtime, params) => editOf(runtime, "remove_edge", params),
  "argument.replace": (runtime, params, call) =>
    onTarget(runtime, params, {
      work: () => runArgumentReplace(runtime, { action: "replace", ...params } as never, call),
      paper: () => runPaperReplace(runtime, { action: "replace", ...params } as never, call),
    }),
  "argument.clear": (runtime, params, call) =>
    onTarget(runtime, params, {
      work: () => runArgumentReplace(runtime, { action: "clear", ...params } as never, call),
      paper: () => runPaperReplace(runtime, { action: "clear", ...params } as never, call),
    }),
  "argument.read_reading": async (runtime, params) => runArgumentReadReading(runtime, params),
  "argument.write_reading": (runtime, params) =>
    runArgumentWriteReading(runtime, { action: "write_reading", ...params }),
  "argument.check": (runtime, params, call) =>
    onTarget(runtime, params, {
      work: () =>
        runArgumentCheck(runtime, params as { workId: string }, call?.signal ?? runtime.signal),
      paper: (deps) =>
        paperOpCheck(deps, params as { paper: string }, call?.signal ?? runtime.signal),
    }),
  "argument.read_legacy": async (runtime, params) => runArgumentReadLegacy(runtime, params),
  "argument.papers": async (runtime, params) =>
    runtime.research ? paperOpList(papersOf(runtime), params) : NO_PAPERS,
  "argument.shape": async (runtime, params, call) =>
    runtime.research
      ? paperOpShape(papersOf(runtime), params, call.signal ?? runtime.signal)
      : NO_PAPERS,
  "argument.judgements": async (runtime, params, call) =>
    runtime.research
      ? paperOpJudgements(papersOf(runtime), params, call.signal ?? runtime.signal)
      : NO_PAPERS,
  "reader.read": (runtime, params) => runReaderRead(readerOf(runtime), params),
  "reader.read_image": (runtime, params) => runReadImage(readerOf(runtime), params),
  "reader.read_svg_image": (runtime, params) => runReadSvgImage(readerOf(runtime), params),
  "reader.read_page_image": (runtime, params) => runReadPageImage(readerOf(runtime), params),
  "text.read_source": async (runtime, params) => {
    if (!runtime.text) throw new Error("this runtime has no text Doc service");
    return runTextReadSource(runtime.text, params);
  },
  ...ARGUMENT_LIBRARY_HANDLERS,
  ...PROPOSAL_WRITE_HANDLERS,
  "proposal.list": async (runtime, params) =>
    runtime.research ? proposalList(runtime.research, params) : NO_RESEARCH,
  "proposal.read": async (runtime, params) =>
    runtime.research ? proposalRead(runtime.research, params) : NO_RESEARCH,
  "sci.run_script": (runtime, params, call) =>
    runSciOperation(runtime.sci, "run_script", params, call.signal ?? runtime.signal),
  "sci.run_script_write": (runtime, params, call) =>
    runSciOperation(runtime.sci, "run_script_write", params, call.signal ?? runtime.signal),
  "reader.create_annotation": async (runtime, params) =>
    (await runReaderWrite(readerOf(runtime), { action: "create_annotation", ...params })).payload,
  "reader.update_annotation": async (runtime, params) =>
    (await runReaderWrite(readerOf(runtime), { action: "update_annotation", ...params })).payload,
  "reader.delete_annotation": async (runtime, params) =>
    (await runReaderWrite(readerOf(runtime), { action: "delete_annotation", ...params })).payload,
  "reader.create_pdf_annotation": async (runtime, params) =>
    (
      await runPdfWrite(
        readerOf(runtime),
        { action: "create_pdf_annotation", ...params },
        CATALOG_PDF_SCOPE
      )
    ).payload,
  "reader.update_pdf_annotation": async (runtime, params) =>
    (
      await runPdfWrite(
        readerOf(runtime),
        { action: "update_pdf_annotation", ...params },
        CATALOG_PDF_SCOPE
      )
    ).payload,
  "reader.delete_pdf_annotation": async (runtime, params) =>
    (
      await runPdfWrite(
        readerOf(runtime),
        { action: "delete_pdf_annotation", ...params },
        CATALOG_PDF_SCOPE
      )
    ).payload,
};

/** The Reader seam of a runtime; a runtime made without one cannot run the reading and annotation operations. */
function readerOf(runtime: OperationRuntime): ReaderOpDeps {
  if (!runtime.reader) throw new Error("this runtime has no Reader data");
  return runtime.reader;
}

/** Run a cataloged operation with params already parsed by its catalog entry. */
export function runCatalogOperation(
  runtime: OperationRuntime,
  id: OperationId,
  params: Record<string, unknown>,
  call: OperationCall = {}
): Promise<unknown> {
  const handler = OPERATION_HANDLERS[id] as (
    runtime: OperationRuntime,
    params: Record<string, unknown>,
    call: OperationCall
  ) => Promise<unknown>;
  return handler(runtime, params, call);
}

/** The catalog entry of `id`, or undefined for an id that is not cataloged. */
export function findCatalogOperation(id: string): OperationDef | undefined {
  return (OPERATION_CATALOG as readonly OperationDef[]).find((op) => op.id === id);
}

/**
 * Validate parameters against the entry: the parsed object, or the one-line detail every entrance reports the same way
 * (the CLI before it runs or routes anything, the workbench's operation route again on arrival).
 */
export function parseOperationParams(
  op: OperationDef,
  raw: unknown
): { ok: true; params: Record<string, unknown> } | { ok: false; detail: string } {
  const parsed = op.params.safeParse(raw);
  if (parsed.success) {
    const refused = op.rule?.(parsed.data as Record<string, unknown>) ?? null;
    if (refused === null) return { ok: true, params: parsed.data as Record<string, unknown> };
    return { ok: false, detail: `(parameters): ${refused}` };
  }
  return {
    ok: false,
    detail: parsed.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".") || "(parameters)"}: ${issue.message}`)
      .join("; "),
  };
}
