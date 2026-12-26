"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import type { Locale } from "@/i18n/config";
import { translateHostText } from "@/i18n/host-text";

import { cn } from "@/lib/utils";
import { MetadataCells } from "./metadata";
import {
  CreateCodeResourceDialog,
  DeleteCodeDialog,
  useCodeResourceOps,
  type CodeTarget,
} from "./code-resource";
import { DraftBar } from "@/components/code/draft-bar";
import { RecycleWorkspace } from "@/components/recycle/workspace";
import { DeleteDialog } from "@/components/recycle/delete-dialog";
import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { usePageOpeningNavigation } from "@/components/page-opening-provider";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Database,
  Layers,
  Network,
  Folder,
  Search,
  List,
  LayoutGrid,
  MoreHorizontal,
  ChevronRight,
  Move,
} from "lucide-react";
import { FolderPlus, Plus, RotateCcw, Trash2, Download } from "@/components/icons/animated";
import { Tabs, TabsList, TabsTrigger } from "@/components/animate-ui/components/radix/tabs";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/components/animate-ui/components/radix/toggle-group";
import { SlidingNumber } from "@/components/animate-ui/primitives/texts/sliding-number";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { STAGGER, staggerDelay } from "@/components/motion";


const CARD_HOVER =
  "transition-[translate,box-shadow] duration-150 hover:-translate-y-0.5 hover:shadow-md motion-reduce:hover:translate-y-0";
import { collectionLiveStatus, upgradableBindings } from "@/lib/dataset-collection-form";
import { api } from "@/lib/api";
import { formatDate, formatInstant } from "@/lib/format";
import { useCollectionStatuses, useDatasets, useDatasetCollections, useWhoAmI } from "@/lib/hooks";
import { useSemanticModels } from "@/lib/semantic-model-hooks";
import { useCodeRepo, useCodeResources } from "@/lib/code-change";
import { useNewInStash } from "@/lib/code-stash";
import { modelApplyText } from "@/lib/model-apply-text";
import { isCodeKind, type CodeFactoryKind } from "@/lib/code-platform";
import type {
  DatasetAsset,
  CollectionStatus,
  CollectionTableCandidate,
  DatasetCollectionRecord,
  LibraryItem,
  LibraryPage,
  FactoryExportItem,
  FactoryMetadata,
  SpaceSummary,
  ResourceSummary,
} from "@/lib/contracts.gen";
import { useSpace } from "@/components/space-provider";
import { builderPermission, canDiscoverBuilders, canUpload } from "@/lib/builder-access";
import { useGovernance } from "@/lib/authorization-hooks";
import { usePageTabTitle } from "@/components/page-tabs-provider";
import { PageTabs } from "@/components/page-tabs";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { AssistantDockButton } from "@/components/assistant/assistant-dock";
import { codeOfInstance } from "@/lib/assistant/context-label";
import { useAssistantContext } from "@/lib/assistant/context-registry";
import { InboxButton } from "@/components/inbox-button";
import { JobQueueButton } from "@/components/job-queue-button";
import { DownloadCenterButton } from "@/components/download-center-button";
import {
  LibraryFolderTree,
  ManagedResourceItems,
  ResourcePermissionsMenu,
  folderAncestors,
} from "@/components/explorers/library-folder-tree";
import { ResourceAccessDialog } from "@/components/spaces/resource-access";
import {
  managedResourceMetadata,
  resourceIdentity,
  resourcePlacement,
} from "@/lib/library-resource-permissions";
import { FileDialog, type FileOperation } from "@/components/explorers/report-library";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Field, FieldLabel, FieldDescription } from "@/components/ui/field";
import { Checkbox } from "@/components/animate-ui/components/radix/checkbox";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import { Card, CardHeader, CardTitle, CardDescription, CardAction } from "@/components/ui/card";
import { DOWNLOADS_KEY } from "@/lib/download-center";
import { useCanBindRowPolicies } from "@/lib/row-policy-hooks";
import { exportPackage, exportTitle, type ExportData } from "@/lib/factory-migration";
import { useSingleFlight } from "@/lib/single-flight";
import { CopyDialog } from "@/components/code/copy-dialog";
import { modelCode } from "@/lib/code-apply";
import { copyText } from "@/lib/copy-text";

import { ExportWizard } from "./export-dialog";
import { FactoryImportDialog } from "./import-dialog";
import { PendingImports, pendingSeedsKey } from "./pending-imports";

type Kind = "table" | "collection" | "model";
type Filter = Kind | "all";
type Item = {
  id: string;
  name: string;
  kind: Kind;
  folder: string | null;
  parentId?: string | null;
  status: string;
  tone?: RowStatus["tone"];
  hint?: string;
  description: string;
  platform: boolean;

  undeployed?: boolean;

  owner?: { id: string; name: string };
};



const NEW_LABEL = {
  collection: () => translate("host:m_1b2c9b84e84d"),
  model: () => translate("host:m_b5a68ee2eabb"),
  table: () => translate("host:m_bbb471c60024"),
} as const;

const labels = {

  get report() {
    return translate("host:m_902b4f14042a");
  },
  get chart() {
    return translate("host:m_8cb443ab8379");
  },
  get dashboard() {
    return translate("host:m_0072da457a09");
  },
  get dataapp() {
    return translate("host:m_78e74838ab3d");
  },
  get graphic() {
    return translate("host:m_999a7229a7f5");
  },
  get perspective() {
    return translate("host:m_b2c47bafe303");
  },
  get table() {
    return translate("host:m_73700494331f");
  },
  get collection() {
    return translate("host:m_bc51fb4e2e35");
  },
  get model() {
    return translate("host:m_0dcd014156b8");
  },
};
const icons = { table: Database, collection: Layers, model: Network };

function OwnerBadge({ owner }: { owner?: { id: string; name: string } }) {
  if (!owner) return null;
  return (
    <Badge
      variant="secondary"
      className="mt-1 h-4 max-w-full gap-1 px-1.5 text-[10px] font-normal"
      data-testid="owner-badge"
      title={translate("common:dataFactory.fromDatasetTitle", { name: owner.name })}
    >
      <Layers className="size-2.5 shrink-0" />
      <span className="truncate">
        {translate("common:dataFactory.fromDataset", { name: owner.name })}
      </span>
    </Badge>
  );
}



const iconTones = {
  table: "text-sky-600 dark:text-sky-400",
  collection: "text-violet-600 dark:text-violet-400",
  model: "text-orange-600 dark:text-orange-400",
};
type RowStatus = { text: string; tone?: "busy" | "failed" | "pending"; hint?: string };


