export type GrantEffect = "allow" | "deny";
export type GrantScope = "self" | "self_and_descendants" | "descendants";
export type AccessPreset = "readonly" | "editable" | "deletable" | "full" | "custom";

export type ScopedGrantDraft<A extends string = string> = {
  subject_type: "user" | "group";
  subject_id: string;
  effect: GrantEffect;
  apply_to: GrantScope;
  actions: A[];
};

type GrantInput<A extends string> = {
  subject_type: "user" | "group";
  subject_id: string;
  effect?: GrantEffect;
  apply_to?: GrantScope;
  actions?: A[];
};

export function normalizeGrant<A extends string>(grant: GrantInput<A>): ScopedGrantDraft<A> {
  return {
    subject_type: grant.subject_type,
    subject_id: grant.subject_id,
    effect: grant.effect ?? "allow",
    apply_to: grant.apply_to ?? "self_and_descendants",
    actions: [...(grant.actions ?? [])],
  };
}


export function grantKey(grant: GrantInput<string>): string {
  const normalized = normalizeGrant(grant);
  return JSON.stringify([
    normalized.subject_type,
    normalized.subject_id,
    normalized.effect,
    normalized.apply_to,
  ]);
}

export function revokeScopedGrant<A extends string>(
  grants: readonly ScopedGrantDraft<A>[],
  key: string,
): ScopedGrantDraft<A>[] {
  return grants.filter((grant) => grantKey(grant) !== key);
}

export function upsertScopedGrant<A extends string>(
  grants: readonly ScopedGrantDraft<A>[],
  grant: ScopedGrantDraft<A>,
  supported: readonly A[],
  previousKey?: string,
): ScopedGrantDraft<A>[] {
  const next = {
    ...grant,
    actions: [...new Set(grant.actions)].filter((action) => supported.includes(action)),
  };
  const key = grantKey(next);
  const rest = grants.filter((rule) => grantKey(rule) !== key && grantKey(rule) !== previousKey);
  return next.subject_id && next.actions.length ? [...rest, next] : rest;
}

const READ_ACTIONS = ["view", "use", "preview"];

export function presetActions<A extends string>(
  preset: AccessPreset,
  supported: readonly A[],
): A[] {
  const requested =
    preset === "full"
      ? supported
      : preset === "readonly"
        ? READ_ACTIONS
        : preset === "editable"
          ? [...READ_ACTIONS, "edit"]
          : preset === "deletable"
            ? [...READ_ACTIONS, "edit", "delete"]
            : [];
  return supported.filter((action) => requested.includes(action));
}

export function grantableForScope<A extends string>(
  scope: GrantScope,
  byScope: Partial<Record<GrantScope, readonly A[]>> | undefined,
  fallback: readonly A[] | undefined,
  legacy: readonly A[],
): A[] {

  if (byScope !== undefined) return [...(byScope[scope] ?? [])];
  return [...(fallback ?? legacy)];
}

export function permissionPreset<A extends string>(
  actions: readonly A[],
  supported: readonly A[],
): AccessPreset {
  const selected = [...new Set(actions)].sort();
  for (const preset of ["readonly", "editable", "deletable", "full"] as const) {
    const candidates = presetActions(preset, supported).sort();
    if (selected.length && JSON.stringify(selected) === JSON.stringify(candidates)) return preset;
  }
  return "custom";
}


export function effectiveAccessState(
  allowed: readonly string[],
): ("readOnly" | "canEdit" | "canDelete" | "manageOnly" | "noAccess")[] {
  const states: ("readOnly" | "canEdit" | "canDelete" | "manageOnly" | "noAccess")[] = [];
  if (allowed.includes("edit")) states.push("canEdit");
  if (allowed.includes("delete")) states.push("canDelete");
  if (states.length) return states;
  if (READ_ACTIONS.some((action) => allowed.includes(action))) return ["readOnly"];
  return [allowed.includes("manage") ? "manageOnly" : "noAccess"];
}

export type FolderRecord = {
  id: string;
  name: string;
  parent_id?: string | null;
  parent_kind?: string | null;
};
export type FolderNode<T extends FolderRecord = FolderRecord> = T & {
  parentId: string | null;
  children: FolderNode<T>[];
};
export type FolderHierarchy<T extends FolderRecord = FolderRecord> = {
  roots: FolderNode<T>[];
  detached: FolderNode<T>[];
  byId: Map<string, FolderNode<T>>;
  invalidIds: Set<string>;
};

