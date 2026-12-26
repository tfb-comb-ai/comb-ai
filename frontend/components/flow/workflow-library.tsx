"use client";
import { useNewCode } from "@/lib/new-code";
import { CodeValue } from "@/components/code-value";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { DeleteDialog } from "@/components/recycle/delete-dialog";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { usePageOpeningNavigation } from "@/components/page-opening-provider";
import {
  CalendarClock,
  Workflow,
  ChevronRight,
  Folder,
  LayoutGrid,
  List,
  FolderTree,
  Search,
  MoreHorizontal,
} from "lucide-react";
import { Plus } from "@/components/icons/animated";
import { toast } from "sonner";

import { StatusBadge } from "@/components/status-badge";
import { PageTabs } from "@/components/page-tabs";
import { AssistantDockButton } from "@/components/assistant/assistant-dock";
import { InboxButton } from "@/components/inbox-button";
import { JobQueueButton } from "@/components/job-queue-button";
import { DownloadCenterButton } from "@/components/download-center-button";
import { SidebarTrigger } from "@/components/ui/sidebar";

import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  LibraryFolderTree,
  ManagedResourceItems,
  ResourcePermissionsMenu,
  folderAncestors,
} from "@/components/explorers/library-folder-tree";
import { FileDialog, type FileOperation } from "@/components/explorers/report-library";
import { ResourceAccessDialog } from "@/components/spaces/resource-access";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api, ApiError } from "@/lib/api";
import type { LibraryItem, ResourceSummary, WorkflowSummary } from "@/lib/contracts.gen";
import { formatCount, formatRelative } from "@/lib/format";
import { useSetWorkflowEnabled, useWorkflows, useWhoAmI } from "@/lib/hooks";
import { useCodeChange, useCodeRepo, useCodeResources } from "@/lib/code-change";
import { createWorkflow, deleteWorkflow, renameWorkflow } from "@/lib/workflow-code";
import { modelApplyText } from "@/lib/model-apply-text";
import { useNewInStash } from "@/lib/code-stash";
import { useSpace } from "@/components/space-provider";
import { useIsMobile } from "@/hooks/use-mobile";
import { useGovernance } from "@/lib/authorization-hooks";
import { builderPermission } from "@/lib/builder-access";
import { workflowFolderRows } from "@/lib/workflow-folders";
import {
  managedResourceMetadata,
  resourceIdentity,
  resourcePlacement,
} from "@/lib/library-resource-permissions";

const folderText = (key: string) => translate(`common:workflowFolders.${key}`);
const codeText = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.workflow.${key}`, params);
const factoryText = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.platform.factory.${key}`, params);


type Row = WorkflowSummary & { undeployed?: boolean };





