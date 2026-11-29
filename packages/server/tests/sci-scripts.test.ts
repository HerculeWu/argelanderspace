/**
 * The `sci` operations (sci-skills-alignment ticket 03): running a script of the bundled research skills with this
 * process's Node. Everything runs on a synthetic Project (`sci-fixture.ts`) and, where a test needs a script that behaves
 * in a particular way (hangs, floods, reports its environment) or one that does not match its record, on a temporary copy
 * of the bundled skills: the repository's own `sci-skills/` is only read.
 */
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import {
  OPERATION_CATALOG,
  SCI_OUTPUT_MAX_BYTES,
  SCI_SCRIPT_NAMES,
  SCI_SCRIPTS,
  SCI_STDIN_MAX_BYTES,
} from "@argelanderspace/contracts";
import { libraryPaths } from "@argelanderspace/core";
import type { ExternalScriptCall } from "@argelanderspace/infra";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createSciTool } from "../src/copilot-sci-tool.js";
import {
  createLocalOperationRuntime,
  createServer,
  newWorkbenchToken,
  type RunningServer,
  runCatalogOperation,
  runOnWorkbench,
} from "../src/index.js";
import { AsyncLock } from "../src/lock.js";
import {
  createSciScriptRunner,
  SCI_COMMAND_RULES,
  type SciRunRequest,
  type SciRunResult,
} from "../src/sci-scripts.js";
import { isolatedGlobalDirs, stubSources } from "./helpers.js";
import {
  copyOfSciSkills,
  editCopy,
  LIBRARY,
  makeSciProject,
  REPO_SCI_SKILLS,
  type SciProject,
} from "./sci-fixture.js";

const LIST = `${LIBRARY}/links.json`;
const LIBJSON = `${LIBRARY}/library.json`;
let project: SciProject;
let outside: string;
const servers: RunningServer[] = [];
const temp: string[] = [];

