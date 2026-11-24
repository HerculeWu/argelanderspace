/**
 * The sequence of an operation that may need a card, tested on its interface alone (architecture-deepening-2 ticket 02):
 * one fake operation, two fake entrances (one that asks in a conversation and journals a begin, one that asks in a queue
 * and settles), no host, no files. What each real operation and entrance adds is tested where they are.
 */
import { describe, expect, it } from "vitest";
import { cardChannel } from "../src/confirm-card.js";
import {
  type CardCommit,
  type ConfirmationChannel,
  type ConfirmedOperation,
  copilotRequestOf,
  externalCardOf,
  runConfirmed,
  type Screened,
} from "../src/confirmed-operation.js";
import type { OperationRuntime } from "../src/operation-catalog.js";

type State = { rev: number; holders?: string };
type Card = {
  fields: { action: "delete_doc"; baseRev: number; objectDigest: string };
  object: { kind: "doc"; id: string };
  ids: { docId: string };
};
type Answer = { why: string };
type Outcome = { wrote: number };

interface World {
  /** What happened, in order: the one thing every test reads. */
  log: string[];
  screened: Screened<State, Card, Answer>;
  describe: { ok: true; state: State; card: Card } | { ok: false; answer: Answer };
  recheck: { ok: true; state: State } | { ok: false; answer: Answer } | "throw";
  apply: "ok" | "throw";
}

const card: Card = {
  fields: { action: "delete_doc", baseRev: 3, objectDigest: "d1" },
  object: { kind: "doc", id: "doc-1" },
  ids: { docId: "doc-1" },
};

function world(over: Partial<World> = {}): World {
  const w: World = {
    log: [],
    screened: { kind: "card", label: "Doc one", describe: async () => w.describe },
    describe: { ok: true, state: { rev: 3 }, card },
    recheck: { ok: true, state: { rev: 3, holders: "h2" } },
    apply: "ok",
    ...over,
  };
  // `describe` and `recheck` are read when they run, so a test can still change them.
  if (w.screened.kind === "card") {
    const first = w.screened;
    w.screened = {
      ...first,
      describe: async () => {
        w.log.push("describe");
        return w.describe;
      },
    };
  }
  return w;
}

function operation(w: World): ConfirmedOperation<State, Card, Answer, Outcome> {
  return {
    screen: () => {
      w.log.push("screen");
      return w.screened;
    },
    async recheck() {
      w.log.push("recheck");
      if (w.recheck === "throw") throw new Error("recheck broke");
      return w.recheck;
    },
    async apply(state, gate) {
      if (!gate.admit()) return null;
      w.log.push(`write rev ${state.rev} holders ${state.holders ?? "-"}`);
      if (w.apply === "throw") throw new Error("write broke");
      return { wrote: 1 };
    },
  };
}

type Decision = "approve" | "deny";

/** An entrance that asks in a conversation and journals a begin before the write (the Copilot's shape). */
function conversationChannel(
  w: World,
  options: { decision?: Decision; blocked?: string; noConfirm?: boolean } = {}
): ConfirmationChannel<State, Card, Answer, Outcome, string> {
  const commit = (): CardCommit<Answer, Outcome, string> => ({
    refused: (answer) => {
      w.log.push("refused");
      return `refused:${answer.why}`;
    },
    admit: () => {
      w.log.push("admit");
      return options.blocked ? `blocked:${options.blocked}` : null;
    },
    submitted: (jobId) => w.log.push(`submitted ${jobId}`),
    track: (work) => {
      w.log.push("track");
      return work;
    },
    finished: (outcome) => {
      w.log.push("finished");
      return `finished:${outcome.wrote}`;
    },
    failed: (error) => w.log.push(`failed ${(error as Error).message}`),
  });
  return {
    preflight: (label) => {
      w.log.push(`preflight ${label}`);
      return options.noConfirm ? "unsupported" : null;
    },
    answer: (answer) => {
      w.log.push("answer");
      return `answer:${answer.why}`;
    },
    async ask(shown, state) {
      w.log.push(`ask ${shown.fields.objectDigest} ${state.rev}`);
      if (options.decision === "deny") return { approved: false, result: "declined" };
      return { approved: true, commit: commit() };
    },
    direct: () => commit(),
  };
}

