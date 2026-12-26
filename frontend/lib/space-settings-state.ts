
export function managedSpace<T extends { id: string }>(
  spaces: readonly T[],
  target: string | null,
): T | undefined {
  return target ? spaces.find((space) => space.id === target) : undefined;
}

export function filterManagedSpaces<T extends { name: string; archived: boolean }>(
  spaces: readonly T[],
  search: string,
  filter: "active" | "archived" | "all",
): T[] {
  const term = search.trim().toLocaleLowerCase();
  return spaces.filter(
    (space) =>
      (filter === "all" || space.archived === (filter === "archived")) &&
      (!term || space.name.toLocaleLowerCase().includes(term)),
  );
}

export type GrantDraft<A extends string = string> = {
  subject_type: "user" | "group";
  subject_id: string;
  actions: A[];
};


export function updateGrant<A extends string>(
  grants: readonly GrantDraft<A>[],
  subjectType: "user" | "group",
  subjectId: string,
  actions: readonly A[],
  allowed: readonly A[],
): GrantDraft<A>[] {
  if (!subjectId) return [...grants];
  const rest = grants.filter(
    (grant) => grant.subject_type !== subjectType || grant.subject_id !== subjectId,
  );
  const selected = [...new Set(actions)].filter((action) => allowed.includes(action));
  return selected.length
    ? [...rest, { subject_type: subjectType, subject_id: subjectId, actions: selected }]
    : rest;
}
