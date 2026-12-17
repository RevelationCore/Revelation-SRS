/**
 * Where a case deadline's subject is shown in the admin app (ADR-041
 * decision 6), by subject type. A type not listed shows its id without a
 * link. The subject's own page holds its names and detail, behind its own
 * permission.
 */
const ROUTES: Readonly<Record<string, (id: string) => string>> = {
  person: (id) => `/students/${id}`,
};

export function deadlineSubjectLink(subjectType: string, subjectId: string): string | null {
  return ROUTES[subjectType]?.(subjectId) ?? null;
}
