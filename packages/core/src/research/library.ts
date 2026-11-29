/**
 * Where the library cards of a proposal round stand against the Project's `library.json` (sci-skills-alignment ticket 12;
 * "a reference that no longer resolves is only text, never an error": contracts「与 sci-skills 对齐」第一款), and the
 * `<key>:<card>` references the cards' texts write in backticks. Resolved when
 * the page reads a round, never stored. `library.json` is read as a regular file with the size limit of every research
 * read; only its `papers` keys and `arguments` / `figures` ids are looked at (the file is the library script's output and
 * is not the page's to judge).
 */
import type { LibraryResolution, ProposalRound } from "@argelanderspace/contracts";
import { libraryRefs, RESEARCH_LIMITS } from "@argelanderspace/contracts";
import { readProjectFileBytes } from "./proposals.js";

export function resolveLibraryCards(
  libraryJsonPath: string,
  round: ProposalRound | null
): LibraryResolution {
  // the round's library cards, and every `<key>:<card>` its texts name in backticks (a reference that is only text)
  const ids = round
    ? [
        ...new Set([
          ...round.cards.filter((c) => c.kind === "library").map((c) => c.id),
          ...libraryRefs(round),
        ]),
      ]
    : [];
  const bytes = readProjectFileBytes(libraryJsonPath, RESEARCH_LIMITS.fileMaxBytes);
  if (bytes.state === "absent") return { state: "absent", cards: {} };
  if (bytes.state === "problem") return { state: "problem", problem: bytes.problem, cards: {} };
  let library: { papers?: unknown; arguments?: unknown; figures?: unknown } | null;
  try {
    library = JSON.parse(bytes.value.toString("utf8"));
  } catch {
    return { state: "problem", problem: { kind: "not_json" }, cards: {} };
  }
  if (typeof library !== "object" || library === null || !Array.isArray(library.papers))
    return {
      state: "problem",
      problem: { kind: "schema_invalid", messages: ["library.json has no papers list"] },
      cards: {},
    };
  const keys = new Set(
    library.papers
      .map((p) => (p as { key?: unknown } | null)?.key)
      .filter((k): k is string => typeof k === "string")
  );
  const cardIds = new Set(
    [library.arguments, library.figures].flatMap((list) =>
      Array.isArray(list)
        ? list
            .map((c) => (c as { id?: unknown } | null)?.id)
            .filter((i): i is string => typeof i === "string")
        : []
    )
  );
  const cards: LibraryResolution["cards"] = {};
  for (const id of ids) {
    const key = id.slice(0, Math.max(0, id.indexOf(":")));
    cards[id] = cardIds.has(id) ? "found" : keys.has(key) ? "missing_card" : "missing_paper";
  }
  return { state: "ok", cards };
}
