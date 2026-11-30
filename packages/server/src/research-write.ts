/**
 * The user's three decisions written into a progress record (sci-skills-alignment ticket 13; contracts「与 sci-skills 对齐」
 * 第四、五款), as the server does them: find what the write is about, plan the lines (core `record-write.ts`, which is pure),
 * check them with the bundled `progress.mjs check`, and write the file (core `record-file.ts`: temporary file and rename, the
 * file must be what the writer read). Three entrances share this module: the Research page (the user clicks, no card, a preview
 * of the lines first), the CLI over the workbench (`confirm: "card"`) and the Copilot tool (the same card in the conversation).
 *
 * THE RECORD IS THE AGENT'S WORK, THE DECISIONS ARE THE USER'S. The workbench does not build a record that is not there yet: it
 * is `implement-proposal`'s `init` (which also matches the Conjectures carried over from the earlier round with the user), so
 * a write with no record answers `no_record` and says so, nothing written.
 *
 * THE CHECK: the candidate record is checked where it lies (a temporary file beside the record, the very bytes that are then
 * renamed into place) with the bundled `progress check`. A record that already has findings is still written to when the write
 * adds none (a finding of the agent's is not the user's to be blocked by); a finding the write would ADD refuses it, with the
 * script's own lines, and nothing is written. A check that cannot run (no bundled scripts) refuses the write: it is not "passed".
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import {
  PROPOSAL_WRITE_FAILURE_STATUSES,
  PROPOSAL_WRITE_REASONS,
  type ProposalRound,
  type ProposalWriteFailure,
  type ProposalWriteResult,
  type WaitingItem,
} from "@argelanderspace/contracts";
import {
  argumentLibraryDir,
  type CommitVerdict,
  commitRecord,
  diffFindings,
  LIBRARY_FILE,
  parseProgressRecord,
  planRecordWrite,
  type RecordWriteIo,
  type RecordWritePlan,
  type RecordWriteRequest,
  readRound,
  roundFileNames,
  undecidedOf,
  validProposalName,
  waitingItems,
} from "@argelanderspace/core";
import type { ResearchOpDeps } from "./research-operations.js";
import { proposalValidator } from "./research-proposal-validator.js";
import { canonicalScriptPath, runSciOperation } from "./sci-scripts.js";

export interface ResearchWriteDeps extends ResearchOpDeps {
  /** Today's date as `YYYY-MM-DD` in the user's calendar (default: the local date); a test pins it. */
  today?: () => string;
  /** A test seam: the file steps (create, write, rename) of the commit. */
  io?: RecordWriteIo;
}

export type WriteInput = (
  | { kind: "judge"; conjecture: string; judgement: "held" | "failed" | "not done"; words: string }
  | {
      kind: "decide";
      verification: string;
      field: string;
      item: string;
      decision: string;
      words: string | null;
    }
  | { kind: "go"; verification: string; words: string | null }
) & { name: string; round: number };

/** An item of the go dialog and the go card: a decision that still waits on the user in that Verification. */
export interface UndecidedItem {
  field?: string;
  text: string;
  /** A record line that may have decided it (shown, the item is still listed). */
  maybeDecided?: string;
}

/** What a write would do, as far as it was planned, checked and not written (the preview, the card's content, the commit's input). */
export interface PreparedWrite {
  input: WriteInput;
  /**
   * The calendar date the lines carry. The date is the day of the user's approval (the click on the page, the click on the card),
   * not the day the lines were first planned: the card or the preview shows today's date and the line written after a midnight
   * carries the new day. {@link PreparedWrite.digest} does not bind it (it binds everything else).
   */
  date: string;
  record: string;
  /** The card the lines are about (`C1`, `V2`). */
  target: string;
  /** The record's fingerprint these lines were made against. */
  fingerprint: string;
  changes: { line: number; before: string | null; after: string }[];
  alsoDecided: number;
  goLooksRefused: boolean;
  /** The bundled check's findings the record already had (the write adds none; shown, never a reason to refuse). */
  existingFindings: string[];
  /** Go: what still waits on the user in the Verification (the dialog / the card lists them). */
  undecided: UndecidedItem[];
  /** The card's own words, for the judgement card (claim, criterion, the record's Result line). */
  claim: string | null;
  criterion: string | null;
  result: string | null;
  /** The item (decision): its text. */
  item: string | null;
  /**
   * Binds the lines to the record they were made against and to what they are about: the target, the lines WITHOUT their date,
   * the items the go dialog lists as undecided and the number of items a decision takes out with it. Not the date (see `date`).
   */
  digest: string;
}

