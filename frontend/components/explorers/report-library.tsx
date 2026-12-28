"use client";
import { localizedText } from "@/i18n/localized";
import { getLocale, translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { RecycleWorkspace } from "@/components/recycle/workspace";
import { DeleteDialog } from "@/components/recycle/delete-dialog";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Folder,
  FilePlus2,
  LayoutGrid,
  List,
  MoreHorizontal,
  Search,
  ChevronLeft,
  ChevronRight,
  Users,
  Link2,
} from "lucide-react";
import { FolderPlus, Trash2, RotateCcw, History } from "@/components/icons/animated";
import { HistoryDialog } from "@/components/code/history-dialog";
import { ReportTransfer } from "@/components/explorers/report-transfer";
import { EditingDot, ProblemDot } from "@/components/problems/problem-dot";
import { activityText } from "@/lib/activity";
import { problemsByResource, useProblems } from "@/lib/problems";
import { canSeeHistory } from "@/lib/publish-history";
import { api, ApiError, request } from "@/lib/api";
import { formatDate, formatInstant, formatRelative } from "@/lib/format";
import type {
  CodeResource,
  LibraryItem,
  LibraryNameResult,
  LibraryPage,
  ReportDocument,
  ReportFile,
  SpaceSummary,
  ResourceSummary,
} from "@/lib/contracts.gen";
import type { ExplorerTool, ReportKind } from "@/lib/explorer-data";
import { readAppFile } from "@/lib/data-app-bundle";
import { toast } from "sonner";
import {
  ReportHeaderProvider,
  isLightdashRuntimeSupported,
  LightdashDashboard,
  LightdashSavedChart,
  setReportEdit,
  setReportExport,
} from "@/lightdash/adapter";
import { useResourceAccess } from "@/lib/authorization-hooks";
import { KeepAlive } from "@/components/keep-alive";
import { DraftBar } from "@/components/code/draft-bar";
import { useLeaveGuard } from "@/components/use-unsaved-guard";
import { LIBRARY_PATH, tabKeyFor } from "@/lib/page-tabs";
import { writeTabState } from "@/lib/tab-state";
import { applyText } from "@/lib/apply-flow";
import { useCodeChange, useCodeRepo } from "@/lib/code-change";
import {
  copyReport,
  createReport,
  folderPath,
  moveReport,
  isCodeReport,
  isExploreKind,
  useReportIndex,
  useUndeployedReports,
  type ExploreKind,
  type ReportResource,
  restoreReport,
} from "@/lib/report-code";
import { SpaceOverride, useSpace } from "@/components/space-provider";
import { SpaceSwitchPrompt } from "@/components/space-link-gate";
import { findFileSpace } from "@/lib/space-link";
import { usePageOpeningNavigation } from "@/components/page-opening-provider";
import { SpaceReadme } from "@/components/explorers/space-readme";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { usePageTabTitle } from "@/components/page-tabs-provider";
import { PageTabs } from "@/components/page-tabs";
import { AssistantDockButton } from "@/components/assistant/assistant-dock";
import { InboxButton } from "@/components/inbox-button";
import { JobQueueButton } from "@/components/job-queue-button";
import { useAssistantContext } from "@/lib/assistant/context-registry";
import { DownloadCenterButton } from "@/components/download-center-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  SelectGroup,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import {
  ReportKindIcon,
  reportContentText,
  reportKindLabel,
  reportTypeText,
} from "@/components/explorers/report-kind";
import {
  ReportReferences,
  ReportSharing,
  ReportStatus,
  WhoWhen,
} from "@/components/explorers/report-meta";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardAction,
  CardFooter,
} from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import {
  LibraryFolderTree,
  ManagedResourceItems,
  ResourcePermissionsMenu,
  folderAncestors,
} from "./library-folder-tree";
import { ResourceAccessDialog } from "@/components/spaces/resource-access";
import { useGovernance } from "@/lib/authorization-hooks";
import {
  managedResourceMetadata,
  resourceIdentity,
  resourcePlacement,
} from "@/lib/library-resource-permissions";
import { SharedReports, ReportSharingDialog } from "./report-sharing";
import { ReportEditor } from "./report-editor";
import { DataAppEditor } from "./data-app-editor";
import { ReportBanner, useReportBarSlots } from "./report-file-bar";
import { AccessLogButton } from "./report-access-dialogs";
import { recordView } from "@/lib/report-access";
import { DeleteReportDialog, RenameReportDialog } from "./report-code-dialogs";
import { UndeployedReports } from "./undeployed-reports";

