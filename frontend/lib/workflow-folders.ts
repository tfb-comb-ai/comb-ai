type WorkflowLocation = { space_id?: string | null; folder_id?: string | null };


export function workflowInScope<T extends WorkflowLocation>(
  items: readonly T[],
  scope: "space" | "platform",
  spaceId?: string,
): T[] {
  return items.filter((item) =>
    scope === "platform" ? !item.space_id : !!spaceId && item.space_id === spaceId,
  );
}

export function workflowFolderRows<
  T extends WorkflowLocation & { id: string; name: string; description?: string },
>(
  items: readonly T[],
  folderId: string | null,
  visibleFolders: ReadonlySet<string>,
  search: string,
): T[] {
  const term = search.trim().toLocaleLowerCase();
  return items.filter((item) =>
    term
      ? `${item.name} ${item.id} ${item.description ?? ""}`.toLocaleLowerCase().includes(term)
      : (item.folder_id ?? null) === folderId ||
        (folderId === null && !!item.folder_id && !visibleFolders.has(item.folder_id)),
  );
}


export function workflowLibraryHref(workflow: WorkflowLocation | undefined): string {
  if (!workflow?.space_id) return "/workflows";
  const params = new URLSearchParams({ space: workflow.space_id });
  if (workflow.folder_id) params.set("folder", workflow.folder_id);
  return `/workflows?${params}`;
}
