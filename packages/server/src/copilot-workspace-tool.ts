import {
  APPEARANCE_ACCENTS,
  APPEARANCE_DENSITIES,
  APPEARANCE_LANGUAGES,
  APPEARANCE_THEMES,
  type CopilotOperation,
  type CopilotViewActionResult,
  DISCOVERY_VIEW_ACTIONS,
  type PageContext,
  PLATFORM_BOUNDARIES,
  parseCatalogCall,
  WORKSPACE_OPERATION_ACTIONS,
  WORKSPACE_THINKING_CHOICES,
  WORKSPACE_VIEWS,
  WorkspaceProviderStatusSchema,
  WorkspaceReadOperationSchema,
  WorkspaceSelectModelSchema,
  type WorkspaceViewAction,
  WorkspaceViewActionSchema,
  workspaceCapabilities,
} from "@argelanderspace/contracts";
import { Type } from "@earendil-works/pi-ai";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { done, record as recordFor, type ToolHostContext } from "./copilot-tool-kit.js";

export const WORKSPACE_TOOL_NAME = "workspace";

/** What came back from the bound browser view, with the reason when it was not displayed. */
export interface ViewActionOutcome {
  status: "displayed" | "not_displayed" | "not_found" | "failed";
  /** With `failed`: the HTTP status the exploration request got (0 = network failure). */
  http?: number;
  /** A Reader `set_panel` unfold folded this other panel to keep the article's minimum width. */
  folded?: "outline" | "right";
  /** Why it was not displayed: `offline` (no browser came back in time), `no_report`, or the view's own reason. */
  detail?:
    | "offline"
    | "no_report"
    | "stopped"
    /** The call is a sub-session's: it has no page, so nothing was shown. */
    | "subsession"
    | NonNullable<CopilotViewActionResult["detail"]>;
}

/** How a view action's outcome reads as an operation record and as the model's tool result. */
export function viewOutcomeResult(
  outcome: ViewActionOutcome,
  action?: string
): {
  status: CopilotOperation["status"];
  payload: Record<string, unknown>;
} {
  if (outcome.status === "displayed")
    return {
      status: "ok",
      payload: { ok: true, status: "ok", ...(outcome.folded ? { folded: outcome.folded } : {}) },
    };
  if (outcome.status === "not_found")
    return { status: "not_found", payload: { ok: false, status: "not_found" } };
  if (outcome.status === "failed" && action === "download_original")
    return {
      status: "error",
      payload: {
        ok: false,
        status: "error",
        detail:
          "the browser could not start the download of the original PDF (the click was refused or the file could not be made); nothing was saved. Tell the user; they can press the Reader's download button themselves",
      },
    };
  if (outcome.status === "failed")
    return {
      status: "error",
      payload: {
        ok: false,
        status: "error",
        ...(outcome.http !== undefined ? { http: outcome.http } : {}),
        detail:
          action !== undefined && !DISCOVERY_VIEW_ACTIONS.includes(action)
            ? `the page tried it and the request failed (${outcome.http ? `HTTP ${outcome.http}` : "network failure"}); the user's page still shows its error, nothing else was started`
            : `the exploration request failed (${outcome.http ? `HTTP ${outcome.http}` : "network failure"}); the user's page shows the error, nothing was saved and nothing else was started. read_discovery shows the page; retry_exploration is the user's Retry button`,
      },
    };
  if (outcome.detail === "disabled")
    return {
      status: "rejected",
      payload: {
        ok: false,
        status: "rejected",
        detail: "disabled: the page has no enabled control for this right now",
      },
    };
  const reasons: Record<string, string> = {
    offline:
      "the user's browser was not connected in time, so nothing was shown; do not report it as displayed",
    no_report: "the browser did not confirm the action, so it may not have been shown",
    leave_blocked:
      "the user kept unsaved work open, so the view did not change; ask the user to save or discard first",
    unavailable: "the page that can do this is not available right now",
    stopped: "the run was stopped before the browser was asked, so nothing was shown",
    subsession:
      "a sub-session has no page: nothing was shown and nothing was changed; navigation belongs to the main conversation",
    cancelled:
      "the user cancelled the exploration request before it finished; no new exploration was opened and nothing was saved",
  };
  return {
    status: "not_displayed",
    payload: {
      ok: false,
      status: "not_displayed",
      ...(outcome.detail && reasons[outcome.detail] ? { detail: reasons[outcome.detail] } : {}),
    },
  };
}

