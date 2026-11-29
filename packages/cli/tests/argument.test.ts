/**
 * Argument CLI tests (论证图 ticket 07, sci-skills alignment ticket 05): `pdf-path` and the retired
 * `argument get` / `argument put`, invoked as the *built* CLI (`dist/bin.js`) against a throwaway data dir (the 34-work
 * fixture library; never the repo's `literatures/`). The byte-exact assertions below are the freeze guard of these
 * commands (contracts "论证图", "CLI 论证图命令冻结契约", "与 sci-skills 对齐" 第二款). The `pdf-path` tests are the
 * frozen ones from before the retirement, unchanged; the `get`/`put` golden of the old behaviour was replaced by the
 * golden of the retirement line (a revision of the frozen surface the user approved). The argument operations
 * (`argument read`, ...) are in `argument-operations.test.ts`.
 */

import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const PKG = fileURLToPath(new URL("..", import.meta.url));
const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const BIN = join(PKG, "dist", "bin.js");
const WORK_ID = "arxiv:2603.03522";
const LATEX_DOC_ID = "arxiv-2501.17225";

function childEnv(home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };
  env.XDG_CONFIG_HOME = join(home, "xdg");
  env.PATH = `${env.PATH ?? ""}${delimiter}/home/wwu/miniforge3/envs/astro/bin`;
  return env;
}

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCli(args: string[], env: NodeJS.ProcessEnv, input?: string): RunResult {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    env,
    encoding: "utf8",
    timeout: 60_000,
    maxBuffer: 64 << 20,
    ...(input !== undefined ? { input } : {}),
  });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

function makeDataDir() {
  const root = mkdtempSync(join(tmpdir(), "aspace-cli-argument-"));
  const dataDir = join(root, "data");
  mkdirSync(join(dataDir, "library"), { recursive: true });
  copyFileSync(
    join(PKG, "..", "core", "tests", "fixtures", "library.json"),
    join(dataDir, "library", "library.json")
  );
  return { root, dataDir, env: childEnv(root), file: (name: string) => join(root, name) };
}

/** Every file and directory under `dir`, relative, sorted, with sizes of files (to prove nothing changed). */
function snapshot(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string, rel: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const r = rel === "" ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) {
        out.push(`${r}/`);
        walk(join(d, e.name), r);
      } else {
        out.push(`${r} ${readFileSync(join(d, e.name)).length}`);
      }
    }
  };
  walk(dir, "");
  return out.sort();
}

