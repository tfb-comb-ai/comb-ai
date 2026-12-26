"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Folder, FolderOpen, Search, Shield } from "lucide-react";
import { useLocale } from "@/i18n/provider";
import { translate as t } from "@/i18n/runtime";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useGovernance } from "@/lib/authorization-hooks";
import {
  buildFolderHierarchy,
  folderAncestors,
  folderContents,
  searchFolderHierarchy,
  type FolderHierarchy,
  type FolderNode,
} from "@/lib/folder-access";
import type { ResourceSummary, SpaceSummary } from "@/lib/contracts.gen";
import { GovernanceError } from "./governance-shared";
import { EffectiveAccessBadges, ResourceAccessDialog } from "./resource-access";

const text = (key: string) => t(`common:settings.folderPermissions.${key}`);

export function FolderPermissionsPanel({ space }: { space: SpaceSummary }) {
  const { locale } = useLocale();
  const resources = useGovernance(space.id, "resources");
  const folders = useMemo(
    () => (resources.data?.items ?? []).filter((item) => item.kind === "folder" && !item.shared),
    [resources.data?.items],
  );
  const hierarchy = useMemo(() => buildFolderHierarchy(folders, locale), [folders, locale]);
  const [selected, setSelected] = useState<string | null>(null);
  const [access, setAccess] = useState<ResourceSummary | null>(null);
  const accessTrigger = useRef<HTMLButtonElement | null>(null);
  const current = selected ? hierarchy.byId.get(selected) : undefined;
  const ancestors = folderAncestors(hierarchy, selected);
  const { children, detached } = folderContents(resources.data?.items ?? [], hierarchy, selected);
  const openAccess = (resource: ResourceSummary, trigger: HTMLButtonElement) => {
    accessTrigger.current = trigger;
    setAccess(resource);
  };
  const resourceRows = (items: ResourceSummary[]) => (
    <div className="divide-border divide-y rounded-md border">
      {items.map((item) => (
        <div
          key={`${item.kind}:${item.id}`}
          data-folder-child={item.id}
          className="flex flex-wrap items-center justify-between gap-3 px-3 py-3"
        >
          <div className="min-w-0 flex-1 space-y-1.5">
            {item.kind === "folder" ? (
              <Button
                variant="ghost"
                size="sm"
                className="h-auto max-w-full min-w-0 justify-start p-0 text-sm font-medium"
                onClick={() => setSelected(item.id)}
              >
                <Folder className="text-primary size-3.5 shrink-0" />
                <span className="break-words whitespace-normal">{item.name}</span>
              </Button>
            ) : (
              <p className="text-sm font-medium break-words">{item.name}</p>
            )}
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline">{t(`common:settings.kind.${item.kind}`)}</Badge>
              <EffectiveAccessBadges actions={item.permissions} />
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={(event) => openAccess(item, event.currentTarget)}
          >
            <Shield />
            {t("common:settings.viewAccess")}
          </Button>
        </div>
      ))}
    </div>
  );
  return (
    <section className="min-w-0 space-y-5">
      <div>
        <h2 className="text-base font-semibold">{text("title")}</h2>
        <p className="text-muted-foreground mt-2 text-sm leading-relaxed">{text("description")}</p>
      </div>
      <GovernanceError error={resources.error} retry={() => void resources.refetch()} />
      {resources.isPending && <p role="status">{t("common:loading")}</p>}
      {resources.data && (
        <div className="grid min-w-0 divide-y rounded-md border md:grid-cols-[15rem_minmax(0,1fr)] md:divide-x md:divide-y-0">
          <FolderAccessTree hierarchy={hierarchy} selected={selected} onSelect={setSelected} />
          <div className="min-w-0 space-y-4 p-4 sm:p-5">
            <nav
              aria-label={text("path")}
              data-folder-path
              className="flex flex-wrap items-center gap-1 text-xs"
            >
              <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>
                {space.name}
              </Button>
              {ancestors.map((node) => (
                <span key={node.id} className="flex min-w-0 items-center gap-1">
                  <ChevronRight className="text-muted-foreground size-3.5 shrink-0" />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="max-w-48 min-w-0"
                    onClick={() => setSelected(node.id)}
                  >
                    <span className="truncate">{node.name}</span>
                  </Button>
                </span>
              ))}
            </nav>
            {selected && !current ? (
              <Alert>
                <AlertDescription>{text("unavailable")}</AlertDescription>
              </Alert>
            ) : (
              <>
                {current ? (
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
                    <div className="min-w-0 flex-1 space-y-2">
                      <h3 className="flex items-start gap-2 text-sm font-semibold">
                        <FolderOpen className="text-primary mt-0.5 size-4 shrink-0" />
                        <span className="break-words">{current.name}</span>
                      </h3>
                      <div className="flex flex-wrap gap-1.5">
                        <EffectiveAccessBadges actions={current.permissions} />
                        <Badge variant="outline">
                          {t(
                            current.inherit
                              ? "common:settings.inheritedAccess"
                              : "common:settings.explicitAccess",
                          )}
                        </Badge>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(event) => openAccess(current, event.currentTarget)}
                    >
                      <Shield />
                      {text("openAccess")}
                    </Button>
                  </div>
                ) : (
                  <p className="text-muted-foreground text-xs leading-relaxed">
                    {text("chooseFolder")}
                  </p>
                )}
                <h3 className="text-sm font-semibold">{text("children")}</h3>
                {!children.length ? (
                  <p className="text-muted-foreground py-4 text-sm">{text("noChildren")}</p>
                ) : (
                  resourceRows(children)
                )}
                {!!detached.length && (
                  <section className="space-y-3 border-t pt-4">
                    <h3 className="text-sm font-semibold">{text("parentUnavailable")}</h3>
                    {resourceRows(detached)}
                  </section>
                )}
              </>
            )}
          </div>
        </div>
      )}
      {access && (
        <ResourceAccessDialog
          key={`${access.kind}:${access.id}`}
          space={space}
          resource={access}
          onClose={() => setAccess(null)}
          onRestoreFocus={() => accessTrigger.current?.focus()}
        />
      )}
    </section>
  );
}

