/**
 * The Project files a replaced or cleared argument graph's confirmation card counts (sci-skills-alignment, the card's
 * `citations`): a link list that does or does not list the Work's cite key, and proposal and Paper files that cite its
 * cards. The same scenarios run through the Copilot, the workbench's CLI route and the command's own process.
 *
 * The cited names of a key `k`: `k:r-a` twice (a library card of a proposal, a Ground of a Paper), `k:r-b` once (backticked in a
 * proposal's text) and `k:e-top` once. A graph of `r-x` and `e-top` therefore breaks 3 references, a clear breaks 4.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CitationImpact } from "@argelanderspace/contracts";

export type CitationScenario =
  | "not_member"
  | "member"
  | "member_no_refs"
  | "list_unreadable"
  | "file_unreadable";

const write = (file: string, text: string) => {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
};

export const proposalText = (key: string) =>
  JSON.stringify({
    version: 1,
    cards: [
      { kind: "library", id: `${key}:r-a` },
      { kind: "library", id: `${key}:e-top` },
      { kind: "claim", text: `see \`${key}:r-b\` for it` },
    ],
  });
export const paperText = (key: string) =>
  JSON.stringify({
    version: 1,
    arguments: [{ id: "c", grounds: [{ text: "g", source: `${key}:r-a` }], sources: [] }],
  });

export function setCitationScenario(
  root: string,
  dataDir: string,
  key: string,
  scenario: CitationScenario
): void {
  const links = join(dataDir, "argument-library", "links.json");
  if (scenario === "list_unreadable") write(links, "{ not a link list");
  else if (scenario !== "not_member")
    write(
      links,
      `${JSON.stringify({ papers: [{ key, dir: key }], links: [], notes: [] }, null, 2)}\n`
    );
  if (scenario === "member_no_refs") return;
  write(join(root, "proposals", "p1", "round-1.json"), proposalText(key));
  write(join(root, "papers", "x", "argument.json"), paperText(key));
  if (scenario === "file_unreadable")
    write(join(root, "proposals", "p2", "round-1.json"), "this is not JSON");
}

/** What the card tells, for a replace by `r-x` + `e-top` and for a clear. */
export const EXPECTED: [CitationScenario, string, CitationImpact, CitationImpact][] = [
  ["not_member", "a Work that is not a member", { state: "not_member" }, { state: "not_member" }],
  [
    "member",
    "a member that is cited",
    { state: "member", broken: 3 },
    { state: "member", broken: 4 },
  ],
  [
    "member_no_refs",
    "a member nothing cites",
    { state: "member", broken: 0 },
    { state: "member", broken: 0 },
  ],
  [
    "list_unreadable",
    "a link list that cannot be read",
    { state: "unknown" },
    { state: "unknown" },
  ],
  [
    "file_unreadable",
    "a reference file that cannot be read",
    { state: "member", broken: 3, unreadable: 1 },
    { state: "member", broken: 4, unreadable: 1 },
  ],
];

/** One more place citing `r-b`: the references change after a card was shown. */
export const addReference = (root: string, key: string) =>
  write(
    join(root, "proposals", "p3", "round-1.json"),
    JSON.stringify({ version: 1, cards: [{ kind: "library", id: `${key}:r-b` }] })
  );
