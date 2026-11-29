#!/usr/bin/env node
// Takes the bundled copy of sci-skills (the repository's `sci-skills/`) from one commit of a LOCAL upstream checkout.
// The workbench never edits a file in that copy (contracts, "与 sci-skills 对齐" 第七款): a new upstream version is
// taken by running this again with another commit, never by patching.
//
//   node scripts/sci-skills-sync.mjs --from <upstream checkout> --commit <sha> [--dry-run]
//
// Offline: it reads git objects of the checkout (`git show <commit>:<path>`), not its working tree, so what lands here
// is the commit's bytes whatever the checkout has edited. It writes
//   - `sci-skills/`: the files `selectUpstreamFiles` keeps, at the upstream layout (so `../read-a-paper/elements.md`,
//     `../../GLOSSARY.md` and the scripts' relative imports stay real paths), upstream's AGENTS.md renamed (see below),
//     and `PINNED.json`: the commit and every file's SHA-256, which `packages/app/scripts/sci-skills.test.mjs` holds the
//     copy to;
//   - the two files `packages/contracts/src/sci-skills/` copies verbatim (the argument schema and its validator), from
//     the same commit. Their SHA-256 table in that folder's UPSTREAM.md, `packages/contracts/tests/sci-skills-assets.test.ts`
//     and the PINNED_JSON_SHA256 constant of `packages/app/scripts/sci-skills.test.mjs` are NOT rewritten: they print as a
//     reminder, and the tests fail until they are updated by hand.
// Nothing outside those paths is touched. It refuses a `sci-skills/` that is not its own output (no PINNED.json). All checks
// run first, the result is written beside its destination and renamed in: a failure leaves the repository as it was.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const UPSTREAM_URL = "https://github.com/HerculeWu/sci-skills";
export const PINNED_FILE = "PINNED.json";
/** Upstream's AGENTS.md is a document about upstream's repository: kept under a name no agent loads by itself. */
export const AGENTS_RENAMED = "UPSTREAM-AGENTS.md";

/** The verbatim files `packages/contracts/src/sci-skills/` holds: contracts path (relative) → upstream path. */
export const CONTRACTS_COPIES = {
  "argument.schema.json": "skills/build-paper-argument/schema/argument.schema.json",
  "json-schema.mjs": "skills/build-paper-argument/scripts/json-schema.mjs",
};

/**
 * What the workbench needs at run time of the upstream tree: the eight skills (SKILL.md, the files they refer to, their
 * scripts, schemas and the viewer), the glossary, the license, upstream's AGENTS.md and its ADRs (a skill links one).
 * Left out: upstream's own tests (`*.test.mjs`), the per-skill `agents/openai.yaml` (another host's UI metadata, nothing
 * refers to it), the README and the `docs/` site (`index.html`, `assets/`), the plugin manifests and the hooks (the
 * workbench has its own plugin and loads no hook).
 */
export function selectUpstreamFiles(paths) {
  return paths
    .filter((p) => {
      if (p === "GLOSSARY.md" || p === "LICENSE" || p === "AGENTS.md") return true;
      // `write-paper` links its ADR (`../../docs/adr/…`): the decision records stay so that path is a real file.
      if (/^docs\/adr\/[^/]+\.md$/.test(p)) return true;
      if (!p.startsWith("skills/")) return false;
      if (/\.test\.[^/]+$/.test(p)) return false;
      if (p.split("/").includes("agents")) return false;
      return true;
    })
    .sort();
}

/** Where an upstream path lands inside `sci-skills/`. */
export function bundledPathOf(upstreamPath) {
  return upstreamPath === "AGENTS.md" ? AGENTS_RENAMED : upstreamPath;
}

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

