/**
 * The argument view's pure rules on the shared schema (ticket 06): layering, kind against graph (Q29), the card form and
 * the file a draft makes, what the schema says about it (and which item), and when Save is enabled.
 */
import { createArgumentCard, isSharedArgumentFile, updateCard } from "@argelanderspace/contracts";
import { describe, expect, it } from "vitest";
import { cycleEdgeKeys } from "../src/argument/canvasModel";
import { problemLines } from "../src/argument/editText";
import { dedupeMismatches, startForm, rebaseForm, blankForm, canSave, cardLayers, cardOfForm, draftFile, figuresOf, fileProblems, formOf, kindMismatches, locateProblem, problemKind, sameForm } from "../src/argument/model";
import i18n from "../src/i18n";
import { KEY, sharedFile, withKindMismatches } from "./fixtures/argument-files";

describe("the fixture", () => {
  it("is a valid argument file, and so is the mismatch variant (the schema cannot say these)", () => {
    expect(isSharedArgumentFile(sharedFile())).toBe(true);
    expect(isSharedArgumentFile(withKindMismatches())).toBe(true);
  });
});

describe("layering: Natives at the bottom, each End where its own chain closes", () => {
  it("puts the Native on row 0 and every End above what it rests on, not on one shared top row", () => {
    const layers = cardLayers(sharedFile());
    expect(layers["n-prior"]).toBe(0);
    // m-sim rests on n-prior; r-width on m-sim; d-mech on r-width; e-main on d-mech
    expect(layers).toMatchObject({ "m-sim": 1, "r-width": 2, "d-mech": 3, "e-main": 4 });
    // e-side closes right after r-width: it is NOT lifted to the top row with the main End
    expect(layers["e-side"]).toBe(3);
    expect(layers["e-side"]).toBeLessThan(layers["e-main"]!);
  });
  it("a Native with nothing under it stays on the bottom even when it is fed (pinned first)", () => {
    const f = withKindMismatches();
    expect(cardLayers(f)["n-prior"]).toBe(0);
  });
});

describe("kind against graph", () => {
  it("a clean graph has no mismatch", () => {
    expect(kindMismatches(sharedFile())).toEqual([]);
  });
  it("reports a card nothing uses that is not an End, and a Native that other cards feed", () => {
    expect(kindMismatches(withKindMismatches())).toEqual(expect.arrayContaining([{ id: "r-loose", code: "unused_not_end" }, { id: "n-prior", code: "native_fed" }]));
    expect(kindMismatches(withKindMismatches())).toHaveLength(2);
  });
  it("an End is never a mismatch of the first kind (it is where chains close)", () => {
    expect(kindMismatches(sharedFile()).some((m) => m.id.startsWith("e-"))).toBe(false);
  });
});

describe("figures sit inside the cards that name them", () => {
  it("a Ground whose whole source is a figure id shows that figure, once; other sources show none", () => {
    const f = sharedFile();
    const card = f.arguments.find((a) => a.id === "r-width")!;
    expect(figuresOf(f, card).map((x) => x.id)).toEqual(["f-width"]);
    expect(figuresOf(f, f.arguments.find((a) => a.id === "m-sim")!)).toEqual([]);
    // "Sect. 3.1; f-width" is not a figure id by the upstream convention (one Ground per figure, the id alone)
    expect(figuresOf(f, { grounds: [{ text: "x", source: "Sect. 3.1; f-width" }] })).toEqual([]);
  });
});

describe("cycles", () => {
  it("colours only the edges inside a cycle", () => {
    const f = sharedFile();
    expect(cycleEdgeKeys(f).size).toBe(0);
    f.edges.push({ from: "d-mech", to: "r-width", role: "backing" });
    const cyc = cycleEdgeKeys(f);
    expect(cyc.size).toBe(2); // r-width -> d-mech and d-mech -> r-width
  });
});

describe("the card form", () => {
  it("round-trips a card, keeping Ground sources and End fields", () => {
    const f = sharedFile();
    for (const card of f.arguments) expect(cardOfForm(formOf(card), card.id)).toEqual(card);
  });
  it("lists are text until the card is made: sources by line, cites by word", () => {
    const form = { ...blankForm("result"), sources: "Sect. 2\n\n  Fig. 1 \n", cites: "2001MNRAS.322..231K, 2010A&A...510A..99X  x" };
    const card = cardOfForm(form, "r-x");
    expect(card.sources).toEqual(["Sect. 2", "Fig. 1"]);
    expect(card.cites).toEqual(["2001MNRAS.322..231K", "2010A&A...510A..99X", "x"]);
  });
  it("sameForm tells an untouched form from a typed one", () => {
    const card = sharedFile().arguments[2]!;
    expect(sameForm(formOf(card), formOf(card))).toBe(true);
    expect(sameForm({ ...formOf(card), title: "other" }, formOf(card))).toBe(false);
  });
});

