/**
 * The HTTP side of the Research page's Paper view (sci-skills-alignment ticket 14; contracts「与 sci-skills 对齐」第四款):
 *
 * - `GET /api/research/papers`: the Papers under `papers/`, bounded, each with what its folder holds;
 * - `GET /api/research/papers/:name`: one Paper (its graph with the content fingerprint, `paper.md` as text, the Versions);
 * - `POST /api/research/papers/:name/outline-impact`: how many outline entries of the Versions list the card ids in the body (read only);
 * - `GET /api/research/papers/:name/check` and `/shape`: the bundled `paper-argument.mjs` check and shape;
 * - `DELETE /api/research/papers/:name/argument?expected_fingerprint=…`: the page's Clear (removes `argument.json` only, on the
 *   fingerprint the page read; the page asks its own dialog first and checks again at the click);
 * - `PUT /api/research/papers/:name/argument`: the page's edit of the Paper's graph — the ONLY write of `papers/` this
 *   workbench makes besides the user's decisions of ticket 13. It is a guarded write route; the body is
 *   `{ value, expectedFingerprint }` (`null`: the writer saw no file) and the answer is `saved`, `unchanged`, a conflict that
 *   carries the current graph (never a broken one), or the category of why the folder or the file cannot be used.
 *
 * Answers are never cached. What a Paper holds is a file's content: the page shows it as text.
 */
import { PAPER_LIMITS, validPaperName } from "@argelanderspace/contracts";
import {
  clearPaperArgument,
  outlineImpact,
  readPaper,
  readVersionPdf,
  resolvePaperFolder,
} from "@argelanderspace/core";
import {
  type PaperOpDeps,
  paperCheck,
  paperList,
  paperRead,
  paperShape,
  paperWrite,
} from "./paper-operations.js";
import { versionCheck, versionList, versionRead } from "./paper-version-operations.js";
import type { ProtectedRoutes } from "./protected-app.js";

const badName = {
  ok: false,
  status: "bad_name",
  detail: "not a Paper name (one folder name under papers/)",
} as const;

const statusOf = (status: string): 400 | 404 | 409 | 503 =>
  status === "not_found" ? 404 : status === "bad_name" ? 400 : status === "unavailable" ? 503 : 409;

