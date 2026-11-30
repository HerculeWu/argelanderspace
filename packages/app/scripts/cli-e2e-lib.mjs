// CLI end-to-end smoke (release-0.2 ticket 15; spec 「验收」 and Q6(a)). Like smoke-pack.mjs it is NOT part of
// `pnpm -r test`: it spawns the real bundle (`<package>/dist/bin.js`, the packed-and-installed one when called from
// smoke-pack.mjs) as child processes and starts real workbenches. Entry points: smoke-pack.mjs (section 7, on the
// clean install) and smoke-cli.mjs (the same checks on the repository's own packages/app/dist).
//
// What it proves, on isolated data only (a temp HOME/XDG, a copy of the packaged tutorial sample as the data
// directory, a synthetic PDF and a synthetic .bib; nothing of the real HOME, credential store or library is read):
//   1. Every catalog command (all of OPERATION_CATALOG, derived by the same `operationCliPath` the CLI uses) is run
//      on the two paths: no workbench running (the operation runs in the command's own process) and a workbench
//      running for the data directory (the command is handed to it). A confirmation card is decided over the page
//      interface (`POST /api/external-requests/:id/decision`, with the Origin a page sends): approve, deny, Ctrl-C
//      (exit 130, the card is withdrawn) and the workbench exiting under a waiting command (exit 4). Navigation goes
//      to a scripted page on `/ws` that names itself and answers `workbench.navigate`. A coverage check fails when a
//      catalog command did not run on both paths.
//   2. The 16 commands that exist since before the catalog (`ingest`, `library build`, `acquire`, `serve`, `tutorial`,
//      `search`, `read`, `show`, `ref`, `note`, `label`, `list`, `annot`, `argument get`, `argument put` (retired: one fixed stderr line, exit 1), `pdf-path`)
//      run once each, plus `agent-plugin`.
//   3. Every command the seven bundled operation guides (and their README) tell an agent to run is extracted with the
//      CLI's own `extractSkillCommands` (the drift test's module), its placeholders are filled from the fixture, and it
//      is run for real on a separate data copy, no workbench running. A command passes when it was dispatched to its
//      handler: no usage error, no stack trace, an exit code the CLI documents. Operation-level answers such as
//      `not_found`, `conflict` or `workbench_required` are answers, and are listed in the output.
//
// Network: none. Every child gets `--import <netblock.mjs>`, which replaces `fetch` for anything but loopback with a
// refusal that is logged. So ADS (no token is saved in the isolated store: `no_token` is answered before any request)
// and arXiv/Crossref operations are exercised up to the point where they would leave the machine and are reported as
// "network blocked". The success answers of those operations are covered by the server tests with stubbed HTTP
// (server `discovery-operations.test.ts`, `library-operations.test.ts`).
//
// The caller supplies `check(ok, what, detail)` and `log(line)`; this module reads and writes nothing outside `work`.

import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { extractSkillCommands, operationCliPath } from "../../cli/dist/index.js";
import { OPERATION_CATALOG, operationOptions } from "../../contracts/dist/index.js";
import { SAMPLE } from "../../server/tests/research-fixture.ts";

const WORK = "doi:10.1051/0004-6361/202039949"; // the sample's Work with a LaTeX Doc and an argument graph
const DOC = "arxiv-2103.12080";
const WORK_PDF = "doi:10.1051/0004-6361/201834608"; // gets the synthetic PDF Doc
const WORK_PDF2 = "doi:10.1051/0004-6361/201834622"; // gets a second one (the delete-doc target)
const WORK_NOARXIV_DOC = "doi:10.1051/0004-6361/202244243"; // no Doc: the arXiv acquisitions
const BIBCODE = "2021A&A...652A.100J"; // well-formed, only ever sent to a blocked network
const CATALOG_GROUPS = new Set(OPERATION_CATALOG.map((op) => operationCliPath(op)[0]));
const CATALOG_PATHS = OPERATION_CATALOG.map((op) => operationCliPath(op).join(" "));

