"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import {
  AppWindow,
  ArrowRightLeft,
  ChartColumn,
  ChevronDown,
  ChevronRight,
  Database,
  FileSpreadsheet,
  FileText,
  LayoutDashboard,
  Network,
  Pin,
  Search,
} from "lucide-react";
import { Eye, Plus, Trash2 } from "@/components/icons/animated";
import { useEffect, useMemo, useState, type ReactElement } from "react";

import { FileTypeIcon } from "@/components/files/file-type-icon";
import { FileContextMenu, FileMenuButton, type FileMenu } from "@/components/studio/file-menu";
import { HelpTip } from "@/components/help-tip";
import { MyArtifactsSection } from "@/components/studio/my-artifacts";
import { MyTablesSection } from "@/components/studio/my-tables";
import { OfficeNewMenu } from "@/components/office/office-new-menu";
import { usePageTabs } from "@/components/page-tabs-provider";
import { useSpace } from "@/components/space-provider";
import { Badge } from "@/components/ui/badge";
import { DemoBadge } from "@/components/spaces/demo-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { localizedRecordField } from "@/i18n/record-text";
import { useLocale } from "@/i18n/provider";
import { api } from "@/lib/api";
import { useAttachments, useFiles } from "@/lib/assistant/hooks";
import { usePublishedForExamples } from "@/lib/assistant/options";
import type { MyArtifact } from "@/lib/assistant.gen";
import type { DatasetCollectionRecord, LibraryPage } from "@/lib/contracts.gen";
import {
  REPORT_KINDS,
  REPORT_PAGE,
  askable,
  buildAssetGroups,
  isTruncated,
  mergeFound,
  officeOwner,
  reportsPath,
  type AssetFilter,
  type AssetGroup,
  type AssetLeaf,
  type ModelInput,
  type ReportInput,
  type ReportKind,
  type SectionKind,
} from "@/lib/studio/assets";
import { splitView, type AssetRef } from "@/lib/studio/tabs";
import type { NewOffice } from "@/lib/office/use-new-office";
import { hoverOffice, isPinned, prefetchOffice } from "@/lib/office/api";
import { ot } from "@/lib/office/text";
import { st } from "@/lib/studio/text";
import { cn } from "@/lib/utils";


const SEARCH_DELAY = 300;

type ReportKey = { space: string; kind: ReportKind };








