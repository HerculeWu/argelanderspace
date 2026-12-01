/**
 * The life of a confirmation card, tested on the lifecycle module's interface alone (architecture-deepening-2 ticket 03):
 * a fake conversation, fake host callbacks, no CopilotHost, no files, no model. What the real kinds check and what the
 * routes answer is tested in copilot-confirmation.test.ts and the suites around it.
 */
import type {
  CopilotConfirmationDecision,
  OperationConfirmation,
} from "@argelanderspace/contracts";
import { OPERATION_CONFIRMATION_TYPE } from "@argelanderspace/contracts";
import { describe, expect, it } from "vitest";
import {
  ConfirmationLifecycle,
  type ConfirmationRefusal,
  type ConfirmationRun,
  type ConfirmationSubject,
} from "../src/copilot-confirmation-lifecycle.js";
import { deletePlanKind } from "../src/copilot-confirmations/delete-plan.js";
import type {
  ConfirmationCheck,
  ConfirmationKinds,
  ConfirmationRequest,
} from "../src/copilot-confirmations/index.js";
import type { ConfirmationOutcome } from "../src/copilot-tool-kit.js";

type Entry = { type: string; customType?: string; data?: unknown };
interface FakeLoaded extends ConfirmationSubject {
  entries: Entry[];
}
class Refused extends Error {
  constructor(readonly code: ConfirmationRefusal) {
    super(code);
  }
}
class Storage extends Error {}
/** What the host's `failure` makes of a storage error: a different class from a refusal, so the channel is visible. */
class Failed extends Error {}

function conversation(entries: Entry[] = []): FakeLoaded {
  return {
    entries,
    record: {
      version: 1,
      id: "c1",
      title: "t",
      createdAt: "",
      updatedAt: "",
      model: null,
      sessionId: "s1",
      run: { id: "00000000-0000-4000-8000-0000000000a1", status: "running", error: null },
    },
    manager: { getEntries: () => entries },
    fileAllow: { command: false, write: false },
  };
}
const run = (over: Partial<ConfirmationRun> = {}): ConfirmationRun => ({
  runId: "00000000-0000-4000-8000-0000000000a1",
  stopRequested: false,
  navViewId: "view-1",
  ...over,
});
const request = (toolCallId = "call-1") =>
  ({
    toolCallId,
    action: "delete_plan",
    planId: "P1",
    label: "Plan one",
    planName: "Plan one",
    impact: { tasks: 2, openTasks: 1 },
    baseRev: 7,
    objectDigest: "digest-1",
  }) satisfies ConfirmationRequest;