describe("pdf-path", () => {
  const PDF_ID = "pdf-11111111-1111-4111-8111-111111111111";

  function addPdfDoc(dataDir: string, id: string, opts: { original?: boolean } = {}) {
    const dir = join(dataDir, "output", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, `${id}.json`),
      JSON.stringify({
        version: 1,
        doc_id: id,
        format: "pdf",
        display_name: "paper.pdf",
        original_filename: "paper.pdf",
        acquired_via: "user_pdf_upload",
        acquired_at: "2026-10-12T00:00:00.000Z",
        byte_length: 9,
        sha256: "a".repeat(64),
        page_count: 1,
        pages: [{ width: 612, height: 792, rotation: 0 }],
      })
    );
    if (opts.original !== false) writeFileSync(join(dir, "original.pdf"), "%PDF-1.7\n");
  }

  test("prints the absolute path of the original, read-only, nothing else", () => {
    const f = makeDataDir();
    addPdfDoc(f.dataDir, PDF_ID);
    const before = snapshot(f.root);
    const r = runCli(["pdf-path", PDF_ID, "--data-dir", f.dataDir], f.env);
    expect(r).toEqual({
      status: 0,
      stdout: `${join(realpathSync(f.dataDir), "output", PDF_ID, "original.pdf")}\n`,
      stderr: "",
    });
    expect(snapshot(f.root)).toEqual(before);
  });

  test("a data dir reached through a symlink prints the real path", () => {
    const f = makeDataDir();
    addPdfDoc(f.dataDir, PDF_ID);
    const link = f.file("data-link");
    symlinkSync(f.dataDir, link);
    const r = runCli(["pdf-path", PDF_ID, "--data-dir", link], f.env);
    expect(r).toEqual({
      status: 0,
      stdout: `${join(realpathSync(f.dataDir), "output", PDF_ID, "original.pdf")}\n`,
      stderr: "",
    });
  });

  test("the doc does not have to belong to a work, and its hash is not checked", () => {
    const f = makeDataDir();
    addPdfDoc(f.dataDir, PDF_ID);
    writeFileSync(join(f.dataDir, "output", PDF_ID, "original.pdf"), "different bytes");
    const r = runCli(["pdf-path", PDF_ID, "--data-dir", f.dataDir], f.env);
    expect(r.status).toBe(0);
  });

  test("a LaTeX doc is not a PDF doc", () => {
    const f = makeDataDir();
    const dir = join(f.dataDir, "output", LATEX_DOC_ID);
    mkdirSync(dir, { recursive: true });
    copyFileSync(
      join(REPO_ROOT, "tests", "golden", "tex", `${LATEX_DOC_ID}.json`),
      join(dir, `${LATEX_DOC_ID}.json`)
    );
    addPdfDoc(f.dataDir, PDF_ID);
    const r = runCli(["pdf-path", LATEX_DOC_ID, "--data-dir", f.dataDir], f.env);
    expect(r).toEqual({
      status: 1,
      stdout: "",
      stderr: `error: doc "${LATEX_DOC_ID}" is not a PDF doc\n`,
    });
  });

  test("unknown doc: error with PDF candidates only", () => {
    const f = makeDataDir();
    addPdfDoc(f.dataDir, PDF_ID);
    const dir = join(f.dataDir, "output", LATEX_DOC_ID);
    mkdirSync(dir, { recursive: true });
    copyFileSync(
      join(REPO_ROOT, "tests", "golden", "tex", `${LATEX_DOC_ID}.json`),
      join(dir, `${LATEX_DOC_ID}.json`)
    );
    const r = runCli(["pdf-path", "pdf-1111", "--data-dir", f.dataDir], f.env);
    expect(r).toEqual({
      status: 1,
      stdout: "",
      stderr: `error: unknown PDF doc "pdf-1111" — closest matches: ${PDF_ID}\n`,
    });
    const r2 = runCli(["pdf-path", "nope", "--data-dir", f.dataDir], f.env);
    expect(r2.stderr).toBe(`error: unknown PDF doc "nope" — available: ${PDF_ID}\n`);
  });

  test("no output directory at all, or a path-like id: unknown doc, nothing created", () => {
    const f = makeDataDir();
    const before = snapshot(f.root);
    for (const id of ["nope", "../library", "a/b", ".hidden"]) {
      const r = runCli(["pdf-path", id, "--data-dir", f.dataDir], f.env);
      expect(r.status).toBe(1);
      expect(r.stdout).toBe("");
      expect(r.stderr).toBe(
        `error: unknown PDF doc "${id}" — there are no PDF docs in "${join(f.dataDir, "output")}"\n`
      );
    }
    expect(snapshot(f.root)).toEqual(before);
  });

  test("original missing: its own error", () => {
    const f = makeDataDir();
    addPdfDoc(f.dataDir, PDF_ID, { original: false });
    const r = runCli(["pdf-path", PDF_ID, "--data-dir", f.dataDir], f.env);
    expect(r).toEqual({
      status: 1,
      stdout: "",
      stderr: `error: the original PDF of doc "${PDF_ID}" is missing\n`,
    });
  });

  test("original is a symlink: refused, not followed", () => {
    const f = makeDataDir();
    addPdfDoc(f.dataDir, PDF_ID, { original: false });
    const target = f.file("elsewhere.pdf");
    writeFileSync(target, "%PDF-1.7\n");
    symlinkSync(target, join(f.dataDir, "output", PDF_ID, "original.pdf"));
    const r = runCli(["pdf-path", PDF_ID, "--data-dir", f.dataDir], f.env);
    expect(r).toEqual({
      status: 1,
      stdout: "",
      stderr: `error: the original PDF of doc "${PDF_ID}" is not a regular file\n`,
    });
  });

  test("original.pdf is a directory: not a regular file", () => {
    const f = makeDataDir();
    addPdfDoc(f.dataDir, PDF_ID, { original: false });
    mkdirSync(join(f.dataDir, "output", PDF_ID, "original.pdf"));
    const r = runCli(["pdf-path", PDF_ID, "--data-dir", f.dataDir], f.env);
    expect(r).toEqual({
      status: 1,
      stdout: "",
      stderr: `error: the original PDF of doc "${PDF_ID}" is not a regular file\n`,
    });
  });

  test("an id with a newline cannot forge extra lines", () => {
    const f = makeDataDir();
    addPdfDoc(f.dataDir, PDF_ID);
    const r = runCli(["pdf-path", "a\nerror: x", "--data-dir", f.dataDir], f.env);
    expect(r.stderr).toBe(`error: unknown PDF doc "a\\nerror: x" — available: ${PDF_ID}\n`);
  });

  test("candidates are truncated like note's: 12 and a total", () => {
    const f = makeDataDir();
    for (let i = 0; i < 14; i++) {
      addPdfDoc(f.dataDir, `pdf-00000000-0000-4000-8000-0000000000${String(10 + i)}`);
    }
    const r = runCli(["pdf-path", "nope", "--data-dir", f.dataDir], f.env);
    expect(r.stderr).toMatch(
      /^error: unknown PDF doc "nope" — available: (pdf-[0-9a-f-]+, ){11}pdf-[0-9a-f-]+ … \(14 total\)\n$/
    );
  });

  test.each([
    ["not JSON", "{oops", "its metadata is not valid JSON"],
    ["not an object", "[]", "its metadata is not a JSON object"],
    [
      "wrong shape (no 80-line dump)",
      JSON.stringify({ format: "pdf", doc_id: PDF_ID }),
      "its metadata does not match the PDF doc format",
    ],
    [
      "another doc's metadata",
      JSON.stringify({
        version: 1,
        doc_id: "pdf-other",
        format: "pdf",
        display_name: "p.pdf",
        original_filename: "p.pdf",
        acquired_via: "user_pdf_upload",
        acquired_at: "2026-10-12T00:00:00.000Z",
        byte_length: 9,
        sha256: "a".repeat(64),
        page_count: 1,
        pages: [{ width: 612, height: 792, rotation: 0 }],
      }),
      "its metadata belongs to another doc",
    ],
    [
      "format missing next to a PDF original",
      JSON.stringify({ version: 1, doc_id: PDF_ID }),
      "its metadata is not marked as a PDF doc",
    ],
  ])("damaged metadata (%s): one own line", (_n, text, reason) => {
    const f = makeDataDir();
    addPdfDoc(f.dataDir, PDF_ID);
    writeFileSync(join(f.dataDir, "output", PDF_ID, `${PDF_ID}.json`), text);
    const r = runCli(["pdf-path", PDF_ID, "--data-dir", f.dataDir], f.env);
    expect(r).toEqual({
      status: 1,
      stdout: "",
      stderr: `error: doc "${PDF_ID}": ${reason}\n`,
    });
  });

  test("metadata file gone but the bundle is there", () => {
    const f = makeDataDir();
    addPdfDoc(f.dataDir, PDF_ID);
    rmSync(join(f.dataDir, "output", PDF_ID, `${PDF_ID}.json`));
    const r = runCli(["pdf-path", PDF_ID, "--data-dir", f.dataDir], f.env);
    expect(r).toEqual({
      status: 1,
      stdout: "",
      stderr: `error: doc "${PDF_ID}": its metadata file is missing\n`,
    });
  });

  test("the output directory is a plain file", () => {
    const f = makeDataDir();
    writeFileSync(join(f.dataDir, "output"), "x");
    const r = runCli(["pdf-path", PDF_ID, "--data-dir", f.dataDir], f.env);
    expect(r).toEqual({
      status: 1,
      stdout: "",
      stderr: `error: doc "${PDF_ID}": the output directory is not a plain directory\n`,
    });
  });
});