beforeEach(() => {
  project = makeSciProject();
  outside = mkdtempSync(join(tmpdir(), "aspace-sci-outside-"));
  temp.push(project.root, outside);
});
afterEach(async () => {
  for (const srv of servers.splice(0)) await srv.close().catch(() => {});
  for (const dir of temp.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const runner = (over: Partial<Parameters<typeof createSciScriptRunner>[0]> = {}) =>
  createSciScriptRunner({
    researchSkillsDir: REPO_SCI_SKILLS,
    projectRoot: project.root,
    dataDir: project.dataDir,
    ...over,
  });
const read = (request: SciRunRequest, over = {}) => runner(over).run("run_script", request);
const write = (request: SciRunRequest, over = {}) => runner(over).run("run_script_write", request);
const detail = (result: SciRunResult) => ("detail" in result ? result.detail : "");

/** A temporary copy of the bundled skills whose `library.mjs` is `body` (and whose record says so). */
function copyWithLibrary(body: string): string {
  const copy = copyOfSciSkills();
  temp.push(join(copy, ".."));
  editCopy(copy, SCI_SCRIPTS.library.file, body);
  return copy;
}

function listing(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string) => {
    for (const name of readdirSync(current).sort()) {
      const full = join(current, name);
      const stat = lstatSync(full);
      out.push(
        stat.isSymbolicLink()
          ? `${relative(dir, full)} -> link`
          : stat.isDirectory()
            ? `${relative(dir, full)}/`
            : `${relative(dir, full)} ${readFileSync(full).toString("base64")}`
      );
      if (stat.isDirectory()) walk(full);
    }
  };
  walk(dir);
  return out;
}

describe("the real scripts, one read command each", () => {
  test("library check and card/uses/merge", async () => {
    const check = await read({ script: "library", command: "check", args: ["papers/aa"] });
    expect(check).toMatchObject({
      ok: true,
      status: "ok",
      exitCode: 0,
      stdout: `ok ${join(project.root, "papers/aa")}\n`,
    });
    // merge writes (run_script_write); then card and uses read what it wrote
    expect(existsSync(join(project.root, LIBJSON))).toBe(false);
    const merged = await write({
      script: "library",
      command: "merge",
      args: [LIST, LIBJSON],
    });
    expect(merged).toMatchObject({ ok: true, exitCode: 0 });
    expect(merged.ok && merged.stdout).toContain(
      `wrote ${join(project.root, LIBJSON)}: 1 papers, 1 arguments`
    );
    expect(existsSync(join(project.root, LIBJSON))).toBe(true);
    const card = await read({
      script: "library",
      command: "card",
      args: [LIBJSON, "aa:e-main"],
    });
    expect(card.ok && card.stdout).toContain("# aa:e-main · end · main");
    const uses = await read({
      script: "library",
      command: "uses",
      args: [LIBJSON, "aa:e-main"],
    });
    expect(uses.ok).toBe(true);
  });

  test("proposal check, progress status/init/check/align/fingerprint, paper-argument shape/judgements, paper cites", async () => {
    await write({ script: "library", command: "merge", args: [LIST, LIBJSON] });
    expect(
      await read({
        script: "proposal",
        command: "check",
        args: ["proposals/demo/round-1.json", LIBJSON],
      })
    ).toMatchObject({
      ok: true,
      stdout: `ok ${join(project.root, "proposals/demo/round-1.json")}\n`,
    });
    const before = await read({ script: "progress", command: "status", args: ["proposals"] });
    expect(before.ok && before.stdout).toContain("demo · round 1 · no record");
    const init = await write({
      script: "progress",
      command: "init",
      args: ["proposals/demo/round-1.json"],
    });
    expect(init.ok && init.stdout).toContain("round-1.progress.md");
    expect(existsSync(join(project.root, "proposals/demo/round-1.progress.md"))).toBe(true);
    expect(
      await read({
        script: "progress",
        command: "check",
        args: ["proposals/demo/round-1.progress.md"],
      })
    ).toMatchObject({ ok: true });
    expect(
      await read({
        script: "progress",
        command: "align",
        args: ["proposals/demo/round-1.json", "proposals/demo/round-1.progress.md"],
      })
    ).toMatchObject({ ok: true, stdout: "aligned\n" });
    const fp = await read({
      script: "progress",
      command: "fingerprint",
      args: ["proposals/demo/round-1.json", "C1"],
    });
    expect(fp.ok && fp.stdout).toMatch(/^sha256:[0-9a-f]{8}\n$/);
    const shape = await read({
      script: "paper-argument",
      command: "shape",
      args: [LIBJSON],
    });
    expect(shape.ok && shape.stdout).toContain("aa · 1 cards");
    expect(
      await read({ script: "paper-argument", command: "judgements", args: ["proposals"] })
    ).toMatchObject({ ok: true });
    expect(await read({ script: "paper", command: "cites", args: ["papers/mine"] })).toMatchObject({
      ok: true,
      stdout: "aa=2020SynPa...1....1T\n",
    });
  });

  test("proposal convert writes round-N.json beside a canvas, and never over an existing one", async () => {
    const made = await write({
      script: "proposal",
      command: "convert",
      args: ["proposals/canvas/round-1.canvas"],
    });
    expect(made).toMatchObject({ ok: true });
    expect(existsSync(join(project.root, "proposals/canvas/round-1.json"))).toBe(true);
    const again = await write({
      script: "proposal",
      command: "convert",
      args: ["proposals/canvas/round-1.canvas"],
    });
    // refused before the script starts: the file is there
    expect(again).toMatchObject({ ok: false, status: "rejected" });
    expect(detail(again)).toContain("already exists");
  });

  test("a script's own failure is an answer: its exit code and stderr, not an error of the entry", async () => {
    const result = await read({ script: "library", command: "check", args: ["papers/nothing"] });
    expect(result).toMatchObject({ ok: false, status: "failed", exitCode: 1, timedOut: false });
    expect(result.ok === false && "stderr" in result && result.stderr).toContain("papers/nothing");
    const help = await read({ script: "library", command: "check", args: ["--help"] });
    expect(help.ok && help.stdout).toContain("usage:");
  });
});

describe("the argument rules against the scripts' own usage lines", () => {
  test("every command has a rule, and the rule's arity is what its usage line says", async () => {
    expect(Object.keys(SCI_COMMAND_RULES).sort()).toEqual([...SCI_SCRIPT_NAMES].sort());
    for (const name of SCI_SCRIPT_NAMES) {
      expect(Object.keys(SCI_COMMAND_RULES[name] ?? {}).sort(), name).toEqual(
        Object.keys(SCI_SCRIPTS[name].commands).sort()
      );
      const help = await read({
        script: name,
        command: Object.keys(SCI_SCRIPTS[name].commands)[0] as never,
        args: ["--help"],
      });
      if (!help.ok) throw new Error(`${name}: no usage`);
      for (const [command, spec] of Object.entries(SCI_COMMAND_RULES[name] ?? {})) {
        const line = help.stdout
          .split("\n")
          .find((l) => l.trim().startsWith(`${name}.mjs ${command} `));
        if (!line) throw new Error(`${name} ${command}: not in the usage`);
        const words = line.trim().split(/\s{2,}/)[0] as string;
        const optionGroups = words.match(/\[--[a-z-]+ <[^>]+>\]/g) ?? [];
        const optionNames = optionGroups.map((g) => (g.match(/--[a-z-]+/) as RegExpMatchArray)[0]);
        expect([...optionNames].sort(), `${name} ${command} options`).toEqual(
          [...(spec.options ?? [])].sort()
        );
        let rest = words.replace(`${name}.mjs ${command}`, "");
        for (const g of optionGroups) rest = rest.replace(g, "");
        const tokens = rest.match(/\[?<[^<>]*(?:<[^<>]*>[^<>]*)*>(?:\.\.\.)?\]?(?:\.\.\.)?/g) ?? [];
        const variadic = tokens.some((t) => t.includes("..."));
        expect(variadic, `${name} ${command} variadic`).toBe(spec.rest !== undefined);
        const fixed = tokens.filter((t) => !t.includes("..."));
        expect(fixed.length, `${name} ${command} positional`).toBe(spec.positional.length);
        const required =
          fixed.filter((t) => !t.startsWith("[")).length +
          (variadic && !tokens.some((t) => t.startsWith("[") && t.includes("...")) ? 1 : 0);
        expect(spec.min, `${name} ${command} required`).toBe(required);
      }
    }
  });
});

describe("what is not run", () => {
  test("a script or command outside the table is rejected, nothing starts", async () => {
    const cases: [string, string][] = [
      ["ads", "search"],
      ["../../../etc/passwd", "check"],
      ["library", "rm"],
      ["library", "__proto__"],
      ["paper", "merge"],
      ["constructor", "check"],
    ];
    for (const [script, command] of cases) {
      const result = await read({ script, command });
      expect(result, `${script} ${command}`).toMatchObject({ ok: false, status: "rejected" });
      expect(detail(result)).toContain("not a script command this entry runs");
    }
    expect(Object.keys(SCI_SCRIPTS)).not.toContain("ads");
  });

  test("a writing command is refused by run_script and a reading one by run_script_write", async () => {
    expect(
      await read({ script: "library", command: "merge", args: [LIST, LIBJSON] })
    ).toMatchObject({ ok: false, status: "rejected" });
    expect(existsSync(join(project.root, LIBJSON))).toBe(false);
    expect(await write({ script: "library", command: "check", args: ["papers/aa"] })).toMatchObject(
      { ok: false, status: "rejected" }
    );
  });

  test("a path outside the Project folder and the data directory is rejected, for reading and for options", async () => {
    mkdirSync(join(outside, "papers"), { recursive: true });
    for (const args of [[outside], ["/etc"], ["../elsewhere"], ["papers/aa", `${outside}/x`]])
      expect(
        await read({ script: "library", command: "check", args }),
        args.join(" ")
      ).toMatchObject({ ok: false, status: "rejected" });
    expect(
      await read({ script: "paper", command: "cites", args: ["papers/mine", "--root", outside] })
    ).toMatchObject({ ok: false, status: "rejected" });
    expect(
      await read({
        script: "paper-argument",
        command: "judgements",
        args: ["proposals", "--argument", join(outside, "a.json")],
      })
    ).toMatchObject({ ok: false, status: "rejected" });
    // a symbolic link inside the Project that leads out does not make the target inside
    symlinkSync(outside, join(project.root, "escape"));
    expect(await read({ script: "library", command: "check", args: ["escape"] })).toMatchObject({
      ok: false,
      status: "rejected",
    });
    // the data directory may be read even when it lies beside the Project folder
    const aside = mkdtempSync(join(tmpdir(), "aspace-sci-data-"));
    temp.push(aside);
    mkdirSync(join(aside, "argument-library", "k"), { recursive: true });
    expect(
      await read(
        { script: "library", command: "check", args: [join(aside, "argument-library", "k")] },
        { dataDir: aside }
      )
    ).toMatchObject({ ok: false, status: "failed" }); // allowed to run; the folder just holds no paper
  });

  test("an option the command does not take, a missing option value and a wrong argument count are rejected", async () => {
    for (const args of [
      ["papers/mine", "--library", "lib"],
      ["papers/mine", "--root"],
      ["papers/mine", "extra"],
      ["--", "papers/mine"],
      [],
    ])
      expect(
        await read({ script: "paper", command: "cites", args }),
        JSON.stringify(args)
      ).toMatchObject({ ok: false, status: "rejected" });
    expect(await read({ script: "library", command: "card", args: [LIBJSON] })).toMatchObject({
      ok: false,
      status: "rejected",
    });
  });

  test("the three writes go to fixed places: nothing else is written, whatever the path says", async () => {
    const before = listing(project.root);
    const merge = (out: string, list = LIST) =>
      write({ script: "library", command: "merge", args: [list, out] });
    const init = (path: string) => write({ script: "progress", command: "init", args: [path] });
    const convert = (path: string) =>
      write({ script: "proposal", command: "convert", args: [path] });
    // merge: only argument-library/library.json (the three review reproductions, then the usual wrong places)
    for (const out of [
      `${LIBRARY}/aa/argument.json`, // a Work's argument
      "proposals/demo/round-1.json", // a proposal round
      "notes.md", // any file of the Project
      join(outside, "library.json"),
      "../library.json",
      "literatures/library.json", // the literature library's own file
      "literatures/library/library.json",
      `${LIBRARY}/other.json`, // inside the folder, wrong name
      `${LIBRARY}/shorts/library.json`,
    ])
      expect(await merge(out), out).toMatchObject({ ok: false, status: "rejected" });
    // a link list outside the argument library is not read either
    expect(await merge(LIBJSON, "papers/aa/argument.json")).toMatchObject({
      ok: false,
      status: "rejected",
    });
    // init and convert: only proposals/<name>/round-N.*
    for (const path of [
      "literatures/round-1.json",
      "round-1.json",
      "proposals/round-1.json", // one level too shallow
      "proposals/demo/deeper/round-1.json",
      "proposals/demo/notes.md",
      "proposals/demo/round-1.progress.md",
      join(outside, "round-1.json"),
    ])
      expect(await init(path), path).toMatchObject({ ok: false, status: "rejected" });
    for (const path of [
      "proposals/canvas/round-1.json",
      "proposals/canvas/deeper/round-1.canvas",
      "round-1.canvas",
      join(outside, "round-1.canvas"),
    ])
      expect(await convert(path), path).toMatchObject({ ok: false, status: "rejected" });
    expect(listing(project.root)).toEqual(before);
  });

  test("a data directory outside the Project folder still has a writable argument library", async () => {
    const aside = mkdtempSync(join(tmpdir(), "aspace-sci-data-"));
    temp.push(aside);
    mkdirSync(join(aside, "argument-library", "aa"), { recursive: true });
    writeFileSync(
      join(aside, "argument-library", "links.json"),
      JSON.stringify({ papers: [{ key: "aa", dir: "aa" }], links: [] })
    );
    for (const f of ["argument.json", "reading.json"])
      writeFileSync(
        join(aside, "argument-library", "aa", f),
        readFileSync(join(project.root, LIBRARY, "aa", f))
      );
    const library = join(aside, "argument-library");
    const merged = await write(
      {
        script: "library",
        command: "merge",
        args: [join(library, "links.json"), join(library, "library.json")],
      },
      { dataDir: aside }
    );
    expect(merged).toMatchObject({ ok: true, exitCode: 0 });
    expect(existsSync(join(library, "library.json"))).toBe(true);
  });

  test("a place that already holds any directory entry is not written: files, folders, links (even dangling), hard links", async () => {
    const folder = join(project.root, "proposals", "canvas");
    const target = join(folder, "round-1.json"); // what convert would make
    const record = join(project.root, "proposals", "demo", "round-1.progress.md"); // what init would make
    const convert = () =>
      write({ script: "proposal", command: "convert", args: ["proposals/canvas/round-1.canvas"] });
    const init = () =>
      write({ script: "progress", command: "init", args: ["proposals/demo/round-1.json"] });
    // a dangling link out of the Project: nothing at the end of it is created
    symlinkSync(join(outside, "created.json"), target);
    expect(await convert()).toMatchObject({ ok: false, status: "rejected" });
    expect(existsSync(join(outside, "created.json"))).toBe(false);
    rmSync(target);
    // a dangling link into the workbench's own annotations folder
    const annotations = join(project.dataDir, "annotations");
    mkdirSync(annotations, { recursive: true });
    symlinkSync(join(annotations, "created.md"), record);
    expect(await init()).toMatchObject({ ok: false, status: "rejected" });
    expect(existsSync(join(annotations, "created.md"))).toBe(false);
    rmSync(record);
    // a link to a file that exists, a folder, a plain file, a hard-linked file
    writeFileSync(join(outside, "there.json"), "keep");
    symlinkSync(join(outside, "there.json"), target);
    expect(await convert()).toMatchObject({ ok: false, status: "rejected" });
    expect(readFileSync(join(outside, "there.json"), "utf8")).toBe("keep");
    rmSync(target);
    mkdirSync(target);
    expect(await convert()).toMatchObject({ ok: false, status: "rejected" });
    rmSync(target, { recursive: true });
    writeFileSync(target, "mine");
    expect(await convert()).toMatchObject({ ok: false, status: "rejected" });
    expect(readFileSync(target, "utf8")).toBe("mine");
    rmSync(target);
    linkSync(join(outside, "there.json"), record);
    expect(await init()).toMatchObject({ ok: false, status: "rejected" });
    expect(readFileSync(join(outside, "there.json"), "utf8")).toBe("keep");
    rmSync(record);
    // and a folder on the way that is a link (proposals/<name> to elsewhere, proposals to elsewhere)
    mkdirSync(join(outside, "p"), { recursive: true });
    writeFileSync(join(outside, "p", "round-1.canvas"), "{}");
    symlinkSync(join(outside, "p"), join(project.root, "proposals", "linked"));
    expect(
      await write({
        script: "proposal",
        command: "convert",
        args: ["proposals/linked/round-1.canvas"],
      })
    ).toMatchObject({ ok: false, status: "rejected" });
    expect(existsSync(join(outside, "p", "round-1.json"))).toBe(false);
    // a link to a folder INSIDE the Project: the file would be made outside proposals/<name>/
    mkdirSync(join(project.root, "elsewhere-in-project"), { recursive: true });
    writeFileSync(join(project.root, "elsewhere-in-project", "round-1.canvas"), "{}");
    symlinkSync(
      join(project.root, "elsewhere-in-project"),
      join(project.root, "proposals", "inside")
    );
    expect(
      await write({
        script: "proposal",
        command: "convert",
        args: ["proposals/inside/round-1.canvas"],
      })
    ).toMatchObject({ ok: false, status: "rejected" });
    expect(existsSync(join(project.root, "elsewhere-in-project", "round-1.json"))).toBe(false);
    rmSync(join(project.root, "proposals", "inside"));
    // the control: the same calls with nothing in the way go through
    expect(await convert()).toMatchObject({ ok: true });
    expect(await init()).toMatchObject({ ok: true });
  });

  test("library.json being a link, a folder or hard-linked is not replaced; the argument-library folder as a link is not written", async () => {
    const lib = join(project.root, LIBRARY);
    const merge = () => write({ script: "library", command: "merge", args: [LIST, LIBJSON] });
    symlinkSync(join(outside, "created.json"), join(lib, "library.json"));
    expect(await merge()).toMatchObject({ ok: false, status: "rejected" });
    expect(existsSync(join(outside, "created.json"))).toBe(false);
    rmSync(join(lib, "library.json"));
    mkdirSync(join(lib, "library.json"));
    expect(await merge()).toMatchObject({ ok: false, status: "rejected" });
    rmSync(join(lib, "library.json"), { recursive: true });
    writeFileSync(join(outside, "twin.json"), "twin");
    linkSync(join(outside, "twin.json"), join(lib, "library.json"));
    expect(await merge()).toMatchObject({ ok: false, status: "rejected" });
    expect(readFileSync(join(outside, "twin.json"), "utf8")).toBe("twin");
    rmSync(join(lib, "library.json"));
    expect(readdirSync(lib).filter((n) => n.startsWith("."))).toEqual([]);
    // the library folder itself is a link to somewhere else
    const moved = join(outside, "moved-library");
    renameSync(lib, moved);
    symlinkSync(moved, lib);
    expect(await merge()).toMatchObject({ ok: false, status: "rejected" });
    expect(existsSync(join(moved, "library.json"))).toBe(false);
  });

  test("the listing of a proposals folder is refused when a link is below it", async () => {
    mkdirSync(join(outside, "rounds"), { recursive: true });
    writeFileSync(join(outside, "rounds", "round-1.json"), "{}");
    symlinkSync(join(outside, "rounds"), join(project.root, "proposals", "away"));
    for (const [script, command] of [
      ["progress", "status"],
      ["paper-argument", "judgements"],
    ] as const)
      expect(await read({ script, command, args: ["proposals"] }), script).toMatchObject({
        ok: false,
        status: "rejected",
        detail: expect.stringContaining("symbolic link"),
      });
    rmSync(join(project.root, "proposals", "away"));
    // a link to a round file inside a proposal folder is refused too
    symlinkSync(
      join(outside, "rounds", "round-1.json"),
      join(project.root, "proposals/demo/round-2.json")
    );
    expect(
      await read({ script: "progress", command: "status", args: ["proposals"] })
    ).toMatchObject({ ok: false, status: "rejected" });
    rmSync(join(project.root, "proposals/demo/round-2.json"));
    expect(
      await read({ script: "progress", command: "status", args: ["proposals"] })
    ).toMatchObject({ ok: true });
  });

  test("a link list naming a folder that leads out of the argument library is refused before it runs", async () => {
    mkdirSync(join(outside, "paper"), { recursive: true });
    for (const f of ["argument.json", "reading.json"])
      writeFileSync(join(outside, "paper", f), readFileSync(join(project.root, LIBRARY, "aa", f)));
    const listPath = join(project.root, LIBRARY, "outside-list.json");
    const merge = () =>
      write({
        script: "library",
        command: "merge",
        args: [`${LIBRARY}/outside-list.json`, LIBJSON],
      });
    for (const dir of [join(outside, "paper"), "../../../papers/aa", "../../../../.."]) {
      writeFileSync(listPath, JSON.stringify({ papers: [{ key: "aa", dir }], links: [] }));
      expect(await merge(), dir).toMatchObject({ ok: false, status: "rejected" });
    }
    // a folder in the library that is a link to the outside folder
    symlinkSync(join(outside, "paper"), join(project.root, LIBRARY, "sneaky"));
    writeFileSync(listPath, JSON.stringify({ papers: [{ key: "aa", dir: "sneaky" }], links: [] }));
    expect(await merge()).toMatchObject({ ok: false, status: "rejected" });
    // and its argument.json as a link to a file outside
    rmSync(join(project.root, LIBRARY, "sneaky"));
    mkdirSync(join(project.root, LIBRARY, "sneaky"));
    symlinkSync(
      join(outside, "paper", "argument.json"),
      join(project.root, LIBRARY, "sneaky", "argument.json")
    );
    expect(await merge()).toMatchObject({ ok: false, status: "rejected" });
    expect(existsSync(join(project.root, LIBJSON))).toBe(false);
  });

  test("what is read: argument-library/ of the data directory, never the literature library's files or the annotations", async () => {
    const data = project.dataDir;
    mkdirSync(join(data, "output", "d1"), { recursive: true });
    mkdirSync(join(data, "annotations"), { recursive: true });
    writeFileSync(join(data, "library.json"), "{}");
    writeFileSync(join(data, "output", "d1", "ir.json"), "{}");
    writeFileSync(join(data, "annotations", "d1.json"), "{}");
    for (const path of [
      "literatures/library.json",
      "literatures/output/d1/ir.json",
      "literatures/annotations/d1.json",
      "literatures",
      join(data, "library.json"),
    ])
      for (const [script, command, args] of [
        ["library", "card", [path, "aa:e-main"]],
        ["library", "check", [path]],
        ["proposal", "check", ["proposals/demo/round-1.json", path]],
        ["paper-argument", "shape", [path]],
        ["paper-argument", "check", ["papers/mine/argument.json", "--library", path]],
      ] as const)
        expect(
          await read({ script, command, args: [...args] }),
          `${script} ${command} ${path}`
        ).toMatchObject({ ok: false, status: "rejected" });
    // a link in the Project that leads into the data directory does not open it
    symlinkSync(join(data, "annotations"), join(project.root, "ann"));
    expect(await read({ script: "library", command: "check", args: ["ann"] })).toMatchObject({
      ok: false,
      status: "rejected",
    });
    // the argument library itself is open, and so is the rest of the Project folder
    expect(
      await read({ script: "library", command: "check", args: [`${LIBRARY}/aa`] })
    ).toMatchObject({
      ok: true,
    });
    expect(await read({ script: "library", command: "check", args: ["papers/aa"] })).toMatchObject({
      ok: true,
    });
  });

  test("a merge is atomic: a stop leaves library.json as it was and no temporary file, a success replaces it in one step", async () => {
    const lib = join(project.root, LIBRARY);
    await write({ script: "library", command: "merge", args: [LIST, LIBJSON] });
    const first = readFileSync(join(lib, "library.json"));
    // a merge that is killed at the time limit after writing half of its output
    const copy = copyWithLibrary(
      'import { writeFileSync } from "node:fs";\nwriteFileSync(process.argv[4], "{ half");\nsetInterval(() => {}, 1000);\n'
    );
    const slow = await write(
      { script: "library", command: "merge", args: [LIST, LIBJSON], timeoutSeconds: 1 },
      { researchSkillsDir: copy }
    );
    expect(slow).toMatchObject({ ok: false, status: "timeout" });
    expect(readFileSync(join(lib, "library.json")).equals(first)).toBe(true);
    expect(readdirSync(lib).filter((n) => n.startsWith("."))).toEqual([]);
    // a merge that is stopped
    const controller = new AbortController();
    const stopped = runner({ researchSkillsDir: copy }).run(
      "run_script_write",
      { script: "library", command: "merge", args: [LIST, LIBJSON] },
      controller.signal
    );
    setTimeout(() => controller.abort(), 400);
    expect(await stopped).toMatchObject({ ok: false, status: "interrupted" });
    expect(readFileSync(join(lib, "library.json")).equals(first)).toBe(true);
    expect(readdirSync(lib).filter((n) => n.startsWith("."))).toEqual([]);
    // a merge that fails by itself (a broken link list): the file is as it was, and nothing is left
    writeFileSync(join(lib, "bad.json"), "{");
    const bad = await write({
      script: "library",
      command: "merge",
      args: [`${LIBRARY}/bad.json`, LIBJSON],
    });
    expect(bad).toMatchObject({ ok: false, status: "failed" });
    expect(readFileSync(join(lib, "library.json")).equals(first)).toBe(true);
    expect(readdirSync(lib).filter((n) => n.startsWith("."))).toEqual([]);
    // a success shows library.json in `wrote`, not the temporary name
    const ok = await write({ script: "library", command: "merge", args: [LIST, LIBJSON] });
    expect(ok.ok && ok.stdout).toContain(`wrote ${join(lib, "library.json")}:`);
    expect(ok.ok && ok.stdout).not.toContain(".library.json.");
  });

  test("a merge waits for the argument library's lock", async () => {
    const lock = new AsyncLock();
    let release: () => void = () => {};
    const held = lock.run(() => new Promise<void>((resolve) => (release = resolve)));
    let finished = false;
    const pending = runner({ libraryLock: lock })
      .run("run_script_write", { script: "library", command: "merge", args: [LIST, LIBJSON] })
      .then((r) => {
        finished = true;
        return r;
      });
    await new Promise((r) => setTimeout(r, 400));
    expect(finished).toBe(false);
    expect(existsSync(join(project.root, LIBJSON))).toBe(false);
    release();
    await held;
    expect(await pending).toMatchObject({ ok: true });
    expect(existsSync(join(project.root, LIBJSON))).toBe(true);
  });

  test("without a bundled copy there is nothing to run", async () => {
    for (const researchSkillsDir of [null, undefined])
      expect(
        await read(
          { script: "library", command: "check", args: ["papers/aa"] },
          { researchSkillsDir }
        )
      ).toMatchObject({ ok: false, status: "unavailable" });
  });
});

describe("what is checked is what the script gets (second security review: B1, B2, B3, S-a, S-b)", () => {
  const MARK = "OUTSIDE-SECRET-MARKER";
  const leaks = (result: SciRunResult) => JSON.stringify(result).includes(MARK);
  const rejected = (result: SciRunResult, why: string) => {
    expect(result, why).toMatchObject({ ok: false, status: "rejected" });
    expect(leaks(result), `${why}: nothing of the outside is shown`).toBe(false);
  };

  /** A library.json whose card title is MARK, placed in `<outside>/other/` (its sibling `data/` is what a link points at). */
  async function outsideLibrary(): Promise<void> {
    await write({ script: "library", command: "merge", args: [LIST, LIBJSON] });
    const text = readFileSync(join(project.root, LIBJSON), "utf8").replaceAll(
      "Synthetic claim holds",
      MARK
    );
    mkdirSync(join(outside, "other", "data"), { recursive: true });
    writeFileSync(join(outside, "other", "library.json"), text);
    rmSync(join(project.root, LIBJSON));
  }

  test("B1: a link followed by .. is refused, wherever it stands (the three reproductions)", async () => {
    await outsideLibrary();
    // `data -> <outside>/other/data`: the kernel would read <outside>/other/library.json for data/../library.json
    symlinkSync(join(outside, "other", "data"), join(project.root, "data"));
    rejected(
      await read({
        script: "library",
        command: "card",
        args: ["data/../library.json", "aa:e-main"],
      }),
      "card"
    );
    rejected(
      await read({ script: "paper-argument", command: "shape", args: ["data/../library.json"] }),
      "shape"
    );
    writeFileSync(join(outside, "other", "secret.progress.md"), `# ${MARK}\n`);
    rejected(
      await read({ script: "progress", command: "check", args: ["data/../secret.progress.md"] }),
      "progress check"
    );
    // `papers/aalink -> <dataDir>/argument-library/aa`: two levels up is the data directory
    symlinkSync(join(project.root, LIBRARY, "aa"), join(project.root, "papers", "aalink"));
    mkdirSync(join(project.dataDir, "annotations"), { recursive: true });
    writeFileSync(
      join(project.dataDir, "library.json"),
      readFileSync(join(outside, "other", "library.json"))
    );
    writeFileSync(join(project.dataDir, "annotations", "x.jsonl"), `${MARK}\n`);
    for (const path of [
      "papers/aalink/../../library.json",
      "papers/aalink/../../annotations/x.jsonl",
    ])
      rejected(await read({ script: "paper-argument", command: "shape", args: [path] }), path);
    // the same holds for a link list of a merge, and for every option value
    mkdirSync(join(outside, "other", "data"), { recursive: true });
    writeFileSync(join(outside, "other", "links.json"), JSON.stringify({ papers: [], links: [] }));
    symlinkSync(join(outside, "other", "data"), join(project.root, LIBRARY, "evil"));
    rejected(
      await write({
        script: "library",
        command: "merge",
        args: [`${LIBRARY}/evil/../links.json`, LIBJSON],
      }),
      "merge list"
    );
    expect(existsSync(join(project.root, LIBJSON))).toBe(false);
    rejected(
      await read({
        script: "paper-argument",
        command: "check",
        args: ["papers/mine/argument.json", "--library", "data/../library.json"],
      }),
      "--library"
    );
    rejected(
      await read({
        script: "paper",
        command: "cites",
        args: ["papers/mine", "--root", "data/.."],
      }),
      "--root"
    );
  });

  test("a link into an allowed place, with no .., still works, and shows its real path; one into a refused place is refused", async () => {
    symlinkSync(join(project.root, "papers"), join(project.root, "plink"));
    const ok = await read({ script: "library", command: "check", args: ["plink/aa"] });
    expect(ok).toMatchObject({ ok: true });
    expect(ok.ok && ok.stdout).toBe(`ok ${join(project.root, "papers", "aa")}\n`);
    symlinkSync(join(project.root, LIBRARY), join(project.root, "alink"));
    expect(await read({ script: "library", command: "check", args: ["alink/aa"] })).toMatchObject({
      ok: true,
    });
    // into the data directory outside argument-library/, and out of the Project folder
    mkdirSync(join(project.dataDir, "annotations"), { recursive: true });
    symlinkSync(join(project.dataDir, "annotations"), join(project.root, "dlink"));
    symlinkSync(outside, join(project.root, "olink"));
    for (const path of ["dlink", "dlink/x.json", "olink", "olink/x/y"])
      rejected(await read({ script: "library", command: "check", args: [path] }), path);
    // .. segments are refused, with or without a link, in every position
    for (const path of ["papers/../papers/aa", "../x", "papers/aa/..", ".."])
      expect(await read({ script: "library", command: "check", args: [path] }), path).toMatchObject(
        { ok: false, status: "rejected", detail: expect.stringContaining("..") }
      );
  });

  test("the script is given the checked, link-resolved absolute path, not the text it was called with; names are not paths", async () => {
    const copy = copyWithLibrary("console.log(JSON.stringify(process.argv.slice(2)));\n");
    symlinkSync(join(project.root, "papers"), join(project.root, "plink"));
    const shown = async (args: string[], command: string) => {
      const r = await read({ script: "library", command, args }, { researchSkillsDir: copy });
      return r.ok ? (JSON.parse(r.stdout) as string[]) : r;
    };
    expect(
      await shown(["plink/aa", "./papers/aa", join(project.root, "papers/aa")], "check")
    ).toEqual([
      "check",
      join(project.root, "papers", "aa"),
      join(project.root, "papers", "aa"),
      join(project.root, "papers", "aa"),
    ]);
    // the card id is a name: it stays as given
    expect(await shown(["plink/aa/argument.json", "aa:e-main"], "card")).toEqual([
      "card",
      join(project.root, "papers", "aa", "argument.json"),
      "aa:e-main",
    ]);
    // a path that does not exist yet keeps its tail below the real part
    expect(await shown(["plink/new/dir"], "check")).toEqual([
      "check",
      join(project.root, "papers", "new", "dir"),
    ]);
  });

  test("writes find the same places the runner checked: absolute paths, a Project root reached through a link", async () => {
    const via = join(outside, "root-link");
    symlinkSync(project.root, via);
    const linked = (over = {}) => ({
      projectRoot: via,
      dataDir: join(via, "literatures"),
      ...over,
    });
    const init = await runner(linked()).run("run_script_write", {
      script: "progress",
      command: "init",
      args: ["proposals/demo/round-1.json"],
    });
    expect(init).toMatchObject({ ok: true });
    expect(existsSync(join(project.root, "proposals/demo/round-1.progress.md"))).toBe(true);
    const convert = await write({
      script: "proposal",
      command: "convert",
      args: [join(project.root, "proposals/canvas/round-1.canvas")],
    });
    expect(convert).toMatchObject({ ok: true });
    expect(existsSync(join(project.root, "proposals/canvas/round-1.json"))).toBe(true);
    // a link among the files beside the round (init reads the sibling rounds) refuses the write
    symlinkSync(outside, join(project.root, "proposals/demo/sibling"));
    rmSync(join(project.root, "proposals/demo/round-1.progress.md"));
    rejected(
      await write({ script: "progress", command: "init", args: ["proposals/demo/round-1.json"] }),
      "link beside the round"
    );
    expect(existsSync(join(project.root, "proposals/demo/round-1.progress.md"))).toBe(false);
    rmSync(join(project.root, "proposals/demo/sibling"));
    // a path with .. is not a way to name the same file
    rejected(
      await write({
        script: "progress",
        command: "init",
        args: ["proposals/canvas/../demo/round-1.json"],
      }),
      "init .."
    );
    // merge: the absolute spelling of the same two files
    expect(
      await write({
        script: "library",
        command: "merge",
        args: [join(project.root, LIST), join(project.root, LIBJSON)],
      })
    ).toMatchObject({ ok: true });
  });

  test("B2: a proposals folder that is itself a link, or reached through one, is checked after resolving it, and what is below is walked", async () => {
    mkdirSync(join(project.root, "rp"), { recursive: true });
    writeFileSync(join(outside, "round-1.json"), JSON.stringify({ claim: MARK }));
    mkdirSync(join(outside, "d"), { recursive: true });
    writeFileSync(join(outside, "d", "round-1.progress.md"), `# ${MARK}\n`);
    symlinkSync(join(project.root, "rp"), join(project.root, "pp"));
    symlinkSync(outside, join(project.root, "rp", "x")); // rp/x -> outside
    for (const [script, command, args] of [
      ["paper-argument", "judgements", ["pp"]],
      ["progress", "status", ["pp/"]],
      ["progress", "status", ["rp"]],
      ["paper-argument", "judgements", ["pp", "x"]],
    ] as const)
      rejected(
        await read({ script, command, args: [...args] }),
        `${script} ${command} ${args.join(" ")}`
      );
    // the folder argument itself leads out
    symlinkSync(outside, join(project.root, "pout"));
    rejected(await read({ script: "progress", command: "status", args: ["pout"] }), "pout");
    // and a link two levels down (proposals/<name>/<file>), or at the deepest read level
    rmSync(join(project.root, "rp"), { recursive: true });
    mkdirSync(join(project.root, "rp", "n"), { recursive: true });
    symlinkSync(
      join(outside, "d", "round-1.progress.md"),
      join(project.root, "rp/n/round-1.progress.md")
    );
    rejected(await read({ script: "progress", command: "status", args: ["pp"] }), "deep link");
    // a plain tree through a link is fine
    rmSync(join(project.root, "rp/n/round-1.progress.md"));
    expect(await read({ script: "progress", command: "status", args: ["pp"] })).toMatchObject({
      ok: true,
    });
  });

  test("B3: a folder argument is walked: a link inside it refuses the call, a link-free one runs; the walk has numbers", async () => {
    writeFileSync(join(outside, "leak.json"), JSON.stringify({ paper: { id: MARK } }));
    mkdirSync(join(project.root, "papers/evil"), { recursive: true });
    symlinkSync(join(outside, "leak.json"), join(project.root, "papers/evil/argument.json"));
    rejected(await read({ script: "library", command: "check", args: ["papers/evil"] }), "check");
    // a link deeper inside, and a link to something inside the Project too
    mkdirSync(join(project.root, "papers/evil2/figures/sub"), { recursive: true });
    symlinkSync(join(outside, "leak.json"), join(project.root, "papers/evil2/figures/sub/f.png"));
    rejected(await read({ script: "library", command: "check", args: ["papers/evil2"] }), "deep");
    symlinkSync(
      join(project.root, "papers/aa/argument.json"),
      join(project.root, "papers/evil2/a.json")
    );
    rmSync(join(project.root, "papers/evil2/figures"), { recursive: true });
    rejected(await read({ script: "library", command: "check", args: ["papers/evil2"] }), "inner");
    // the other folder arguments: a Paper folder (cites), a version folder (check), the outline's Paper folder
    for (const [command, args] of [
      ["cites", ["papers/evil3"]],
      ["check", ["papers/evil3/v1"]],
      ["lint-outline", ["papers/evil3/v1/outline.md"]],
    ] as const) {
      rmSync(join(project.root, "papers/evil3"), { recursive: true, force: true });
      mkdirSync(join(project.root, "papers/evil3/v1/sections"), { recursive: true });
      symlinkSync(join(outside, "leak.json"), join(project.root, "papers/evil3/v1/sections/a.tex"));
      writeFileSync(join(project.root, "papers/evil3/v1/outline.md"), "");
      rejected(await read({ script: "paper", command, args: [...args] }), `paper ${command}`);
    }
    // a Paper folder whose argument.json is the link, found from the version folder's parent
    rmSync(join(project.root, "papers/evil3"), { recursive: true });
    mkdirSync(join(project.root, "papers/evil3/v1"), { recursive: true });
    symlinkSync(join(outside, "leak.json"), join(project.root, "papers/evil3/argument.json"));
    rejected(
      await read({ script: "paper", command: "check", args: ["papers/evil3/v1"] }),
      "parent's argument.json"
    );
    // paper-argument shape / check read plain files: a link to the outside is a path outside
    rejected(
      await read({
        script: "paper-argument",
        command: "shape",
        args: ["papers/evil/argument.json"],
      }),
      "shape"
    );
  });

  test("the walk is bounded: too many entries, or nesting deeper than the limit, refuses and says so; deeper than a script reads is not looked at", async () => {
    const big = join(project.root, "papers/big");
    mkdirSync(big, { recursive: true });
    for (let i = 0; i < 5001; i++) writeFileSync(join(big, `f${i}`), "");
    const many = await read({ script: "library", command: "check", args: ["papers/big"] });
    expect(many).toMatchObject({ ok: false, status: "rejected" });
    expect(detail(many)).toMatch(/too many entries \(more than 5000\)/);
    const deep = join(project.root, "papers/deep/a/b/c");
    mkdirSync(deep, { recursive: true });
    writeFileSync(join(deep, "x"), "");
    const nested = await read({ script: "library", command: "check", args: ["papers/deep"] });
    expect(nested).toMatchObject({ ok: false, status: "rejected" });
    expect(detail(nested)).toMatch(/deeper than 3 levels/);
    // three levels are fine (a paper's figures/ folder, a version's sections/)
    mkdirSync(join(project.root, "papers/aa/figures/x"), { recursive: true });
    writeFileSync(join(project.root, "papers/aa/figures/x/f.txt"), "");
    expect(await read({ script: "library", command: "check", args: ["papers/aa"] })).toMatchObject({
      ok: true,
    });
    // proposals: the script reads proposals/<name>/<file> only, so what is deeper is not walked
    mkdirSync(join(project.root, "proposals/demo/a/b/c/d"), { recursive: true });
    symlinkSync(outside, join(project.root, "proposals/demo/a/b/c/d/e"));
    expect(
      await read({ script: "progress", command: "status", args: ["proposals"] })
    ).toMatchObject({
      ok: true,
    });
  });

  test("the walk reads entries one by one and stops at the limit: a folder far past it is refused after about limit reads", async () => {
    const big = join(project.root, "papers/big");
    mkdirSync(big, { recursive: true });
    for (let i = 0; i < 101; i++) writeFileSync(join(big, `f${i}`), "");
    let reads = 0;
    const result = await read(
      { script: "library", command: "check", args: ["papers/big"] },
      { walk: { maxEntries: 20, onRead: () => reads++ } }
    );
    expect(result).toMatchObject({ ok: false, status: "rejected" });
    expect(detail(result)).toMatch(/too many entries \(more than 20\)/);
    expect(reads).toBe(21);
    // the inner folders a strict walk looks into count towards the same total
    const nest = join(project.root, "papers/nest");
    mkdirSync(join(nest, "a/b/c"), { recursive: true });
    for (let i = 0; i < 30; i++) writeFileSync(join(nest, "a/b/c", `g${i}`), "");
    const inner = await read(
      { script: "library", command: "check", args: ["papers/nest"] },
      { walk: { maxEntries: 3, onRead: () => reads++ } }
    );
    expect(detail(inner)).toMatch(/too many entries \(more than 3\)/);
  });

  test("--root: only proposals/ (what paper-argument check lists) is walked, with or without the option; the rest of the Project is not", async () => {
    const check = (...extra: string[]) =>
      read({
        script: "paper-argument",
        command: "check",
        args: ["papers/mine/argument.json", ...extra],
      });
    // a link elsewhere in the Project is not what this command reads by listing
    symlinkSync(outside, join(project.root, "elsewhere"));
    expect(await check()).toMatchObject({ ok: true });
    expect(await check("--root", ".")).toMatchObject({ ok: true });
    expect(await check("--root", project.root)).toMatchObject({ ok: true });
    // a link in proposals/ is
    symlinkSync(outside, join(project.root, "proposals/away"));
    rejected(await check(), "no --root");
    rejected(await check("--root", "."), "--root .");
    rejected(await check("--root", `${project.root}/papers/../`), "--root with ..");
    // proposals itself as a link
    rmSync(join(project.root, "proposals/away"));
    renameSync(join(project.root, "proposals"), join(project.root, "props"));
    symlinkSync(join(project.root, "props"), join(project.root, "proposals"));
    rejected(await check(), "proposals is a link");
    // paper's --root is only the base of paths the Paper names: not walked, only placed
    expect(
      await read({ script: "paper", command: "cites", args: ["papers/mine", "--root", "."] })
    ).toMatchObject({ ok: true });
  });

  test("A1: an option given twice is refused (the check saw one, the script would use the other)", async () => {
    mkdirSync(join(project.root, "good/proposals"), { recursive: true });
    mkdirSync(join(project.root, "evil"), { recursive: true });
    mkdirSync(join(outside, "props/pp"), { recursive: true });
    writeFileSync(join(outside, "props/pp/round-1.progress.md"), `# ${MARK}\n`);
    symlinkSync(join(outside, "props"), join(project.root, "evil/proposals"));
    const check = (...extra: string[]) =>
      read({
        script: "paper-argument",
        command: "check",
        args: ["papers/mine/argument.json", ...extra],
      });
    rejected(await check("--root", "good", "--root", "evil"), "good then evil");
    rejected(await check("--root", "evil", "--root", "good"), "evil then good");
    rejected(await check("--root", "good", "--root", "good"), "the same twice");
    const twice = await check("--library", LIBJSON, "--library", LIBJSON);
    expect(twice).toMatchObject({ ok: false, status: "rejected" });
    expect(detail(twice)).toContain("twice");
    rejected(
      await read({
        script: "paper-argument",
        command: "judgements",
        args: [
          "proposals",
          "--argument",
          "papers/mine/argument.json",
          "--argument",
          "papers/mine/argument.json",
        ],
      }),
      "judgements --argument twice"
    );
    // once is fine
    expect(await check("--root", "good")).toMatchObject({ ok: true });
  });

  test.skipIf(process.platform === "win32")(
    "S-a: a link list that is a link to a FIFO (or a device) is refused without being read, and the call returns",
    async () => {
      const lib = join(project.root, LIBRARY);
      execFileSync("mkfifo", [join(lib, "pipe")]);
      symlinkSync(join(lib, "pipe"), join(lib, "pipe.json"));
      for (const list of [`${LIBRARY}/pipe.json`, `${LIBRARY}/pipe`]) {
        const result = await write({ script: "library", command: "merge", args: [list, LIBJSON] });
        expect(result, list).toMatchObject({ ok: false, status: "rejected" });
        expect(detail(result)).toContain("regular file");
      }
      // a folder as the list, too
      const folder = await write({
        script: "library",
        command: "merge",
        args: [`${LIBRARY}/aa`, LIBJSON],
      });
      expect(folder).toMatchObject({ ok: false, status: "rejected" });
      expect(readdirSync(lib).filter((n) => n.startsWith(".library.json"))).toEqual([]);
      expect(existsSync(join(lib, "library.json"))).toBe(false);
    },
    8000
  );

  test.skipIf(process.platform === "win32")(
    "S-b: a merge keeps the permission bits of the library.json it replaces, and makes a new one with the process's umask",
    async () => {
      const lib = join(project.root, LIBRARY);
      const mode = (path: string) => statSync(path).mode & 0o777;
      const merge = () => write({ script: "library", command: "merge", args: [LIST, LIBJSON] });
      expect(await merge()).toMatchObject({ ok: true });
      const mask = process.umask();
      expect(mode(join(lib, "library.json"))).toBe(0o666 & ~mask);
      for (const bits of [0o664, 0o640, 0o600]) {
        chmodSync(join(lib, "library.json"), bits);
        expect(await merge()).toMatchObject({ ok: true });
        expect(mode(join(lib, "library.json")), bits.toString(8)).toBe(bits);
      }
      // a failed merge changes nothing: same file (inode), content, mtime and permission bits; the control is a successful
      // merge, which does replace the file (new inode) and so is told apart by the same snapshot
      const snapshot = () => {
        const path = join(lib, "library.json");
        const st = statSync(path);
        return {
          ino: st.ino,
          mtime: st.mtimeMs,
          mode: st.mode & 0o777,
          text: readFileSync(path, "utf8"),
        };
      };
      chmodSync(join(lib, "library.json"), 0o640);
      const before = snapshot();
      writeFileSync(join(lib, "bad.json"), "{");
      const failed = await write({
        script: "library",
        command: "merge",
        args: [`${LIBRARY}/bad.json`, LIBJSON],
      });
      expect(failed.ok).toBe(false);
      expect(snapshot()).toEqual(before);
      expect(await merge()).toMatchObject({ ok: true });
      const after = snapshot();
      expect(after.ino).not.toBe(before.ino);
      expect(after.mode).toBe(0o640);
    }
  );
});

describe("the pinned files", () => {
  test("an edited script or one it imports is not run; an edit elsewhere does not block it", async () => {
    const copy = copyOfSciSkills();
    temp.push(join(copy, ".."));
    const ok = await read(
      { script: "library", command: "check", args: ["papers/aa"] },
      { researchSkillsDir: copy }
    );
    expect(ok).toMatchObject({ ok: true });
    // paper.mjs is not something library.mjs loads
    writeFileSync(join(copy, SCI_SCRIPTS.paper.file), "// edited\n");
    expect(
      await read(
        { script: "library", command: "check", args: ["papers/aa"] },
        { researchSkillsDir: copy }
      )
    ).toMatchObject({ ok: true });
    const bad = await read(
      { script: "paper", command: "cites", args: ["papers/mine"] },
      { researchSkillsDir: copy }
    );
    expect(bad).toMatchObject({ ok: false, status: "integrity_failed" });
    expect(bad.ok === false && "files" in bad && bad.files).toEqual([
      `${SCI_SCRIPTS.paper.file}: differs from the pinned copy`,
    ]);
    // the checker every script imports
    writeFileSync(
      join(copy, "skills/build-paper-argument/scripts/json-schema.mjs"),
      "export const validate = () => [];\n"
    );
    const checker = await read(
      { script: "library", command: "check", args: ["papers/aa"] },
      { researchSkillsDir: copy }
    );
    expect(checker).toMatchObject({ ok: false, status: "integrity_failed" });
    expect(detail(checker)).toContain("not the pinned copy");
    // the schema a script reads
    const copy2 = copyOfSciSkills();
    temp.push(join(copy2, ".."));
    writeFileSync(join(copy2, "skills/build-paper-argument/schema/argument.schema.json"), "{}\n");
    expect(
      await read(
        { script: "library", command: "check", args: ["papers/aa"] },
        { researchSkillsDir: copy2 }
      )
    ).toMatchObject({ ok: false, status: "integrity_failed" });
  });

  test("a missing file, a missing or unreadable record, and a file the record does not list all refuse", async () => {
    const copy = copyOfSciSkills();
    temp.push(join(copy, ".."));
    const request: SciRunRequest = { script: "library", command: "check", args: ["papers/aa"] };
    rmSync(join(copy, SCI_SCRIPTS.library.file));
    const missing = await read(request, { researchSkillsDir: copy });
    expect(missing).toMatchObject({ ok: false, status: "integrity_failed" });
    expect(missing.ok === false && "files" in missing && missing.files?.[0]).toContain("missing");
    const pinnedPath = join(copy, "PINNED.json");
    const pinned = JSON.parse(readFileSync(pinnedPath, "utf8")) as { files: { path: string }[] };
    const unlisted = copyOfSciSkills();
    temp.push(join(unlisted, ".."));
    const record = JSON.parse(readFileSync(join(unlisted, "PINNED.json"), "utf8")) as {
      files: { path: string }[];
    };
    record.files = record.files.filter((f) => f.path !== SCI_SCRIPTS.library.file);
    writeFileSync(join(unlisted, "PINNED.json"), JSON.stringify(record));
    const notListed = await read(request, { researchSkillsDir: unlisted });
    expect(notListed.ok === false && "files" in notListed && notListed.files?.[0]).toContain(
      "not in PINNED.json"
    );
    writeFileSync(pinnedPath, "not json");
    expect(await read(request, { researchSkillsDir: copy })).toMatchObject({
      ok: false,
      status: "integrity_failed",
      detail: expect.stringContaining("PINNED.json"),
    });
    expect(pinned.files.length).toBeGreaterThan(10);
  });

  test("the repository's own copy is untouched by all of this", async () => {
    // (a cheap guard on the tests themselves: they only ever edit temporary copies)
    const record = JSON.parse(readFileSync(join(REPO_SCI_SKILLS, "PINNED.json"), "utf8")) as {
      files: { path: string }[];
    };
    for (const name of SCI_SCRIPT_NAMES)
      expect(record.files.map((f) => f.path)).toContain(SCI_SCRIPTS[name].file);
  });
});

describe("limits and the child's world", () => {
  test("a script that does not finish is stopped at the time limit and reported as a timeout", async () => {
    const copy = copyWithLibrary(
      'process.stdout.write("started\\n");\nsetInterval(() => {}, 1000);\n'
    );
    const started = Date.now();
    const result = await read(
      { script: "library", command: "check", args: ["papers/aa"], timeoutSeconds: 1 },
      { researchSkillsDir: copy }
    );
    expect(result).toMatchObject({
      ok: false,
      status: "timeout",
      timedOut: true,
      exitCode: null,
      stdout: "started\n",
    });
    expect(Date.now() - started).toBeLessThan(15_000);
  });

  test("each stream is cut at the limit and says so; a script that fills them still ends", async () => {
    const copy = copyWithLibrary(
      `process.stdout.write("x".repeat(${SCI_OUTPUT_MAX_BYTES * 3}));\nprocess.stderr.write("€".repeat(${SCI_OUTPUT_MAX_BYTES}));\nprocess.exitCode = 3;\n`
    );
    const result = await read(
      { script: "library", command: "check", args: ["papers/aa"] },
      { researchSkillsDir: copy }
    );
    expect(result).toMatchObject({
      ok: false,
      status: "failed",
      exitCode: 3,
      stdoutTruncated: true,
      stderrTruncated: true,
    });
    if (result.ok || !("stdout" in result)) throw new Error("no streams");
    expect(Buffer.byteLength(result.stdout)).toBe(SCI_OUTPUT_MAX_BYTES);
    // three-byte characters, and a limit that is not a multiple of three: the cut falls inside a character, which is not
    // shown half (what is shown is exactly the whole characters that fit)
    expect(SCI_OUTPUT_MAX_BYTES % 3).not.toBe(0);
    expect(result.stderr).not.toContain("�");
    expect(result.stderr).toBe("€".repeat(Math.floor(SCI_OUTPUT_MAX_BYTES / 3)));
    // below the limit nothing is flagged
    const small = await read({ script: "library", command: "check", args: ["papers/aa"] });
    expect(small).toMatchObject({ stdoutTruncated: false, stderrTruncated: false });
  });

  test("the child runs in the Project folder, with this process's Node, no shell and a minimal environment, and gets stdin", async () => {
    const copy = copyWithLibrary(
      'let input = "";\nprocess.stdin.setEncoding("utf8");\nprocess.stdin.on("data", (d) => (input += d));\nprocess.stdin.on("end", () => process.stdout.write(JSON.stringify({ cwd: process.cwd(), argv: process.argv.slice(2), exec: process.execPath, env: Object.keys(process.env).sort(), stdin: input })));\n'
    );
    const result = await read(
      {
        script: "library",
        command: "check",
        args: ["papers/aa", "$(touch pwned)", "a b;c"],
        stdin: "héllo\nworld",
      },
      {
        researchSkillsDir: copy,
        env: {
          PATH: "/usr/bin",
          HOME: "/home/someone",
          ARGELANDERSPACE_TOKEN: "secret",
          ADS_DEV_KEY: "secret",
          NODE_OPTIONS: "--require /tmp/evil.js",
          LANG: "C.UTF-8",
        },
      }
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const seen = JSON.parse(result.stdout) as {
      cwd: string;
      argv: string[];
      exec: string;
      env: string[];
      stdin: string;
    };
    expect(seen.cwd).toBe(project.root);
    // no shell read them: a path with shell syntax is just a (missing) path, handed over as the absolute one that was checked
    expect(seen.argv).toEqual([
      "check",
      join(project.root, "papers/aa"),
      join(project.root, "$(touch pwned)"),
      join(project.root, "a b;c"),
    ]);
    expect(existsSync(join(project.root, "pwned"))).toBe(false);
    expect(seen.exec).toBe(process.execPath);
    expect(seen.env).toEqual(["LANG", "PATH"]);
    expect(seen.stdin).toBe("héllo\nworld");
  });

  test("a call that is stopped (Stop, a lost CLI) ends the script and answers interrupted", async () => {
    const copy = copyWithLibrary("setInterval(() => {}, 1000);\n");
    const controller = new AbortController();
    const pending = runner({ researchSkillsDir: copy }).run(
      "run_script",
      { script: "library", command: "check", args: ["papers/aa"] },
      controller.signal
    );
    setTimeout(() => controller.abort(), 300);
    expect(await pending).toMatchObject({ ok: false, status: "interrupted", exitCode: null });
    const already = new AbortController();
    already.abort();
    expect(
      await runner({ researchSkillsDir: copy }).run(
        "run_script",
        { script: "library", command: "check", args: ["papers/aa"] },
        already.signal
      )
    ).toMatchObject({ ok: false, status: "interrupted" });
  });

  test("standard input is limited in bytes, not in characters", async () => {
    // a third of the limit in characters is more than the limit in bytes once each is three bytes
    const stdin = "€".repeat(Math.floor(SCI_STDIN_MAX_BYTES / 3) + 1);
    expect(stdin.length).toBeLessThan(SCI_STDIN_MAX_BYTES);
    const request = { script: "library", command: "check", args: ["papers/aa"], stdin };
    expect(await read(request)).toMatchObject({
      ok: false,
      status: "rejected",
      detail: expect.stringContaining("bytes"),
    });
    const op = OPERATION_CATALOG.find((entry) => entry.id === "sci.run_script");
    expect(op?.params.safeParse(request).success).toBe(false);
    expect(
      op?.params.safeParse({ ...request, stdin: "€".repeat(Math.floor(SCI_STDIN_MAX_BYTES / 3)) })
        .success
    ).toBe(true);
  });

  test("the time limit is a whole number of seconds up to the maximum", async () => {
    for (const timeoutSeconds of [0, 301, 1.5])
      expect(
        await read({ script: "library", command: "check", args: ["papers/aa"], timeoutSeconds })
      ).toMatchObject({ ok: false, status: "rejected" });
  });
});

describe("the user-level log's observer", () => {
  test("every way a call can end is told once, by names and numbers only, and integrity_failed and not_started differ from a script's own exit 1", async () => {
    const seen: ExternalScriptCall[] = [];
    const observer = { script: (call: ExternalScriptCall) => void seen.push(call) };
    const run = (
      request: SciRunRequest,
      over = {},
      kind: "run_script" | "run_script_write" = "run_script"
    ) => runner({ observer, ...over }).run(kind, request);
    const check = { script: "library", command: "check", args: ["papers/aa"] };
    await run(check); // ok
    await run({ ...check, args: ["papers/nothing"] }); // the script's own exit 1
    await run({ ...check, args: ["/etc"] }); // rejected
    await run({ script: "ads", command: "search" }); // rejected, not a script of the table
    const copy = copyOfSciSkills();
    temp.push(join(copy, ".."));
    writeFileSync(join(copy, SCI_SCRIPTS.library.file), "// edited\n");
    await run(check, { researchSkillsDir: copy }); // integrity_failed
    await run(check, { researchSkillsDir: null }); // unavailable
    await run(check, { nodePath: join(outside, "no-such-node") }); // not_started
    const slow = copyWithLibrary("setInterval(() => {}, 1000);\n");
    await run({ ...check, timeoutSeconds: 1 }, { researchSkillsDir: slow }); // timeout
    const stop = new AbortController();
    stop.abort();
    await runner({ observer, researchSkillsDir: slow }).run("run_script", check, stop.signal); // interrupted
    expect(seen.map((c) => [c.script, c.command, c.status, c.exitCode])).toEqual([
      ["library", "check", "ok", 0],
      ["library", "check", "failed", 1],
      ["library", "check", "rejected", null],
      ["ads", "search", "rejected", null],
      ["library", "check", "integrity_failed", null],
      ["library", "check", "unavailable", null],
      ["library", "check", "not_started", null],
      ["library", "check", "timeout", null],
      ["library", "check", "interrupted", null],
    ]);
    // nothing but the names, the status, the exit code and the duration: no argument, path or output
    for (const call of seen)
      expect(Object.keys(call).sort()).toEqual([
        "command",
        "durationMs",
        "exitCode",
        "script",
        "status",
      ]);
    expect(JSON.stringify(seen)).not.toContain("papers");
    expect(JSON.stringify(seen)).not.toContain(project.root);
    // an observer that throws changes nothing
    const thrower = {
      script: () => {
        throw new Error("boom");
      },
    };
    expect(await runner({ observer: thrower }).run("run_script", check)).toMatchObject({
      ok: true,
    });
  });
});

describe("the three entrances give one answer", () => {
  const request: SciRunRequest = { script: "library", command: "check", args: ["papers/aa"] };
  const catalogResult = (id: "sci.run_script" | "sci.run_script_write") => {
    const op = OPERATION_CATALOG.find((entry) => entry.id === id);
    if (!op) throw new Error(id);
    return op.result;
  };

  test("catalog entries: two operations of one domain, a read and a write, no card, results match the schema", () => {
    const entries = OPERATION_CATALOG.filter((op) => op.domain === "sci");
    expect(entries.map((op) => [op.id, op.effect, op.confirm, op.navigates])).toEqual([
      ["sci.run_script", "read", "none", false],
      ["sci.run_script_write", "write", "none", false],
    ]);
  });

  test("in this process (the CLI's runtime) and through the catalog handlers", async () => {
    const runtime = createLocalOperationRuntime(
      libraryPaths(project.dataDir),
      {},
      { sciScripts: { researchSkillsDir: REPO_SCI_SKILLS, projectRoot: project.root } }
    );
    const answer = await runCatalogOperation(runtime, "sci.run_script", { ...request });
    expect(answer).toMatchObject({
      ok: true,
      exitCode: 0,
      stdout: `ok ${join(project.root, "papers/aa")}\n`,
    });
    expect(catalogResult("sci.run_script").safeParse(answer).success).toBe(true);
    const wrote = await runCatalogOperation(runtime, "sci.run_script_write", {
      script: "library",
      command: "merge",
      args: [LIST, LIBJSON],
    });
    expect(wrote).toMatchObject({ ok: true });
    expect(catalogResult("sci.run_script_write").safeParse(wrote).success).toBe(true);
    // a runtime made without the seam says so
    const bare = createLocalOperationRuntime(libraryPaths(project.dataDir));
    expect(await runCatalogOperation(bare, "sci.run_script", { ...request })).toMatchObject({
      ok: false,
      status: "unavailable",
    });
  });

  test("on a running workbench: the route answers what this process answers, a write too", async () => {
    const token = newWorkbenchToken();
    const srv = createServer({
      globalDirs: isolatedGlobalDirs(),
      dataDir: project.dataDir,
      projectRoot: project.root,
      researchSkillsDir: REPO_SCI_SKILLS,
      port: 0,
      heartbeatMs: 0,
      webDist: null,
      deps: { makeSources: () => stubSources() },
      operationToken: token,
    });
    servers.push(srv);
    const port = await srv.ready();
    const viaRoute = await runOnWorkbench(
      { port, token },
      { id: "sci.run_script", params: { ...request } }
    );
    expect(viaRoute.status).toBe(200);
    const local = await runCatalogOperation(
      createLocalOperationRuntime(
        libraryPaths(project.dataDir),
        {},
        { sciScripts: { researchSkillsDir: REPO_SCI_SKILLS, projectRoot: project.root } }
      ),
      "sci.run_script",
      { ...request }
    );
    expect(viaRoute.body).toEqual(JSON.parse(JSON.stringify(local)));
    const merged = await runOnWorkbench(
      { port, token },
      {
        id: "sci.run_script_write",
        params: { script: "library", command: "merge", args: [LIST, LIBJSON] },
      }
    );
    expect(merged.body).toMatchObject({ ok: true, exitCode: 0 });
    expect(existsSync(join(project.root, LIBJSON))).toBe(true);
    // a path the entry does not allow is an answer on the route, not a failure of it
    const refused = await runOnWorkbench(
      { port, token },
      { id: "sci.run_script", params: { script: "library", command: "check", args: ["/etc"] } }
    );
    expect(refused.status).toBe(200);
    expect(refused.body).toMatchObject({ ok: false, status: "rejected" });
    // a script or command the schema does not know is refused before anything runs
    const unknown = await runOnWorkbench(
      { port, token },
      { id: "sci.run_script", params: { script: "ads", command: "check" } }
    );
    expect(unknown.status).toBe(400);
    expect(unknown.body).toMatchObject({ ok: false, status: "unsupported" });
  });

  test("through the Copilot sci tool: the same answers, the write journaled, bad calls refused", async () => {
    const journal: unknown[] = [];
    const tool = createSciTool({
      admitting: () => true,
      sci: runner(),
      fileToolsPermission: () => "ask",
      journal: {
        lookup: () => null,
        begin: (entry) => journal.push(["begin", entry.action]),
        done: (_id, payload) => journal.push(["done", (payload as { status: string }).status]),
      },
    });
    const call = async (args: Record<string, unknown>, id = "call-1") => {
      const result = await tool.execute(
        id,
        args as never,
        undefined as never,
        undefined as never,
        undefined as never
      );
      const first = result.content[0];
      return {
        payload: JSON.parse(first && first.type === "text" ? first.text : "{}") as Record<
          string,
          unknown
        >,
        details: result.details as { status: string; action: string; tool: string },
      };
    };
    const read1 = await call({ action: "run_script", ...request });
    expect(read1.payload).toEqual(JSON.parse(JSON.stringify(await read(request))));
    expect(read1.details).toMatchObject({ tool: "sci", action: "run_script", status: "ok" });
    const failed = await call({
      action: "run_script",
      script: "library",
      command: "check",
      args: ["papers/x"],
    });
    expect(failed.payload).toMatchObject({ ok: false, status: "failed", exitCode: 1 });
    expect(failed.details.status).toBe("error");
    const merged = await call({
      action: "run_script_write",
      script: "library",
      command: "merge",
      args: [LIST, LIBJSON],
    });
    expect(merged.payload).toMatchObject({ ok: true, exitCode: 0 });
    expect(merged.details).toMatchObject({ action: "run_script_write", status: "ok" });
    expect(journal).toEqual([
      ["begin", "run_script_write"],
      ["done", "ok"],
    ]);
    expect(existsSync(join(project.root, LIBJSON))).toBe(true);
    const rejected = await call({
      action: "run_script",
      script: "library",
      command: "check",
      args: ["/etc"],
    });
    expect(rejected.details.status).toBe("rejected");
    // a write command through the read action, an unknown script, an unknown action, a stray field
    expect(
      (await call({ action: "run_script", script: "library", command: "merge", args: [] })).details
        .status
    ).toBe("unsupported");
    expect(
      (await call({ action: "run_script", script: "ads", command: "check" })).details.status
    ).toBe("unsupported");
    expect(
      (await call({ action: "run_node", script: "library", command: "check" })).details.status
    ).toBe("unsupported");
    expect((await call({ action: "run_script", ...request, path: "/x" })).details.status).toBe(
      "unsupported"
    );
    // the same operationId is not run twice (the journal of the real host answers; here the kit asks it)
    const closed = createSciTool({
      admitting: () => false,
      sci: runner(),
      fileToolsPermission: () => "ask",
    });
    const stopped = await closed.execute(
      "c",
      { action: "run_script", ...request } as never,
      undefined as never,
      undefined as never,
      undefined as never
    );
    expect(stopped.details.status).toBe("error");
  });

  test("the sci tool follows the file tools' permission at each call: off (or no file tools) refuses, ask and auto run", async () => {
    const calls = async (permission: (() => "off" | "ask" | "auto") | undefined) => {
      const tool = createSciTool({
        admitting: () => true,
        sci: runner(),
        ...(permission ? { fileToolsPermission: permission } : {}),
      });
      const result = await tool.execute(
        "c",
        { action: "run_script", ...request } as never,
        undefined as never,
        undefined as never,
        undefined as never
      );
      const first = result.content[0];
      return {
        payload: JSON.parse(first && first.type === "text" ? first.text : "{}"),
        status: (result.details as { status: string }).status,
      };
    };
    for (const permission of [() => "off" as const, undefined]) {
      const off = await calls(permission);
      expect(off.status).toBe("rejected");
      expect(off.payload).toMatchObject({ ok: false, status: "rejected" });
    }
    expect((await calls(() => "ask")).payload).toMatchObject({ ok: true });
    expect((await calls(() => "auto")).payload).toMatchObject({ ok: true });
  });

  test("a result is cut to the room the window has left, from the end, and says so", async () => {
    const copy = copyWithLibrary(
      'process.stdout.write("é".repeat(50000));\nprocess.stderr.write("e".repeat(20000));\nprocess.exitCode = 1;\n'
    );
    const run = (budget: (() => number) | undefined) =>
      createSciTool({
        admitting: () => true,
        sci: runner({ researchSkillsDir: copy }),
        fileToolsPermission: () => "ask",
        ...(budget ? { budget } : {}),
      }).execute(
        "c",
        { action: "run_script", ...request } as never,
        undefined as never,
        undefined as never,
        undefined as never
      );
    const text = async (budget: (() => number) | undefined) => {
      const first = (await run(budget)).content[0];
      return first && first.type === "text" ? first.text : "{}";
    };
    const whole = JSON.parse(await text(undefined)) as { stdout: string; stdoutTruncated: boolean };
    expect(whole.stdout.length).toBe(50000);
    expect(whole.stdoutTruncated).toBe(false);
    const room = 10_000;
    const raw = await text(() => room);
    expect(Buffer.byteLength(raw)).toBeLessThanOrEqual(room);
    const cut = JSON.parse(raw) as {
      stdout: string;
      stderr: string;
      stdoutTruncated: boolean;
      stderrTruncated: boolean;
      exitCode: number;
    };
    expect(cut.exitCode).toBe(1);
    expect(cut.stdoutTruncated).toBe(true);
    expect(cut.stdout.length).toBeGreaterThan(0);
    expect("é".repeat(cut.stdout.length)).toBe(cut.stdout); // a prefix, no half characters
    expect(cut.stderr.length).toBeGreaterThan(0);
    // a room that is more than enough changes nothing
    expect(JSON.parse(await text(() => 10_000_000))).toEqual(whole);
  });

  test("a runner that is not there answers unavailable from every entrance", async () => {
    const op = await runCatalogOperation({ library: {} as never }, "sci.run_script", {
      ...request,
    });
    expect(op).toMatchObject({ ok: false, status: "unavailable" });
  });
});
