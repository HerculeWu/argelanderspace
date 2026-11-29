/**
 * Argument-library entries of the operation catalog (sci-skills-alignment ticket 08; ADR 0016/0017, contracts「与
 * sci-skills 对齐」第一款): the members of a Project's Argument Library, its cross-paper links and Audit Notes, the
 * rebuild of `library.json` and the lookups `card` / `uses`, plus the count of places that cite a member's cards.
 *
 * The domain is `argument_library`: the Copilot tool of that name and `argelanderspace argument_library <name>` come from
 * these entries. Writes to the link list (`add_member`, `remove_member`, `write_links`, `write_notes`) name the
 * fingerprint of `links.json` they read, as a write of a paper's `argument.json` does. Only `remove_member` waits for the
 * user's confirmation card: it takes the member's links and Audit Notes with it and makes every proposal and Paper
 * reference to its cards dangle, which no rebuild can bring back. The other writes change what the link list says and
 * nothing outside it, and `rebuild` only rewrites `library.json` from its inputs.
 */
import {
  ArgumentLibraryAddMemberSchema,
  ArgumentLibraryCardSchema,
  ArgumentLibraryReadResultSchema,
  ArgumentLibraryReadSchema,
  ArgumentLibraryRebuildResultSchema,
  ArgumentLibraryRebuildSchema,
  ArgumentLibraryReferencesResultSchema,
  ArgumentLibraryReferencesSchema,
  ArgumentLibraryRemoveMemberSchema,
  ArgumentLibraryTextResultSchema,
  ArgumentLibraryUsesSchema,
  ArgumentLibraryWriteLinksSchema,
  ArgumentLibraryWriteNotesSchema,
  ArgumentLibraryWriteResultSchema,
} from "./argument-library-ops.js";
import { defineOperation } from "./operation-def.js";

const DOMAIN = "argument_library" as const;

export const ARGUMENT_LIBRARY_READ_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "read",
  summary:
    "Read the Project's argument library: members (and which are left out of library.json and why), cross-paper links, Audit Notes, counts, whether library.json is stale, the fingerprint of links.json that a write must name",
  effect: "read",
  confirm: "none",
  navigates: false,
  params: ArgumentLibraryReadSchema,
  result: ArgumentLibraryReadResultSchema,
});

export const ARGUMENT_LIBRARY_ADD_MEMBER_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "add_member",
  summary:
    "Add a Work to the argument library (it must have a cite key); the key is the folder of its argument.json. Run rebuild to put it in library.json",
  effect: "write",
  confirm: "none",
  navigates: false,
  params: ArgumentLibraryAddMemberSchema,
  result: ArgumentLibraryWriteResultSchema,
});

export const ARGUMENT_LIBRARY_REMOVE_MEMBER_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "remove_member",
  summary:
    "Remove a member from the argument library, with its links and Audit Notes; waits for the user's confirmation card, which says how many proposal and Paper references to its cards will dangle. The paper's own folder is not touched",
  effect: "write",
  confirm: "card",
  navigates: false,
  params: ArgumentLibraryRemoveMemberSchema,
  result: ArgumentLibraryWriteResultSchema,
});

export const ARGUMENT_LIBRARY_WRITE_LINKS_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "write_links",
  summary:
    "Replace the cross-paper links of the link list (from = the cited paper's card, to = the card that cites it, role grounds|warrant|backing|rebuttal); both ends must be members",
  effect: "write",
  confirm: "none",
  navigates: false,
  params: ArgumentLibraryWriteLinksSchema,
  result: ArgumentLibraryWriteResultSchema,
});

export const ARGUMENT_LIBRARY_WRITE_NOTES_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "write_notes",
  summary:
    "Replace the library's Audit Notes of the link list (paper, card, note: a citing paper set against the paper it cites); the member must be in the list",
  effect: "write",
  confirm: "none",
  navigates: false,
  params: ArgumentLibraryWriteNotesSchema,
  result: ArgumentLibraryWriteResultSchema,
});

export const ARGUMENT_LIBRARY_REBUILD_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "rebuild",
  summary:
    "Rebuild library.json from the link list with the bundled library.mjs merge (members that fail its check, or whose key it does not accept yet, are left out and listed)",
  effect: "write",
  confirm: "none",
  navigates: false,
  params: ArgumentLibraryRebuildSchema,
  result: ArgumentLibraryRebuildResultSchema,
});

export const ARGUMENT_LIBRARY_CARD_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "card",
  summary: "Print one card of library.json as markdown (library.mjs card): `<key>:<card id>`",
  effect: "read",
  confirm: "none",
  navigates: false,
  params: ArgumentLibraryCardSchema,
  result: ArgumentLibraryTextResultSchema,
});

export const ARGUMENT_LIBRARY_USES_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "uses",
  summary:
    "List every card of library.json that depends on a card, directly or not (library.mjs uses): `<key>:<card id>`",
  effect: "read",
  confirm: "none",
  navigates: false,
  params: ArgumentLibraryUsesSchema,
  result: ArgumentLibraryTextResultSchema,
});

export const ARGUMENT_LIBRARY_REFERENCES_OPERATION = defineOperation({
  domain: DOMAIN,
  name: "references",
  summary:
    "Count the places of the Project that cite a member's key or one card `<key>:<card id>`: proposal round files and Paper argument files, per file; a file that cannot be read is counted as unknown, never as zero",
  effect: "read",
  confirm: "none",
  navigates: false,
  params: ArgumentLibraryReferencesSchema,
  result: ArgumentLibraryReferencesResultSchema,
});

export const ARGUMENT_LIBRARY_OPERATIONS = [
  ARGUMENT_LIBRARY_READ_OPERATION,
  ARGUMENT_LIBRARY_ADD_MEMBER_OPERATION,
  ARGUMENT_LIBRARY_REMOVE_MEMBER_OPERATION,
  ARGUMENT_LIBRARY_WRITE_LINKS_OPERATION,
  ARGUMENT_LIBRARY_WRITE_NOTES_OPERATION,
  ARGUMENT_LIBRARY_REBUILD_OPERATION,
  ARGUMENT_LIBRARY_CARD_OPERATION,
  ARGUMENT_LIBRARY_USES_OPERATION,
  ARGUMENT_LIBRARY_REFERENCES_OPERATION,
] as const;
