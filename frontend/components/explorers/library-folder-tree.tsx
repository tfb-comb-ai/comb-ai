"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Folder, FolderOpen, Link2, MoreHorizontal, File, Users } from "lucide-react";
import { ReportKindIcon, reportTypeText } from "@/components/explorers/report-kind";
import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { ReportKind } from "@/lib/explorer-data";
import type { LibraryPage, LibraryItem, ResourceSummary } from "@/lib/contracts.gen";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { buildFolderHierarchy } from "@/lib/folder-access";

export function folderAncestors(items: LibraryItem[], id: string | null) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const chain: LibraryItem[] = [];
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    const item = byId.get(id);
    if (!item) break;
    chain.unshift(item);
    id = item.parent_id;
  }
  return chain;
}

export function LibraryFolderTree({
  items,
  selected,
  onSelect,
  spaceId,
  kind,
  onOpen,
  renderFiles,
  renderActions,
  managedFolders = [],
  managedFiles = [],
  canOpen = () => true,
  renderManagedActions,
}: {
  renderFiles?: (parentId: string | null) => ReactNode;
  renderActions?: (item: LibraryItem | ResourceSummary) => ReactNode;
  managedFolders?: ResourceSummary[];
  managedFiles?: ResourceSummary[];
  canOpen?: (item: LibraryItem | ResourceSummary) => boolean;
  renderManagedActions?: (item: ResourceSummary) => ReactNode;
  spaceId: string;
  kind?: ReportKind;
  onOpen: (item: LibraryItem) => void;
  items: LibraryItem[];
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const hierarchy = useMemo(
    () =>
      buildFolderHierarchy(
        [...items, ...managedFolders]
          .filter((item) => item.space_id === spaceId && item.kind === "folder")
          .map((item) => ({
            ...item,
            parent_kind: "permissions" in item ? item.parent_kind : ("folder" as const),
          })),
        uiLocale,
      ),
    [items, managedFolders, spaceId, uiLocale],
  );
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  useEffect(() => {
    setExpanded(
      (previous) => new Set([...previous, ...folderAncestors(items, selected).map((f) => f.id)]),
    );
  }, [items, selected]);
  function branch(nodes: typeof hierarchy.roots) {
    return nodes.map((item) => {
      const isOpen = expanded.has(item.id);
      return (
        <Collapsible
          key={item.id}
          open={isOpen}
          onOpenChange={(open) =>
            setExpanded((previous) => {
              const next = new Set(previous);
              if (open) next.add(item.id);
              else next.delete(item.id);
              return next;
            })
          }
        >
          <div className="flex min-w-0 items-center gap-0.5">
            <CollapsibleTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`${isOpen ? translate("host:m_afd4b783536b") : translate("host:m_00bd3960fea8")} ${item.name}`}
              >
                <ChevronRight className={isOpen ? "rotate-90" : ""} />
              </Button>
            </CollapsibleTrigger>
            <Button
              variant={selected === item.id ? "secondary" : "ghost"}
              size="sm"
              className="min-w-0 flex-1 justify-start"
              aria-current={selected === item.id ? "page" : undefined}
              data-folder-id={item.id}
              title={"path" in item ? item.path : undefined}
              disabled={!canOpen(item)}
              onClick={() => onSelect(item.id)}
            >
              {isOpen ? <FolderOpen /> : <Folder />}
              <span className="truncate">{localizedRecordField(item, "name", uiLocale)}</span>
            </Button>
            {renderActions?.(item)}
          </div>
          {isOpen && (
            <CollapsibleContent className="ml-4 border-l pl-1">
              {branch(item.children)}
              {renderFiles ? (
                renderFiles(item.id)
              ) : (
                <>
                  {canOpen(item) && (
                    <FolderFiles
                      spaceId={spaceId}
                      parentId={item.id}
                      kind={kind}
                      onOpen={onOpen}
                      canOpen={canOpen}
                      renderActions={renderActions}
                    />
                  )}
                  <ManagedResourceItems
                    items={managedFiles.filter(
                      (file) => file.parent_kind === "folder" && file.parent_id === item.id,
                    )}
                    renderActions={renderManagedActions}
                  />
                </>
              )}
            </CollapsibleContent>
          )}
        </Collapsible>
      );
    });
  }
  return (
    <nav
      aria-label={translate("host:m_a811d87393ee")}
      data-space-id={spaceId}
      className="flex flex-col gap-1"
    >
      <Button
        variant={selected === null ? "secondary" : "ghost"}
        size="sm"
        className="justify-start"
        aria-current={selected === null ? "page" : undefined}
        onClick={() => onSelect(null)}
      >
        <FolderOpen /> {translate("host:m_42ee2863b6d7")}{" "}
      </Button>
      {branch(hierarchy.roots)}
      {hierarchy.detached.length > 0 && (
        <div className="mt-1 space-y-1 border-t pt-2">
          <p className="text-muted-foreground px-2 text-xs">
            {translate("common:settings.folderPermissions.parentUnavailable")}
          </p>
          {branch(hierarchy.detached)}
        </div>
      )}
      {renderFiles ? (
        renderFiles(null)
      ) : (
        <>
          <FolderFiles
            spaceId={spaceId}
            parentId={null}
            kind={kind}
            onOpen={onOpen}
            canOpen={canOpen}
            renderActions={renderActions}
          />
          <ManagedResourceItems
            items={managedFiles.filter(
              (file) =>
                !file.parent_id ||
                file.parent_kind !== "folder" ||
                !hierarchy.byId.has(file.parent_id),
            )}
            renderActions={renderManagedActions}
          />
        </>
      )}
    </nav>
  );
}