export type Prepared = { ok: true; prepared: PreparedWrite } | ProposalWriteFailure;

const fail = (
  status: ProposalWriteFailure["status"],
  detail: string,
  more: Partial<ProposalWriteFailure> = {}
): ProposalWriteFailure => ({
  ok: false,
  status,
  detail,
  ...more,
});

/** The local calendar date, `YYYY-MM-DD`. */
export function localDate(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

const requestOf = (input: WriteInput, date: string): RecordWriteRequest =>
  input.kind === "judge"
    ? {
        kind: "judge",
        conjecture: input.conjecture,
        judgement: input.judgement,
        words: input.words,
        date,
      }
    : input.kind === "decide"
      ? {
          kind: "decide",
          verification: input.verification,
          field: input.field,
          item: input.item,
          decision: input.decision,
          words: input.words,
          date,
        }
      : { kind: "go", verification: input.verification, words: input.words, date };

const digestOf = (parts: unknown): string =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);

/** A date no line carries: the digest is made from the lines planned under it, so the day of the write is not part of it. */
const DATELESS = "0001-01-01";

/**
 * The digest of what a write would do, without its date: the lines planned under a fixed placeholder date, the card's items
 * that still wait (the go dialog and the go card list them) and how many items a decision takes out with the chosen one.
 */
function digestFor(
  input: WriteInput,
  found: Found,
  recordText: string,
  fingerprint: string,
  plan: RecordWritePlan
): string {
  const dateless = planRecordWrite(recordText, requestOf(input, DATELESS), found.proposal);
  const parsed = parseProgressRecord(recordText);
  const waiting =
    found.proposal && parsed.ok && input.kind === "go"
      ? undecidedFor(waitingItems(found.proposal, parsed.record), input.verification)
      : [];
  // a judgement card shows the Claim, the criterion and the record's Result: what the user judged is what was shown, so a change
  // of any of the three after the card was shown makes the approval answer `changed`
  const card =
    input.kind === "judge"
      ? found.proposal?.cards.find((c) => c.id === input.conjecture)
      : undefined;
  const result =
    input.kind === "judge" && parsed.ok
      ? (parsed.record.conjectures.find((c) => c.id === input.conjecture)?.result ?? null)
      : null;
  return digestOf({
    name: input.name,
    round: input.round,
    fingerprint,
    judged:
      input.kind === "judge"
        ? {
            claim: typeof card?.claim === "string" ? card.claim : null,
            criterion: typeof card?.criterion === "string" ? card.criterion : null,
            result,
          }
        : null,
    target: plan.target,
    changes: dateless.ok ? dateless.changes : plan.changes,
    undecided: waiting.map((u) => [u.field ?? null, u.text, u.maybeDecided ?? null]),
    alsoDecided: plan.alsoDecided,
  });
}

interface Found {
  record: string;
  proposal: ProposalRound | null;
}

