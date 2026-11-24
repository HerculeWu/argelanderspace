/**
 * The rev write session at its own seam: a scripted PUT (each call is a promise the test settles), a cell-less
 * document held in a variable, a resync counter. No DOM, no React, no timers. The two callers' policies for a
 * refused write (Plan: reload the whole document; Writer: rebase the unsaved edit and write again) are written
 * here in the shape the pages use, to show what the session guarantees them: they run in order, while busy.
 * Not identical to the pages: Writer's job here queues the follow-up write directly from inside the job, while
 * WriterEditor schedules it with `setTimeout(flushSave, 0)`; either way it is a new job behind the current one.
 */
import { expect, test } from "vitest";
import { createRevWriteSession, type RevDoc } from "../src/lib/rev-write-session";

interface Doc extends RevDoc {
  text: string;
}
type Refused = { ok: false; conflict: Doc | null };
type Put = { doc: Doc; settle: (r: { ok: true; doc: Doc } | Refused) => void };

function setup(opts: { unwritten?: () => boolean } = {}) {
  const state: { doc: Doc | null; saved: Doc | null; puts: Put[]; resyncs: number; log: string[]; order: string[] } = {
    doc: { rev: 1, text: "a" },
    saved: null,
    puts: [],
    resyncs: 0,
    log: [],
    order: [],
  };
  const session = createRevWriteSession<Doc, Refused>({
    put: (doc) =>
      new Promise((resolve) => {
        state.log.push(`put:${doc.text}@${doc.rev}`);
        state.puts.push({ doc, settle: resolve });
      }),
    read: () => state.doc,
    replace: (d) => { state.doc = d; state.order.push("replace"); },
    saved: (d) => { state.saved = d; state.order.push("saved"); },
    holdsUnwritten: opts.unwritten,
    resync: () => { state.resyncs++; state.log.push("resync"); },
  });
  const edit = (text: string) => { state.doc = { ...state.doc!, text }; };
  /** One write the way Plan queues it: snapshot at the start of the job, refusal returned. */
  const write = () =>
    session.enqueue(async (put) => {
      const snapshot = state.doc!;
      return put(snapshot);
    });
  const tick = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  return { state, session, edit, write, tick };
}

test("an external change that arrives while a write is in flight reloads once, after the write finishes", async () => {
  const { state, session, edit, write, tick } = setup();
  edit("b");
  const done = write();
  await tick();
  expect(session.busy()).toBe(true);
  session.externalChanged();
  session.externalChanged();
  expect(state.resyncs).toBe(0);
  state.puts[0]!.settle({ ok: true, doc: { rev: 2, text: "b" } });
  await done;
  expect(state.resyncs).toBe(1);
  expect(state.log).toEqual(["put:b@1", "resync"]);
  expect(session.busy()).toBe(false);
});

test("an external change while idle reloads at once and is not remembered", async () => {
  const { state, session } = setup();
  session.externalChanged();
  expect(state.resyncs).toBe(1);
  expect(session.deferIfBusy()).toBe(false);
  expect(state.resyncs).toBe(1);
});

test("unwritten work (a page's debounce) counts as busy: the reload waits for it and runs after the write that follows", async () => {
  let held = true;
  const { state, session, edit, write, tick } = setup({ unwritten: () => held });
  session.externalChanged();
  expect(state.resyncs).toBe(0);
  edit("b");
  const done = write();
  await tick();
  held = false; // the page's flush has started: nothing is held back any more
  state.puts[0]!.settle({ ok: true, doc: { rev: 2, text: "b" } });
  await done;
  expect(state.resyncs).toBe(1);
});

test("the server's bumped rev is adopted and the saved copy is reported before the page's doc is replaced", async () => {
  const { state, edit, write, tick } = setup();
  edit("b");
  const before = state.doc;
  const done = write();
  await tick();
  const answer = { rev: 2, text: "b" };
  state.puts[0]!.settle({ ok: true, doc: answer });
  expect(await done).toEqual({ ok: true, doc: answer });
  expect(state.saved).toBe(answer);
  expect(state.order).toEqual(["saved", "replace"]);
  expect(state.doc).toBe(answer); // nothing newer: the server's copy replaces the snapshot
  expect(before).not.toBe(answer);
});

test("an optimistic edit made while the PUT was in flight survives; only the rev comes from the server", async () => {
  const { state, edit, write, tick } = setup();
  edit("b");
  const done = write();
  await tick();
  edit("b+");
  state.puts[0]!.settle({ ok: true, doc: { rev: 2, text: "b" } });
  await done;
  expect(state.doc).toEqual({ rev: 2, text: "b+" });
  expect(state.saved).toEqual({ rev: 2, text: "b" });
});