export function FolderAccessTree({
  hierarchy,
  selected,
  onSelect,
}: {
  hierarchy: FolderHierarchy<ResourceSummary>;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const visible = searchFolderHierarchy(hierarchy, search);
  useEffect(() => {
    setExpanded(
      (previous) =>
        new Set([...previous, ...folderAncestors(hierarchy, selected).map((node) => node.id)]),
    );
  }, [hierarchy, selected]);
  const entries = (roots: FolderNode<ResourceSummary>[]) => {
    const result: { node: FolderNode<ResourceSummary>; depth: number }[] = [];
    const stack = [...roots].reverse().map((node) => ({ node, depth: 0 }));
    while (stack.length) {
      const entry = stack.pop()!;
      if (!visible.has(entry.node.id)) continue;
      result.push(entry);
      if (search.trim() || expanded.has(entry.node.id)) {
        stack.push(
          ...[...entry.node.children].reverse().map((node) => ({ node, depth: entry.depth + 1 })),
        );
      }
    }
    return result;
  };
  const render = (roots: FolderNode<ResourceSummary>[]) =>
    entries(roots).map(({ node, depth }) => {
      const isOpen = expanded.has(node.id) || !!search.trim();
      return (
        <div
          key={node.id}
          className="flex min-w-0 items-center gap-0.5"
          style={{ paddingLeft: Math.min(depth, 10) * 10 }}
        >
          {node.children.length ? (
            <Button
              variant="ghost"
              size="icon-sm"
              className="shrink-0"
              aria-expanded={isOpen}
              aria-label={`${t(isOpen ? "host:m_afd4b783536b" : "host:m_00bd3960fea8")} ${node.name}`}
              onClick={() =>
                setExpanded((previous) => {
                  const next = new Set(previous);
                  if (next.has(node.id)) next.delete(node.id);
                  else next.add(node.id);
                  return next;
                })
              }
            >
              {isOpen ? <ChevronDown /> : <ChevronRight />}
            </Button>
          ) : (
            <span className="size-7 shrink-0" />
          )}
          <Button
            data-folder-id={node.id}
            variant={selected === node.id ? "secondary" : "ghost"}
            size="sm"
            className="min-h-9 min-w-0 flex-1 justify-start"
            aria-current={selected === node.id ? "page" : undefined}
            title={folderAncestors(hierarchy, node.id)
              .map((item) => item.name)
              .join(" / ")}
            onClick={() => onSelect(node.id)}
          >
            {isOpen ? <FolderOpen /> : <Folder />}
            <span className="truncate">{node.name}</span>
          </Button>
        </div>
      );
    });
  return (
    <nav aria-label={text("title")} className="min-w-0 space-y-3 p-3">
      <div className="relative">
        <Search className="text-muted-foreground pointer-events-none absolute top-2.5 left-2.5 size-4" />
        <Input
          aria-label={text("search")}
          placeholder={text("search")}
          className="pl-8"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {!!hierarchy.invalidIds.size && (
        <p role="alert" className="text-muted-foreground text-xs leading-relaxed">
          {text("invalidHierarchy")}
        </p>
      )}
      <div className="max-h-72 space-y-0.5 overflow-y-auto overscroll-contain md:max-h-[min(60dvh,38rem)]">
        <Button
          variant={selected === null ? "secondary" : "ghost"}
          size="sm"
          className="min-h-9 w-full justify-start"
          onClick={() => onSelect(null)}
        >
          <FolderOpen />
          {text("root")}
        </Button>
        {render(hierarchy.roots)}
        {!!hierarchy.detached.length && (
          <div className="space-y-0.5 border-t pt-3">
            <p className="text-muted-foreground px-2 pb-2 text-xs">{text("parentUnavailable")}</p>
            {render(hierarchy.detached)}
          </div>
        )}
        {!visible.size && <p className="text-muted-foreground p-2 text-xs">{text("noFolders")}</p>}
      </div>
    </nav>
  );
}
