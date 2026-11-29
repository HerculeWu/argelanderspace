/**
 * Synthetic argument files in the shared schema for the view's tests (ticket 06). Invented content; every file here passes
 * the upstream validator (a test says so), so a test that breaks one does it on purpose.
 */
import type { ArgumentFolderRead, SharedArgument, SharedArgumentFile } from "@argelanderspace/contracts";

export const KEY = "2024Zhang.....1X";
export const FP = "a".repeat(64);

const card = (over: Partial<SharedArgument> & Pick<SharedArgument, "id" | "kind" | "title">): SharedArgument => ({
  claim: `Claim of ${over.title}`,
  grounds: [{ text: "A plain ground without numbers." }],
  warrant: `Warrant of ${over.title}`,
  warrant_implicit: false,
  backing: "",
  qualifier: "",
  rebuttal: "",
  sources: [],
  cites: [],
  ...over,
});

/** Six cards of five kinds, two Ends, a figure and a table; no cycles, every card on a path to an End. */
export function sharedFile(): SharedArgumentFile {
  return {
    version: 1,
    paper: { id: KEY, title: "A synthetic cluster paper" },
    arguments: [
      card({ id: "n-prior", kind: "native", title: "The prior fixes the slope", grounds: [{ text: "Textbook result.", source: "Kroupa" }], cites: ["2001MNRAS.322..231K"] }),
      card({ id: "m-sim", kind: "method", title: "N-body runs follow the cluster", sources: ["Sect. 2"] }),
      card({
        id: "r-width",
        kind: "result",
        title: "The tail widens with time",
        claim: "The tail width grows from 21 to 29 pc.",
        grounds: [
          { text: "The width at each age is shown.", source: "f-width" },
          { text: "At 700 Myr it is 29 pc.", source: "Sect. 3.2" },
        ],
        warrant_implicit: true,
        sources: ["Fig. 4", "Sect. 3.2"],
      }),
      card({ id: "d-mech", kind: "discussion", title: "Tidal heating explains it", qualifier: "within the simulated range", rebuttal: "unless the initial rotation differs" }),
      card({ id: "e-main", kind: "end", title: "Tails widen as clusters age", rank: "main", sentence: "We show that tidal tails widen as clusters age.", reader: "Cluster dynamicists" }),
      card({ id: "e-side", kind: "end", title: "A side remark on rotation", rank: "side", sentence: "Rotation changes the width by 10 per cent at most.", reader: "Modellers" }),
    ],
    figures: [
      { id: "f-width", kind: "figure", file: `figures/${KEY}-f-width.png`, shows: "Fig. 4: tail width against age" },
      { id: "t-runs", kind: "table", file: "Table 1", shows: "Table 1: the runs" },
    ],
    edges: [
      { from: "n-prior", to: "m-sim", role: "grounds" },
      { from: "m-sim", to: "r-width", role: "warrant" },
      { from: "r-width", to: "d-mech", role: "grounds" },
      { from: "d-mech", to: "e-main", role: "grounds" },
      { from: "m-sim", to: "e-main", role: "backing" },
      { from: "r-width", to: "e-side", role: "grounds" },
      { from: "n-prior", to: "d-mech", role: "rebuttal" },
    ],
  };
}

/** What `GET /api/works/:id/argument` answers for a file (or none). */
export function readOf(file: SharedArgumentFile | null, over: Partial<ArgumentFolderRead> = {}): ArgumentFolderRead {
  return { work_id: "arxiv:0000.00001", key: KEY, folder: KEY, argument: file, fingerprint: file ? FP : null, reading: { state: "absent" }, figures: [], ...over };
}

/** A card nothing uses that is not an End, and a Native that another card feeds. */
export function withKindMismatches(): SharedArgumentFile {
  const f = sharedFile();
  f.arguments.push(card({ id: "r-loose", kind: "result", title: "Nothing uses this" }));
  f.edges.push({ from: "m-sim", to: "n-prior", role: "grounds" });
  return f;
}

/** The old-format graph of a Work (version 1 with `rev`). */
export function legacyGraph() {
  const a = (id: string, kind: "native" | "end" | "normal", title: string) => ({ id, title, claim: `Claim ${title}`, grounds: "Old grounds paragraph.", warrant: "Old warrant.", backing: "", qualifier: "", rebuttal: "", warrant_implicit: false, kind, sources: [] as { text: string }[] });
  return {
    version: 1 as const,
    rev: 4,
    work_id: "arxiv:0000.00001",
    arguments: [a("a1", "native", "Old native"), a("a2", "normal", "Old step"), a("a3", "end", "Old end")],
    edges: [
      { from: "a1", to: "a2", role: "grounds" as const },
      { from: "a2", to: "a3", role: "grounds" as const },
    ],
  };
}