function git(from, args) {
  return execFileSync("git", ["-C", from, ...args], {
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** Reads the commit: its full id, the plugin version and the selected files' bytes. */
export function readUpstream(from, commit) {
  const full = git(from, ["rev-parse", "--verify", `${commit}^{commit}`])
    .toString()
    .trim();
  const listed = git(from, ["ls-tree", "-r", "--name-only", full]).toString().split("\n");
  const wanted = selectUpstreamFiles(listed.filter(Boolean));
  const read = (path) => git(from, ["show", `${full}:${path}`]);
  const pluginVersion = JSON.parse(read(".claude-plugin/plugin.json").toString("utf8")).version;
  return {
    commit: full,
    pluginVersion,
    files: wanted.map((path) => ({ path, bytes: read(path) })),
  };
}

export function pinnedRecord(upstream) {
  return {
    upstream: UPSTREAM_URL,
    commit: upstream.commit,
    plugin_version: upstream.pluginVersion,
    license: "CC-BY-NC-SA-4.0",
    note: "Verbatim copy of the upstream files listed here, from this commit; the workbench edits none of them. AGENTS.md is stored as UPSTREAM-AGENTS.md. This file is ours, not upstream's.",
    files: upstream.files.map(({ path, bytes }) => ({
      path: bundledPathOf(path),
      upstream_path: path,
      bytes: bytes.length,
      sha256: sha256(bytes),
    })),
  };
}

/**
 * Takes the copy from `commit` of the checkout `from` into `repoRoot`. Everything that can fail runs before anything is
 * written (the commit and its files are read, the contracts sources are found in it, `target` is checked to be this
 * script's output); then the new tree and the new contracts files are written beside their destinations and swapped in
 * by renames, the old tree kept until the last rename has succeeded and put back if one fails. A failure at any point
 * leaves the repository as it was. Returns what it did, for the caller to print.
 */
export function syncFromUpstream({ from, commit, repoRoot, dryRun = false }) {
  const target = join(repoRoot, "sci-skills");
  if (
    existsSync(target) &&
    readdirSync(target).length > 0 &&
    !existsSync(join(target, PINNED_FILE))
  )
    throw new Error(
      `${target} exists and is not this script's output (no ${PINNED_FILE}); not touching it`
    );
  const upstream = readUpstream(resolve(from), commit);
  const record = pinnedRecord(upstream);
  const contracts = join(repoRoot, "packages", "contracts", "src", "sci-skills");
  const contractsCopies = Object.entries(CONTRACTS_COPIES).map(([name, upstreamPath]) => {
    const found = upstream.files.find((f) => f.path === upstreamPath);
    if (!found) throw new Error(`${upstreamPath} is not in the upstream commit`);
    return { name, bytes: found.bytes };
  });
  if (!existsSync(contracts)) throw new Error(`${contracts} does not exist`);
  const result = {
    commit: upstream.commit,
    pluginVersion: upstream.pluginVersion,
    fileCount: upstream.files.length,
    byteCount: upstream.files.reduce((n, f) => n + f.bytes.length, 0),
    pinnedSha256: sha256(Buffer.from(`${JSON.stringify(record, null, 2)}\n`)),
    contractsCopies: contractsCopies.map(({ name, bytes }) => ({ name, sha256: sha256(bytes) })),
  };
  if (dryRun) return result;

  const suffix = `.sync-${process.pid}`;
  const staged = `${target}${suffix}`;
  const backup = `${target}.old${suffix}`;
  const stagedContracts = contractsCopies.map(({ name, bytes }) => {
    const tmp = join(contracts, `${name}${suffix}`);
    writeFileSync(tmp, bytes);
    return {
      name,
      tmp,
      final: join(contracts, name),
      old: join(contracts, `${name}.old${suffix}`),
    };
  });
  const cleanup = () => {
    rmSync(staged, { recursive: true, force: true });
    for (const c of stagedContracts) rmSync(c.tmp, { force: true });
  };
  try {
    for (const { path, bytes } of upstream.files) {
      const file = join(staged, bundledPathOf(path));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
    writeFileSync(join(staged, PINNED_FILE), `${JSON.stringify(record, null, 2)}\n`);
  } catch (error) {
    cleanup();
    throw error;
  }
  // The swap: each destination is moved aside, its replacement renamed in; the asides go only after all succeeded.
  const done = [];
  try {
    if (existsSync(target)) {
      renameSync(target, backup);
      done.push([backup, target]);
    }
    renameSync(staged, target);
    done.push([null, target]);
    for (const c of stagedContracts) {
      if (existsSync(c.final)) {
        renameSync(c.final, c.old);
        done.push([c.old, c.final]);
      }
      renameSync(c.tmp, c.final);
      done.push([null, c.final]);
    }
  } catch (error) {
    for (const [aside, dest] of done.reverse()) {
      rmSync(dest, { recursive: true, force: true });
      if (aside) renameSync(aside, dest);
    }
    cleanup();
    throw error;
  }
  rmSync(backup, { recursive: true, force: true });
  for (const c of stagedContracts) rmSync(c.old, { force: true });
  return result;
}

function main(argv) {
  const opt = (name) => {
    const at = argv.indexOf(name);
    return at === -1 ? undefined : argv[at + 1];
  };
  const from = opt("--from");
  const commit = opt("--commit");
  if (!from || !commit) {
    console.error(
      "usage: node scripts/sci-skills-sync.mjs --from <upstream checkout> --commit <sha> [--dry-run]"
    );
    process.exit(2);
  }
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  let r;
  try {
    r = syncFromUpstream({ from, commit, repoRoot, dryRun: argv.includes("--dry-run") });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  console.log(
    `${r.commit} (plugin ${r.pluginVersion}): ${r.fileCount} files, ${r.byteCount} bytes`
  );
  for (const c of r.contractsCopies) console.log(`contracts copy ${c.name}  sha256 ${c.sha256}`);
  console.log(`PINNED.json sha256 ${r.pinnedSha256}`);
  if (argv.includes("--dry-run")) return;
  console.log(
    "Now update, by hand: the commit and SHA-256 table in packages/contracts/src/sci-skills/UPSTREAM.md; the two hashes in packages/contracts/tests/sci-skills-assets.test.ts; the PINNED_JSON_SHA256 constant in packages/app/scripts/sci-skills.test.mjs (the value printed above); and the fixtures under packages/core/tests/fixtures/sci-skills-*/ if the schema changed."
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2));