export function useStudioAssets(sessionId: string | null, chatSpace?: string | null) {
  const { locale } = useLocale();
  const { current, spaces } = useSpace();
  const published = usePublishedForExamples(true);

  const collections = useQuery({
    queryKey: ["dataset-collections"],
    queryFn: () => api.get<DatasetCollectionRecord[]>("/dataset-collections"),
  });
  const [openSpaces, setOpenSpaces] = useState<string[]>([]);
  const [readSpaces, setReadSpaces] = useState<string[]>([]);
  const toggleSpace = (id: string) => {
    setOpenSpaces((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    setReadSpaces((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const showSpace = (id: string) => {
    setOpenSpaces((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setReadSpaces((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };
  const keys = useMemo<ReportKey[]>(
    () =>
      [...(current ? [current.id] : []), ...readSpaces.filter((id) => id !== current?.id)].flatMap(
        (space) => REPORT_KINDS.map((kind) => ({ space, kind })),
      ),
    [current, readSpaces],
  );
  const pages = useQueries({
    queries: keys.map(({ space, kind }) => ({
      queryKey: ["studio-reports", space, kind],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get<LibraryPage>(reportsPath(space, kind), signal),
    })),
  });
  const [typed, setSearch] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setTerm(typed.trim()), SEARCH_DELAY);
    return () => clearTimeout(timer);
  }, [typed]);
  const truncated = keys.filter((_, i) => {
    const page = pages[i]?.data;
    return !!page && isTruncated(page);
  });
  const searches = useQueries({
    queries: (term ? truncated : []).map(({ space, kind }) => ({
      queryKey: ["studio-reports", space, kind, term],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get<LibraryPage>(reportsPath(space, kind, term), signal),
    })),
  });
  const files = useAttachments(sessionId);

  const office = useFiles(current?.id ?? null);
  const models = useMemo<ModelInput[]>(
    () =>
      (published.data ?? []).map((model) => ({
        id: model.id,
        name: localizedRecordField(model, "name", locale) || model.id,
        space_id: model.space_id,
        views: model.members.map((view) => ({
          name: view.name,
          label: localizedRecordField(view, "title", locale),
        })),
      })),
    [published.data, locale],
  );
  const datasets = useMemo(
    () =>
      (collections.data ?? []).map((c) => ({
        id: c.draft.id,
        name: localizedRecordField(c.draft, "name", locale) || c.draft.id,
        space_id: c.draft.space_id,
      })),
    [collections.data, locale],
  );
  const toInput = (space: string, items: LibraryPage["items"]): ReportInput[] =>
    items.flatMap((item) =>
      (REPORT_KINDS as readonly string[]).includes(item.kind)
        ? [
            {
              id: item.id,
              name: localizedRecordField(item, "name", locale) || item.name,
              kind: item.kind as ReportKind,
              space_id: space,
            },
          ]
        : [],
    );
  const reports = keys.flatMap((key, i) => {
    const base = toInput(key.space, pages[i]?.data?.items ?? []);
    const at = truncated.indexOf(key);
    const found = at >= 0 ? searches[at]?.data : undefined;
    return found ? mergeFound(base, toInput(key.space, found.items)) : base;
  });
  const fileItems = useMemo(
    () => (files.data ?? []).map((f) => ({ id: f.id, name: f.name })),
    [files.data],
  );
  const ready = (space: string) =>
    keys.every((key, i) => key.space !== space || pages[i]?.isSuccess || pages[i]?.isError);


  const others = spaces
    .filter((space) => space.id !== current?.id && !(space.kind === "personal" && space.via_admin))
    .map((space) => ({
      id: space.id,
      name: localizedRecordField(space, "name", locale),
      loaded: readSpaces.includes(space.id) && ready(space.id),
    }));
  const chat = chatSpace === undefined ? current?.id : chatSpace;
  const ownerOf = (ref: AssetRef): string | null | undefined => {
    if (ref.kind === "view")
      return published.data?.find((m) => m.id === splitView(ref.id).model)?.space_id;
    if (ref.kind === "dataset")
      return collections.data?.find((c) => c.draft.id === ref.id)?.draft.space_id;
    if ((REPORT_KINDS as readonly string[]).includes(ref.kind)) return ref.space ?? current?.id;
    if (ref.kind === "office") return officeOwner(office.data ?? [], ref.id);
    return null;
  };
  return {
    published: published.data ?? [],
    collections: collections.data ?? [],
    attachments: files.data ?? [],

    office: office.data ?? [],
    officeFiles: (office.data ?? []).map((file) => ({
      id: file.id,
      name: file.title,
      file: file.name,
      pinned: isPinned(file),
    })),
    models,
    datasets,
    reports,
    files: fileItems,
    spaces: others,

    demoSpaces: new Set(spaces.filter((space) => space.demo).map((space) => space.id)),
    spaceId: current?.id,
    spaceName: current && localizedRecordField(current, "name", locale),
    chatSpace: chat,

    askable: (ref: AssetRef) => askable(ownerOf(ref), chat),
    openSpaces,
    toggleSpace,
    showSpace,

    truncated: new Set(
      truncated.map((key) => (key.space === current?.id ? "space" : `space:${key.space}`)),
    ),
    setSearch,

    searching: searches.some((q) => q.isFetching),
    loading: published.isPending || collections.isPending || (!!current && !ready(current.id)),
  };
}

export type StudioAssets = ReturnType<typeof useStudioAssets>;

const ICONS = {
  model: Network,
  view: Eye,
  dataset: Database,
  chart: ChartColumn,
  dashboard: LayoutDashboard,
  dataapp: AppWindow,
  file: FileText,
  office: FileSpreadsheet,
} as const;

const SECTION_LABEL: Record<SectionKind, () => string> = {
  model: () => st.semanticModels(),
  dataset: () => st.datasets(),
  report: () => st.reports(),
  file: () => st.files(),
};

export function AssetLibrary({
  assets,
  filter,
  onFilter,
  activeKey,
  onOpen,
  onUpload,
  onOffice,
  onDeleteFile,
  fileMenu,
  onOpenArtifact,
}: {
  assets: StudioAssets;
  filter: AssetFilter;
  onFilter: (filter: AssetFilter) => void;

  activeKey?: string;
  onOpen: (ref: AssetRef, label: string) => void;
  onUpload: () => void;

  onOffice?: (action: NewOffice) => void;

  onDeleteFile?: (id: string, label: string) => void;

  fileMenu?: FileMenu;

  onOpenArtifact?: (item: MyArtifact) => void;
}) {
  useLocale();

  const { switchSpace } = usePageTabs();
  const [query, setQuery] = useState("");

  const [scope, setScope] = useState("");
  const viewing =
    scope && scope !== assets.spaceId && assets.spaces.some((space) => space.id === scope)
      ? scope
      : "";
  const pickSpace = (id: string) => {
    setScope(id);
    if (id !== assets.spaceId) assets.showSpace(id);
  };
  const groups = buildAssetGroups({ ...assets, query, filter }).filter((group) =>
    group.space ? group.space.id === viewing : !(viewing && group.key === "space"),
  );
  const search = (value: string) => {
    setQuery(value);
    assets.setSearch(value);
  };
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const toggle = (key: string) =>
    setClosed((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const groupLabel = (group: AssetGroup) =>
    group.space?.name ??
    (group.key === "files"
      ? st.myFiles()
      : group.key === "space"
        ? (assets.spaceName ?? st.currentSpace())
        : st.platformShared());
  const showFilesEmpty =
    !query &&
    (filter === "all" || filter === "file") &&
    assets.files.length === 0 &&
    assets.officeFiles.length === 0;


  const officeMenu = (item: AssetLeaf, node: ReactElement) =>
    item.icon === "office" && item.ref && fileMenu ? (
      <FileContextMenu menu={fileMenu} id={item.ref.id} label={item.label}>
        {node}
      </FileContextMenu>
    ) : (
      node
    );

  const leaf = (item: AssetLeaf, depth: number) => {
    const Icon = ICONS[item.icon];
    const open = !closed.has(item.key);
    if (item.children)
      return (
        <li key={item.key}>
          <button
            type="button"
            className="hover:bg-muted flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm"
            style={{ paddingLeft: 8 + depth * 14 }}
            aria-expanded={open}
            onClick={() => toggle(item.key)}
          >
            {open ? (
              <ChevronDown className="text-muted-foreground size-3.5 shrink-0" />
            ) : (
              <ChevronRight className="text-muted-foreground size-3.5 shrink-0" />
            )}
            <Icon className="size-4 shrink-0 text-sky-600 dark:text-sky-400" />
            <span className="truncate">{item.label}</span>
          </button>
          {open ? <ul>{item.children.map((child) => leaf(child, depth + 1))}</ul> : null}
        </li>
      );
    return (
      <li key={item.key} className="group/leaf relative">
        {officeMenu(
          item,
          <button
            type="button"
            className={cn(
              "hover:bg-muted flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm",
              activeKey === item.key && "bg-accent text-accent-foreground",
              item.icon === "office" && (onDeleteFile || fileMenu) && "pr-8",
            )}
            style={{ paddingLeft: 8 + depth * 14 + 20 }}
            title={item.label}
            data-asset={item.key}
            onClick={() => item.ref && onOpen(item.ref, item.label)}

            {...(item.ref?.kind === "office"
              ? {
                  onPointerEnter: () => hoverOffice(item.ref!.id),
                  onPointerLeave: () => hoverOffice(null),
                  onFocus: () => prefetchOffice(item.ref!.id, { now: true }),
                }
              : {})}
          >
            {item.file ? (
              <FileTypeIcon name={item.file} fallback={Icon} className="text-muted-foreground" />
            ) : (
              <Icon
                className={cn(
                  "size-4 shrink-0",
                  item.icon === "dataset"
                    ? "text-emerald-600 dark:text-emerald-400"
                    : item.icon === "view"
                      ? "text-sky-600 dark:text-sky-400"
                      : "text-violet-600 dark:text-violet-400",
                )}
              />
            )}
            <span className="truncate">{item.label}</span>
            {item.pinned ? (
              <Pin
                className="text-muted-foreground ml-auto size-3 shrink-0"
                aria-label={st.pinnedFile()}
              />
            ) : null}
          </button>,
        )}
        {item.icon === "office" && item.ref && fileMenu ? (
          <FileMenuButton
            menu={fileMenu}
            id={item.ref.id}
            label={item.label}
            className="text-muted-foreground absolute top-1/2 right-1 size-6 -translate-y-1/2 opacity-0 group-hover/leaf:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
          />
        ) : item.icon === "office" && item.ref && onDeleteFile ? (
          <button
            type="button"
            className="text-muted-foreground hover:text-destructive focus-visible:ring-ring/50 absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1 opacity-0 outline-none group-hover/leaf:opacity-100 focus-visible:opacity-100 focus-visible:ring-2"
            title={ot.deleteFile()}
            aria-label={`${ot.deleteFile()} · ${item.label}`}
            data-action="office-delete-file"
            onClick={() => onDeleteFile(item.ref!.id, item.label)}
          >
            <Trash2 className="size-3.5" />
          </button>
        ) : null}
      </li>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-slot="studio-assets">
      {assets.spaceId ? (
        <div className="px-3">
          <Select value={viewing || assets.spaceId} onValueChange={pickSpace}>
            <SelectTrigger
              size="sm"
              className="w-full"
              aria-label={st.pickSpace()}
              data-slot="asset-space"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={assets.spaceId}>
                {assets.spaceName} · {st.currentSpace()}
              </SelectItem>
              {assets.spaces.map((space) => (
                <SelectItem key={space.id} value={space.id}>
                  {space.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      <div className="flex items-center gap-1.5 px-3">
        <Select value={filter} onValueChange={(value) => onFilter(value as AssetFilter)}>
          <SelectTrigger size="sm" className="w-24 shrink-0" aria-label={st.assetType()}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{st.all()}</SelectItem>
            <SelectItem value="model">{st.semanticModels()}</SelectItem>


            {assets.datasets.length > 0 || filter === "dataset" ? (
              <SelectItem value="dataset">{st.datasets()}</SelectItem>
            ) : null}
            <SelectItem value="report">{st.reports()}</SelectItem>
            <SelectItem value="file">{st.files()}</SelectItem>
          </SelectContent>
        </Select>
        <div className="relative min-w-0 flex-1">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
          <Input
            className="h-8 pl-7"
            value={query}
            placeholder={st.search()}
            aria-label={st.searchAssets()}
            onChange={(event) => search(event.target.value)}
          />
        </div>
        {onOffice ? (
          <OfficeNewMenu onUpload={onUpload} onOffice={onOffice} />
        ) : (
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={st.uploadFile()}
            title={st.uploadFile()}
            onClick={onUpload}
          >
            <Plus />
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {assets.loading ? (
          <div className="space-y-2 px-2 pt-2">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="h-5 w-3/5" />
          </div>
        ) : (
          <>
            {showFilesEmpty ? (
              <section className="mb-2">
                <h3 className="text-muted-foreground px-2 py-1.5 text-xs font-medium">
                  {st.myFiles()}
                </h3>
                <p className="text-muted-foreground px-2 py-1 text-xs">
                  {st.noFiles()}
                  <button
                    type="button"
                    className="text-foreground ml-1 underline-offset-4 hover:underline"
                    onClick={onUpload}
                  >
                    + {st.uploadFile()}
                  </button>
                </p>
              </section>
            ) : null}
            {onOpenArtifact && (filter === "all" || filter === "file" || filter === "report") ? (

              <MyArtifactsSection
                spaceId={assets.spaceId}
                query={query}
                activeKey={activeKey}
                onOpen={onOpenArtifact}
              />
            ) : null}
            {filter === "all" || filter === "file" || filter === "dataset" ? (

              <MyTablesSection
                query={query}
                activeKey={activeKey}
                onOpen={(id, label) => onOpen({ kind: "table", id }, label)}
              />
            ) : null}
            {groups.map((group) => {

              const open = group.space
                ? assets.openSpaces.includes(group.space.id)
                : !closed.has(`group:${group.key}`);
              const truncated = assets.truncated.has(group.key);
              return (
                <section
                  key={group.key}
                  className="mb-2"
                  data-group={group.key}
                  data-view-only={group.viewOnly || undefined}
                >
                  <div className="flex items-center gap-1 pr-2">
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-foreground flex min-w-0 flex-1 items-center gap-1 px-2 py-1.5 text-xs font-medium"
                      aria-expanded={open}
                      onClick={() =>
                        group.space
                          ? assets.toggleSpace(group.space.id)
                          : toggle(`group:${group.key}`)
                      }
                    >
                      {open ? (
                        <ChevronDown className="size-3.5 shrink-0" />
                      ) : (
                        <ChevronRight className="size-3.5 shrink-0" />
                      )}
                      <span className="truncate">{groupLabel(group)}</span>
                      <DemoBadge
                        demo={assets.demoSpaces.has(
                          group.space?.id ?? (group.key === "space" ? (assets.spaceId ?? "") : ""),
                        )}
                        className="h-4 px-1 text-[10px]"
                      />
                      {!open && query && group.hits ? (
                        <span className="text-foreground/70 shrink-0 tabular-nums">
                          · {group.hits}
                        </span>
                      ) : null}
                    </button>
                    {group.viewOnly ? (
                      <>
                        <Badge
                          variant="outline"
                          className="h-4 shrink-0 px-1 text-[10px] font-normal"
                        >
                          {st.viewOnly()}
                        </Badge>
                        <HelpTip side="right">{st.viewOnlyHelp()}</HelpTip>
                      </>
                    ) : null}
                    {group.space ? (
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        className="text-muted-foreground size-6 shrink-0"
                        aria-label={st.switchSpace()}
                        title={st.switchSpace()}
                        data-slot="switch-space"
                        onClick={() => switchSpace(group.space!.id)}
                      >
                        <ArrowRightLeft className="size-3.5" />
                      </Button>
                    ) : null}
                  </div>
                  {group.pending && query && !open ? (
                    <p className="text-muted-foreground/80 px-2 pb-1 pl-6 text-[11px]">
                      {st.expandToSearch()}
                    </p>
                  ) : null}
                  {open && group.pending ? (
                    <p className="text-muted-foreground px-2 py-1 pl-6 text-xs">{st.loading()}</p>
                  ) : null}
                  {open
                    ? group.sections.map((section) => (
                        <div key={section.kind} className="mt-0.5">
                          {group.key === "files" ? null : (
                            <p className="text-muted-foreground/80 px-2 pt-1 pb-0.5 pl-6 text-[11px]">
                              {SECTION_LABEL[section.kind]()}
                              {section.kind === "report" && truncated && !query ? (
                                <span data-slot="reports-truncated">
                                  {" · "}
                                  {st.reportsTruncated(REPORT_PAGE)}
                                </span>
                              ) : null}
                            </p>
                          )}
                          <ul>{section.items.map((item) => leaf(item, 0))}</ul>
                        </div>
                      ))
                    : null}
                  {open && !group.pending && group.space && group.sections.length === 0 ? (
                    <p className="text-muted-foreground px-2 py-1 pl-6 text-xs">
                      {query ? st.noMatch() : st.noAssets()}
                    </p>
                  ) : null}
                </section>
              );
            })}
            {groups.length === 0 && !showFilesEmpty && !assets.searching ? (
              <p className="text-muted-foreground px-2 py-6 text-center text-xs">
                {query ? st.noMatch() : st.noAssets()}
              </p>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