function FolderFiles({
  spaceId,
  parentId,
  kind,
  onOpen,
  renderActions,
  canOpen,
}: {
  spaceId: string;
  parentId: string | null;
  kind?: ReportKind;
  onOpen: (item: LibraryItem) => void;
  renderActions?: (item: LibraryItem | ResourceSummary) => ReactNode;
  canOpen: (item: LibraryItem | ResourceSummary) => boolean;
}) {
  const { locale: uiLocale } = useLocale();

  const files = useInfiniteQuery({
    queryKey: ["library", spaceId, "tree-files", parentId, kind],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      api.request<LibraryPage>(
        `/spaces/${spaceId}/files?` +
          new URLSearchParams({
            ...(parentId ? { parent_id: parentId } : {}),
            ...(kind ? { kind } : {}),
            offset: String(pageParam),
            limit: "50",
          }),
        { signal },
      ),
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.items.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
  });
  const rows =
    files.data?.pages.flatMap((page) => page.items).filter((item) => item.kind !== "folder") || [];
  return (
    <div className="flex min-w-0 flex-col gap-0.5 pl-8">
      {files.isPending && (
        <p role="status" className="text-muted-foreground px-2 py-1 text-xs">
          {" "}
          {translate("host:m_b75809afbe0c")}{" "}
        </p>
      )}
      {rows.map((item) => (
        <div key={item.id} className="flex min-w-0 items-center">
          <Button
            variant="ghost"
            size="sm"
            className="min-w-0 flex-1 justify-start"
            disabled={!canOpen(item)}
            title={`${item.path} · ${reportTypeText(item)}`}
            onClick={() => onOpen(item)}
          >

            <ReportKindIcon item={item} />
            <span className="truncate">{localizedRecordField(item, "name", uiLocale)}</span>
            {item.source_file_id && <Link2 className="text-muted-foreground ml-auto size-3" />}
          </Button>
          {renderActions?.(item)}
        </div>
      ))}
      {files.isError && (
        <div role="alert" className="px-2 py-1 text-xs">
          <p>{translate("host:m_3d943f807f07")}</p>
          <Button variant="ghost" size="sm" onClick={() => void files.refetch()}>
            {" "}
            {translate("host:m_b8784c8dd563")}{" "}
          </Button>
        </div>
      )}
      {files.hasNextPage && (
        <Button
          variant="ghost"
          size="sm"
          disabled={files.isFetchingNextPage}
          onClick={() => void files.fetchNextPage()}
        >
          {files.isFetchingNextPage
            ? translate("host:m_21bd738e0d71")
            : translate("host:m_2f828d2cbe7f")}
        </Button>
      )}
    </div>
  );
}


export function ManagedResourceItems({
  items,
  renderActions,
}: {
  items: readonly ResourceSummary[];
  renderActions?: (item: ResourceSummary) => ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1">
      {items.map((item) => (
        <div
          key={`${item.kind}:${item.id}`}
          data-managed-resource-id={item.id}
          className="flex min-w-0 items-center gap-2 rounded-md border px-2 py-1.5"
        >
          {item.kind === "folder" ? (
            <Folder className="size-4 shrink-0" />
          ) : (
            <File className="size-4 shrink-0" />
          )}
          <span className="min-w-0 flex-1 truncate">{item.name}</span>
          <Badge variant="outline" className="shrink-0 text-xs">
            {translate("common:settings.folderPermissions.manageOnly")}
          </Badge>
          {renderActions?.(item)}
        </div>
      ))}
    </div>
  );
}

export function ResourcePermissionsMenu({
  resource,
  disabled,
  onManage,
}: {
  resource: ResourceSummary;
  disabled?: boolean;
  onManage: (item: ResourceSummary, trigger: HTMLButtonElement | null) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const opening = useRef(false);
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) opening.current = false;
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant="ghost"
          size="icon-sm"
          className="size-11 shrink-0 sm:size-8"
          aria-label={`${translate("common:resourcePeople.managePermissions")} ${resource.name}`}
          data-resource-menu-id={resource.id}
          data-resource-menu-kind={resource.kind}
          onClick={(event) => event.stopPropagation()}
        >
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (opening.current) event.preventDefault();
        }}
      >
        <DropdownMenuItem disabled>{translate("host:m_c771248e511f")}</DropdownMenuItem>
        <DropdownMenuItem
          disabled={disabled || resource.shared || !resource.permissions.includes("manage")}
          onSelect={() => {
            opening.current = true;
            onManage(resource, trigger.current);
          }}
        >
          <Users />
          {translate("common:resourcePeople.managePermissions")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