describe("pdf-path: only a missing path means 'no such doc'", () => {
  const PDF_ID = "pdf-22222222-2222-4222-8222-222222222222";
  function addPdfDoc(dataDir: string, id: string) {
    const dir = join(dataDir, "output", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, `${id}.json`),
      JSON.stringify({
        version: 1,
        doc_id: id,
        format: "pdf",
        display_name: "paper.pdf",
        original_filename: "paper.pdf",
        acquired_via: "user_pdf_upload",
        acquired_at: "2026-10-12T00:00:00.000Z",
        byte_length: 9,
        sha256: "a".repeat(64),
        page_count: 1,
        pages: [{ width: 612, height: 792, rotation: 0 }],
      })
    );
    writeFileSync(join(dir, "original.pdf"), "%PDF-1.7\n");
  }

  test("an empty doc id gets the available list, never 'closest matches'", () => {
    const f = makeDataDir();
    addPdfDoc(f.dataDir, PDF_ID);
    const r = runCli(["pdf-path", "", "--data-dir", f.dataDir], f.env);
    expect(r).toEqual({
      status: 1,
      stdout: "",
      stderr: `error: unknown PDF doc "" — available: ${PDF_ID}\n`,
    });
  });

  test.skipIf(process.getuid?.() === 0)(
    "output/ that cannot be searched or listed: a system error, not 'unknown PDF doc'",
    () => {
      const f = makeDataDir();
      addPdfDoc(f.dataDir, PDF_ID);
      const out = join(f.dataDir, "output");
      chmodSync(out, 0o000);
      try {
        for (const id of [PDF_ID, "nope"]) {
          const r = runCli(["pdf-path", id, "--data-dir", f.dataDir], f.env);
          expect(r).toEqual({
            status: 1,
            stdout: "",
            stderr: `error: the output directory "${out}" could not be read (EACCES)\n`,
          });
        }
      } finally {
        chmodSync(out, 0o755);
      }
    }
  );

  test.skipIf(process.getuid?.() === 0)(
    "output/ that can be searched but not listed: a known doc still resolves, an unknown one is a system error",
    () => {
      const f = makeDataDir();
      addPdfDoc(f.dataDir, PDF_ID);
      const out = join(f.dataDir, "output");
      chmodSync(out, 0o311);
      try {
        const ok = runCli(["pdf-path", PDF_ID, "--data-dir", f.dataDir], f.env);
        expect(ok.status).toBe(0);
        const r = runCli(["pdf-path", "nope", "--data-dir", f.dataDir], f.env);
        expect(r).toEqual({
          status: 1,
          stdout: "",
          stderr: `error: the output directory "${out}" could not be read (EACCES)\n`,
        });
      } finally {
        chmodSync(out, 0o755);
      }
    }
  );

  test.skipIf(process.getuid?.() === 0)(
    "a Doc folder that cannot be searched: a system error naming the doc",
    () => {
      const f = makeDataDir();
      addPdfDoc(f.dataDir, PDF_ID);
      const dir = join(f.dataDir, "output", PDF_ID);
      chmodSync(dir, 0o000);
      try {
        const r = runCli(["pdf-path", PDF_ID, "--data-dir", f.dataDir], f.env);
        expect(r).toEqual({
          status: 1,
          stdout: "",
          stderr: `error: doc "${PDF_ID}": its files could not be read (EACCES)\n`,
        });
      } finally {
        chmodSync(dir, 0o755);
      }
    }
  );

  test("the output directory is a symlink to a directory: not a plain directory", () => {
    const f = makeDataDir();
    const real = f.file("real-output");
    mkdirSync(real);
    symlinkSync(real, join(f.dataDir, "output"));
    const r = runCli(["pdf-path", PDF_ID, "--data-dir", f.dataDir], f.env);
    expect(r).toEqual({
      status: 1,
      stdout: "",
      stderr: `error: doc "${PDF_ID}": the output directory is not a plain directory\n`,
    });
  });
});

