/**
 * The Work merge's note in the argument library (sci-skills-alignment ticket 07): every outcome in both languages, the
 * references told in the confirmation cards' words with counts that are not known said as "not known" / "at least" (never
 * zero), and notes written by earlier versions (`moved`) still shown.
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ArgumentGraphMergeNote } from "@argelanderspace/contracts";
import i18n from "../src/i18n";
import { MergeNoteList } from "../src/library/MergeNotes";

const base = {
  absorbed_id: "doi:10.1/c",
  survivor_id: "doi:10.1/a",
  absorbed_file: "argument-library/c2001",
  survivor_file: "argument-library/a2001",
  absorbed_key: "c2001",
  survivor_key: "a2001",
} as const;
const show = (n: ArgumentGraphMergeNote) => {
  const { container } = render(<MergeNoteList notes={[n]} uiId="t-note" />);
  return container.querySelector("[data-ui='t-note']") as HTMLElement;
};

beforeEach(async () => {
  await i18n.changeLanguage("en");
});
afterEach(cleanup);

describe("every outcome says what happened and where the folder is", () => {
  const cases: [ArgumentGraphMergeNote, RegExp][] = [
    [{ ...base, outcome: "inherited", survivor_file: "argument-library/c2001" }, /took over the one of doi:10\.1\/c/],
    [{ ...base, outcome: "adopted" }, /A copy of the graph of doi:10\.1\/c was made/],
    [{ ...base, outcome: "kept_survivor" }, /both had an argument graph/],
    [{ ...base, outcome: "kept_survivor", survivor_unreadable: true }, /could not be read, so it was not replaced/],
    [{ ...base, outcome: "left_in_place", error: "survivor_folder_exists" }, /none was copied/],
    [{ ...base, outcome: "transfer_failed", error: "write_failed" }, /could not be copied/],
    [{ ...base, outcome: "legacy_left", survivor_file: "" }, /old format.*never moved/],
    [{ ...base, outcome: "legacy_left", survivor_file: "", error: "absorbed_unreadable" }, /old format that could not be read/],
    [{ ...base, outcome: "moved" }, /was moved to doi:10\.1\/a/],
  ];
  for (const [note, text] of cases) {
    it(`${note.outcome}${note.error ? `/${note.error}` : ""}${note.survivor_unreadable ? "/unreadable" : ""} in English and Chinese`, async () => {
      expect(show(note).textContent).toMatch(text);
      cleanup();
      await i18n.changeLanguage("zh-CN");
      const zh = show(note).textContent ?? "";
      expect(zh).toMatch(/并入/);
      expect(zh).not.toContain("library.graphMerge"); // no key shown for want of a translation
      expect(zh).toMatch(/[一-龥]/);
    });
  }

  it("the folder that stays is shown; after `moved` (old record) it is not", () => {
    expect(show({ ...base, outcome: "kept_survivor" }).querySelector(".merge-note-file")?.textContent).toBe(
      "argument-library/c2001"
    );
    cleanup();
    expect(show({ ...base, outcome: "moved" }).querySelector(".merge-note-file")).toBeNull();
  });

  it("an inherited key that hides the survivor's own old-format graph says so, with its count and where it is (en and zh)", async () => {
    const note = { ...base, outcome: "inherited", survivor_legacy_hidden: true, survivor_legacy_arguments: 3, survivor_legacy_file: "argument-graphs/doi%3A10.1%2Fa.json" } as ArgumentGraphMergeNote;
    const row = show(note);
    expect(row.textContent).toMatch(/also has an argument graph of its own in the old format \(3 arguments\)/);
    expect(row.textContent).toMatch(/still on disk and was not touched/);
    expect(row.querySelector("[data-ui='t-note-legacy-hidden']")).not.toBeNull();
    expect(row.textContent).toContain("argument-graphs/doi%3A10.1%2Fa.json");
    cleanup();
    expect(show({ ...note, survivor_legacy_arguments: undefined }).textContent).toMatch(/\(it could not be read\)/);
    cleanup();
    await i18n.changeLanguage("zh-CN");
    const zh = show(note).textContent ?? "";
    expect(zh).toMatch(/旧格式的论证图（3 条论证）/);
    expect(zh).toMatch(/旧文件仍在磁盘上/);
  });

  it("processing_failed has its own sentence (no claim that the copy failed or that the original is intact), and a note without a folder shows something recognisable", async () => {
    const note = { ...base, outcome: "transfer_failed", error: "processing_failed", absorbed_file: "", absorbed_key: null } as ArgumentGraphMergeNote;
    const row = show(note);
    expect(row.textContent).toMatch(/failed unexpectedly/);
    expect(row.textContent).not.toMatch(/could not be copied/);
    expect(row.querySelector(".merge-note-file")?.textContent).toMatch(/no folder: doi:10\.1\/c has no cite key/);
    cleanup();
    await i18n.changeLanguage("zh-CN");
    const zh = show(note).textContent ?? "";
    expect(zh).toMatch(/意外失败/);
    expect(zh).not.toMatch(/未能复制|完好/);
    cleanup();
    expect(show({ ...base, outcome: "transfer_failed", error: "absorbed_unreadable" }).textContent).toMatch(/原样留在磁盘上/);
  });

  it("a fixed cause for each error, never the raw kind", () => {
    for (const error of ["absorbed_unreadable", "survivor_name_unusable", "write_failed", "name_collision", "survivor_folder_exists", "schema_invalid", "processing_failed"] as const) {
      const text = show({ ...base, outcome: "left_in_place", error }).textContent ?? "";
      expect(text).not.toContain(error);
      cleanup();
    }
  });

  it("only a failure is shown in the error colour; every other outcome uses the neutral note style, and `failed` does not use the page-wide .error class", () => {
    const failed = show({ ...base, outcome: "transfer_failed", error: "write_failed", impact: { state: "not_member", broken: 1 } });
    expect(failed.className).not.toMatch(/\berror\b/);
    expect(failed.querySelector(".import-result-err")).not.toBeNull();
    cleanup();
    for (const outcome of ["adopted", "kept_survivor", "left_in_place", "inherited"] as const) {
      const row = show({ ...base, outcome, error: outcome === "left_in_place" ? "survivor_folder_exists" : undefined, skipped_files: outcome === "adopted" ? 1 : undefined, impact: { state: "not_member", broken: 1 } });
      expect(row.querySelector(".import-result-err"), outcome).toBeNull();
      expect(row.querySelector(".merge-note-impact")?.className, outcome).toContain("import-result-note");
      cleanup();
    }
  });

  it("an adopted note says which path is the original and which the copy; the errno category is shown", () => {
    const row = show({ ...base, outcome: "adopted", absorbed_file: "argument-library/c2001", survivor_file: "argument-library/a2001" });
    expect(row.textContent).toContain("Original (not shown): argument-library/c2001");
    expect(row.textContent).toContain("argument-library/a2001");
    expect(row.textContent).toMatch(/Copy \(now .*graph\): argument-library\/a2001/);
    cleanup();
    expect(show({ ...base, outcome: "transfer_failed", error: "write_failed", code: "EACCES" }).textContent).toContain("System error: EACCES");
  });

  it("the old-format survivor, the kept own graph of a failed transfer, and an unreadable inherited folder each get their own sentence", () => {
    expect(show({ ...base, outcome: "kept_survivor", survivor_graph: "old" }).textContent).toContain("old format");
    cleanup();
    expect(show({ ...base, outcome: "transfer_failed", error: "absorbed_unreadable", survivor_graph: "new" }).textContent).toContain("keeps its own graph");
    cleanup();
    expect(show({ ...base, outcome: "inherited", error: "absorbed_unreadable" }).textContent).toContain("it cannot be read");
  });

  it("copied entries that were not plain files are counted, singular and plural", () => {
    expect(show({ ...base, outcome: "adopted", skipped_files: 1 }).textContent).toContain("1 entry of its figures/");
    cleanup();
    expect(show({ ...base, outcome: "adopted", skipped_files: 3 }).textContent).toContain("3 entries of its figures/");
  });
});

describe("the references that name the absorbed key", () => {
  const impactText = (impact: ArgumentGraphMergeNote["impact"]) =>
    show({ ...base, outcome: "kept_survivor", impact }).querySelector(".merge-note-impact")?.textContent ?? null;

  it("counts places, links and Audit Notes with plural forms, and says they are not rewritten", () => {
    expect(impactText({ state: "member", broken: 2, links: 1, notes: 3 })).toBe(
      "References are not rewritten. These name c2001 or its cards, and no Work shows that folder now: 2 places in proposals and Papers, 1 link, 3 Audit Notes, its entry in the link list's papers (it is a member of the Argument Library)."
    );
    cleanup();
    expect(impactText({ state: "not_member", broken: 1 })).toContain("1 place in proposals and Papers");
  });

  it("a count that could not be made is 'not known' (state unknown) or 'at least' (unreadable files), never zero", () => {
    expect(impactText({ state: "unknown" })).toBe("How many references name the cards of c2001 could not be found out.");
    cleanup();
    expect(impactText({ state: "not_member", broken: 2, unreadable: 1 })).toMatch(/2 places.*1 file could not be read, so there may be more/);
    cleanup();
    expect(impactText({ state: "not_member", unreadable: 2 })).toMatch(/2 files could not be read, so there may be more/);
  });

  it("nothing is said when nothing cites it and it is not a member; a member always says it is one (its own entry in papers names the key)", () => {
    expect(impactText({ state: "not_member" })).toBeNull();
    cleanup();
    expect(impactText({ state: "member", broken: 0 })).toContain("it is a member of the Argument Library");
  });

  it("in Chinese, with the same counts", async () => {
    await i18n.changeLanguage("zh-CN");
    expect(impactText({ state: "member", broken: 2, links: 1, notes: 3 })).toBe(
      "引用不会被改写。引用了 c2001 或它的卡片的有：提案与 Paper 里的 2 处、1 条连接、3 条 Audit Note、链接清单 papers 里它自己的成员项（它是论证库成员）；现在没有任何 Work 展示那个文件夹。"
    );
  });
});
