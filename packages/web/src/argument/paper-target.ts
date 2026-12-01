/**
 * A Paper of the Project as the argument page's target (sci-skills-alignment ticket 14, `target.ts`): its graph is
 * `papers/<name>/argument.json`, read with the Paper's folder (`GET /api/research/papers/:name`), written whole on the
 * fingerprint the page read (`PUT .../argument`), removed by `DELETE .../argument` (the page asks its own dialog first),
 * checked by the bundled `paper-argument check` (`GET .../check`) and told about by `papers.changed`.
 *
 * What a Paper does not have: a `reading.json` (a kind change renames cards in the graph alone), an old-format graph, figures
 * served from a `figures/` folder. What it has instead: Versions, whose outlines name cards by id. They are counted, not shown here (the Versions view shows them),
 * so what a change would break is the number of outline entries that list the cards (ticket 22: `POST .../outline-impact`, the
 * count the replace/clear card is made from), exact, "at least" or not known, never zero for what was not read.
 *
 * The check keeps its two kinds apart: an `error:` line is a finding of severity `error` (the graph is not acceptable), a
 * `fault:` line one of severity `warning` and source `paper_fault` (a card to put to the element tests again).
 */
import { type ArgumentFolderRead, type PaperCheckResult, type SharedArgumentFile, versionStanding } from "@argelanderspace/contracts";
import type { ArgumentCheck, ArgumentCheckLoad, ArgumentFileLoad, ArgumentFileWrite } from "../api/argument";
import { fetchPaper, fetchPaperCheck, fetchPaperOutlineImpact, putPaperArgument } from "../api/papers";
import { apiRequest, HttpError } from "../api/request";
import { onPapersChanged } from "../api/ws";
import type { ArgumentTarget } from "./target";

