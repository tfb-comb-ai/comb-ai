import type { ResourceSummary } from "./contracts.gen";

export function managedResourceMetadata(
  items: readonly ResourceSummary[] = [],
  spaceId: string,
  kinds: readonly ResourceSummary["kind"][],
): ResourceSummary[] {
  return items.filter(
    (item) =>
      item.space_id === spaceId &&
      !item.shared &&
      kinds.includes(item.kind) &&
      item.permissions.includes("manage") &&
      !item.permissions.includes("view"),
  );
}

export function resourceIdentity(item: Pick<ResourceSummary, "space_id" | "kind" | "id">): string {
  return JSON.stringify([item.space_id, item.kind, item.id]);
}

export function resourcePlacement(
  item: Pick<ResourceSummary, "parent_kind" | "parent_id">,
  visibleFolderIds: ReadonlySet<string>,
): string | null {
  return item.parent_kind === "folder" && item.parent_id && visibleFolderIds.has(item.parent_id)
    ? item.parent_id
    : null;
}
