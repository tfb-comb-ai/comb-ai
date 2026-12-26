




import { translate } from "@/i18n/runtime";
import type {
  AccessGrantProblem,
  AccessGroupView,
  PolicyMember,
  RowPolicyChoice,
} from "./contracts.gen";


export function splitMembers(members: readonly PolicyMember[] | null | undefined): {
  users: string[];
  groups: string[];
} {
  const list = members ?? [];
  return {
    users: list.filter((m) => m.kind === "user").map((m) => m.id),
    groups: list.filter((m) => m.kind === "group").map((m) => m.id),
  };
}


export function joinMembers(users: readonly string[], groups: readonly string[]): PolicyMember[] {
  return [
    ...[...new Set(users)].map((id) => ({ kind: "user" as const, id })),
    ...[...new Set(groups)].map((id) => ({ kind: "group" as const, id })),
  ];
}

type Cube = { name?: unknown; measures?: unknown };





export function publicCubeCandidates(native: unknown, member: string | null | undefined): string[] {
  const cubes = (native as { cubes?: unknown } | null)?.cubes;
  const filtered = (member ?? "").split(".")[0];
  return (Array.isArray(cubes) ? (cubes as Cube[]) : [])
    .filter(
      (cube) =>
        typeof cube.name === "string" &&
        cube.name !== filtered &&
        !(Array.isArray(cube.measures) && cube.measures.length > 0),
    )
    .map((cube) => cube.name as string);
}





export function switchMode(
  previous: RowPolicyChoice | undefined,
  next: RowPolicyChoice | undefined,
): RowPolicyChoice | undefined {
  if (!next) return next;
  const view = previous?.view_access ? { view_access: true } : {};
  return next.unrestricted
    ? { ...next, ...view, public_cubes: undefined }
    : { ...next, ...view, public_cubes: next.public_cubes ?? previous?.public_cubes };
}

export const viewKey = (item: AccessGroupView) => `${item.model}\u0000${item.view}`;

export type FieldMode = NonNullable<AccessGroupView["field_mode"]>;


export const fieldsReady = (views: readonly AccessGroupView[]) =>
  views.every(
    (v) => v.field_mode !== "include" || (v.fields ?? []).length + (v.masked ?? []).length > 0,
  );


export const restricted = (v: AccessGroupView) =>
  (!!v.field_mode && v.field_mode !== "all") || (v.masked ?? []).length > 0;

type Named = { id: string; name: string };
type HasMembers = Named & { members?: readonly PolicyMember[] | null };
type HasUnrestricted = Named & { unrestricted_members?: readonly PolicyMember[] | null };





export function groupUsage(
  groupId: string,
  accessGroups: readonly HasMembers[],
  rules: readonly HasUnrestricted[],
): { accessGroups: Named[]; rules: Named[] } {
  const has = (list?: readonly PolicyMember[] | null) =>
    (list ?? []).some((m) => m.kind === "group" && m.id === groupId);
  return {
    accessGroups: accessGroups.filter((g) => has(g.members)).map(({ id, name }) => ({ id, name })),
    rules: rules.filter((r) => has(r.unrestricted_members)).map(({ id, name }) => ({ id, name })),
  };
}





export function uncoveredViews(
  native: unknown,
  model: string,
  groups: readonly { views?: readonly Pick<AccessGroupView, "model" | "view">[] | null }[],
): string[] {
  const covered = new Set(
    groups.flatMap((g) => (g.views ?? []).filter((v) => v.model === model).map((v) => v.view)),
  );
  const views = (native as { views?: unknown } | null)?.views;
  return (Array.isArray(views) ? (views as { name?: unknown; public?: unknown }[]) : [])
    .filter((v) => typeof v.name === "string" && v.public !== false && !covered.has(v.name))
    .map((v) => v.name as string);
}


export function problemLabel(
  p: { status?: AccessGrantProblem["status"]; missing_fields?: string[] | null } | null | undefined,
): string | null {
  switch (p?.status) {
    case "model_retired":
      return translate("host:m_5ef45ae6648b");
    case "model_missing":
      return translate("host:m_1fdd2c4d89d9");
    case "view_missing":
      return translate("host:m_92a84cde1e39");
    case "fields_missing":
      return translate("host:m_d2c9b5b2401a", { v0: (p?.missing_fields ?? []).join("、") });
    default:
      return null;
  }
}


export const problemOf = (
  problems: readonly AccessGrantProblem[] | null | undefined,
  v: Pick<AccessGroupView, "model" | "view">,
) => problems?.find((p) => p.model === v.model && p.view === v.view);