const t = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.reports.${key}`, params);


function MenuLabel({ note, children }: { note?: string | null; children: ReactNode }) {
  if (!note) return <>{children}</>;
  return (
    <span className="flex flex-col">
      <span>{children}</span>
      <span className="text-muted-foreground text-xs font-normal">{note}</span>
    </span>
  );
}

export type FileOperation = {
  kind: "folder" | "report" | "rename" | "move" | "delete" | "restore" | "copy" | "reference";
  item?: LibraryItem;
  sourceSpaceId?: string;
};

export function ReportWorkspace() {
  const { locale: uiLocale } = useLocale();

  const { current, isLoading } = useSpace();
  return (
    <section
      aria-label={translate("host:m_2601d9a96557")}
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
      {isLoading ? (
        <p className="p-4">{translate("host:m_c46dadc1cba5")}</p>
      ) : current ? (
        <SpaceLibrary key={current.id} space={current} />
      ) : (
        <p className="p-4">{translate("host:m_f0118535e885")}</p>
      )}
    </section>
  );
}


export type EmbeddedReport = { fileId: string; onBack: () => void };


export function EmbeddedReportView({
  space,
  embed,
}: {
  space: SpaceSummary;
  embed: EmbeddedReport;
}) {
  return <SpaceLibrary space={space} embed={embed} />;
}

function SpaceLibrary({ space, embed }: { space: SpaceSummary; embed?: EmbeddedReport }) {
  const { locale: uiLocale } = useLocale();
  const { openPage } = usePageOpeningNavigation();

  const router = useRouter(),
    params = useSearchParams(),
    pathname = usePathname(),
    cache = useQueryClient();


  const tabKey = tabKeyFor(pathname, params.toString());
  const guardLeave = useLeaveGuard(tabKey);

  const markDirty = useCallback(
    (dirty: boolean) => writeTabState(tabKey, "page.unsaved", dirty),
    [tabKey],
  );

  const repo = useCodeRepo();
  const change = useCodeChange();
  const reports = useReportIndex();
  const undeployed = useUndeployedReports(reports.byId);
  const [codeOp, setCodeOp] = useState<{
    kind: "rename" | "delete";
    resource: ReportResource;
  } | null>(null);
  const canCode = repo.canEdit && !space.archived;

  const seesCode = canSeeHistory(space.permissions);
  const problems = useProblems(space.id, seesCode);
  const problemsOf = problemsByResource(problems.data?.problems);
  const [activityOf, setActivityOf] = useState<ReportResource | null>(null);
  function problemDot(item: LibraryItem) {
    const resource = trash ? undefined : reports.byId?.get(item.id);
    const found = resource ? problemsOf.get(`${resource.kind}:${resource.code}`) : undefined;

    const editing =
      !!resource &&
      !!change.apply?.ready &&
      !!change.apply.inDraft.has(`${resource.kind}:${resource.code}`);
    if (!editing && (!found || !problems.data)) return null;
    return (
      <>
        {editing && <EditingDot title={applyText.inDraftBanner()} />}
        {found && problems.data && (
          <ProblemDot
            problems={found}
            checkedCommit={problems.data.checked_commit}
            checkedAt={formatRelative(problems.data.checked_at)}
          />
        )}
      </>
    );
  }
  const base = `/spaces/${space.id}/files`;

  const route = LIBRARY_PATH;
  const folder = embed ? null : params.get("folder") || null,
    fileId = embed ? embed.fileId : params.get("file") || params.get("sharedFile"),

    ownerId = fileId?.split("~")[0] ?? null,
    trash = !embed && params.get("trash") === "1";
  const sharedFile = !embed && !!params.get("sharedFile");
  const openedReport = ownerId && !trash ? reports.byId?.get(ownerId) : undefined;
  const inbox = !embed && params.get("inbox") === "1";
  const [sharingItem, setSharingItem] = useState<LibraryItem | null>(null);
  const [managing, setManaging] = useState<ResourceSummary | null>(null);
  const accessTrigger = useRef<HTMLButtonElement | null>(null);
  const accessOpening = useRef(false);
  const searchTrigger = useRef<HTMLInputElement>(null);
  const access = useGovernance(space.id, "resources");
  const resourceOf = (item: LibraryItem | ResourceSummary) =>
    access.data?.items.find(
      (resource) =>
        resource.space_id === space.id &&
        !resource.shared &&
        resource.kind === (item.kind === "folder" ? "folder" : "report") &&
        resource.id === item.id,
    );
  const canResource = (
    item: LibraryItem | ResourceSummary,
    action: ResourceSummary["permissions"][number],
  ) => (!space.archived || action === "view") && !!resourceOf(item)?.permissions.includes(action);
  const manageResource = (resource: ResourceSummary, trigger: HTMLButtonElement | null) => {
    accessTrigger.current = trigger;
    accessOpening.current = true;
    setManaging(resource);
  };
  const managedMenu = (resource: ResourceSummary) => (
    <ResourcePermissionsMenu
      resource={resource}
      disabled={space.archived}
      onManage={manageResource}
    />
  );
  const published =
    sharedFile ||
    !!embed ||
    params.get("published") === "1" ||
    !(space.permissions.includes("reports.edit") || space.permissions.includes("reports.publish"));
  const [search, setSearch] = useState(""),
    [offset, setOffset] = useState(0),
    [kind, setKind] = useState<"all" | ReportKind>("all");
  const [layout, setLayout] = useState<"list" | "grid">("list");
  const [showTree, setShowTree] = useState(false);
  const [operation, setOperation] = useState<FileOperation | null>(null);
  const [error, setError] = useState("");
  const canFolders = !space.archived && space.permissions.includes("folders.manage");
  const canEdit = !space.archived && space.permissions.includes("reports.edit");
  const folders = useQuery({
    queryKey: ["library-folders", space.id],
    queryFn: () => api.request<LibraryItem[]>(base + "/folders"),
  });
  const visibleFolders = (folders.data ?? []).filter(
    (item) => !access.data || canResource(item, "view"),
  );
  const visibleFolderIds = new Set(visibleFolders.map((item) => item.id));
  const managedFolders = managedResourceMetadata(access.data?.items, space.id, ["folder"]);
  const managedReports = managedResourceMetadata(access.data?.items, space.id, ["report"]);
  const managedRows =
    trash || inbox
      ? []
      : [...managedFolders, ...managedReports].filter(
          (item) =>
            (search
              ? item.name.toLocaleLowerCase().includes(search.toLocaleLowerCase())
              : resourcePlacement(item, visibleFolderIds) === folder) &&
            (kind === "all" || item.kind === "folder"),
        );
  const listing = useQuery({
    queryKey: ["library", space.id, folder, trash, search, offset, kind],
    queryFn: () =>
      api.request<LibraryPage>(
        base +
          "?" +
          new URLSearchParams({
            ...(folder ? { parent_id: folder } : {}),
            trash: String(trash),
            search,
            offset: String(offset),
            limit: "50",
            ...(kind === "all" ? {} : { kind }),
          }),
      ),
    enabled: !fileId && !inbox,
  });
  const listedRows = (listing.data?.items ?? []).filter(
    (item) => !access.data || canResource(item, "view"),
  );

  const shownUndeployed =
    trash || inbox || offset > 0 || (folder && !search)
      ? []
      : undeployed.filter(
          ({ resource }) =>
            (kind === "all" || kind === resource.kind) &&
            resource.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
        );
  const file = useQuery({
    queryKey: ["report-file", space.id, ownerId, published, sharedFile],
    queryFn: () =>
      api.request<ReportFile>(
        base + (sharedFile ? "/shared/" : "/") + ownerId + "?published=" + published,
      ),
    enabled: !!fileId,
    refetchOnWindowFocus: true,
    staleTime: 0,
    refetchInterval: (query) => (query.state.data?.source_file_id ? 30000 : false),
    retry: false,
  });


  useAssistantContext(
    ownerId && !trash
      ? {
          kind: file.data?.kind ?? openedReport?.kind ?? "report",
          id: ownerId,
          label: file.data?.name || openedReport?.name || ownerId,
        }
      : null,
  );

  const { spaces } = useSpace();
  const elsewhere = useQuery({
    queryKey: ["report-file-space", ownerId, space.id],
    queryFn: () =>
      findFileSpace(spaces, space.id, (id) =>
        api.request(`/spaces/${id}/files/${ownerId}?published=true`),
      ),
    enabled:
      !sharedFile &&
      !reports.byId?.get(ownerId ?? "") &&
      file.error instanceof ApiError &&
      file.error.status === 404,
    retry: false,
    staleTime: Infinity,
  });
  function goFolder(id: string | null) {
    setOffset(0);
    setSearch("");
    setShowTree(false);
    router.push(route + (id ? "?folder=" + id : ""));
  }
  function open(item: LibraryItem) {
    if (!canResource(item, "view")) return;
    if (item.kind === "folder") {
      goFolder(item.id);
      return;
    }
    openPage(route + "?file=" + item.id);
  }
  async function refreshed() {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ["library", space.id] }),
      cache.invalidateQueries({ queryKey: ["library-folders", space.id] }),
      cache.invalidateQueries({ queryKey: ["report-file", space.id] }),
      cache.invalidateQueries({ queryKey: ["shared-reports", base] }),
      cache.invalidateQueries({ queryKey: ["spaces"] }),
    ]);
  }
  function actions(item: LibraryItem) {

    const managed = isCodeReport(item.kind) && !item.source_file_id;
    const resource = managed ? reports.byId?.get(item.id) : undefined;

    const notMine =
      item.kind !== "folder" && !!access.data && !canResource(item, "edit")
        ? translate("host:m_a379c29913f1")
        : null;
    const why = !managed ? null : !canCode ? t("needEdit") : resource ? notMine : t("notInRepo");
    return trash ? (
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={translate("host:m_0a6a2ca361d9") + item.name}
        disabled={
          !(item.kind === "folder" ? canFolders : canEdit) ||
          new Date(item.expires_at!).getTime() <= Date.now()
        }
        onClick={() => setOperation({ kind: "restore", item })}
      >
        <RotateCcw />
      </Button>
    ) : (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={translate("host:m_762059f0790c") + item.name}
            className="size-11 sm:size-8"
            data-resource-menu-id={item.id}
            data-resource-menu-kind={item.kind === "folder" ? "folder" : "report"}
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
          <DropdownMenuItem disabled={!canResource(item, "view")} onSelect={() => open(item)}>
            {translate("host:m_c771248e511f")}
          </DropdownMenuItem>
          {item.kind !== "folder" && item.kind !== "graphic" && (
            <DropdownMenuItem
              disabled={
                !canResource(item, "copy") || (isExploreKind(item.kind) ? !canCode : managed)
              }
              onSelect={() => setOperation({ kind: "copy", item, sourceSpaceId: space.id })}
            >
              <MenuLabel
                note={
                  isExploreKind(item.kind)
                    ? canCode
                      ? null
                      : t("needEdit")
                    : managed
                      ? t("copyNote")
                      : null
                }
              >
                {translate("host:m_2e99f8f4d854")}
              </MenuLabel>
            </DropdownMenuItem>
          )}
          {item.kind !== "folder" && !item.source_file_id && (
            <DropdownMenuItem
              disabled={!canResource(item, "share") || !item.published_version || space.archived}
              onSelect={() => setSharingItem(item)}
            >
              {" "}
              {translate("common:resourcePeople.crossSpaceSharing")}{" "}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            disabled={!canResource(item, "manage")}
            onSelect={() => {
              const resource = resourceOf(item);
              if (resource) manageResource(resource, accessTrigger.current);
            }}
          >
            <Users />
            {translate("common:resourcePeople.managePermissions")}
          </DropdownMenuItem>

          <DropdownMenuItem
            disabled={item.kind === "graphic" || (managed ? !!why : !canResource(item, "edit"))}
            onSelect={() =>
              managed
                ? setCodeOp({ kind: "rename", resource: resource! })
                : setOperation({ kind: "rename", item })
            }
          >
            <MenuLabel note={why}>{translate("host:m_0d0cbac2eee5")}</MenuLabel>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={item.kind === "graphic" || (managed ? !!why : !canResource(item, "edit"))}
            onSelect={() => setOperation({ kind: "move", item })}
          >
            <MenuLabel note={managed ? (why ?? t("moveNote")) : null}>
              {translate("host:m_fc6bb436b8ca")}
            </MenuLabel>
          </DropdownMenuItem>
          {resource && seesCode && (
            <DropdownMenuItem onSelect={() => setActivityOf(resource)}>
              <History />
              {activityText.title()}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            disabled={managed ? !!why : !canResource(item, "delete")}
            onSelect={() =>
              managed
                ? setCodeOp({ kind: "delete", resource: resource! })
                : setOperation({ kind: "delete", item })
            }
          >
            <MenuLabel note={why}>{translate("host:m_2f9daa828907")}</MenuLabel>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  function fileIcon(item: LibraryItem) {
    return (
      <span className="relative inline-flex shrink-0">
        <ReportKindIcon item={item} />
        {item.source_file_id && (
          <Link2 className="bg-background text-muted-foreground absolute -right-1 -bottom-1 size-2.5 rounded-full" />
        )}
      </span>
    );
  }
  const currentFolder = folders.data?.find((f) => f.id === folder);
  const owned = ownerId ? reports.byId?.get(ownerId) : undefined;


  const seen = useRef<{ id: string; parent: string | null } | null>(null);
  if (ownerId && owned) seen.current = { id: ownerId, parent: file.data?.parent_id ?? null };
  const deletedHere =
    !!ownerId &&
    !owned &&
    !reports.loading &&
    seen.current?.id === ownerId &&
    file.error instanceof ApiError &&
    file.error.status === 404;
  useEffect(() => {
    if (!deletedHere) return;
    const parent = seen.current?.parent ?? null;
    seen.current = null;
    router.replace(route + (parent ? "?folder=" + parent : ""));
  }, [deletedHere, route, router]);
  usePageTabTitle(
    fileId
      ? file.data
        ? localizedText(file.data.document?.localizations, "name", getLocale(), file.data.name)
        : owned?.name
      : trash
        ? translate("host:m_ba35dc23b245")
        : inbox
          ? translate("host:m_e9f3c581a3bb")
          : currentFolder?.name || translate("host:m_c405b02ae3b6"),
    fileId
      ? file.data?.source_file_id
        ? "reference"
        : (file.data?.kind ?? owned?.kind ?? "perspective")
      : "folder",
  );
  if (fileId) {

    if (file.isPending || (!file.data && reports.loading))
      return (
        <p className="p-4" role="status">
          {" "}
          {translate("host:m_0800420db265")}{" "}
        </p>
      );


    if (!owned && elsewhere.isFetching)
      return (
        <p className="p-4" role="status">
          {translate("host:m_0800420db265")}
        </p>
      );
    if (!owned && elsewhere.data)
      return <SpaceSwitchPrompt target={elsewhere.data} path={`${route}?${params}`} />;
    if (!owned && (file.error || !file.data))
      return (
        <div className="p-4">
          <Alert variant="destructive">
            <AlertDescription>
              {file.error?.message || translate("host:m_9154beb65472")}
            </AlertDescription>
          </Alert>
          <Button variant="outline" onClick={() => goFolder(null)}>
            {" "}
            {translate("host:m_5a4fb7e322ec")}{" "}
          </Button>
        </div>
      );
    const kind = file.data?.kind ?? owned!.kind;
    const back = embed ? embed.onBack : () => goFolder(file.data?.parent_id ?? null);

    const kept = (content: ReactNode) => (
      <KeepAlive id={tabKey}>
        <SpaceOverride spaceId={space.id}>{content}</SpaceOverride>
      </KeepAlive>
    );

    if (kind === "dataapp")
      return kept(
        <DataAppEditor
          space={space}
          resource={owned}
          projection={file.data}
          ownerId={ownerId ?? undefined}
          onBack={() => guardLeave(back)}

          readOnly={!!embed}
        />,
      );


    if (kind === "chart" || kind === "dashboard")
      return (
        <LightdashReportShell
          spaceId={space.id}
          fileId={fileId}

          settingsId={ownerId ?? fileId}
          name={file.data?.name ?? owned?.name}
          undeployed={!file.data}
          resource={owned}
          readOnly={!!embed}
          onBack={() =>
            guardLeave(() =>
              fileId !== ownerId ? router.push(route + "?file=" + ownerId) : back(),
            )
          }

          render={(withHeader) =>
            !isLightdashRuntimeSupported() ? (
              <Alert className="m-4 w-auto">
                <AlertDescription> {translate("host:m_8bdd219356c6")} </AlertDescription>
              </Alert>
            ) : kind === "chart" || fileId !== ownerId ? (
              kept(
                withHeader(
                  <LightdashSavedChart space={space} fileId={fileId} onDirtyChange={markDirty} />,
                ),
              )
            ) : (




              kept(
                <div className="min-h-0 flex-1 overflow-y-auto [&>.lightdash-root]:min-h-full">
                  {withHeader(
                    <LightdashDashboard space={space} fileId={fileId} onDirtyChange={markDirty} />,
                  )}
                </div>,
              )
            )
          }
        />
      );
    return kept(
      <ReportEditor
        key={fileId + published + (file.data?.source_file_id ? file.data.published_version : "")}
        space={space}
        resource={sharedFile ? undefined : owned}
        projection={file.data}
        ownerId={ownerId ?? undefined}
        published={published || !!file.data?.source_file_id}
        onDirtyChange={markDirty}
        onBack={() =>
          guardLeave(() => {
            void refreshed();
            if (embed) embed.onBack();
            else if (sharedFile) router.push(route + "?inbox=1");
            else goFolder(file.data?.parent_id ?? null);
          })
        }
      />,
    );
  }
  if (trash) return <RecycleWorkspace spaceId={space.id} />;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        data-slot="workspace-toolbar"
        className="bg-card flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2"
      >
        <h1 className="mr-2 text-sm font-medium">{translate("host:m_c405b02ae3b6")}</h1>
        <Button
          variant="ghost"
          size="icon"
          className="size-11 md:hidden"
          aria-label={translate("host:m_4c671f4d1253")}
          aria-expanded={showTree}
          onClick={() => setShowTree((value) => !value)}
        >
          <Folder />
        </Button>
        <div className="relative min-w-32 flex-1 sm:max-w-sm">
          <Search className="text-muted-foreground absolute top-2.5 left-2 size-4" />
          <Input
            ref={searchTrigger}
            className="pl-8"
            aria-label={translate("host:m_7fffea9ed462")}
            placeholder={translate("host:m_5524c9c4c334")}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setOffset(0);
            }}
          />
        </div>
        <Select
          value={kind}
          onValueChange={(value: "all" | ReportKind) => {
            setKind(value);
            setOffset(0);
          }}
        >
          <SelectTrigger aria-label={translate("host:m_6c7697552a08")} className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="all">{translate("common:reportAllTypes")}</SelectItem>
              {(["chart", "dashboard", "perspective", "graphic", "dataapp"] as const).map((k) => (
                <SelectItem key={k} value={k}>
                  <ReportKindIcon item={{ kind: k, chart_type: null }} />
                  {reportKindLabel(k)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Button
          variant={inbox ? "secondary" : "ghost"}
          size="sm"
          onClick={() => {
            setOffset(0);
            setSearch("");
            router.push(route + (inbox ? "" : "?inbox=1"));
          }}
        >
          <Users /> {translate("host:m_e9f3c581a3bb")}{" "}
        </Button>
        <Button
          variant={trash ? "secondary" : "ghost"}
          size="sm"
          onClick={() => {
            setOffset(0);
            router.push(route + (trash ? "" : "?trash=1"));
          }}
        >
          <Trash2 /> {translate("host:m_ba35dc23b245")}{" "}
        </Button>
        {!trash && !inbox && (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={!canFolders}
              onClick={() => setOperation({ kind: "folder" })}
            >
              <FolderPlus /> {translate("host:m_84244abc71de")}{" "}
            </Button>
            <Button size="sm" disabled={!canEdit} onClick={() => setOperation({ kind: "report" })}>
              <FilePlus2 /> {translate("host:m_07b24b4ad30d")}{" "}
            </Button>

            <ReportTransfer
              spaceId={space.id}
              archived={!!space.archived}
              onImported={() => {
                void cache.invalidateQueries({ queryKey: ["library", space.id] });
                void cache.invalidateQueries({ queryKey: ["library-folders", space.id] });
              }}
            />
          </>
        )}

        {!inbox && repo.canEdit && <DraftBar />}
      </div>
      <div
        data-slot="workspace-panel-header"
        className="flex shrink-0 items-center gap-2 border-b px-3 py-2 text-sm"
      >
        <nav
          aria-label={translate("host:m_c71200b5952e")}
          className="min-w-0 flex-1 overflow-x-auto"
        >
          <ol className="flex items-center gap-1 whitespace-nowrap">
            <li>
              <Button variant="ghost" size="sm" onClick={() => goFolder(null)}>
                {space.name}
              </Button>
            </li>
            {inbox ? (
              <li className="text-muted-foreground">{translate("host:m_75db42ddec88")}</li>
            ) : trash ? (
              <li className="text-muted-foreground">{translate("host:m_5f0d41a615c9")}</li>
            ) : (
              folderAncestors(folders.data || [], folder).map((item) => (
                <li key={item.id} className="flex items-center gap-1">
                  <ChevronRight className="text-muted-foreground size-3.5" />
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-current={item.id === folder ? "page" : undefined}
                    className="max-w-48"
                    title={localizedText(item.localizations, "name", getLocale(), item.name)}
                    onClick={() => goFolder(item.id)}
                  >
                    <span className="truncate">
                      {localizedText(item.localizations, "name", getLocale(), item.name)}
                    </span>
                  </Button>
                </li>
              ))
            )}
          </ol>
        </nav>
        {folder && !trash && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={translate("host:m_a1a5895f719a")}
            onClick={() => goFolder(currentFolder?.parent_id || null)}
          >
            <ChevronLeft />
          </Button>
        )}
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
      {(error || listing.error || folders.error) && (
        <Alert variant="destructive" className="rounded-none">
          <AlertDescription>
            {error || listing.error?.message || folders.error?.message}
          </AlertDescription>
        </Alert>
      )}
      <div className="relative flex min-h-0 flex-1">
        <aside
          data-slot="workspace-panel"
          aria-label={translate("host:m_4c671f4d1253")}
          className={`${showTree ? "block" : "hidden"} bg-background md:bg-muted/20 absolute inset-y-0 left-0 z-20 w-64 shrink-0 overflow-auto border-r p-3 shadow-lg md:static md:block md:w-60 md:shadow-none`}
        >
          <p className="text-muted-foreground px-2 pb-3 text-xs font-medium">
            {translate("host:m_4c671f4d1253")}
          </p>
          <LibraryFolderTree
            spaceId={space.id}
            kind={kind === "all" ? undefined : kind}
            onOpen={open}
            items={visibleFolders}
            managedFolders={managedFolders}
            managedFiles={kind === "all" ? managedReports : []}
            renderManagedActions={managedMenu}
            renderActions={(item) => ("revision" in item ? actions(item) : managedMenu(item))}
            canOpen={(item) => canResource(item, "view")}
            selected={trash || inbox ? "none" : folder}
            onSelect={(id) => {
              if (
                !id ||
                access.data?.items.some(
                  (item) =>
                    item.kind === "folder" && item.id === id && item.permissions.includes("view"),
                )
              )
                goFolder(id);
            }}
          />
        </aside>
        <div data-slot="workspace-panel" className="min-h-0 min-w-0 flex-1 overflow-auto">

          {!folder && !fileId && !trash && !inbox ? <SpaceReadme spaceId={space.id} /> : null}
          <UndeployedReports
            items={shownUndeployed}
            canEdit={canCode}
            onOpen={(id) => openPage(route + "?file=" + encodeURIComponent(id))}
            onRename={(resource) => setCodeOp({ kind: "rename", resource })}
            onDelete={(resource) => setCodeOp({ kind: "delete", resource })}
          />
          {managedRows.length > 0 && (
            <div className="p-3 sm:p-4">
              <ManagedResourceItems items={managedRows} renderActions={managedMenu} />
            </div>
          )}
          {inbox ? (
            <SharedReports
              base={base}
              search={search}
              kind={kind}
              canEdit={canEdit}
              onOpen={(item) => openPage(route + "?sharedFile=" + item.id)}
              onDerive={(item, mode) =>
                setOperation({ kind: mode, item, sourceSpaceId: item.space_id })
              }
            />
          ) : listing.isPending ? (
            <p role="status" className="p-6">
              {" "}
              {translate("host:m_b75809afbe0c")}{" "}
            </p>
          ) : !listedRows.length ? (
            managedRows.length || shownUndeployed.length ? null : (
              <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-3 p-6">
                <FolderOpenIcon />
                <p>
                  {trash
                    ? translate("host:m_351cbe0862c6")
                    : search
                      ? translate("host:m_90df9f728c26")
                      : translate("host:m_f373b03f2381")}
                </p>
              </div>
            )
          ) : layout === "grid" ? (
            <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {listedRows.map((item) => (
                <Card key={item.id} size="sm" className="min-w-0">
                  <CardHeader>
                    <CardTitle className="min-w-0">
                      <button
                        className="flex w-full items-center gap-2 text-left hover:underline"
                        disabled={trash || !canResource(item, "view")}
                        title={item.path}
                        onClick={() => open(item)}
                      >
                        {fileIcon(item)}
                        <span className="truncate">
                          {localizedText(item.localizations, "name", getLocale(), item.name)}
                        </span>
                        {problemDot(item)}
                      </button>
                    </CardTitle>
                    <CardDescription className="truncate" title={item.path}>
                      {search || trash ? item.path : reportTypeText(item)}
                    </CardDescription>
                    <CardAction>{actions(item)}</CardAction>
                  </CardHeader>
                  <CardFooter className="flex flex-wrap justify-between gap-2">
                    <ReportStatus item={item} />
                    <span className="text-muted-foreground text-xs">
                      {trash ? translate("host:m_65eb8dd84052") : translate("host:m_0b65c79cc51f")}
                      {formatDate(trash ? item.expires_at : item.updated_at)}
                    </span>
                  </CardFooter>
                </Card>
              ))}
            </div>
          ) : (
            <div className="p-3 sm:p-4">
              <div data-slot="workspace-cell" className="overflow-hidden rounded-sm border">
                <Table>
                  <TableHeader className="bg-muted/50">
                    <TableRow>
                      <TableHead>{translate("host:m_d44e9b3d3b31")}</TableHead>
                      {!trash && <TableHead>{translate("host:m_ba40014ff496")}</TableHead>}
                      <TableHead className="hidden sm:table-cell">
                        {translate("host:m_6320b4a8722a")}
                      </TableHead>
                      {!trash && (
                        <TableHead className="hidden lg:table-cell">
                          {translate("common:reportCreated")}
                        </TableHead>
                      )}
                      <TableHead className="hidden lg:table-cell">
                        {trash
                          ? translate("host:m_a30f4559821f")
                          : translate("common:reportUpdated")}
                      </TableHead>
                      {!trash && (
                        <TableHead className="hidden xl:table-cell">
                          {translate("common:reportReferences")}
                        </TableHead>
                      )}
                      <TableHead className="w-12">
                        <span className="sr-only">{translate("host:m_ed31fbb483ee")}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {listedRows.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell className="max-w-72 min-w-48 py-3">

                          <div className="flex items-center gap-2">
                            {fileIcon(item)}
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <button
                                  className="max-w-full truncate text-left hover:underline"
                                  disabled={trash || !canResource(item, "view")}
                                  title={item.path}
                                  onClick={() => open(item)}
                                >
                                  {localizedText(
                                    item.localizations,
                                    "name",
                                    getLocale(),
                                    item.name,
                                  )}
                                </button>
                                {problemDot(item)}
                              </div>
                              {(search || trash || reportContentText(item)) && (
                                <p className="text-muted-foreground mt-0.5 truncate text-xs">
                                  {search || trash ? item.path : reportContentText(item)}
                                </p>
                              )}
                            </div>
                          </div>
                        </TableCell>
                        {!trash && (
                          <TableCell className="whitespace-nowrap">
                            {reportTypeText(item)}
                          </TableCell>
                        )}
                        <TableCell className="hidden sm:table-cell">
                          {item.kind === "folder" ? "—" : <ReportStatus item={item} />}
                          {!trash && <ReportSharing item={item} />}
                        </TableCell>
                        {!trash && (
                          <TableCell className="hidden text-xs lg:table-cell">
                            <WhoWhen
                              id={item.created_by}
                              name={item.created_by_name}
                              at={item.created_at}
                              space={space}
                            />
                          </TableCell>
                        )}
                        <TableCell className="hidden text-xs lg:table-cell">
                          {trash ? (
                            <span className="text-muted-foreground">
                              {formatInstant(item.expires_at)}
                            </span>
                          ) : (
                            <WhoWhen
                              id={item.updated_by}
                              name={item.updated_by_name}
                              at={item.updated_at}
                              space={space}
                            />
                          )}
                        </TableCell>
                        {!trash && (
                          <TableCell className="hidden xl:table-cell">
                            <ReportReferences item={item} route={route} />
                          </TableCell>
                        )}
                        <TableCell>{actions(item)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </div>
      </div>
      {!inbox && (
        <footer
          data-slot="workspace-statusbar"
          className="flex min-h-10 shrink-0 flex-wrap items-center justify-end gap-2 border-t px-3 py-1 text-xs"
        >
          <span>
            {translate("host:m_76e547a8fa54")} {listing.data?.total ?? 0}{" "}
            {translate("host:m_49ccde43a154")}
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={translate("host:m_c9b9ae7a6144")}
            disabled={offset === 0}
            onClick={() => setOffset((n) => Math.max(0, n - 50))}
          >
            <ChevronLeft />
          </Button>
          <span>{Math.floor(offset / 50) + 1}</span>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={translate("host:m_8a8542f69648")}
            disabled={offset + 50 >= (listing.data?.total ?? 0)}
            onClick={() => setOffset((n) => n + 50)}
          >
            <ChevronRight />
          </Button>
        </footer>
      )}
      {sharingItem && (
        <ReportSharingDialog
          base={base}
          item={sharingItem}
          onClose={() => setSharingItem(null)}
          onChanged={refreshed}
        />
      )}
      {managing && (
        <ResourceAccessDialog
          key={resourceIdentity(managing)}
          space={space}
          resource={managing}
          onClose={() => setManaging(null)}
          onRestoreFocus={() => {
            accessOpening.current = false;
            const target = accessTrigger.current?.isConnected
              ? accessTrigger.current
              : searchTrigger.current;
            target?.focus();
          }}
        />
      )}
      {activityOf && (
        <HistoryDialog
          resource={{ kind: activityOf.kind, code: activityOf.code, name: activityOf.name }}
          onClose={() => setActivityOf(null)}

          onRestore={
            canCode
              ? (version) =>
                  void restoreReport(change, activityOf, version)
                    .then((title) => {
                      toast.success(
                        title
                          ? translate("common:codeRepo.change.saved", { title })
                          : applyText.applied(),
                      );
                      setActivityOf(null);
                    })
                    .catch((e) => toast.error(e instanceof Error ? e.message : String(e)))
              : undefined
          }
        />
      )}
      {codeOp?.kind === "rename" && (
        <RenameReportDialog resource={codeOp.resource} onClose={() => setCodeOp(null)} />
      )}
      {codeOp?.kind === "delete" && (
        <DeleteReportDialog resource={codeOp.resource} onClose={() => setCodeOp(null)} />
      )}
      {operation && (
        <FileDialog
          key={operation.kind + (operation.item?.id || "")}
          operation={operation}
          createCode={async (kind, name, html) => {

            const created = await createReport(
              change,
              kind,
              name,
              html,
              folderPath(folders.data ?? [], folder),
            );
            if (created.title !== null)
              toast.success(translate("common:codeRepo.change.saved", { title: created.title }));
            router.push(route + "?file=" + encodeURIComponent(created.id));
          }}
          copyCode={async (item, sourceSpaceId, name) => {
            const definition = await api.post<ReportDocument>(base + "/copy-source", {
              source_space_id: sourceSpaceId,
              source_file_id: item.id,
            });
            const created = await copyReport(
              change,
              definition.kind as ExploreKind,
              name,
              definition,
              folderPath(folders.data ?? [], folder),
            );
            if (created.title !== null)
              toast.success(translate("common:codeRepo.change.saved", { title: created.title }));
            router.push(route + "?file=" + encodeURIComponent(created.id));
          }}
          moveCode={async (item, parentId) => {
            const resource = reports.byId?.get(item.id);
            if (!resource) throw new Error(t("notInRepo"));
            const title = await moveReport(
              change,
              resource,
              folderPath(folders.data ?? [], parentId),
            );
            if (title !== null) toast.success(t("moved", { title }));
          }}
          folder={folder}
          folders={folders.data || []}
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
              : searchTrigger.current;
            target?.focus();
          }}
          base={base}
          onClose={() => setOperation(null)}
          onDone={async (created) => {
            setOperation(null);
            setError("");
            await refreshed();
            if (created && created.kind !== "folder") {
              const latest = await access.refetch();
              if (
                latest.data?.items.some(
                  (item) =>
                    item.space_id === space.id &&
                    !item.shared &&
                    item.kind === "report" &&
                    item.id === created.id &&
                    item.permissions.includes("view"),
                )
              )
                router.push(route + "?file=" + encodeURIComponent(created.id));
            }
          }}
        />
      )}
    </div>
  );
}
function FolderOpenIcon() {
  const { locale: uiLocale } = useLocale();

  return <Folder className="size-10 opacity-50" />;
}

export function FileDialog({
  operation,
  folder,
  folders,
  base,
  onClose,
  onDone,
  allowedFolderIds,
  onRestoreFocus,
  createCode,
  copyCode,
  moveCode,
}: {
  operation: FileOperation;
  folder: string | null;
  folders: LibraryItem[];
  base: string;
  onClose: () => void;
  onDone: (created?: LibraryItem) => Promise<void>;
  allowedFolderIds?: ReadonlySet<string>;
  onRestoreFocus?: () => void;

  createCode?: (
    kind: "dashboard" | "dataapp" | ExploreKind,
    name: string,
    html: string,
  ) => Promise<void>;

  copyCode?: (item: LibraryItem, sourceSpaceId: string, name: string) => Promise<void>;

  moveCode?: (item: LibraryItem, parentId: string | null) => Promise<void>;
}) {
  const { locale: uiLocale } = useLocale();

  const [tool, setTool] = useState<ReportKind>("perspective");
  const [appHtml, setAppHtml] = useState("");
  const router = useRouter();

  const chartOnly = operation.kind === "report" && tool === "chart";

  const codeKind = operation.kind === "report" && tool !== "chart" ? tool : null;
  const codeCopy = operation.kind === "copy" && !!copyCode;

  const codeMove =
    operation.kind === "move" &&
    !!moveCode &&
    !!operation.item &&
    isCodeReport(operation.item.kind) &&
    !operation.item.source_file_id;
  const [name, setName] = useState(operation.item?.name || "");
  const originalParent =
    operation.kind === "copy" || operation.kind === "reference"
      ? folder
      : operation.item
        ? operation.item.parent_id
        : folder;
  const [parent, setParent] = useState(originalParent || "root");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const title = {
    folder: translate("host:m_84244abc71de"),
    report: translate("host:m_07b24b4ad30d"),
    rename: translate("host:m_0d0cbac2eee5"),
    move: translate("host:m_55ab8905164d"),
    delete: translate("host:m_2f9daa828907"),
    restore: translate("host:m_56c4ecf097bd"),
    copy: translate("host:m_2e99f8f4d854"),
    reference: translate("host:m_ee95a3884bf0"),
  }[operation.kind];
  const [conflict, setConflict] = useState<LibraryNameResult | null>(null);
  useEffect(() => {
    setConflict(null);
  }, [name, parent]);
  async function submit(keepBoth = false) {
    setBusy(true);
    setError("");
    try {
      const item = operation.item;
      const destination = {
        name,
        parent_id: parent === "root" ? null : parent,
        keep_both: keepBoth,
      };
      if (codeCopy && item) {
        await copyCode!(item, operation.sourceSpaceId || item.space_id, name.trim());
        onClose();
      } else if (operation.kind === "reference" && item) {
        const created = await api.request<ReportFile>(base + "/derive", {
          method: "POST",
          body: {
            ...destination,
            source_space_id: operation.sourceSpaceId || item.space_id,
            source_file_id: item.id,
          },
        });
        await onDone(created);
      } else if (codeMove && item) {
        await moveCode!(item, parent === "root" ? null : parent);
        onClose();
      } else if (operation.kind === "report" && tool === "chart") {

        router.push("/explore");
        onClose();
      } else if (codeKind && createCode) {
        await createCode(codeKind, name.trim(), appHtml);
        onClose();
      } else if (operation.kind === "folder" || operation.kind === "report") {
        const created = await api.request<ReportFile>(base, {
          method: "POST",
          body: {
            ...destination,


            kind: operation.kind === "folder" ? "folder" : tool,
          },
        });
        await onDone(created);
      } else if (item) {
        await request(base + "/" + item.id + (operation.kind === "restore" ? "/restore" : ""), {
          method:
            operation.kind === "delete"
              ? "DELETE"
              : operation.kind === "restore"
                ? "POST"
                : "PATCH",
          body:
            operation.kind === "delete"
              ? { expected_revision: item.revision }
              : { ...destination, expected_revision: item.revision },
        });
        await onDone();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : translate("host:m_0c3b4cf7aa25"));
      if (e instanceof ApiError && e.status === 409 && operation.kind !== "delete") {
        try {
          setConflict(
            await api.request<LibraryNameResult>(base + "/name-check", {
              method: "POST",
              body: {
                name,
                parent_id: parent === "root" ? null : parent,
                exclude_id: ["rename", "move", "restore"].includes(operation.kind)
                  ? operation.item?.id
                  : undefined,
              },
            }),
          );
        } catch {
          setConflict(null);
        }
      }
    } finally {
      setBusy(false);
    }
  }
  if (operation.kind === "delete" && operation.item) {
    return (
      <DeleteDialog
        target={{
          name,
          path: base + "/" + operation.item.id,
          body: { expected_revision: operation.item.revision },
          permanent: !!operation.item.deleted_at,
          description:
            operation.item.kind === "folder" ? translate("host:m_8e7db44dd3e2") : undefined,
        }}
        onClose={onClose}
        onDeleted={async () => {
          await onDone();
        }}
      />
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        onCloseAutoFocus={(event) => {
          if (onRestoreFocus) {
            event.preventDefault();
            onRestoreFocus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {operation.kind === "delete"
              ? translate("host:m_5e3022662477")
              : operation.kind === "report"
                ? translate("host:m_129c52ffcb68")
                : translate("host:m_db0f7c4eb829")}
          </DialogDescription>
        </DialogHeader>
        {operation.kind === "delete" ? (
          <p>
            {translate("host:m_18c982ddaf01")}
            {name}”？
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            {operation.kind === "report" && (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-sm font-medium">
                  {translate("host:m_ee44ca687c0c")}
                </legend>
                <RadioGroup
                  value={tool}
                  onValueChange={(value: ReportKind) => setTool(value)}
                  className="grid gap-2 sm:grid-cols-2"
                >
                  <Label
                    htmlFor="draw-perspective"
                    className="has-[[data-state=checked]]:border-primary flex cursor-pointer items-start gap-3 rounded-lg border p-3"
                  >
                    <RadioGroupItem
                      id="draw-perspective"
                      value="perspective"
                      aria-label={translate("host:m_2efef4fbaf59")}
                    />
                    <span className="flex flex-col gap-1">
                      <span className="flex items-center gap-2">
                        <ReportKindIcon item={{ kind: "perspective", chart_type: null }} />{" "}
                        {translate("host:m_2efef4fbaf59")}{" "}
                      </span>
                      <span className="text-muted-foreground text-xs font-normal">
                        {" "}
                        {translate("host:m_248fac4198da")}{" "}
                      </span>
                    </span>
                  </Label>
                  <Label
                    htmlFor="draw-chart"
                    className="has-[[data-state=checked]]:border-primary flex cursor-pointer items-start gap-3 rounded-lg border p-3"
                  >
                    <RadioGroupItem
                      id="draw-chart"
                      value="chart"
                      aria-label={translate("host:m_8cb443ab8379")}
                    />
                    <span className="flex flex-col gap-1">
                      <span className="flex items-center gap-2">
                        <ReportKindIcon item={{ kind: "chart", chart_type: null }} />{" "}
                        {translate("host:m_8cb443ab8379")}{" "}
                      </span>
                      <span className="text-muted-foreground text-xs font-normal">
                        {" "}
                        {translate("host:m_ba325a2016e3")}{" "}
                      </span>
                    </span>
                  </Label>
                  <Label
                    htmlFor="draw-dashboard"
                    className="has-[[data-state=checked]]:border-primary flex cursor-pointer items-start gap-3 rounded-lg border p-3"
                  >
                    <RadioGroupItem
                      id="draw-dashboard"
                      value="dashboard"
                      aria-label={translate("host:m_0072da457a09")}
                    />
                    <span className="flex flex-col gap-1">
                      <span className="flex items-center gap-2">
                        <ReportKindIcon item={{ kind: "dashboard", chart_type: null }} />{" "}
                        {translate("host:m_0072da457a09")}{" "}
                      </span>
                      <span className="text-muted-foreground text-xs font-normal">
                        {" "}
                        {translate("host:m_a90cba4b9b40")}{" "}
                      </span>
                    </span>
                  </Label>
                  <Label
                    htmlFor="draw-dataapp"
                    className="has-[[data-state=checked]]:border-primary flex cursor-pointer items-start gap-3 rounded-lg border p-3"
                  >
                    <RadioGroupItem
                      id="draw-dataapp"
                      value="dataapp"
                      aria-label={translate("common:reportDataApp")}
                    />
                    <span className="flex flex-col gap-1">
                      <span className="flex items-center gap-2">
                        <ReportKindIcon item={{ kind: "dataapp", chart_type: null }} />
                        {translate("common:reportDataApp")}
                      </span>
                      <span className="text-muted-foreground text-xs font-normal">
                        {" "}
                        {translate("host:m_27a976e1d541")}{" "}
                      </span>
                    </span>
                  </Label>
                </RadioGroup>
              </fieldset>
            )}
            {operation.kind === "report" && tool === "dataapp" && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="app-html">{translate("host:m_867627445da0")}</Label>
                <Input
                  id="app-html"
                  type="file"
                  accept=".html,.zip,text/html,application/zip"
                  onChange={(e) => {
                    const picked = e.target.files?.[0];
                    if (!picked) return;
                    void readAppFile(picked)
                      .then(({ html, warnings }) => {
                        setAppHtml(html);
                        if (warnings.length) toast.warning(warnings.slice(0, 3).join("；"));
                      })
                      .catch((err: unknown) =>
                        toast.error(
                          err instanceof Error ? err.message : translate("host:m_6aa27f14bff1"),
                        ),
                      );
                  }}
                />
              </div>
            )}
            {operation.kind === "report" && isCodeReport(tool) && (
              <p className="text-muted-foreground text-xs">{t("codeNote")}</p>
            )}
            {codeMove && <p className="text-muted-foreground text-xs">{t("moveNote")}</p>}
            {!chartOnly && (
              <>
                {!codeMove && (
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="file-name">{translate("host:m_d44e9b3d3b31")}</Label>
                    <Input
                      id="file-name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      autoFocus
                      maxLength={200}
                    />
                  </div>
                )}
                {!codeKind && !codeCopy && (
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="file-folder">{translate("host:m_9314516c6688")}</Label>
                    <Select value={parent} onValueChange={setParent}>
                      <SelectTrigger id="file-folder" className="w-full">
                        <SelectValue
                          placeholder={translate(
                            "common:settings.folderPermissions.parentUnavailable",
                          )}
                        />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="root">{translate("host:m_dbb2a6bb6ed1")}</SelectItem>
                        {folders
                          .filter((f) => f.id !== operation.item?.id)
                          .map((f) => (
                            <SelectItem
                              key={f.id}
                              value={f.id}
                              disabled={
                                allowedFolderIds !== undefined && !allowedFolderIds.has(f.id)
                              }
                            >
                              {f.path}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                    <p className="text-muted-foreground text-xs">
                      {parent === "root" ? "" : folders.find((f) => f.id === parent)?.path}/
                      {name || translate("host:m_a6e48adc26d6")}
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {conflict?.conflict && (
          <div className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
            <p>
              {" "}
              {translate("host:m_606acef5b62f")}
              {conflict.suggested_name} {translate("host:m_1c18fcc0982c")}{" "}
            </p>
            <Button variant="outline" disabled={busy} onClick={() => void submit(true)}>
              {" "}
              {translate("host:m_9fba03c981e1")}{" "}
            </Button>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {" "}
            {translate("host:m_2cd0f3be8738")}{" "}
          </Button>
          <Button
            disabled={
              busy ||
              (!chartOnly && !name.trim()) ||
              (tool === "dataapp" && operation.kind === "report" && !appHtml)
            }
            variant={operation.kind === "delete" ? "destructive" : "default"}
            onClick={() => void submit()}
          >
            {busy
              ? translate("host:m_574ec7517de1")
              : operation.kind === "delete"
                ? translate("host:m_c426154feb8c")
                : chartOnly
                  ? translate("host:m_3a2f5898903f")
                  : translate("host:m_fac2a67ad878")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}





function LightdashReportShell({
  spaceId,
  fileId,
  settingsId,
  name,
  undeployed,
  resource,
  readOnly = false,
  onBack,
  render,
}: {
  spaceId: string;
  fileId: string;
  settingsId: string;
  name?: string;
  undeployed: boolean;
  resource?: CodeResource;

  readOnly?: boolean;
  onBack: () => void;
  render: (withHeader: (node: ReactNode) => ReactNode) => ReactNode;
}) {
  const slots = useReportBarSlots({
    onBack,
    undeployed,
    resource,
    extra:
      undeployed || readOnly ? undefined : <AccessLogButton spaceId={spaceId} fileId={fileId} />,
    settings:
      undeployed || readOnly ? undefined : { id: settingsId, name: name ?? resource?.name ?? "" },
  });
  useEffect(() => {
    if (!undeployed) void recordView(spaceId, fileId);
  }, [spaceId, fileId, undeployed]);


  const access = useResourceAccess(spaceId, "report", undeployed ? "" : settingsId);
  const exportable = undeployed || !!access.data?.allowed_actions.includes("export");
  useEffect(() => {
    setReportExport(exportable);
    return () => setReportExport(null);
  }, [exportable]);


  const locked =
    readOnly || (!undeployed && !!access.data && !access.data.allowed_actions.includes("edit"));

  const mayEdit = !!access.data?.explanation.some(
    (item) => item.action === "edit" && item.operation_allowed,
  );
  useEffect(() => {
    setReportEdit(!locked);
    return () => setReportEdit(null);
  }, [locked]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {readOnly ? null : <ReportBanner resource={resource} />}
      {locked && mayEdit && !readOnly ? (
        <p
          data-slot="report-not-owner"
          className="bg-muted/50 text-muted-foreground border-b px-4 py-1.5 text-xs"
        >
          {translate("host:m_bd7af2fcfe30")}
        </p>
      ) : null}
      {render((node) => (
        <ReportHeaderProvider slots={slots}>{node}</ReportHeaderProvider>
      ))}
    </div>
  );
}