test("several edits queue: one PUT at a time, each from the doc as it is when its turn comes, with the rev the earlier one returned", async () => {
  const { state, session, edit, write, tick } = setup();
  edit("b");
  const first = write();
  await tick();
  edit("c");
  const second = write();
  edit("d");
  const third = write();
  await tick();
  expect(state.puts).toHaveLength(1);
  expect(session.busy()).toBe(true);
  state.puts[0]!.settle({ ok: true, doc: { rev: 2, text: "b" } });
  await first;
  await tick();
  expect(state.puts).toHaveLength(2);
  expect(state.puts[1]!.doc).toEqual({ rev: 2, text: "d" }); // the newest text, on the rev just adopted
  state.puts[1]!.settle({ ok: true, doc: { rev: 3, text: "d" } });
  await second;
  await tick();
  state.puts[2]!.settle({ ok: true, doc: { rev: 4, text: "d" } });
  await third;
  expect(state.log).toEqual(["put:b@1", "put:d@2", "put:d@3"]);
  expect(session.busy()).toBe(false);
});

test("a refusal comes back untouched and the page's policy runs inside the chain: Plan reloads, and the next write waits for it", async () => {
  const { state, session, edit, tick } = setup();
  let finishReload!: () => void;
  const reload = new Promise<void>((resolve) => { finishReload = resolve; });
  const planWrite = () =>
    session.enqueue(async (put) => {
      const res = await put(state.doc!);
      if (!res.ok) {
        state.log.push("reload:start");
        await reload;
        state.doc = { rev: 5, text: "server" };
        state.log.push("reload:done");
      }
      return res;
    });
  edit("b");
  const first = planWrite();
  const second = planWrite();
  await tick();
  state.puts[0]!.settle({ ok: false, conflict: null });
  await tick();
  expect(session.busy()).toBe(true);
  expect(state.puts).toHaveLength(1); // the second PUT has not started: the reload is still part of the first job
  finishReload();
  expect(await first).toEqual({ ok: false, conflict: null });
  await tick();
  expect(state.puts[1]!.doc).toEqual({ rev: 5, text: "server" });
  state.puts[1]!.settle({ ok: true, doc: { rev: 6, text: "server" } });
  await second;
  expect(state.log).toEqual(["put:b@1", "reload:start", "reload:done", "put:server@5"]);
});

test("a refusal carries the server's current document; Writer's policy rebases onto it and queues the write again, in order", async () => {
  const { state, session, edit, tick } = setup();
  let flushes = 0;
  const writerFlush = (): Promise<void> =>
    session.enqueue(async (put) => {
      const snapshot = state.doc!;
      const res = await put(snapshot);
      if (res.ok) return;
      if (res.conflict) {
        // the unsaved edit is kept on top of the server's copy, then written again against its rev
        state.doc = { ...res.conflict, text: `${res.conflict.text}|${snapshot.text}` };
        flushes++;
        void writerFlush();
      }
    });
  edit("mine");
  const first = writerFlush();
  await tick();
  state.puts[0]!.settle({ ok: false, conflict: { rev: 4, text: "theirs" } });
  await first;
  await tick();
  expect(state.puts).toHaveLength(2);
  expect(state.puts[1]!.doc).toEqual({ rev: 4, text: "theirs|mine" });
  state.puts[1]!.settle({ ok: true, doc: { rev: 5, text: "theirs|mine" } });
  await tick();
  expect(flushes).toBe(1);
  expect(state.doc).toEqual({ rev: 5, text: "theirs|mine" });
  expect(session.busy()).toBe(false);
});

test("a write that fails: the failure is the job's to record, the chain goes on, and the deferred reload still runs", async () => {
  const { state, session, edit, write, tick } = setup();
  edit("b");
  const failed = write();
  const next = write();
  await tick();
  session.externalChanged();
  state.puts[0]!.settle({ ok: false, conflict: null });
  expect(await failed).toEqual({ ok: false, conflict: null });
  expect(state.doc).toEqual({ rev: 1, text: "b" }); // nothing adopted
  expect(state.saved).toBeNull();
  await tick();
  expect(state.puts).toHaveLength(2);
  state.puts[1]!.settle({ ok: true, doc: { rev: 2, text: "b" } });
  await next;
  expect(state.resyncs).toBe(1);
});

test("a PUT port that throws rejects that job only; later jobs still run and the busy count recovers", async () => {
  const state = { doc: { rev: 1, text: "a" } as Doc, resyncs: 0 };
  let boom = true;
  const session = createRevWriteSession<Doc, Refused>({
    put: async (doc) => {
      if (boom) { boom = false; throw new Error("network"); }
      return { ok: true, doc: { ...doc, rev: doc.rev + 1 } };
    },
    read: () => state.doc,
    replace: (d) => { state.doc = d; },
    resync: () => { state.resyncs++; },
  });
  const bad = session.enqueue((put) => put(state.doc));
  const good = session.enqueue((put) => put(state.doc));
  await expect(bad).rejects.toThrow("network");
  expect(await good).toMatchObject({ ok: true });
  expect(session.busy()).toBe(false);
  expect(state.doc.rev).toBe(2);
});
