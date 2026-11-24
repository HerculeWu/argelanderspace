/**
 * The open argument graph's selection action as a pure decision (architecture-deepening-2 ticket 09, same shape as the
 * Library's): given the id and a read-only snapshot, say whether the view refuses it (and why) or which state changes
 * it makes. ArgumentGraphMode takes the snapshot, asks, and applies the changes. The Library page's argument actions
 * (open / exit / select routing) ask workspace guards and reload, so they stay in LibraryView.
 */
import type { ViewActionOutcome } from "../argelander/panes";

export interface ArgumentSelectSnapshot {
  /** The graph's argument ids (null while it is loading or failed). */
  argumentIds: readonly string[] | null;
  selectedId: string | null;
  /** The "new argument" form is open. */
  creating: boolean;
  /** The open panel holds a draft that leaving would lose. */
  dirty: boolean;
}

export type ArgumentSelectDecision =
  | { kind: "reject"; outcome: ViewActionOutcome }
  /** Already the open argument: nothing to do. */
  | { kind: "noop" }
  /** Close the new-argument form if open, then select this argument (null: none, the panel closes). */
  | { kind: "select"; id: string | null };

const reject = (detail: NonNullable<ViewActionOutcome["detail"]>): ArgumentSelectDecision => ({ kind: "reject", outcome: { ok: false, detail } });

/** The Copilot's selection is the same state change the page's own choosing makes, but a draft is never asked about: it is refused. */
export function decideArgumentSelect(id: string | null, snap: ArgumentSelectSnapshot): ArgumentSelectDecision {
  if (!snap.argumentIds) return reject("unavailable");
  if (id !== null && !snap.argumentIds.includes(id)) return reject("not_found");
  if (id === snap.selectedId && !snap.creating) return { kind: "noop" };
  if (snap.dirty) return reject("leave_blocked");
  return { kind: "select", id };
}