/** An entrance that asks in a queue, tells the click's decision call how it ended, and has no pre-write check. */
function queueChannel(
  w: World,
  options: { decision?: Decision } = {}
): ConfirmationChannel<State, Card, Answer, Outcome, { ok: boolean; note: string }> {
  const settled: string[] = [];
  const commit = (settle: boolean): CardCommit<Answer, Outcome, { ok: boolean; note: string }> => ({
    refused: (answer) => {
      settled.push(answer.why);
      w.log.push(`settle ${answer.why}`);
      return { ok: false, note: answer.why };
    },
    admit: () => null,
    track: (work) => work,
    finished: (outcome) => {
      if (settle) w.log.push(`settle wrote ${outcome.wrote}`);
      return { ok: true, note: `wrote ${outcome.wrote}` };
    },
    failed: (error) => {
      if (settle) w.log.push(`settle error ${(error as Error).message}`);
    },
  });
  return {
    answer: (answer) => ({ ok: false, note: answer.why }),
    async ask() {
      w.log.push("ask");
      if (options.decision === "deny")
        return { approved: false, result: { ok: false, note: "denied" } };
      return { approved: true, commit: commit(true) };
    },
    direct: () => commit(false),
  };
}

describe("runConfirmed on a conversation-shaped entrance", () => {
  it("runs screen, preflight, describe, ask, recheck, admit, write, finished in that order", async () => {
    const w = world();
    const result = await runConfirmed(operation(w), conversationChannel(w));
    expect(result).toBe("finished:1");
    expect(w.log).toEqual([
      "screen",
      "preflight Doc one",
      "describe",
      "ask d1 3",
      "recheck",
      "admit",
      // what is written is what the recheck read, not what the card showed
      "write rev 3 holders h2",
      "track",
      "finished",
    ]);
  });

  it("refuses before anything is read when the entrance has no place for a card", async () => {
    const w = world();
    const result = await runConfirmed(operation(w), conversationChannel(w, { noConfirm: true }));
    expect(result).toBe("unsupported");
    expect(w.log).toEqual(["screen", "preflight Doc one"]);
  });

  it("returns the answer of a screen that refuses, asking and writing nothing", async () => {
    const w = world({ screened: { kind: "answer", answer: { why: "stale rev" } } });
    expect(await runConfirmed(operation(w), conversationChannel(w))).toBe("answer:stale rev");
    expect(w.log).toEqual(["screen", "answer"]);
  });

  it("returns the answer of a describe that refuses, without asking", async () => {
    const w = world({ describe: { ok: false, answer: { why: "busy" } } });
    expect(await runConfirmed(operation(w), conversationChannel(w))).toBe("answer:busy");
    expect(w.log).toEqual(["screen", "preflight Doc one", "describe", "answer"]);
  });

  it("stops at a refusal of the person: no recheck, no write", async () => {
    const w = world();
    expect(await runConfirmed(operation(w), conversationChannel(w, { decision: "deny" }))).toBe(
      "declined"
    );
    expect(w.log).toEqual(["screen", "preflight Doc one", "describe", "ask d1 3"]);
  });

  it("does not write when the check after the click says it is not what the card showed", async () => {
    const w = world({ recheck: { ok: false, answer: { why: "expired" } } });
    expect(await runConfirmed(operation(w), conversationChannel(w))).toBe("refused:expired");
    expect(w.log).toEqual([
      "screen",
      "preflight Doc one",
      "describe",
      "ask d1 3",
      "recheck",
      "refused",
    ]);
  });

  it("reports and rethrows when the check after the click cannot be made", async () => {
    const w = world({ recheck: "throw" });
    await expect(runConfirmed(operation(w), conversationChannel(w))).rejects.toThrow(
      "recheck broke"
    );
    expect(w.log.at(-1)).toBe("failed recheck broke");
    expect(w.log).not.toContain("admit");
  });

  it("reports and rethrows a write that fails after approval, and reports no outcome", async () => {
    const w = world({ apply: "throw" });
    await expect(runConfirmed(operation(w), conversationChannel(w))).rejects.toThrow("write broke");
    expect(w.log.slice(-3)).toEqual(["write rev 3 holders h2", "track", "failed write broke"]);
    expect(w.log).not.toContain("finished");
  });

  it("writes nothing and returns the entrance's own result when its last check says no", async () => {
    const w = world();
    const result = await runConfirmed(operation(w), conversationChannel(w, { blocked: "stopped" }));
    expect(result).toBe("blocked:stopped");
    expect(w.log).toEqual([
      "screen",
      "preflight Doc one",
      "describe",
      "ask d1 3",
      "recheck",
      "admit",
      "track",
    ]);
  });

  it("writes at once for a call that needs no card: no preflight, ask or recheck, the same last check", async () => {
    const w = world({ screened: { kind: "direct", state: { rev: 7 } } });
    expect(await runConfirmed(operation(w), conversationChannel(w))).toBe("finished:1");
    expect(w.log).toEqual(["screen", "admit", "write rev 7 holders -", "track", "finished"]);
    const blocked = world({ screened: { kind: "direct", state: { rev: 7 } } });
    expect(
      await runConfirmed(operation(blocked), conversationChannel(blocked, { blocked: "stopped" }))
    ).toBe("blocked:stopped");
    expect(blocked.log).not.toContain("write rev 7 holders -");
  });

  it("hands the job-submitted hook to the write when the entrance has one", async () => {
    const w = world();
    let gate: { submitted?: (jobId: string) => void } = {};
    const op = operation(w);
    const wrapped: typeof op = {
      ...op,
      apply: (state, g) => {
        gate = g;
        return op.apply(state, g);
      },
    };
    await runConfirmed(wrapped, conversationChannel(w));
    gate.submitted?.("job-9");
    expect(w.log).toContain("submitted job-9");
  });
});

