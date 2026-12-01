/**
 * The Copilot's `argument_library` tool (sci-skills-alignment ticket 08; ADR 0016/0017, contracts「与 sci-skills 对齐」
 * 第一款): the Project's Argument Library for the model — its members, the links and Audit Notes of the link list, the
 * rebuild of `library.json`, `card` / `uses`, and the count of places that cite a member. The nine actions are the nine
 * cataloged operations of the `argument_library` domain, and the CLI's `argument_library <name>` commands run the same
 * functions (`argument-library-operations.ts`), so the answer is the same from either entrance.
 *
 * Only `remove_member` waits for the user's confirmation card (it takes the member's links and Audit Notes with it and
 * makes the proposals' and Papers' references to its cards dangle); nothing the model sends can approve it: no schema
 * has a confirm or digest field, and the tool never sees the card's id. The other writes name the fingerprint of
 * `links.json` they read and are refused on anything else; `rebuild` rewrites `library.json` from its inputs and nothing
 * else. Every write is journaled like any write of the tools.
 */
import {
  ARGUMENT_LIBRARY_TOOL_ACTIONS,
  type CopilotOperation,
  LINK_ROLES,
  parseCatalogCall,
} from "@argelanderspace/contracts";
import { Type } from "@earendil-works/pi-ai";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { removeMemberOperation } from "./argument-library-catalog-handlers.js";
import {
  type ArgumentLibraryDeps,
  addMember,
  countReferences,
  type Failure,
  lookup,
  type RemovalImpact,
  readArgumentLibrary,
  rebuildLibrary,
  type WriteResult,
  writeLinks,
  writeNotes,
} from "./argument-library-operations.js";
import { type CardCommit, copilotRequestOf, runConfirmed } from "./confirmed-operation.js";
import {
  askUser,
  confirmUnavailable,
  done,
  type Op,
  record as recordFor,
  runOperation,
  type ToolHostContext,
  type ToolResult,
} from "./copilot-tool-kit.js";

export const ARGUMENT_LIBRARY_TOOL_NAME = "argument_library";

export interface ArgumentLibraryToolContext extends ToolHostContext {
  /** The Project's argument library (the same deps the CLI route and the HTTP read use). */
  argumentLibrary: ArgumentLibraryDeps;
}

const lit = <T extends string>(values: readonly T[]) =>
  Type.Unsafe<T>({ type: "string", enum: [...values] });

// Unknown keys of a link or a note ride along (the link list is also written by hand): read hands them back and the
// write takes them as read. Bounds as the catalog's zod (`argument-library-ops.ts`).
const text = (max: number) => Type.String({ minLength: 1, maxLength: max });
const end = Type.Object({ paper: text(256), card: text(256) });

const parameters = Type.Object(
  {
    action: lit(ARGUMENT_LIBRARY_TOOL_ACTIONS),
    operationId: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 64,
        description: "Optional idempotency key (writes).",
      })
    ),
    workId: Type.Optional(Type.String({ minLength: 1 })),
    key: Type.Optional(Type.String({ minLength: 1 })),
    id: Type.Optional(text(600)),
    label: Type.Optional(text(200)),
    year: Type.Optional(Type.Integer({ minimum: 0, maximum: 3000 })),
    expectedFingerprint: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    links: Type.Optional(
      Type.Array(Type.Object({ from: end, to: end, role: lit(LINK_ROLES) }), { maxItems: 5000 })
    ),
    notes: Type.Optional(
      Type.Array(Type.Object({ paper: text(256), card: text(256), note: text(20000) }), {
        maxItems: 5000,
      })
    ),
  },
  { additionalProperties: false }
);

const description = [
  "The Project's Argument Library (论证库): the Works the user chose, joined along their citations into library.json. Read it with read (members, which are left out of library.json and why, cross-paper links, Audit Notes, whether library.json is stale, and the fingerprint of links.json that every write must give back as expectedFingerprint; null when it said there is no link list yet). A member's workState (found|none|unreadable) says whether a Work carries its key; unreadable means not known, not none. unreadableFolders lists shorts or writing when they could not be listed, truncatedFolders when the list is not everything; library state unknown with problem unknown_version means a library.json of a version this program does not know: it is not read, so inLibrary and the card counts are null.",
  "A member is a Work, named by its cite key; add_member (workId) puts it in the link list, remove_member (key) takes it out with its links and Audit Notes and WAITS for the user's card, which tells how many proposal and Paper references to its cards will dangle (you cannot approve it; declined: do not ask again unless asked; expired: read and ask only if still wanted). write_links and write_notes replace the whole list (links: from = the card of the cited paper, to = the card that cites it, role grounds|warrant|backing|rebuttal; notes: paper, card, note in English); both ends must be members.",
  "rebuild rewrites library.json from the link list with the bundled library merge: a member that fails its check, or whose key the script does not accept yet (letters, digits, '.', '_', '-' only: bibcodes with & or + do not), is left out and listed, with the links and notes that touch it; it never rebuilds by itself, and read says when library.json is stale. card and uses (id = <key>:<card id>) print what library card / uses print. references (id = <key> or <key>:<card id>) counts the proposal and Paper places that cite it; a file that cannot be read counts as unknown, never as zero.",
  "ok is done; conflict, invalid, rejected, not_found and error wrote nothing; unknown: read the library before retrying, never repeat blindly.",
].join(" ");

const record = (id: string, action: string, partial: Partial<CopilotOperation>) =>
  recordFor(ARGUMENT_LIBRARY_TOOL_NAME, id, action, partial);
const memberObject = (key: string) => ({ kind: "library_member" as const, id: key });