/** The round and its record's file name, when the round may be written to: the highest round, its record there. */
function locate(
  deps: ResearchWriteDeps,
  name: string,
  round: number
): Found | ProposalWriteFailure {
  if (!validProposalName(name))
    return fail("bad_name", "not a proposal name: it is the folder's name under proposals/");
  const read = readRound(deps.projectRoot, name, round, {
    validate: proposalValidator(deps.researchSkillsDir),
    libraryJson: join(argumentLibraryDir(deps.dataDir), LIBRARY_FILE),
  });
  if (!read.ok)
    return read.status === "too_many_entries"
      ? fail("not_allowed", read.detail)
      : fail(
          read.status === "bad_name"
            ? "bad_name"
            : read.status === "not_found"
              ? "not_found"
              : "error",
          read.detail
        );
  if (read.truncated)
    return fail(
      "not_allowed",
      "the proposal's folder holds more files than can be listed, so it is not known whether this round is the highest: nothing is written"
    );
  if (round !== read.latest)
    return fail(
      "read_only",
      `round ${round} is read-only: round ${read.latest}'s proposal exists, and an earlier round's record is no longer changed (the next round starts from it)`,
      { latest: read.latest }
    );
  const files = roundFileNames(deps.projectRoot, name, round);
  if (!files?.record)
    return fail(
      "no_record",
      `round ${round} has no progress record yet. The record is built by implement-proposal (its first step, "init", which also matches the Conjectures carried over from the earlier round): start a work session; the workbench does not make one. Nothing was written`
    );
  return {
    record: files.record,
    proposal: read.proposal.state === "ok" ? read.proposal.value : null,
  };
}

/** The lines of a script's output with the Project path taken out, and what they are about. */
const scriptLines = (text: string, paths: readonly string[]): string[] => {
  const prefixes = paths.flatMap((p) => [p, canonicalScriptPath(p)]);
  return text
    .split("\n")
    .map((line) =>
      prefixes.reduce((acc, prefix) => acc.split(prefix).join("<record>"), line).trimEnd()
    )
    .filter((line) => line.trim() !== "");
};
/** A finding as the user reads it: the script's line without the `error: <record>:` lead. */
const shown = (line: string): string => line.replace(/^error:\s*(?:<record>:\s*)?/, "");

/**
 * The bundled `progress check` on the candidate (and on the record as it is): the write may add no finding. Anything but a
 * clean run of the script is a refusal, never a pass.
 */
async function checkCandidate(
  deps: ResearchWriteDeps,
  candidatePath: string,
  originalPath: string,
  signal?: AbortSignal
): Promise<CommitVerdict> {
  const run = (path: string) =>
    runSciOperation(
      deps.sci,
      "run_script",
      { script: "progress", command: "check", args: [path] },
      signal
    );
  const candidate = await run(candidatePath);
  if (!candidate.ok && "detail" in candidate)
    return {
      ok: false,
      unavailable: true,
      findings: [`the bundled check could not run: ${candidate.status}: ${candidate.detail}`],
    };
  if (!candidate.ok && candidate.status !== "failed")
    return {
      ok: false,
      unavailable: true,
      findings: [`the bundled check did not finish: ${candidate.status}`],
    };
  const paths = [candidatePath, originalPath];
  if (candidate.ok) return { ok: true };
  const lines = scriptLines(`${candidate.stderr}\n${candidate.stdout}`, paths);
  const errors = lines.filter((l) => l.startsWith("error:"));
  if (errors.length === 0)
    return {
      ok: false,
      findings: [
        `the bundled check ended with exit code ${candidate.exitCode ?? "none"} and named no problem: ${lines.slice(0, 3).join(" | ")}`,
      ],
    };
  // what the record already had is not this write's doing: the write may add no finding (compared as sets of the finding texts,
  // the place folded away, see core `diffFindings`); a record that cannot be checked as it is leaves nothing to compare with
  const original = await run(originalPath);
  if (original.ok) return { ok: false, findings: errors.slice(0, 20) };
  if ("detail" in original || original.status !== "failed")
    return {
      ok: false,
      unavailable: true,
      findings: [
        `the record as it is could not be checked (${original.status}), so whether the write adds a finding is not known`,
      ],
    };
  const hadLines = scriptLines(`${original.stderr}\n${original.stdout}`, paths).filter((x) =>
    x.startsWith("error:")
  );
  const { added, existing } = diffFindings(errors, hadLines);
  return added.length === 0
    ? { ok: true, existingFindings: existing.map(shown).slice(0, 20) }
    : { ok: false, findings: added.slice(0, 20) };
}

