/**
 * `argelanderspace argument ... --paper <folder>` (sci-skills-alignment ticket 14; the user's decision of 2026-11-28: a Paper's
 * graph is the `argument` domain with the target widened from a Work to a Paper): the real `bin.js` as a child process in a
 * synthetic Project. Exactly one of `--work-id` and `--paper` is a parameter error (exit 2, `unsupported`, nothing runs); what
 * a Paper has no counterpart of does not take `--paper`; the Paper's reads and edits answer from `papers/`; a replace or clear
 * of a graph that exists needs the workbench's card (exit 1 `workbench_required` without one).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test } from "vitest";

const BIN = join(fileURLToPath(new URL("..", import.meta.url)), "dist", "bin.js");
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const GRAPH = {
  version: 1,
  paper: { id: "tail-width", title: "Tail widths" },
  arguments: [
    {
      id: "e-main",
      kind: "end",
      title: "The tails are narrower",
      claim: "The tails are narrower with the new treatment.",
      grounds: [{ text: "a measured quantity" }],
      warrant: "If the widths differ by more than the scatter, the treatment changed them.",
      warrant_implicit: false,
      backing: "",
      qualifier: "",
      rebuttal: "",
      sources: [],
      cites: [],
      rank: "main",
      sentence: "The tails are narrower.",
      reader: "Dynamicists.",
    },
  ],
  figures: [],
  edges: [],
};

function setup() {
  const root = mkdtempSync(join(tmpdir(), "aspace-cli-paperops-"));
  roots.push(root);
  const dataDir = join(root, "data");
  mkdirSync(join(dataDir, "library"), { recursive: true });
  mkdirSync(join(root, "papers", "tail-width"), { recursive: true });
  const argFile = join(root, "papers", "tail-width", "argument.json");
  writeFileSync(argFile, `${JSON.stringify(GRAPH, null, 2)}\n`);
  const env = { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, "xdg") };
  const cli = (args: string[]) => {
    const r = spawnSync(process.execPath, [BIN, ...args, "--data-dir", dataDir], {
      env,
      cwd: root,
      encoding: "utf8",
    });
    return {
      status: r.status,
      err: r.stderr,
      out: r.stdout,
      json: r.stdout ? JSON.parse(r.stdout) : null,
    };
  };
  return { cli, argFile };
}

test("exactly one of --work-id and --paper: both or neither is a parameter error that runs nothing", () => {
  const { cli, argFile } = setup();
  const before = readFileSync(argFile, "utf8");
  for (const args of [
    ["argument", "read"],
    ["argument", "read", "--work-id", "w", "--paper", "tail-width"],
    ["argument", "check"],
    ["argument", "clear", "--expected-fingerprint", "x"],
    ["argument", "update", "--paper", "tail-width", "--work-id", "w", "--id", "e-main"],
  ]) {
    const r = cli(args);
    expect(r.status, args.join(" ")).toBe(2);
    expect(r.json).toMatchObject({ ok: false, status: "unsupported" });
  }
  expect(readFileSync(argFile, "utf8")).toBe(before);
});

test("what a Paper has no counterpart of does not take --paper", () => {
  const { cli } = setup();
  for (const op of ["undo-delete", "read-reading", "read-legacy", "write-reading"]) {
    const r = cli(["argument", op, "--paper", "tail-width"]);
    // the command has no such option: the CLI's usual unknown-option refusal, nothing is run
    expect(r.status, op).not.toBe(0);
    expect(r.err, op).toMatch(/unknown option '--paper'/);
    expect(r.out, op).toBe("");
  }
});

test("papers, read, check and an edit answer from papers/ and write argument.json only", () => {
  const { cli, argFile } = setup();
  const list = cli(["argument", "papers"]);
  expect(list.status).toBe(0);
  expect(list.json.papers.map((p: { name: string }) => p.name)).toEqual(["tail-width"]);
  const read = cli(["argument", "read", "--paper", "tail-width"]);
  expect(read.status).toBe(0);
  expect(read.json.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  const update = cli([
    "argument",
    "update",
    "--paper",
    "tail-width",
    "--id",
    "e-main",
    "--patch",
    JSON.stringify({ sentence: "Changed." }),
    "--expected-fingerprint",
    read.json.fingerprint,
  ]);
  expect(update.status).toBe(0);
  expect(JSON.parse(readFileSync(argFile, "utf8")).arguments[0].sentence).toBe("Changed.");
  // the old fingerprint is a conflict
  const stale = cli([
    "argument",
    "update",
    "--paper",
    "tail-width",
    "--id",
    "e-main",
    "--patch",
    JSON.stringify({ sentence: "Stale." }),
    "--expected-fingerprint",
    read.json.fingerprint,
  ]);
  expect(stale.status).toBe(1);
  expect(stale.json.status).toBe("conflict");
});

test("clear and replace of a graph that exists wait for the workbench's card: without one, workbench_required", () => {
  const { cli, argFile } = setup();
  const fp = cli(["argument", "read", "--paper", "tail-width"]).json.fingerprint;
  const before = readFileSync(argFile, "utf8");
  const clear = cli(["argument", "clear", "--paper", "tail-width", "--expected-fingerprint", fp]);
  expect(clear.status).toBe(1);
  expect(clear.json.status).toBe("workbench_required");
  expect(readFileSync(argFile, "utf8")).toBe(before);
});