/** The cards a check line names: `argument "r-width": …` and `figure "f-1": …`. */
const namedCards = (line: string, known: ReadonlySet<string>): string[] => [...new Set([...line.matchAll(/(?:argument|figure) "([^"]+)"/g)].map((m) => m[1] as string))].filter((id) => known.has(id));

/** A Paper's check as the page's check: errors and faults as two kinds of finding, the graph rules as the script said. */
export function checkOfPaper(result: Extract<PaperCheckResult, { ok: true }>, known: ReadonlySet<string>): ArgumentCheck {
  return {
    findings: [
      ...result.errors.map((message) => ({ severity: "error" as const, source: "library_check" as const, message, cards: namedCards(message, known) })),
      ...result.faults.map((message) => ({ severity: "warning" as const, source: "paper_fault" as const, message, cards: namedCards(message, known) })),
    ],
    // a check whose output was cut is not a whole result: never shown as the graph rules having run clean
    graphRules: result.truncated && result.graphRules === "ran" ? "partial" : result.graphRules,
    fingerprint: result.fingerprint,
    note: result.note,
    at: Date.now(),
  };
}

export function paperTarget(name: string): ArgumentTarget {
  const clear = async (expected: string) => {
    try {
      await apiRequest<unknown>(`/api/research/papers/${encodeURIComponent(name)}/argument?expected_fingerprint=${encodeURIComponent(expected)}`, { method: "DELETE" });
      return { kind: "ok" as const };
    } catch (error) {
      if (error instanceof HttpError) {
        const b = (error.body ?? {}) as { status?: string; detail?: unknown; fingerprint?: unknown; reason?: unknown };
        if (error.status === 404) return { kind: "not-found" as const };
        if (error.status === 409 && b.status === "conflict") return { kind: "conflict" as const, fingerprint: typeof b.fingerprint === "string" ? b.fingerprint : null };
        if (error.status === 409 && b.status === "refused") return b.reason === "file" ? { kind: "corrupt" as const } : { kind: "unusable" as const };
        if (error.status === 409) return { kind: "unusable" as const };
        return { kind: "error" as const, unreachable: error.status === 0 };
      }
      return { kind: "error" as const, unreachable: false };
    }
  };
  return {
    kind: "paper",
    id: name,
    hasReading: false,
    hasLegacy: false,
    texts: {
      clearScope: "research.paper.texts.clearScope",
      emptyTitle: "research.paper.texts.emptyTitle",
      emptyHint: "research.paper.texts.emptyHint",
      figureNoImage: "research.paper.texts.figureNoImage",
      impactFailed: "research.paper.texts.impactFailed",
    },
    async readFile(signal): Promise<ArgumentFileLoad> {
      const read = await fetchPaper(name, signal);
      if (!read.ok) return { kind: "error", unreachable: read.kind === "unreachable" };
      const data = read.data;
      if (!data.ok) return data.status === "not_found" ? { kind: "not-found" } : data.status === "problem" || data.status === "error" ? { kind: "corrupt" } : { kind: "unusable" };
      if (data.argument.state === "problem") return { kind: "corrupt" };
      const folder: ArgumentFolderRead = {
        work_id: name,
        key: name,
        folder: name,
        argument: data.argument.state === "ok" ? (data.argument.file as SharedArgumentFile) : null,
        fingerprint: data.argument.state === "ok" ? data.argument.fingerprint : null,
        reading: { state: "absent" },
        figures: [],
      };
      return { kind: "ok", read: folder };
    },
    async writeFile(argument, expected): Promise<ArgumentFileWrite> {
      const out = await putPaperArgument(name, argument, expected);
      switch (out.kind) {
        case "ok":
          return { kind: "ok", fingerprint: out.fingerprint, changed: !out.unchanged };
        case "conflict":
          return { kind: "conflict", fingerprint: out.fingerprint };
        case "invalid":
          return { kind: "invalid", problems: out.problems, more: out.more, detail: out.detail };
        case "refused":
          return { kind: "unusable" };
        case "error":
          return { kind: "error", unreachable: out.unreachable };
      }
    },
    async check(signal): Promise<ArgumentCheckLoad> {
      const [result, read] = await Promise.all([fetchPaperCheck(name, signal), fetchPaper(name, signal)]);
      if (!result.ok) return { kind: "error", reason: result.kind === "unreachable" ? "unreachable" : "server", note: result.detail };
      if (!result.data.ok) return { kind: "error", reason: "server", note: result.data.detail };
      const file = read.ok && read.data.ok && read.data.argument.state === "ok" ? (read.data.argument.file as SharedArgumentFile) : null;
      const known = new Set(file ? [...file.arguments.map((a) => a.id), ...file.figures.map((f) => f.id)] : []);
      return { kind: "ok", check: checkOfPaper(result.data, known) };
    },
    async impact(ask, signal) {
      // the cards that go dangling are the ones that go AND the old ids of those that get a new one (a kind change)
      const ids = [...new Set([...ask.gone, ...ask.renamed])];
      const [read, counted] = await Promise.all([fetchPaper(name, signal), fetchPaperOutlineImpact(name, ids, signal)]);
      if (!read.ok || !read.data.ok) return { kind: "error", unreachable: !read.ok && read.kind === "unreachable" };
      // no answer to the count is not an answer of "not known": the server did not say its folder cannot be listed (that is
      // `state: "unknown"` in an answer); the request failed (500, no connection, a refusal), so the dialog says so
      if (!counted.ok) return { kind: "error", unreachable: counted.kind === "unreachable" };
      return {
        kind: "ok",
        impact: {
          fingerprint: read.data.argument.state === "ok" ? read.data.argument.fingerprint : null,
          gone: [...ask.gone],
          renamed: [...ask.renamed],
          citations: { state: "not_member", broken: 0, unreadable: 0 },
          // the Version folders, as far as known (the card says the same beside the entries)
          ...(versionStanding(read.data).state === "unknown" ? {} : { versions: read.data.versions.length }),
          versionsState: versionStanding(read.data).state,
          // the outline entries that list these cards; a count that could not be asked is "not known", never zero
          outline: counted.data,
          reading: { state: "absent", dangling: { notes: 0, references: 0 }, rewritten: { notes: 0, references: 0 } },
        },
      };
    },
    clearFile: clear,
    onChanged: (handler, onResync) =>
      onPapersChanged((names) => {
        if (names.length === 0 || names.includes(name)) handler();
      }, onResync),
  };
}