export function mountPaperRoutes(routes: ProtectedRoutes, deps: PaperOpDeps): void {
  const app = routes.withDefaults({ noStore: true });

  app.get("/api/research/papers", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(paperList(deps));
  });

  app.get("/api/research/papers/:name", (c) => {
    c.header("Cache-Control", "no-store");
    const name = c.req.param("name");
    if (!validPaperName(name)) return c.json(badName, 400);
    const read = paperRead(deps, name);
    if (read.ok) return c.json(read);
    return c.json(
      read,
      read.status === "problem" || read.status === "error" ? 500 : statusOf(read.status)
    );
  });

  app.get("/api/research/papers/:name/check", async (c) => {
    c.header("Cache-Control", "no-store");
    const name = c.req.param("name");
    if (!validPaperName(name)) return c.json(badName, 400);
    const result = await paperCheck(deps, name, c.req.raw.signal);
    if (result.ok) return c.json(result);
    return c.json(result, statusOf(result.status));
  });

  app.get("/api/research/papers/:name/shape", async (c) => {
    c.header("Cache-Control", "no-store");
    const name = c.req.param("name");
    if (!validPaperName(name)) return c.json(badName, 400);
    const result = await paperShape(deps, name, c.req.raw.signal);
    if (result.ok) return c.json(result);
    return c.json(result, statusOf(result.status));
  });

  // What a change that removes or renames cards would leave dangling in the Versions' outlines (ticket 22): READ ONLY. The same
  // count (`outlineImpact`) the replace/clear card is made from; a POST only because the ids are in the body (a clear names every card).
  app.post("/api/research/papers/:name/outline-impact", async (c) => {
    c.header("Cache-Control", "no-store");
    const name = c.req.param("name");
    if (!validPaperName(name)) return c.json(badName, 400);
    // a Paper that is not there is 404 like on every other Paper route (the page treats it as a request that failed, never as "not known")
    const folder = resolvePaperFolder(deps.projectRoot, name);
    if (!folder.ok && folder.status === "not_found")
      return c.json({ ok: false, status: "not_found", detail: folder.detail }, 404);
    const tooBig = () =>
      c.json({ ok: false, status: "bad_request", detail: "the body is too big" }, 413);
    if (Number(c.req.header("content-length") ?? 0) > PAPER_LIMITS.maxImpactBodyBytes)
      return tooBig();
    const text = await c.req.text();
    if (text.length > PAPER_LIMITS.maxImpactBodyBytes) return tooBig();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return c.json({ ok: false, status: "bad_request", detail: "the body is not JSON" }, 400);
    }
    const ids = (body as { ids?: unknown } | null)?.ids;
    if (
      !Array.isArray(ids) ||
      ids.length > PAPER_LIMITS.maxImpactIds ||
      !ids.every((id) => typeof id === "string" && id !== "")
    )
      return c.json(
        {
          ok: false,
          status: "bad_request",
          detail: `send { ids: [card ids] }, at most ${PAPER_LIMITS.maxImpactIds}`,
        },
        400
      );
    return c.json(await outlineImpact(deps.projectRoot, name, ids as string[]));
  });

  // ---- Versions (ticket 15): read only; nothing under papers/ is written, no Doc or annotation is made from a PDF ----
  const versionStatus = (status: string): 400 | 404 | 409 | 500 | 503 =>
    status === "bad_version" || status === "bad_name" || status === "bad_request"
      ? 400
      : status === "not_found"
        ? 404
        : status === "unavailable"
          ? 503
          : status === "problem" || status === "error"
            ? 500
            : 409;

  app.get("/api/research/papers/:name/versions", (c) => {
    c.header("Cache-Control", "no-store");
    const name = c.req.param("name");
    if (!validPaperName(name)) return c.json(badName, 400);
    const result = versionList(deps, name);
    return result.ok ? c.json(result) : c.json(result, versionStatus(result.status));
  });

  app.get("/api/research/papers/:name/versions/:version", async (c) => {
    c.header("Cache-Control", "no-store");
    const name = c.req.param("name");
    if (!validPaperName(name)) return c.json(badName, 400);
    const result = await versionRead(deps, name, c.req.param("version"));
    return result.ok ? c.json(result) : c.json(result, versionStatus(result.status));
  });

  app.get("/api/research/papers/:name/versions/:version/check", async (c) => {
    c.header("Cache-Control", "no-store");
    const name = c.req.param("name");
    if (!validPaperName(name)) return c.json(badName, 400);
    const result = await versionCheck(deps, name, c.req.param("version"), c.req.raw.signal);
    return result.ok ? c.json(result) : c.json(result, versionStatus(result.status));
  });

  // The PDF's bytes go to the page's viewer and nowhere else: nothing is stored, and no Doc, annotation or reading position
  // is made (a Version's PDF is not a Doc).
  app.get("/api/research/papers/:name/versions/:version/pdf", (c) => {
    c.header("Cache-Control", "no-store");
    const name = c.req.param("name");
    if (!validPaperName(name)) return c.json(badName, 400);
    const path = c.req.query("file");
    const result = readVersionPdf(deps.projectRoot, name, c.req.param("version"), path ?? "");
    if (!result.ok) return c.json(result, versionStatus(result.status));
    c.header("Content-Type", "application/pdf");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Content-Disposition", 'attachment; filename="version.pdf"');
    c.header("Content-Length", String(result.bytes.length));
    return c.body(new Uint8Array(result.bytes));
  });

  app.put("/api/research/papers/:name/argument", async (c) => {
    c.header("Cache-Control", "no-store");
    const name = c.req.param("name");
    if (!validPaperName(name)) return c.json(badName, 400);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ ok: false, status: "bad_request", detail: "the body is not JSON" }, 400);
    }
    const expected = (body as { expectedFingerprint?: unknown } | null)?.expectedFingerprint;
    if (
      typeof body !== "object" ||
      body === null ||
      !("value" in body) ||
      !(expected === null || (typeof expected === "string" && /^[0-9a-f]{64}$/.test(expected)))
    )
      return c.json(
        {
          ok: false,
          status: "bad_request",
          detail: "send { value, expectedFingerprint } (a sha-256 hex string, or null for none)",
        },
        400
      );
    let outcome: ReturnType<typeof paperWrite>;
    try {
      outcome = paperWrite(deps, name, (body as { value: unknown }).value, expected);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      return c.json(
        {
          ok: false,
          status: "error",
          detail: `the file could not be written (${typeof code === "string" ? code : "UNKNOWN"}); the Paper's argument.json is as it was; a temporary file this write made is removed when it can be, and a stale one is swept by a later successful write`,
        },
        500
      );
    }
    if ("saved" in outcome)
      return c.json({ ok: true, status: "saved", fingerprint: outcome.saved.fingerprint });
    if ("unchanged" in outcome)
      return c.json({ ok: true, status: "unchanged", fingerprint: outcome.unchanged.fingerprint });
    if ("invalid" in outcome)
      return c.json(
        {
          ok: false,
          status: "invalid",
          detail: "the graph does not fit the shared schema; nothing was written",
          problems: outcome.invalid,
          more: outcome.more,
        },
        422
      );
    if ("paper_id" in outcome)
      return c.json(
        {
          ok: false,
          status: "paper_id",
          detail: `paper.id must be the Paper's folder name "${outcome.paper_id.expected}"; nothing was written`,
        },
        422
      );
    if ("folder_changed" in outcome)
      return c.json(
        {
          ok: false,
          status: "folder_changed",
          detail: "the Paper's folder changed while it was written; nothing was written",
        },
        409
      );
    if ("refused" in outcome) {
      const refused = outcome.refused;
      return c.json(
        {
          ok: false,
          status: "refused",
          reason: refused.reason,
          detail:
            refused.reason === "folder"
              ? `${refused.detail}; nothing was written`
              : `argument.json cannot be used (${refused.problem.kind}); it is not overwritten, whatever was read before. Fix or remove it outside the workbench`,
          ...(refused.problem ? { problem: refused.problem } : {}),
        },
        refused.reason === "folder" && refused.status === "not_found" ? 404 : 409
      );
    }
    // a conflict: hand back the CURRENT graph so the page can show what changed (it was read just now, whole)
    const current = readPaper(deps.projectRoot, name);
    return c.json(
      {
        ok: false,
        status: "conflict",
        detail: "argument.json is not what you read; nothing was written",
        fingerprint: outcome.conflict.fingerprint,
        current: current.ok && current.argument.state === "ok" ? current.argument.file : null,
      },
      409
    );
  });

  app.delete("/api/research/papers/:name/argument", (c) => {
    c.header("Cache-Control", "no-store");
    const name = c.req.param("name");
    if (!validPaperName(name)) return c.json(badName, 400);
    const expected = c.req.query("expected_fingerprint");
    if (typeof expected !== "string" || !/^[0-9a-f]{64}$/.test(expected))
      return c.json(
        {
          ok: false,
          status: "bad_request",
          detail: "send expected_fingerprint (the sha-256 hex string of the file you read)",
        },
        400
      );
    try {
      const outcome = clearPaperArgument(deps.projectRoot, name, expected);
      if ("cleared" in outcome) return c.json({ ok: true, status: "cleared" });
      if ("absent" in outcome)
        return c.json(
          {
            ok: false,
            status: "conflict",
            detail: "there is no argument.json now",
            fingerprint: null,
          },
          409
        );
      if ("conflict" in outcome)
        return c.json(
          {
            ok: false,
            status: "conflict",
            detail: "argument.json is not what you read; nothing was removed",
            fingerprint: outcome.conflict.fingerprint,
          },
          409
        );
      if ("folder_changed" in outcome)
        return c.json(
          {
            ok: false,
            status: "folder_changed",
            detail: "the Paper's folder changed while it was written; nothing was removed",
          },
          409
        );
      const refused = outcome.refused;
      return c.json(
        {
          ok: false,
          status: "refused",
          reason: refused.reason,
          detail:
            refused.reason === "folder"
              ? `${refused.detail}; nothing was removed`
              : `argument.json cannot be used (${refused.problem.kind}); it is not removed here. Fix or remove it outside the workbench`,
          ...(refused.reason === "file" ? { problem: refused.problem } : {}),
        },
        refused.reason === "folder" && refused.status === "not_found" ? 404 : 409
      );
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      return c.json(
        {
          ok: false,
          status: "error",
          detail: `the file could not be removed (${typeof code === "string" ? code : "UNKNOWN"}); the Paper's argument.json is as it was`,
        },
        500
      );
    }
  });
}