export const FOLDER_RESOURCE_KINDS = [
  "folder",
  "report",
  "table",
  "model",
  "collection",
  "workflow",
] as const;

function folderParentId(item: FolderRecord): string | null {


  return item.parent_kind === "folder" || (item.parent_kind === undefined && !("kind" in item))
    ? (item.parent_id ?? null)
    : null;
}


export function folderContents<
  T extends FolderRecord & { kind: string; shared?: boolean },
  F extends FolderRecord,
>(
  items: readonly T[],
  hierarchy: FolderHierarchy<F>,
  selected: string | null,
): {
  children: T[];
  detached: T[];
} {
  const children: T[] = [];
  const detached: T[] = [];
  const detachedFolderIds = new Set(hierarchy.detached.map((node) => node.id));
  for (const item of items) {
    if (item.shared || !FOLDER_RESOURCE_KINDS.some((kind) => kind === item.kind)) continue;
    const folder = item.kind === "folder" ? hierarchy.byId.get(item.id) : undefined;
    const parentId = folder ? folder.parentId : folderParentId(item);
    const unavailableParent =
      detachedFolderIds.has(item.id) || (!!parentId && !hierarchy.byId.has(parentId));
    if (selected === null && unavailableParent) detached.push(item);
    else if (parentId === selected) children.push(item);
  }
  return { children, detached };
}


export function buildFolderHierarchy<T extends FolderRecord>(
  items: readonly T[],
  locale = "en",
): FolderHierarchy<T> {
  const byId = new Map<string, FolderNode<T>>();
  const invalidIds = new Set<string>();
  const detachedIds = new Set<string>();
  for (const item of items) {
    if (byId.has(item.id)) {
      invalidIds.add(item.id);
      continue;
    }
    byId.set(item.id, { ...item, parentId: folderParentId(item), children: [] });
  }
  for (const node of byId.values()) {
    if (node.parentId && (node.parentId === node.id || !byId.has(node.parentId))) {
      if (node.parentId === node.id) invalidIds.add(node.id);
      detachedIds.add(node.id);
      node.parentId = null;
    }
  }
  const checked = new Set<string>();
  for (const start of byId.values()) {
    const path: string[] = [];
    const positions = new Map<string, number>();
    let cursor: FolderNode<T> | undefined = start;
    while (cursor && !checked.has(cursor.id)) {
      const cycleStart = positions.get(cursor.id);
      if (cycleStart !== undefined) {
        const cycle = path.slice(cycleStart);
        for (const id of cycle) invalidIds.add(id);
        const cut = [...cycle].sort()[0];
        byId.get(cut)!.parentId = null;
        detachedIds.add(cut);
        break;
      }
      positions.set(cursor.id, path.length);
      path.push(cursor.id);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
    for (const id of path) checked.add(id);
  }
  const roots: FolderNode<T>[] = [];
  const detached: FolderNode<T>[] = [];
  for (const node of byId.values()) {
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    if (parent) parent.children.push(node);
    else (detachedIds.has(node.id) ? detached : roots).push(node);
  }
  const compare = (a: FolderNode<T>, b: FolderNode<T>) =>
    a.name.localeCompare(b.name, locale) || a.id.localeCompare(b.id);
  roots.sort(compare);
  detached.sort(compare);
  for (const node of byId.values()) node.children.sort(compare);
  return { roots, detached, byId, invalidIds };
}

export function folderAncestors<T extends FolderRecord>(
  hierarchy: FolderHierarchy<T>,
  id: string | null,
): FolderNode<T>[] {
  const ancestors: FolderNode<T>[] = [];
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    const node = hierarchy.byId.get(id);
    if (!node) break;
    ancestors.unshift(node);
    id = node.parentId;
  }
  return ancestors;
}

export function searchFolderHierarchy<T extends FolderRecord>(
  hierarchy: FolderHierarchy<T>,
  search: string,
): Set<string> {
  const term = search.trim().toLocaleLowerCase();
  if (!term) return new Set(hierarchy.byId.keys());
  const visible = new Set<string>();
  for (const node of hierarchy.byId.values()) {
    if (node.name.toLocaleLowerCase().includes(term)) {
      for (const ancestor of folderAncestors(hierarchy, node.id)) visible.add(ancestor.id);
    }
  }
  return visible;
}