describe("the file a draft makes", () => {
  const complete = () => ({ ...blankForm("result"), title: "A new result", claim: "New claim", warrant: "Because.", grounds: [{ text: "No digits here.", source: "" }] });
  it("a new card is appended with a fresh id of its kind; the rest of the file is untouched", () => {
    const f = sharedFile();
    const made = draftFile(f, KEY, "T", complete(), null, () => 0);
    expect(made.id).toMatch(/^r-/);
    expect(made.file.arguments).toHaveLength(f.arguments.length + 1);
    expect(made.file.arguments.slice(0, -1)).toEqual(f.arguments);
    expect(made.file.edges).toEqual(f.edges);
    expect(made.renamedFrom).toBeNull();
    expect(fileProblems(made.file)).toEqual([]);
  });
  it("a Work with no file starts from an empty one with its key and title, and only a main End makes it valid", () => {
    const end = { ...blankForm("end"), rank: "main" as const, title: "The end", claim: "C", warrant: "W", grounds: [{ text: "g", source: "" }], sentence: "S.", reader: "R" };
    const made = draftFile(null, KEY, "The paper", end, null);
    expect(made.file.paper).toEqual({ id: KEY, title: "The paper" });
    expect(fileProblems(made.file)).toEqual([]);
    const result = draftFile(null, KEY, "The paper", complete(), null);
    expect(locateProblem(fileProblems(result.file).find((p) => p.path === "/arguments")!)).toEqual({ field: "file" });
    expect(problemKind(fileProblems(result.file).find((p) => p.path === "/arguments")!)).toBe("main_count");
  });
  it("editing one card changes only that card", () => {
    const f = sharedFile();
    const card = f.arguments.find((a) => a.id === "m-sim")!;
    const made = draftFile(f, KEY, "T", { ...formOf(card), title: "Renamed" }, card.id);
    expect(made.file.arguments.map((a) => a.title)).toEqual(f.arguments.map((a) => (a.id === "m-sim" ? "Renamed" : a.title)));
    expect(made.file.edges).toEqual(f.edges);
    expect(fileProblems(made.file)).toEqual([]);
  });
  it("changing a card's kind gives it a new id with that kind's prefix, and its edges follow", () => {
    const f = sharedFile();
    const card = f.arguments.find((a) => a.id === "m-sim")!;
    const made = draftFile(f, KEY, "T", { ...formOf(card), kind: "discussion" }, card.id, () => 0.5);
    expect(made.renamedFrom).toBe("m-sim");
    expect(made.id).toMatch(/^d-/);
    expect(made.file.edges.some((e) => e.from === "m-sim" || e.to === "m-sim")).toBe(false);
    expect(made.file.edges.filter((e) => e.from === made.id || e.to === made.id)).toHaveLength(f.edges.filter((e) => e.from === "m-sim" || e.to === "m-sim").length);
    expect(fileProblems(made.file)).toEqual([]);
  });
  it("making another End main demotes the one that was main to secondary (one write, so the file stays valid)", () => {
    const f = sharedFile();
    const side = f.arguments.find((a) => a.id === "e-side")!;
    const made = draftFile(f, KEY, "T", { ...formOf(side), rank: "main" }, side.id);
    expect(made.demoted).toEqual(["e-main"]);
    expect(made.file.arguments.find((a) => a.id === "e-main")!.rank).toBe("secondary");
    expect(made.file.arguments.find((a) => a.id === "e-side")!.rank).toBe("main");
    expect(fileProblems(made.file)).toEqual([]);
  });
  it("a card made an End while other cards use it is refused: an edge cannot start at an End", () => {
    const f = sharedFile();
    const card = f.arguments.find((a) => a.id === "d-mech")!;
    const made = draftFile(f, KEY, "T", { ...formOf(card), kind: "end", rank: "side", sentence: "S", reader: "R" }, card.id, () => 0.5);
    expect(fileProblems(made.file).some((p) => problemKind(p) === "edge_end")).toBe(true);
  });
  it("is what the operations make: the same edit through the tool's pure functions gives the same file (ADR 0005 parity)", () => {
    const f = sharedFile();
    // a new card: createArgumentCard with the same id
    const form = complete();
    const page = draftFile(f, KEY, "T", form, null, () => 0.25);
    const card = cardOfForm(form, page.id);
    const tool = createArgumentCard(f, card, page.id);
    expect(tool.ok && tool.file).toEqual(page.file);
    // an existing card: updateCard with the whole card as the patch
    const m = f.arguments.find((a) => a.id === "r-width")!;
    const edited = { ...formOf(m), claim: "Edited claim.", warrantImplicit: false };
    const pageEdit = draftFile(f, KEY, "T", edited, m.id);
    const { id: _id, ...patch } = cardOfForm(edited, m.id);
    const toolEdit = updateCard(f, m.id, patch);
    expect(toolEdit.ok && toolEdit.file).toEqual(pageEdit.file);
  });
});