export function WorkflowsWorkspace() {
  const { locale: uiLocale } = useLocale();

  const router = useRouter();
  const { openPage } = usePageOpeningNavigation();
  const cache = useQueryClient();
  const params = useSearchParams();
  const who = useWhoAmI();
  const { current, isLoading: spaceLoading } = useSpace();
  const isMobile = useIsMobile();
  const requestedSpace = params.get("space");
  const changingSpace = !!requestedSpace && requestedSpace !== current?.id;
  const { data, isLoading } = useWorkflows({ spaceId: current?.id });
  const codeRepo = useCodeRepo();
  const codeResources = useCodeResources();
  const setEnabled = useSetWorkflowEnabled();
  const folder = params.get("folder") || null;
  const [search, setSearch] = useState("");
  const [showTree, setShowTree] = useState(false);
  const [layout, setLayout] = useState<"list" | "grid">("list");
  const folders = useQuery({
    queryKey: ["library-folders", current?.id],
    queryFn: ({ signal }) =>
      api.get<LibraryItem[]>(`/spaces/${encodeURIComponent(current!.id)}/files/folders`, signal),
    enabled: !!current && !changingSpace,
  });
  const access = useGovernance(current?.id ?? "", "resources", !!current && !changingSpace);
  const resourceOf = (kind: ResourceSummary["kind"], id: string) =>
    access.data?.items.find(
      (item) =>
        item.space_id === current?.id && !item.shared && item.kind === kind && item.id === id,
    );
  const canFolder = (
    item: LibraryItem | ResourceSummary,
    action: ResourceSummary["permissions"][number],
  ) =>
    (!current?.archived || action === "view") &&
    !!resourceOf("folder", item.id)?.permissions.includes(action);
  const directories = changingSpace
    ? []
    : (folders.data ?? []).filter((item) => !access.data || canFolder(item, "view"));
  const folderIds = new Set(directories.map((item) => item.id));

  const repoWorkflows = (codeResources.data ?? []).filter((item) => item.kind === "workflow");
  const inRepo = new Set(repoWorkflows.map((item) => item.code));

  const deployedIds = new Set((data ?? []).map((item) => item.id));
  const undeployed: Row[] = repoWorkflows
    .filter((item) => !deployedIds.has(item.code))
    .map((item) => ({ id: item.code, name: item.name, updated_at: "", undeployed: true }));

  const stashed = useNewInStash(current?.id ?? "", !changingSpace && !!codeResources.data);
  const notApplied: Row[] = (stashed.data ?? [])
    .filter((s) => s.kind === "workflow" && !deployedIds.has(s.code) && !inRepo.has(s.code))
    .map((s) => {
      const name = (s.definition as { name?: unknown }).name;
      return {
        id: s.code,
        name: typeof name === "string" && name ? name : s.code,
        updated_at: s.updated_at,
        undeployed: true,
      };
    });
  const notAppliedIds = new Set(notApplied.map((row) => row.id));
  const scopedWorkflows: Row[] = changingSpace
    ? []
    : [
        ...(data ?? []).filter(
          (item) => !access.data || resourceOf("workflow", item.id)?.permissions.includes("view"),
        ),
        ...undeployed,
        ...notApplied,
      ];
  const rows = workflowFolderRows(scopedWorkflows, folder, folderIds, search);
  const selectedFolder = directories.find((item) => item.id === folder);
  const managedFolders = changingSpace
    ? []
    : managedResourceMetadata(access.data?.items, current?.id ?? "", ["folder"]);
  const managedFiles = changingSpace
    ? []
    : managedResourceMetadata(access.data?.items, current?.id ?? "", ["workflow"]);
  const managedRows = [...managedFolders, ...managedFiles].filter((item) =>
    search
      ? item.name.toLocaleLowerCase().includes(search.toLocaleLowerCase())
      : resourcePlacement(item, folderIds) === folder,
  );

  const canCreate =
    !changingSpace &&
    !!current &&
    codeRepo.canEdit &&
    builderPermission(
      {
        kind: "workflow",
        role: who.data?.role,
        spaceId: current.id,
        capabilities: current.permissions,
        archived: current.archived,
      },
      "create",
    );
  const canWorkflow = (workflow: Row, action: string) => {


    const codeWrite =
      action === "edit" ||
      (action === "delete" && (inRepo.has(workflow.id) || notAppliedIds.has(workflow.id)));
    if (codeWrite && !codeRepo.canEdit) return false;

    if (workflow.undeployed) return action === "view" || codeWrite;
    return builderPermission(
      {
        kind: "workflow",
        role: who.data?.role,
        spaceId: workflow.space_id,
        resourceActions: access.data?.items.find(
          (item) => item.kind === "workflow" && item.id === workflow.id,
        )?.permissions,
        archived: current?.archived,
      },
      action,
    );
  };
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<Row | null>(null);
  const [removing, setRemoving] = useState<Row | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Row | null>(null);
  const [folderOp, setFolderOp] = useState<FileOperation | null>(null);
  const [managing, setManaging] = useState<ResourceSummary | null>(null);
  const accessTrigger = useRef<HTMLButtonElement | null>(null);
  const accessOpening = useRef(false);
  useEffect(() => {
    setManaging(null);
    setFolderOp(null);
    accessOpening.current = false;
  }, [current?.id]);
  const manageResource = (item: ResourceSummary, trigger: HTMLButtonElement | null) => {
    accessTrigger.current = trigger;
    accessOpening.current = true;
    setManaging(item);
  };
  const managedMenu = (item: ResourceSummary) => (
    <ResourcePermissionsMenu
      resource={item}
      disabled={current?.archived}
      onManage={manageResource}
    />
  );
  const rootTrigger = useRef<HTMLButtonElement>(null);
  const goFolder = (id: string | null) => {
    setSearch("");
    const query = new URLSearchParams();
    if (current) query.set("space", current.id);
    if (id) query.set("folder", id);
    router.push(`/workflows${query.size ? `?${query}` : ""}`);
  };
  const openWorkflow = (workflow: Row) => {
    if (canWorkflow(workflow, "view"))
      openPage(`/workflows/edit?id=${encodeURIComponent(workflow.id)}`);
  };
  const renderFolderActions = (item: LibraryItem | ResourceSummary) =>
    "revision" in item ? (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-11 shrink-0 sm:size-8"
            data-resource-menu-id={item.id}
            data-resource-menu-kind="folder"
            aria-label={`${translate("common:resourcePeople.managePermissions")} ${item.name}`}
            onPointerDown={(event) => {
              accessTrigger.current = event.currentTarget;
              accessOpening.current = false;
            }}
            onKeyDown={(event) => {
              accessTrigger.current = event.currentTarget;
              accessOpening.current = false;
            }}
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            if (accessOpening.current) event.preventDefault();
          }}
        >
          <DropdownMenuItem disabled={!canFolder(item, "view")} onSelect={() => goFolder(item.id)}>
            {translate("host:m_c771248e511f")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!canFolder(item, "manage")}
            onSelect={() => {
              const resource = resourceOf("folder", item.id);
              if (resource) manageResource(resource, accessTrigger.current);
            }}
          >
            {translate("common:resourcePeople.managePermissions")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!canFolder(item, "edit")}
            onSelect={() => setFolderOp({ kind: "rename", item })}
          >
            {translate("host:m_0d0cbac2eee5")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!canFolder(item, "edit")}
            onSelect={() => setFolderOp({ kind: "move", item })}
          >
            {translate("host:m_fc6bb436b8ca")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!canFolder(item, "delete")}
            onSelect={() => setFolderOp({ kind: "delete", item })}
          >
            {translate("host:m_2f9daa828907")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ) : (
      managedMenu(item)
    );

  const renderActions = (workflow: Row) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-11 sm:size-8"
          data-resource-menu-id={workflow.id}
          data-resource-menu-kind="workflow"
          aria-label={translate("host:m_059913d8fba6", {
            v0: translate("host:m_c71d0bca46eb"),
            v1: workflow.name,
          })}
          onPointerDown={(event) => {
            accessTrigger.current = event.currentTarget;
            accessOpening.current = false;
          }}
          onKeyDown={(event) => {
            accessTrigger.current = event.currentTarget;
            accessOpening.current = false;
          }}
        >
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (accessOpening.current) event.preventDefault();
        }}
      >
        <DropdownMenuItem
          disabled={!canWorkflow(workflow, "view")}
          onSelect={() => openWorkflow(workflow)}
        >
          {translate("host:m_c771248e511f")}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!canWorkflow(workflow, "manage")}
          onSelect={() => {
            const resource = resourceOf("workflow", workflow.id);
            if (resource) manageResource(resource, accessTrigger.current);
          }}
        >
          {translate("common:resourcePeople.managePermissions")}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!canWorkflow(workflow, "edit")}
          onSelect={() => setRenaming(workflow)}
        >
          {translate("host:m_0d0cbac2eee5")}
        </DropdownMenuItem>

        <DropdownMenuItem
          disabled={!canWorkflow(workflow, "schedule") || setEnabled.isPending}
          onSelect={() =>
            setEnabled.mutate(
              { id: workflow.id, enabled: workflow.enabled === false },
              {
                onError: (error) =>
                  toast.error(translate("host:m_6309a3bb5ba4"), {
                    description: error instanceof ApiError ? error.message : String(error),
                  }),
              },
            )
          }
        >
          {workflow.enabled === false ? codeText("resume") : codeText("pause")}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!canWorkflow(workflow, "delete")}
          onSelect={() =>

            (inRepo.has(workflow.id) || notAppliedIds.has(workflow.id)
              ? setRemoving
              : setPendingDelete)(workflow)
          }
        >
          {translate("host:m_2f9daa828907")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const childFolders = changingSpace
    ? []
    : directories.filter((item) =>
        search
          ? item.name.toLocaleLowerCase().includes(search.toLocaleLowerCase())
          : (item.parent_id ?? null) === folder,
      );
  const rowCount = childFolders.length + rows.length;
  const folderPath = (workflow: Row) =>
    directories.find((item) => item.id === workflow.folder_id)?.path ??
    translate("common:settings.folderPermissions.parentUnavailable");
  const workflowSubtitle = (workflow: Row) =>
    search && workflow.folder_id
      ? folderPath(workflow)
      : localizedRecordField(workflow, "description", uiLocale) || workflow.id;
  const publishBadge = (workflow: Row) =>
    workflow.undeployed ? (
      <Badge variant="outline" className="text-xs text-amber-700 dark:text-amber-300">
        {factoryText("undeployed")}
      </Badge>
    ) : workflow.published_version ? (
      <Badge
        variant="outline"
        className="figure border-emerald-200 bg-emerald-50 text-xs text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300"
      >
        v{workflow.published_version}
      </Badge>
    ) : (
      <Badge variant="outline" className="text-muted-foreground text-xs">
        {translate("host:m_cb7f486ec03d")}
      </Badge>
    );
  const lastRun = (workflow: Row) =>
    workflow.last_run_status ? (
      <div className="flex flex-col items-start gap-1">
        <StatusBadge status={workflow.last_run_status} />
        <span className="text-muted-foreground">{formatRelative(workflow.last_run_at)}</span>
      </div>
    ) : (
      <span className="text-muted-foreground">{translate("host:m_05b2ff9569ce")}</span>
    );
  const loading = isLoading || who.isLoading || spaceLoading;


  return (
    <section
      aria-label={translate("host:m_c71d0bca46eb")}
      data-slot="workflow-folders"
      className="bg-background flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <header
        data-slot="workspace-toolbar"
        className="flex h-10 shrink-0 items-center gap-2 border-b px-2"
      >
        <SidebarTrigger className="size-8" />
        <PageTabs />
        <div className="flex shrink-0 items-center gap-1">
          <AssistantDockButton />
          <JobQueueButton />
          <DownloadCenterButton />
          <InboxButton />
        </div>
      </header>
      <div
        data-slot="workspace-toolbar"
        className="flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2"
      >
        <Button
          variant="outline"
          size="sm"
          className="md:hidden"
          data-workflow-tree-toggle
          onClick={() => setShowTree(!showTree)}
          aria-expanded={showTree}
        >
          <FolderTree />
          {translate("host:m_a811d87393ee")}
        </Button>
        <h1 className="mr-2 text-sm font-medium">{translate("host:m_c71d0bca46eb")}</h1>
        <Button size="sm" disabled={!canCreate} onClick={() => setCreating(true)}>
          <Plus /> {translate("host:m_a26a54e0d687")}
        </Button>
        <div className="relative ml-auto min-w-28 flex-1 sm:max-w-72">
          <Search className="text-muted-foreground pointer-events-none absolute top-2.5 left-2.5 size-4" />
          <Input
            aria-label={folderText("search")}
            placeholder={folderText("search")}
            className="pl-8"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <div
          role="group"
          aria-label={translate("host:m_f122da14e268")}
          className="flex shrink-0 gap-1 rounded-sm border p-0.5"
        >
          <Button
            size="icon-sm"
            variant={layout === "list" ? "secondary" : "ghost"}
            aria-label={translate("host:m_d56220435194")}
            aria-pressed={layout === "list"}
            onClick={() => setLayout("list")}
          >
            <List />
          </Button>
          <Button
            size="icon-sm"
            variant={layout === "grid" ? "secondary" : "ghost"}
            aria-label={translate("host:m_7904ff565aaa")}
            aria-pressed={layout === "grid"}
            onClick={() => setLayout("grid")}
          >
            <LayoutGrid />
          </Button>
        </div>
      </div>
      <nav
        data-workflow-path
        data-slot="workspace-panel-header"
        aria-label={folderText("path")}
        className="flex shrink-0 items-center gap-1 overflow-x-auto border-b px-3 py-2 text-sm"
      >
        <Button ref={rootTrigger} variant="ghost" size="sm" onClick={() => goFolder(null)}>
          {current?.name ?? translate("common:settings.folderPermissions.root")}
        </Button>
        {folderAncestors(directories, folder).map((item) => (
          <span key={item.id} className="flex min-w-0 items-center gap-1">
            <ChevronRight className="text-muted-foreground size-3" />
            <Button variant="ghost" size="sm" onClick={() => goFolder(item.id)}>
              {localizedRecordField(item, "name", uiLocale)}
            </Button>
          </span>
        ))}
      </nav>
      {folders.error && (
        <Alert variant="destructive" className="rounded-none border-x-0 border-t-0">
          <AlertDescription>
            {folderText("loadError")}
            <Button variant="outline" size="sm" onClick={() => void folders.refetch()}>
              {translate("common:settings.retry")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {changingSpace && !spaceLoading && (
        <Alert className="rounded-none border-x-0 border-t-0">
          <AlertDescription>{translate("common:settings.spaceUnavailableHelp")}</AlertDescription>
        </Alert>
      )}
      {folder && !folders.isPending && !selectedFolder && (
        <Alert className="rounded-none border-x-0 border-t-0">
          <AlertDescription>{folderText("folderUnavailable")}</AlertDescription>
        </Alert>
      )}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {current && !changingSpace && (
          <aside
            data-slot="workspace-panel"
            className={`${showTree ? "flex" : "hidden"} bg-background absolute inset-y-0 left-0 z-20 w-64 shrink-0 flex-col gap-3 overflow-auto border-r p-3 shadow-lg md:static md:flex md:shadow-none`}
          >
            <LibraryFolderTree
              items={directories}
              managedFolders={managedFolders}
              renderActions={renderFolderActions}
              canOpen={(item) => canFolder(item, "view")}
              selected={folder}
              onSelect={(id) => {
                if (!id || resourceOf("folder", id)?.permissions.includes("view")) {
                  goFolder(id);
                  setShowTree(false);
                }
              }}
              spaceId={current.id}
              onOpen={() => {}}
              renderFiles={(parent) => (
                <div className="flex min-w-0 flex-col gap-0.5 pl-8">
                  {workflowFolderRows(scopedWorkflows, parent, folderIds, "").map((item) => (
                    <div key={item.id} className="flex min-w-0 items-center">
                      <Button
                        data-workflow-tree-id={item.id}
                        variant="ghost"
                        size="sm"
                        className="min-w-0 flex-1 justify-start"
                        disabled={!canWorkflow(item, "view")}
                        onClick={() => openWorkflow(item)}
                      >
                        <Workflow className="text-sky-600 dark:text-sky-400" />
                        <span className="truncate">
                          {localizedRecordField(item, "name", uiLocale)}
                        </span>
                      </Button>
                      {renderActions(item)}
                    </div>
                  ))}
                  <ManagedResourceItems
                    items={managedFiles.filter(
                      (item) => resourcePlacement(item, folderIds) === parent,
                    )}
                    renderActions={managedMenu}
                  />
                </div>
              )}
            />
          </aside>
        )}
        <main
          data-slot="workspace-panel"
          className="min-h-0 min-w-0 flex-1 overflow-auto p-3 sm:p-4"
          aria-label={translate("host:m_c71d0bca46eb")}
        >
          {managedRows.length > 0 && (
            <div className="mb-3">
              <ManagedResourceItems items={managedRows} renderActions={managedMenu} />
            </div>
          )}
          {loading ? (
            <Skeleton className="h-40" />
          ) : rowCount === 0 ? (
            managedRows.length ? null : (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Workflow />
                  </EmptyMedia>
                  <EmptyTitle>
                    {search ? translate("host:m_90df9f728c26") : translate("host:m_915e46b1a7fc")}
                  </EmptyTitle>
                  {!search && (
                    <>
                      <EmptyDescription>{translate("host:m_40970a84002b")}</EmptyDescription>
                      <Button
                        size="sm"
                        className="mt-2"
                        disabled={!canCreate}
                        onClick={() => setCreating(true)}
                      >
                        <Plus /> {translate("host:m_a26a54e0d687")}
                      </Button>
                    </>
                  )}
                </EmptyHeader>
              </Empty>
            )
          ) : layout === "grid" ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {childFolders.map((item) => (
                <Card key={item.id} size="sm" className="min-w-0" data-workflow-folder-id={item.id}>
                  <CardHeader>
                    <CardTitle className="min-w-0">
                      <button
                        disabled={!canFolder(item, "view")}
                        className="flex w-full items-center gap-2 text-left hover:underline"
                        onClick={() => goFolder(item.id)}
                      >
                        <Folder className="size-4 shrink-0" />
                        <span className="truncate">
                          {localizedRecordField(item, "name", uiLocale)}
                        </span>
                      </button>
                    </CardTitle>
                    <CardDescription className="truncate">
                      {search ? item.path : translate("host:m_7c7802d8adae")}
                    </CardDescription>
                    <CardAction>{renderFolderActions(item)}</CardAction>
                  </CardHeader>
                </Card>
              ))}
              {rows.map((workflow) => (
                <Card
                  key={workflow.id}
                  size="sm"
                  className="min-w-0"
                  data-workflow-id={workflow.id}
                >
                  <CardHeader>
                    <CardTitle className="min-w-0">
                      <button
                        disabled={!canWorkflow(workflow, "view")}
                        className="flex w-full items-center gap-2 text-left hover:underline"
                        title={workflow.name}
                        onClick={() => openWorkflow(workflow)}
                      >
                        <Workflow className="size-4 shrink-0 text-sky-600 dark:text-sky-400" />
                        <span className="truncate">
                          {localizedRecordField(workflow, "name", uiLocale)}
                        </span>
                      </button>
                    </CardTitle>
                    <CardDescription className="truncate">
                      {workflowSubtitle(workflow)}
                    </CardDescription>
                    <CardAction>{renderActions(workflow)}</CardAction>
                  </CardHeader>
                  <CardFooter className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-1.5">
                      {publishBadge(workflow)}
                      {workflow.last_run_status && (
                        <StatusBadge status={workflow.last_run_status} />
                      )}
                    </span>
                    <span className="text-muted-foreground">
                      {translate("host:m_0b65c79cc51f")}
                      {formatRelative(workflow.updated_at)}
                    </span>
                  </CardFooter>
                </Card>
              ))}
            </div>
          ) : isMobile ? (
            <div className="divide-y rounded-sm border">
              {childFolders.map((item) => (
                <div key={item.id} className="flex min-w-0 items-center gap-2 p-3">
                  <button
                    disabled={!canFolder(item, "view")}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm hover:underline"
                    onClick={() => goFolder(item.id)}
                  >
                    <Folder className="size-4 shrink-0" />
                    <span className="truncate">{localizedRecordField(item, "name", uiLocale)}</span>
                  </button>
                  {renderFolderActions(item)}
                </div>
              ))}
              {rows.map((workflow) => (
                <article
                  key={workflow.id}
                  data-workflow-id={workflow.id}
                  className="min-w-0 space-y-3 p-3"
                >
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0">
                      <button
                        disabled={!canWorkflow(workflow, "view")}
                        onClick={() => openWorkflow(workflow)}
                        className="text-sm font-medium break-words hover:underline"
                      >
                        {localizedRecordField(workflow, "name", uiLocale)}
                      </button>
                      <p className="text-muted-foreground text-xs break-all">
                        {workflowSubtitle(workflow)}
                      </p>
                    </div>
                    {renderActions(workflow)}
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                    <div>
                      <dt className="text-muted-foreground">{translate("host:m_cbfe181351c8")}</dt>
                      <dd>{publishBadge(workflow)}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">{translate("host:m_2410d860f093")}</dt>
                      <dd className="figure">{formatCount(workflow.node_count)}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">{translate("host:m_b979acb7c70a")}</dt>
                      <dd className="figure break-all">
                        {workflow.schedule ?? translate("host:m_962f41ef825b")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">{translate("host:m_7bf63ab83622")}</dt>
                      <dd>{lastRun(workflow)}</dd>
                    </div>
                  </dl>
                </article>
              ))}
            </div>
          ) : (
            <div data-slot="workspace-cell" className="w-max min-w-full rounded-sm border">
              <Table
                className="min-w-[960px] text-xs [&_td]:px-3 [&_th]:px-3"
                containerClassName="overflow-x-visible"
              >
                <TableHeader>
                  <TableRow>
                    <TableHead>{translate("host:m_d44e9b3d3b31")}</TableHead>
                    <TableHead>{translate("host:m_ba40014ff496")}</TableHead>
                    <TableHead>{translate("host:m_cbfe181351c8")}</TableHead>
                    <TableHead className="text-right">{translate("host:m_2410d860f093")}</TableHead>
                    <TableHead>{translate("host:m_b979acb7c70a")}</TableHead>
                    <TableHead>{translate("host:m_7bf63ab83622")}</TableHead>
                    <TableHead>{translate("host:m_b067526e73e5")}</TableHead>
                    <TableHead className="w-12">
                      <span className="sr-only">{translate("host:m_ed31fbb483ee")}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {childFolders.map((item) => (
                    <TableRow key={item.id} data-workflow-folder-id={item.id}>
                      <TableCell className="py-3">
                        <button
                          disabled={!canFolder(item, "view")}
                          className="flex items-center gap-2 hover:underline"
                          onClick={() => goFolder(item.id)}
                        >
                          <Folder className="size-4" />
                          {localizedRecordField(item, "name", uiLocale)}
                        </button>
                      </TableCell>
                      <TableCell>{translate("host:m_7c7802d8adae")}</TableCell>
                      <TableCell className="text-muted-foreground">—</TableCell>
                      <TableCell className="text-muted-foreground text-right">—</TableCell>
                      <TableCell className="text-muted-foreground">—</TableCell>
                      <TableCell className="text-muted-foreground">—</TableCell>
                      <TableCell className="whitespace-nowrap">
                        {formatRelative(item.updated_at)}
                      </TableCell>
                      <TableCell>{renderFolderActions(item)}</TableCell>
                    </TableRow>
                  ))}
                  {rows.map((workflow) => (
                    <TableRow key={workflow.id} data-workflow-id={workflow.id}>
                      <TableCell className="max-w-72 min-w-48 py-3">
                        <div className="flex items-center gap-2">
                          <Workflow className="size-4 shrink-0 text-sky-600 dark:text-sky-400" />
                          <div className="min-w-0">
                            <button
                              disabled={!canWorkflow(workflow, "view")}
                              onClick={() => openWorkflow(workflow)}
                              className="max-w-full truncate text-left hover:underline"
                              title={workflow.name}
                            >
                              {localizedRecordField(workflow, "name", uiLocale)}
                            </button>
                            <p className="text-muted-foreground mt-0.5 truncate text-xs">
                              {workflowSubtitle(workflow)}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {translate("host:m_c71d0bca46eb")}
                      </TableCell>
                      <TableCell>{publishBadge(workflow)}</TableCell>
                      <TableCell className="figure text-right">
                        {formatCount(workflow.node_count)}
                      </TableCell>
                      <TableCell className="figure whitespace-nowrap">
                        {workflow.schedule ? (
                          <span className="flex items-center gap-1">
                            <CalendarClock className="size-3.5" />
                            {workflow.schedule}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">
                            {translate("host:m_962f41ef825b")}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{lastRun(workflow)}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        {formatRelative(workflow.updated_at)}
                      </TableCell>
                      <TableCell>{renderActions(workflow)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </main>
      </div>
      <footer
        data-slot="workspace-statusbar"
        className="text-muted-foreground flex min-h-9 shrink-0 items-center justify-between gap-2 border-t px-3 py-1.5 text-xs"
      >
        <span className="min-w-0 truncate">{codeText("libraryNote")}</span>
        <span className="shrink-0">
          {translate("host:m_76e547a8fa54")} {rowCount} {translate("host:m_49ccde43a154")}
        </span>
      </footer>

      {managing && current && managing.space_id === current.id && !changingSpace && (
        <ResourceAccessDialog
          key={resourceIdentity(managing)}
          space={current}
          resource={managing}
          onClose={() => setManaging(null)}
          onRestoreFocus={() => {
            accessOpening.current = false;
            const target = accessTrigger.current?.isConnected
              ? accessTrigger.current
              : rootTrigger.current;
            target?.focus();
          }}
        />
      )}
      {folderOp && current && (
        <FileDialog
          key={`${folderOp.kind}:${folderOp.item?.id ?? ""}`}
          operation={folderOp}
          folder={folder}
          folders={directories}
          allowedFolderIds={
            new Set(
              access.data?.items
                .filter((item) => item.kind === "folder" && item.permissions.includes("edit"))
                .map((item) => item.id),
            )
          }
          onRestoreFocus={() => {
            const target = accessTrigger.current?.isConnected
              ? accessTrigger.current
              : rootTrigger.current;
            target?.focus();
          }}
          base={`/spaces/${encodeURIComponent(current.id)}/files`}
          onClose={() => setFolderOp(null)}
          onDone={async () => {
            setFolderOp(null);
            await cache.invalidateQueries();
          }}
        />
      )}
      {creating && (
        <CreateDialog
          onClose={() => setCreating(false)}
          onCreated={(code) => {
            setCreating(false);
            router.push(`/workflows/edit?id=${encodeURIComponent(code)}`);
          }}
        />
      )}
      {renaming && (
        <WorkflowCodeDialog mode="rename" workflow={renaming} onClose={() => setRenaming(null)} />
      )}
      {removing && (
        <WorkflowCodeDialog mode="delete" workflow={removing} onClose={() => setRemoving(null)} />
      )}

      {pendingDelete && (
        <DeleteDialog
          target={{
            name: pendingDelete.name,
            path: `/flows/${encodeURIComponent(pendingDelete.id)}`,
          }}
          onClose={() => setPendingDelete(null)}
        />
      )}
    </section>
  );
}


function CreateDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (code: string) => void;
}) {
  useLocale();
  const change = useCodeChange();
  const newCode = useNewCode("workflow");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const [code, title] = await newCode.create(
        name,
        change.spaceId,
        async (code) => [code, await createWorkflow(change, code, name.trim())] as const,
      );

      toast.success(
        title === null
          ? modelApplyText.createdInStash()
          : translate("common:codeRepo.change.saved", { title }),
      );
      onCreated(code);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{translate("host:m_a26a54e0d687")}</DialogTitle>
          <DialogDescription>{factoryText("createHint")}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="wf-name">{translate("host:m_d44e9b3d3b31")}</FieldLabel>
            <Input
              id="wf-name"
              autoFocus
              maxLength={200}
              placeholder={translate("host:m_bf7f54b86ca8")}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel>{factoryText("codeLabel")}</FieldLabel>
            <CodeValue code="" />
            <FieldDescription>{translate("host:m_46ad45dd9bd9")}</FieldDescription>
          </Field>
        </FieldGroup>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {translate("host:m_2cd0f3be8738")}
          </Button>
          <Button disabled={busy || !name.trim()} onClick={() => void submit()}>
            {busy ? <Spinner /> : null} {translate("host:m_3b3853ed15a0")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


function WorkflowCodeDialog({
  mode,
  workflow,
  onClose,
}: {
  mode: "rename" | "delete";
  workflow: Row;
  onClose: () => void;
}) {
  useLocale();
  const change = useCodeChange();
  const [name, setName] = useState(workflow.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rename = mode === "rename";

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const title = rename
        ? await renameWorkflow(change, workflow, name.trim())
        : await deleteWorkflow(change, workflow);

      if (title !== null)
        toast.success(
          translate(rename ? "common:codeRepo.change.saved" : "common:codeRepo.reports.deleted", {
            title,
          }),
        );
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : translate("host:m_0c3b4cf7aa25"));

      if (cause instanceof ApiError && cause.status === 409) void change.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {rename
              ? translate("host:m_0d0cbac2eee5")
              : factoryText("deleteTitle", { name: workflow.name })}
          </DialogTitle>
          <DialogDescription>
            {rename ? factoryText("renameHint") : codeText("deleteBody")}
          </DialogDescription>
        </DialogHeader>
        {rename && (
          <Field>
            <FieldLabel htmlFor="wf-rename">{translate("host:m_d44e9b3d3b31")}</FieldLabel>
            <Input
              id="wf-rename"
              autoFocus
              maxLength={200}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && name.trim() && !busy) void submit();
              }}
            />
          </Field>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {translate("host:m_2cd0f3be8738")}
          </Button>
          <Button
            variant={rename ? "default" : "destructive"}
            disabled={busy || !name.trim()}
            onClick={() => void submit()}
          >
            {busy ? <Spinner /> : null}{" "}
            {rename ? translate("common:save") : translate("host:m_2f9daa828907")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
