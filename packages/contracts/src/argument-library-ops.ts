/**
 * The Argument Library of a Project (sci-skills-alignment ticket 08; ADR 0017, contracts「与 sci-skills 对齐」第一款):
 * the set of Works the user chose, kept as the `papers` of sci-skills' LINK LIST, `<dataDir>/argument-library/links.json`,
 * with the cross-paper `links` and the library's Audit Notes (`notes`) beside them. `library.json` is rebuilt from that
 * file by the bundled `library.mjs merge`; nothing here restates what the script does with it.
 *
 * What lives here: the link list's shape (as the workbench reads and writes it), the parameters and answers of the
 * `argument_library` operations, the HTTP shapes of the read, and the WebSocket message that says a file of the library
 * changed. The format of `links.json` is upstream's (`build-argument-library/merging.md`); the only difference is that a
 * member's `key` is stored whatever it is: a key the upstream script's `KEY` rule (`^[A-Za-z0-9._-]+$`) does not accept
 * yet (a bibcode with `&` or `+`, a key with a non-ASCII letter) is reported by the read and left out of a rebuild, never
 * rewritten and never papered over.
 */
import { z } from "zod";

/** The link list's file name inside `<dataDir>/argument-library/` (the folder names of papers can never be this). */
export const LINK_LIST_FILE = "links.json";

/** Edge roles of a link, as `library.mjs` has them. */
export const LINK_ROLES = ["grounds", "warrant", "backing", "rebuttal"] as const;
export type LinkRole = (typeof LINK_ROLES)[number];

/** The upstream `KEY` rule: a key becomes an id prefix, so it carries no `:`; letters, digits, `.`, `_`, `-` only. */
export const UPSTREAM_KEY_RULE = /^[A-Za-z0-9._-]+$/;
export const keyAcceptedUpstream = (key: string): boolean => UPSTREAM_KEY_RULE.test(key);

const Text = z.string().min(1).max(20000);

/**
 * One end of a link or the card of a note: a member's key and a card id of that member's `argument.json`. The link list is
 * a file people and agents also write by hand, and the workbench keeps what it does not know: `read` hands back an item
 * with its unknown keys and `write_links` / `write_notes` accept it as read (so a read followed by a write of the same
 * values leaves the file's bytes alone), instead of forcing the caller to drop what someone wrote.
 */
export const LinkEndSchema = z
  .object({ paper: z.string().min(1).max(256), card: z.string().min(1).max(256) })
  .loose();
export type LinkEnd = z.infer<typeof LinkEndSchema>;

/** A cross-paper link: `from` is the cited paper's argument, `to` the card that cites it. */
export const LinkSchema = z
  .object({ from: LinkEndSchema, to: LinkEndSchema, role: z.enum(LINK_ROLES) })
  .loose();
export type Link = z.infer<typeof LinkSchema>;

/** An Audit Note of the library, on one card of one member. */
export const NoteSchema = z
  .object({ paper: z.string().min(1).max(256), card: z.string().min(1).max(256), note: Text })
  .loose();
export type Note = z.infer<typeof NoteSchema>;

/** A member as `papers` lists it: `dir` is the folder, relative to the link list's directory. */
export const MemberEntrySchema = z
  .object({
    key: z.string().min(1),
    dir: z.string().min(1),
    label: z.string().optional(),
    year: z.number().int().optional(),
  })
  .loose();
export type MemberEntry = z.infer<typeof MemberEntrySchema>;

/** What a read of the link list says about it. */
export const LinkListStateSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("absent"), fingerprint: z.null() }),
  z.object({ state: z.literal("ok"), fingerprint: z.string() }),
  z.object({
    state: z.literal("invalid"),
    /** The SHA-256 of the bytes when they could be read at all; `null` when the file could not be read. */
    fingerprint: z.string().nullable(),
    reason: z.enum(["unreadable", "not_json", "shape"]),
    problems: z.array(z.string()),
  }),
]);
export type LinkListState = z.infer<typeof LinkListStateSchema>;

const Fingerprint = z
  .string()
  .nullable()
  .describe(
    "The fingerprint of links.json that the read gave (null when it said there is no link list yet): a write on top of anything else is refused"
  );

// ---- operation parameters ----------------------------------------------------------------------- //