export interface WorkspaceToolContext extends ToolHostContext {
  /** The page the bound view last published; the tool reports exactly this, never a guess. */
  page: () => PageContext | undefined;
  /** Resolves only after the bound browser view reports the outcome. */
  viewAction: (action: WorkspaceViewAction) => Promise<ViewActionOutcome>;
  /** Redacted provider state: never a key, token, sign-in code or endpoint. */
  providerStatus: () => Promise<unknown>;
  /** The conversation's model choice, validated by the same rules as the composer's selectors. */
  selectModel: (choice: {
    provider: string;
    model: string;
    thinking: string | null;
  }) => Promise<{ provider: string; model: string; thinking: string | null }>;
}

// A plain string enum keeps the provider schema small: tool schemas count against the model's window.
const lit = <T extends string>(values: readonly T[]) =>
  Type.Unsafe<T>({ type: "string", enum: [...values] });

const parameters = Type.Object(
  {
    action: lit(WORKSPACE_OPERATION_ACTIONS),
    view: Type.Optional(lit(WORKSPACE_VIEWS)),
    paneId: Type.Optional(Type.Integer({ minimum: 1, description: "Omit for the active pane." })),
    share: Type.Optional(Type.Number({ description: "resize_pane: width share 0.16-0.84." })),
    provider: Type.Optional(
      Type.String({ description: "select_model: provider id from provider_status." })
    ),
    model: Type.Optional(
      Type.String({ description: "select_model: model id from provider_status." })
    ),
    thinking: Type.Optional(lit(WORKSPACE_THINKING_CHOICES)),
    docId: Type.Optional(Type.String({ description: "open_doc: a library Doc id." })),
    theme: Type.Optional(lit(APPEARANCE_THEMES)),
    accent: Type.Optional(lit(APPEARANCE_ACCENTS)),
    density: Type.Optional(lit(APPEARANCE_DENSITIES)),
    language: Type.Optional(lit(APPEARANCE_LANGUAGES)),
  },
  { additionalProperties: false }
);

const description = [
  "Operate the shell like the user's controls: switch a pane's view, open a Doc, split/close/select/resize panes (max 3), set theme/accent/density/language, show or hide the Copilot panel, open its settings dialog (it only opens; you never see keys).",
  "capabilities reports layout, appearance, disabled controls and why, and what the browser platform does not allow you (clipboard, file choosers, links; a local path is not an object of the page, so this tool never takes one, and the file tools reach files when they are on; downloads only through the named actions reader download_original and writer export_manuscript). provider_status reads redacted provider state; select_model sets this conversation's model and thinking from it.",
].join(" ");

const record = (id: string, action: string, partial: Partial<CopilotOperation>) =>
  recordFor(WORKSPACE_TOOL_NAME, id, action, partial);

