/**
 * Zod schemas for the M4 job runner and the `/ws` WebSocket channel.
 *
 * The job runner (decisions 13/16: hand-rolled, serial, JSON state under
 * `<dataDir>/jobs/`) executes the long library mutations — upload OCR,
 * refresh, acquisition ingest — one at a time and persists each job as JSON
 * so state survives restarts (unfinished jobs boot as `interrupted`).
 *
 * The WebSocket channel (decision 14: full-duplex WS, not SSE) broadcasts
 * every job transition plus `library.changed` / `plan.changed` /
 * `annotation.changed` (Stage 8) so the web client can live-reload.
 * Messages are JSON, one object per frame, all server → client for now
 * (the duplex half is reserved for Stage-2 agent interaction).
 */

import { z } from "zod";
import { WsAnnotationChangedSchema } from "./annotations.js";
import { WsArgumentGraphChangedSchema } from "./argument-graph.js";
import { WsArgumentChangedSchema } from "./argument-library.js";
import { WsArgumentLibraryChangedSchema } from "./argument-library-ops.js";
import {
  WsCopilotEventSchema,
  WsCopilotSubscribedSchema,
  WsCopilotViewActionSchema,
} from "./copilot.js";
import { WsExternalRequestsChangedSchema } from "./external-requests.js";
import { WsHostSwitchConfirmationSchema, WsHostTutorialResultSchema } from "./host-api.js";
import { WsIntakeChangedSchema } from "./intake.js";
import { JobKindSchema, JobStatusSchema } from "./job-status.js";
import { WsMailChangedSchema } from "./mail-events.js";
import { WsPapersChangedSchema } from "./papers.js";
import { WsPdfReadingPositionChangedSchema } from "./pdf-doc.js";
import { WsPlanChangedSchema } from "./plans.js";
import { WsProposalsChangedSchema } from "./research.js";
import { WsSettingsChangedSchema } from "./settings-api.js";
import { WsShelfChangedSchema } from "./shelf-write.js";
import { WsTextDocPublishedSchema, WsTextSourceChangedSchema } from "./text-doc.js";
import { WsWorkbenchNavigateSchema } from "./workbench-windows.js";
import { WsWriterChangedSchema } from "./writer.js";

// ---- jobs ------------------------------------------------------------------ //

/**
 * Both live in the leaf `job-status.ts` (so host-api.ts can share them without an import cycle). `JobKindSchema`: the
 * long operations the runner executes (`upload` = user LaTeX-zip attach, MS2). `JobStatusSchema` `interrupted`: the
 * job was `queued`/`running` when the server stopped; the runner rewrites it to this terminal state on boot (it is
 * never re-run — upload spool files are cleaned up with it).
 */
export { JobKindSchema, JobStatusSchema };

/** One progress entry; jobs with no intermediate milestones only have few. */
export const JobProgressSchema = z.object({
  /** ISO-8601 timestamp. */
  at: z.string(),
  message: z.string(),
});

/**
 * A job record — the on-disk JSON shape under `<dataDir>/jobs/<id>.json`,
 * the `{"job": ...}` body of the async-upload `202`, and the payload of every
 * `job.*` WS message (one shape everywhere).
 */
export const JobSchema = z.object({
  id: z.string(),
  kind: JobKindSchema,
  status: JobStatusSchema,
  /** ISO-8601 timestamps; null while not reached yet. */
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  progress: z.array(JobProgressSchema),
  /** Handler return value once `done` (e.g. `{"ref": ...}` for upload). */
  result: z.unknown().nullable(),
  /** `str(exc)` once `failed`; null otherwise. */
  error: z.string().nullable(),
  /**
   * Optional machine-readable failure class (Stage 15), e.g.
   * `"arxiv_pdf_only"` when the arXiv submission has no LaTeX source; lets
   * the web UI show targeted guidance without matching `error` prose.
   */
  errorCode: z.string().optional(),
  /**
   * What the job is for and which acquisition it is: the Work, Doc, arXiv id and format a submit names. Any value on
   * the wire and on disk; the five shapes a submit writes and the lenient reading `jobTarget` are in job-payload.ts.
   */
  payload: z.unknown().optional(),
});