describe("what the schema says, and which item", () => {
  const t = i18n.getFixedT("en");
  it("names the field of each problem and words the common ones", () => {
    const f = sharedFile();
    const card = f.arguments.find((a) => a.id === "r-width")!;
    const form = formOf(card);
    form.title = "x".repeat(90);
    form.warrant = "";
    form.grounds = [{ text: "It is 29 pc.", source: "" }, { text: " ", source: "" }];
    form.cites = "2001MNRAS";
    const lines = problemLines(t, fileProblems(draftFile(f, KEY, "T", form, card.id).file));
    expect(lines.join("\n")).toMatch(/Title: too long/);
    expect(lines.join("\n")).toMatch(/Warrant: cannot be empty/);
    expect(lines.join("\n")).toMatch(/Grounds item 1: states a number, so it needs a source/);
    expect(lines.join("\n")).toMatch(/Grounds item 2, text: cannot be empty/);
    expect(lines.join("\n")).toMatch(/cites item 1: not a 19-character ADS bibcode/);
    // the validator repeats a fault it finds by two rules (an empty Warrant): one line, not two
    expect(lines.filter((l) => l.startsWith("Warrant")).length).toBe(1);
  });
  it("locates a problem's JSON pointer", () => {
    expect(locateProblem({ path: "/arguments/3/grounds/1/source" })).toEqual({ field: "ground", index: 1, part: "source" });
    expect(locateProblem({ path: "/arguments/0/grounds" })).toEqual({ field: "grounds" });
    expect(locateProblem({ path: "/arguments/2/cites/0" })).toEqual({ field: "cite", index: 0 });
    expect(locateProblem({ path: "/arguments/2/sentence" })).toEqual({ field: "sentence" });
    expect(locateProblem({ path: "/arguments" })).toEqual({ field: "file" });
  });
});

describe("when Save is enabled", () => {
  const ok = { problems: [], dirty: true, busy: false, conflicted: false, unavailable: false };
  it("only for a valid, changed draft with nothing waiting, no conflict and a file that can be written", () => {
    expect(canSave(ok)).toBe(true);
    expect(canSave({ ...ok, problems: [{}] })).toBe(false);
    expect(canSave({ ...ok, dirty: false })).toBe(false);
    expect(canSave({ ...ok, busy: true })).toBe(false);
    expect(canSave({ ...ok, conflicted: true })).toBe(false);
    expect(canSave({ ...ok, unavailable: true })).toBe(false);
  });
});

describe("re-applying a draft after the card moved on", () => {
  it("keeps what the person changed and takes the new value of what they did not touch", () => {
    const before = sharedFile().arguments.find((a) => a.id === "m-sim")!;
    const now = { ...before, title: "Their title", claim: "Their claim" };
    const mine = { ...formOf(before), claim: "My claim" };
    const out = rebaseForm(mine, before, now).form;
    expect(out.claim).toBe("My claim");
    expect(out.title).toBe("Their title");
    expect(rebaseForm(mine, before, null).form).toBe(mine);
  });
  it("a field both sides changed keeps the person's text and is marked with what the other side wrote", () => {
    const before = sharedFile().arguments.find((a) => a.id === "m-sim")!;
    const now = { ...before, claim: "Their claim", warrant: "Their warrant" };
    const mine = { ...formOf(before), claim: "My claim" };
    const out = rebaseForm(mine, before, now);
    expect(out.form.claim).toBe("My claim");
    expect(out.clashes).toEqual({ claim: "Their claim" });
    // the field only they changed is taken, not marked
    expect(out.form.warrant).toBe("Their warrant");
    // both wrote the same: nothing to show
    expect(rebaseForm({ ...mine, claim: "Their claim" }, before, now).clashes).toEqual({});
  });
});

describe("the id a draft announces is the id it saves", () => {
  it("uses the reserved id for a kind change and for a new card, as long as it is free", () => {
    const file = sharedFile();
    const base = file.arguments.find((a) => a.id === "m-sim")!;
    const form = { ...formOf(base), kind: "result" as const };
    const made = draftFile(file, file.paper.id, "T", form, base.id, undefined, "r-reserved");
    expect(made.id).toBe("r-reserved");
    expect(made.renames).toEqual([{ from: "m-sim", to: "r-reserved" }]);
    // a taken id is not reused
    const taken = draftFile(file, file.paper.id, "T", form, base.id, undefined, "e-main");
    expect(taken.id).not.toBe("e-main");
    // a new card
    expect(draftFile(file, file.paper.id, "T", blankForm("result"), null, undefined, "r-new").id).toBe("r-new");
  });
});

describe("a hint the check already says is counted once", () => {
  it("drops the local hint when the check names the card with the same line", () => {
    const mismatches = [
      { id: "r-a", code: "unused_not_end" as const },
      { id: "n-b", code: "native_fed" as const },
      { id: "r-c", code: "unused_not_end" as const },
    ];
    const findings = [
      { message: "argument.json: nothing uses r-a", cards: ["r-a"] },
      { message: "n-b is a native card, but other cards of the paper feed it: its Grounds ...", cards: ["n-b"] },
    ];
    expect(dedupeMismatches(mismatches, findings)).toEqual([{ id: "r-c", code: "unused_not_end" }]);
    expect(dedupeMismatches(mismatches, [])).toEqual(mismatches);
  });
});

describe("a Work's first card", () => {
  it("starts as the main End, and that form is the unchanged one (nothing typed yet)", () => {
    expect(startForm(true)).toMatchObject({ kind: "end", rank: "main" });
    expect(startForm(false).kind).toBe("result");
  });
});
