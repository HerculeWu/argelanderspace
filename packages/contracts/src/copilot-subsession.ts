import { z } from "zod";
import type { CopilotMessage } from "./copilot.js";

/**
 * A Copilot sub-session (sci-skills-alignment ticket 10, contract "与 sci-skills 对齐" clause 6): one brief handed to a
 * fresh context, the final text coming back as the report. The main conversation's history keeps only the brief (the
 * tool call) and the report (its result); the sub-session's own steps are a separate record, shown on demand.
 */
export const SUBSESSION_TOOL_NAME = "subsession";
export const SUBSESSION_STATUSES = [
  "running",
  /** A confirmation card of the sub-session waits for the user. */
  "waiting-for-user",
  "completed",
  /** The user's Stop ended it. */
  "stopped",
  "failed",
  /** The service ended while it ran: its result is unknown and it is never rerun by itself. */
  "interrupted",
  /** Its last reply hit the model's output limit: what it wrote is cut off, and it is not a complete result. */
  "truncated",
] as const;
export const SubsessionStatusSchema = z.enum(SUBSESSION_STATUSES);
export type SubsessionStatus = z.infer<typeof SubsessionStatusSchema>;

/** What the conversation's snapshot lists of each sub-session: no steps, those come from the sub-session's own read. */
export const SubsessionSummarySchema = z
  .object({
    version: z.literal(1),
    id: z.string().uuid(),
    conversationId: z.string().uuid(),
    /** The main conversation's `subsession` tool call this sub-session answers. */
    toolCallId: z.string().min(1),
    runId: z.string().uuid(),
    status: SubsessionStatusSchema,
    /** The brief as the main model wrote it (the files it named are in `paths`, not in this text). */
    brief: z.string(),
    /** The files the main model named in the brief (written into the sub-session's first message, never read for it). */
    paths: z.array(z.string()).optional(),
    /**
     * The last text the sub-session wrote and nothing else: with `completed` that is the report handed back; with any
     * other end it is what it had written last, if anything. The words that say how it ended are the page's own.
     */
    report: z.string().optional(),
    /** With `failed`: the code of what ended it (`capacity`, `rate_limit`, `unavailable`, ...). */
    error: z.string().optional(),
    startedAt: z.string(),
    endedAt: z.string().optional(),
    /** How many replies the sub-session wrote. */
    steps: z.number().int().nonnegative(),
    /**
     * How many messages (replies and tool results) it has saved: changes whenever what an opened block shows changes,
     * so the page reads the process again for exactly that and not for every token the conversation streams.
     */
    rev: z.number().int().nonnegative().optional(),
  })
  .strict();
export type SubsessionSummary = z.infer<typeof SubsessionSummarySchema>;

/** One sub-session in full: the summary and its replies, with the operations each one made (the same shape as a conversation's). */
export interface SubsessionTranscript extends SubsessionSummary {
  messages: CopilotMessage[];
}
export const SubsessionFileSchema = SubsessionSummarySchema.extend({
  messages: z.array(z.custom<CopilotMessage>((value) => !!value && typeof value === "object")),
}).strict();

/** The tool call ids of a sub-session's own tools are scoped by this prefix wherever the main conversation's records hold them. */
export const subsessionCallId = (subsessionId: string, callId: string): string =>
  `sub:${subsessionId}:${callId}`;
/** The sub-session a scoped tool call id belongs to, or null for a main-conversation call id. */
export function subsessionOfCall(toolCallId: string): string | null {
  const match = /^sub:([0-9a-f-]{36}):/.exec(toolCallId);
  return match ? (match[1] as string) : null;
}
