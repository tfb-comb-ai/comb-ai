import type { MemberResourceAccess, MemberResourceAccessPatch } from "./contracts.gen";
import { normalizeGrant, type GrantScope } from "./folder-access";
import { applyBulkPermissionPatch, type PermissionPatch } from "./people-permissions";

export type MemberPermissionResource = MemberResourceAccess;
export type MemberPermissionNode = {
  key: string;
  resource: MemberPermissionResource;
  children: MemberPermissionNode[];
};
export type MemberPermissionRow = { node: MemberPermissionNode; depth: number };

export function memberResourceKey(resource: Pick<MemberResourceAccess, "kind" | "id">) {
  return JSON.stringify([resource.kind, resource.id]);
}


export function buildMemberPermissionTree(resources: readonly MemberPermissionResource[]) {
  const nodes = new Map<string, MemberPermissionNode>();
  for (const resource of resources) {
    const key = memberResourceKey(resource);
    if (!nodes.has(key)) nodes.set(key, { key, resource, children: [] });
  }
  const parents = new Map<string, string>();
  for (const node of nodes.values()) {
    const resource = node.resource;
    if (resource.shared || resource.parent_kind !== "folder" || !resource.parent_id) continue;
    const parentKey = memberResourceKey({ kind: "folder", id: resource.parent_id });
    const parent = nodes.get(parentKey);
    if (parent && !parent.resource.shared && parent.resource.space_id === resource.space_id) {
      parents.set(node.key, parentKey);
    }
  }
  const local: MemberPermissionNode[] = [],
    shared: MemberPermissionNode[] = [];
  for (const node of nodes.values()) {

    const visited = new Set([node.key]);
    let cursor = parents.get(node.key),
      cyclic = false;
    while (cursor) {
      if (visited.has(cursor)) {
        cyclic = true;
        break;
      }
      visited.add(cursor);
      cursor = parents.get(cursor);
    }
    const parent = cyclic ? undefined : nodes.get(parents.get(node.key) ?? "");
    if (parent) parent.children.push(node);
    else (node.resource.shared ? shared : local).push(node);
  }
  const sort = (items: MemberPermissionNode[]) => {
    items.sort(
      (a, b) =>
        Number(b.resource.kind === "folder") - Number(a.resource.kind === "folder") ||
        a.resource.name.localeCompare(b.resource.name) ||
        a.key.localeCompare(b.key),
    );
    items.forEach((node) => sort(node.children));
  };
  sort(local);
  sort(shared);
  return { local, shared };
}


export function flattenMemberPermissionTree(
  roots: readonly MemberPermissionNode[],
  expanded: ReadonlySet<string>,
  search = "",
): MemberPermissionRow[] {
  const query = search.trim().toLocaleLowerCase();
  const matches = new Map<string, boolean>();
  const inspect = (node: MemberPermissionNode): boolean => {
    const childMatches = node.children.map(inspect).some(Boolean);
    const ownMatch = `${node.resource.name} ${node.resource.id} ${node.resource.kind}`
      .toLocaleLowerCase()
      .includes(query);
    const match = !query || ownMatch || childMatches;
    matches.set(node.key, match);
    return match;
  };
  roots.forEach(inspect);
  const rows: MemberPermissionRow[] = [];
  const visit = (node: MemberPermissionNode, depth: number) => {
    if (!matches.get(node.key)) return;
    rows.push({ node, depth });
    if (query || expanded.has(node.key)) node.children.forEach((child) => visit(child, depth + 1));
  };
  roots.forEach((node) => visit(node, 0));
  return rows;
}

export type MemberBatchItem = Pick<MemberResourceAccessPatch, "kind" | "resource_id" | "patch"> &
  Required<Pick<MemberResourceAccessPatch, "expected_revision" | "apply_to">>;
export type MemberBatchPreparation =
  | { ok: true; items: MemberBatchItem[] }
  | {
      ok: false;
      reason: "empty" | "limit" | "unavailable" | "unsupported_actions" | "protected_rules";
    };

export function prepareMemberPermissionBatch(
  resources: readonly MemberPermissionResource[],
  userId: string,
  folderScope: GrantScope,
  patch: PermissionPatch,
): MemberBatchPreparation {
  const changes = Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value && value !== "keep"),
  ) as MemberResourceAccessPatch["patch"];
  if (!resources.length || !userId || !Object.keys(changes).length)
    return { ok: false, reason: "empty" };
  if (resources.length > 100) return { ok: false, reason: "limit" };
  if (new Set(resources.map(memberResourceKey)).size !== resources.length)
    return { ok: false, reason: "unavailable" };
  const items: MemberBatchItem[] = [];
  for (const resource of resources) {
    if (!resource.can_manage || resource.shared || resource.revision === undefined)
      return { ok: false, reason: "unavailable" };
    const scope = resource.kind === "folder" ? folderScope : "self";
    const result = applyBulkPermissionPatch({
      grants: (resource.direct_grants ?? []).map(normalizeGrant),
      subjectIds: [userId],
      scope,
      patch: changes,
      isFolder: resource.kind === "folder",
      grantableByScope: resource.grantable_actions_by_scope ?? {},
    });
    if (!result.ok) return { ok: false, reason: result.reason };
    items.push({
      kind: resource.kind,
      resource_id: resource.id,
      expected_revision: resource.revision,
      apply_to: scope,
      patch: changes,
    });
  }
  return { ok: true, items };
}