function collectionRowStatus(
  record: DatasetCollectionRecord,
  status: CollectionStatus | undefined,
  uiLocale: Locale,
): RowStatus {
  const { active, last_failure: failure, current } = status ?? {};
  if (active?.follow)
    return {
      tone: "busy",
      text: translate("host:m_7e4a7b7c9a77"),
      hint: active.follow.waiting,
    };
  if (active) {
    const { done = 0, total = 0 } = active.progress ?? {};
    return {
      tone: "busy",

      text:
        active.status === "queued" || !total
          ? translate("host:m_100f82f1ae92")
          : translate("host:m_54bab113ee0a", { v0: Math.min(done + 1, total), v1: total }),
    };
  }
  if (failure) {
    const names = new Map(
      (record.draft.tables ?? []).map((t) => [t.id, localizedRecordField(t, "name", uiLocale)]),
    );
    const failed = Object.keys(failure.failed_tables ?? {}).map((id) => names.get(id) ?? id);
    return {
      tone: "failed",
      text: translate(
        failure.status === "cancelled" ? "host:m_35c05abe24ae" : "host:m_e034706d787d",
        {
          v0: failed.length
            ? new Intl.ListFormat(uiLocale, { type: "conjunction" }).format(failed)
            : (failure.error ?? "—"),
        },
      ),
    };
  }
  if (current) {
    const edited =
      record.published_revision != null && record.draft_revision !== record.published_revision;
    const at = formatInstant(current.finished_at ?? current.created_at);
    return edited
      ? {
          tone: "pending",
          text: translate("host:m_77079421c34f", {
            v0: current.number,
            v1: at,
            v2: translate("host:m_41df60ffba73"),
          }),
        }
      : { text: translate("host:m_06671567c390", { v0: current.number, v1: at }) };
  }
  return { text: collectionLiveStatus(record) };
}




function statusTone(status: string, tone?: RowStatus["tone"]): string {
  if (tone === "failed") return "border-destructive/20 bg-destructive/10 text-destructive";
  if (tone === "busy")
    return "border-sky-600/20 bg-sky-500/10 text-sky-700 dark:border-sky-400/20 dark:text-sky-400";
  if (tone === "pending" || status === translate("host:m_41df60ffba73")) {
    return "border-amber-600/20 bg-amber-500/10 text-amber-700 dark:border-amber-400/20 dark:text-amber-400";
  }
  if (status === translate("host:m_a8c3698b5b8c"))
    return "border-transparent bg-muted text-muted-foreground";
  if (
    status === translate("host:m_dfb802238b38") ||
    status === translate("host:m_d334724d6b2f") ||
    status.startsWith(translate("host:m_58e1bd7474ba"))
  ) {
    return "border-emerald-600/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/20 dark:text-emerald-400";
  }
  return "";
}
const paths = {
  table: "/admin/datasets/edit",
  collection: "/admin/collections/edit",
  model: "/models/edit",
};