describe("runConfirmed on a queue-shaped entrance (no last check, the click's call is told)", () => {
  it("tells the decision call how the approved write ended", async () => {
    const w = world();
    expect(await runConfirmed(operation(w), queueChannel(w))).toEqual({
      ok: true,
      note: "wrote 1",
    });
    expect(w.log).toEqual([
      "screen",
      "describe",
      "ask",
      "recheck",
      "write rev 3 holders h2",
      "settle wrote 1",
    ]);
  });

  it("tells the decision call about a refusal after the click, and about a failed write", async () => {
    const stale = world({ recheck: { ok: false, answer: { why: "expired" } } });
    expect(await runConfirmed(operation(stale), queueChannel(stale))).toEqual({
      ok: false,
      note: "expired",
    });
    expect(stale.log.at(-1)).toBe("settle expired");
    const broken = world({ apply: "throw" });
    await expect(runConfirmed(operation(broken), queueChannel(broken))).rejects.toThrow(
      "write broke"
    );
    expect(broken.log.at(-1)).toBe("settle error write broke");
  });

  it("tells nobody for a refusal of the person (the queue already knows) or a call without a card", async () => {
    const denied = world();
    expect(
      await runConfirmed(operation(denied), queueChannel(denied, { decision: "deny" }))
    ).toEqual({
      ok: false,
      note: "denied",
    });
    expect(denied.log).toEqual(["screen", "describe", "ask"]);
    const plain = world({ screened: { kind: "direct", state: { rev: 1 } } });
    await runConfirmed(operation(plain), queueChannel(plain));
    expect(plain.log).toEqual(["screen", "write rev 1 holders -"]);
  });
});

describe("one card content, two renderings", () => {
  it("puts the object second for the queue and the flat identifiers beside the fields for the conversation", () => {
    expect(Object.keys(externalCardOf(card))).toEqual([
      "action",
      "object",
      "baseRev",
      "objectDigest",
    ]);
    expect(externalCardOf(card)).toEqual({
      action: "delete_doc",
      object: { kind: "doc", id: "doc-1" },
      baseRev: 3,
      objectDigest: "d1",
    });
    expect(copilotRequestOf(card, "call-1")).toEqual({
      toolCallId: "call-1",
      action: "delete_doc",
      baseRev: 3,
      objectDigest: "d1",
      docId: "doc-1",
    });
  });
});

describe("a write that skips the entrance's last check", () => {
  it("is a programming error, not a silent write", async () => {
    const w = world();
    const op = operation(w);
    const careless: typeof op = {
      ...op,
      apply: async () => {
        w.log.push("write without asking");
        return { wrote: 1 };
      },
    };
    await expect(runConfirmed(careless, conversationChannel(w))).rejects.toThrow("gate.admit");
  });
});

describe("cardChannel (the CLI's entrance): the click's decision call is told once", () => {
  function runtimeWith(settled: unknown[]): OperationRuntime {
    return {
      confirm: {
        ask: () =>
          Promise.resolve({
            answer: "approved",
            settle: (result: unknown) => settled.push(result),
          }),
      },
    } as unknown as OperationRuntime;
  }

  it("settles with the outcome once; a later settle is ignored", async () => {
    const settled: unknown[] = [];
    const w = world();
    const result = await runConfirmed(
      operation(w),
      cardChannel<State, "delete_doc", Answer, Outcome>(runtimeWith(settled), {} as never, {
        nothing: "deleted",
      })
    );
    expect(result).toEqual({ wrote: 1 });
    expect(settled).toEqual([{ wrote: 1 }]);
  });

  it("settles with the submitted job as soon as it exists, and not again at the end", async () => {
    const settled: unknown[] = [];
    const w = world();
    const op = operation(w);
    const submitting: typeof op = {
      ...op,
      apply: async (state, gate) => {
        const done = await op.apply(state, gate);
        gate.submitted?.("job-5");
        return done;
      },
    };
    const result = await runConfirmed(
      submitting,
      cardChannel<State, "delete_doc", Answer, Outcome>(runtimeWith(settled), {} as never, {
        nothing: "changed and no job was started",
        submitted: (jobId) => ({ ok: true, status: "submitted", jobId, detail: "d" }),
      })
    );
    expect(result).toEqual({ wrote: 1 });
    expect(settled).toEqual([{ ok: true, status: "submitted", jobId: "job-5", detail: "d" }]);
  });
});
