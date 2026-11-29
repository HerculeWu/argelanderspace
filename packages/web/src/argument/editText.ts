/**
 * Words for what an edit can be refused with: the pure edits' rejections (contracts `argument-library-edit.ts`) and the
 * schema problems of a file, said so a person can act on them. Nothing here decides anything.
 */
import type { CardEditRejection, SharedArgumentProblem } from "@argelanderspace/contracts";
import type { TFunction } from "i18next";
import { type ProblemField, ROLE_NAME, locateProblem, problemKind } from "./model";

/** The name of the field a problem is about, as the panel's labels write it. */
export function fieldLabel(t: TFunction, field: ProblemField): string {
  switch (field.field) {
    case "file":
      return t("argument.problem.file");
    case "ground":
      return field.part === "item" ? t("argument.problem.groundItem", { n: field.index + 1 }) : t("argument.problem.groundPart", { n: field.index + 1, part: field.part === "text" ? t("argument.problem.text") : t("argument.problem.source") });
    case "cite":
      return t("argument.problem.citeItem", { n: field.index + 1 });
    case "other":
      return t("argument.problem.other");
    case "claim":
    case "warrant":
    case "backing":
    case "qualifier":
    case "rebuttal":
      return field.field[0]!.toUpperCase() + field.field.slice(1);
    case "grounds":
      return "Grounds";
    case "cites":
      return "cites";
    case "sources":
      return "sources";
    case "sentence":
      return "Sentence";
    default:
      return t(`argument.problem.fields.${field.field}` as "argument.problem.fields.title");
  }
}

/** One problem as a line: which field, and what is wrong (the common faults in the page's language, the rest as the validator wrote them). */
export function problemText(t: TFunction, problem: SharedArgumentProblem): string {
  const where = fieldLabel(t, locateProblem(problem));
  switch (problemKind(problem)) {
    case "empty":
      return t("argument.problem.empty", { field: where });
    case "needs_source":
      return t("argument.problem.needsSource", { field: where });
    case "title_long":
      return t("argument.problem.titleLong", { field: where, detail: problem.message });
    case "bad_bibcode":
      return t("argument.problem.badBibcode", { field: where });
    case "needs_end_field":
      return t("argument.problem.needsEndField", { field: where, detail: problem.message });
    case "main_count":
      return t("argument.problem.mainCount");
    case "id_prefix":
      return t("argument.problem.idPrefix");
    case "edge_end":
      return t("argument.problem.edgeEnd");
    default:
      return t("argument.problem.raw", { field: where, message: problem.message });
  }
}

/** The problems as distinct lines (the validator repeats a fault it finds by two rules, e.g. an empty Warrant). */
export function problemLines(t: TFunction, problems: readonly SharedArgumentProblem[]): string[] {
  return [...new Set(problems.map((p) => problemText(t, p)))];
}

/** One sentence per reason a refused edit gives. */
export function rejectionMessages(t: TFunction, rejection: CardEditRejection): string[] {
  switch (rejection.code) {
    case "not_found":
      return [t("argument.edit.notFoundArg")];
    case "self_loop":
      return [t("argument.edit.selfLoop")];
    case "duplicate_edge":
      return [t("argument.edit.duplicateEdge", { role: ROLE_NAME[rejection.role] })];
    case "edge_not_found":
      return [t("argument.edit.edgeGone")];
    case "duplicate_id":
      return [t("argument.edit.duplicateId", { id: rejection.id })];
    case "invalid":
      return [t("argument.edit.invalidIntro"), ...problemLines(t, rejection.problems), ...(rejection.more > 0 ? [t("argument.problem.more", { n: rejection.more })] : [])];
  }
}

/** The server's 400 (the validator's problem list, or the `paper.id` rule) behind a plain lead-in. */
export const serverInvalidText = (t: TFunction, problems: readonly SharedArgumentProblem[], more: number, detail: string): string[] =>
  problems.length > 0 ? [t("argument.edit.invalidIntro"), ...problemLines(t, problems), ...(more > 0 ? [t("argument.problem.more", { n: more })] : [])] : [t("argument.edit.invalidIntro"), ...(detail ? [detail] : [])];