const apiPaths = { table: "datasets", collection: "dataset-collections", model: "semantic-models" };
const resourcePath = (kind: Kind, id: string) => `/${apiPaths[kind]}/${encodeURIComponent(id)}`;
export function DataFactory() {
  const { locale: uiLocale } = useLocale();

  const who = useWhoAmI();
  const { current, isLoading } = useSpace();
  const resources = useGovernance(current?.id ?? "", "resources", !!current);
  return (
    <section
      aria-label={translate("host:m_fbd183c8b49d")}
      className="bg-background flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <header
        data-slot="workspace-toolbar"
        className="flex h-10 shrink-0 items-center gap-2 border-b px-2"
      >
        <SidebarTrigger />
        <PageTabs />
        <AssistantDockButton />
        <JobQueueButton />
        <DownloadCenterButton />
        <InboxButton />
      </header>
      {isLoading || who.isLoading || (current && resources.isPending) ? (
        <Skeleton className="m-4 h-40" />
      ) : who.data?.role !== "admin" &&
        !canDiscoverBuilders(current?.permissions, resources.data?.items, current?.id) ? (
        <Alert>
          <AlertDescription>{translate("common:settings.managementDenied")}</AlertDescription>
        </Alert>
      ) : current ? (
        <FactoryLibrary
          key={current.id}
          spaceId={current.id}
          space={current}
          canFolders={!current.archived && current.permissions.includes("folders.manage")}
          archived={current.archived}
          role={who.data?.role}
          capabilities={current.permissions}
        />
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{translate("host:m_b5f000bebbb0")}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}
    </section>
  );
}
function FactoryLibrary({
  spaceId,
  space,
  canFolders,
  archived,
  role,
  capabilities,
}: {
  spaceId: string;
  space: SpaceSummary;
  canFolders: boolean;
  archived: boolean;
  role?: string;
  capabilities: string[];
}) {
  const { locale: uiLocale } = useLocale();

  const router = useRouter(),
    params = useSearchParams(),
    cache = useQueryClient();
  const { openPage } = usePageOpeningNavigation();
  const folder = params.get("folder") || null,
    trash = params.get("trash") === "1";


  const rawKind = params.get("kind");
  const filter: Filter =
    rawKind === "model" || rawKind === "table" || rawKind === "collection" ? rawKind : "all";
  const base = `/spaces/${spaceId}/files`;
  const [search, setSearch] = useState("");
  const [layout, setLayout] = useState<"list" | "grid">("list");
  const [showTree, setShowTree] = useState(false);
  const [folderOp, setFolderOp] = useState<FileOperation | null>(null);
  const [fileOp, setFileOp] = useState<{
    kind: "rename" | "move" | "delete";
    item: Item;
  } | null>(null);
  const [creating, setCreating] = useState<"collection" | "model" | null>(null);
  const [copying, setCopying] = useState<Item | null>(null);


  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkOp, setBulkOp] = useState<"move" | "delete" | null>(null);
  const [exporting, setExporting] = useState(false);

  const exportOnce = useSingleFlight();
  const [managing, setManaging] = useState<ResourceSummary | null>(null);
  const accessTrigger = useRef<HTMLButtonElement | null>(null);
  const accessOpening = useRef(false);
  const searchTrigger = useRef<HTMLInputElement>(null);
  const manageResource = (item: ResourceSummary, trigger: HTMLButtonElement | null) => {
    accessTrigger.current = trigger;
    accessOpening.current = true;
    setManaging(item);
  };
  const managedMenu = (item: ResourceSummary) => (
    <ResourcePermissionsMenu resource={item} disabled={archived} onManage={manageResource} />
  );
  useEffect(() => setPicked(new Set()), [folder, filter, trash]);
  const datasets = useDatasets({ includeInternal: true }),
    collections = useDatasetCollections(),
    models = useSemanticModels(),
    statuses = useCollectionStatuses(),
    codeRepo = useCodeRepo(),
    codeResources = useCodeResources();
  const canBindRowPolicies = useCanBindRowPolicies(spaceId, codeRepo.level);
  const statusById = new Map((statuses.data ?? []).map((s) => [s.collection_id, s]));
  const collectionById = new Map((collections.data ?? []).map((c) => [c.draft.id, c]));
  const folders = useQuery({
    queryKey: ["library-folders", spaceId],
    queryFn: () => api.get<LibraryItem[]>(base + "/folders"),
  });
  const recycled = useQuery({
    queryKey: ["factory-trash", spaceId],
    queryFn: async () => {
      const result: LibraryItem[] = [];
      let offset = 0;
      while (true) {
        const page = await api.get<LibraryPage>(base + `?trash=true&limit=200&offset=${offset}`);
        result.push(...page.items.filter((i) => i.kind === "folder"));
        offset += page.items.length;
        if (offset >= page.total || !page.items.length) break;
      }
      return result;
    },
    enabled: trash,
  });
  const access = useGovernance(spaceId, "resources");
  const resourceOf = (kind: ResourceSummary["kind"], id: string) =>
    access.data?.items.find(
      (item) => item.space_id === spaceId && !item.shared && item.kind === kind && item.id === id,
    );
  const canFolder = (
    item: LibraryItem | ResourceSummary,
    action: ResourceSummary["permissions"][number],
  ) =>
    (!archived || action === "view") &&
    !!resourceOf("folder", item.id)?.permissions.includes(action);
  const dirs = (folders.data ?? []).filter((item) => !access.data || canFolder(item, "view"));
  const managedFolders = managedResourceMetadata(access.data?.items, spaceId, ["folder"]);
  const actionsById = new Map(
    access.data?.items.map((item) => [`${item.kind}:${item.id}`, item.permissions]),
  );



  const canItem = (item: Item, action: string): boolean => {

    if (item.owner)
      return (
        action === "view" ||
        (action === "export" &&
          canItem({ ...item, kind: "collection", id: item.owner.id, owner: undefined }, action))
      );

    if (action === "export" && (item.platform || item.undeployed)) return false;
    const codeWrite = action === "edit" || action === "delete";
    if (isCodeKind(item.kind) && codeWrite && !codeRepo.canEdit) return false;

    if (item.kind === "table" && item.platform && codeWrite) return false;
    if (item.undeployed) return action === "view" || codeWrite;
    return builderPermission(
      {
        kind: item.kind,
        role,
        spaceId: item.platform ? null : spaceId,
        capabilities,
        resourceActions: actionsById.get(`${item.kind}:${item.id}`),
        archived,
      },
      action,
    );
  };
  const canCreate = (kind: Kind) =>
    builderPermission({ kind, role, spaceId, capabilities, archived }, "create") &&
    (!isCodeKind(kind) || codeRepo.canEdit);
  const metadata = useQuery({
    queryKey: ["factory-metadata", spaceId],
    queryFn: () => api.get<FactoryMetadata[]>("/data-factory/metadata"),
    staleTime: 0,
  });
  const metadataById = new Map(metadata.data?.map((item) => [`${item.kind}:${item.id}`, item]));
  const folderIds = new Set(dirs.map((f) => f.id));
  const placement = (id: string | null | undefined) => (id && folderIds.has(id) ? id : null);



  const modelRowVisible = (models.data ?? []).some(
    (m) =>
      m.published_revision &&
      (!m.draft.space_id || m.draft.space_id === spaceId) &&
      (search
        ? `${localizedRecordField(m.draft, "name", uiLocale)} ${m.draft.id} ${localizedRecordField(m.draft, "description", uiLocale)}`
            .toLowerCase()
            .includes(search.toLowerCase())
        : placement(m.draft.folder_id) === folder),
  );
  const candidates = useQuery({
    queryKey: ["collection-binding-candidates"],
    queryFn: () => api.get<CollectionTableCandidate[]>("/dataset-collections/binding-candidates"),
    enabled: !trash && (filter === "model" || filter === "all") && modelRowVisible,
  });

  const projected = new Set([
    ...(collections.data ?? []).map((c) => `collection:${c.draft.id}`),
    ...(models.data ?? []).map((m) => `model:${m.draft.id}`),
    ...(datasets.data ?? []).map((d) => `table:${d.id}`),
  ]);

  const stashed = useNewInStash(spaceId, !trash && !!codeResources.data);
  const inRepo = new Set((codeResources.data ?? []).map((r) => `${r.kind}:${r.code}`));
  const notApplied: Item[] = (stashed.data ?? []).flatMap((entry) => {
    const kind = entry.kind === "dataset" ? "collection" : entry.kind;
    if (!isCodeKind(kind) || projected.has(`${kind}:${entry.code}`)) return [];
    if (inRepo.has(`${entry.kind}:${entry.code}`)) return [];
    const name = (entry.definition as { name?: unknown }).name;
    return [
      {
        id: entry.code,
        name: typeof name === "string" && name ? name : entry.code,
        kind,
        folder: null,
        status: modelApplyText.notApplied(),
        tone: "pending" as const,
        description: "",
        platform: false,
        undeployed: true,
      },
    ];
  });
  const undeployed: Item[] = (codeResources.data ?? []).flatMap((resource) => {
    const kind = resource.kind === "dataset" ? "collection" : resource.kind;
    if (!isCodeKind(kind) || projected.has(`${kind}:${resource.code}`)) return [];
    return [
      {
        id: resource.code,
        name: resource.name,
        kind,
        folder: null,
        status: translate("common:codeRepo.platform.factory.undeployed"),
        tone: "pending" as const,
        description: "",
        platform: false,
        undeployed: true,
      },
    ];
  });
  const items: Item[] = [
    ...(datasets.data ?? [])
      .filter((d) => !d.space_id || d.space_id === spaceId)
      .filter((d) =>
        d.origin === "dataset_internal"
          ?
            !!collectionById.get(d.owner_dataset_id ?? "") &&
            (!access.data ||
              !!resourceOf("collection", d.owner_dataset_id ?? "")?.permissions.includes("view"))
          : !d.space_id || !access.data || resourceOf("table", d.id)?.permissions.includes("view"),
      )
      .map((d) => {
        const owner =
          d.origin === "dataset_internal"
            ? collectionById.get(d.owner_dataset_id ?? "")
            : undefined;

        const folderId = owner ? owner.draft.folder_id : d.folder_id;
        return {
          id: d.id,
          name: localizedRecordField(d, "name", uiLocale),
          kind: "table" as const,
          folder: placement(folderId),
          parentId: folderId,
          status:
            d.enabled === false
              ? translate("host:m_a8c3698b5b8c")
              : translate("host:m_dfb802238b38"),
          description: localizedRecordField(d, "description", uiLocale),
          platform: !d.space_id,
          ...(owner
            ? {
                owner: {
                  id: owner.draft.id,
                  name: localizedRecordField(owner.draft, "name", uiLocale),
                },
              }
            : {}),
        };
      }),
    ...(collections.data ?? [])
      .filter((c) => !c.draft.space_id || c.draft.space_id === spaceId)
      .filter(
        (c) =>
          !c.draft.space_id ||
          !access.data ||
          resourceOf("collection", c.draft.id)?.permissions.includes("view"),
      )
      .map((c) => ({
        id: c.draft.id,
        name: localizedRecordField(c.draft, "name", uiLocale),
        kind: "collection" as const,
        folder: placement(c.draft.folder_id),
        parentId: c.draft.folder_id,
        ...(({ text, tone, hint }) => ({ status: text, tone, hint }))(
          collectionRowStatus(c, statusById.get(c.draft.id), uiLocale),
        ),
        description: localizedRecordField(c.draft, "description", uiLocale),
        platform: !c.draft.space_id,
      })),
    ...(models.data ?? [])
      .filter((m) => !m.draft.space_id || m.draft.space_id === spaceId)
      .filter(
        (m) =>
          !m.draft.space_id ||
          !access.data ||
          resourceOf("model", m.draft.id)?.permissions.includes("view"),
      )
      .map((m) => ({
        id: m.draft.id,
        name: localizedRecordField(m.draft, "name", uiLocale),
        kind: "model" as const,
        folder: placement(m.draft.folder_id),
        parentId: m.draft.folder_id,
        status: m.published_revision
          ? upgradableBindings(m.draft.bindings ?? {}, candidates.data ?? [])
            ? translate("host:m_1433e7b509b5")
            : translate("host:m_d334724d6b2f")
          : translate("host:m_2a2fd29bd27a"),
        description: localizedRecordField(m.draft, "description", uiLocale),
        platform: !m.draft.space_id,
      })),
    ...undeployed,
    ...notApplied,
  ];
  const managedFiles = managedResourceMetadata(access.data?.items, spaceId, [
    "table",
    "collection",
    "model",
  ]);
  const managedRows = trash
    ? []
    : [...managedFolders, ...managedFiles].filter(
        (item) =>
          (filter === "all" || item.kind === "folder" || item.kind === filter) &&
          (search
            ? item.name.toLocaleLowerCase().includes(search.toLocaleLowerCase())
            : resourcePlacement(item, folderIds) === folder),
      );
  const matches = (i: Item) =>
    (filter === "all" || i.kind === filter) &&
    (!search || `${i.name} ${i.id} ${i.description}`.toLowerCase().includes(search.toLowerCase()));
  const files = items
    .filter((i) => matches(i) && (search || i.folder === folder))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  const pickKey = (i: Item) => `${i.kind}:${i.id}`;
  const pickedItems = files.filter((i) => picked.has(pickKey(i)));

  const [single] = pickedItems.length === 1 ? pickedItems : [];
  useAssistantContext(
    single
      ? {
          kind:
            single.kind === "collection"
              ? "dataset"
              : single.kind === "model"
                ? "semantic_model"
                : "table",
          id: single.kind === "collection" ? codeOfInstance(single.id) : single.id,
          label: single.name,
        }
      : null,
  );

  const movable = pickedItems.filter((i) => !isCodeKind(i.kind));
  function togglePick(i: Item) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(pickKey(i))) next.delete(pickKey(i));
      else next.add(pickKey(i));
      return next;
    });
  }
  function togglePickAll() {
    setPicked((prev) => (prev.size === files.length ? new Set() : new Set(files.map(pickKey))));
  }


  async function exportPicked(
    exported: FactoryExportItem[],
    deploymentId: string | undefined,
    data: ExportData,
  ) {
    try {
      const item = await exportPackage(
        spaceId,
        exported,
        exportTitle(exported.map((i) => codeOfInstance(i.id))),
        deploymentId,
        data,
      );
      void cache.invalidateQueries({ queryKey: DOWNLOADS_KEY });
      toast.success(translate("common:downloads.queued", { title: item.title }), {
        description: translate("common:downloads.queuedHint"),
        action: {
          label: translate("common:downloads.viewAll"),
          onClick: () => router.push("/downloads"),
        },
      });
    } catch (e) {
      toast.error(translate("host:m_6e4445df6957"), {
        description: e instanceof Error ? e.message : translate("host:m_4af4331eb2a6"),
      });
    }
  }
  const children = trash
    ? (recycled.data ?? [])
    : dirs.filter((f) =>
        search ? f.name.toLowerCase().includes(search.toLowerCase()) : f.parent_id === folder,
      );
  const selected = dirs.find((f) => f.id === folder);
  usePageTabTitle(trash ? translate("host:m_7909face963c") : translate("host:m_9b08ce0032da"));
  const loading =
    datasets.isPending || collections.isPending || models.isPending || folders.isPending;
  const error =
    datasets.error || collections.error || models.error || folders.error || recycled.error;
  function go(id: string | null, nextKind: Filter = filter) {
    const p = new URLSearchParams();
    if (id) p.set("folder", id);
    if (nextKind !== "all") p.set("kind", nextKind);
    router.push("/data-factory" + (p.size ? "?" + p : ""));
    setSearch("");
    setShowTree(false);
  }

  const createKind: Kind =
    filter === "all"
      ? ((["collection", "model", "table"] as const).find(canCreate) ?? "collection")
      : filter;
  function open(item: Item) {
    if (!canItem(item, "view")) return;
    openPage(`${paths[item.kind]}?id=${encodeURIComponent(item.id)}`);
  }
  async function refresh() {
    await Promise.all(
      [
        "datasets",
        "dataset-assets",
        "dataset-collections",
        "semantic-models",
        "library-folders",
        "library",
        "factory-trash",
        "factory-metadata",
        "collection-statuses",
        "collection-binding-candidates",
        "spaces",
      ].map((key) => cache.invalidateQueries({ queryKey: [key] })),
    );
  }
  function fileButton(item: Item) {
    const Icon = icons[item.kind];
    return (
      <button
        disabled={!canItem(item, "view")}
        className="flex min-w-0 items-center gap-2 text-left hover:underline"
        onClick={() => open(item)}
        title={`${labels[item.kind]} · ${item.name}`}
      >
        <Icon className={cn("size-4 shrink-0", iconTones[item.kind])} />
        <span className="truncate">{localizedRecordField(item, "name", uiLocale)}</span>
      </button>
    );
  }
  function fileActions(item: Item) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={translate("host:m_059913d8fba6", { v0: labels[item.kind], v1: item.name })}
            className="size-11 sm:size-8"
            data-resource-menu-id={item.id}
            data-resource-menu-kind={item.kind}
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
          <DropdownMenuItem disabled={!canItem(item, "view")} onSelect={() => open(item)}>
            {translate("host:m_c771248e511f")}
          </DropdownMenuItem>
          {!item.platform && !item.undeployed && (
            <DropdownMenuItem
              disabled={!canItem(item, "manage")}
              onSelect={() => {
                const resource = resourceOf(item.kind, item.id);
                if (resource) manageResource(resource, accessTrigger.current);
              }}
            >
              {translate("common:resourcePeople.managePermissions")}
            </DropdownMenuItem>
          )}

          {isCodeKind(item.kind) &&
            !item.platform &&
            !item.undeployed &&
            (codeRepo.repo?.model_apply_ready || codeRepo.repo?.review_required) && (
              <DropdownMenuItem
                disabled={!canItem(item, "edit")}
                onSelect={() => setCopying(item)}
                data-testid="factory-copy"
              >
                {copyText.copy()}
              </DropdownMenuItem>
            )}
          <DropdownMenuItem
            disabled={!canItem(item, "edit")}
            onSelect={() => setFileOp({ kind: "rename", item })}
          >
            {" "}
            {translate("host:m_0d0cbac2eee5")}{" "}
          </DropdownMenuItem>
          {isCodeKind(item.kind) ? (

            <DropdownMenuItem disabled>
              <div className="flex flex-col">
                <span>{translate("host:m_fc6bb436b8ca")}</span>
                <span className="text-muted-foreground max-w-56 text-xs whitespace-normal">
                  {translate("common:codeRepo.platform.factory.moveByRepo")}
                </span>
              </div>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              disabled={!canItem(item, "edit")}
              onSelect={() => setFileOp({ kind: "move", item })}
            >
              {" "}
              {translate("host:m_fc6bb436b8ca")}{" "}
            </DropdownMenuItem>
          )}
          {
            <DropdownMenuItem
              disabled={!canItem(item, "delete")}
              onSelect={() => setFileOp({ kind: "delete", item })}
            >
              {" "}
              {translate("host:m_2f9daa828907")}
              {labels[item.kind]}
            </DropdownMenuItem>
          }
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }
  function folderActions(item: LibraryItem) {
    return trash ? (
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={translate("host:m_aacd69e732b3", { v0: item.name })}
        disabled={!canFolders}
        onClick={() => setFolderOp({ kind: "restore", item })}
      >
        <RotateCcw />
      </Button>
    ) : (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={translate("host:m_961545a64c31", { v0: item.name })}
            className="size-11 sm:size-8"
            data-resource-menu-id={item.id}
            data-resource-menu-kind="folder"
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
          <DropdownMenuItem disabled={!canFolder(item, "view")} onSelect={() => go(item.id)}>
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
            {" "}
            {translate("host:m_0d0cbac2eee5")}{" "}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!canFolder(item, "edit")}
            onSelect={() => setFolderOp({ kind: "move", item })}
          >
            {" "}
            {translate("host:m_fc6bb436b8ca")}{" "}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!canFolder(item, "delete")}
            onSelect={() => setFolderOp({ kind: "delete", item })}
          >
            {" "}
            {translate("host:m_2f9daa828907")}{" "}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }
  const rowCount = children.length + (trash ? 0 : files.length);

  const reduceMotion = usePrefersReducedMotion();
  if (trash) return <RecycleWorkspace spaceId={spaceId} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        data-slot="workspace-toolbar"
        className="flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2"
      >
        <Button variant="outline" className="md:hidden" onClick={() => setShowTree((v) => !v)}>
          {" "}
          {translate("host:m_52daa71ebc31")}{" "}
        </Button>
        <h1 className="mr-2 text-sm font-medium">{translate("host:m_9b08ce0032da")}</h1>



        <Button
          size="sm"
          disabled={!canCreate(createKind)}
          onClick={() =>
            createKind === "table"
              ? openPage(
                  `/admin/datasets/edit?new=1&space=${spaceId}${folder ? `&folder=${folder}` : ""}`,
                )
              : setCreating(createKind)
          }
        >
          <Plus />


          <span className="grid">
            {(["collection", "model", "table"] as const).map((kind) => (
              <span
                key={kind}
                aria-hidden={kind !== createKind}
                className={cn("col-start-1 row-start-1", kind !== createKind && "invisible")}
              >
                {NEW_LABEL[kind]()}
              </span>
            ))}
          </span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={!canFolders || trash}
          onClick={() => setFolderOp({ kind: "folder" })}
        >
          <FolderPlus /> {translate("host:m_84244abc71de")}{" "}
        </Button>
        <FactoryImportDialog
          spaceId={spaceId}
          disabled={!codeRepo.canEdit || archived}
          existing={new Set(items.map((i) => `${i.kind}:${codeOfInstance(i.id)}`))}
          labels={labels}
          canSkipRowPolicy={canBindRowPolicies}
          onImported={() => {
            void refresh();
            void cache.invalidateQueries({ queryKey: pendingSeedsKey(spaceId) });
          }}
        />
        <PendingImports spaceId={spaceId} onChanged={() => void refresh()} />
        <ExportWizard
          spaceId={spaceId}
          open={exporting}
          onOpenChange={setExporting}

          initial={
            new Set(
              pickedItems.map((i) => (i.owner ? `collection:${i.owner.id}` : `${i.kind}:${i.id}`)),
            )
          }
          labels={labels}
          onExport={(exported, deploymentId, data) =>
            void exportOnce(() => exportPicked(exported, deploymentId, data))
          }
        />

        <DraftBar />
        <Tabs
          value={filter}
          onValueChange={(value) => go(folder, value as Filter)}
          className="max-w-full"
        >
          <TabsList
            aria-label={translate("host:m_fbd183c8b49d")}
            className="max-w-full justify-start overflow-x-auto"
          >
            <TabsTrigger value="all">
              <LayoutGrid
                aria-hidden="true"
                data-icon="inline-start"
                className="text-muted-foreground"
              />
              {translate("host:m_5c55a67935af")}
            </TabsTrigger>
            <TabsTrigger value="collection">
              <icons.collection
                aria-hidden="true"
                data-icon="inline-start"
                className={iconTones.collection}
              />
              {translate("host:m_bc51fb4e2e35")}
            </TabsTrigger>
            <TabsTrigger value="model">
              <icons.model
                aria-hidden="true"
                data-icon="inline-start"
                className={iconTones.model}
              />
              {translate("host:m_0dcd014156b8")}
            </TabsTrigger>
            <TabsTrigger value="table">
              <icons.table
                aria-hidden="true"
                data-icon="inline-start"
                className={iconTones.table}
              />
              {translate("host:m_73700494331f")}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="relative ml-auto min-w-28 flex-1 sm:max-w-72">
          <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
          <Input
            ref={searchTrigger}
            aria-label={translate("host:m_b9de30975b71")}
            placeholder={translate("host:m_f42778ed1a68")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8"
          />
        </div>
        <ToggleGroup
          type="single"
          size="sm"
          value={layout}

          onValueChange={(value) => value && setLayout(value as "list" | "grid")}
          className="shrink-0"
        >
          <ToggleGroupItem value="list" aria-label={translate("host:m_d56220435194")}>
            <List />
          </ToggleGroupItem>
          <ToggleGroupItem value="grid" aria-label={translate("host:m_7904ff565aaa")}>
            <LayoutGrid />
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div
        data-slot="workspace-panel-header"
        className="flex shrink-0 items-center gap-1 overflow-x-auto border-b px-3 py-2 text-sm"
      >
        <Button size="sm" variant="ghost" onClick={() => go(null)}>
          {" "}
          {translate("host:m_42ee2863b6d7")}{" "}
        </Button>
        {trash ? (
          <span>{translate("host:m_ba35dc23b245")}</span>
        ) : (
          folderAncestors(dirs, folder).map((f) => (
            <span key={f.id} className="flex items-center gap-1">
              <ChevronRight className="size-3" />
              <Button size="sm" variant="ghost" onClick={() => go(f.id)}>
                {localizedRecordField(f, "name", uiLocale)}
              </Button>
            </span>
          ))
        )}
      </div>
      {!trash && picked.size > 0 && (
        <div
          data-slot="workspace-toolbar"
          className="bg-muted/50 flex flex-wrap items-center gap-2 border-b px-3 py-2 text-sm"
        >
          <span>
            {translate("host:m_7ecf1cde6486")} {picked.size} {translate("host:m_49ccde43a154")}
          </span>
          <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
            {" "}
            {translate("host:m_74966e20df2e")}{" "}
          </Button>
          <div className="ml-auto flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={pickedItems.some((item) => !canItem(item, "export"))}
              title={
                pickedItems.some((item) => item.undeployed)
                  ? translate("host:m_5fcddf415825")
                  : undefined
              }
              onClick={() => setExporting(true)}
            >
              <Download /> {translate("host:m_d2fcdde81f06")}{" "}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={movable.some((item) => !canItem(item, "edit"))}
              onClick={() => setBulkOp("move")}
            >
              <Move /> {translate("host:m_972810ded64f")}{" "}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={pickedItems.some((item) => !canItem(item, "delete"))}
              onClick={() => setBulkOp("delete")}
            >
              <Trash2 /> {translate("host:m_ddae7a0fc554")}{" "}
            </Button>
          </div>
        </div>
      )}
      {filter === "table" && (
        <div
          data-slot="workspace-panel-header"
          className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs"
        >
          <span>{translate("host:m_e9cfe2456405")}</span>
          <div className="flex gap-1">


            <Button
              size="sm"
              variant="ghost"
              disabled={!canUpload(role, capabilities)}
              onClick={() => router.push("/admin/upload")}
            >
              {" "}
              {translate("host:m_e5026085f8f9")}{" "}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => router.push("/admin/connections")}>
              {" "}
              {translate("host:m_1fc3c2195e3f")}{" "}
            </Button>
          </div>
        </div>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>
            {error.message}
            <Button variant="outline" onClick={() => void refresh()}>
              {" "}
              {translate("host:m_b8784c8dd563")}{" "}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {metadata.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            {" "}
            {translate("host:m_e20d7f799c39")}{" "}
            <Button variant="outline" size="sm" onClick={() => void metadata.refetch()}>
              {" "}
              {translate("host:m_b8784c8dd563")}{" "}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <aside
          data-slot="workspace-panel"
          className={`${showTree ? "flex" : "hidden"} bg-background absolute inset-y-0 left-0 z-20 w-64 shrink-0 flex-col gap-3 overflow-auto border-r p-3 shadow-lg md:static md:flex md:shadow-none`}
        >
          <LibraryFolderTree
            items={dirs}
            managedFolders={managedFolders}
            renderActions={(item) => ("revision" in item ? folderActions(item) : managedMenu(item))}
            canOpen={(item) => canFolder(item, "view")}
            selected={trash ? "trash" : folder}
            spaceId={spaceId}
            onSelect={(id) => {
              if (!id || resourceOf("folder", id)?.permissions.includes("view")) go(id);
            }}
            onOpen={() => {}}
            renderFiles={(parent) => (
              <div className="flex flex-col gap-0.5 pl-8">
                {items
                  .filter((i) => i.folder === parent && (filter === "all" || i.kind === filter))
                  .map((i) => {
                    const Icon = icons[i.kind];
                    return (
                      <div key={`${i.kind}:${i.id}`} className="flex min-w-0 items-center">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="min-w-0 flex-1 justify-start"
                          disabled={!canItem(i, "view")}
                          title={`${labels[i.kind]} · ${i.name}`}
                          onClick={() => open(i)}
                        >
                          <Icon className={iconTones[i.kind]} />
                          <span className="truncate">{i.name}</span>
                        </Button>
                        {fileActions(i)}
                      </div>
                    );
                  })}
                <ManagedResourceItems
                  items={managedFiles.filter(
                    (item) =>
                      (filter === "all" || item.kind === filter) &&
                      resourcePlacement(item, folderIds) === parent,
                  )}
                  renderActions={managedMenu}
                />
              </div>
            )}
          />
          <Button
            variant={trash ? "secondary" : "ghost"}
            size="sm"
            className="justify-start"
            onClick={() => {
              router.push("/data-factory?trash=1");
              setShowTree(false);
            }}
          >
            <Trash2 /> {translate("host:m_ba35dc23b245")}{" "}
          </Button>
        </aside>
        <main
          data-slot="workspace-panel"
          className="min-h-0 min-w-0 flex-1 overflow-auto p-3 sm:p-4"
          aria-label={translate("host:m_64ded37c51f4")}
        >
          {managedRows.length > 0 && (
            <div className="mb-3">
              <ManagedResourceItems items={managedRows} renderActions={managedMenu} />
            </div>
          )}
          {loading ? (
            <Skeleton className="h-40" />
          ) : folder && !selected && !trash ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>{translate("host:m_adbad889dd04")}</EmptyTitle>
                <EmptyDescription>{translate("host:m_0b91715e1acb")}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : !rowCount ? (
            managedRows.length ? null : (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>
                    {search
                      ? translate("host:m_90df9f728c26")
                      : trash
                        ? translate("host:m_351cbe0862c6")
                        : translate("host:m_a62ff14fb72a")}
                  </EmptyTitle>
                  <EmptyDescription>
                    {trash ? translate("host:m_e229cd99bd5e") : translate("host:m_1982be6bfe6c")}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            )
          ) : layout === "list" ? (
            <div data-slot="workspace-cell" className="w-max min-w-full rounded-sm border">
              <Table
                className="min-w-[1050px] text-xs [&_td]:px-3 [&_th]:px-3"
                containerClassName="overflow-x-visible"
              >
                <TableHeader>
                  <TableRow>
                    {!trash && (
                      <TableHead className="w-8">
                        <Checkbox
                          aria-label={translate("host:m_3a5040b68abf")}
                          checked={files.length > 0 && picked.size === files.length}
                          onCheckedChange={togglePickAll}
                        />
                      </TableHead>
                    )}
                    <TableHead>{translate("host:m_d44e9b3d3b31")}</TableHead>
                    <TableHead>{translate("host:m_ba40014ff496")}</TableHead>
                    <TableHead className="hidden sm:table-cell">
                      {translate("host:m_6320b4a8722a")}
                    </TableHead>
                    <TableHead>{translate("host:m_91012a73bf1a")}</TableHead>
                    <TableHead>{translate("host:m_2110dcf0c650")}</TableHead>
                    <TableHead>{translate("host:m_c491aa2be13f")}</TableHead>
                    <TableHead>{translate("host:m_6bb161d3f605")}</TableHead>
                    <TableHead className="w-12">
                      <span className="sr-only">{translate("host:m_ed31fbb483ee")}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>

                <TableBody key={`${folder ?? ""}|${filter}`}>
                  {children.map((f, n) => (
                    <TableRow key={f.id} className={STAGGER} style={staggerDelay(n)}>
                      {!trash && <TableCell />}
                      <TableCell>
                        <button
                          disabled={trash}
                          className="flex items-center gap-2 hover:underline"
                          onClick={() => go(f.id)}
                        >
                          <Folder className="size-4" />
                          {localizedRecordField(f, "name", uiLocale)}
                        </button>
                      </TableCell>
                      <TableCell>{translate("host:m_7c7802d8adae")}</TableCell>
                      <TableCell className="hidden sm:table-cell">
                        {trash
                          ? translate("host:m_fa1bdc919ccf", { v0: formatDate(f.expires_at) })
                          : translate("host:m_c52f78bd2ccf")}
                      </TableCell>
                      <MetadataCells folder={f} />
                      <TableCell>{folderActions(f)}</TableCell>
                    </TableRow>
                  ))}
                  {!trash &&
                    files.map((i, n) => {
                      const Icon = icons[i.kind];
                      return (
                        <TableRow
                          key={`${i.kind}:${i.id}`}
                          className={STAGGER}
                          style={staggerDelay(children.length + n)}
                        >
                          <TableCell>
                            <Checkbox
                              aria-label={translate("host:m_8223223b8dc8", {
                                v0: labels[i.kind],
                                v1: i.name,
                              })}
                              checked={picked.has(pickKey(i))}
                              onCheckedChange={() => togglePick(i)}
                            />
                          </TableCell>
                          <TableCell className="max-w-72 min-w-48 py-3">



                            <div className="flex items-center gap-2">
                              <Icon className={cn("size-4 shrink-0", iconTones[i.kind])} />
                              <div className="min-w-0">
                                <button
                                  className="max-w-full truncate text-left hover:underline"
                                  onClick={() => open(i)}
                                  title={`${labels[i.kind]} · ${i.name}`}
                                >
                                  {localizedRecordField(i, "name", uiLocale)}
                                </button>
                                <p className="text-muted-foreground mt-0.5 truncate text-xs">
                                  {search
                                    ? (dirs.find((f) => f.id === i.folder)?.path ?? "/")
                                    : i.description || i.id}
                                </p>
                                <OwnerBadge owner={i.owner} />
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">{labels[i.kind]}</TableCell>
                          <TableCell className="hidden sm:table-cell">
                            <Badge
                              variant="outline"
                              className={cn("text-xs", statusTone(i.status, i.tone))}
                              title={i.hint || undefined}
                            >
                              {i.status}
                            </Badge>
                          </TableCell>
                          <MetadataCells
                            metadata={metadataById.get(`${i.kind}:${i.id}`)}
                            pending={metadata.isPending}
                          />
                          <TableCell>{fileActions(i)}</TableCell>
                        </TableRow>
                      );
                    })}
                </TableBody>
              </Table>
            </div>
          ) : (
            <div
              key={`${folder ?? ""}|${filter}`}
              className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
            >
              {children.map((f, n) => (
                <Card
                  key={f.id}
                  size="sm"
                  className={cn(STAGGER, CARD_HOVER)}
                  style={staggerDelay(n)}
                >
                  <CardHeader>
                    <CardTitle>
                      <button
                        disabled={trash}
                        className="flex items-center gap-2"
                        onClick={() => go(f.id)}
                      >
                        <Folder className="size-4" />
                        {localizedRecordField(f, "name", uiLocale)}
                      </button>
                    </CardTitle>
                    <CardDescription>{f.path}</CardDescription>
                    <CardAction>{folderActions(f)}</CardAction>
                  </CardHeader>
                </Card>
              ))}
              {!trash &&
                files.map((i, n) => (
                  <Card
                    key={`${i.kind}:${i.id}`}
                    size="sm"
                    className={cn(STAGGER, CARD_HOVER)}
                    style={staggerDelay(children.length + n)}
                  >
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2">
                        <Checkbox
                          aria-label={translate("host:m_8223223b8dc8", {
                            v0: labels[i.kind],
                            v1: i.name,
                          })}
                          checked={picked.has(pickKey(i))}
                          onCheckedChange={() => togglePick(i)}
                        />
                        <span className="min-w-0 flex-1">{fileButton(i)}</span>
                      </CardTitle>
                      <CardDescription className="flex items-center gap-1.5">
                        <span>{labels[i.kind]}</span>
                        <Badge
                          variant="outline"
                          className={cn("h-4 px-1.5 text-[10px]", statusTone(i.status, i.tone))}
                          title={i.hint || undefined}
                        >
                          {i.status}
                        </Badge>
                        {i.owner && (
                          <span className="text-muted-foreground truncate text-[10px]">
                            {translate("common:dataFactory.fromDataset", { name: i.owner.name })}
                          </span>
                        )}
                      </CardDescription>
                      <CardAction>{fileActions(i)}</CardAction>
                    </CardHeader>
                  </Card>
                ))}
            </div>
          )}
        </main>
      </div>
      <footer
        data-slot="workspace-statusbar"
        className="text-muted-foreground flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-t px-3 py-1.5 text-xs"
      >
        <span>{trash ? translate("host:m_e30c7e73a4da") : translate("host:m_f60ca1cdc53a")}</span>
        <span>
          {translate("host:m_76e547a8fa54")}{" "}
          {reduceMotion ? rowCount : <SlidingNumber number={rowCount} className="inline-flex" />}{" "}
          {translate("host:m_49ccde43a154")}
        </span>
      </footer>
      {folderOp && (
        <FileDialog
          key={folderOp.kind + (folderOp.item?.id ?? "")}
          operation={folderOp}
          folder={folder}
          folders={dirs}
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
          onClose={() => setFolderOp(null)}
          onDone={async () => {
            setFolderOp(null);
            await refresh();
          }}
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
      {creating && (
        <CreateCodeResourceDialog
          kind={creating}
          label={labels[creating]}
          onClose={() => setCreating(null)}
          onCreated={(code) => {
            setCreating(null);
            router.push(`${paths[creating]}?id=${encodeURIComponent(code)}`);
          }}
        />
      )}
      {copying && (
        <CopyDialog
          spaceId={spaceId}
          kind={copying.kind === "model" ? "model" : "dataset"}
          code={modelCode(copying.id)}
          name={copying.name}
          request={!!codeRepo.repo?.review_required}
          onClose={() => setCopying(null)}
        />
      )}
      {fileOp && (
        <FactoryFileDialog
          operation={fileOp}
          folders={dirs}
          canFolders={!archived}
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
          onClose={() => setFileOp(null)}
          onDone={async () => {
            setFileOp(null);
            await refresh();
          }}
        />
      )}
      {bulkOp === "move" && (
        <BatchMoveDialog
          items={movable}
          excluded={pickedItems.length - movable.length}
          folders={dirs.filter((item) => canFolder(item, "edit"))}
          onClose={() => setBulkOp(null)}
          onDone={async () => {
            setBulkOp(null);
            setPicked(new Set());
            await refresh();
          }}
        />
      )}
      {bulkOp === "delete" && (
        <BatchDeleteDialog
          items={pickedItems}
          onClose={() => setBulkOp(null)}
          onDone={async () => {
            setBulkOp(null);
            setPicked(new Set());
            await refresh();
          }}
        />
      )}
    </div>
  );
}
function FactoryFileDialog({
  operation,
  folders,
  canFolders,
  onClose,
  onDone,
  allowedFolderIds,
  onRestoreFocus,
}: {
  operation: { kind: "rename" | "move" | "delete"; item: Item };
  folders: LibraryItem[];
  canFolders: boolean;
  onClose: () => void;
  onDone: () => Promise<void>;
  allowedFolderIds: ReadonlySet<string>;
  onRestoreFocus: () => void;
}) {
  const { locale: uiLocale } = useLocale();

  const { item } = operation,
    kind = item.kind;
  const codeOps = useCodeResourceOps();
  const [name, setName] = useState(item.name);
  const [parent, setParent] = useState(item.parentId ?? item.folder ?? "root");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function submit() {
    setBusy(true);
    setError("");
    try {
      if (isCodeKind(kind)) {

        await codeOps.rename({ id: item.id, name: item.name, kind }, name.trim());
      } else {
        const folder_id = parent === "root" ? null : parent;
        const current = await api.get<DatasetAsset>(
          `/dataset-assets/${encodeURIComponent(item.id)}`,
        );
        await api.put(
          `/datasets/${encodeURIComponent(item.id)}?expected_revision=${current.revision}`,
          { ...current.dataset, name, folder_id },
        );
      }
      await onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : translate("host:m_0c3b4cf7aa25"));
    } finally {
      setBusy(false);
    }
  }
  if (operation.kind === "delete") {
    return isCodeKind(kind) ? (
      <DeleteCodeDialog
        target={{ id: item.id, name: item.name, kind }}
        onClose={onClose}
        onDeleted={onDone}
      />
    ) : (
      <DeleteDialog
        target={{ name: item.name, path: resourcePath(kind, item.id) }}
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
      onOpenChange={(v) => {
        if (!v && !busy) onClose();
      }}
    >
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onRestoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {operation.kind === "move"
              ? translate("host:m_55ab8905164d")
              : translate("host:m_0d0cbac2eee5")}
          </DialogTitle>
          <DialogDescription>
            {isCodeKind(kind)
              ? translate("common:codeRepo.platform.factory.renameHint")
              : translate("host:m_2268e42d6dec")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <Field>
            <FieldLabel htmlFor="factory-name">{translate("host:m_d44e9b3d3b31")}</FieldLabel>
            <Input
              id="factory-name"
              value={name}
              maxLength={200}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </Field>
          {!isCodeKind(kind) && (
            <Field>
              <FieldLabel htmlFor="factory-parent">{translate("host:m_9314516c6688")}</FieldLabel>
              <Select value={parent} onValueChange={setParent} disabled={!canFolders}>
                <SelectTrigger id="factory-parent">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="root">{translate("host:m_dbb2a6bb6ed1")}</SelectItem>
                  {folders.map((f) => (
                    <SelectItem key={f.id} value={f.id} disabled={!allowedFolderIds.has(f.id)}>
                      {f.path}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
        </div>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {" "}
            {translate("host:m_2cd0f3be8738")}{" "}
          </Button>
          <Button disabled={busy || !name.trim()} onClick={() => void submit()}>
            {busy ? translate("host:m_d3d21191f32e") : translate("host:m_fac2a67ad878")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}



function BatchMoveDialog({
  items,
  excluded,
  folders,
  onClose,
  onDone,
}: {
  items: Item[];
  excluded: number;
  folders: LibraryItem[];
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const { locale: uiLocale } = useLocale();

  const [parent, setParent] = useState("root");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function submit() {
    setBusy(true);
    setError("");
    const folder_id = parent === "root" ? null : parent;
    const failures: string[] = [];
    for (const item of items) {
      try {
        const current = await api.get<DatasetAsset>(
          `/dataset-assets/${encodeURIComponent(item.id)}`,
        );
        await api.put(`${resourcePath("table", item.id)}?expected_revision=${current.revision}`, {
          ...current.dataset,
          folder_id,
        });
      } catch {
        failures.push(item.name);
      }
    }
    setBusy(false);
    if (failures.length) {
      setError(translate("host:m_57224ba192bf", { v0: failures.length, v1: failures.join("、") }));
      return;
    }
    await onDone();
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {translate("host:m_972810ded64f")} {items.length + excluded}{" "}
            {translate("host:m_49ccde43a154")}
          </DialogTitle>
          <DialogDescription>{translate("host:m_40f97ef65783")}</DialogDescription>
        </DialogHeader>
        {excluded > 0 && (
          <Alert>
            <AlertDescription>
              {translate("common:codeRepo.platform.factory.moveExcluded", { count: excluded })}
            </AlertDescription>
          </Alert>
        )}
        <Field>
          <FieldLabel htmlFor="batch-move-parent">{translate("host:m_9314516c6688")}</FieldLabel>
          <Select value={parent} onValueChange={setParent}>
            <SelectTrigger id="batch-move-parent">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="root">{translate("host:m_dbb2a6bb6ed1")}</SelectItem>
              {folders.map((f) => (
                <SelectItem key={f.id} value={f.id}>
                  {f.path}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {" "}
            {translate("host:m_2cd0f3be8738")}{" "}
          </Button>
          <Button disabled={busy || !items.length} onClick={() => void submit()}>
            {busy ? translate("host:m_d3d21191f32e") : translate("host:m_fac2a67ad878")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


function BatchDeleteDialog({
  items,
  onClose,
  onDone,
}: {
  items: Item[];
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const { locale: uiLocale } = useLocale();

  const codeOps = useCodeResourceOps();
  const codeItems = items.flatMap((item): CodeTarget[] =>
    isCodeKind(item.kind) ? [{ id: item.id, name: item.name, kind: item.kind }] : [],
  );
  const assets = items.filter((item) => !isCodeKind(item.kind));
  const [recycle, setRecycle] = useState(true);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");

  const confirmed = !assets.length || text === "确认删除";
  async function submit() {
    if (!confirmed || busy) return;
    setBusy(true);
    setError("");
    const failures: string[] = [];
    if (assets.length) {
      const query = new URLSearchParams({ recycle: String(recycle), confirmation: text });
      for (const item of assets) {
        try {
          await api.delete(`${resourcePath(item.kind, item.id)}?${query}`);
        } catch {
          failures.push(item.name);
        }
      }
      if (!failures.length)
        toast.success(
          recycle ? translate("host:m_ea8007d25b8d") : translate("host:m_449197b56ba0"),
        );
    }
    let codeFailures: string[] = [];
    if (codeItems.length) {
      try {
        codeFailures = await codeOps.remove(codeItems);
      } catch (e) {
        codeFailures = [e instanceof Error ? e.message : String(e)];
      }
    }
    setBusy(false);
    const messages = [
      failures.length
        ? translate("host:m_9e195190b169", { v0: failures.length, v1: failures.join("、") })
        : "",
      codeFailures.length
        ? translate("common:codeRepo.platform.factory.deleteFailed", {
            count: codeFailures.length,
            names: codeFailures.join("; "),
          })
        : "",
    ].filter(Boolean);
    if (messages.length) {
      setError(messages.join(" "));
      return;
    }
    await onDone();
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {translate("host:m_ddae7a0fc554")} {items.length} {translate("host:m_20644184a60c")}
          </DialogTitle>
          <DialogDescription>
            {" "}
            {assets.length
              ? translate("host:m_183e9de45099")
              : translate("common:codeRepo.platform.factory.deleteBody")}{" "}
          </DialogDescription>
        </DialogHeader>
        {assets.length > 0 && (
          <div className="flex flex-col gap-4">
            <Field orientation="horizontal">
              <Checkbox
                id="batch-delete-recycle"
                checked={recycle}
                disabled={busy}
                onCheckedChange={(v) => setRecycle(v === true)}
              />
              <FieldLabel htmlFor="batch-delete-recycle">
                {translate("host:m_45e7fd42afe5")}
              </FieldLabel>
            </Field>
            <p className="text-muted-foreground text-sm">
              {recycle ? translate("host:m_95a3a1b5d09c") : translate("host:m_56ed3e403019")}
            </p>
            {codeItems.length > 0 && (
              <p className="text-sm">
                {translate("common:codeRepo.platform.factory.deleteBatchNote", {
                  count: codeItems.length,
                })}
              </p>
            )}
            <Field>
              <FieldLabel htmlFor="batch-delete-confirm">
                {translate("host:m_fe43bc43c294")}
              </FieldLabel>
              <FieldDescription>{translate("host:m_5bfcba20f7a9")}</FieldDescription>
              <Button
                type="button"
                variant="outline"
                className="w-fit"
                disabled={busy}
                onClick={() => setText("确认删除")}
              >
                确认删除
              </Button>
              <Input
                id="batch-delete-confirm"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={translate("host:m_d177729d4909")}
                disabled={busy}
                autoComplete="off"
              />
            </Field>
          </div>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {" "}
            {translate("host:m_2cd0f3be8738")}{" "}
          </Button>
          <Button variant="destructive" disabled={busy || !confirmed} onClick={() => void submit()}>
            {busy
              ? translate("host:m_4fd4f40094d4")
              : !assets.length
                ? translate("host:m_2f9daa828907")
                : recycle
                  ? translate("host:m_1fc67b262ac7")
                  : translate("host:m_7aa6d0ef5feb")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
