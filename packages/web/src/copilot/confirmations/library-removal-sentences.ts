/**
 * What removing a member of the argument library takes with it, in words: the one place the sentences are put together, used
 * by the Copilot's confirmation card (`argument-library-remove.tsx`) and the Library page's own removal dialog
 * (`argument-library/MemberDialogs.tsx`), so every entrance tells a removal the same way. A count of references that could not be
 * read is "at least" or "not known", never zero.
 */
export interface RemovalFacts {
  links: number;
  notes: number;
  references: { known: number; unknown: number };
  work: { id: string; title: string } | null;
  /** The literature library could not be read, so whether a Work carries the key is not known. */
  workUnknown: boolean;
}

type T = (key: string, options?: Record<string, unknown>) => string;

export function removalSentences(facts: RemovalFacts, t: T): { work: string | null; scope: string; references: string } {
  const { known, unknown } = facts.references;
  const files = t("copilot.confirmation.libraryMemberFiles", { count: unknown });
  return {
    work: facts.work
      ? t("copilot.confirmation.libraryMemberWork", { title: facts.work.title || facts.work.id })
      : facts.workUnknown
        ? t("copilot.confirmation.libraryMemberWorkUnknown")
        : null,
    scope: t("copilot.confirmation.libraryMemberScope", {
      links: t("copilot.confirmation.libraryMemberLinks", { count: facts.links }),
      notes: t("copilot.confirmation.libraryMemberNotes", { count: facts.notes }),
    }),
    references:
      unknown === 0
        ? t("copilot.confirmation.libraryMemberReferences", { count: known })
        : known === 0
          ? t("copilot.confirmation.libraryMemberReferencesUnknownOnly", { files })
          : t("copilot.confirmation.libraryMemberReferencesUnknown", { count: known, files }),
  };
}