describe("usage errors (not frozen: exit 1, stderr is commander's help/usage text)", () => {
  test.each([
    ["bare argument", ["argument"]],
    ["unknown subcommand", ["argument", "frobnicate"]],
    ["pdf-path without its argument", ["pdf-path"]],
    ["pdf-path with too many arguments", ["pdf-path", "pdf-x", "extra"]],
    ["pdf-path with an unknown option", ["pdf-path", "pdf-x", "--bogus"]],
  ])("%s: exit 1, nothing on stdout", (_n, args) => {
    const f = makeDataDir();
    const r = runCli([...args, "--data-dir", f.dataDir], f.env);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr.length).toBeGreaterThan(0);
  });

  // The two exceptions to "the retired commands answer one fixed line whatever the arguments": program-level options are
  // commander's, parsed wherever they stand. Recorded as the current behavior; not changed by the retirement.
  test("--version / -V next to a retired command still prints the version and exits 0", () => {
    const f = makeDataDir();
    for (const args of [
      ["argument", "get", "--version"],
      ["-V", "argument", "put"],
    ]) {
      const r = runCli([...args, "--data-dir", f.dataDir], f.env);
      expect(r.status).toBe(0);
      expect(r.stdout).toMatch(/^\d+\.\d+\.\d+/);
      expect(r.stderr).toBe("");
    }
  });

  // The third exception: commander's own `help` command, which prints help and never runs the retired action.
  test.each([
    [["argument", "help", "get"], "argelanderspace argument get"],
    [["argument", "help", "put"], "argelanderspace argument put"],
    [["help", "argument", "get"], "argelanderspace argument"],
  ])("%j prints help on stdout and exits 0 (not the retirement line)", (args, usage) => {
    const f = makeDataDir();
    const r = runCli([...args, "--data-dir", f.dataDir], f.env);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(`Usage: ${usage}`);
    expect(r.stderr).toBe("");
  });

  test("a global option without its value is commander's usage error, not the retirement line", () => {
    const f = makeDataDir();
    const r = runCli(["argument", "get", "--data-dir"], f.env);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("option '--data-dir <dir>' argument missing");
    expect(r.stderr).not.toContain("is retired");
  });
});