/** The tool status of an answer. */
function statusOf(answer: { ok: boolean; status?: string }): CopilotOperation["status"] {
  if (answer.ok) return (answer as { status?: string }).status === "noop" ? "noop" : "ok";
  switch (answer.status) {
    case "not_found":
    case "rejected":
    case "invalid":
    case "conflict":
    case "expired":
    case "unknown":
    case "error":
      return answer.status;
    case "unavailable":
      return "unsupported";
    default:
      return "error";
  }
}

export function createArgumentLibraryTool(context: ArgumentLibraryToolContext) {
  const deps = context.argumentLibrary;
  return defineTool({
    name: ARGUMENT_LIBRARY_TOOL_NAME,
    label: "Argument library",
    description,
    executionMode: "sequential",
    parameters,
    async execute(toolCallId, params, signal) {
      const action = typeof params.action === "string" ? params.action : "unknown";
      if (!context.admitting())
        return done(record(toolCallId, action, { status: "error" }), {
          ok: false,
          status: "closed",
        });
      const { operationId: requestedId, ...rest } = params as Record<string, unknown>;
      const parsed = parseCatalogCall(ARGUMENT_LIBRARY_TOOL_NAME, rest);
      if (!parsed.match || !parsed.success)
        return done(record(toolCallId, action, { status: "unsupported" }), {
          ok: false,
          status: "unsupported",
          detail: parsed.match ? "invalid parameters" : "unknown action",
          ...(parsed.match ? { issues: parsed.issues.slice(0, 5) } : {}),
        });
      const call = parsed.params as Record<string, unknown>;
      const reply = (answer: object & { ok: boolean }, partial: Partial<CopilotOperation> = {}) =>
        done(record(toolCallId, action, { status: statusOf(answer as never), ...partial }), answer);
      try {
        switch (parsed.op.name) {
          case "read":
            return reply(await readArgumentLibrary(deps, signal));
          case "card":
          case "uses":
            return reply(await lookup(deps, parsed.op.name, call.id as string, signal));
          case "references":
            return reply(await countReferences(deps, call.id as string));
          default:
            break;
        }
        const named =
          parsed.op.name === "remove_member"
            ? { object: memberObject(call.key as string) }
            : parsed.op.name === "add_member"
              ? { object: { kind: "work" as const, id: call.workId as string } }
              : undefined;
        return await runOperation(
          context,
          {
            tool: ARGUMENT_LIBRARY_TOOL_NAME,
            toolCallId,
            action,
            rest,
            requestedId,
            readBack:
              "read the library (and library.json's state) to find out what the link list holds now",
            ...(named ? { named } : {}),
          },
          async (op) => {
            if (parsed.op.name === "remove_member")
              return removeMember(context, toolCallId, call as never, op);
            if (!op.begin({ summary: `argument_library ${parsed.op.name}` }))
              return op.notSaved("written");
            let answer: WriteResult | Awaited<ReturnType<typeof rebuildLibrary>>;
            switch (parsed.op.name) {
              case "add_member":
                answer = await op.track(addMember(deps, call as never));
                break;
              case "write_links":
                answer = await op.track(writeLinks(deps, call as never));
                break;
              case "write_notes":
                answer = await op.track(writeNotes(deps, call as never));
                break;
              default:
                answer = await op.track(rebuildLibrary(deps, signal));
                break;
            }
            return op.finish(
              done(
                record(toolCallId, action, { status: statusOf(answer), ...(named ?? {}) }),
                answer
              )
            );
          }
        );
      } catch {
        // Never claim "nothing changed" after an unexpected failure: the model must read to find out.
        return done(record(toolCallId, action, { status: "unknown" }), {
          ok: false,
          status: "unknown",
          detail: "unexpected failure; the outcome is not known, read the library before retrying",
        });
      }
    },
  });
}

/** remove_member: the shared confirmation sequence on the conversation's card. */
async function removeMember(
  context: ArgumentLibraryToolContext,
  toolCallId: string,
  params: { key: string; expectedFingerprint: string | null },
  op: Op
): Promise<ToolResult> {
  const action = "remove_member";
  const object = memberObject(params.key);
  const answered = (answer: Failure): ToolResult =>
    done(record(toolCallId, action, { status: statusOf(answer), object }), answer);
  const commit = (state: RemovalImpact): CardCommit<Failure, WriteResult, ToolResult> => ({
    refused: answered,
    admit: () =>
      op.begin({ summary: `argument_library remove_member ${state.key}` })
        ? null
        : op.notSaved("removed"),
    track: (pending) => op.track(pending),
    finished: (outcome) =>
      op.finish(
        done(
          record(toolCallId, action, { status: statusOf(outcome), object, label: state.label }),
          outcome
        )
      ),
    failed: () => {},
  });
  return runConfirmed(removeMemberOperation(context.argumentLibrary, params), {
    preflight: (label) =>
      confirmUnavailable(context, {
        tool: ARGUMENT_LIBRARY_TOOL_NAME,
        toolCallId,
        action,
        nothing: "removed",
        object,
        ...(label !== undefined ? { label } : {}),
      }),
    answer: answered,
    async ask(card, state) {
      const answer = await askUser(context, {
        tool: ARGUMENT_LIBRARY_TOOL_NAME,
        toolCallId,
        action,
        object,
        label: state.label,
        request: copilotRequestOf(card, toolCallId),
        nothing: "removed",
        changed: "the link list or the places that cite the member",
      });
      return answer.approved
        ? { approved: true, commit: commit(state) }
        : { approved: false, result: answer.result };
    },
    direct: commit,
  });
}