export const ArgumentLibraryReadSchema = z.object({}).strict();
export const ArgumentLibraryAddMemberSchema = z
  .object({
    workId: z.string().min(1).describe("The Work to add (its cite key is the member's key)"),
    label: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe("How the viewer names it; default: the key"),
    year: z
      .number()
      .int()
      .min(0)
      .max(3000)
      .optional()
      .describe("Default: the year in the paper's reading.json"),
    expectedFingerprint: Fingerprint,
  })
  .strict();
export const ArgumentLibraryRemoveMemberSchema = z
  .object({
    key: z.string().min(1).describe("The member's key"),
    expectedFingerprint: Fingerprint,
  })
  .strict();
export const ArgumentLibraryWriteLinksSchema = z
  .object({
    links: z
      .array(LinkSchema)
      .max(5000)
      .describe("The whole list of cross-paper links, replacing the old one"),
    expectedFingerprint: Fingerprint,
  })
  .strict();
export const ArgumentLibraryWriteNotesSchema = z
  .object({
    notes: z
      .array(NoteSchema)
      .max(5000)
      .describe("The whole list of the library's Audit Notes, replacing the old one"),
    expectedFingerprint: Fingerprint,
  })
  .strict();
export const ArgumentLibraryRebuildSchema = z.object({}).strict();
const CardId = z
  .string()
  .min(1)
  .max(600)
  .describe("`<key>:<card id>`, as library.json names a card");
export const ArgumentLibraryCardSchema = z.object({ id: CardId }).strict();
export const ArgumentLibraryUsesSchema = z.object({ id: CardId }).strict();
export const ArgumentLibraryReferencesSchema = z
  .object({
    id: z.string().min(1).max(600).describe("A member's key, or `<key>:<card id>`"),
  })
  .strict();

/** The actions of the Copilot `argument_library` tool: exactly the cataloged operations. */
export const ARGUMENT_LIBRARY_TOOL_ACTIONS = [
  "read",
  "add_member",
  "remove_member",
  "write_links",
  "write_notes",
  "rebuild",
  "card",
  "uses",
  "references",
] as const;

// ---- answers -------------------------------------------------------------------------------------- //

/** One place that cites a member's card: a proposal round file or a Paper's argument file. */
export const ReferenceFileSchema = z.object({
  kind: z.enum(["proposal", "paper"]),
  /** Relative to the Project folder, `/`-separated. */
  path: z.string(),
  /** How many times the target is cited in it; `null` when the file could not be read or does not have the format. */
  count: z.number().int().nonnegative().nullable(),
  /** Why `count` is `null`. */
  problem: z
    .enum([
      "unreadable",
      "not_json",
      "bad_shape",
      "unknown_version",
      "symbolic_link",
      "not_regular_file",
      /** Over the size a reference file is read at (32 MB): not read, so not counted. */
      "too_large",
    ])
    .optional(),
});
export type ReferenceFile = z.infer<typeof ReferenceFileSchema>;

/**
 * How many places of the Project cite a key (or one card): `known` counts the files that could be read; `unknown` is how
 * many could not, so the real number is at least `known` and an unreadable file is never taken for zero.
 */
export const ReferenceCountSchema = z.object({
  target: z.object({ key: z.string(), card: z.string().nullable() }),
  known: z.number().int().nonnegative(),
  unknown: z.number().int().nonnegative(),
  files: z.array(ReferenceFileSchema),
});
export type ReferenceCount = z.infer<typeof ReferenceCountSchema>;

/** Why a member is not in `library.json`. */
export const MemberLeftOutSchema = z.discriminatedUnion("reason", [
  /** The upstream script's key rule does not accept this key yet (bibcodes with `&` or `+`, non-ASCII letters). */
  z.object({ reason: z.literal("upstream_key_rule"), detail: z.string() }),
  /** Not rebuilt yet: the member passes the script's `check`, and `library.json` was made without it. */
  z.object({ reason: z.literal("not_rebuilt") }),
  /** `library.mjs check` found these problems in the member's folder (the script's own lines). */
  z.object({ reason: z.literal("check_failed"), problems: z.array(z.string()) }),
  /** The check could not be run (no bundled scripts here, or the call was refused); the lines say what happened. */
  z.object({ reason: z.literal("check_unavailable"), detail: z.string() }),
  /**
   * The member's `dir` does not name a folder inside the argument library (absolute, with `..`, through a symbolic link,
   * or resolving elsewhere): the bundled script's merge would refuse the whole list, so the member is left out and the
   * others are merged. Fix `dir` by hand.
   */
  z.object({ reason: z.literal("dir_outside_library"), detail: z.string() }),
  /**
   * The member's `argument.json` or `reading.json` is not a regular file (a pipe, a socket, a device, a folder): it is
   * never opened (a pipe would block the read), and `library check` is not run on the folder.
   */
  z.object({ reason: z.literal("not_regular_file"), detail: z.string() }),
]);
export type MemberLeftOut = z.infer<typeof MemberLeftOutSchema>;