describe("pdf-path: messages that must stay one safe line", () => {
  const AWKWARD = [
    "\u2028",
    "\u2029",
    "\u0085",
    "\u007f",
    "\u0080",
    "\u009f",
    "\u202a",
    "\u202e",
    "\u2066",
    "\u2069",
    "\u200e",
    "\u200f",
    "\u061c",
    "\u001b",
  ];

  test("line separators, C1 controls and bidi controls are written as \\uXXXX in every quoted value", () => {
    const f = makeDataDir();
    const all = AWKWARD.join("");
    const hexes = AWKWARD.map(
      (ch) => `\\u${(ch.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`
    ).join("");
    const pdf = runCli(["pdf-path", `a${all}b`, "--data-dir", f.dataDir], f.env);
    expect(pdf.stderr).toContain(`unknown PDF doc "a${hexes}b"`);
    for (const ch of AWKWARD) expect(pdf.stderr).not.toContain(ch);
    expect(pdf.stderr.split(/[\n\r\u2028\u2029\u0085]/)).toHaveLength(2);
  });

  test("a config.toml that does not load: the repository's own sentence, as `note` prints it", () => {
    const f = makeDataDir();
    const cfgDir = join(f.root, "xdg", "argelanderspace");
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(join(cfgDir, "config.toml"), 'port = "abc"\n');
    const expected = `error: ${join(cfgDir, "config.toml")}: "port" must be an integer between 0 and 65535\n`;
    const d = runCli(["pdf-path", "pdf-x", "--data-dir", f.dataDir], f.env);
    expect(d).toEqual({ status: 1, stdout: "", stderr: expected });
    // the same sentence the existing `note` prints
    const note = runCli(["note", "list", WORK_ID, "--data-dir", f.dataDir], f.env);
    expect(note.stderr).toBe(expected);
  });

  test("config.toml `data_dir` as an absolute path: the config error names the key, never the value", () => {
    const f = makeDataDir();
    const cfgDir = join(f.root, "xdg", "argelanderspace");
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(join(cfgDir, "config.toml"), `data_dir = "${f.dataDir}"\n`);
    const expected = `error: ${join(cfgDir, "config.toml")}: "data_dir" must be a relative path\n`;
    expect(runCli(["pdf-path", "pdf-x", "--data-dir", f.dataDir], f.env)).toEqual({
      status: 1,
      stdout: "",
      stderr: expected,
    });
  });
});

