import type { PeopleResolveResult, PolicyMember } from "@/lib/contracts.gen";





export type Origin = Map<string, string>;


export function addUsers(value: PolicyMember[], ids: string[]): PolicyMember[] {
  const have = new Set(value.filter((m) => m.kind === "user").map((m) => m.id));
  const next = [...value];
  for (const id of ids) {
    if (have.has(id)) continue;
    have.add(id);
    next.push({ kind: "user", id });
  }
  return next;
}

export function removeMember(value: PolicyMember[], m: PolicyMember): PolicyMember[] {
  return value.filter((x) => !(x.kind === m.kind && x.id === m.id));
}


export function addedRows(
  value: PolicyMember[],
  origin: Origin,
  q: string,
  names: (m: PolicyMember) => string,
): { groups: PolicyMember[]; users: { id: string; via?: string }[] } {
  const needle = q.trim().toLowerCase();
  const hit = value.filter((m) => !needle || names(m).toLowerCase().includes(needle));
  return {
    groups: hit.filter((m) => m.kind === "group"),
    users: hit
      .filter((m) => m.kind === "user")
      .map((m) => {
        const via = origin.get(m.id);
        return via ? { id: m.id, via } : { id: m.id };
      }),
  };
}


export function pastedIds(result: PeopleResolveResult, includeOutside: boolean): string[] {
  const outside = new Set(result.outside ?? []);
  return (result.found ?? [])
    .map((p) => p.user_id)
    .filter((id) => includeOutside || !outside.has(id));
}