export const LibraryMemberSchema = z.object({
  key: z.string(),
  dir: z.string(),
  label: z.string(),
  year: z.number().int().nullable(),
  /**
   * The Work that carries this key now; `null` when none does (merged away or deleted) — unless `workState` is
   * `unreadable`, when the literature library could not be read and nothing is known about the Work.
   */
  workId: z.string().nullable(),
  title: z.string().nullable(),
  /** `found`, `none` (no Work has this key), or `unreadable` (the Works could not be read: unknown, not "none"). */
  workState: z.enum(["found", "none", "unreadable"]),
  /** In the current `library.json`: `true`, `false`, or `null` when there is no readable `library.json`. */
  inLibrary: z.boolean().nullable(),
  leftOut: MemberLeftOutSchema.optional(),
});
export type LibraryMember = z.infer<typeof LibraryMemberSchema>;

/** What makes `library.json` older than its inputs. Compared by content, never by modification time. */
export const StaleReasonSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("member_missing"), key: z.string() }),
  z.object({ kind: z.literal("member_removed"), key: z.string() }),
  z.object({
    kind: z.literal("member_changed"),
    key: z.string(),
    what: z.enum(["entry", "identity", "arguments", "figures", "edges", "references", "audit"]),
  }),
  z.object({ kind: z.literal("links_changed") }),
]);
export type StaleReason = z.infer<typeof StaleReasonSchema>;

export const LibraryJsonStateSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("absent") }),
  /** Holds what a rebuild of the present inputs would hold (as far as the comparison goes). */
  z.object({ state: z.literal("current"), fingerprint: z.string() }),
  z.object({
    state: z.literal("stale"),
    fingerprint: z.string(),
    reasons: z.array(StaleReasonSchema),
  }),
  /**
   * Not told: an input could not be read, so nothing can be said about it; `unreadable` names them. `problem:
   * "unknown_version"`: library.json has a `version` this build does not know (`version` says which), so its content
   * cannot be compared.
   */
  z.object({
    state: z.literal("unknown"),
    fingerprint: z.string(),
    unreadable: z.array(z.string()),
    reasons: z.array(StaleReasonSchema),
    problem: z.literal("unknown_version").optional(),
    version: z.unknown().optional(),
  }),
  /** `library.json` itself cannot be used. */
  z.object({ state: z.literal("unreadable"), reason: z.enum(["unreadable", "not_json", "shape"]) }),
]);
export type LibraryJsonState = z.infer<typeof LibraryJsonStateSchema>;

export const LibraryStatsSchema = z.object({
  members: z.number().int().nonnegative(),
  inLibrary: z.number().int().nonnegative(),
  leftOut: z.number().int().nonnegative(),
  links: z.number().int().nonnegative(),
  notes: z.number().int().nonnegative(),
  /** From `library.json`; `null` without a usable one. */
  cards: z.number().int().nonnegative().nullable(),
  edges: z.number().int().nonnegative().nullable(),
  crossEdges: z.number().int().nonnegative().nullable(),
});

export const ArgumentLibraryFailureSchema = z
  .object({
    ok: z.literal(false),
    status: z.enum([
      "not_found",
      "rejected",
      "invalid",
      "conflict",
      "expired",
      "unsupported",
      "unavailable",
      "error",
      "unknown",
      "declined",
      "denied",
      "workbench_required",
      "interrupted",
    ]),
    detail: z.string(),
    /** `conflict`: what links.json is now. */
    fingerprint: z.string().nullable().optional(),
    issues: z.array(z.unknown()).optional(),
  })
  .passthrough();

export const ArgumentLibraryReadResultSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      status: z.literal("ok"),
      linkList: LinkListStateSchema,
      members: z.array(LibraryMemberSchema),
      links: z.array(LinkSchema),
      notes: z.array(NoteSchema),
      library: LibraryJsonStateSchema,
      stats: LibraryStatsSchema,
      /** Names of the files directly in `shorts/` and `writing/` (listed, never read here). */
      shorts: z.array(z.string()),
      writing: z.array(z.string()),
      /** Which of the two folders exist but could not be listed (their array is then empty, which is not "no files"). */
      unreadableFolders: z.array(z.enum(["shorts", "writing"])).optional(),
    })
    .strict(),
  ArgumentLibraryFailureSchema,
]);

export type ArgumentLibraryReadResult = z.infer<typeof ArgumentLibraryReadResultSchema>;

export const ArgumentLibraryWriteResultSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      status: z.enum(["ok", "noop"]),
      /** What links.json holds now. */
      fingerprint: z.string(),
      members: z.number().int().nonnegative(),
      links: z.number().int().nonnegative(),
      notes: z.number().int().nonnegative(),
      /** `remove_member`: what went with the member (its links and notes) and what the card showed. */
      removed: z
        .object({
          key: z.string(),
          links: z.number().int().nonnegative(),
          notes: z.number().int().nonnegative(),
          references: ReferenceCountSchema,
        })
        .strict()
        .optional(),
      /** `add_member`: the entry written. */
      member: MemberEntrySchema.optional(),
      /** `library.json` is as it was: rebuild when the library should reflect this. */
      note: z.string().optional(),
    })
    .strict(),
  ArgumentLibraryFailureSchema,
]);

export const ArgumentLibraryRebuildResultSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      status: z.literal("ok"),
      /** The members in the new `library.json`. */
      included: z.array(z.string()),
      /** Members left out of this rebuild and why; their links and notes are left out too. */
      excluded: z.array(z.object({ key: z.string(), leftOut: MemberLeftOutSchema }).strict()),
      /** Links and notes of the link list that touch an excluded member and so were not merged. */
      droppedLinks: z.number().int().nonnegative(),
      droppedNotes: z.number().int().nonnegative(),
      /** `cycle across papers:` lines the script printed. */
      cycles: z.array(z.string()),
      /** The script's own `wrote …` line. */
      wrote: z.string(),
      stdout: z.string(),
    })
    .strict(),
  ArgumentLibraryFailureSchema,
]);

/** `card` and `uses` print what the script prints. */
export const ArgumentLibraryTextResultSchema = z.union([
  z.object({ ok: z.literal(true), status: z.literal("ok"), text: z.string() }).strict(),
  ArgumentLibraryFailureSchema,
]);

export const ArgumentLibraryReferencesResultSchema = z.union([
  z
    .object({ ok: z.literal(true), status: z.literal("ok"), references: ReferenceCountSchema })
    .strict(),
  ArgumentLibraryFailureSchema,
]);

// ---- WebSocket ------------------------------------------------------------------------------------- //

/**
 * A file of the argument library, beside the paper folders, changed (the server's own write, a research skill or a hand
 * edit): `library` = `library.json`, `links` = `links.json`, `shorts` = `shorts/`, `writing` = `writing/`. A paper folder's
 * own files are `argument.changed`. The page rereads `GET /api/argument-library`.
 */
export const WsArgumentLibraryChangedSchema = z.object({
  type: z.literal("argument-library.changed"),
  parts: z.array(z.enum(["library", "links", "shorts", "writing"])).min(1),
  /** ISO-8601 timestamp. */
  at: z.string(),
});
export type WsArgumentLibraryChanged = z.infer<typeof WsArgumentLibraryChangedSchema>;

// ---- the Library page's own HTTP shapes (ticket 09) ---------------------------------------------------- //

/** A card of `library.json` as the page draws it (ids are `<key>:<card id>`); fields of the wrong type are left out, not coerced. */
export const LibraryGraphCardSchema = z.object({
  id: z.string(),
  paper: z.string(),
  kind: z.string(),
  title: z.string(),
  claim: z.string(),
  grounds: z.array(z.object({ text: z.string(), source: z.string().optional() }).strict()),
  warrant: z.string(),
  backing: z.string(),
  qualifier: z.string(),
  rebuttal: z.string(),
  rank: z.string().optional(),
  sentence: z.string().optional(),
  references: z.array(z.string()),
  /** The Audit Notes that name this card (the paper's own, then the link list's, then a cycle note), as `library.json` has them. */
  audit: z.array(z.string()),
});
export type LibraryGraphCard = z.infer<typeof LibraryGraphCardSchema>;

