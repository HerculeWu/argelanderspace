/**
 * The HTTP side of the Library page's argument-library mode (sci-skills-alignment ticket 09). The page cannot use the
 * operation route (it carries a run token that only a CLI process has), so it has its own: what the page reads that the
 * `argument_library.read` answer does not carry (the cards and edges of `library.json`), and one write route for each of the
 * operations the page offers. Every write is the same function the operation and the Copilot tool call, under the same
 * lock, and names the fingerprint of `links.json` the page read: a write on top of anything else is `409 conflict` and
 * writes nothing.
 *
 * - `GET  /api/argument-library/graph`        what `library.json` holds, in the shape the page draws (never rebuilt by a read);
 * - `GET  /api/argument-library/removal`      what removing a member would take, as the dialog shows it (reads only);
 * - `POST /api/argument-library/members`      `add_member`;
 * - `DELETE /api/argument-library/members/:key` `remove_member`, after the page's own confirmation dialog: the body names the
 *   digest of the numbers the dialog showed, and a digest that no longer matches is `409 expired` with nothing removed;
 * - `PUT  /api/argument-library/links`, `PUT /api/argument-library/notes`   `write_links` / `write_notes`;
 * - `POST /api/argument-library/rebuild`      `rebuild`.
 */

import { lstatSync } from "node:fs";
import { join } from "node:path";
import {
  ArgumentLibraryAddRequestSchema,
  type ArgumentLibraryGraphResult,
  ArgumentLibraryLinksRequestSchema,
  ArgumentLibraryNotesRequestSchema,
  ArgumentLibraryRemoveRequestSchema,
} from "@argelanderspace/contracts";
import {
  argumentLibraryDir,
  readLibraryJson,
  readRegularFile,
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
  writeLinks,
  writeNotes,
} from "./argument-library-operations.js";
import type { ProtectedRoutes } from "./protected-app.js";

/** The largest file of `shorts/` or `writing/` the page opens (a Short or a calibration product is far smaller). */
export const ARGUMENT_LIBRARY_FILE_MAX_BYTES = 1_000_000;
type ArgumentLibraryFileFailure =
  | "bad_path"
  | "not_allowed"
  | "not_found"
  | "too_large"
  | "unreadable";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const strs = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null;

/**
 * `library.json` as the page draws it. Entries that are not objects, or lack the identity the page needs (an id or a key),
 * are not guessed at: they are counted in `skipped` and the page says so. A field of the wrong type is left out of its
 * card, never coerced.
 */
