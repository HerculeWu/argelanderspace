/**
 * The HTTP side of the Library page's argument-library mode (sci-skills-alignment ticket 09). The page cannot use the
 * operation route (it carries a run token that only a CLI process has), so it has its own: what the page reads that the
 * `argument_library.read` answer does not carry (the cards and edges of `library.json`, the files of `shorts/` and
 * `writing/`), and one write route for each of the operations the page has a control for. Every write is the same function
 * the operation and the Copilot tool call, under the same lock, and names the fingerprint of `links.json` the page read: a
 * write on top of anything else is `409 conflict` and writes nothing. The page only reads connections and Audit Notes, so
 * there is no route that replaces them (whether the page may edit them is the user's to decide).
 *
 * - `GET  /api/argument-library/graph`        what `library.json` holds, in the shape the page draws (never rebuilt by a read);
 * - `GET  /api/argument-library/file?name=`   one file of `shorts/` or `writing/` as text, read by the research page's file read;
 * - `GET  /api/argument-library/removal`      what removing a member would take, as the dialog shows it (reads only);
 * - `POST /api/argument-library/members`      `add_member`;
 * - `DELETE /api/argument-library/members/:key` `remove_member`, after the page's own confirmation dialog: the body names the
 *   digest of the numbers the dialog showed, and a digest that no longer matches is `409 expired` with nothing removed;
 * - `POST /api/argument-library/rebuild`      `rebuild` (the answer carries no path of this machine).
 */

import { lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import {
  ArgumentLibraryAddRequestSchema,
  type ArgumentLibraryGraphResult,
  ArgumentLibraryRemoveRequestSchema,
} from "@argelanderspace/contracts";
import {
  argumentLibraryDir,
  isInside,
  pinRoot,
  readLibraryJson,
  readTextUnderRoot,
  SHORTS_DIR,
  WRITING_DIR,
} from "@argelanderspace/core";
import type { Context } from "hono";
import {
  type ArgumentLibraryDeps,
  addMember,
  describeRemoval,
  type Failure,
  rebuildLibrary,
  removalStillHolds,
  removeMemberNow,
} from "./argument-library-operations.js";
import type { ProtectedRoutes } from "./protected-app.js";
import { researchFileStatus } from "./research-routes.js";

/** The largest file of `shorts/` or `writing/` the page opens (a Short or a calibration product is far smaller). */
export const ARGUMENT_LIBRARY_FILE_MAX_BYTES = 1_000_000;
/** How many cards the page draws; a library with more is shown as papers and the links between them only. */
export const ARGUMENT_LIBRARY_MAX_CARDS = 1500;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A field that may be absent: absent or null is `""`, a string is itself, anything else is `BAD` (the entry is not shown). */
const BAD = Symbol("wrong type");
const text = (v: unknown): string | typeof BAD =>
  v === undefined || v === null ? "" : typeof v === "string" ? v : BAD;
const optional = (v: unknown): string | undefined | typeof BAD =>
  v === undefined || v === null ? undefined : typeof v === "string" ? v : BAD;
const texts = (v: unknown): string[] | typeof BAD =>
  v === undefined || v === null
    ? []
    : Array.isArray(v) && v.every((x) => typeof x === "string")
      ? (v as string[])
      : BAD;

/**
 * `library.json` as the page draws it. A version this build does not know is reported as such and nothing is parsed (the
 * file is not guessed at). An entry that lacks the identity the page needs (an id, a key), or holds a field of the wrong
 * type, is shown whole or not at all: it is counted in `skipped` and the page says how many, and no field is rewritten.
 * Over `maxCards` cards the cards and edges are not sent: the answer says how many there are and how many links join each
 * pair of papers.
 */
export function projectLibraryGraph(
  dataDir: string,
  maxCards = ARGUMENT_LIBRARY_MAX_CARDS
): ArgumentLibraryGraphResult {
  const read = readLibraryJson(dataDir);
  if (read.state === "absent") return { ok: true, status: "ok", state: "absent" };
  if (read.state === "unreadable")
    return { ok: true, status: "ok", state: "unreadable", reason: read.reason };
  const lib = read.library;
  if (lib.version !== undefined && lib.version !== 1)
    return {
      ok: true,
      status: "ok",
      state: "unknown_version",
      version: (typeof lib.version === "string"
        ? JSON.stringify(lib.version)
        : String(JSON.stringify(lib.version) ?? "?")
      ).slice(0, 40),
    };
  const args = lib.arguments as unknown[];
  let skipped = 0;
  const papers = (lib.papers as unknown[]).flatMap((p) => {
    if (!isObject(p) || typeof p.key !== "string") {
      skipped += 1;
      return [];
    }
    const label = optional(p.label);
    const title = optional(p.title);
    const identityTitle = isObject(p.identity) ? optional(p.identity.title) : undefined;
    const year =
      p.year === undefined || p.year === null
        ? null
        : typeof p.year === "number" && Number.isInteger(p.year)
          ? p.year
          : BAD;
    if (label === BAD || title === BAD || identityTitle === BAD || year === BAD) {
      skipped += 1;
      return [];
    }
    return [{ key: p.key, label: label ?? p.key, year, title: title ?? identityTitle ?? null }];
  });
  const edgesIn = Array.isArray(lib.edges) ? lib.edges : [];
  const edges = edgesIn.flatMap((e) => {
    if (!isObject(e) || typeof e.from !== "string" || typeof e.to !== "string") {
      skipped += 1;
      return [];
    }
    const role = optional(e.role);
    if (role === BAD || (e.cross !== undefined && typeof e.cross !== "boolean")) {
      skipped += 1;
      return [];
    }
    return [{ from: e.from, to: e.to, role: role ?? "grounds", cross: e.cross === true }];
  });
  const keyOf = (id: string) => id.slice(0, Math.max(0, id.indexOf(":")));
  const base = {
    ok: true as const,
    status: "ok" as const,
    state: "ok" as const,
    fingerprint: read.fingerprint,
    version: lib.version === 1 ? 1 : null,
  };
  if (args.length > maxCards) {
    const counts = new Map<string, number>();
    for (const e of edges)
      if (e.cross) {
        const k = `${keyOf(e.from)}\u0000${keyOf(e.to)}`;
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    return {
      ...base,
      papers,
      cards: [],
      edges: [],
      skipped,
      tooLarge: {
        cards: args.length,
        links: [...counts].map(([k, count]) => {
          const [from, to] = k.split("\u0000") as [string, string];
          return { from, to, count };
        }),
      },
    };
  }
  const cards = args.flatMap((a) => {
    if (!isObject(a) || typeof a.id !== "string" || typeof a.paper !== "string") {
      skipped += 1;
      return [];
    }
    let grounds: { text: string; source?: string }[] | typeof BAD = [];
    if (a.grounds !== undefined && a.grounds !== null) {
      grounds = Array.isArray(a.grounds)
        ? a.grounds.every(
            (g) =>
              isObject(g) &&
              typeof g.text === "string" &&
              (g.source === undefined || typeof g.source === "string")
          )
          ? (a.grounds as Json[]).map((g) => ({
              text: g.text as string,
              ...(typeof g.source === "string" ? { source: g.source } : {}),
            }))
          : BAD
        : BAD;
    }
    const f = {
      kind: text(a.kind),
      title: text(a.title),
      claim: text(a.claim),
      warrant: text(a.warrant),
      backing: text(a.backing),
      qualifier: text(a.qualifier),
      rebuttal: text(a.rebuttal),
      rank: optional(a.rank),
      reader: optional(a.reader),
      sentence: optional(a.sentence),
      references: texts(a.references),
      audit: texts(a.audit),
    };
    if (grounds === BAD || Object.values(f).includes(BAD as never)) {
      skipped += 1;
      return [];
    }
    return [
      {
        id: a.id,
        paper: a.paper,
        kind: (f.kind as string) || "unknown",
        title: (f.title as string) || a.id,
        claim: f.claim as string,
        grounds,
        warrant: f.warrant as string,
        backing: f.backing as string,
        qualifier: f.qualifier as string,
        rebuttal: f.rebuttal as string,
        ...(f.rank !== undefined ? { rank: f.rank as string } : {}),
        ...(f.reader !== undefined ? { reader: f.reader as string } : {}),
        ...(f.sentence !== undefined ? { sentence: f.sentence as string } : {}),
        references: f.references as string[],
        audit: f.audit as string[],
      },
    ];
  });
  return { ...base, papers, cards, edges, skipped };
}

const HTTP_STATUS: Record<Failure["status"], 400 | 404 | 409 | 500 | 503> = {
  not_found: 404,
  rejected: 400,
  invalid: 400,
  conflict: 409,
  expired: 409,
  unavailable: 503,
  error: 500,
  unknown: 500,
};

export function mountArgumentLibraryPageRoutes(
  routes: ProtectedRoutes,
  deps: ArgumentLibraryDeps
): void {
  const app = routes.withDefaults({ noStore: true });
  const answer = (c: Context, result: { ok: boolean } & Json) =>
    result.ok
      ? c.json(result)
      : c.json(result, HTTP_STATUS[(result as unknown as Failure).status] ?? 500);
  const bad = (c: Context, detail: string) =>
    c.json({ ok: false, status: "invalid", detail } satisfies Failure, 400);
  const body = (c: Context) => c.req.json().catch(() => null) as Promise<unknown>;

  app.get("/api/argument-library/graph", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(projectLibraryGraph(deps.paths.dataDir));
  });

  // One file of `shorts/` or `writing/` (a Short, a calibration product, up to three folders deep), as text. Which files may
  // be asked for is decided here (those two folders, no part starting with a dot); HOW one is read is the research page's
  // file read (`readTextUnderRoot`): every part `lstat`ed, `O_NOFOLLOW`, the handle asked, the path walked again, a file with
  // several hard links refused, UTF-8 or `binary`. The argument library folder itself must be the real one under the data
  // directory (not a link to somewhere else).
  app.get("/api/argument-library/file", (c) => {
    const name = c.req.query("name") ?? "";
    const refuse = (
      status: "bad_path" | "not_allowed",
      detail: string,
      code: 400 | 403 = status === "bad_path" ? 400 : 403
    ) => c.json({ ok: false, status, detail }, code);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
    if (name === "" || /[\u0000-\u001f\\]/.test(name)) return refuse("bad_path", "not a path");
    const parts = name.split("/");
    if (
      parts.length < 2 ||
      parts.length > 4 ||
      (parts[0] !== SHORTS_DIR && parts[0] !== WRITING_DIR) ||
      parts.some((p) => p === "" || p === "." || p === ".." || p.startsWith("."))
    )
      return refuse("not_allowed", "only files in shorts/ and writing/ are opened");
    const root = argumentLibraryDir(deps.paths.dataDir);
    // The folder is checked ONCE and pinned (its real path and its identity); the read compares everything with that pin, so
    // the real folder and a link to somewhere else exchanged between this check and the open cannot lead out of it.
    let pinned: ReturnType<typeof pinRoot> = null;
    try {
      const expected = join(realpathSync(deps.paths.dataDir), "argument-library");
      pinned = pinRoot(root, { noLink: true });
      if (pinned !== null && !(isInside(pinned.real, expected) && isInside(expected, pinned.real)))
        return refuse("not_allowed", "the argument library folder is a link, not opened");
    } catch {
      return c.json({ ok: false, status: "not_found", detail: "there is no such file" }, 404);
    }
    if (pinned === null) {
      // not a folder, or a link: only a missing one is "no such file"
      try {
        lstatSync(root);
      } catch {
        return c.json({ ok: false, status: "not_found", detail: "there is no such file" }, 404);
      }
      return refuse("not_allowed", "the argument library folder is a link, not opened");
    }
    const read = readTextUnderRoot(pinned.real, parts, {
      maxBytes: ARGUMENT_LIBRARY_FILE_MAX_BYTES,
      pinned,
    });
    if (read.ok)
      return c.json({ ok: true, status: "ok", name, text: read.text, bytes: read.bytes });
    return c.json(
      {
        ok: false,
        status: read.status,
        detail: read.detail,
        ...(read.problem ? { problem: read.problem } : {}),
      },
      researchFileStatus(read)
    );
  });

  app.get("/api/argument-library/removal", async (c) => {
    const key = c.req.query("key") ?? "";
    const fingerprint = c.req.query("fingerprint") ?? "";
    if (key === "" || fingerprint === "") return bad(c, "key and fingerprint are required");
    const now = await describeRemoval(deps, key, fingerprint);
    return now.ok ? c.json({ ok: true, status: "ok", impact: now.impact }) : answer(c, now.answer);
  });

  app.post("/api/argument-library/members", async (c) => {
    const parsed = ArgumentLibraryAddRequestSchema.safeParse(await body(c));
    if (!parsed.success)
      return bad(c, "the request must be {workId, label?, year?, expectedFingerprint}");
    return answer(c, await addMember(deps, parsed.data));
  });

  app.delete("/api/argument-library/members/:key", async (c) => {
    const parsed = ArgumentLibraryRemoveRequestSchema.safeParse(await body(c));
    if (!parsed.success)
      return bad(c, "the request must be {expectedFingerprint, digest, workUnreadable}");
    const key = c.req.param("key");
    const now = await describeRemoval(deps, key, parsed.data.expectedFingerprint);
    // What the dialog showed is checked against the files as they are now: the numbers changed, nothing is removed.
    const holds = removalStillHolds(now, {
      key,
      digest: parsed.data.digest,
      workUnreadable: parsed.data.workUnreadable,
    });
    if (!holds.ok) return answer(c, holds.answer);
    return answer(c, await removeMemberNow(deps, holds.impact));
  });

  // The page's answer to a rebuild: what was merged and left out, never the script's own output (it names paths of this machine).
  app.post("/api/argument-library/rebuild", async (c) => {
    const result = await rebuildLibrary(deps);
    if (!result.ok) return answer(c, result);
    const { wrote: _wrote, stdout: _stdout, ...page } = result;
    return c.json(page);
  });
}