function undecidedFor(items: readonly WaitingItem[], verification: string): UndecidedItem[] {
  return undecidedOf(items, verification).map((i) => ({
    ...(i.field !== undefined ? { field: i.field } : {}),
    text: i.text,
    ...(i.maybeDecided !== undefined ? { maybeDecided: i.maybeDecided } : {}),
  }));
}

/**
 * Plan and check a write without writing it: the lines, the record's fingerprint they were made against and the digest that
 * binds them. `expectedFingerprint` (the writer's read) is compared with the file now.
 */
export async function prepareWrite(
  deps: ResearchWriteDeps,
  input: WriteInput,
  options: {
    expectedFingerprint?: string | null;
    date?: string;
    signal?: AbortSignal | undefined;
  } = {}
): Promise<Prepared> {
  const found = locate(deps, input.name, input.round);
  if (!("record" in found)) return found;
  const date = options.date ?? (deps.today ?? (() => localDate()))();
  const request = requestOf(input, date);
  let planned: RecordWritePlan | null = null;
  let recordFingerprintNow = "";
  let textNow = "";
  const result = await commitRecord({
    projectRoot: deps.projectRoot,
    name: input.name,
    file: found.record,
    expectedFingerprint: options.expectedFingerprint ?? null,
    commit: false,
    ...(deps.io ? { io: deps.io } : {}),
    plan: (read) => {
      recordFingerprintNow = read.fingerprint;
      textNow = read.text;
      const plan = planRecordWrite(read.text, request, found.proposal);
      if (!plan.ok) return plan;
      planned = plan;
      return { ok: true, text: plan.text };
    },
    check: (candidate, original) => checkCandidate(deps, candidate, original.path, options.signal),
  });
  return finish(input, found, request, date, result, planned, recordFingerprintNow, textNow);
}

function finish(
  input: WriteInput,
  found: Found,
  request: RecordWriteRequest,
  date: string,
  result: Awaited<ReturnType<typeof commitRecord>>,
  planned: RecordWritePlan | null,
  fingerprintNow: string,
  text: string
): Prepared {
  if (!result.ok) return fromCommitFailure(result);
  const plan = planned as RecordWritePlan;
  const parsed = parseProgressRecord(text);
  const waiting =
    found.proposal && parsed.ok && request.kind === "go"
      ? waitingItems(found.proposal, parsed.record)
      : [];
  const card = found.proposal?.cards.find(
    (c) => c.id === (request.kind === "judge" ? request.conjecture : request.verification)
  );
  const conj =
    parsed.ok && request.kind === "judge"
      ? parsed.record.conjectures.find((c) => c.id === request.conjecture)
      : undefined;
  const prepared: PreparedWrite = {
    input,
    date,
    record: found.record,
    target: plan.target.card,
    fingerprint: fingerprintNow,
    changes: plan.changes,
    alsoDecided: plan.alsoDecided,
    goLooksRefused: plan.goLooksRefused,
    existingFindings: result.existingFindings,
    undecided: request.kind === "go" ? undecidedFor(waiting, request.verification) : [],
    claim: typeof card?.claim === "string" ? card.claim : null,
    criterion: typeof card?.criterion === "string" ? card.criterion : null,
    result: conj?.result ?? null,
    item: request.kind === "decide" ? request.item : null,
    digest: digestFor(input, found, text, fingerprintNow, plan),
  };
  return { ok: true, prepared };
}