// ---- WebSocket messages (server → client) ---------------------------------- //

/** Sent immediately on connect: the current job table (late-joiner catch-up). */
export const WsHelloSchema = z.object({
  type: z.literal("hello"),
  jobs: z.array(JobSchema),
});

/** Fired on every job transition / progress tick; carries the full job. */
export const WsJobEventSchema = z.object({
  type: z.enum(["job.created", "job.progress", "job.done", "job.failed"]),
  job: JobSchema,
});

/**
 * Fired after any mutation that rewrote the library (refresh / patch /
 * add-ref / upload-done / arXiv auto-ingest (Stage 15)) or when the library
 * poller spotted an external write (agent CLI, Stage 3); `cause` names the
 * trigger. M5's frontend reloads `/api/library` on this.
 */
export const WsLibraryChangedSchema = z.object({
  type: z.literal("library.changed"),
  cause: z.enum(["refresh", "patch", "add", "upload", "ingest", "external"]),
  /** ISO-8601 timestamp. */
  at: z.string(),
});

export const WsServerMessageSchema = z.discriminatedUnion("type", [
  WsCopilotEventSchema,
  WsCopilotSubscribedSchema,
  WsCopilotViewActionSchema,
  WsHelloSchema,
  WsJobEventSchema,
  WsLibraryChangedSchema,
  WsPlanChangedSchema,
  WsArgumentGraphChangedSchema,
  WsArgumentChangedSchema,
  WsArgumentLibraryChangedSchema,
  WsProposalsChangedSchema,
  WsPapersChangedSchema,
  WsAnnotationChangedSchema,
  WsWriterChangedSchema,
  WsPdfReadingPositionChangedSchema,
  WsTextSourceChangedSchema,
  WsTextDocPublishedSchema,
  WsMailChangedSchema,
  WsSettingsChangedSchema,
  WsIntakeChangedSchema,
  WsShelfChangedSchema,
  WsHostSwitchConfirmationSchema,
  WsHostTutorialResultSchema,
  WsExternalRequestsChangedSchema,
  WsWorkbenchNavigateSchema,
]);

// ---- async upload (202) ------------------------------------------------------ //

/**
 * `POST /api/library/upload` (rebuilt in MS2 for LaTeX zips) answers `202`
 * immediately with the queued job; watch `/ws` for the outcome. The legacy
 * synchronous response stays {@link UploadResponseSchema}.
 */
export const UploadAcceptedResponseSchema = z.object({
  job: JobSchema,
});

/**
 * `POST /api/library/attach-arxiv` (Stage 15) answers `202` immediately with
 * the queued arXiv-fetch job (same shape as the upload acceptance).
 */
export const AttachArxivAcceptedResponseSchema = z.object({
  job: JobSchema,
});

// --------------------------------------------------------------------------- //
// Inferred types
// --------------------------------------------------------------------------- //

export type JobKind = z.infer<typeof JobKindSchema>;
export type JobStatus = z.infer<typeof JobStatusSchema>;
export type JobProgress = z.infer<typeof JobProgressSchema>;
export type Job = z.infer<typeof JobSchema>;
export type WsHello = z.infer<typeof WsHelloSchema>;
export type WsJobEvent = z.infer<typeof WsJobEventSchema>;
export type WsLibraryChanged = z.infer<typeof WsLibraryChangedSchema>;
export type WsServerMessage = z.infer<typeof WsServerMessageSchema>;
export type UploadAcceptedResponse = z.infer<typeof UploadAcceptedResponseSchema>;
export type AttachArxivAcceptedResponse = z.infer<typeof AttachArxivAcceptedResponseSchema>;
