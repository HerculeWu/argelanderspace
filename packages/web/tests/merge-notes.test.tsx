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

  it("a fixed cause for each error, never the raw kind", () => {
    for (const error of ["absorbed_unreadable", "survivor_name_unusable", "write_failed", "name_collision", "survivor_folder_exists"] as const) {
      const text = show({ ...base, outcome: "left_in_place", error }).textContent ?? "";
      expect(text).not.toContain(error);
      cleanup();
    }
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
      "References are not rewritten. 2 places in proposals and Papers, 1 link, 3 Audit Notes name the cards of c2001, and no Work shows that folder now."
    );
    cleanup();
    expect(impactText({ state: "not_member", broken: 1 })).toContain("1 place in proposals and Papers name");
  });

  it("a count that could not be made is 'not known' (state unknown) or 'at least' (unreadable files), never zero", () => {
    expect(impactText({ state: "unknown" })).toBe("How many references name the cards of c2001 could not be found out.");
    cleanup();
    expect(impactText({ state: "not_member", broken: 2, unreadable: 1 })).toMatch(/2 places.*at least that many \(1 file could not be read\)/);
    cleanup();
    expect(impactText({ state: "not_member", unreadable: 2 })).toMatch(/at least that many \(2 files could not be read\)/);
  });

  it("nothing is said when nothing cites it (no 'no references' line)", () => {
    expect(impactText({ state: "not_member" })).toBeNull();
    cleanup();
    expect(impactText({ state: "member", broken: 0 })).toBeNull();
  });

  it("in Chinese, with the same counts", async () => {
    await i18n.changeLanguage("zh-CN");
    expect(impactText({ state: "member", broken: 2, links: 1, notes: 3 })).toBe(
      "引用不会被改写。提案与 Paper 里的 2 处、1 条连接、3 条 Audit Note写着 c2001 的卡片，而现在没有任何 Work 展示那个文件夹。"
    );
  });
});