function fromCommitFailure(
  result: Extract<Awaited<ReturnType<typeof commitRecord>>, { ok: false }>
): ProposalWriteFailure {
  const status = result.status as string;
  const reason = PROPOSAL_WRITE_REASONS.find((r) => "reason" in result && result.reason === r);
  const detail = result.detail;
  return fail(
    (PROPOSAL_WRITE_FAILURE_STATUSES as readonly string[]).includes(status)
      ? (status as ProposalWriteFailure["status"])
      : "error",
    detail,
    {
      ...("fingerprint" in result && result.fingerprint ? { fingerprint: result.fingerprint } : {}),
      ...("kind" in result && result.kind ? { kind: result.kind } : {}),
      ...("findings" in result && result.findings ? { findings: result.findings } : {}),
      ...(reason ? { reason } : {}),
      ...("line" in result && typeof result.line === "number" ? { line: result.line } : {}),
      ...("trigger" in result && typeof result.trigger === "string"
        ? { trigger: result.trigger }
        : {}),
    }
  );
}

/**
 * Write what `prepareWrite` showed: the file must still be the record it was made against (`prepared.fingerprint`), the
 * proposal must give the same lines (`prepared.digest`), the round must still be the highest, and the check must pass on the
 * new bytes. Anything else refuses, nothing written.
 */
export async function commitWrite(
  deps: ResearchWriteDeps,
  prepared: PreparedWrite,
  options: { signal?: AbortSignal | undefined } = {}
): Promise<ProposalWriteResult> {
  const input = prepared.input;
  const found = locate(deps, input.name, input.round);
  if (!("record" in found)) return found;
  const request = requestOf(input, prepared.date);
  let again: RecordWritePlan | null = null;
  const result = await commitRecord({
    projectRoot: deps.projectRoot,
    name: input.name,
    file: found.record,
    expectedFingerprint: prepared.fingerprint,
    commit: true,
    ...(deps.io ? { io: deps.io } : {}),
    plan: (read) => {
      const plan = planRecordWrite(read.text, request, found.proposal);
      if (!plan.ok) return plan;
      again = plan;
      // the lines now are the lines that were shown
      const digest = digestFor(input, found, read.text, read.fingerprint, plan);
      if (digest !== prepared.digest)
        return {
          ok: false,
          status: "changed",
          detail:
            "the proposal changed since the lines were shown, so they are not what would be written now: read it again; nothing was written",
        };
      return { ok: true, text: plan.text };
    },
    check: (candidate, original) => checkCandidate(deps, candidate, original.path, options.signal),
  });
  if (!result.ok) return fromCommitFailure(result);
  const plan = again as RecordWritePlan | null;
  return {
    ok: true,
    status: "written",
    name: input.name,
    round: input.round,
    record: found.record,
    target: prepared.target,
    changes: plan?.changes ?? prepared.changes,
    fingerprint: result.fingerprint,
    existingFindings: result.existingFindings,
    newFindings: 0,
    ...(prepared.alsoDecided > 0 ? { alsoDecided: prepared.alsoDecided } : {}),
  };
}

/** The page's write: the go with items still waiting is refused (`undecided`, with the list) unless the user acknowledged them. */
export async function pageWrite(
  deps: ResearchWriteDeps,
  input: WriteInput,
  options: {
    expectedFingerprint: string | null;
    expectedDigest: string | null;
    acknowledgeUndecided: boolean;
    signal?: AbortSignal | undefined;
  }
): Promise<ProposalWriteResult> {
  const prepared = await prepareWrite(deps, input, {
    expectedFingerprint: options.expectedFingerprint,
    signal: options.signal,
  });
  if (!prepared.ok) return prepared;
  const p = prepared.prepared;
  if (options.expectedDigest !== null && options.expectedDigest !== p.digest)
    return fail(
      "changed",
      "what would be written is not what you were shown (the record or the proposal changed): read it again; nothing was written"
    );
  if (input.kind === "go" && p.undecided.length > 0 && !options.acknowledgeUndecided)
    return fail(
      "undecided",
      `${p.undecided.length} item(s) of ${input.verification} still wait on the user; the go is written only after the user confirms to go on anyway; nothing was written`,
      {
        undecided: p.undecided.map((u) => ({
          ...(u.field ? { field: u.field } : {}),
          text: u.text,
        })),
      }
    );
  return commitWrite(deps, p, { signal: options.signal });
}