/** A synthetic one-page PDF; `tag` makes the bytes differ so two Works do not share one file. */
export function syntheticPdf(tag = "Packed app smoke PDF page") {
  const content = `BT /F1 18 Tf 40 100 Td (${tag}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const NETBLOCK = `// Written by cli-e2e-lib.mjs: every network request but loopback is refused and logged (one host per line).
import { appendFileSync } from "node:fs";
const real = globalThis.fetch;
globalThis.fetch = async function blockedFetch(input, init) {
  const text = typeof input === "string" ? input : (input?.url ?? String(input));
  let host = "";
  try { host = new URL(text).hostname; } catch { /* relative or malformed: refused as well */ }
  if (host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1") return real(input, init);
  try { appendFileSync(process.env.E2E_NET_LOG, host + "\\n"); } catch { /* the log is evidence, not the block */ }
  const cause = Object.assign(new Error("getaddrinfo ENOTFOUND " + host), { code: "ENOTFOUND" });
  throw new TypeError("fetch failed", { cause });
};
`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const parseJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
/** Commander's own refusals of a command line (not an operation's answer). */
const USAGE_ERROR =
  /^error: (unknown option|unknown command|missing required argument|too many arguments|option '[^']*' argument missing|required option)/m;
const STACK_TRACE = /\n\s+at .*\(.*:\d+:\d+\)|TypeError|ReferenceError|SyntaxError: /;

/**
 * @param {object} o
 * @param {string} o.node      the node binary
 * @param {string} o.binJs     the bundle to test (`<package>/dist/bin.js`)
 * @param {string} o.tutorialDir  the package's tutorial sample (copied, never used in place)
 * @param {string} o.skillsDir    the package's dist/skills (the guides to run)
 * @param {string} o.work      a temp directory this run owns
 * @param {string|undefined} o.evidenceDir  where the per-command table (cli-e2e-commands.txt) is written
 * @param {string} o.pathEnv   PATH for the children (node must be reachable; TeX Live only when `texPath` is set)
 * @param {string|undefined} o.texPath  PATH that also holds latexmk and friends, or undefined (then `ingest` is skipped)
 * @param {(ok: boolean, what: string, detail?: string) => void} o.check
 * @param {(line: string) => void} o.log
 */
export async function runCliE2E(o) {
  const { node, binJs, work } = o;
  // The four tracks (stopped, running, pre-catalog, guides) use separate data copies and run at the same time; each
  // buffers its lines and they are printed track by track, so the output reads in order.
  const buffers = new AsyncLocalStorage();
  const check = (ok, what, detail = "") => {
    const lines = buffers.getStore();
    if (lines) lines.push({ ok, what, detail });
    else o.check(ok, what, detail);
  };
  const log = (line) => {
    const lines = buffers.getStore();
    if (lines) lines.push({ line });
    else o.log(line);
  };
  const track = async (fn) => {
    const lines = [];
    try {
      await buffers.run(lines, fn);
    } catch (error) {
      lines.push({ ok: false, what: "track aborted", detail: String(error?.stack ?? error) });
    }
    return lines;
  };
  const flush = (lines) => {
    for (const l of lines)
      if ("line" in l) o.log(l.line);
      else o.check(l.ok, l.what, l.detail);
  };
  const root = join(work, "cli-e2e");
  mkdirSync(root, { recursive: true });
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  const netBlock = join(root, "netblock.mjs");
  writeFileSync(netBlock, NETBLOCK);
  const netLog = join(root, "network-attempts.log");
  writeFileSync(netLog, "");
  const baseEnv = (path = o.pathEnv) => ({
    PATH: path,
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_DATA_HOME: join(home, ".local/share"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_STATE_HOME: join(home, ".local/state"),
    XDG_RUNTIME_DIR: join(home, "runtime"),
    // no session bus: the credential store finds no keychain, so no real secret service is ever asked
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(home, "no-session-bus")}`,
    NODE_OPTIONS: `--import ${netBlock}`,
    E2E_NET_LOG: netLog,
    NO_COLOR: "1",
  });
  mkdirSync(join(home, "runtime"), { recursive: true, mode: 0o700 });

  // ---- process helpers ----
  const live = new Set();
  const start = (argv, { dataDir, env = baseEnv(), input } = {}) => {
    const args = dataDir ? [binJs, ...argv, "--data-dir", dataDir] : [binJs, ...argv];
    const child = spawn(node, args, { cwd: root, env, stdio: ["pipe", "pipe", "pipe"] });
    live.add(child);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.stdin.end(input ?? "");
    const done = new Promise((resolve) =>
      child.once("close", (code, signal) => {
        live.delete(child);
        resolve({ code: code ?? (signal ? 128 : 1), signal, stdout, stderr });
      })
    );
    return { child, done, out: () => stdout + stderr };
  };
  const timed = async (run, ms, what) => {
    const timer = setTimeout(() => run.child.kill("SIGKILL"), ms);
    const r = await run.done;
    clearTimeout(timer);
    if (r.signal === "SIGKILL") r.stderr += `\n(e2e: killed after ${ms} ms: ${what})`;
    return r;
  };
  const cli = async (argv, opts = {}) => {
    const r = await timed(start(argv, opts), opts.timeout ?? 120000, argv.join(" "));
    r.json = parseJson(r.stdout);
    return r;
  };
  try {
    return await body();
  } finally {
    for (const child of live) child.kill("SIGKILL");
  }

  async function body() {
    // ---- fixtures: two copies of the sample (one per path) and one for the guides ----
    const makeData = (name) => {
      const dir = join(root, name);
      cpSync(o.tutorialDir, dir, { recursive: true });
      // The tutorial sample carries a shared-schema graph of its Work (chapter 5 edits it); these checks start from a Work
      // that has none, as the sample did before, so that folder is taken out of the copies.
      rmSync(join(dir, "literatures", "argument-library", "2021A&A...647A.137J"), {
        recursive: true,
        force: true,
      });
      return join(dir, "literatures");
    };
    const dataStopped = makeData("data-stopped");
    const dataRunning = makeData("data-running");
    const dataGuides = makeData("data-guides");
    const dataLegacy = makeData("data-legacy");
    const files = join(root, "files");
    mkdirSync(files, { recursive: true });
    const pdfs = ["a", "b", "g"].map((t) => {
      const p = join(files, `${t}.pdf`);
      writeFileSync(p, syntheticPdf(`E2E synthetic PDF ${t}`));
      return p;
    });
    const bibText =
      "@article{e2e2020,\n  title = {An E2E Synthetic Paper},\n  author = {Tester, T.},\n  year = {2020},\n  journal = {Synthetic Journal},\n  doi = {10.9999/e2e.2020}\n}\n";
    const bibFile = join(files, "e2e.bib");
    writeFileSync(bibFile, bibText);
    const texDir = join(files, "tex");
    mkdirSync(texDir, { recursive: true });
    writeFileSync(
      join(texDir, "main.tex"),
      "\\documentclass{article}\n\\begin{document}\n\\section{Intro}\\label{s:i}\nHello $x^2$ see Section~\\ref{s:i}.\n\\begin{equation}\\label{e:1}E=mc^2\\end{equation}\nSee Eq.~\\ref{e:1}.\n\\end{document}\n"
    );
    const jsonFile = (name, value) => {
      const p = join(files, name);
      writeFileSync(p, JSON.stringify(value));
      return p;
    };
    let sciPaperFiles;
    // A synthetic paper folder for the `sci` commands (the bundled research skills' scripts), in the Project folder
    // (the cwd of every command here) so relative paths start there; invented, nothing of anyone's research.
    {
      const paper = join(root, "papers", "e2e-aa");
      mkdirSync(paper, { recursive: true });
      writeFileSync(
        join(paper, "argument.json"),
        JSON.stringify({
          version: 1,
          paper: { id: "e2e-aa", title: "An E2E Synthetic Paper" },
          arguments: [
            {
              id: "e-main",
              kind: "end",
              title: "Synthetic claim holds",
              claim: "The synthetic quantity scales with the synthetic parameter.",
              grounds: [{ text: "The synthetic setup is described in the paper." }],
              warrant: "A scaling law holds across the studied range.",
              warrant_implicit: false,
              backing: "",
              qualifier: "",
              rebuttal: "",
              sources: ["Sect. 2"],
              cites: [],
              rank: "main",
              sentence: "The synthetic quantity scales with the parameter.",
              reader: "Does it scale?",
            },
          ],
          figures: [],
          edges: [],
        })
      );
      writeFileSync(
        join(paper, "reading.json"),
        JSON.stringify({
          paper: { title: "An E2E Synthetic Paper", year: 2020 },
          references: [],
          audit: [],
        })
      );
      // the paper folder is copied into each scenario's argument library, where `library merge` reads its link list
      sciPaperFiles = {
        argument: join(paper, "argument.json"),
        reading: join(paper, "reading.json"),
      };
    }

    // ---- result bookkeeping ----
    const covered = new Map(); // "mode|command" -> count
    const table = []; // evidence lines
    const keyOf = (argv) => (CATALOG_GROUPS.has(argv[0]) ? argv.slice(0, 2).join(" ") : argv[0]);
    // which kind of target a command line names: `--work-id` / `--paper`, or the `workId` / `paper` of a `--json` file
    const targetsOf = (argv) => {
      const found = new Set();
      if (argv.includes("--work-id")) found.add("work");
      if (argv.includes("--paper")) found.add("paper");
      const j = argv.indexOf("--json");
      if (j >= 0 && argv[j + 1]) {
        try {
          const body = JSON.parse(readFileSync(argv[j + 1], "utf8"));
          if (body && typeof body === "object") {
            if (body.workId !== undefined) found.add("work");
            if (body.paper !== undefined) found.add("paper");
          }
        } catch {
          /* inline JSON text, or a file already gone: the flags above are what counts then */
          try {
            const body = JSON.parse(argv[j + 1]);
            if (body?.workId !== undefined) found.add("work");
            if (body?.paper !== undefined) found.add("paper");
          } catch {
            /* neither */
          }
        }
      }
      return found;
    };
    const mark = (mode, argv, r) => {
      const key = `${mode}|${keyOf(argv)}`;
      covered.set(key, (covered.get(key) ?? 0) + 1);
      for (const target of targetsOf(argv)) {
        const targeted = `${key}|${target}`;
        covered.set(targeted, (covered.get(targeted) ?? 0) + 1);
      }
      const status = r.json?.status ?? (r.json?.ok === true ? "ok" : "-");
      table.push(
        `${mode.padEnd(8)} ${String(r.code).padStart(3)} ${String(status).padEnd(20)} ${argv.join(" ").replace(/\s+/g, " ").slice(0, 110)}`
      );
    };
    const expect = (what, r, spec) => {
      const codes = Array.isArray(spec.code) ? spec.code : [spec.code];
      const statuses =
        spec.status === undefined ? null : Array.isArray(spec.status) ? spec.status : [spec.status];
      const problems = [];
      if (!codes.includes(r.code)) problems.push(`exit ${r.code}, wanted ${codes.join("|")}`);
      if (statuses && !statuses.includes(r.json?.status))
        problems.push(`status ${r.json?.status}, wanted ${statuses.join("|")}`);
      if (spec.reason && r.json?.reason !== spec.reason)
        problems.push(`reason ${r.json?.reason}, wanted ${spec.reason}`);
      if (spec.stderr && !spec.stderr.test(r.stderr)) problems.push(`stderr lacks ${spec.stderr}`);
      if (STACK_TRACE.test(r.stderr)) problems.push("stderr holds a stack trace");
      check(
        problems.length === 0,
        what,
        problems.length
          ? `${problems.join("; ")} :: ${(r.stdout || r.stderr).replace(/\s+/g, " ").slice(0, 300)}`
          : `exit ${r.code}${r.json?.status ? ` ${r.json.status}` : ""}`
      );
      return r;
    };

    // ---- the workbench of the "running" path ----
    let wb = null;
    const startWorkbench = async (dataDir) => {
      const run = start(["serve", "--port", "0"], { dataDir });
      let port = 0;
      for (let i = 0; i < 300 && !port; i++) {
        if (run.child.exitCode !== null) throw new Error(`the workbench exited: ${run.out()}`);
        const url = /listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(run.out());
        const dir = /data dir: (.+)/.exec(run.out());
        if (url && dir?.[1]?.trim() === dataDir) port = Number(url[1]);
        else await sleep(100);
      }
      if (!port) throw new Error(`the workbench printed no listen line: ${run.out()}`);
      for (let i = 0; i < 100 && !existsSync(join(dataDir, "workbench.json")); i++) await sleep(50);
      const base = `http://127.0.0.1:${port}`;
      const api = async (path, init) => {
        const res = await fetch(`${base}${path}`, init);
        return { status: res.status, json: parseJson(await res.text()) };
      };
      const cards = async () => (await api("/api/external-requests")).json?.requests ?? [];
      const waitCard = async (state = "pending") => {
        for (let i = 0; i < 400; i++) {
          const c = (await cards())[0];
          if (c?.state === state) return c;
          await sleep(25);
        }
        throw new Error(`no confirmation card reached ${state}`);
      };
      // a person at the page: a browser sends its own Origin on a POST
      const decide = (id, decision) =>
        api(`/api/external-requests/${id}/decision`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: base },
          body: JSON.stringify({ decision }),
        });
      const decideNoOrigin = (id) =>
        api(`/api/external-requests/${id}/decision`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ decision: "approve" }),
        });
      const stop = async () => {
        run.child.kill("SIGTERM");
        const r = await Promise.race([run.done, sleep(20000).then(() => null)]);
        if (!r) run.child.kill("SIGKILL");
        return r;
      };
      return { run, port, base, api, cards, waitCard, decide, decideNoOrigin, stop };
    };
    // a page: names itself on /ws and answers each workbench.navigate (the page's own answer is what the CLI waits for)
    const openPage = async (port, id) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      const targets = [];
      ws.addEventListener("message", (event) => {
        const msg = parseJson(String(event.data));
        if (msg?.type !== "workbench.navigate") return;
        targets.push(msg.target);
        ws.send(
          JSON.stringify({ type: "window.navigated", windowId: id, navId: msg.navId, ok: true })
        );
      });
      await new Promise((resolve, reject) => {
        ws.addEventListener("open", () => resolve());
        ws.addEventListener("error", () => reject(new Error("the page socket failed")));
      });
      ws.send(JSON.stringify({ type: "window.active", windowId: id }));
      await sleep(100);
      return { targets, close: () => ws.close() };
    };

    // ---- the catalog scenario, once per path ----
    /** A card draft the catalog accepts (shared schema): the id is the call's own. */
    const draft = (title) => ({
      kind: "result",
      title,
      claim: `claim of ${title}`,
      grounds: [{ text: `grounds of ${title}`, source: "Section 1" }],
      warrant: `warrant of ${title}`,
    });
    /** A whole card with its id; an `e-` card is an End (the schema wants exactly one, ranked main). */
    const cardOf = (id) => ({
      id,
      ...draft(id),
      kind: id.startsWith("e-") ? "end" : "result",
      warrant_implicit: false,
      backing: "",
      qualifier: "",
      rebuttal: "",
      sources: [],
      cites: [],
      ...(id.startsWith("e-")
        ? { rank: "main", sentence: `line of ${id}`, reader: `reader of ${id}` }
        : {}),
    });
    const ctxOf = {};
    async function catalogScenario(mode, dataDir) {
      const running = mode === "running";
      const tag = (s) => `[${mode}] ${s}`;
      const c = async (argv, what, spec, opts = {}) => {
        const r = await cli(argv, { dataDir, ...opts });
        mark(mode, argv, r);
        expect(tag(what), r, spec);
        return r;
      };
      const wbRequired = { code: 1, status: "workbench_required" };
      const pp = `e2e-paper-${mode}`;

      // library: reads, writes without a card
      await c(["library", "read"], "library read lists the Library", { code: 0 });
      await c(["library", "read", "--query", "tidal", "--limit", "2"], "library read --query", {
        code: 0,
      });
      await c(["library", "read", "--ref-id", WORK], "library read --ref-id one Work in full", {
        code: 0,
      });
      await c(["library", "read-jobs"], "library read-jobs", { code: 0 });
      const bib = await c(
        ["library", "import-works", "--mode", "bib", "--text", bibText],
        "library import-works --mode bib (no network)",
        { code: 0 }
      );
      const bibWork = bib.json?.results?.[0]?.ref?.id;
      check(typeof bibWork === "string", tag("the bib import named the new Work"), String(bibWork));
      const ident = await c(
        ["library", "import-works", "--mode", "identifier", "--text", "arXiv:2607.17040"],
        "library import-works --mode identifier: the arXiv/Crossref lookups are blocked, the Work is still created from the identifier",
        { code: [0, 1] }
      );
      check(
        ident.json !== null && ident.json.ok !== undefined,
        tag("the identifier import answered with a result object"),
        String(ident.stdout).replace(/\s+/g, " ").slice(0, 160)
      );
      await c(
        ["library", "import-works", "--mode", "bibcode", "--text", BIBCODE],
        "library import-works --mode bibcode needs ADS and says so offline",
        { code: [0, 1] }
      );
      await c(
        [
          "library",
          "set-main-doc",
          "--ref-id",
          WORK,
          "--doc-id",
          DOC,
          "--expected-main-doc-id",
          DOC,
        ],
        "library set-main-doc (already main)",
        { code: 0 }
      );
      await c(
        [
          "library",
          "set-main-doc",
          "--ref-id",
          WORK,
          "--doc-id",
          "no-such-doc",
          "--expected-main-doc-id",
          DOC,
        ],
        "library set-main-doc of a Doc that is not the Work's is an answer, not a crash",
        { code: 1 }
      );
      const pdfA = await c(
        ["library", "attach-local-pdf", "--ref-id", WORK_PDF, "--path", pdfs[0]],
        "library attach-local-pdf (A)",
        { code: 0, status: "ok" }
      );
      const pdfB = await c(
        ["library", "attach-local-pdf", "--ref-id", WORK_PDF2, "--path", pdfs[1]],
        "library attach-local-pdf (B)",
        { code: 0, status: "ok" }
      );
      const PDF = pdfA.json?.docId;
      const PDF2 = pdfB.json?.docId;
      await c(
        ["library", "attach-local-pdf", "--ref-id", WORK_PDF, "--path", "relative.pdf"],
        "library attach-local-pdf with a relative path is refused",
        { code: 1 }
      );
      await c(
        ["library", "list-ads-libraries"],
        "library list-ads-libraries: no token saved, nothing sent",
        { code: 1, reason: "no_token" }
      );
      await c(
        ["library", "read-ads-library", "--library-id", "e2e-library"],
        "library read-ads-library: no token saved, nothing sent",
        { code: 1, reason: "no_token" }
      );
      await c(
        ["library", "acquire-arxiv-pdf", "--ref-id", WORK_NOARXIV_DOC],
        "library acquire-arxiv-pdf: the arXiv request is blocked and reported",
        { code: 1 }
      );
      await c(
        ["library", "attach-arxiv", "--ref-id", WORK_NOARXIV_DOC],
        "library attach-arxiv (new Doc, no card): the arXiv request is blocked and reported",
        { code: 1 }
      );
      await c(
        ["library", "read-jobs", "--ref-id", WORK_PDF],
        "library read-jobs --ref-id shows the finished upload",
        { code: 0 }
      );

      // discovery (ADS)
      await c(
        ["discovery", "search-ads", "--query", "abs:tidal", "--limit", "3"],
        "discovery search-ads: no token saved, nothing sent",
        { code: 1, reason: "no_token" }
      );
      await c(
        ["discovery", "explore", "--bibcode", BIBCODE],
        "discovery explore: no token saved, nothing sent",
        { code: 1 }
      );

      // reader / text / annotations on the LaTeX Doc
      const rd = await c(["reader", "read", "--doc-id", DOC], "reader read (LaTeX Doc)", {
        code: 0,
        status: "ok",
      });
      const fp = rd.json?.reading?.epoch?.fingerprint;
      const rev0 = rd.json?.reading?.epoch?.annotationsRev;
      const fig = rd.json?.reading?.entries?.find((e) => e.kind === "figure" && e.asset)?.asset;
      check(
        typeof fp === "string" && Number.isInteger(rev0) && fig,
        tag("the reading gave a fingerprint, a revision and a figure asset"),
        JSON.stringify(rd.json?.reading?.epoch)
      );
      await c(
        ["reader", "read-image", "--doc-id", DOC, "--path", fig.path, "--sha256", fig.sha256],
        "reader read-image of an SVG asset is refused (only PNG/JPEG/WebP)",
        { code: 1 }
      );
      await c(
        ["reader", "read-svg-image", "--doc-id", DOC, "--path", fig.path, "--sha256", fig.sha256],
        "reader read-svg-image (renders, or says the optional renderer is missing)",
        { code: [0, 1], status: ["ok", "unsupported"] }
      );
      await c(
        ["text", "read-source", "--doc-id", DOC],
        "text read-source of a LaTeX Doc is an answer (it is not a text Doc)",
        { code: 1 }
      );
      const made = await c(
        [
          "annotation",
          "create",
          "--doc-id",
          DOC,
          "--fingerprint",
          fp,
          "--rev",
          String(rev0),
          "--target",
          '{"type":"document"}',
          "--body",
          "e2e note",
        ],
        "annotation create",
        { code: 0, status: "ok" }
      );
      const annId = made.json?.annotation?.id;
      const rev1 = made.json?.epoch?.annotationsRev;
      await c(
        [
          "annotation",
          "create",
          "--doc-id",
          DOC,
          "--fingerprint",
          fp,
          "--rev",
          String(rev0),
          "--target",
          '{"type":"document"}',
          "--body",
          "stale",
        ],
        "annotation create with a stale rev is a conflict",
        { code: 1, status: "conflict" }
      );
      const upd = await c(
        [
          "annotation",
          "update",
          "--doc-id",
          DOC,
          "--fingerprint",
          fp,
          "--rev",
          String(rev1),
          "--annotation-id",
          annId,
          "--expected-updated-at",
          made.json?.annotation?.updated_at,
          "--body",
          "e2e note, changed",
        ],
        "annotation update",
        { code: 0, status: "ok" }
      );
      await c(
        [
          "annotation",
          "delete",
          "--doc-id",
          DOC,
          "--fingerprint",
          fp,
          "--rev",
          String(upd.json?.epoch?.annotationsRev),
          "--annotation-id",
          annId,
          "--expected-updated-at",
          upd.json?.annotation?.updated_at,
        ],
        "annotation delete",
        { code: 0, status: "ok" }
      );

      // PDF Doc
      const prd = await c(["reader", "read", "--doc-id", PDF], "reader read (PDF Doc)", {
        code: 0,
        status: "ok",
      });
      const sha = prd.json?.reading?.sha256;
      const prev = prd.json?.reading?.annotationsRev;
      await c(
        ["reader", "read-page-image", "--doc-id", PDF, "--page-index", "0", "--sha256", sha],
        "reader read-page-image",
        { code: 0, status: "ok" }
      );
      const pmade = await c(
        [
          "annotation",
          "create-pdf",
          "--doc-id",
          PDF,
          "--sha256",
          sha,
          "--rev",
          String(prev),
          "--kind",
          "page_comment",
          "--page-index",
          "0",
          "--body",
          "e2e pdf note",
        ],
        "annotation create-pdf",
        { code: 0, status: "ok" }
      );
      const pAnn = pmade.json?.annotation;
      const pupd = await c(
        [
          "annotation",
          "update-pdf",
          "--doc-id",
          PDF,
          "--sha256",
          sha,
          "--rev",
          String(pmade.json?.epoch?.annotationsRev),
          "--annotation-id",
          pAnn?.id,
          "--expected-updated-at",
          pAnn?.updated_at,
          "--body",
          "e2e pdf note, changed",
        ],
        "annotation update-pdf",
        { code: 0, status: "ok" }
      );
      await c(
        [
          "annotation",
          "delete-pdf",
          "--doc-id",
          PDF,
          "--sha256",
          sha,
          "--rev",
          String(pupd.json?.epoch?.annotationsRev),
          "--annotation-id",
          pAnn?.id,
          "--expected-updated-at",
          pupd.json?.annotation?.updated_at,
        ],
        "annotation delete-pdf",
        { code: 0, status: "ok" }
      );

      // sci: the bundled research skills' scripts, run with the Node that runs this program (this process, or the
      // workbench) in the Project folder; a read, a write, a refusal and a script's own failure are answers
      {
        const sci = (group, script, command, args) => [
          "sci",
          group,
          "--script",
          script,
          "--command",
          command,
          "--args",
          JSON.stringify(args),
        ];
        // `library merge` reads a link list in the data directory's argument library and writes library.json there
        const library = join(dataDir, "argument-library");
        mkdirSync(join(library, "e2e-aa"), { recursive: true });
        cpSync(sciPaperFiles.argument, join(library, "e2e-aa", "argument.json"));
        cpSync(sciPaperFiles.reading, join(library, "e2e-aa", "reading.json"));
        writeFileSync(
          join(library, "links-e2e.json"),
          JSON.stringify({ papers: [{ key: "e2e-aa", dir: "e2e-aa" }], links: [] })
        );
        const merged = join(library, "library.json");
        await c(
          sci("run-script", "library", "check", ["papers/e2e-aa"]),
          "sci run-script: library check runs the bundled script",
          { code: 0, status: "ok" }
        );
        await c(
          sci("run-script-write", "library", "merge", [join(library, "links-e2e.json"), merged]),
          "sci run-script-write: library merge writes the library file",
          { code: 0, status: "ok" }
        );
        check(
          existsSync(merged),
          tag("the merge wrote library.json in the argument library"),
          merged
        );
        const card = await c(
          sci("run-script", "library", "card", [merged, "e2e-aa:e-main"]),
          "sci run-script: library card reads what the merge wrote",
          { code: 0, status: "ok" }
        );
        check(
          /# e2e-aa:e-main/.test(card.json?.stdout ?? ""),
          tag("the card is printed by the script"),
          String(card.json?.stdout).slice(0, 60)
        );
        await c(
          sci("run-script", "library", "check", ["/etc"]),
          "sci run-script: a path outside the Project folder is rejected, nothing runs",
          { code: 1, status: "rejected" }
        );
        await c(
          sci("run-script", "library", "check", ["papers/../papers/e2e-aa"]),
          "sci run-script: a path with a .. segment is rejected before the script starts",
          { code: 1, status: "rejected" }
        );
        await c(
          sci("run-script", "library", "check", ["papers/none"]),
          "sci run-script: a script's own failure is an answer with its exit code",
          { code: 1, status: "failed" }
        );
        await c(
          sci("run-script-write", "library", "merge", [
            join(library, "links-e2e.json"),
            join(dataDir, "library", "library.json"),
          ]),
          "sci run-script-write: the data directory's own files are not written by a script",
          { code: 1, status: "rejected" }
        );
        await c(
          sci("run-script-write", "library", "merge", [
            join(library, "links-e2e.json"),
            "notes.md",
          ]),
          "sci run-script-write: a merge writes library.json of the argument library and nothing else",
          { code: 1, status: "rejected" }
        );
        await c(
          sci("run-script", "library", "card", [join(dataDir, "library", "library.json"), "x:y"]),
          "sci run-script: the literature library's own file is not read by a script",
          { code: 1, status: "rejected" }
        );
        if (!running) {
          // No Node on PATH (the desktop package's case, and any machine without one): the script still runs, because
          // it is started with the Node that runs this command, not one found on PATH.
          const bare = join(root, "empty-path");
          mkdirSync(bare, { recursive: true });
          const noNode = await cli(sci("run-script", "paper", "cites", ["papers/e2e-aa"]), {
            dataDir,
            env: baseEnv(bare),
          });
          expect(tag("sci run-script with no node on PATH still runs the script"), noNode, {
            code: [0, 1],
            status: ["ok", "failed"],
          });
          const noNodeRead = await cli(sci("run-script", "library", "check", ["papers/e2e-aa"]), {
            dataDir,
            env: baseEnv(bare),
          });
          expect(tag("sci run-script library check with no node on PATH succeeds"), noNodeRead, {
            code: 0,
            status: "ok",
          });
        }
      }

      // argument --paper: a Paper of the Project's papers/ folder (sci-skills-alignment ticket 14): a synthetic Paper, read, checked and edited
      // card by card on the fingerprint each answer returns; a Paper that is not there is not created
      {
        const pcard = (id, over = {}) => ({
          id,
          kind: id.startsWith("e-") ? "end" : id.startsWith("n-") ? "native" : "result",
          title: `Title ${id}`,
          claim: `Claim ${id}.`,
          grounds: [{ text: "a ground", source: "n-law" }],
          warrant: "a warrant",
          warrant_implicit: false,
          backing: "",
          qualifier: "",
          rebuttal: "",
          sources: [],
          cites: [],
          ...(id.startsWith("e-")
            ? { rank: "main", sentence: "One sentence.", reader: "Readers." }
            : {}),
          ...over,
        });
        // one proposal per track whose round is handed over with a held Conjecture (C1) that the Paper cites: judgements reads
        // every proposal of the Project, so the other track's proposals are around, but this track's own is what it asserts on
        const jp = `e2e-judge-${mode}`;
        mkdirSync(join(root, "proposals", jp), { recursive: true });
        writeFileSync(
          join(root, "proposals", jp, "round-1.json"),
          `${JSON.stringify({ ...SAMPLE.ROUND_1, name: jp }, null, 2)}\n`
        );
        writeFileSync(
          join(root, "proposals", jp, "round-1.progress.md"),
          SAMPLE.RECORD_1.replace("tail-widths", jp)
        );
        // one Paper per track: the stopped and the running track run at the same time on this one Project folder, and two
        // processes writing the same argument.json is not supported (contracts 第四款) -- a shared name made them conflict
        mkdirSync(join(root, "papers", pp), { recursive: true });
        writeFileSync(
          join(root, "papers", pp, "argument.json"),
          JSON.stringify({
            version: 1,
            paper: { id: pp, title: "An e2e paper" },
            arguments: [
              pcard("n-law"),
              pcard("e-main", {
                grounds: [
                  { text: "a ground", source: "n-law" },
                  { text: "the held Conjecture", source: `${jp}/round-1:C1` },
                ],
              }),
            ],
            figures: [],
            edges: [{ from: "n-law", to: "e-main", role: "grounds" }],
          })
        );
        const pj = (name, value) => {
          const file = join(root, `${mode}-paper-${name}.json`);
          writeFileSync(file, JSON.stringify(value));
          return file;
        };
        await c(["argument", "papers"], "argument papers", { code: 0 });
        const pr = await c(["argument", "read", "--paper", pp], "argument --paper read", {
          code: 0,
        });
        const pfp = pr.json?.fingerprint;
        check(
          typeof pfp === "string" && pfp.length === 64,
          tag("argument --paper read gives the fingerprint a write names"),
          String(pfp)
        );
        await c(["argument", "check", "--paper", pp], "argument --paper check", { code: 0 });
        // the library may or may not hold a library.json here: both answers are honest, a number invented is not
        const sh = await c(["argument", "shape", "--paper", pp], "argument --paper shape", {
          code: [0, 1],
        });
        check(
          sh.json?.ok === true
            ? sh.json?.thisGraph?.cards === 2
            : sh.json?.status === "unavailable",
          tag("argument --paper shape gives the graph's cards or says it is unavailable"),
          JSON.stringify(sh.json).slice(0, 120)
        );
        // judgements: this track's own handed-over round is in the answer, held, and the Paper's graph cites it already
        const jd = await c(
          ["argument", "judgements", "--paper", pp],
          "argument --paper judgements",
          {
            code: 0,
          }
        );
        const own = jd.json?.judgements?.find((x) => x.ref === `${jp}/round-1:C1`);
        check(
          jd.json?.ok === true &&
            own?.status === "held" &&
            own?.inGraph === true &&
            typeof own?.claim === "string" &&
            own.claim.length > 0,
          tag(
            "argument --paper judgements: the track's own Conjecture, held, already in the graph"
          ),
          JSON.stringify(jd.json?.judgements ?? jd.json).slice(0, 200)
        );
        const up = await c(
          [
            "argument",
            "update",
            "--json",
            pj("u", {
              paper: pp,
              expectedFingerprint: (
                await c(["argument", "read", "--paper", pp], "argument --paper read again", {
                  code: 0,
                })
              ).json?.fingerprint,
              id: "e-main",
              patch: { sentence: "Changed." },
            }),
          ],
          "argument --paper update",
          { code: 0 }
        );
        const cr = await c(
          [
            "argument",
            "create",
            "--json",
            pj("c", {
              paper: pp,
              expectedFingerprint: up.json?.fingerprint,
              id: "r-x",
              argument: (({ id: _id, ...rest }) => rest)(pcard("r-x")),
            }),
          ],
          "argument --paper create",
          { code: 0 }
        );
        const ae = await c(
          [
            "argument",
            "add-edge",
            "--paper",
            pp,
            "--expected-fingerprint",
            cr.json?.fingerprint ?? "",
            "--from",
            "r-x",
            "--to",
            "e-main",
            "--role",
            "grounds",
          ],
          "argument --paper add-edge",
          { code: 0 }
        );
        const re = await c(
          [
            "argument",
            "remove-edge",
            "--paper",
            pp,
            "--expected-fingerprint",
            ae.json?.fingerprint ?? "",
            "--from",
            "r-x",
            "--to",
            "e-main",
            "--role",
            "grounds",
          ],
          "argument --paper remove-edge",
          { code: 0 }
        );
        await c(
          [
            "argument",
            "delete",
            "--paper",
            pp,
            "--expected-fingerprint",
            re.json?.fingerprint ?? "",
            "--id",
            "r-x",
          ],
          "argument --paper delete",
          { code: 0 }
        );
        await c(
          [
            "argument",
            "replace",
            "--json",
            pj("r", {
              paper: "e2e-ghost",
              expectedFingerprint: null,
              graph: {
                arguments: [pcard("n-law"), pcard("e-main")],
                edges: [{ from: "n-law", to: "e-main", role: "grounds" }],
              },
            }),
          ],
          "argument --paper replace of a Paper that is not there is not created",
          { code: 1, status: "not_found" }
        );
        // replace and clear of a graph that exists wait for the card (the Paper as its target): none without a workbench
        {
          const fpNow = async () =>
            (await cli(["argument", "read", "--paper", pp], { dataDir })).json?.fingerprint;
          const REPLACE_P = (fp) => [
            "argument",
            "replace",
            "--json",
            pj("rp", {
              paper: pp,
              expectedFingerprint: fp,
              graph: {
                arguments: [pcard("n-law"), pcard("e-main", { sentence: "Replaced." })],
                edges: [{ from: "n-law", to: "e-main", role: "grounds" }],
              },
            }),
          ];
          const CLEAR_P = (fp) => [
            "argument",
            "clear",
            "--paper",
            pp,
            "--expected-fingerprint",
            String(fp),
          ];
          const fp0 = await fpNow();
          const bytesOf = () => readFileSync(join(root, "papers", pp, "argument.json"), "utf8");
          const before = bytesOf();
          if (!running) {
            await c(
              REPLACE_P(fp0),
              "argument --paper replace of a graph that exists without a workbench: workbench_required",
              wbRequired
            );
            await c(
              CLEAR_P(fp0),
              "argument --paper clear of a graph that exists without a workbench: workbench_required",
              wbRequired
            );
            check(bytesOf() === before, tag("no Paper graph was written without a workbench"));
          } else {
            const ask = async (argv, decision, what, spec) => {
              const pendingCall = start(argv, { dataDir });
              const card = await wb.waitCard();
              check(
                JSON.stringify(card).includes(`"kind":"paper","id":"${pp}"`),
                tag(`${what}: the card's target is the Paper`),
                JSON.stringify(card).slice(0, 200)
              );
              await wb.decide(card.id, decision);
              const done = await pendingCall.done;
              done.json = parseJson(done.stdout);
              mark(mode, argv, done);
              expect(tag(what), done, spec);
            };
            await ask(REPLACE_P(fp0), "deny", "argument --paper replace denied: exit 3", {
              code: 3,
              status: "denied",
            });
            check(bytesOf() === before, tag("a denied Paper replace wrote nothing"));
            await ask(REPLACE_P(fp0), "approve", "argument --paper replace approved: exit 0", {
              code: 0,
              status: "ok",
            });
            check(bytesOf() !== before, tag("the approved Paper replace wrote the new graph"));
            const fp1 = await fpNow();
            await ask(CLEAR_P(fp1), "deny", "argument --paper clear denied: exit 3", {
              code: 3,
              status: "denied",
            });
            await ask(CLEAR_P(fp1), "approve", "argument --paper clear approved: exit 0", {
              code: 0,
              status: "ok",
            });
            check(
              !existsSync(join(root, "papers", pp, "argument.json")),
              tag("the approved Paper clear removed argument.json")
            );
            await c(CLEAR_P("none"), "argument --paper clear of a Paper with no graph: noop", {
              code: 0,
              status: "noop",
            });
          }
        }
      }

      // proposal: the Project's proposals/ folder, read only (sci-skills-alignment ticket 12): a synthetic proposal whose
      // round file is not JSON, so the answers are the reported categories (nothing is repaired, nothing is "absent"), and
      // the same answers from this process and from a running workbench
      {
        // each track builds and removes its own proposal: the other track runs at the same time on this Project folder
        const prop = `e2e-prop-${mode}`;
        mkdirSync(join(root, "proposals", prop), { recursive: true });
        writeFileSync(join(root, "proposals", prop, "round-1.json"), "{ not json");
        const propList = await c(
          ["proposal", "list"],
          "proposal list: the synthetic proposal, its round reported",
          {
            code: 0,
            status: undefined,
          }
        );
        check(
          propList.json?.ok === true &&
            propList.json?.proposals?.some((p) => p.name === prop && p.latest === 1),
          tag("proposal list names the proposal and its highest round"),
          JSON.stringify(propList.json?.proposals).slice(0, 160)
        );
        const propRead = await c(
          ["proposal", "read", "--name", prop],
          "proposal read: a round file that is not JSON is reported by category",
          { code: 0 }
        );
        check(
          propRead.json?.proposal?.state === "problem" &&
            propRead.json?.proposal?.problem?.kind === "not_json",
          tag("the category is not_json, not absent"),
          JSON.stringify(propRead.json?.proposal)
        );
        await c(
          ["proposal", "read", "--name", "e2e-none"],
          "proposal read of a proposal that is not there",
          {
            code: 1,
            status: "not_found",
          }
        );
        await c(
          ["proposal", "read", "--name", prop, "--round", "7"],
          "proposal read of a round that is not there",
          {
            code: 1,
            status: "not_found",
          }
        );
        rmSync(join(root, "proposals", prop), { recursive: true, force: true });
      }

      // proposal judge / decide / go (sci-skills-alignment ticket 13): a legal round and the record the bundled `progress init`
      // makes of it (a copy of the invented sample round without its library cards), one per path. Without a workbench the three
      // refuse (`workbench_required`) and the record's bytes do not change; with one, each waits on a card.
      const propW = await (async () => {
        const { SAMPLE } = await import("../../server/tests/research-fixture.ts");
        const name = `e2e-w-${mode}`;
        const dir = join(root, "proposals", name);
        mkdirSync(dir, { recursive: true });
        const round = structuredClone(SAMPLE.ROUND_2);
        const lib = new Set(round.cards.filter((x) => x.kind === "library").map((x) => x.id));
        round.cards = round.cards.filter((x) => x.kind !== "library");
        round.edges = round.edges.filter((e) => !lib.has(e.from) && !lib.has(e.to));
        round.name = name;
        round.round = 1;
        writeFileSync(join(dir, "round-1.json"), JSON.stringify(round, null, 2));
        const init = await c(
          [
            "sci",
            "run-script-write",
            "--script",
            "progress",
            "--command",
            "init",
            "--args",
            JSON.stringify([`proposals/${name}/round-1.json`]),
          ],
          "progress init makes the record of the synthetic round",
          { code: 0, status: "ok" }
        );
        const record = join(dir, "round-1.progress.md");
        check(
          existsSync(record),
          tag("the synthetic round has its progress record"),
          init.stdout.slice(0, 120)
        );
        const v1 = round.cards.find((x) => x.id === "V1");
        return {
          name,
          record,
          bytes: () => readFileSync(record, "utf8"),
          item: v1.for_user[0],
          judge: [
            "proposal",
            "judge",
            "--name",
            name,
            "--round",
            "1",
            "--conjecture",
            "C1",
            "--judgement",
            "not done",
            "--words",
            "Not now, the run is not done.",
          ],
          decide: [
            "proposal",
            "decide",
            "--name",
            name,
            "--round",
            "1",
            "--verification",
            "V1",
            "--field",
            "for_user.0",
            "--item",
            v1.for_user[0],
            "--decision",
            "keep the shift",
            "--words",
            "Keep it.",
          ],
          go: [
            "proposal",
            "go",
            "--name",
            name,
            "--round",
            "1",
            "--verification",
            "V1",
            "--words",
            "Go ahead.",
          ],
        };
      })();

      // argument_library: the Project's argument library (sci-skills-alignment ticket 08): the Work imported above is the
      // member (its cite key names the folder), its paper folder is the synthetic one; members, links, Audit Notes, the
      // rebuild of library.json by the bundled script, the lookups, the references and the removal (a card)
      const libraryRows = parseJson(readFileSync(join(dataDir, "library", "library.json"), "utf8"));
      const memberKey = libraryRows?.works?.find((w) => w.id === bibWork)?.cite_key;
      check(
        typeof memberKey === "string" && memberKey !== "",
        tag("the imported Work has a cite key"),
        String(memberKey)
      );
      const memberDir = join(dataDir, "argument-library", memberKey);
      mkdirSync(memberDir, { recursive: true });
      {
        const graph = parseJson(readFileSync(sciPaperFiles.argument, "utf8"));
        graph.paper.id = memberKey;
        writeFileSync(join(memberDir, "argument.json"), JSON.stringify(graph));
        cpSync(sciPaperFiles.reading, join(memberDir, "reading.json"));
      }
      const LIB = "argument_library";
      const libRead = await c([LIB, "read"], "argument_library read: no link list yet", {
        code: 0,
        status: "ok",
      });
      check(libRead.json?.linkList?.state === "absent", tag("the library has no link list yet"));
      const libAdd = await c(
        [LIB, "add-member", "--work-id", bibWork, "--expected-fingerprint", "null"],
        "argument_library add-member: the Work joins the library",
        { code: 0, status: "ok" }
      );
      let libFingerprint = libAdd.json?.fingerprint;
      check(
        typeof libFingerprint === "string",
        tag("add-member gave the fingerprint of the link list")
      );
      await c(
        [LIB, "write-links", "--links", "[]", "--expected-fingerprint", "0".repeat(64)],
        "argument_library write-links on a stale fingerprint: conflict, nothing written",
        { code: 1, status: "conflict" }
      );
      const libNotes = await c(
        [
          LIB,
          "write-notes",
          "--notes",
          JSON.stringify([
            { paper: memberKey, card: "e-main", note: "Synthetic note of the e2e run." },
          ]),
          "--expected-fingerprint",
          libFingerprint,
        ],
        "argument_library write-notes",
        { code: 0, status: "ok" }
      );
      libFingerprint = libNotes.json?.fingerprint ?? libFingerprint;
      const libLinks = await c(
        [LIB, "write-links", "--links", "[]", "--expected-fingerprint", libFingerprint],
        "argument_library write-links",
        { code: 0, status: ["ok", "noop"] }
      );
      libFingerprint = libLinks.json?.fingerprint ?? libFingerprint;
      const libRebuild = await c(
        [LIB, "rebuild"],
        "argument_library rebuild: library.json is written by the script",
        {
          code: 0,
          status: "ok",
        }
      );
      check(
        libRebuild.json?.included?.[0] === memberKey,
        tag("the rebuild merged the member"),
        JSON.stringify(libRebuild.json?.included)
      );
      const libAfter = await c([LIB, "read"], "argument_library read after the rebuild", {
        code: 0,
        status: "ok",
      });
      check(
        libAfter.json?.library?.state === "current" && libAfter.json?.stats?.inLibrary === 1,
        tag("library.json is current and holds the member"),
        JSON.stringify(libAfter.json?.library)
      );
      const libCard = await c(
        [LIB, "card", "--id", `${memberKey}:e-main`],
        "argument_library card",
        {
          code: 0,
          status: "ok",
        }
      );
      check(
        /# .*:e-main/.test(libCard.json?.text ?? ""),
        tag("the card is printed by the script"),
        String(libCard.json?.text).slice(0, 60)
      );
      await c([LIB, "uses", "--id", `${memberKey}:e-main`], "argument_library uses", {
        code: 0,
        status: "ok",
      });
      await c(
        [LIB, "references", "--id", memberKey],
        "argument_library references: counted, none yet",
        {
          code: 0,
          status: "ok",
        }
      );
      await c(
        [LIB, "card", "--id", `${memberKey}:nothing`],
        "argument_library card of a card that is not there",
        {
          code: 1,
          status: "not_found",
        }
      );
      const REMOVE = [
        LIB,
        "remove-member",
        "--key",
        memberKey,
        "--expected-fingerprint",
        libFingerprint,
      ];
      if (!running) {
        await c(
          REMOVE,
          "argument_library remove-member without a workbench: workbench_required",
          wbRequired
        );
        check(
          existsSync(join(dataDir, "argument-library", "links.json")) &&
            parseJson(readFileSync(join(dataDir, "argument-library", "links.json"), "utf8"))?.papers
              ?.length === 1,
          tag("nothing was removed from the link list")
        );
      } else {
        let libPending = start(REMOVE, { dataDir });
        let libCard2 = await wb.waitCard();
        check(
          libCard2.card?.action === "argument_library_remove_member" &&
            libCard2.card?.label === memberKey,
          tag("the removal card names the member"),
          JSON.stringify(libCard2.card).slice(0, 120)
        );
        await wb.decide(libCard2.id, "deny");
        let lr = await libPending.done;
        lr.json = parseJson(lr.stdout);
        mark(mode, REMOVE, lr);
        expect(tag("argument_library remove-member denied: exit 3"), lr, {
          code: 3,
          status: "denied",
        });
        libPending = start(REMOVE, { dataDir });
        libCard2 = await wb.waitCard();
        await wb.decide(libCard2.id, "approve");
        lr = await libPending.done;
        lr.json = parseJson(lr.stdout);
        mark(mode, REMOVE, lr);
        expect(tag("argument_library remove-member approved: exit 0"), lr, {
          code: 0,
          status: "ok",
        });
        check(
          parseJson(readFileSync(join(dataDir, "argument-library", "links.json"), "utf8"))?.papers
            ?.length === 0,
          tag("the approved removal took the member out of the link list")
        );
      }
      // the argument commands below start from a Work with no argument file: take the member's folder away again
      rmSync(memberDir, { recursive: true, force: true });

      // argument graph on the new Work (no file: no card), then the Work with a graph (cards)
      const ag = await c(
        ["argument", "read", "--work-id", bibWork],
        "argument read (no argument file: fingerprint none)",
        { code: 0, status: "ok" }
      );
      check(
        ag.json?.fingerprint === "none",
        tag("the Work has no argument file yet"),
        String(ag.json?.fingerprint)
      );
      let bibFp = ag.json?.fingerprint ?? "none";
      const step = async (what, argv) => {
        const r = await c(argv, what, { code: 0, status: "ok" });
        bibFp = r.json?.fingerprint ?? bibFp;
        return r;
      };
      await step("argument replace (a Work with no graph is written at once, no card)", [
        "argument",
        "replace",
        "--json",
        jsonFile(`${mode}-c0.json`, {
          workId: bibWork,
          expectedFingerprint: null,
          graph: {
            arguments: [cardOf("r-a"), cardOf("e-top")],
            edges: [{ from: "r-a", to: "e-top", role: "grounds" }],
          },
        }),
      ]);
      await step("argument create (b)", [
        "argument",
        "create",
        "--json",
        jsonFile(`${mode}-c2.json`, {
          workId: bibWork,
          expectedFingerprint: bibFp,
          id: "r-b",
          argument: draft("B"),
        }),
      ]);
      await step("argument add-edge", [
        "argument",
        "add-edge",
        "--work-id",
        bibWork,
        "--expected-fingerprint",
        bibFp,
        "--from",
        "r-b",
        "--to",
        "r-a",
        "--role",
        "grounds",
      ]);
      await step("argument update", [
        "argument",
        "update",
        "--json",
        jsonFile(`${mode}-u.json`, {
          workId: bibWork,
          expectedFingerprint: bibFp,
          id: "r-a",
          patch: { claim: "claim of A, changed" },
        }),
      ]);
      await step("argument remove-edge", [
        "argument",
        "remove-edge",
        "--work-id",
        bibWork,
        "--expected-fingerprint",
        bibFp,
        "--from",
        "r-b",
        "--to",
        "r-a",
        "--role",
        "grounds",
      ]);
      const del = await step("argument delete (b)", [
        "argument",
        "delete",
        "--work-id",
        bibWork,
        "--expected-fingerprint",
        bibFp,
        "--id",
        "r-b",
      ]);
      if (running)
        await step("argument undo-delete (the workbench remembers the delete)", [
          "argument",
          "undo-delete",
          "--work-id",
          bibWork,
          "--expected-fingerprint",
          String(del.json?.fingerprint),
          "--id",
          "r-b",
        ]);
      else
        await c(
          [
            "argument",
            "undo-delete",
            "--work-id",
            bibWork,
            "--expected-fingerprint",
            String(del.json?.fingerprint),
            "--id",
            "r-b",
          ],
          "argument undo-delete has no memory in a one-shot process: not_found",
          { code: 1, status: "not_found" }
        );
      await c(["argument", "read", "--work-id", bibWork], "argument read (after the edits)", {
        code: 0,
        status: "ok",
      });
      // reading.json (Audit Notes), the check and the old-format graph
      const readingRead = await c(
        ["argument", "read-reading", "--work-id", bibWork],
        "argument read-reading (no reading.json: fingerprint none)",
        { code: 0, status: "ok" }
      );
      await c(
        [
          "argument",
          "write-reading",
          "--json",
          jsonFile(`${mode}-reading.json`, {
            workId: bibWork,
            expectedFingerprint:
              readingRead.json?.fingerprint === "none" ? null : readingRead.json?.fingerprint,
            reading: { paper: { title: "An e2e paper" } },
          }),
        ],
        "argument write-reading",
        { code: 0, status: "ok" }
      );
      const checked = await c(
        ["argument", "check", "--work-id", bibWork],
        "argument check runs the bundled library check",
        { code: 0, status: "ok" }
      );
      // the one thing the check may find: in the running workbench the delete was undone, which put back a card nothing uses
      const errors = (checked.json?.findings ?? []).filter((f) => f.severity === "error");
      check(
        Array.isArray(checked.json?.findings) &&
          errors.every((f) => running && f.cards?.length === 1 && f.cards[0] === "r-b"),
        tag(
          "the check of the written folder finds no error (but the card the undo put back, which nothing uses)"
        ),
        JSON.stringify(errors).slice(0, 300)
      );
      await c(["argument", "read-legacy", "--work-id", WORK], "argument read-legacy (read only)", {
        code: 0,
        status: "ok",
      });
      // the sample Work has no graph in the shared schema yet: a first one is written without a card
      const seeded = await c(
        [
          "argument",
          "replace",
          "--json",
          jsonFile(`${mode}-seed.json`, {
            workId: WORK,
            expectedFingerprint: null,
            graph: {
              arguments: [cardOf("r-s1"), cardOf("r-s2"), cardOf("e-sample")],
              edges: [
                { from: "r-s1", to: "r-s2", role: "grounds" },
                { from: "r-s2", to: "e-sample", role: "grounds" },
              ],
            },
          }),
        ],
        "argument replace on the sample Work (no graph yet: no card)",
        { code: 0, status: "ok" }
      );
      const wholeFp = seeded.json?.fingerprint;
      check(
        typeof wholeFp === "string" && wholeFp.length === 64,
        tag("the sample Work has an argument graph to replace"),
        String(wholeFp)
      );
      const newGraph = (id) => ({ arguments: [cardOf(`e-${id}`)], edges: [] });
      const replaceParams = (expectedFingerprint, id) =>
        jsonFile(`${mode}-r-${id}.json`, {
          workId: WORK,
          expectedFingerprint,
          graph: newGraph(id),
        });
      const sampleFp = async () =>
        (await cli(["argument", "read", "--work-id", WORK], { dataDir })).json?.fingerprint;

      // cards: delete-doc, attach-arxiv (refresh), argument replace / clear
      if (!running) {
        const before = await sampleFp();
        await c(
          ["library", "delete-doc", "--doc-id", PDF2],
          "library delete-doc without a workbench: workbench_required",
          wbRequired
        );
        check(
          existsSync(join(dataDir, "output", PDF2)),
          tag("delete-doc without a workbench deleted nothing")
        );
        await c(
          ["library", "attach-arxiv", "--ref-id", WORK],
          "library attach-arxiv refreshing an arXiv Doc without a workbench: workbench_required",
          wbRequired
        );
        await c(
          ["argument", "replace", "--json", replaceParams(wholeFp, "z")],
          "argument replace of a graph with arguments without a workbench: workbench_required",
          wbRequired
        );
        await c(
          ["argument", "clear", "--work-id", WORK, "--expected-fingerprint", wholeFp],
          "argument clear of a graph with arguments without a workbench: workbench_required",
          wbRequired
        );
        check((await sampleFp()) === before, tag("nothing was written to the sample Work's graph"));
        // proposal judge / decide / go without a workbench: refused, the record is not touched
        {
          const before = propW.bytes();
          for (const [argv, what] of [
            [propW.judge, "proposal judge"],
            [propW.decide, "proposal decide"],
            [propW.go, "proposal go"],
          ])
            await c(argv, `${what} without a workbench: workbench_required`, wbRequired);
          check(
            propW.bytes() === before,
            tag("the record's bytes are unchanged after the three refusals")
          );
        }
        for (const [argv, what] of [
          [["open", "doc", "--doc-id", DOC, "--anchor", "sec-2"], "open doc"],
          [["open", "work", "--ref-id", WORK], "open work"],
          [["open", "argument-graph", "--work-id", WORK], "open argument-graph"],
        ])
          await c(
            argv,
            `${what} without a workbench: workbench_required, nothing started`,
            wbRequired
          );
        check(
          !existsSync(join(dataDir, "workbench.json")),
          tag("no workbench was started by the open commands")
        );
        return;
      }

      // -- running: the cards, every outcome --
      const DELETE = ["library", "delete-doc", "--doc-id", PDF2];
      let pending = start(DELETE, { dataDir });
      let card = await wb.waitCard();
      check(
        /library delete-doc/.test(card.client?.commandLine ?? ""),
        tag("the card shows the waiting command line"),
        card.client?.commandLine
      );
      check(
        (await wb.decideNoOrigin(card.id)).status === 403,
        tag("a decision without an Origin header is refused (403)")
      );
      await sleep(300);
      check(
        existsSync(join(dataDir, "output", PDF2)),
        tag("the waiting delete-doc has deleted nothing")
      );
      await wb.decide(card.id, "deny");
      let r = await pending.done;
      r.json = parseJson(r.stdout);
      mark(mode, DELETE, r);
      expect(tag("delete-doc denied on the card: exit 3, denied"), r, {
        code: 3,
        status: "denied",
      });
      check(existsSync(join(dataDir, "output", PDF2)), tag("a denied delete-doc deleted nothing"));

      pending = start(DELETE, { dataDir });
      card = await wb.waitCard();
      pending.child.kill("SIGINT");
      r = await pending.done;
      r.json = parseJson(r.stdout);
      mark(mode, DELETE, r);
      expect(tag("delete-doc interrupted by Ctrl-C: exit 130"), r, {
        code: 130,
        stderr: /interrupted/,
      });
      card = await wb.waitCard("withdrawn");
      check(
        (await wb.decide(card.id, "approve")).status === 409,
        tag("the withdrawn card can no longer be approved (409)")
      );
      await wb.api(`/api/external-requests/${card.id}/dismiss`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: wb.base },
        body: "{}",
      });
      check(
        existsSync(join(dataDir, "output", PDF2)),
        tag("a Ctrl-C'd delete-doc deleted nothing")
      );

      pending = start(DELETE, { dataDir });
      card = await wb.waitCard();
      check(
        (await wb.decide(card.id, "approve")).status === 200,
        tag("the card was approved over the page interface")
      );
      r = await pending.done;
      r.json = parseJson(r.stdout);
      mark(mode, DELETE, r);
      expect(tag("delete-doc approved: exit 0, ok"), r, { code: 0, status: "ok" });
      check(
        !existsSync(join(dataDir, "output", PDF2)),
        tag("the approved delete-doc removed the Doc")
      );

      // attach-arxiv refreshing the sample's arXiv Doc: a card (deny); the blocked network is not reached
      const REFRESH = ["library", "attach-arxiv", "--ref-id", WORK];
      pending = start(REFRESH, { dataDir });
      card = await wb.waitCard();
      await wb.decide(card.id, "deny");
      r = await pending.done;
      r.json = parseJson(r.stdout);
      mark(mode, REFRESH, r);
      expect(tag("attach-arxiv refreshing an arXiv Doc: card denied, exit 3"), r, {
        code: 3,
        status: "denied",
      });

      // argument replace / clear
      const REPLACE = (id, expectedFingerprint) => [
        "argument",
        "replace",
        "--json",
        replaceParams(expectedFingerprint, id),
      ];
      pending = start(REPLACE("z", wholeFp), { dataDir });
      card = await wb.waitCard();
      await wb.decide(card.id, "deny");
      r = await pending.done;
      r.json = parseJson(r.stdout);
      mark(mode, REPLACE("z", 0), r);
      expect(tag("argument replace denied: exit 3"), r, { code: 3, status: "denied" });
      pending = start(REPLACE("z2", wholeFp), { dataDir });
      card = await wb.waitCard();
      await wb.decide(card.id, "approve");
      r = await pending.done;
      r.json = parseJson(r.stdout);
      mark(mode, REPLACE("z2", 0), r);
      expect(tag("argument replace approved: exit 0"), r, { code: 0, status: "ok" });
      const afterReplace = (await cli(["argument", "read", "--work-id", WORK], { dataDir })).json;
      check(
        afterReplace?.arguments?.length === 1 && afterReplace.arguments[0].id === "e-z2",
        tag("the approved replace wrote the new graph"),
        JSON.stringify(afterReplace?.arguments?.map((a) => a.id))
      );
      const CLEAR = [
        "argument",
        "clear",
        "--work-id",
        WORK,
        "--expected-fingerprint",
        String(afterReplace?.fingerprint),
      ];
      pending = start(CLEAR, { dataDir });
      card = await wb.waitCard();
      await wb.decide(card.id, "deny");
      r = await pending.done;
      r.json = parseJson(r.stdout);
      mark(mode, CLEAR, r);
      expect(tag("argument clear denied: exit 3"), r, { code: 3, status: "denied" });
      pending = start(CLEAR, { dataDir });
      card = await wb.waitCard();
      await wb.decide(card.id, "approve");
      r = await pending.done;
      r.json = parseJson(r.stdout);
      mark(mode, CLEAR, r);
      expect(tag("argument clear approved: exit 0"), r, { code: 0, status: "ok" });
      check(
        (await cli(["argument", "read", "--work-id", WORK], { dataDir })).json?.fingerprint ===
          "none",
        tag("the approved clear removed the argument file")
      );

      // proposal judge / decide / go: each waits on a card showing the lines; approved: exit 0, the lines are in the record and
      // the bundled check passes; denied: exit 3, zero writes
      {
        const checkRecord = async (what) =>
          (
            await cli(
              [
                "sci",
                "run-script",
                "--script",
                "progress",
                "--command",
                "check",
                "--args",
                JSON.stringify([`proposals/${propW.name}/round-1.progress.md`]),
              ],
              { dataDir }
            )
          ).json?.status === "ok"
            ? check(true, tag(what))
            : check(false, tag(what), "progress check did not pass");
        for (const [argv, what, expected] of [
          [propW.judge, "proposal judge", /^### C1 · not done$/m],
          [
            propW.decide,
            "proposal decide",
            /^- .*keep the shift — user, \d{4}-\d{2}-\d{2}: "Keep it\."$/m,
          ],
          [propW.go, "proposal go", /^- go — user, \d{4}-\d{2}-\d{2}: "Go ahead\."$/m],
        ]) {
          const before = propW.bytes();
          pending = start(argv, { dataDir });
          card = await wb.waitCard();
          await wb.decide(card.id, "deny");
          r = await pending.done;
          r.json = parseJson(r.stdout);
          mark(mode, argv, r);
          expect(tag(`${what} denied on the card: exit 3, denied`), r, {
            code: 3,
            status: "denied",
          });
          check(propW.bytes() === before, tag(`a denied ${what} wrote nothing`));
          pending = start(argv, { dataDir });
          card = await wb.waitCard();
          check(
            propW.bytes() === before,
            tag(`the waiting ${what} has written nothing before the click`)
          );
          await wb.decide(card.id, "approve");
          r = await pending.done;
          r.json = parseJson(r.stdout);
          mark(mode, argv, r);
          expect(tag(`${what} approved: exit 0, written`), r, { code: 0, status: "written" });
          check(
            expected.test(propW.bytes()),
            tag(`the approved ${what} wrote the line the card showed`)
          );
          await checkRecord(`the bundled progress check passes after ${what}`);
        }
      }

      // navigation: no window, then a scripted page
      for (const [argv, what] of [
        [["open", "doc", "--doc-id", DOC], "open doc"],
        [["open", "work", "--ref-id", WORK], "open work"],
        [["open", "argument-graph", "--work-id", WORK], "open argument-graph"],
      ])
        await c(argv, `${what} with a workbench but no page: no_window`, {
          code: 1,
          status: "no_window",
        });
      const page = await openPage(wb.port, "e2e-window-1");
      await c(
        ["open", "doc", "--doc-id", DOC, "--anchor", "sec-2"],
        "open doc reaches the most recently active window",
        { code: 0, status: "ok" }
      );
      await c(["open", "work", "--ref-id", WORK], "open work reaches the window", {
        code: 0,
        status: "ok",
      });
      await c(
        ["open", "argument-graph", "--work-id", WORK],
        "open argument-graph reaches the window",
        { code: 0, status: "ok" }
      );
      check(
        page.targets.map((t) => t.op).join(",") ===
          "workspace.open_doc,library.open_work,argument.open",
        tag("the page received the three navigation targets in order"),
        JSON.stringify(page.targets.map((t) => t.op))
      );
      await c(
        ["open", "work", "--ref-id", "no-such-work"],
        "open work of a Work that is not in the Library: not_found",
        { code: 1, status: "not_found" }
      );
      page.close();

      // the workbench exits under a waiting command: exit 4. Done last, it ends the workbench.
      const LAST = ["library", "delete-doc", "--doc-id", PDF];
      pending = start(LAST, { dataDir });
      await wb.waitCard();
      await wb.stop();
      wb = null;
      r = await timed(pending, 30000, "delete-doc waiting while the workbench exits");
      r.json = parseJson(r.stdout);
      mark(mode, LAST, r);
      expect(tag("delete-doc while the workbench exits: exit 4, interrupted"), r, {
        code: 4,
        stderr: /interrupted/,
      });
      check(
        existsSync(join(dataDir, "output", PDF)),
        tag("nothing was deleted when the workbench went away")
      );
      check(
        !existsSync(join(dataDir, "workbench.json")),
        tag("the exited workbench revoked its instance record")
      );
      ctxOf.running = { PDF };
    }

    const legacyTrack = async () => {
      log("== cli e2e: the 16 pre-catalog commands and agent-plugin ==");
      await legacyScenario();
    };
    const guidesTrack = async () => {
      log("== cli e2e: every command in the bundled operation guides, run for real ==");
      await runGuides();
    };
    const stoppedTrack = async () => {
      log("== cli e2e: catalog commands, no workbench running ==");
      await catalogScenario("stopped", dataStopped);
    };
    const runningTrack = async () => {
      log("== cli e2e: catalog commands, workbench running ==");
      wb = await startWorkbench(dataRunning);
      check(true, "a workbench is running for the second data directory", `port ${wb.port}`);
      try {
        await catalogScenario("running", dataRunning);
      } finally {
        if (wb) await wb.stop();
      }
    };
    const finished = await Promise.all(
      [stoppedTrack, runningTrack, legacyTrack, guidesTrack].map(track)
    );
    for (const lines of finished) flush(lines);

    // every catalog command ran on both paths; one that takes a Work or a Paper (`--work-id` / `--paper`) ran for each of the two
    for (const op of OPERATION_CATALOG) {
      const path = operationCliPath(op).join(" ");
      const params = new Set(operationOptions(op).map((option) => option.param));
      // a Paper-only command (`shape`, `judgements`) has no Work to run on
      const targets = params.has("paper")
        ? params.has("workId")
          ? ["work", "paper"]
          : ["paper"]
        : [];
      for (const mode of ["stopped", "running"]) {
        const how = `with the workbench ${mode === "running" ? "running" : "not running"}`;
        check(covered.has(`${mode}|${path}`), `coverage: \`${path}\` ran ${how}`);
        for (const target of targets)
          check(
            covered.has(`${mode}|${path}|${target}`),
            `coverage: \`${path}\` ran on a ${target === "paper" ? "Paper (--paper)" : "Work (--work-id)"} ${how}`
          );
      }
    }

    // ---- evidence ----
    const attempts = readFileSync(netLog, "utf8").split("\n").filter(Boolean);
    const hosts = [...new Set(attempts)].sort();
    log(
      `network: ${attempts.length} request(s) to non-loopback hosts were refused by the block (${hosts.join(", ") || "none"}); none left the machine`
    );
    table.sort();
    writeFileSync(join(root, "cli-e2e-table.txt"), `${table.join("\n")}\n`);
    if (o.evidenceDir)
      writeFileSync(join(o.evidenceDir, "cli-e2e-commands.txt"), `${table.join("\n")}\n`);
    return { table, networkAttempts: attempts.length, hosts };

    async function legacyScenario() {
      // ---- the commands that exist since before the catalog (+ agent-plugin) ----
      const L = async (argv, what, spec, opts = {}) => {
        const r = await cli(argv, { dataDir: dataLegacy, ...opts });
        mark("legacy", argv, r);
        expect(`[legacy] ${what}`, r, spec);
        return r;
      };
      const textOf = (r) => r.stdout;
      if (o.texPath) {
        const ing = await L(
          ["ingest", texDir],
          "ingest a local LaTeX source (TeX Live)",
          { code: 0 },
          { env: baseEnv(o.texPath), timeout: 240000 }
        );
        const m = /doc[: ]+([\w.-]+)/i.exec(textOf(ing));
        check(
          existsSync(join(dataLegacy, "output")) &&
            readdirSync(join(dataLegacy, "output")).length >= 2,
          "[legacy] the ingest wrote its Doc under output/",
          String(m?.[1])
        );
        await L(
          ["ingest", "--figure-dpi", "300", "--no-assets", texDir],
          "ingest --figure-dpi 300 is accepted and ignored",
          { code: 0 },
          { env: baseEnv(o.texPath), timeout: 240000 }
        );
      } else {
        log("SKIP  [legacy] ingest: latexmk is not on PATH (TeX Live is a prerequisite of ingest)");
        mark("legacy", ["ingest"], { code: "-", json: { status: "skipped (no TeX Live)" } });
        covered.set("legacy|ingest", 1);
      }
      await L(["library", "build", "--offline"], "library build --offline", { code: 0 });
      const acq = await L(
        ["acquire", bibFile, "--offline", "--dry-run"],
        "acquire --offline --dry-run prints the plan",
        { code: 0 }
      );
      check(/acquisition plan/.test(acq.stdout), "[legacy] acquire printed the acquisition plan");
      const search = await L(["search"], "search lists the Works as JSON lines", { code: 0 });
      check(
        search.stdout
          .trim()
          .split("\n")
          .every((l) => parseJson(l)?.id),
        "[legacy] every search line is a JSON object with an id"
      );
      const listed = await L(["list"], "list", { code: 0 });
      check(/library: works=\d+/.test(listed.stdout), "[legacy] list prints the overview");
      const rdm = await L(["read", DOC, "--section", "sec-2"], "read --section", { code: 0 });
      check(rdm.stdout.length > 100, "[legacy] read printed markdown");
      const mani = await L(["read", DOC, "--manifest", "refs"], "read --manifest refs", {
        code: 0,
      });
      check(
        mani.stdout.split("\n").some((l) => parseJson(l)?.kind === "figure"),
        "[legacy] the refs manifest lists the figures"
      );
      await L(["read", DOC, "--manifest", "bib"], "read --manifest bib", { code: 0 });
      await L(["show", DOC, "fig-1"], "show a float", { code: 0 });
      const refOut = await L(["ref", DOC, "ref-1"], "ref shows a bibliography entry", { code: 0 });
      check(
        parseJson(refOut.stdout)?.id === "ref-1" || /ref-1/.test(refOut.stdout),
        "[legacy] ref printed the entry ref-1"
      );
      await L(["annot", DOC], "annot lists the annotations", { code: 0 });
      await L(["note", WORK, "an e2e note"], "note sets the note", { code: 0 });
      const noteBack = await L(["note", WORK], "note without text prints it", { code: 0 });
      check(
        noteBack.json?.note === "an e2e note" || /an e2e note/.test(noteBack.stdout),
        "[legacy] the note reads back"
      );
      await L(["label", WORK, "--star", "true", "--tags", "e2e,synthetic"], "label", { code: 0 });
      // `argument get` and `argument put` are retired: nothing is read or written, one line on stderr points at the new command
      const g = await L(["argument", "get", WORK], "argument get (retired: one line, exit 1)", {
        code: 1,
        stderr:
          /^error: "argument get" is retired and no longer reads any graph; use "argelanderspace argument read" instead\n$/,
      });
      check(g.stdout === "", "[legacy] argument get printed nothing on stdout");
      const gFile = join(files, "legacy-graph.json");
      writeFileSync(gFile, "{}");
      const p = await L(
        ["argument", "put", WORK, gFile, "--rev", "1", "--replace"],
        "argument put (retired: one line, exit 1)",
        {
          code: 1,
          stderr:
            /^error: "argument put" is retired and no longer writes any graph; use "argelanderspace argument replace" instead\n$/,
        }
      );
      check(p.stdout === "", "[legacy] argument put printed nothing on stdout");
      const att = await L(
        ["library", "attach-local-pdf", "--ref-id", WORK_PDF, "--path", pdfs[2]],
        "library attach-local-pdf (for pdf-path)",
        { code: 0 }
      );
      const pp = await L(["pdf-path", att.json?.docId], "pdf-path prints the original file", {
        code: 0,
      });
      check(
        pp.stdout.trim().endsWith("original.pdf") && existsSync(pp.stdout.trim()),
        "[legacy] pdf-path names an existing original.pdf"
      );
      const ap = await cli(["agent-plugin"], {});
      mark("legacy", ["agent-plugin"], ap);
      expect("[legacy] agent-plugin prints the plugin path and the two Claude Code commands", ap, {
        code: 0,
      });
      check(
        /\/plugin marketplace add .+\n/.test(ap.stdout) &&
          // the earlier lines end at the install command; the one sentence ticket 16 added ends the output
          ap.stdout.endsWith(
            `/plugin install argelanderspace@argelanderspace-local\n\nThe research skills are not in this plugin; install them from https://github.com/HerculeWu/sci-skills with /plugin marketplace add HerculeWu/sci-skills and /plugin install sci-skills@sci-skills.\n`
          ),
        "[legacy] agent-plugin names both commands"
      );

      // serve and tutorial: long running, started on port 0, stopped by SIGTERM
      const longRun = async (argv, what, listen, opts = {}) => {
        const run = start(argv, opts);
        let up = false;
        for (let i = 0; i < 300 && !up; i++) {
          if (run.child.exitCode !== null) break;
          up = listen.test(run.out());
          if (!up) await sleep(100);
        }
        run.child.kill("SIGTERM");
        const r = await Promise.race([run.done, sleep(20000).then(() => null)]);
        if (!r) run.child.kill("SIGKILL");
        mark("legacy", argv, { code: r?.code ?? "-", json: null });
        check(
          up && r?.code === 0,
          `[legacy] ${what}`,
          up ? `exit ${r?.code}` : `never listened: ${run.out().slice(0, 300)}`
        );
      };
      await longRun(
        ["serve", "--port", "0"],
        "serve boots on port 0 and shuts down on SIGTERM",
        /listening on http:\/\/127\.0\.0\.1:\d+/,
        { dataDir: dataLegacy }
      );
      covered.set("legacy|serve", 1);
      const tutorialDir = join(root, "tutorial-folder");
      await longRun(
        ["tutorial", "--dir", tutorialDir, "--port", "0"],
        "tutorial sets up its folder, serves it and prints the address",
        /http:\/\/(127\.0\.0\.1|localhost):\d+/,
        {}
      );
      check(
        existsSync(join(tutorialDir, "literatures")),
        "[legacy] tutorial copied the sample into --dir"
      );
      covered.set("legacy|tutorial", 1);
      for (const name of [
        "ingest",
        "library build",
        "acquire",
        "serve",
        "tutorial",
        "search",
        "read",
        "show",
        "ref",
        "note",
        "label",
        "list",
        "annot",
        "argument get",
        "argument put",
        "pdf-path",
      ]) {
        const key = ["library build", "argument get", "argument put"].includes(name)
          ? name.split(" ")[0]
          : name;
        check(
          [...covered.keys()].some(
            (k) =>
              k.startsWith("legacy|") &&
              (k === `legacy|${name}` || k === `legacy|${key}` || k.startsWith(`legacy|${name}`))
          ),
          `coverage: pre-catalog command \`${name}\` ran`
        );
      }
    }

    async function runGuides() {
      const data = dataGuides;
      // fixture facts of the guides' own data copy
      const pdfDoc = (
        await cli(["library", "attach-local-pdf", "--ref-id", WORK_PDF, "--path", pdfs[0]], {
          dataDir: data,
        })
      ).json?.docId;
      const pdfSha = (await cli(["reader", "read", "--doc-id", pdfDoc], { dataDir: data })).json
        ?.reading?.sha256;
      const fig = (
        await cli(["reader", "read", "--doc-id", DOC], { dataDir: data })
      ).json?.reading?.entries?.find((e) => e.kind === "figure" && e.asset)?.asset;
      const refKey = "ref-1"; // a bibliography entry of the sample Doc (`read --manifest bib` lists ref-1 .. ref-100)
      // live state, read again before each command that depends on it (an earlier guide command may have changed it)
      const state = async (parts) => {
        const [rd, prd, ag] = await Promise.all([
          parts.includes("tex")
            ? cli(["reader", "read", "--doc-id", DOC], { dataDir: data })
            : null,
          parts.includes("pdf")
            ? cli(["reader", "read", "--doc-id", pdfDoc], { dataDir: data })
            : null,
          parts.includes("graph")
            ? cli(["argument", "read", "--work-id", WORK], { dataDir: data })
            : null,
        ]);
        return {
          fp: rd?.json?.reading?.epoch?.fingerprint,
          rev: rd?.json?.reading?.epoch?.annotationsRev ?? 0,
          prev: prd?.json?.reading?.annotationsRev ?? 0,
          fingerprint: ag?.json?.fingerprint ?? "none",
          ids: (ag?.json?.arguments ?? []).map((a) => a.id),
          graph: ag?.json,
        };
      };
      // an annotation to update or delete: made fresh, since an earlier guide command may have deleted it
      const freshAnnotation = async (pdf) => {
        const s = await state([pdf ? "pdf" : "tex"]);
        const create = pdf
          ? [
              "annotation",
              "create-pdf",
              "--doc-id",
              pdfDoc,
              "--sha256",
              pdfSha,
              "--rev",
              String(s.prev),
              "--kind",
              "page_comment",
              "--page-index",
              "0",
              "--body",
              "e2e guide fixture",
            ]
          : [
              "annotation",
              "create",
              "--doc-id",
              DOC,
              "--fingerprint",
              s.fp,
              "--rev",
              String(s.rev),
              "--target",
              '{"type":"document"}',
              "--body",
              "e2e guide fixture",
            ];
        const r = await cli(create, { dataDir: data });
        return { id: r.json?.annotation?.id, updatedAt: r.json?.annotation?.updated_at };
      };
      // two card ids to point at, in a graph that has its one main End (the shared schema wants it)
      const withArguments = async () => {
        let s = await state(["graph"]);
        if (s.fingerprint === "none")
          await cli(
            [
              "argument",
              "replace",
              "--json",
              jsonFile("guide-fixture.json", {
                workId: WORK,
                expectedFingerprint: null,
                graph: {
                  arguments: [cardOf("r-g1"), cardOf("r-g2"), cardOf("e-guide")],
                  edges: [{ from: "r-g2", to: "e-guide", role: "grounds" }],
                },
              }),
            ],
            { dataDir: data }
          );
        else
          for (const id of ["r-g1", "r-g2"].filter((x) => !s.ids.includes(x))) {
            await cli(
              [
                "argument",
                "create",
                "--json",
                jsonFile("guide-fixture.json", {
                  workId: WORK,
                  expectedFingerprint: s.fingerprint,
                  id,
                  argument: draft(id),
                }),
              ],
              { dataDir: data }
            );
            s = await state(["graph"]);
          }
        return await state(["graph"]);
      };
      let jsonCount = 0;
      /** The --json file a guide command stands for. */
      const paramsFile = (sub, s) => {
        jsonCount += 1;
        // the `sci` commands: a read-only check of a paper folder that is not there, or a merge of a link list that is not
        // there, so a guide's example is answered by the script without writing anything
        if (sub === "run-script" || sub === "run-script-write")
          return jsonFile(
            `guide-${sub}-${jsonCount}.json`,
            sub === "run-script"
              ? { script: "library", command: "check", args: ["papers/guide"] }
              : {
                  script: "library",
                  command: "merge",
                  args: [
                    join(data, "argument-library", "links-guide.json"),
                    join(data, "argument-library", "library.json"),
                  ],
                }
          );
        const params =
          sub === "create"
            ? {
                workId: WORK,
                expectedFingerprint: s.fingerprint,
                id: `r-json-${jsonCount}`,
                argument: draft("J"),
              }
            : sub === "update"
              ? {
                  workId: WORK,
                  expectedFingerprint: s.fingerprint,
                  id: s.ids[0],
                  patch: { claim: "changed by a guide command" },
                }
              : sub === "write-reading"
                ? {
                    workId: WORK,
                    expectedFingerprint: null,
                    reading: { paper: { title: "A guide fixture" } },
                  }
                : {
                    workId: WORK,
                    expectedFingerprint: s.fingerprint,
                    graph: { arguments: [cardOf("e-q")], edges: [] },
                  };
        return jsonFile(`guide-${sub}-${jsonCount}.json`, params);
      };

      const isPlaceholderToken = (t) => /^<.*>$/.test(t) || /^[A-Z][A-Z0-9_]*$/.test(t);
      const fillArgv = async (argv) => {
        const first = argv[0];
        const sub = CATALOG_GROUPS.has(first) ? (argv[1] ?? "") : "";
        const isPdf = sub === "read-page-image" || sub.endsWith("-pdf");
        const ann =
          first === "annotation" && /^(update|delete)/.test(sub)
            ? await freshAnnotation(sub.endsWith("-pdf"))
            : null;
        const s =
          first === "annotation"
            ? await state([isPdf ? "pdf" : "tex"])
            : first === "argument"
              ? await withArguments()
              : null;
        const byFlag = {
          "--ref-id": WORK,
          "--work-id": WORK,
          "--paper": "e2e-paper", // no such Paper folder: the answer is not_found, which is an answer
          "--doc-id": isPdf ? pdfDoc : DOC,
          "--expected-main-doc-id": DOC,
          "--library-id": "e2e-library",
          "--bibcode": BIBCODE,
          "--query": first === "discovery" ? "abs:tidal" : "tidal",
          "--anchor": "sec-2",
          "--path": sub === "attach-local-pdf" ? pdfs[0] : (fig?.path ?? "x.svg"),
          "--sha256": isPdf ? pdfSha : (fig?.sha256 ?? "0".repeat(64)),
          "--sha": pdfSha,
          "--fingerprint": s?.fp ?? "0".repeat(64),
          "--rev": String(first === "annotation" ? (isPdf ? s.prev : s.rev) : 0),
          "--annotation-id": ann?.id ?? "a_none",
          "--expected-updated-at": ann?.updatedAt ?? "2026-01-01T00:00:00.000Z",
          "--expected-fingerprint": s?.fingerprint ?? "none",
          "--id": s?.ids?.[0] ?? "r-g1",
          "--from": s?.ids?.[0] ?? "r-g1",
          "--to": s?.ids?.[1] ?? "r-g2",
          "--text": "e2e synthetic text",
          "--label": "red",
          "--read": "true",
          "--star": "true",
          "--tags": "e2e,synthetic",
          "--section": "sec-2",
          "--dir": join(root, "guide-tutorial"),
          "--port": "0",
        };
        const byName = {
          docId: first === "pdf-path" ? pdfDoc : DOC,
          doc_id: DOC,
          workId: WORK,
          work_id: WORK,
          WORK_ID: WORK,
          floatId: "fig-1",
          secId: "sec-2",
          refIdOrKey: refKey,
          source: texDir,
          bib: bibFile,
          "the note text": "e2e synthetic note",
          "confirmed text": "e2e synthetic note",
          "doi, arXiv id or title": "tidal",
          "arXiv id, DOI or title word": "tidal",
        };
        const out = [];
        for (let i = 0; i < argv.length; i++) {
          const t = argv[i];
          const flag = argv[i - 1]?.startsWith("--") ? argv[i - 1] : null;
          if (t === "--json" && (i === argv.length - 1 || argv[i + 1].startsWith("--"))) {
            out.push(t, paramsFile(sub, s));
            continue;
          }
          if (t === "$(cat /tmp/batch.bib)") out.push(bibText);
          else if (t === "/tmp/replace.json") out.push(paramsFile("replace", s));
          else if (flag === "--json" && isPlaceholderToken(t)) out.push(paramsFile(sub, s));
          else if (flag === "--args" && isPlaceholderToken(t))
            out.push(
              JSON.stringify(
                sub === "run-script"
                  ? ["papers/guide"]
                  : [
                      join(data, "argument-library", "links-guide.json"),
                      join(data, "argument-library", "library.json"),
                    ]
              )
            );
          else if (first === "argument" && sub === "put" && /^<file\|->$/.test(t)) {
            const f = join(files, "guide-put.json");
            writeFileSync(f, "{}");
            out.push(f);
          } else if (t.startsWith("arXiv:") && t.includes("<")) out.push("arXiv:2607.17040");
          else if (!isPlaceholderToken(t)) out.push(t);
          else if (flag && flag in byFlag) out.push(byFlag[flag]);
          else if (t.replace(/^<|>$/g, "") in byName) out.push(byName[t.replace(/^<|>$/g, "")]);
          else if (/^<(absolute path|up to 200 bibcodes)/.test(t))
            out.push(t.startsWith("<abs") ? pdfs[0] : "2019A&A...621L...2R");
          else if (flag === "--text" || t === "<text>") out.push("e2e synthetic text");
          else if (t === "<ADS query>") out.push("abs:tidal");
          else if (t === "<bibcode>") out.push(BIBCODE);
          else if (t === "<anchor>") out.push("sec-2");
          else
            throw new Error(
              `no fixture value for the guide placeholder ${t} (after ${flag ?? argv[0]})`
            );
        }
        return out;
      };

      // gather and expand the commands
      const skillFiles = [
        "README.md",
        ...readdirSync(o.skillsDir)
          .filter((d) => statSync(join(o.skillsDir, d)).isDirectory())
          .sort()
          .map((d) => `${d}/SKILL.md`),
      ];
      const seen = new Map();
      for (const f of skillFiles) {
        for (const cmd of extractSkillCommands(readFileSync(join(o.skillsDir, f), "utf8"))) {
          const variants = [];
          if (cmd.argv[0] === "<group>") {
            // the README's help lines: every real group, every real command
            if (cmd.argv[1] === "--help")
              for (const g of CATALOG_GROUPS) variants.push([g, "--help"]);
            else for (const p of CATALOG_PATHS) variants.push([...p.split(" "), "--help"]);
          } else {
            // `refs|bib` style choices: one variant per alternative
            let list = [cmd.argv];
            cmd.argv.forEach((tok, i) => {
              if (!tok.startsWith("-") && /^[\w-]+(\|[\w-]+)+$/.test(tok))
                list = list.flatMap((a) =>
                  tok.split("|").map((alt) => a.map((x, j) => (j === i ? alt : x)))
                );
            });
            variants.push(...list);
          }
          for (const v of variants) {
            const key = JSON.stringify(v);
            if (!seen.has(key)) seen.set(key, { argv: v, where: `${f.split("/")[0]}:${cmd.line}` });
          }
        }
      }
      log(
        `guides: ${seen.size} distinct commands from ${skillFiles.length} files (the README and seven guides) to run`
      );
      check(
        seen.size > 100,
        "the guides yield their commands (not an empty extraction)",
        String(seen.size)
      );
      const bare = [];
      for (const { argv, where } of seen.values()) {
        const label = `guides: ${where} \`${argv.join(" ")}\``;
        let filled;
        try {
          filled = await fillArgv(argv);
        } catch (e) {
          check(false, label, String(e.message));
          continue;
        }
        const first = filled[0];
        if (first === "serve" || first === "tutorial") {
          // long running: port 0 whatever the guide wrote (never the default 1859), stopped once it prints its address
          if (!filled.includes("--port")) filled.push("--port", "0");
          const run = start(first === "serve" ? [...filled, "--data-dir", data] : filled);
          let up = false;
          for (let i = 0; i < 300 && !up; i++) {
            if (run.child.exitCode !== null) break;
            up =
              /listening on http:\/\/127\.0\.0\.1:\d+|http:\/\/(127\.0\.0\.1|localhost):\d+/.test(
                run.out()
              );
            if (!up) await sleep(100);
          }
          run.child.kill("SIGTERM");
          const r = await Promise.race([run.done, sleep(20000).then(() => null)]);
          if (!r) run.child.kill("SIGKILL");
          mark("guides", filled, { code: r?.code ?? "-", json: null });
          check(
            up,
            `${label} starts and prints its address`,
            up ? `exit ${r?.code}` : run.out().slice(0, 200)
          );
          continue;
        }
        if (first === "ingest" && !o.texPath) {
          log(`SKIP  ${label}: latexmk is not on PATH`);
          continue;
        }
        const helpOnly =
          filled.includes("--help") ||
          (filled.length === 1 && (first === "library" || CATALOG_GROUPS.has(first)));
        const r = await cli(filled, {
          dataDir: helpOnly || first === "agent-plugin" ? undefined : data,
          env: first === "ingest" ? baseEnv(o.texPath) : baseEnv(),
          timeout: first === "ingest" ? 240000 : 120000,
        });
        mark("guides", filled, r);
        const problems = [];
        if (USAGE_ERROR.test(r.stderr))
          problems.push(`usage error: ${r.stderr.trim().split("\n")[0]}`);
        if (STACK_TRACE.test(r.stderr)) problems.push("stack trace on stderr");
        if (r.stderr.includes("(e2e: killed")) problems.push("timed out");
        if (helpOnly) {
          if (!/Usage:/.test(r.stdout + r.stderr)) problems.push("no usage text");
        } else if (CATALOG_GROUPS.has(first) && r.code === 2 && r.json?.status === "unsupported") {
          // a guide that only names a command (`argument undo-delete`, no options) is answered with what it needs
          if (filled.length === 2) bare.push(filled.join(" "));
          else problems.push(`parameters refused: ${r.json.detail}`);
        } else if (![0, 1].includes(r.code)) problems.push(`exit ${r.code}`);
        const shown = r.json?.status ?? (r.code === 0 ? "ok" : "-");
        check(
          problems.length === 0,
          label,
          problems.length
            ? `${problems.join("; ")} :: ${(r.stdout || r.stderr).replace(/\s+/g, " ").slice(0, 240)}`
            : `exit ${r.code} ${shown}`
        );
      }
      log(
        `guides: ${seen.size} distinct commands run. Bare mentions of a command name (no options), answered with the parameters they need: ${bare.join("; ") || "none"}`
      );
    }
  }
}