export function projectLibraryGraph(dataDir: string): ArgumentLibraryGraphResult {
  const read = readLibraryJson(dataDir);
  if (read.state === "absent") return { ok: true, status: "ok", state: "absent" };
  if (read.state === "unreadable")
    return { ok: true, status: "ok", state: "unreadable", reason: read.reason };
  const lib = read.library;
  let skipped = 0;
  const papers = (lib.papers as unknown[]).flatMap((p) => {
    if (!isObject(p) || typeof p.key !== "string") {
      skipped += 1;
      return [];
    }
    return [
      {
        key: p.key,
        label: str(p.label) ?? p.key,
        year: typeof p.year === "number" && Number.isInteger(p.year) ? p.year : null,
        title: str(p.title) ?? str(isObject(p.identity) ? p.identity.title : null),
      },
    ];
  });
  const cards = (lib.arguments as unknown[]).flatMap((a) => {
    if (!isObject(a) || typeof a.id !== "string" || typeof a.paper !== "string") {
      skipped += 1;
      return [];
    }
    const grounds = Array.isArray(a.grounds)
      ? a.grounds.flatMap((g) =>
          isObject(g) && typeof g.text === "string"
            ? [{ text: g.text, ...(typeof g.source === "string" ? { source: g.source } : {}) }]
            : []
        )
      : [];
    return [
      {
        id: a.id,
        paper: a.paper,
        kind: str(a.kind) ?? "unknown",
        title: str(a.title) ?? a.id,
        claim: str(a.claim) ?? "",
        grounds,
        warrant: str(a.warrant) ?? "",
        backing: str(a.backing) ?? "",
        qualifier: str(a.qualifier) ?? "",
        rebuttal: str(a.rebuttal) ?? "",
        ...(str(a.rank) !== null ? { rank: str(a.rank) as string } : {}),
        ...(str(a.sentence) !== null ? { sentence: str(a.sentence) as string } : {}),
        references: strs(a.references) ?? [],
        audit: strs(a.audit) ?? [],
      },
    ];
  });
  const edges = (Array.isArray(lib.edges) ? lib.edges : []).flatMap((e) => {
    if (!isObject(e) || typeof e.from !== "string" || typeof e.to !== "string") {
      skipped += 1;
      return [];
    }
    return [{ from: e.from, to: e.to, role: str(e.role) ?? "grounds", cross: e.cross === true }];
  });
  return {
    ok: true,
    status: "ok",
    state: "ok",
    fingerprint: read.fingerprint,
    version:
      lib.version === undefined || typeof lib.version === "number"
        ? ((lib.version as number | undefined) ?? null)
        : null,
    papers,
    cards,
    edges,
    skipped,
  };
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
  app: ProtectedRoutes,
  deps: ArgumentLibraryDeps
): void {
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

  // One file of `shorts/` or `writing/` (a Short, a calibration product), as text. Only those two folders are opened, no part
  // of the path is a link or starts with a dot, only a regular file is read (never a pipe), and a file over the limit is
  // reported as too large, not cut.
  app.get("/api/argument-library/file", (c) => {
    c.header("Cache-Control", "no-store");
    const name = c.req.query("name") ?? "";
    const refuse = (
      reason: ArgumentLibraryFileFailure,
      detail: string,
      status: 400 | 404 | 500 = 400
    ) => c.json({ ok: false, status: reason, detail }, status);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
    if (name === "" || /[\u0000-\u001f\\]/.test(name)) return refuse("bad_path", "not a path");
    const parts = name.split("/");
    if (
      parts.length < 2 ||
      parts.length > 4 ||
      (parts[0] !== SHORTS_DIR && parts[0] !== WRITING_DIR) ||
      parts.some((p) => p === "" || p.startsWith("."))
    )
      return refuse("not_allowed", "only files in shorts/ and writing/ are opened");
    let here = argumentLibraryDir(deps.paths.dataDir);
    try {
      for (const part of parts) {
        here = join(here, part);
        if (lstatSync(here).isSymbolicLink())
          return refuse("not_allowed", "a link is not opened", 400);
      }
      const bytes = readRegularFile(here, ARGUMENT_LIBRARY_FILE_MAX_BYTES);
      if (bytes === null) return refuse("not_found", "there is no such file", 404);
      return c.json({
        ok: true,
        status: "ok",
        name,
        text: bytes.toString("utf8"),
        bytes: bytes.length,
      });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return refuse("not_found", "there is no such file", 404);
      if (code === "ETOOBIG")
        return refuse("too_large", "the file is larger than the page opens", 400);
      if (code === "EISDIR" || code === "ENOTREGULAR")
        return refuse("not_allowed", "not a regular file");
      return refuse("unreadable", "the file could not be read", 500);
    }
  });

  app.get("/api/argument-library/removal", (c) => {
    c.header("Cache-Control", "no-store");
    const key = c.req.query("key") ?? "";
    const fingerprint = c.req.query("fingerprint") ?? "";
    if (key === "" || fingerprint === "") return bad(c, "key and fingerprint are required");
    const now = describeRemoval(deps, key, fingerprint);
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
    const now = describeRemoval(deps, key, parsed.data.expectedFingerprint);
    // What the dialog showed is checked against the files as they are now: the numbers changed, nothing is removed.
    const holds = removalStillHolds(now, {
      key,
      digest: parsed.data.digest,
      workUnreadable: parsed.data.workUnreadable,
    });
    if (!holds.ok) return answer(c, holds.answer);
    if (!now.ok) return answer(c, now.answer);
    return answer(c, await removeMemberNow(deps, now.impact));
  });

  app.put("/api/argument-library/links", async (c) => {
    const parsed = ArgumentLibraryLinksRequestSchema.safeParse(await body(c));
    if (!parsed.success) return bad(c, "the request must be {links, expectedFingerprint}");
    return answer(c, await writeLinks(deps, parsed.data));
  });

  app.put("/api/argument-library/notes", async (c) => {
    const parsed = ArgumentLibraryNotesRequestSchema.safeParse(await body(c));
    if (!parsed.success) return bad(c, "the request must be {notes, expectedFingerprint}");
    return answer(c, await writeNotes(deps, parsed.data));
  });

  app.post("/api/argument-library/rebuild", async (c) => answer(c, await rebuildLibrary(deps)));
}
