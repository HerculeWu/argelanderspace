/**
 * The shared Copilot host fixture (architecture-deepening-2 ticket 01): one real `CopilotHost` (real Pi session,
 * real HTTP routes through `createApp`) over a throwaway project, with only the model provider scripted.
 *
 * Interface, by what a test does with it:
 *   - `openCopilotFixture({ tool, library?, plans?, dataDir?, onHostEvent?, setupHost?, appOptions?, mailProbe?,
 *     provider? })` in `beforeEach`, `await fx.close()` in `afterEach`. It isolates `process.env` (HOME and
 *     XDG_CONFIG_HOME point into the fixture root), stubs `fetch` so any external request throws, makes the data
 *     directory (`<root>/data`) with its library directory, writes the plans file under `<root>/status/` (an empty one
 *     unless `plans` is given) and the `library` file when given, stores a synthetic provider key and builds the host
 *     and the app. `onHostEvent`, `setupHost` and `appOptions` also receive the fixture (it is not assigned to the
 *     caller's variable yet while the first host is built).
 *   - Model script: `fx.script = [step, ...]`, one step per model request, in order. A step gets the transcript the
 *     model sees and (second argument) the run's abort signal, and answers `{ text }`, `{ call }` (one tool call to
 *     `tool`, or to the turn's own `tool`), `{ calls }` (several in one turn), `{ error }` (the provider fails) or
 *     `{ hang: true }` (the turn starts and never ends). No step left means the model says "done". `fx.seen` holds a
 *     copy of every transcript the model was asked about, `fx.modelsSeen` the model ids. `provider` replaces the
 *     scripted model by a provider that streams its own events (copilot-live). `installScriptedModel` is the same
 *     model alone, for a suite that runs its own server (copilot-argument-revalidate).
 *   - The host: `fx.host`, `fx.app`, `fx.request(path, method, body)` (a request under `/api/copilot`),
 *     `fx.lastResult(context)` (the newest tool result the model saw, parsed), `fx.broadcasts` (what the app
 *     broadcast), `fx.settings`, `fx.runner`, the directories `fx.root` / `fx.dataDir` / `fx.statusDir` / `fx.paths`,
 *     and `fx.useViewTiming({ actionTimeoutMs, reconnectWaitMs })` for the tests of the browser round trip.
 *     Conversation helpers shared by the suites whose routes and waits are identical: `fx.newConversation()`,
 *     `fx.start(view, text)` (create, publish the page, send; expects 200 and 202), `fx.until(id, statuses, timeoutMs?,
 *     host?)`, `fx.card(id, host?)` and `fx.answer(card, viewId, decision, over?)`. Suites that differ (default text,
 *     status set, timeout, a tab opened mid-way, a diagnostic on a refused send) keep their own.
 *   - The script position is `fx.seen.length`: assigning `fx.seen = []` makes the script start again from its first step.
 *   - Restart: `fx.restart()` builds a NEW host (and a new app over it) on the same data directory, as a process
 *     restart does (a restarted service has no published page: the browser publishes its view again); the old host is
 *     left running, as a crashed one is, and closed with the fixture (its close errors are ignored, the current
 *     host's are not unless `tolerateCloseErrors`). `onHostEvent` hears every host, so events of an old host that is
 *     still running can arrive too. `fx.restart({ mailProbe })` gives the new host
 *     another account probe. `fx.remakeApp()` only rebuilds the app over the current host, for tests that changed what
 *     `appOptions` returns.
 *
 * Not here on purpose: documents, libraries beyond the seed, pages, confirmations and conversations are per-suite
 * content; a suite writes them after opening. `setupHost` runs on every host the fixture builds, the first one and
 * each restart, once its app exists, so `use*` injections that must outlast the app's own wiring belong there.
 */

