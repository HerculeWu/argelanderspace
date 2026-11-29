/**
 * The Project files a replaced or cleared argument graph's confirmation card counts (sci-skills-alignment, the card's
 * `citations`): a link list that does or does not list the Work's cite key, with links and Audit Notes on its cards, and
 * proposal and Paper files that cite its cards. The same scenarios run through the Copilot, the workbench's CLI route and
 * the command's own process.
 *
 * The cited names of a key `k`: `k:r-a` twice (a library card of a proposal, a Ground of a Paper), `k:r-b` once (backticked in a
 * proposal's text) and `k:e-top` once. A graph of `r-x` and `e-top` therefore breaks 3 references, a clear breaks 4.
 *
 * The link list of the link scenarios holds three links (`k:r-b` -> `hunt2021:r-z`, `hunt2021:r-z` -> `k:r-a`, so the key is
 * on the `to` end of one, and `k:e-top` -> `hunt2021:r-z`) and two Audit Notes (on `k:r-c` and `k:e-top`). The graph of
 * `r-x` and `e-top` drops the first two links and the first note; a clear drops all of them.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CitationImpact } from "@argelanderspace/contracts";

export type CitationScenario =
  | "not_member"
  | "not_member_no_refs"
  | "not_member_other_list"
  | "not_member_file_unreadable"
  | "member"
  | "member_no_refs"
  | "member_links"
  | "member_notes"
  | "member_links_notes_refs"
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

export const OTHER_KEY = "hunt2021";
export const linkListPath = (dataDir: string) => join(dataDir, "argument-library", "links.json");
export const linksOf = (key: string) => [
  { from: { paper: key, card: "r-b" }, to: { paper: OTHER_KEY, card: "r-z" }, role: "grounds" },
  { from: { paper: OTHER_KEY, card: "r-z" }, to: { paper: key, card: "r-a" }, role: "grounds" },
  { from: { paper: key, card: "e-top" }, to: { paper: OTHER_KEY, card: "r-z" }, role: "warrant" },
];
export const notesOf = (key: string) => [
  { paper: key, card: "r-c", note: "Cites hunt for the first step." },
  { paper: key, card: "e-top", note: "Departs from the abstract." },
];
/** The link list with the key as a member and these links and notes (the other member too, so the list is whole). */
export const writeLinkList = (
  dataDir: string,
  key: string,
  parts: { links?: unknown[]; notes?: unknown[] } = {}
) =>
  write(
    linkListPath(dataDir),
    `${JSON.stringify(
      {
        papers: [
          { key, dir: key },
          { key: OTHER_KEY, dir: OTHER_KEY },
        ],
        links: parts.links ?? [],
        notes: parts.notes ?? [],
      },
      null,
      2
    )}\n`
  );

export function setCitationScenario(
  root: string,
  dataDir: string,
  key: string,
  scenario: CitationScenario
): void {
  if (scenario === "list_unreadable") write(linkListPath(dataDir), "{ not a link list");
  else if (scenario === "not_member_other_list")
    write(
      linkListPath(dataDir),
      `${JSON.stringify({ papers: [{ key: OTHER_KEY, dir: OTHER_KEY }], links: [], notes: [] })}\n`
    );
  else if (scenario === "member_links") writeLinkList(dataDir, key, { links: linksOf(key) });
  else if (scenario === "member_notes") writeLinkList(dataDir, key, { notes: notesOf(key) });
  else if (scenario === "member_links_notes_refs")
    writeLinkList(dataDir, key, { links: linksOf(key), notes: notesOf(key) });
  else if (!scenario.startsWith("not_member")) writeLinkList(dataDir, key);
  if (["member_no_refs", "member_links", "member_notes", "not_member_no_refs"].includes(scenario))
    return;
  write(join(root, "proposals", "p1", "round-1.json"), proposalText(key));
  write(join(root, "papers", "x", "argument.json"), paperText(key));
  if (scenario === "file_unreadable" || scenario === "not_member_file_unreadable")
    write(join(root, "proposals", "p2", "round-1.json"), "this is not JSON");
}

/** What the card tells, for a replace by `r-x` + `e-top` and for a clear. */
export const EXPECTED: [CitationScenario, string, CitationImpact, CitationImpact][] = [
  [
    "not_member",
    "a Work that is not in the link list (none) but is cited",
    { state: "not_member", broken: 3 },
    { state: "not_member", broken: 4 },
  ],
  [
    "not_member_no_refs",
    "a Work that is not a member and nothing cites",
    { state: "not_member" },
    { state: "not_member" },
  ],
  [
    "not_member_other_list",
    "a Work a link list of other members does not list, but is cited",
    { state: "not_member", broken: 3 },
    { state: "not_member", broken: 4 },
  ],
  [
    "not_member_file_unreadable",
    "a non-member with a reference file that cannot be read",
    { state: "not_member", broken: 3, unreadable: 1 },
    { state: "not_member", broken: 4, unreadable: 1 },
  ],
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
    "member_links",
    "a member with links on its cards (the key on either end) and nothing citing it",
    { state: "member", broken: 0, links: 2 },
    { state: "member", broken: 0, links: 3 },
  ],
  [
    "member_notes",
    "a member with Audit Notes on its cards",
    { state: "member", broken: 0, notes: 1 },
    { state: "member", broken: 0, notes: 2 },
  ],
  [
    "member_links_notes_refs",
    "a member with links, Audit Notes and references",
    { state: "member", broken: 3, links: 2, notes: 1 },
    { state: "member", broken: 4, links: 3, notes: 2 },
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

/** The scenarios whose card legitimately has an `unreadable` count. */
export const HAS_UNREADABLE: CitationScenario[] = ["file_unreadable", "not_member_file_unreadable"];

/** One more place citing `r-b`: the references change after a card was shown. */
export const addReference = (root: string, key: string) =>
  write(
    join(root, "proposals", "p3", "round-1.json"),
    JSON.stringify({ version: 1, cards: [{ kind: "library", id: `${key}:r-b` }] })
  );