/**
 * `argument get` and `argument put` are retired (sci-skills alignment ticket 05, contracts "与 sci-skills 对齐" 第二款):
 * whatever they are given, stdout is empty, stderr is one fixed line that points at the new command, exit 1, and nothing
 * is read or written. The two lines below are the frozen wording.
 */
describe("argument get and argument put are retired", () => {
  const GET_LINE =
    'error: "argument get" is retired and no longer reads any graph; use "argelanderspace argument read" instead\n';
  const PUT_LINE =
    'error: "argument put" is retired and no longer writes any graph; use "argelanderspace argument replace" instead\n';

  test.each([
    ["get with its old arguments", ["argument", "get", WORK_ID]],
    ["get with nothing", ["argument", "get"]],
    [
      "get with extra arguments and an unknown option",
      ["argument", "get", WORK_ID, "x", "--bogus"],
    ],
    ["get with --help", ["argument", "get", "--help"]],
  ])("%s: stdout empty, the fixed line on stderr, exit 1", (_n, args) => {
    const f = makeDataDir();
    expect(runCli([...args, "--data-dir", f.dataDir], f.env)).toEqual({
      status: 1,
      stdout: "",
      stderr: GET_LINE,
    });
  });

  test.each([
    ["put with its old arguments", ["argument", "put", WORK_ID, "-", "--rev", "0"]],
    ["put with --replace", ["argument", "put", WORK_ID, "g.json", "--rev", "3", "--replace"]],
    ["put with nothing", ["argument", "put"]],
    ["put with --rev and no value", ["argument", "put", WORK_ID, "f.json", "--rev"]],
  ])("%s: stdout empty, the fixed line on stderr, exit 1", (_n, args) => {
    const f = makeDataDir();
    expect(runCli([...args, "--data-dir", f.dataDir], f.env, "{}")).toEqual({
      status: 1,
      stdout: "",
      stderr: PUT_LINE,
    });
  });

  test("they read nothing and write nothing: no graph file is made, a bad config.toml or an unknown work is not even looked at, and a stored old graph is untouched", () => {
    const f = makeDataDir();
    const graphs = join(f.dataDir, "argument-graphs");
    mkdirSync(graphs, { recursive: true });
    const old = `{"version":1,"rev":2,"work_id":"${WORK_ID}","arguments":[],"edges":[]}\n`;
    writeFileSync(join(graphs, `${WORK_ID.replace(":", "%3A")}.json`), old);
    const cfgDir = join(f.root, "xdg", "argelanderspace");
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(join(cfgDir, "config.toml"), 'port = "abc"\n');
    const before = snapshot(f.root);
    expect(runCli(["argument", "get", "no-such-work", "--data-dir", f.dataDir], f.env).stderr).toBe(
      GET_LINE
    );
    const file = f.file("g.json");
    writeFileSync(file, '{"arguments":[],"edges":[]}');
    const after = snapshot(f.root);
    expect(
      runCli(
        ["argument", "put", WORK_ID, file, "--rev", "2", "--replace", "--data-dir", f.dataDir],
        f.env
      ).stderr
    ).toBe(PUT_LINE);
    expect(snapshot(f.root)).toEqual([...after]);
    expect(after.filter((line) => !line.startsWith("g.json "))).toEqual(before);
  });

  test("the other argument commands and the frozen ones are still there", () => {
    const f = makeDataDir();
    const help = runCli(["argument", "--help"], f.env);
    expect(help.status).toBe(0);
    for (const name of ["read", "replace", "clear", "get", "put"])
      expect(help.stdout).toContain(name);
  });
});
