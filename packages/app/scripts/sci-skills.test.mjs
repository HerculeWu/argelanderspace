// The pinned sci-skills copy (sci-skills-alignment ticket 02): the repository's `sci-skills/` is upstream's files at one
// recorded commit, byte for byte, and nothing here may edit them (contracts, "与 sci-skills 对齐" 第七款). Also the
// selection rule of the sync script and the copies the other packages keep of the same files. Pure file reading.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  AGENTS_RENAMED,
  bundledPathOf,
  CONTRACTS_COPIES,
  selectUpstreamFiles,
  syncFromUpstream,
} from "../../../scripts/sci-skills-sync.mjs";
import { pinnedCopyProblems, readPinned } from "./sci-skills-lib.mjs";

const repo = fileURLToPath(new URL("../../..", import.meta.url));
const copy = join(repo, "sci-skills");
const read = (...parts) => readFileSync(join(repo, ...parts));

// The anchor outside the record: PINNED.json lists every file's hash, so a copy edited together with its record (or a file
// deleted together with its record entry) would pass every check of the record against itself. This constant is the one
// thing such an edit also has to change, in a reviewed diff. Update it only through scripts/sci-skills-sync.mjs, which
// prints the new value.
const PINNED_JSON_SHA256 = "bcf59fbfce6a2e2a2f54c9edf2c59d94528aae51e5ddc89141ba44949b16b845";

test("PINNED.json is the record this test knows: the copy and its record cannot be edited together unnoticed", () => {
  const actual = createHash("sha256").update(read("sci-skills", "PINNED.json")).digest("hex");
  assert.equal(
    actual,
    PINNED_JSON_SHA256,
    "sci-skills/PINNED.json changed. A change to the bundled copy or its record must go through scripts/sci-skills-sync.mjs (a new upstream commit, never a patch) and then update PINNED_JSON_SHA256 in this file to the value the script prints."
  );
});

test("the bundled copy is exactly its record: every file's size and SHA-256 at the recorded commit, nothing else", () => {
  assert.deepEqual(pinnedCopyProblems(copy), []);
  const pinned = readPinned(copy);
  assert.match(pinned.commit, /^[0-9a-f]{40}$/);
  assert.equal(pinned.license, "CC-BY-NC-SA-4.0");
  // the notice at the root names the same commit
  assert.ok(read("NOTICE.md").toString("utf8").includes(pinned.commit));
});

test("the record lists the eight skills with their SKILL.md, the glossary, the license, and the script files they run", () => {
  const paths = readPinned(copy).files.map((f) => f.path);
  for (const skill of [
    "build-argument-library",
    "build-paper-argument",
    "calibrate-to-library",
    "find-papers",
    "implement-proposal",
    "read-a-paper",
    "research-proposal",
    "write-paper",
  ])
    assert.ok(paths.includes(`skills/${skill}/SKILL.md`), skill);
  for (const p of [
    "GLOSSARY.md",
    "LICENSE",
    "skills/build-paper-argument/scripts/json-schema.mjs",
    "skills/build-paper-argument/schema/argument.schema.json",
    "skills/research-proposal/schema/proposal.schema.json",
    "skills/build-paper-argument/viewer.html",
    "skills/read-a-paper/elements.md",
    "docs/adr/0001-recompile-each-version.md",
  ])
    assert.ok(paths.includes(p), p);
  // no upstream test file and no per-skill host metadata
  assert.deepEqual(
    paths.filter((p) => /\.test\.[^/]+$/.test(p) || p.split("/").includes("agents")),
    []
  );
});

test("upstream's AGENTS.md is kept under a name no agent loads by itself, and no ignore file or agent file is in the folder", () => {
  const pinned = readPinned(copy);
  const agents = pinned.files.find((f) => f.upstream_path === "AGENTS.md");
  assert.equal(agents.path, AGENTS_RENAMED);
  const all = readdirSync(copy, { recursive: true }).map((p) => String(p).replaceAll("\\", "/"));
  for (const name of all) {
    const base = name.split("/").at(-1);
    assert.ok(
      !/^(?:AGENTS|CLAUDE|GEMINI)\.md$/i.test(base) && !/^\.(?:git|fd)?ignore$/.test(base),
      name
    );
  }
});

