/**
 * The table of runnable research-skill scripts (`sci-scripts.ts`, sci-skills-alignment ticket 03) against the scripts it
 * describes in the pinned copy at the repository root: the commands each one has, which of them write a file, and the
 * files each one loads (the set that is checked against `PINNED.json` before it runs). A later pinned commit that adds a
 * command, a writing command or an import makes this test fail until the table is read again; it does not open anything
 * by itself.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  SCI_READ_COMMANDS,
  SCI_SCRIPT_NAMES,
  SCI_SCRIPTS,
  SCI_WRITE_COMMANDS,
  SCI_WRITE_SCRIPT_NAMES,
  sciCommandEffect,
} from "../src/index.js";

const ROOT = fileURLToPath(new URL("../../../sci-skills/", import.meta.url));
const source = (file: string) => readFileSync(join(ROOT, file), "utf8");

/** The relative files a script loads: the `.mjs` it imports and the files it names with `new URL(…, import.meta.url)`. */
function loads(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  const text = source(file);
  const here = dirname(file);
  const relative = (path: string) => resolve("/", here, path).slice(1);
  for (const m of text.matchAll(/^import\s[^;]*?from\s+"(\.[^"]+)"/gms))
    loads(relative(m[1] as string), seen);
  for (const m of text.matchAll(/new URL\("([^"]+)",\s*import\.meta\.url\)/g))
    seen.add(relative(m[1] as string));
  return seen;
}

const WRITE_CALL =
  /\b(writeFileSync|appendFileSync|mkdirSync|renameSync|unlinkSync|rmSync|copyFileSync|createWriteStream|writeFile|rename)\(/g;

describe("the table of runnable scripts", () => {
  it("names exactly the five scripts, and not find-papers' ads", () => {
    expect([...SCI_SCRIPT_NAMES]).toEqual([
      "library",
      "proposal",
      "progress",
      "paper-argument",
      "paper",
    ]);
    expect(SCI_SCRIPT_NAMES as readonly string[]).not.toContain("ads");
  });

  for (const name of SCI_SCRIPT_NAMES) {
    const entry = SCI_SCRIPTS[name];
    describe(name, () => {
      it("is at the path the table says", () => {
        expect(existsSync(join(ROOT, entry.file))).toBe(true);
      });

      it("has exactly the commands of its own CLI entry", () => {
        const text = source(entry.file);
        const dispatched = [...text.matchAll(/command === "([a-z-]+)"/g)].map((m) => m[1]);
        expect(Object.keys(entry.commands).sort()).toEqual([...new Set(dispatched)].sort());
      });

      it("loads exactly the files the table lists (all of them pinned)", () => {
        const found = [...loads(entry.file)].sort();
        expect([...entry.loads].sort()).toEqual(found);
        const pinned = JSON.parse(source("PINNED.json")) as { files: { path: string }[] };
        const paths = new Set(pinned.files.map((f) => f.path));
        for (const file of entry.loads) expect(paths.has(file), file).toBe(true);
      });

      it("writes a file only in the commands the table marks as writing, and starts nothing and asks no network", () => {
        const writers = Object.values(entry.commands).filter((effect) => effect === "write").length;
        // every file the script loads is held to the same: what it imports may not write or reach out either
        let writes = 0;
        for (const file of entry.loads.filter((f) => f.endsWith(".mjs"))) {
          const text = source(file);
          const own = file === entry.file;
          const count = [...text.replace(/^import .*$/gm, "").matchAll(WRITE_CALL)].length;
          // an imported script's own write commands are not this script's commands
          if (own) writes = count;
          else
            expect(count, `${file} imported by ${entry.file}`).toBe(
              Object.values(
                Object.values(SCI_SCRIPTS).find((s) => s.file === file)?.commands ?? {}
              ).filter((effect) => effect === "write").length
            );
          expect(text, file).not.toMatch(
            /node:(child_process|net|http|https|dgram|tls|dns|worker_threads)/
          );
          expect(text, file).not.toMatch(/\bfetch\(|XMLHttpRequest|process\.env|homedir\(/);
        }
        expect(writes).toBe(writers);
      });
    });
  }

  it("marks exactly library merge, progress init and proposal convert as writing", () => {
    const writes = SCI_SCRIPT_NAMES.flatMap((name) =>
      Object.entries(SCI_SCRIPTS[name].commands)
        .filter(([, effect]) => effect === "write")
        .map(([command]) => `${name} ${command}`)
    );
    expect(writes.sort()).toEqual(["library merge", "progress init", "proposal convert"]);
    expect([...SCI_WRITE_COMMANDS].sort()).toEqual(["convert", "init", "merge"]);
    expect([...SCI_WRITE_SCRIPT_NAMES].sort()).toEqual(["library", "progress", "proposal"]);
    expect([...SCI_READ_COMMANDS].sort()).toEqual(
      [
        "align",
        "card",
        "check",
        "cites",
        "fingerprint",
        "judgements",
        "lint-outline",
        "shape",
        "status",
        "uses",
      ].sort()
    );
  });

  it("tells the effect of a pair, and nothing for one that is not in the table", () => {
    expect(sciCommandEffect("library", "merge")).toBe("write");
    expect(sciCommandEffect("library", "check")).toBe("read");
    expect(sciCommandEffect("paper", "merge")).toBeNull();
    expect(sciCommandEffect("ads", "search")).toBeNull();
    expect(sciCommandEffect("constructor", "check")).toBeNull();
    expect(sciCommandEffect("library", "__proto__")).toBeNull();
  });
});
