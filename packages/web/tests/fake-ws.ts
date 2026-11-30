/**
 * The `api/ws` module backed by the real routing table (`createFakeBus`, docs/engineering.md) instead of a hand-written
 * mock: a test emits a server message with `fakeBus.emit(type, msg)` and the same dispatch the live socket uses delivers
 * it to the listeners the component registered. Use in a test file as
 *
 *   vi.mock("../src/api/ws", async () => (await import("./fake-ws")).wsModule());
 *
 * and import `fakeBus` from "./fake-ws" to emit.
 */
import type { WsArgumentChanged } from "@argelanderspace/contracts";
import { createFakeBus } from "../src/api/ws-bus";

export const fakeBus = createFakeBus();

/** The exports of `api/ws` the argument graph view, the Library page and the Shell's settings use, on `fakeBus`. */
export function wsModule() {
  return {
    onArgumentChanged: (cb: (msg: WsArgumentChanged) => void, onResync?: () => void) => {
      const offs = [fakeBus.on("argument.changed", cb), ...(onResync ? [fakeBus.onResync(onResync)] : [])];
      return () => offs.forEach((off) => off());
    },
    onLegacyArgumentGraphChanged: (cb: (workId: string | null) => void, onResync?: () => void) => {
      const offs = [fakeBus.on("argument-graph.changed", (msg) => cb((msg as { work_id?: string | null }).work_id ?? null)), ...(onResync ? [fakeBus.onResync(onResync)] : [])];
      return () => offs.forEach((off) => off());
    },
    onArgumentLibraryChanged: (cb: (parts: readonly string[]) => void, onResync?: () => void) => {
      const offs = [fakeBus.on("argument-library.changed", (msg) => cb(msg.parts)), ...(onResync ? [fakeBus.onResync(onResync)] : [])];
      return () => offs.forEach((off) => off());
    },
    onLibraryChanged: (cb: () => void) => fakeBus.on("library.changed", () => cb()),
    onJobEvent: (cb: Parameters<typeof fakeBus.onJob>[0]) => fakeBus.onJob(cb),
    onPlanChanged: (cb: () => void) => fakeBus.on("plan.changed", () => cb()),
    onAnnotationChanged: (cb: (docId: string) => void) => fakeBus.on("annotation.changed", (msg) => cb(msg.doc_id)),
    onWriterChanged: (cb: Parameters<typeof fakeBus.on<"writer.changed">>[1]) => fakeBus.on("writer.changed", cb),
    onSettingsChanged: (cb: () => void, onResync?: () => void) => {
      const offs = [fakeBus.on("settings.changed", () => cb()), ...(onResync ? [fakeBus.onResync(onResync)] : [])];
      return () => offs.forEach((off) => off());
    },
    onHostSwitchConfirmation: (cb: Parameters<typeof fakeBus.on<"host.switch-confirmation">>[1]) =>
      fakeBus.on("host.switch-confirmation", cb),
    onHostTutorialResult: (cb: Parameters<typeof fakeBus.on<"host.tutorial-result">>[1]) => fakeBus.on("host.tutorial-result", cb),
  };
}

/** A change of one Work's argument folder, as the server broadcasts it (`workId` null: no Work carries the key). */
export const argumentChanged = (workId: string | null, cause: "put" | "external" = "external", key = "2024Zhang.....1X") =>
  fakeBus.emit("argument.changed", { work_id: workId, key, cause, at: "2026-11-29T00:00:00.000Z" });

/** A change of one Work's old-format argument graph file (`argument-graphs/<id>.json`), as the server broadcasts it. */
export const legacyArgumentGraphChanged = (workId: string | null) =>
  fakeBus.emit("argument-graph.changed", { work_id: workId, cause: "external", at: "2026-11-29T00:00:00.000Z" } as never);
