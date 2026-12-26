import type { PermissionSource, ResourceKind } from "./contracts.gen";
import { grantKey, type GrantScope, type ScopedGrantDraft } from "./folder-access";

export type PermissionPatchValue = "keep" | "allow" | "deny" | "remove";
export type PermissionPatch = Partial<Record<string, PermissionPatchValue>>;
export type BulkPermissionResult<A extends string = string> =
  | { ok: true; grants: ScopedGrantDraft<A>[] }
  | {
      ok: false;
      reason: "protected_rules" | "unsupported_actions" | "limit";
      subjectIds: string[];
    };
type BulkOptions<A extends string> = {
  grants: readonly ScopedGrantDraft<A>[];
  subjectIds: readonly string[];
  grantableByScope: Partial<Record<GrantScope, readonly A[]>>;
};


function protectedSubjects<A extends string>(
  before: readonly ScopedGrantDraft<A>[],
  after: readonly ScopedGrantDraft<A>[],
  limits: BulkOptions<A>["grantableByScope"],
): string[] {
  const old = new Map(before.map((rule) => [grantKey(rule), rule]));
  const next = new Map(after.map((rule) => [grantKey(rule), rule]));
  const blocked = new Set<string>();
  for (const key of new Set([...old.keys(), ...next.keys()])) {
    const previous = old.get(key);
    const current = next.get(key);
    if (
      previous &&
      current &&
      previous.actions.length === current.actions.length &&
      previous.actions.every((action) => current.actions.includes(action))
    )
      continue;
    for (const rule of [previous, current]) {
      if (rule && rule.actions.some((action) => !(limits[rule.apply_to] ?? []).includes(action))) {
        blocked.add(rule.subject_id);
      }
    }
  }
  return [...blocked];
}


export function applyBulkPermissionPatch<A extends string>({
  grants,
  subjectIds,
  scope,
  patch,
  grantableByScope,
  isFolder,
  maxGrants = 500,
}: BulkOptions<A> & {
  scope: GrantScope;
  patch: PermissionPatch;
  isFolder: boolean;
  maxGrants?: number;
}): BulkPermissionResult<A> {
  const subjects = [...new Set(subjectIds.filter(Boolean))];
  const changes = Object.entries(patch).filter(([, state]) => state && state !== "keep") as [
    A,
    Exclude<PermissionPatchValue, "keep">,
  ][];
  const targetScope = isFolder ? scope : "self";
  if (changes.some(([action]) => !(grantableByScope[targetScope] ?? []).includes(action))) {
    return { ok: false, reason: "unsupported_actions", subjectIds: subjects };
  }
  const selected = new Set(subjects);
  const applies = (rule: ScopedGrantDraft<A>) =>
    rule.subject_type === "user" &&
    selected.has(rule.subject_id) &&
    (isFolder
      ? rule.apply_to === targetScope
      : rule.apply_to === "self" || rule.apply_to === "self_and_descendants");
  let result = grants.map((rule) => ({ ...rule, actions: [...rule.actions] }));
  for (const [action, state] of changes) {
    result = result
      .map((rule) => {
        if (!applies(rule)) return rule;

        const keep = state !== "remove" && rule.effect === state;
        return keep ? rule : { ...rule, actions: rule.actions.filter((right) => right !== action) };
      })
      .filter((rule) => rule.actions.length);
    if (state === "remove") continue;
    for (const id of subjects) {
      if (
        result.some(
          (rule) =>
            applies(rule) &&
            rule.subject_id === id &&
            rule.effect === state &&
            rule.actions.includes(action),
        )
      )
        continue;
      const rule = result.find(
        (rule) =>
          rule.subject_type === "user" &&
          rule.subject_id === id &&
          rule.apply_to === targetScope &&
          rule.effect === state,
      );
      if (rule) rule.actions.push(action);
      else
        result.push({
          subject_type: "user",
          subject_id: id,
          effect: state,
          apply_to: targetScope,
          actions: [action],
        });
    }
  }
  const blocked = protectedSubjects(grants, result, grantableByScope);
  if (blocked.length) return { ok: false, reason: "protected_rules", subjectIds: blocked };
  if (result.length > maxGrants) return { ok: false, reason: "limit", subjectIds: subjects };
  return { ok: true, grants: result };
}


export function revokePeopleDirectGrants<A extends string>({
  grants,
  subjectIds,
  grantableByScope,
}: BulkOptions<A>): BulkPermissionResult<A> {
  const selected = new Set(subjectIds);
  const result = grants
    .filter((rule) => rule.subject_type !== "user" || !selected.has(rule.subject_id))
    .map((rule) => ({ ...rule, actions: [...rule.actions] }));
  const blocked = protectedSubjects(grants, result, grantableByScope);
  return blocked.length
    ? { ok: false, reason: "protected_rules", subjectIds: blocked }
    : { ok: true, grants: result };
}

export type PeopleCsvColumn =
  | "spaceName"
  | "spaceId"
  | "resourceName"
  | "resourceId"
  | "kind"
  | "userName"
  | "userId"
  | "owner"
  | "view"
  | "edit"
  | "delete"
  | "export"
  | "manage"
  | "actions"
  | "sources"
  | "readAt"
  | "revision";
export type PeopleCsvLabels = {
  columns: Record<PeopleCsvColumn, string>;
  yes: string;
  no: string;
  notSupported: string;
  action: (action: string) => string;
  source: (source: PermissionSource) => string;
};
type PeopleCsvAccess = {
  kind: ResourceKind;
  resource_id: string;
  space_id: string;
  revision: number;
  total: number;
  items: {
    user_id: string;
    display_name: string;
    is_owner?: boolean;
    allowed_actions: string[];
    explanation: { action: string; allowed: boolean; sources: PermissionSource[] }[];
  }[];
};
const CSV_COLUMNS: PeopleCsvColumn[] = [
  "spaceName",
  "spaceId",
  "resourceName",
  "resourceId",
  "kind",
  "userName",
  "userId",
  "owner",
  "view",
  "edit",
  "delete",
  "export",
  "manage",
  "actions",
  "sources",
  "readAt",
  "revision",
];
function csvCell(value: unknown): string {
  let cell = String(value ?? "");
  if (/^[\s\uFEFF]*[=+\-@]/u.test(cell) || /^[\t\r]/u.test(cell)) cell = "'" + cell;
  return /[",\r\n]/u.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell;
}


export function peoplePermissionsCsv({
  access,
  spaceName,
  resourceName,
  exportedAt,
  labels,
}: {
  access: PeopleCsvAccess;
  spaceName: string;
  resourceName: string;
  exportedAt: string;
  labels: PeopleCsvLabels;
}): string {
  const rows: unknown[][] = [CSV_COLUMNS.map((key) => labels.columns[key])];
  for (const person of access.items) {
    const has = (action: string) =>
      person.allowed_actions.includes(action) ? labels.yes : labels.no;
    const sources = [
      ...new Set(person.explanation.flatMap((entry) => entry.sources.map(labels.source))),
    ].join("; ");
    rows.push([
      spaceName,
      access.space_id,
      resourceName,
      access.resource_id,
      access.kind,
      person.display_name,
      person.user_id,
      person.is_owner ? labels.yes : labels.no,
      has("view"),
      has("edit"),
      has("delete"),
      access.kind === "folder" ? labels.notSupported : has("export"),
      has("manage"),
      person.allowed_actions.map(labels.action).join("; "),
      sources,
      exportedAt,
      access.revision,
    ]);
  }
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