export const ArgumentLibraryGraphResultSchema = z.discriminatedUnion("state", [
  z.object({ ok: z.literal(true), status: z.literal("ok"), state: z.literal("absent") }).strict(),
  z
    .object({
      ok: z.literal(true),
      status: z.literal("ok"),
      state: z.literal("unreadable"),
      reason: z.enum(["unreadable", "not_json", "shape"]),
    })
    .strict(),
  z
    .object({
      ok: z.literal(true),
      status: z.literal("ok"),
      state: z.literal("ok"),
      fingerprint: z.string(),
      /** `library.json`'s `version`, `null` when it is absent or not a number. */
      version: z.number().nullable(),
      papers: z.array(
        z
          .object({
            key: z.string(),
            label: z.string(),
            year: z.number().int().nullable(),
            title: z.string().nullable(),
          })
          .strict()
      ),
      cards: z.array(LibraryGraphCardSchema),
      edges: z.array(
        z
          .object({ from: z.string(), to: z.string(), role: z.string(), cross: z.boolean() })
          .strict()
      ),
      /** Entries of `library.json` that lacked what the page needs (an id, a key) and were not shown. */
      skipped: z.number().int().nonnegative(),
    })
    .strict(),
]);
export type ArgumentLibraryGraphResult = z.infer<typeof ArgumentLibraryGraphResultSchema>;

const FingerprintOrNull = z.string().nullable();
export const ArgumentLibraryAddRequestSchema = z
  .object({
    workId: z.string().min(1),
    label: z.string().min(1).max(200).optional(),
    year: z.number().int().min(0).max(3000).optional(),
    expectedFingerprint: FingerprintOrNull,
  })
  .strict();
export const ArgumentLibraryRemoveRequestSchema = z
  .object({
    expectedFingerprint: z.string(),
    /** The digest of the numbers the page's dialog showed (the removal impact's digest). */
    digest: z.string().min(1),
    workUnreadable: z.boolean(),
  })
  .strict();
export const ArgumentLibraryLinksRequestSchema = z
  .object({ links: z.array(LinkSchema).max(5000), expectedFingerprint: FingerprintOrNull })
  .strict();
export const ArgumentLibraryNotesRequestSchema = z
  .object({ notes: z.array(NoteSchema).max(5000), expectedFingerprint: FingerprintOrNull })
  .strict();

/** What `GET /api/argument-library/removal` answers: the numbers the page's removal dialog shows. */
export const ArgumentLibraryRemovalSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      status: z.literal("ok"),
      impact: z.object({
        key: z.string(),
        label: z.string(),
        work: z.object({ id: z.string(), title: z.string() }).nullable(),
        workUnreadable: z.boolean(),
        links: z.number().int().nonnegative(),
        notes: z.number().int().nonnegative(),
        references: ReferenceCountSchema,
        fingerprint: z.string(),
        digest: z.string(),
      }),
    })
    .strict(),
  ArgumentLibraryFailureSchema,
]);
export type ArgumentLibraryRemoval = z.infer<typeof ArgumentLibraryRemovalSchema>;

/**
 * What the Library page tells the Copilot while it shows the argument library (ticket 09): the mode, the member and card
 * the user has open, and how the library stands. No card text: the `argument_library` tool reads the cards. Ids and keys are
 * cut at a length (marked), so one long name from a file cannot grow the page context.
 */
export const ArgumentLibraryPageSchema = z
  .object({
    phase: z.enum(["loading", "ready", "failed"]),
    /** `overview`: papers and the links between them; `panorama`: every card. */
    mode: z.enum(["overview", "panorama"]),
    members: z.number().int().nonnegative(),
    /** How `links.json` reads: `ok`, `absent`, an invalid reason, or `failed` / `loading`. */
    linkListState: z.string().max(40),
    /** How `library.json` reads: `current`, `stale`, `unknown`, `absent`, `unreadable`, or `failed` / `loading`. */
    libraryState: z.string().max(40),
    leftOut: z.number().int().nonnegative(),
    auditNotes: z.number().int().nonnegative(),
    openMember: z
      .object({ key: z.string().max(200), cut: z.boolean().optional() })
      .strict()
      .nullable(),
    selectedCard: z
      .object({ id: z.string().max(600), cut: z.boolean().optional() })
      .strict()
      .nullable(),
  })
  .strict();
export type ArgumentLibraryPage = z.infer<typeof ArgumentLibraryPageSchema>;