test("the relative paths between upstream's files are real files in the copy", () => {
  const root = readPinned(copy);
  const has = new Set(root.files.map((f) => f.path));
  const dangling = [];
  for (const f of root.files.filter((x) => x.path.endsWith("SKILL.md") || x.path.endsWith(".md"))) {
    const dir = f.path.split("/").slice(0, -1);
    const text = readFileSync(join(copy, f.path), "utf8");
    for (const m of text.matchAll(/\]\((\.\.?\/[^)#\s]+)\)|`(\.\.\/[^`\s]+)`/g)) {
      const parts = [...dir];
      for (const seg of (m[1] ?? m[2]).split("/")) {
        if (seg === "..") parts.pop();
        else if (seg !== ".") parts.push(seg);
      }
      if (!has.has(parts.join("/"))) dangling.push(`${f.path} -> ${m[1] ?? m[2]}`);
    }
  }
  assert.deepEqual(dangling, []);
});

test("a changed byte, a missing file and an extra file are each caught", () => {
  const dir = mkdtempSync(join(tmpdir(), "sci-skills-test-"));
  try {
    const mine = join(dir, "copy");
    cpSync(copy, mine, { recursive: true });
    assert.deepEqual(pinnedCopyProblems(mine), []);
    writeFileSync(join(mine, "GLOSSARY.md"), `${readFileSync(join(mine, "GLOSSARY.md"), "utf8")} `);
    assert.deepEqual(pinnedCopyProblems(mine), ["differs from the pinned commit: GLOSSARY.md"]);
    cpSync(join(copy, "GLOSSARY.md"), join(mine, "GLOSSARY.md"));
    rmSync(join(mine, "LICENSE"));
    assert.deepEqual(pinnedCopyProblems(mine), ["missing: LICENSE"]);
    cpSync(join(copy, "LICENSE"), join(mine, "LICENSE"));
    writeFileSync(join(mine, "skills", "extra.md"), "x");
    assert.deepEqual(pinnedCopyProblems(mine), ["not in the record: skills/extra.md"]);
    rmSync(join(mine, "skills", "extra.md"));
    rmSync(join(mine, "PINNED.json"));
    assert.equal(pinnedCopyProblems(mine).length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the sync script's selection: skills without tests or host metadata, the glossary, license, AGENTS.md and the ADRs", () => {
  const upstream = [
    ".claude-plugin/plugin.json",
    "AGENTS.md",
    "GLOSSARY.md",
    "LICENSE",
    "README.md",
    "docs/adr/0001-x.md",
    "docs/index.html",
    "docs/assets/a.png",
    "hooks/hooks.json",
    "skills/a/SKILL.md",
    "skills/a/agents/openai.yaml",
    "skills/a/scripts/a.mjs",
    "skills/a/scripts/a.test.mjs",
    "skills/a/schema/x.schema.json",
  ];
  assert.deepEqual(selectUpstreamFiles(upstream), [
    "AGENTS.md",
    "GLOSSARY.md",
    "LICENSE",
    "docs/adr/0001-x.md",
    "skills/a/SKILL.md",
    "skills/a/schema/x.schema.json",
    "skills/a/scripts/a.mjs",
  ]);
  assert.equal(bundledPathOf("AGENTS.md"), "UPSTREAM-AGENTS.md");
  assert.equal(bundledPathOf("GLOSSARY.md"), "GLOSSARY.md");
});

test("the copies the other packages keep are the bundled files: contracts' two and core's three fixtures", () => {
  for (const [name, upstreamPath] of Object.entries(CONTRACTS_COPIES))
    assert.ok(
      read("packages/contracts/src/sci-skills", name).equals(read("sci-skills", upstreamPath)),
      name
    );
  const fixtures = "packages/core/tests/fixtures/sci-skills-46f4b76";
  for (const rel of [
    "build-argument-library/scripts/library.mjs",
    "build-paper-argument/schema/argument.schema.json",
    "build-paper-argument/scripts/json-schema.mjs",
  ])
    assert.ok(read(fixtures, rel).equals(read("sci-skills/skills", rel)), rel);
});

test("the recorded commit is what a local upstream checkout has, when SCI_SKILLS_UPSTREAM names one", (t) => {
  const upstream = process.env.SCI_SKILLS_UPSTREAM;
  if (!upstream || !existsSync(upstream)) return t.skip("SCI_SKILLS_UPSTREAM is not set");
  const pinned = readPinned(copy);
  // the record lists exactly what the selection rule takes from that commit's tree: no file dropped, none added
  const tree = execFileSync(
    "git",
    ["-C", upstream, "ls-tree", "-r", "--name-only", pinned.commit],
    {
      maxBuffer: 64 * 1024 * 1024,
    }
  )
    .toString()
    .split("\n")
    .filter(Boolean);
  assert.deepEqual(pinned.files.map((f) => f.upstream_path).sort(), selectUpstreamFiles(tree));
  for (const f of pinned.files) {
    const bytes = execFileSync(
      "git",
      ["-C", upstream, "show", `${pinned.commit}:${f.upstream_path}`],
      {
        maxBuffer: 64 * 1024 * 1024,
      }
    );
    assert.ok(bytes.equals(readFileSync(join(copy, f.path))), f.path);
  }
});

// The sync script against a throwaway upstream: a git repository built here, no network, nothing of the user's.
function fakeUpstream(dir, files) {
  const git = (...args) =>
    execFileSync(
      "git",
      ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
      {
        stdio: "pipe",
      }
    );
  mkdirSync(dir, { recursive: true });
  git("init", "-q");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  git("add", "-A");
  git("commit", "-q", "-m", "c");
  return git("rev-parse", "HEAD").toString().trim();
}

const UPSTREAM_FILES = {
  ".claude-plugin/plugin.json": '{"version":"9.9.9"}',
  "AGENTS.md": "agents",
  "GLOSSARY.md": "glossary",
  LICENSE: "license",
  "skills/build-paper-argument/SKILL.md": "skill",
  "skills/build-paper-argument/schema/argument.schema.json": '{"a":1}',
  "skills/build-paper-argument/scripts/json-schema.mjs": "export {};\n",
  "skills/build-paper-argument/scripts/x.test.mjs": "test",
};

function fakeRepo(root, withOld) {
  mkdirSync(join(root, "packages/contracts/src/sci-skills"), { recursive: true });
  if (withOld) {
    mkdirSync(join(root, "sci-skills"), { recursive: true });
    writeFileSync(join(root, "sci-skills/PINNED.json"), "old record");
    writeFileSync(join(root, "sci-skills/old.md"), "old");
    writeFileSync(
      join(root, "packages/contracts/src/sci-skills/argument.schema.json"),
      "old schema"
    );
    writeFileSync(join(root, "packages/contracts/src/sci-skills/json-schema.mjs"), "old validator");
  }
}

/** Every file under `dir` with its content, to compare a before and an after. */
function snapshot(dir) {
  const out = {};
  for (const rel of readdirSync(dir, { recursive: true }).map((p) => String(p))) {
    const full = join(dir, rel);
    try {
      out[rel] = readFileSync(full, "utf8");
    } catch {
      out[rel] = null;
    }
  }
  return out;
}

test("the sync script writes the tree, its record and the contracts copies from the commit's objects", () => {
  const dir = mkdtempSync(join(tmpdir(), "sci-skills-sync-"));
  try {
    const commit = fakeUpstream(join(dir, "up"), UPSTREAM_FILES);
    const root = join(dir, "repo");
    fakeRepo(root, true);
    const r = syncFromUpstream({ from: join(dir, "up"), commit, repoRoot: root });
    assert.equal(r.commit, commit);
    assert.equal(r.pluginVersion, "9.9.9");
    assert.deepEqual(pinnedCopyProblems(join(root, "sci-skills")), []);
    assert.ok(!existsSync(join(root, "sci-skills/old.md")));
    assert.equal(readFileSync(join(root, "sci-skills/UPSTREAM-AGENTS.md"), "utf8"), "agents");
    assert.ok(!existsSync(join(root, "sci-skills/skills/build-paper-argument/scripts/x.test.mjs")));
    assert.equal(
      readFileSync(join(root, "packages/contracts/src/sci-skills/argument.schema.json"), "utf8"),
      '{"a":1}'
    );
    assert.equal(
      r.pinnedSha256,
      createHash("sha256")
        .update(readFileSync(join(root, "sci-skills/PINNED.json")))
        .digest("hex")
    );
    // no staging or aside left next to the destinations
    assert.deepEqual(readdirSync(root).sort(), ["packages", "sci-skills"]);
    assert.deepEqual(readdirSync(join(root, "packages/contracts/src/sci-skills")).sort(), [
      "argument.schema.json",
      "json-schema.mjs",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the sync script leaves the repository as it was when a check fails: unknown commit, a contracts source missing, a foreign folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "sci-skills-sync-"));
  try {
    const { "skills/build-paper-argument/scripts/json-schema.mjs": _gone, ...withoutValidator } =
      UPSTREAM_FILES;
    const commit = fakeUpstream(join(dir, "up"), UPSTREAM_FILES);
    const bad = fakeUpstream(join(dir, "up-bad"), withoutValidator);
    const root = join(dir, "repo");
    fakeRepo(root, true);
    const before = snapshot(root);

    assert.throws(() =>
      syncFromUpstream({ from: join(dir, "up"), commit: "0".repeat(40), repoRoot: root })
    );
    assert.deepEqual(snapshot(root), before);

    // the contracts source missing from the commit: nothing is half-updated, not even the tree
    assert.throws(
      () => syncFromUpstream({ from: join(dir, "up-bad"), commit: bad, repoRoot: root }),
      /json-schema\.mjs is not in the upstream commit/
    );
    assert.deepEqual(snapshot(root), before);

    // a folder that is not this script's output is not touched
    const foreign = join(dir, "foreign");
    fakeRepo(foreign, false);
    mkdirSync(join(foreign, "sci-skills"));
    writeFileSync(join(foreign, "sci-skills/mine.md"), "mine");
    const foreignBefore = snapshot(foreign);
    assert.throws(
      () => syncFromUpstream({ from: join(dir, "up"), commit, repoRoot: foreign }),
      /not this script's output/
    );
    assert.deepEqual(snapshot(foreign), foreignBefore);

    // --dry-run writes nothing
    syncFromUpstream({ from: join(dir, "up"), commit, repoRoot: root, dryRun: true });
    assert.deepEqual(snapshot(root), before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