import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ConversationSnapshot,
  CopilotConfirmation,
  PageContext,
  WsCopilotEvent,
  WsServerMessage,
} from "@argelanderspace/contracts";
import { libraryPaths, plansPath } from "@argelanderspace/core";
import {
  type Api,
  type AssistantMessage,
  createAssistantMessageEventStream,
  type Model,
  type SimpleStreamOptions,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { expect, vi } from "vitest";
import { createApp } from "../src/app.js";
import { CopilotHost } from "../src/copilot.js";
import { JobRunner } from "../src/jobs.js";
import { AsyncLock } from "../src/lock.js";
import { ProviderSettings } from "../src/providers.js";
import { stubPipelines, stubSources } from "./helpers.js";

/** What the scripted model does on one request. */
export type ScriptedTurn = {
  text?: string;
  /** One tool call, to `tool` when given, else to the fixture's default tool. */
  call?: Record<string, unknown>;
  /** Several tool calls in one turn. */
  calls?: Record<string, unknown>[];
  tool?: string;
  /** The id of the single call (default `call_<n>`, n = the request's position). */
  id?: string;
  /** The provider fails with this message. */
  error?: string;
  /** The turn starts and never ends. */
  hang?: boolean;
  /** The reply ends because it hit the output token limit (`stopReason: "length"`), whatever it holds. */
  length?: boolean;
  /** Reasoning the reply carries before its text (the text is empty with `text: ""`). */
  thinking?: string;
};
export type ScriptStep = (
  context: TranscriptContext,
  signal?: AbortSignal
) => ScriptedTurn | Promise<ScriptedTurn>;

type AppOptions = Parameters<typeof createApp>[0];
export type StreamSimple = (
  model: Model<Api>,
  context: TranscriptContext,
  options?: SimpleStreamOptions
) => ReturnType<typeof createAssistantMessageEventStream>;

export type CopilotFixtureOptions = {
  /** The project's data directory, from the fixture root (default `<root>/data`). */
  dataDir?: (root: string) => string;
  /** The tool a scripted `call` addresses unless its turn says `tool`. */
  tool?: string;
  /** Contents of `library.json`, written before the host is built. */
  library?: object;
  /** Contents of the plans file (default: no plans). */
  plans?: object;
  /** Receives the host's own events (the `onEvent` constructor argument). */
  onHostEvent?: (event: WsCopilotEvent, fixture: CopilotFixture) => void;
  /** Runs on every host the fixture builds, the first one and each restart. */
  setupHost?: (host: CopilotHost, fixture: CopilotFixture) => void;
  /** Changes to the app's defaults; read again at every (re)build. */
  appOptions?: (host: CopilotHost, fixture: CopilotFixture) => Partial<AppOptions>;
  /** The host's account probe (decides whether the mail tool is mounted). */
  mailProbe?: () => boolean;
  /**
   * Close errors of the current host are swallowed (the suites that always closed with `.catch(() => {})`); by
   * default a host that fails to close fails the test. Replaced (restarted-away) hosts are always closed quietly.
   */
  tolerateCloseErrors?: boolean;
  /** Replaces the turn-based scripted model with a provider that streams its own events. */
  provider?: StreamSimple;
};

export type CopilotFixture = {
  readonly root: string;
  readonly dataDir: string;
  readonly statusDir: string;
  readonly paths: ReturnType<typeof libraryPaths>;
  readonly settings: ProviderSettings;
  readonly runner: JobRunner;
  host: CopilotHost;
  app: ReturnType<typeof createApp>;
  script: ScriptStep[];
  seen: TranscriptContext[];
  /** The model id of each request, in the order of `seen`. */
  modelsSeen: string[];
  /** The maximum output each request asked for, in the order of `seen`. */
  maxTokens: (number | undefined)[];
  broadcasts: WsServerMessage[];
  /**
   * Re-installs the workbench with only the plans deps (a plan lock of its own, no data lookups) and the view-action
   * timing, for tests of the browser round trip; the host's other tools are gone after it.
   */
  useViewTiming(timing: { actionTimeoutMs?: number; reconnectWaitMs?: number }): void;
  /** A new conversation on the test model (`gpt-4.1` of the `openai` provider); its id. */
  newConversation(): Promise<string>;
  /** A new conversation, the page published (200) and a first message sent (202); the conversation id. */
  start(view: PageContext, text: string): Promise<string>;
  /** Waits (default 8 s) until the conversation's run status is one of `wanted`; on `target` (default the host). */
  until(id: string, wanted: string[], timeoutMs?: number, target?: CopilotHost): Promise<void>;
  /** Waits (8 s) for the first pending confirmation of the conversation and returns it. */
  card(id: string, target?: CopilotHost): Promise<CopilotConfirmation>;
  /** Answers a confirmation card the way the page does: the card's own action, object and revision. */
  answer(
    confirmation: CopilotConfirmation,
    viewId: string,
    decision: "approve" | "decline",
    over?: Record<string, unknown>
  ): Response | Promise<Response>;
  request(path: string, method?: string, body?: unknown): Response | Promise<Response>;
  // biome-ignore lint/suspicious/noExplicitAny: the parsed JSON of a tool result, read by field in the tests
  lastResult(context: TranscriptContext): any;
  restart(over?: { mailProbe?: () => boolean }): void;
  remakeApp(): void;
  close(): Promise<void>;
};

/** The newest tool result in a transcript, parsed from its text; a missing one is a test failure. */
// biome-ignore lint/suspicious/noExplicitAny: the parsed JSON of a tool result, read by field in the tests
export function lastToolResult(context: TranscriptContext): any {
  const last = context.messages.filter((m) => m.role === "toolResult").at(-1);
  if (last?.role !== "toolResult") throw new Error("no tool result yet");
  const part = last.content[0];
  return JSON.parse(part && part.type === "text" ? part.text : "{}");
}

const usage = () => ({
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
});

/** The scripted model's state: what it will do, and what it was asked. */
export type ScriptedModel = {
  script: ScriptStep[];
  seen: TranscriptContext[];
  modelsSeen: string[];
  /** The maximum output each request asked for, in order (what the host passed as `maxTokens`). */
  maxTokens: (number | undefined)[];
};

/**
 * Registers the scripted model as the `openai` provider of `settings` (with a synthetic key) and returns its state.
 * For suites that run their own server around a Copilot host and only need the model; `openCopilotFixture` uses it.
 */
export async function installScriptedModel(
  settings: ProviderSettings,
  tool?: string,
  provider?: StreamSimple
): Promise<ScriptedModel> {
  const model: ScriptedModel = { script: [], seen: [], modelsSeen: [], maxTokens: [] };
  const scripted: StreamSimple = (requested, context, streamOptions) => {
    model.seen.push(structuredClone(context));
    model.modelsSeen.push(requested.id);
    model.maxTokens.push(streamOptions?.maxTokens);
    const index = model.seen.length;
    const step = model.script[index - 1];
    const stream = createAssistantMessageEventStream();
    void (async () => {
      const out = step ? await step(context, streamOptions?.signal) : { text: "done" };
      const toolName = out.tool ?? tool;
      const calls = out.calls
        ? out.calls.map((arguments_, k) => ({ id: `call_${index}_${k}`, arguments_ }))
        : out.call
          ? [{ id: out.id ?? `call_${index}`, arguments_: out.call }]
          : [];
      const message: AssistantMessage = {
        role: "assistant",
        content: [
          ...(out.thinking ? [{ type: "thinking" as const, thinking: out.thinking }] : []),
          ...(calls.length
            ? calls.map((c) => ({
                type: "toolCall" as const,
                id: c.id,
                name: toolName as string,
                arguments: c.arguments_ as never,
              }))
            : out.text === "" && out.thinking
              ? []
              : [{ type: "text" as const, text: out.text ?? "done" }]),
        ],
        api: requested.api,
        provider: requested.provider,
        model: requested.id,
        timestamp: Date.now(),
        stopReason: out.length ? "length" : calls.length ? "toolUse" : "stop",
        usage: usage(),
      };
      if (out.error) {
        stream.push({
          type: "error",
          reason: "error",
          error: { ...message, content: [], stopReason: "error", errorMessage: out.error },
        });
        return;
      }
      stream.push({ type: "start", partial: message });
      if (out.hang) return;
      stream.push({
        type: "done",
        reason: message.stopReason as "stop" | "toolUse" | "length",
        message,
      });
    })();
    return stream;
  };
  await settings.credential("openai", "SYNTHETIC_COPILOT_KEY");
  (await settings.getRuntime()).registerProvider("openai", {
    api: "openai-responses",
    streamSimple: provider ?? scripted,
  });
  return model;
}

const CHOICE = { provider: "openai", model: "gpt-4.1", thinking: null };

export async function openCopilotFixture(
  options: CopilotFixtureOptions = {}
): Promise<CopilotFixture> {
  const originalEnv = process.env;
  const root = mkdtempSync(join(tmpdir(), "copilot-fixture-"));
  // Nothing of the machine reaches a command a test runs: the session bus and the runtime directory a keychain would
  // be found through point below the root (docs/engineering.md, "测试与前端验证").
  mkdirSync(join(root, "run"), { recursive: true });
  process.env = {
    PATH: originalEnv.PATH,
    HOME: root,
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_RUNTIME_DIR: join(root, "run"),
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(root, "no-bus")}`,
    TMPDIR: originalEnv.TMPDIR,
  };
  vi.stubGlobal("fetch", () => {
    throw new Error("unexpected external fetch");
  });
  const hosts: CopilotHost[] = [];
  const restore = () => {
    process.env = originalEnv;
    vi.unstubAllGlobals();
  };
  try {
    return await build();
  } catch (error) {
    for (const created of hosts) await created.close().catch(() => {});
    restore();
    throw error;
  }

  async function build(): Promise<CopilotFixture> {
    const statusDir = join(root, "status");
    mkdirSync(statusDir, { recursive: true });
    writeFileSync(
      plansPath(statusDir),
      JSON.stringify(options.plans ?? { version: 1, rev: 1, plans: [] }, null, 2)
    );
    const dataDir = options.dataDir?.(root) ?? join(root, "data");
    const paths = libraryPaths(dataDir);
    mkdirSync(paths.libraryDir, { recursive: true });
    if (options.library) writeFileSync(paths.libraryJson, JSON.stringify(options.library, null, 2));
    const settings = new ProviderSettings();

    let model: ScriptedModel;
    const fx: CopilotFixture = {
      root,
      dataDir,
      statusDir,
      paths,
      settings,
      runner: new JobRunner({ dir: join(root, "jobs") }),
      host: undefined as unknown as CopilotHost,
      app: undefined as unknown as ReturnType<typeof createApp>,
      get script() {
        return model.script;
      },
      set script(steps) {
        model.script = steps;
      },
      get seen() {
        return model.seen;
      },
      set seen(contexts) {
        model.seen = contexts;
      },
      get modelsSeen() {
        return model.modelsSeen;
      },
      get maxTokens() {
        return model.maxTokens;
      },
      broadcasts: [],
      useViewTiming(timing) {
        fx.host.useWorkbench({
          plans: {
            statusDir,
            planLock: new AsyncLock(),
            onChanged: () => {},
            docExists: () => true,
          },
          ...(timing.actionTimeoutMs === undefined
            ? {}
            : { viewActionTimeoutMs: timing.actionTimeoutMs }),
          ...(timing.reconnectWaitMs === undefined
            ? {}
            : { viewReconnectWaitMs: timing.reconnectWaitMs }),
        });
      },
      request: (path, method = "GET", body) =>
        fx.app.request(`/api/copilot${path}`, {
          method,
          headers: { "Content-Type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      async newConversation() {
        const created = (await (
          await fx.request("/conversations", "POST", { model: CHOICE })
        ).json()) as ConversationSnapshot;
        return created.conversation.id;
      },
      async start(view, text) {
        const id = await fx.newConversation();
        expect((await fx.request(`/views/${view.viewId}`, "PUT", view)).status).toBe(200);
        const sent = await fx.request(`/conversations/${id}/messages`, "POST", {
          clientMessageId: randomUUID(),
          text,
          viewId: view.viewId,
          contextRevision: view.revision,
        });
        expect(sent.status).toBe(202);
        return id;
      },
      async until(id, wanted, timeoutMs = 8000, target = fx.host) {
        await vi.waitFor(
          async () =>
            expect(wanted).toContain((await target.snapshot(id)).conversation.run?.status),
          { timeout: timeoutMs }
        );
      },
      async card(id, target = fx.host) {
        let found: CopilotConfirmation | undefined;
        await vi.waitFor(
          async () => {
            found = (await target.snapshot(id)).confirmations[0];
            expect(found).toBeDefined();
          },
          { timeout: 8000 }
        );
        return found as CopilotConfirmation;
      },
      answer: (confirmation, viewId, decision, over = {}) =>
        fx.request(`/confirmations/${confirmation.id}`, "POST", {
          decision,
          viewId,
          action: confirmation.action,
          objectId: confirmation.object.id,
          baseRev: confirmation.baseRev,
          ...over,
        }),
      lastResult: lastToolResult,
      remakeApp() {
        fx.app = createApp({
          paths,
          statusDir,
          makeSources: () => stubSources(),
          pipelines: stubPipelines(),
          runner: fx.runner,
          providerSettings: settings,
          copilot: fx.host,
          broadcast: (message) => fx.broadcasts.push(message),
          ...options.appOptions?.(fx.host, fx),
        });
      },
      restart(over) {
        const created = new CopilotHost(
          dataDir,
          settings,
          (event) => options.onHostEvent?.(event, fx),
          over?.mailProbe ?? options.mailProbe
        );
        hosts.push(created);
        fx.host = created;
        fx.remakeApp();
        options.setupHost?.(created, fx);
      },
      async close() {
        let failure: unknown;
        for (const created of hosts) {
          try {
            await created.close();
          } catch (error) {
            // a replaced host is a crashed one; only the current host's failure to close is a finding
            if (created === fx.host && !options.tolerateCloseErrors) failure ??= error;
          }
        }
        restore();
        if (failure) throw failure;
      },
    };

    model = await installScriptedModel(settings, options.tool, options.provider);
    fx.restart();
    return fx;
  }
}