export function createWorkspaceTool(context: WorkspaceToolContext) {
  return defineTool({
    name: WORKSPACE_TOOL_NAME,
    label: "Workspace",
    description,
    executionMode: "sequential",
    parameters,
    async execute(toolCallId, params) {
      const action = typeof params.action === "string" ? params.action : "unknown";
      if (!context.admitting())
        return done(record(toolCallId, action, { status: "error" }), {
          ok: false,
          status: "closed",
        });
      try {
        if (WorkspaceReadOperationSchema.safeParse(params).success) {
          const page = context.page();
          const snapshot = page?.workspace;
          return done(record(toolCallId, "capabilities", { status: "ok" }), {
            ok: true,
            observed: page
              ? "the bound view's last report; the user may have changed it since"
              : "no browser view has reported yet",
            workspace: snapshot ?? null,
            actions: workspaceCapabilities(snapshot),
            views: {
              available: WORKSPACE_VIEWS,
            },
            appearance: {
              themes: APPEARANCE_THEMES,
              accents: APPEARANCE_ACCENTS,
              densities: APPEARANCE_DENSITIES,
              languages: APPEARANCE_LANGUAGES,
            },
            platform: PLATFORM_BOUNDARIES,
          });
        }
        if (WorkspaceProviderStatusSchema.safeParse(params).success)
          return done(record(toolCallId, "provider_status", { status: "ok" }), {
            ok: true,
            ...((await context.providerStatus()) as object),
          });
        const selection = WorkspaceSelectModelSchema.safeParse(params);
        if (selection.success) {
          try {
            const chosen = await context.selectModel({
              provider: selection.data.provider,
              model: selection.data.model,
              thinking:
                selection.data.thinking === undefined || selection.data.thinking === "default"
                  ? null
                  : selection.data.thinking,
            });
            return done(record(toolCallId, "select_model", { status: "ok" }), {
              ok: true,
              status: "ok",
              model: chosen,
              detail: "applies from the next model request; the one in flight keeps its choice",
            });
          } catch {
            // Unknown provider/model or a thinking level the model does not offer: nothing changed.
            return done(record(toolCallId, "select_model", { status: "rejected" }), {
              ok: false,
              status: "rejected",
              detail:
                "that model or thinking level is not available (read provider_status); the choice is unchanged",
            });
          }
        }
        // open_doc is cataloged (workspace.open_doc, release-0.2 ticket 05): its parameters come from the catalog entry,
        // the same one `argelanderspace open doc` is derived from; what the browser is asked stays this tool's own view
        // action. The tool's schema has no `anchor`, so a call with one never gets here; if it did, it is refused.
        if (params.action === "open_doc") {
          const catalogued = parseCatalogCall(WORKSPACE_TOOL_NAME, params);
          if (!catalogued.match || !catalogued.success || catalogued.params.anchor !== undefined)
            return done(record(toolCallId, action, { status: "unsupported" }), {
              ok: false,
              status: "unsupported",
              detail: "unknown action or invalid parameters",
              issues:
                catalogued.match && !catalogued.success
                  ? catalogued.issues.slice(0, 5)
                  : [
                      {
                        path: "anchor",
                        message:
                          "open_doc takes docId only; use the reader's navigate for a position",
                      },
                    ],
            });
          const outcome = viewOutcomeResult(
            await context.viewAction({
              action: "open_doc",
              docId: catalogued.params.docId as string,
            }),
            "open_doc"
          );
          return done(record(toolCallId, action, { status: outcome.status }), outcome.payload);
        }
        const parsed = WorkspaceViewActionSchema.safeParse(params);
        if (!parsed.success)
          return done(record(toolCallId, action, { status: "unsupported" }), {
            ok: false,
            status: "unsupported",
            detail: "unknown action or invalid parameters",
            issues: parsed.error.issues
              .slice(0, 5)
              .map((issue) => ({ path: issue.path.join("."), message: issue.message })),
          });
        // `conversationId` is for the tutorial's navigation: shown to the user it would take them out of this conversation.
        // Insurance only: the tool's own parameter schema does not offer the field, so the SDK normally rejects the call
        // before this runs (recorded as `error`, nothing reaches the browser). This guard keeps the rule if that schema
        // ever widens.
        if (parsed.data.action === "open_copilot" && parsed.data.conversationId !== undefined)
          return done(record(toolCallId, action, { status: "unsupported" }), {
            ok: false,
            status: "unsupported",
            detail: "open_copilot takes no parameters; the conversation shown is the user's choice",
          });
        const outcome = viewOutcomeResult(
          await context.viewAction(parsed.data),
          parsed.data.action
        );
        return done(record(toolCallId, action, { status: outcome.status }), outcome.payload);
      } catch {
        return done(record(toolCallId, action, { status: "unknown" }), {
          ok: false,
          status: "unknown",
          detail: "unexpected failure; read capabilities to see what the user's page shows now",
        });
      }
    },
  });
}