/** One lifecycle with fake callbacks; `log` is every effect in the order it happened. */
function harness(options: { loaded?: FakeLoaded; journaled?: (id: string) => boolean } = {}) {
  const loaded = options.loaded ?? conversation();
  const log: string[] = [];
  const control = {
    /** Throws on the next append of this phase (once). */
    failAppend: null as "requested" | "resolved" | null,
    failSave: false,
    views: new Set(["view-1"]),
    closed: false,
    check: (async () => "valid") as () => Promise<ConfirmationCheck>,
    remembers: undefined as "write" | undefined,
    /** Run synchronously inside the host's save / emit callbacks. */
    onSave: null as null | (() => void),
    onEmit: null as null | (() => void),
  };
  const kind = () => ({
    ...deletePlanKind(undefined),
    check: () => control.check(),
    ...(control.remembers ? { remembers: control.remembers } : {}),
  });
  const lifecycle = new ConfirmationLifecycle<FakeLoaded>({
    durableAppend: (target, customType, data) => {
      const phase = (data as OperationConfirmation).phase;
      if (control.failAppend === phase) {
        control.failAppend = null;
        log.push(`append-failed:${phase}`);
        throw new Storage("disk");
      }
      log.push(
        `append:${phase}:${(data as OperationConfirmation & { outcome?: string }).outcome ?? ""}`
      );
      target.entries.push({ type: "custom", customType, data });
    },
    save: (record) => {
      log.push(`save:${record.run?.status}:shown=${lifecycle.shown(loaded).length}`);
      loaded.record = record;
      control.onSave?.();
      if (control.failSave) throw new Storage("save");
    },
    emit: () => {
      log.push(`emit:shown=${lifecycle.shown(loaded).length}`);
      control.onEmit?.();
    },
    failure: (error) => (error instanceof Storage ? new Failed("storage") : (error as Error)),
    refuse: (code) => new Refused(code),
    hasView: (id) => control.views.has(id),
    isClosed: () => control.closed,
    kinds: () => ({ delete_plan: kind() }) as unknown as ConfirmationKinds,
    journaled: (_, id) => options.journaled?.(id) ?? false,
  });
  /** Asks one card; returns what the tool will hear (a promise) and the settled marker. */
  const ask = (state: ConfirmationRun, toolCallId = "call-1") => {
    const heard: ConfirmationOutcome[] = [];
    const answer = lifecycle.port(loaded, state).request(request(toolCallId));
    void answer.then((outcome) => {
      log.push(`tool-heard:${outcome.outcome}`);
      heard.push(outcome);
    });
    return { answer, heard };
  };
  const decision = (over: Partial<CopilotConfirmationDecision> = {}): CopilotConfirmationDecision =>
    ({
      viewId: "view-1",
      action: "delete_plan",
      objectId: "P1",
      baseRev: 7,
      decision: "approve",
      ...over,
    }) as CopilotConfirmationDecision;
  const cardId = () => lifecycle.shown(loaded)[0]?.id ?? "";
  const resolved = () =>
    loaded.entries.filter((e) => (e.data as OperationConfirmation).phase === "resolved");
  return { lifecycle, loaded, log, control, ask, decision, cardId, resolved };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("ConfirmationLifecycle", () => {
  describe("asking (order 1: saved before shown)", () => {
    it("saves the request, then shows the card and announces it; the run waits for the user", async () => {
      const h = harness();
      h.ask(run());
      expect(h.log).toEqual(["append:requested:", "save:waiting-for-user:shown=1", "emit:shown=1"]);
      expect(h.lifecycle.shown(h.loaded)).toHaveLength(1);
      expect(h.lifecycle.state(h.loaded, "call-1")).toBe("pending");
    });

    it("shows nothing and announces nothing when the request cannot be saved", async () => {
      const h = harness();
      h.control.failAppend = "requested";
      expect(() => h.ask(run())).toThrow(Storage);
      expect(h.log).toEqual(["append-failed:requested"]);
      expect(h.lifecycle.shown(h.loaded)).toEqual([]);
      expect(h.loaded.record.run?.status).toBe("running");
    });

    it("a card that does not fit its own schema is never saved or shown: the port throws, nothing is appended", async () => {
      const h = harness();
      // the plan card needs a non-negative count: this one does not fit
      const bad = { ...request(), impact: { tasks: -1, openTasks: 1 } } as never;
      expect(() => h.lifecycle.port(h.loaded, run()).request(bad)).toThrow(
        /does not fit its schema/
      );
      expect(h.log).toEqual([]);
      expect(h.lifecycle.shown(h.loaded)).toEqual([]);
      expect(h.loaded.record.run?.status).toBe("running");
    });

    it("is expired at once after Stop or shutdown, writing nothing", async () => {
      const h = harness();
      await expect(
        h.lifecycle.port(h.loaded, run({ stopRequested: true })).request(request())
      ).resolves.toEqual({
        outcome: "expired",
        reason: "stopped",
      });
      h.control.closed = true;
      await expect(h.lifecycle.port(h.loaded, run()).request(request())).resolves.toEqual({
        outcome: "expired",
        reason: "stopped",
      });
      expect(h.log).toEqual([]);
    });

    it("keeps the card shown when the waiting state cannot be saved", async () => {
      const h = harness();
      h.control.failSave = true;
      h.ask(run());
      expect(h.lifecycle.shown(h.loaded)).toHaveLength(1);
      expect(h.log.at(-1)).toBe("emit:shown=1");
    });
  });

  describe("a sub-session's card (sci-skills-alignment ticket 10)", () => {
    const SUB = "44444444-4444-4444-8444-444444444444";
    it("is the conversation's card of the same run, marked by the sub-session, with the call id it scopes; Stop ends it like any other", async () => {
      const h = harness();
      const heard: ConfirmationOutcome[] = [];
      const state = run();
      void h.lifecycle
        .port(h.loaded, state, { id: SUB })
        .request(request("call-9"))
        .then((outcome) => heard.push(outcome));
      const [card] = h.lifecycle.shown(h.loaded);
      expect(card).toMatchObject({
        action: "delete_plan",
        runId: "00000000-0000-4000-8000-0000000000a1",
        subsession: SUB,
        toolCallId: `sub:${SUB}:call-9`,
      });
      // the record that explains the card after a restart carries the scoped call id too
      expect(h.loaded.entries[0]?.data).toMatchObject({ toolCallId: `sub:${SUB}:call-9` });
      expect(h.lifecycle.state(h.loaded, `sub:${SUB}:call-9`)).toBe("pending");
      expect(h.lifecycle.state(h.loaded, "call-9")).toBeNull();
      h.lifecycle.expireRun(state);
      await tick();
      expect(heard).toEqual([{ outcome: "expired", reason: "stopped" }]);
    });

    it("a conversation's own card carries no sub-session mark", () => {
      const h = harness();
      h.ask(run());
      expect(h.lifecycle.shown(h.loaded)[0]).not.toHaveProperty("subsession");
    });
  });

  describe("deciding (order 2: decision saved before the tool hears it)", () => {
    it("saves the decision first, then removes the card, tells the tool, moves the run on and announces", async () => {
      const h = harness();
      const { answer } = h.ask(run());
      h.log.length = 0;
      await expect(h.lifecycle.decide(h.cardId(), h.decision())).resolves.toEqual({
        status: "approved",
      });
      await tick();
      // Order 4: the card is already gone when the run moves on and the change is announced; the tool hears
      // the answer as soon as the synchronous settle ends.
      expect(h.log).toEqual([
        "append:resolved:approved",
        "save:running:shown=0",
        "emit:shown=0",
        "tool-heard:approved",
      ]);
      await expect(answer).resolves.toEqual({ outcome: "approved" });
      expect(h.loaded.record.run?.status).toBe("running");
    });

    it("keeps the card pending, and the tool waiting, when the decision cannot be saved", async () => {
      const h = harness();
      const { heard } = h.ask(run());
      h.control.failAppend = "resolved";
      const id = h.cardId();
      await expect(h.lifecycle.decide(id, h.decision())).rejects.toBeInstanceOf(Failed);
      await tick();
      expect(heard).toEqual([]);
      expect(h.lifecycle.shown(h.loaded)).toHaveLength(1);
      expect(h.loaded.record.run?.status).toBe("waiting-for-user");
      expect(h.resolved()).toEqual([]);
      // The same card can still be decided once the disk works again.
      await expect(h.lifecycle.decide(id, h.decision({ decision: "decline" }))).resolves.toEqual({
        status: "declined",
      });
    });

    it("sets a remembered allowance before the card is settled (order 3)", async () => {
      const h = harness();
      h.control.remembers = "write";
      const seen: string[] = [];
      const answer = h.lifecycle.port(h.loaded, run()).request(request());
      // Settling saves and announces synchronously; the allowance must already be there at both moments.
      h.control.onSave = () => seen.push(`save:${h.loaded.fileAllow.write}`);
      h.control.onEmit = () => seen.push(`emit:${h.loaded.fileAllow.write}`);
      await h.lifecycle.decide(h.cardId(), h.decision({ remember: true }));
      await expect(answer).resolves.toEqual({ outcome: "approved", remember: true });
      expect(seen).toEqual(["save:true", "emit:true"]);
    });

    it("remembers the outcome before anyone is told: a click made while settling gets the same answer (order 4)", async () => {
      const h = harness();
      h.ask(run());
      const id = h.cardId();
      const again: Promise<unknown>[] = [];
      h.control.onEmit = () => {
        h.control.onEmit = null;
        again.push(h.lifecycle.decide(id, h.decision()));
      };
      await h.lifecycle.decide(id, h.decision());
      await expect(again[0]).resolves.toEqual({ status: "approved" });
      expect(h.resolved()).toHaveLength(1);
    });

    it("refuses an allowance on a card that cannot remember, and on a decline", async () => {
      const h = harness();
      h.ask(run());
      await expect(
        h.lifecycle.decide(h.cardId(), h.decision({ remember: true }))
      ).rejects.toMatchObject({
        code: "invalid_input",
      });
      h.control.remembers = "write";
      await expect(
        h.lifecycle.decide(h.cardId(), h.decision({ remember: true, decision: "decline" }))
      ).rejects.toMatchObject({ code: "invalid_input" });
      expect(h.resolved()).toEqual([]);
    });

    it("refuses without effect: unknown view, another object or version, unknown card", async () => {
      const h = harness();
      h.ask(run());
      const id = h.cardId();
      h.log.length = 0;
      h.control.views.clear();
      await expect(h.lifecycle.decide(id, h.decision())).rejects.toMatchObject({ code: "stale" });
      h.control.views.add("view-1");
      await expect(h.lifecycle.decide(id, h.decision({ objectId: "P2" }))).rejects.toMatchObject({
        code: "stale",
      });
      await expect(h.lifecycle.decide(id, h.decision({ baseRev: 8 }))).rejects.toMatchObject({
        code: "stale",
      });
      await expect(h.lifecycle.decide("nope", h.decision())).rejects.toMatchObject({
        code: "not_found",
      });
      expect(h.log).toEqual([]);
      expect(h.lifecycle.shown(h.loaded)).toHaveLength(1);
    });
  });

  describe("a repeated click", () => {
    it("gets the same answer and writes nothing more; the opposite answer is stale", async () => {
      const h = harness();
      h.ask(run());
      const id = h.cardId();
      await h.lifecycle.decide(id, h.decision());
      const written = h.loaded.entries.length;
      await expect(h.lifecycle.decide(id, h.decision())).resolves.toEqual({ status: "approved" });
      await expect(
        h.lifecycle.decide(id, h.decision({ decision: "decline" }))
      ).rejects.toMatchObject({
        code: "stale",
      });
      expect(h.loaded.entries).toHaveLength(written);
      expect(h.resolved()).toHaveLength(1);
    });

    it("two approvals at once: one resolution, the other click answered with what the card ended as (order 5)", async () => {
      const h = harness();
      h.ask(run());
      const id = h.cardId();
      const releases: Array<() => void> = [];
      h.control.check = () => new Promise((resolve) => releases.push(() => resolve("valid")));
      const first = h.lifecycle.decide(id, h.decision());
      const second = h.lifecycle.decide(id, h.decision());
      await tick();
      for (const release of releases) release();
      await expect(Promise.all([first, second])).resolves.toEqual([
        { status: "approved" },
        { status: "approved" },
      ]);
      expect(h.resolved()).toHaveLength(1);
    });
  });

  describe("the check at the click (order 5: the same card after every await)", () => {
    it("a Stop during the check ends the card as stopped; the click is refused and no second resolution is saved", async () => {
      const h = harness();
      const state = run();
      const { answer } = h.ask(state);
      let release: () => void = () => {};
      h.control.check = () => new Promise((resolve) => (release = () => resolve("valid")));
      const click = h.lifecycle.decide(h.cardId(), h.decision());
      await tick();
      h.lifecycle.expireRun(state);
      release();
      await expect(click).rejects.toMatchObject({ code: "stale" });
      await expect(answer).resolves.toEqual({ outcome: "expired", reason: "stopped" });
      expect(h.resolved().map((e) => (e.data as { outcome: string }).outcome)).toEqual(["expired"]);
    });

    it("a changed card is ended as stale and the click refused", async () => {
      const h = harness();
      const { answer } = h.ask(run());
      h.control.check = async () => "changed";
      await expect(h.lifecycle.decide(h.cardId(), h.decision())).rejects.toMatchObject({
        code: "stale",
      });
      await expect(answer).resolves.toEqual({ outcome: "expired", reason: "stale" });
    });

    it("a system error ends the card with the reason, tells the click it was unreadable, and is not a change", async () => {
      const h = harness();
      const { answer } = h.ask(run());
      h.control.check = async () => ({ error: "damaged" });
      await expect(h.lifecycle.decide(h.cardId(), h.decision())).rejects.toMatchObject({
        code: "unreadable",
      });
      await expect(answer).resolves.toEqual({
        outcome: "expired",
        reason: "error",
        detail: "damaged",
      });
    });

    it("a decline needs no check", async () => {
      const h = harness();
      h.ask(run());
      h.control.check = async () => {
        throw new Error("never asked");
      };
      await expect(
        h.lifecycle.decide(h.cardId(), h.decision({ decision: "decline" }))
      ).resolves.toEqual({
        status: "declined",
      });
    });
  });

  describe("revalidate and expiry", () => {
    it("a change notification ends only a card that really changed; an error leaves it pending", async () => {
      const h = harness();
      h.ask(run());
      h.control.check = async () => ({ error: "unreadable" });
      await h.lifecycle.revalidate("plans");
      expect(h.lifecycle.shown(h.loaded)).toHaveLength(1);
      h.control.check = async () => "valid";
      await h.lifecycle.revalidate("plans");
      expect(h.lifecycle.shown(h.loaded)).toHaveLength(1);
      await h.lifecycle.revalidate("writer");
      expect(h.lifecycle.shown(h.loaded)).toHaveLength(1);
      h.control.check = async () => "changed";
      await h.lifecycle.revalidate("plans");
      expect(h.lifecycle.shown(h.loaded)).toEqual([]);
      expect(h.loaded.record.run?.status).toBe("running");
    });

    it("a card whose expiry cannot be saved still ends, and reads as expired from the record", async () => {
      const h = harness();
      const state = run();
      const { answer } = h.ask(state);
      h.control.failAppend = "resolved";
      h.lifecycle.expireRun(state);
      await expect(answer).resolves.toEqual({ outcome: "expired", reason: "stopped" });
      expect(h.lifecycle.state(h.loaded, "call-1")).toBe("expired");
    });

    it("shutdown ends every card; Stop ends only the cards of its run", async () => {
      const h = harness();
      const a = run({ runId: "00000000-0000-4000-8000-0000000000a1" });
      const b = run({ runId: "00000000-0000-4000-8000-0000000000a2" });
      h.ask(a, "call-1");
      h.ask(b, "call-2");
      h.lifecycle.expireRun(a);
      expect(h.lifecycle.shown(h.loaded).map((c) => c.toolCallId)).toEqual(["call-2"]);
      h.lifecycle.expireAll();
      expect(h.lifecycle.shown(h.loaded)).toEqual([]);
    });

    it("keeps the run waiting while another card of the same run is still pending", async () => {
      const h = harness();
      const state = run();
      h.ask(state, "call-1");
      h.ask(state, "call-2");
      await h.lifecycle.decide(
        h.lifecycle.shown(h.loaded)[0]?.id ?? "",
        h.decision({ decision: "decline" })
      );
      expect(h.loaded.record.run?.status).toBe("waiting-for-user");
      await h.lifecycle.decide(h.cardId(), h.decision({ decision: "decline" }));
      expect(h.loaded.record.run?.status).toBe("running");
    });

    it("never overwrites a run that Stop has already moved on", async () => {
      const h = harness();
      const state = run();
      h.ask(state);
      h.loaded.record = {
        ...h.loaded.record,
        run: { id: "00000000-0000-4000-8000-0000000000a1", status: "stopping", error: null },
      };
      h.log.length = 0;
      h.lifecycle.expireRun(state);
      expect(h.log.some((line) => line.startsWith("save:"))).toBe(false);
      expect(h.loaded.record.run?.status).toBe("stopping");
    });
  });

  describe("what the saved record says (after a restart)", () => {
    it("a decline that reached the record shows as declined, not expired", async () => {
      const first = harness();
      first.ask(run());
      // The process dies after the decline is saved and before the tool hears it.
      first.loaded.entries.push({
        type: "custom",
        customType: OPERATION_CONFIRMATION_TYPE,
        data: {
          ...(first.loaded.entries[0]?.data as OperationConfirmation),
          phase: "resolved",
          outcome: "declined",
        },
      });
      const restarted = harness({ loaded: first.loaded });
      expect(restarted.lifecycle.state(restarted.loaded, "call-1")).toBe("declined");
    });

    it("an unanswered request is expired; once the write began it says nothing; a call never asked is null", async () => {
      const first = harness();
      first.ask(run());
      const afterRestart = harness({ loaded: first.loaded });
      expect(afterRestart.lifecycle.state(afterRestart.loaded, "call-1")).toBe("expired");
      expect(afterRestart.lifecycle.state(afterRestart.loaded, "call-9")).toBeNull();
      const began = harness({ loaded: first.loaded, journaled: (id) => id === "call-1" });
      expect(began.lifecycle.state(began.loaded, "call-1")).toBeNull();
    });

    it("reads only confirmation entries of the history", async () => {
      const loaded = conversation([
        { type: "message" },
        { type: "custom", customType: "something-else", data: {} },
      ]);
      const h = harness({ loaded });
      expect(h.lifecycle.entries(loaded)).toEqual([]);
    });
  });
});
