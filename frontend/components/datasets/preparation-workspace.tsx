"use client";
import { ElementSettingsButton } from "@/components/spaces/element-settings-button";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";
import Link from "next/link";
import { useIsMutating, useMutation } from "@tanstack/react-query";
import {
  CircleAlert,
  ArrowLeft,
  Database,
  MoreHorizontal,
  PanelLeft,
  PanelRight,
  Save,
  Settings2,
} from "lucide-react";
import { Eye, Plus, Trash2 } from "@/components/icons/animated";
import { toast } from "sonner";
import { PageTabs } from "@/components/page-tabs";
import { usePageTabs, usePageTabTitle } from "@/components/page-tabs-provider";
import { AssistantDockButton } from "@/components/assistant/assistant-dock";
import { codeOfInstance } from "@/lib/assistant/context-label";
import { RepairButton } from "@/components/assistant/repair-button";
import { useAssistantContext } from "@/lib/assistant/context-registry";
import { InboxButton } from "@/components/inbox-button";
import { JobQueueButton } from "@/components/job-queue-button";
import { CopyBanner } from "@/components/code/copy-banner";
import { CopyDialog } from "@/components/code/copy-dialog";
import { copyText } from "@/lib/copy-text";
import { DatasetApply } from "@/components/code/dataset-apply";
import { DraftBar, Tip } from "@/components/code/draft-bar";
import { t as draftText } from "@/lib/draft-text";
import { externalChange } from "@/lib/open-file-sync";
import { ResponsiveWorkspace } from "@/components/workspace/responsive-workspace";
import DefinitionCodeEditor from "@/components/workspace/definition-code-editor";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldLabel, FieldGroup } from "@/components/ui/field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from "@/components/animate-ui/components/radix/tabs";
import { AnimatePresence } from "motion/react";
import { CollapseItem, useFreshKeys } from "@/components/motion";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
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
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { useTabState, writeTabState } from "@/lib/tab-state";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { missingConnection, modeLabel, tableMode } from "@/lib/table-mode";
import { ConnectionSwitch } from "@/components/datasets/connection-switch";
import { previewDefault } from "@/lib/preview-default";
import {
  createDefinitionCodeState,
  DefinitionCodeException,
  isDefinitionCodeDirty,
  type DefinitionCodeState,
} from "@/lib/definition-code";
import { datasetDefinitionDraft } from "@/lib/dataset-definition";
import { copyDatasetTable, describeDatasetChange, pasteDatasetTable } from "@/lib/dataset-undo";
import { pasteKey, useEditorShortcuts } from "@/lib/editor-shortcuts";
import { useUndoHistory } from "@/lib/use-undo-history";
import { NOUN } from "@/lib/undo-labels";
import { DataFreshnessLine } from "@/components/tasks/data-freshness";
import { UndoControls } from "@/components/undo-controls";
import { VersionTableSample } from "@/components/datasets/version-table-sample";
import {
  baseOf,
  liveIsApplied,
  saveResource,
  useCodeChange,
  useCodeRepo,
  useCodeResource,
  useLiveResource,
} from "@/lib/code-change";
import { registerUpload } from "@/lib/code-platform";
import type { PanelImperativeHandle } from "react-resizable-panels";
import type {
  CodeResourceDocument,
  DatasetCollectionDraft,
  DatasetColumn,
  DatasetTableEntry,
  SqlSource,
} from "@/lib/contracts.gen";
import {
  useCollectionRevisions,
  useConnections,
  useDatasetCollection,
  useDatasets,
  useStageCollectionUpload,
  useWhoAmI,
} from "@/lib/hooks";
import { datasetPermissionHint, useDatasetExec } from "@/lib/dataset-exec";
import { datasetSaveMode } from "@/lib/code-apply";
import {
  useAdoptDraft,
  deleteStash,
  STASH_PREVIEW,
  getStash,
  syncStashForPreview,
  useNewFromStash,
  sameDefinition,
  useStash,
} from "@/lib/code-stash";
import { StashBar } from "@/components/code/stash-bar";
import { RequestNotice } from "@/components/code/request-notice";
import { formatInstant } from "@/lib/format";
import { modelApplyText } from "@/lib/model-apply-text";
import { LEGACY_SCHEMA, type SqlCatalogEntry } from "@/lib/sql-bindings";
import { schedulableTables } from "@/lib/tasks";
import {
  collectionDraftIssues,
  type CollectionIssue,
  createTableEntry,
  datasetSaveState,
  withDateGrain,
  draftOf,
  initialEditorState,
  previewDefinitionKey,
  reduceCollectionEditor,
  resumeReady,
  sqlInputCandidates,
  type SelectableSourceKind,
  type EditorAction,
} from "@/lib/dataset-collection-form";
import { BuildBanner, FailureNotice, RefreshButton, useCollectionBuild } from "./collection-build";
import { VersionsDialog } from "./collection-versions";
import { DatasetScheduleDialog } from "./dataset-schedule-dialog";
import { EntrySourceFields, EntrySettings, sourceLabel } from "./table-preparation";
import {
  PreparationPreview,
  type PreviewRequest,
  type SavedForPreview,
} from "./preparation-preview";
import { withWideDecimal } from "@/lib/wide-decimals";
import { AddDataDialog } from "./add-data-dialog";
import { SqlBuilder } from "./sql-builder";

const tx = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.datasetEditor.${key}`, params);

export function PreparationWorkspace({ id }: { id: string }) {
  useLocale();

  const resource = useCodeResource("dataset", id);
  const repo = useCodeRepo();

  const data = useNewFromStash(
    resource.change.spaceId,
    "dataset",
    id,
    resource.data,
    repo.canEdit && datasetSaveMode(resource.change.apply, id) === "stash",
  );


  const last = useRef<CodeResourceDocument | null | undefined>(undefined);
  if (data !== undefined) last.current = data;
  const document = last.current;

  if (document === undefined)
    return resource.error ? (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{translate("host:m_35df4db834b9")}</EmptyTitle>
          <EmptyDescription>{resource.error.message}</EmptyDescription>
        </EmptyHeader>
        <Button asChild variant="outline">
          <Link href="/data-factory">{translate("host:m_003b36962a8a")}</Link>
        </Button>
      </Empty>
    ) : (
      <Skeleton className="m-4 h-40" />
    );
  if (repo.isLoading) return <Skeleton className="m-4 h-40" />;
  if (document === null)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{tx("notFound")}</EmptyTitle>
          <EmptyDescription>{tx("notFoundHint", { code: id })}</EmptyDescription>
        </EmptyHeader>

        <DraftBar />
        <Button asChild variant="outline">
          <Link href="/data-factory">{translate("host:m_003b36962a8a")}</Link>
        </Button>
      </Empty>
    );
  return (
    <Workspace
      key={id}
      id={id}
      document={document}
      ready={resumeReady({ data, ref: resource.ref, failed: !!resource.error })}
      canEdit={repo.canEdit}
      reload={() => resource.refetch().then((result) => result.data ?? null)}
    />
  );
}

function Workspace({
  id,
  document,
  ready,
  canEdit,
  reload,
}: {
  id: string;
  document: CodeResourceDocument;

  ready: boolean;

  canEdit: boolean;

  reload: () => Promise<CodeResourceDocument | null>;
}) {
  const { locale: uiLocale } = useLocale();

  const change = useCodeChange();

  const liveDocument = useLiveResource(change, "dataset", id);


  const canUpload = canEdit;

  const can = useDatasetExec(change.spaceId);
  const canRun = can("run");
  const readOnly = !canEdit;
  const canPreview = can("preview") && canEdit;

  const projection = useDatasetCollection(id);
  const published = projection.data?.published_revision;
  const deployed = published != null;
  const datasets = useDatasets({ allSpaces: true });
  const { activePath } = usePageTabs();
  const tabPath = useRef(activePath).current;
  const [state, setState] = useTabState(tabPath, "collection.editor", initialEditorState);
  const [editorView, setEditorView] = useTabState(tabPath, "collection.view", "design");
  const [codeState, setCodeState] = useTabState(tabPath, "collection.definition", () =>
    createDefinitionCodeState({}),
  );
  const codeDirty = isDefinitionCodeDirty(codeState);
  const codeDirtyRef = useRef(codeDirty);
  codeDirtyRef.current = codeDirty;
  const designDirtyRef = useRef(false);
  const updateCodeState = useCallback(
    (action: SetStateAction<DefinitionCodeState>) =>
      setCodeState((previous) => {
        const next = typeof action === "function" ? action(previous) : action;
        codeDirtyRef.current = isDefinitionCodeDirty(next);
        writeTabState(tabPath, "page.unsaved", designDirtyRef.current || codeDirtyRef.current);
        return next;
      }),
    [setCodeState, tabPath],
  );
  const dispatch = useCallback(
    (action: EditorAction) =>
      setState((previous) => {
        if (codeDirtyRef.current && ["edit", "sourceChanged"].includes(action.type))
          return previous;
        const next = reduceCollectionEditor(previous, action);
        designDirtyRef.current = !!next.draft && JSON.stringify(next.draft) !== next.baseline;
        writeTabState(tabPath, "page.unsaved", designDirtyRef.current || codeDirtyRef.current);
        return next;
      }),
    [setState, tabPath],
  );
  const upload = useStageCollectionUpload(id);
  const uploading = useIsMutating({ mutationKey: ["collection-upload", id] }) > 0;

  const [uploads, setUploads] = useState<
    Record<string, { id: string; fileName: string; registered: string | null; failure: string }>
  >({});
  const save = useMutation({
    mutationFn: async (candidate: DatasetCollectionDraft) => {

      const autoTitle = translate("common:codeRepo.change.autoTitle", { name: candidate.name });
      const title = change.current?.title ?? autoTitle;
      const changeId = await change.ensure(autoTitle);
      const saved = await saveResource(change.spaceId, changeId, "dataset", id, {
        definition: candidate as unknown as Record<string, unknown>,
        base: state.base,
      });
      return { changeId, title, document: saved };
    },
  });
  const saving = useRef(false);

  const savingRun = useRef<Promise<void> | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [contentTab, setContentTab] = useState("preview");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [issues, setIssues] = useState<CollectionIssue[]>([]);
  const [jobError, setJobError] = useState<string | null>(null);
  const previewRef = useRef<{ run: () => void; cancel: () => void; running: boolean } | null>(null);



  const selectedRef = useRef<string | null>(null);
  const runPreview = useCallback(() => {
    if (!canPreview || codeDirtyRef.current) return;
    setContentTab("preview");
    if (previewRef.current) previewRef.current.run();
    else if (selectedRef.current) {
      const id = selectedRef.current;
      setRunDefinition((prev) => new Set(prev).add(id));
    }
  }, [canPreview]);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);


  const [building, setBuilding] = useState<string | null>(null);
  const [newSqlTable, setNewSqlTable] = useState<string | null>(null);
  const [previewStatus, setPreviewStatus] = useState<"idle" | "running" | "ok" | "failed">("idle");


  const [previewRuns, setPreviewRuns] = useState<Record<string, PreviewRequest>>({});

  const [resultColumns, setResultColumns] = useState<Record<string, DatasetColumn[] | null>>({});
  const resourcesPanel = useRef<PanelImperativeHandle | null>(null);
  const inspectorPanel = useRef<PanelImperativeHandle | null>(null);
  const toggle = (panel: typeof resourcesPanel) =>
    panel.current?.isCollapsed() ? panel.current.expand() : panel.current?.collapse();
  const revisions = useCollectionRevisions(deployed ? id : null);
  const draft = state.draft;

  const build = useCollectionBuild(
    id,
    Object.fromEntries(
      (draft?.tables ?? []).map((t) => [t.id, localizedRecordField(t, "name", uiLocale)]),
    ),
    { canRun, canView: true },
  );
  const dirty = !!draft && JSON.stringify(draft) !== state.baseline;


  const stashing = canEdit && datasetSaveMode(change.apply, id) === "stash";
  const stash = useStash(change.spaceId, id, stashing, "dataset");
  useAdoptDraft({
    spaceId: change.spaceId,
    kind: "dataset",
    code: id,
    enabled:
      canEdit &&
      !!(change.apply?.modelReady || change.apply?.review) &&
      !!change.apply?.inDraft.has(`dataset:${id}`) &&
      change.current?.status === "open",
    refresh: change.refresh,
  });

  const [resumed, setResumed] = useState(false);
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    if (!stashing || resumed || !stash.loaded || !draft || !ready) return;
    setResumed(true);
    const saved = stash.stash;
    if (saved && !sameDefinition(saved.definition, draftOf(document))) {
      dispatch({ type: "resume", saved, document });
      setRestored(true);
    }
  }, [stashing, resumed, stash.loaded, stash.stash, draft, ready, document, dispatch]);
  useEffect(() => {
    if (!stashing || !stash.writer || !resumed || codeDirty) return;
    if (!dirty && !stash.writer.touched) return;
    stash.writer.schedule(draft, state.base);
  }, [draft, state.base, stashing, stash.writer, resumed, dirty, codeDirty]);
  const dropStash = () => {
    void deleteStash(change.spaceId, "dataset", id).then(() => stash.writer?.reset());
    dispatch({ type: "discardForServerVersion", document });
    setRestored(false);
  };

  const connections = useConnections();

  const [runDefinition, setRunDefinition] = useState<ReadonlySet<string>>(new Set());

  const builtTables = revisions.data?.find((r) => r.revision === build.current?.definition_revision)
    ?.definition.tables;
  const versionView = (table: DatasetTableEntry) => {
    const used = build.current?.tables?.[table.id];
    if (
      !build.current ||
      !used ||

      builder ||
      runDefinition.has(table.id) ||
      previewDefault(
        table,
        builtTables?.find((t) => t.id === table.id),
        used,
      ) !== "version"
    )
      return null;
    return (
      <VersionTableSample
        key={table.id}
        assetId={used.asset_id}
        versionId={used.version_id}
        number={build.current.number}
        imported={used.origin === "imported"}
        note={translate("host:m_cce2ce7e3d64")}
        action={
          canPreview ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setRunDefinition((prev) => new Set(prev).add(table.id))}
            >
              {translate("host:m_e99bdceba8d9")}
            </Button>
          ) : null
        }
      />
    );
  };
  const fallbackFor = (tableId: string) => {
    const current = build.current;
    const used = current?.tables?.[tableId];
    if (!current || !used) return undefined;
    return (reason: string) => (
      <VersionTableSample
        assetId={used.asset_id}
        versionId={used.version_id}
        number={current.number}
        imported={used.origin === "imported"}
        reason={reason}
      />
    );
  };


  const problems = new Map<string, string>();
  if (build.failure && !build.job)
    for (const [table, reason] of Object.entries(build.failure.failed_tables ?? {}))
      problems.set(table, reason);
  for (const issue of state.issues ?? []) {
    if (issue.severity !== "error") continue;
    const table = issue.path
      .split("/")
      .pop()
      ?.replace(/\.(ya?ml|sql|py)$/, "");
    if (table && !problems.has(table)) problems.set(table, issue.message);
  }
  for (const issue of issues)
    if (issue.tableId && !problems.has(issue.tableId)) problems.set(issue.tableId, issue.text);

  const { unsaved, applicable } = datasetSaveState({
    dirty,
    stashing,
    stashSaved: stash.status.kind === "saved",
    inDraft: !!change.apply?.inDraft.has(`dataset:${id}`),
    live: Object.keys(document.files ?? {}).length > 0,
  });
  designDirtyRef.current = unsaved;
  useEffect(() => {
    writeTabState(tabPath, "page.unsaved", unsaved || codeDirty);
  }, [tabPath, unsaved, codeDirty]);
  usePageTabTitle(draft?.name);

  useAssistantContext({
    kind: "dataset",
    id: codeOfInstance(id),
    label: (draft && localizedRecordField(draft, "name", uiLocale)) || document.name || id,
  });


  const [epoch, setEpoch] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {

    const adopting = !draft || JSON.stringify(draft) === state.baseline;
    dispatch({ type: "loaded", document });
    if (adopting && JSON.stringify(draftOf(document)) !== JSON.stringify(draft))
      setEpoch((n) => n + 1);
  }, [document]);
  const undo = useUndoHistory({
    value: draft,
    apply: (next) => next && dispatch({ type: "edit", draft: next }),
    describe: describeDatasetChange,
    resetKey: epoch,
    disabled: !canEdit || codeDirty || save.isPending,
  });

  useEditorShortcuts(root, {
    undo: undo.undo,
    redo: undo.redo,
    copy: () => {

      const shown = selected ?? draft?.tables?.[0]?.id ?? null;
      const text = draft ? copyDatasetTable(draft, shown) : null;
      const table = draft?.tables?.find((t) => t.id === shown);
      if (text && table)
        toast.success(
          translate("host:m_28563520d642", {
            v0: NOUN.table(),
            v1: table.name || table.id,
            v2: pasteKey(),
          }),
        );
      return text;
    },
    paste: (text) => {
      const pasted = draft ? pasteDatasetTable(draft, text) : null;
      if (!pasted || !canEdit || codeDirtyRef.current || saving.current) return !!pasted;
      dispatch({ type: "edit", draft: pasted.draft });
      setSelected(pasted.id);
      toast.success(translate("host:m_ac7d35bfbfea", { v0: NOUN.table(), v1: pasted.name }));
      return true;
    },
  });
  useEffect(() => {
    setJobError(null);
  }, [selected]);

  const freshTable = useFreshKeys((draft?.tables ?? []).map((t) => t.id));

  if (!draft)

    return draftOf(document) ? (
      <Skeleton className="m-4 h-[60vh]" />
    ) : (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{tx("unreadable")}</EmptyTitle>
          <EmptyDescription>{tx("unreadableHint")}</EmptyDescription>
        </EmptyHeader>
        <IssueList issues={document.issues} />
        <DraftBar />
        <div className="flex gap-2">
          <Button asChild variant="outline">
            <Link
              href={
                change.current ? `/code?change=${encodeURIComponent(change.current.id)}` : "/code"
              }
            >
              {tx("openInCode")}
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/data-factory">{translate("host:m_003b36962a8a")}</Link>
          </Button>
        </div>
      </Empty>
    );

  const tables = draft.tables ?? [];
  const entry = tables.find((t) => t.id === selected) ?? tables[0];


  const publishedTables =
    revisions.data?.find((r) => r.revision === published)?.definition.tables ?? [];
  const switchingBlocked = save.isPending || uploading || previewStatus === "running";

  const designBlocked = codeDirty || save.isPending;

  const editBlocked = designBlocked || readOnly;
  function changeEditorView(next: string) {
    if (!draft || next === editorView || switchingBlocked || (next === "design" && codeDirty))
      return;
    try {
      if (next === "code") updateCodeState(createDefinitionCodeState(draft, codeState.format));
      setEditorView(next);
    } catch (error) {
      toast.error(
        error instanceof DefinitionCodeException
          ? translate(`common:codeEditor.${error.issue.key}`, error.issue.params)
          : String(error),
      );
    }
  }
  const edit = (next: DatasetCollectionDraft) => {
    dispatch({ type: "edit", draft: next });
    setIssues([]);
  };
  const updateEntry = (next: DatasetTableEntry) =>
    edit({ ...draft, tables: tables.map((t) => (t.id === next.id ? next : t)) });
  const builder = tables.find((t) => t.id === building && t.source.kind === "sql");

  const pickable = (datasets.data ?? []).filter(
    (asset) => !asset.space_id || asset.space_id === draft.space_id,
  );


  const catalog: SqlCatalogEntry[] = [
    ...pickable.map((asset) => ({
      name: asset.table ?? asset.id,
      origin: translate("host:m_a3a7fd7b4776"),

      qualifier: LEGACY_SCHEMA,
      binding: { kind: "asset" as const, table_asset_id: asset.id },
    })),
    ...tables
      .filter((table) => table.id !== building)
      .map((table) => ({
        name: table.name,
        origin: translate("host:m_a895a53c2e91"),
        binding: { kind: "entry" as const, table_id: table.id },
      })),
  ];


  selectedRef.current = entry?.id ?? null;
  const lostConnection = entry ? missingConnection(entry, connections.data) : null;


  const decided =
    !entry || tableMode(entry) !== "stored" || (build.settled && !revisions.isLoading);
  const previewNode =
    (entry && versionView(entry)) ||
    (!canPreview ? (
      <Alert>
        <AlertDescription>
          {can("preview")
            ? translate("common:codeRepo.change.readOnly")
            : datasetPermissionHint("preview")}
        </AlertDescription>
      </Alert>
    ) : entry ? (
      <PreparationPreview
        key={entry.id}
        ref={previewRef}
        spaceId={change.spaceId}
        datasetCode={id}

        autoRun={(!!change.current || stashing) && (!stashing || stash.loaded) && decided}
        entry={entry}
        dirty={dirty}
        definition={previewDefinitionKey(draft)}
        saving={save.isPending}
        saveForPreview={() => persist()}
        onJobError={setJobError}
        onStatus={setPreviewStatus}
        compact
        remembered={previewRuns[entry.id] ?? null}
        onRemember={(request) => setPreviewRuns((prev) => ({ ...prev, [entry.id]: request }))}

        fallback={fallbackFor(entry.id)}
        onWideDecimal={(column, choice) => updateEntry(withWideDecimal(entry, column, choice))}
        onResultColumns={(columns) =>
          setResultColumns((prev) =>
            prev[entry.id] === columns ? prev : { ...prev, [entry.id]: columns },
          )
        }
        onColumns={(columns) =>
          updateEntry({
            ...entry,
            columns: columns.map((c) => ({
              ...c,
              nullable: entry.grain?.includes(c.column) ? false : c.nullable,
            })),
          })
        }
      />
    ) : null);


  function failed(error: unknown) {
    if (error instanceof ApiError && error.status === 409)
      dispatch({ type: "saveConflict", message: error.message });
    else
      setIssues([
        {
          tableId: "",
          text: error instanceof Error ? error.message : translate("host:m_f42a1238b44a"),
        },
      ]);
  }






  async function persist(current = draft): Promise<(SavedForPreview & { title: string }) | null> {
    if (saving.current && savingRun.current) {
      await savingRun.current;
      return persist(current);
    }
    if (!current || saving.current || codeDirtyRef.current || readOnly) return null;
    const problems = collectionDraftIssues(current);
    setIssues(problems);
    if (problems.length) return null;

    if (stashing && !stash.writer) return null;
    if (stashing && stash.writer) {

      const synced = await syncStashForPreview(
        stash.writer,
        current,
        state.base,
        JSON.stringify(current) === state.baseline,
        () => getStash(change.spaceId, "dataset", id),
      );
      if (!synced) {
        failed(new Error(translate("host:m_f42a1238b44a")));
        return null;
      }
      return { changeId: STASH_PREVIEW, draft: current, title: "" };
    }
    saving.current = true;
    let settle = () => {};
    savingRun.current = new Promise<void>((resolve) => (settle = resolve));
    try {
      if (JSON.stringify(current) === state.baseline) {

        const autoTitle = translate("common:codeRepo.change.autoTitle", { name: current.name });
        const changeId = await change.ensure(autoTitle);
        return { changeId, draft: current, title: change.current?.title ?? autoTitle };
      }
      const { changeId, title, document: saved } = await save.mutateAsync(current);
      dispatch({ type: "saveSuccess", document: saved, submitted: current });
      void change.refresh();


      setPreviewRuns((prev) => {
        const next = { ...prev };
        for (const table of current.tables ?? []) delete next[table.id];
        return next;
      });
      return { changeId, draft: draftOf(saved) ?? current, title };
    } catch (error) {
      failed(error);
      return null;
    } finally {
      saving.current = false;
      savingRun.current = null;
      settle();
    }
  }

  async function applyDefinition(value: Record<string, unknown>): Promise<object> {
    if (saving.current || uploading || previewStatus === "running")
      throw new Error(translate("common:codeEditor.pendingCode"));
    const candidate = datasetDefinitionDraft(value, draft!);
    const problems = collectionDraftIssues(candidate);
    if (problems.length) throw new Error(problems.map((problem) => problem.text).join("; "));
    if (stashing && stash.writer) {
      dispatch({ type: "edit", draft: candidate });
      stash.writer.schedule(candidate, state.base);
      await stash.writer.flush();
      return candidate;
    }
    saving.current = true;
    try {
      const { title, document: saved } = await save.mutateAsync(candidate);
      dispatch({ type: "saveSuccess", document: saved, submitted: candidate });
      void change.refresh();
      setPreviewRuns({});
      setPreviewStatus("idle");
      setJobError(null);
      setIssues([]);
      toast.success(translate("common:codeRepo.change.saved", { title }));
      return draftOf(saved) ?? candidate;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409)
        dispatch({ type: "saveConflict", message: error.message });
      throw error;
    } finally {
      saving.current = false;
    }
  }

  function add(kind: SelectableSourceKind) {
    if (codeDirtyRef.current || saving.current || readOnly) return;
    if (kind === "upload" && !canUpload) return;
    const next = createTableEntry(kind, tables);
    edit({ ...draft!, tables: [...tables, next] });
    setSelected(next.id);
    setContentTab("source");

    if (kind === "sql") {
      setPreviewStatus("idle");
      setNewSqlTable(next.id);
      setBuilding(next.id);
    }
  }

  const addButton = (
    <Button size="sm" disabled={editBlocked} onClick={() => setAddOpen(true)}>
      <Plus data-icon="inline-start" /> {translate("host:m_2018233a8876")}{" "}
    </Button>
  );


  if (stashing && !stash.loaded) return <Skeleton className="m-4 h-40" />;

  return (
    <Tabs
      ref={root}
      value={editorView}
      onValueChange={changeEditorView}
      role="region"
      aria-label={translate("host:m_90dce5c4e4a3")}
      className="preparation-workspace bg-background flex min-h-0 min-w-0 flex-1 flex-col gap-0 overflow-hidden"
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b px-2">
        <SidebarTrigger />
        <PageTabs />
        <AssistantDockButton />
        <JobQueueButton />
        <InboxButton />
      </header>
      <div
        data-slot="workspace-toolbar"
        className="flex shrink-0 flex-wrap items-center gap-2 border-b p-3"
      >
        <Button asChild variant="ghost" size="icon-sm">
          <Link href="/data-factory" aria-label={translate("host:m_003b36962a8a")}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="mr-auto min-w-0">
          <h1 className="truncate text-sm font-semibold">
            {localizedRecordField(draft, "name", uiLocale)}
          </h1>
          <p className="text-muted-foreground text-xs">
            {translate("host:m_859464e6e6ec")} {tables.length} {translate("host:m_a2b22d3a5ca3")}
          </p>
        </div>

        {projection.data && (
          <ElementSettingsButton
            kind="collection"
            id={projection.data.draft.id}
            name={localizedRecordField(draft, "name", uiLocale)}
            compact
          />
        )}
        <TabsList aria-label={translate("common:codeEditor.viewLabel")}>
          <TabsTrigger
            value="design"
            disabled={codeDirty || switchingBlocked}
            title={codeDirty ? translate("common:codeEditor.pendingCode") : undefined}
          >
            {translate("common:codeEditor.design")}
          </TabsTrigger>
          <TabsTrigger value="code" disabled={switchingBlocked}>
            {translate("common:codeEditor.code")}
          </TabsTrigger>
        </TabsList>
        <Button
          variant="outline"
          size="sm"
          className="h-6 rounded-full px-2 text-xs"
          onClick={() => setVersionsOpen(true)}
        >
          {unsaved ? translate("host:m_b8eabf48e188") : tx("saved")}
          {" · "}
          {build.job
            ? translate("host:m_969ef41f7e5b")
            : projection.isPending
              ? ""
              : !deployed
                ? tx("notDeployed")
                : build.current
                  ? translate("host:m_9e8c2db3490d", { v0: build.current.number })
                  : translate("host:m_0c7ea50ffa02")}
        </Button>

        {deployed && <DataFreshnessLine kind="dataset" id={id} />}
        <UndoControls api={undo} />


        {!stashing && (
          <Tip
            label={
              readOnly
                ? translate("common:codeRepo.change.readOnly")
                : codeDirty
                  ? translate("common:codeEditor.pendingCode")
                  : draftText.saveTip()
            }
          >
            <span className="inline-flex">
              <Button
                size="sm"
                variant="outline"


                aria-label={tx("save")}
                onClick={() =>
                  void persist().then((saved) => {
                    if (saved)
                      toast.success(
                        translate("common:codeRepo.change.saved", { title: saved.title }),
                      );
                  })
                }
                disabled={editBlocked || !dirty}
              >
                {save.isPending ? <Spinner /> : <Save data-icon="inline-start" />}
                <span className="hidden sm:inline">{tx("save")}</span>
              </Button>
            </span>
          </Tip>
        )}

        {stashing && (
          <RequestNotice
            spaceId={change.spaceId}
            kind="dataset"
            code={id}
            since={stash.status.kind === "saved" ? stash.status.at : null}
          />
        )}
        {stashing ? (
          <StashBar
            spaceId={change.spaceId}
            status={stash.status}
            applying={null}
            onApplyDone={() => undefined}
            onUseTheirs={() => {
              if (stash.status.kind !== "conflict" || !stash.status.theirs) return;
              const theirs = stash.status.theirs;
              dispatch({
                type: "edit",
                draft: theirs.definition as unknown as DatasetCollectionDraft,
                base: theirs.base,
              });
              stash.writer?.adopt(theirs);
            }}
            onKeepMine={() => void stash.writer?.overwrite(draft, state.base)}
          />
        ) : change.apply?.modelReady || change.apply?.review ? null : (



          <DraftBar resource={{ kind: "dataset", code: id }} />
        )}



        {(change.apply?.modelReady || change.apply?.review) && !readOnly && (
          <DatasetApply
            spaceId={change.spaceId}
            code={id}
            name={draft?.name || id}
            disabled={editBlocked || codeDirty || !applicable}
            discardDraft={!stashing}
            base={stashing ? state.base : undefined}
            request={change.apply.review}
            prepare={async () => {
              const saved = await persist();
              return saved ? (saved.draft as unknown as Record<string, unknown>) : null;
            }}
            onDiscardMine={
              stashing
                ? () => {

                    void deleteStash(change.spaceId, "dataset", id)
                      .then(() => stash.writer?.reset())
                      .then(() => reload())
                      .then((fresh) => {
                        if (!fresh) return;
                        dispatch({ type: "discardForServerVersion", document: fresh });
                        setEpoch((n) => n + 1);
                        const definition = draftOf(fresh);
                        if (definition)
                          updateCodeState(createDefinitionCodeState(definition, codeState.format));
                        setRestored(false);
                      })
                      .catch((e) => toast.error(e instanceof Error ? e.message : String(e)));
                  }
                : undefined
            }
            onApplied={(definition, commit) => {


              setRestored(false);
              void (async () => {
                await stash.writer?.flush();
                const kept = await getStash(change.spaceId, "dataset", id).catch(() => undefined);
                if (kept === null) stash.writer?.reset();


                void change.refresh();
                const fresh = await reload();

                if (fresh && (await liveIsApplied(change.spaceId, "dataset", id, commit, fresh)))
                  dispatch({
                    type: "saveSuccess",
                    document: fresh,
                    submitted: definition as unknown as DatasetCollectionDraft,
                  });
              })();
            }}
          />
        )}

        <RefreshButton
          build={build}
          tables={publishedTables}
          disabled={!canRun || !deployed}
          reason={!canRun ? datasetPermissionHint("run") : tx("notDeployedRefresh")}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={translate("host:m_9f07d2ce4115")}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={editBlocked} onSelect={() => setSettingsOpen(true)}>
              <Settings2 /> {translate("host:m_786192a0082a")}{" "}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setVersionsOpen(true)}>
              {translate("host:m_7c1de15ed093")}
            </DropdownMenuItem>

            {deployed && (
              <DropdownMenuItem
                disabled={!can("schedule")}
                onSelect={() => setScheduleOpen(true)}
                data-testid="dataset-schedule"
              >
                {translate("common:codeRepo.platform.deploy.refreshCron")}
              </DropdownMenuItem>
            )}
            {(change.apply?.modelReady || change.apply?.review) && deployed && (
              <DropdownMenuItem onSelect={() => setCopyOpen(true)} data-testid="dataset-copy">
                {copyText.copy()}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <CopyBanner spaceId={change.spaceId} kind="dataset" code={id} />
      {stashing && restored && stash.stash && (
        <Alert data-testid="stash-restored">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            {modelApplyText.resume(formatInstant(stash.stash.updated_at))}
            <Button
              size="xs"
              variant="outline"
              className="ml-auto"
              onClick={() => setRestored(false)}
            >
              {modelApplyText.resumeKeep()}
            </Button>
            <Button size="xs" variant="outline" onClick={dropStash}>
              {modelApplyText.resumeDrop()}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {copyOpen && (
        <CopyDialog
          request={!!change.apply?.review}
          spaceId={change.spaceId}
          kind="dataset"
          code={id}
          name={draft?.name || id}
          onClose={() => setCopyOpen(false)}
        />
      )}

      {externalChange(dirty || codeDirty, state.base, baseOf(document)) &&
      state.conflict === null ? (
        <Alert className="shrink-0" data-slot="external-changed">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>{draftText.externalChanged()}</span>
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                dispatch({ type: "saveConflict", message: draftText.externalChanged() })
              }
            >
              {draftText.reloadLatest()}
            </Button>
            <span className="text-muted-foreground text-xs">{draftText.reloadLatestHint()}</span>
          </AlertDescription>
        </Alert>
      ) : null}
      <BuildBanner build={build} />
      <FailureNotice
        onSelect={(table) => {
          setSelected(table);
          setContentTab("source");
        }}
        build={build}
        names={Object.fromEntries(
          tables.map((t) => [t.id, localizedRecordField(t, "name", uiLocale)]),
        )}
      />

      <IssueList issues={state.issues} repair={{ code: id, label: draft.name || id, canEdit }} />
      {issues.length > 0 && (


        <Alert variant="destructive" className="shrink-0">
          <AlertDescription>
            <ul className="list-inside list-disc">
              {issues.map((issue, index) => (
                <li key={index}>{issue.text}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      <TabsContent value="code" className="flex min-h-0 flex-col overflow-hidden p-4">
        <DefinitionCodeEditor
          value={draft}
          state={codeState}
          onStateChange={updateCodeState}
          onApply={applyDefinition}
          disabled={switchingBlocked || readOnly}
          live={liveDocument === undefined ? undefined : (liveDocument?.definition ?? null)}
        />
      </TabsContent>
      <TabsContent
        value="design"
        forceMount
        inert={designBlocked}
        className={cn("min-h-0 flex-1", editorView === "design" ? "flex" : "hidden")}
      >
        <ResponsiveWorkspace
          views={[
            { id: "resources", label: translate("host:m_b36bcc3a0fdd") },
            { id: "canvas", label: translate("host:m_5440f7424f28") },
            { id: "inspector", label: translate("host:m_b33f2c6aff40") },
          ]}
        >


          <ResizablePanelGroup
            orientation="horizontal"
            className="workspace-body workspace-resizable min-h-0 flex-1"
          >
            <ResizablePanel
              panelRef={resourcesPanel}
              defaultSize={220}
              minSize={160}
              maxSize={420}
              collapsible
              collapsedSize={0}
            >
              <aside
                data-slot="workspace-panel"
                data-panel-kind="resources"
                data-workspace-panel="resources"
                className="flex h-full min-h-0 flex-col gap-3 overflow-auto border-r p-3"
              >
                <div
                  data-slot="workspace-panel-header"
                  className="flex items-center justify-between gap-2"
                >
                  <span className="text-sm font-medium">{translate("host:m_b36bcc3a0fdd")}</span>
                  {addButton}
                </div>
                <p className="text-muted-foreground text-xs">{tx("flow")}</p>
                <nav aria-label={translate("host:m_963f5f837f33")} className="flex flex-col gap-1">
                  <AnimatePresence initial={false}>
                    {tables.map((t) => (
                      <CollapseItem key={t.id} flash={freshTable(t.id)}>
                        <div className="group flex min-w-0 items-center gap-1">
                          <Button
                            variant={entry?.id === t.id ? "secondary" : "ghost"}
                            className={cn(
                              "h-auto min-w-0 flex-1 justify-start py-2",
                              problems.has(t.id) && "ring-destructive/60 text-destructive ring-1",
                            )}
                            aria-current={entry?.id === t.id ? "true" : undefined}
                            data-problem={problems.has(t.id) || undefined}
                            title={problems.get(t.id)}
                            onClick={() => setSelected(t.id)}
                          >
                            {problems.has(t.id) ? (
                              <CircleAlert data-icon="inline-start" />
                            ) : (
                              <Database data-icon="inline-start" />
                            )}
                            <span className="min-w-0 text-left">
                              <span className="block truncate">
                                {t.name || translate("host:m_c70a8960140c")}
                              </span>
                              <span className="text-muted-foreground block text-xs">
                                {sourceLabel(t.source.kind)} · {modeLabel(t)}
                              </span>
                            </span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"

                            className={cn(
                              "shrink-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100",
                              entry?.id !== t.id && "opacity-0",
                            )}
                            disabled={readOnly}
                            aria-label={translate("host:m_123afff1427f", { v0: t.name })}
                            onClick={() => setRemoving(t.id)}
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      </CollapseItem>
                    ))}
                  </AnimatePresence>
                </nav>
                {tables.length === 0 && (
                  <p className="text-muted-foreground text-sm">
                    {" "}
                    {translate("host:m_f73257bea01d")}{" "}
                  </p>
                )}
                <p className="text-muted-foreground mt-auto text-xs">
                  {" "}
                  {translate("host:m_73efe32a037a")}{" "}
                </p>
              </aside>
            </ResizablePanel>
            <ResizableHandle withHandle />
            <ResizablePanel minSize={320}>
              <main
                data-workspace-panel="canvas"
                className="flex h-full min-h-0 min-w-0 flex-col overflow-auto p-4"
              >
                {entry ? (
                  <>



                    <Tabs
                      value={contentTab}
                      onValueChange={setContentTab}
                      className="min-h-0 flex-1"
                    >
                      <div
                        data-slot="workspace-panel-header"
                        className="flex shrink-0 flex-wrap items-center gap-2"
                      >


                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={translate("host:m_a3f73d9eb501")}
                          title={translate("host:m_a3f73d9eb501")}
                          className="hidden shrink-0 lg:inline-flex"
                          onClick={() => toggle(resourcesPanel)}
                        >
                          <PanelLeft />
                        </Button>
                        <TabsList aria-label={translate("host:m_02fe4ce9ec97")}>
                          <TabsTrigger value="preview">
                            {translate("host:m_fb4d1d8271e5")}
                          </TabsTrigger>
                          <TabsTrigger value="source">
                            {translate("host:m_6e89737a00e1")}
                          </TabsTrigger>
                        </TabsList>
                        {entry.availability === "unavailable" && (
                          <Badge variant="outline" className="text-[11px]">
                            {translate("host:m_460b3574e4bd")}
                          </Badge>
                        )}
                        {contentTab === "preview" && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="ml-auto"
                            disabled={!canPreview || save.isPending || previewStatus === "running"}
                            onClick={runPreview}
                          >
                            <Eye data-icon="inline-start" />
                            {dirty
                              ? translate("host:m_e030eb91343e")
                              : translate("host:m_81d2f160f3e4")}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={translate("host:m_4f253a44d178")}
                          title={translate("host:m_4f253a44d178")}
                          className={
                            "hidden shrink-0 lg:inline-flex" +
                            (contentTab === "preview" ? "" : " ml-auto")
                          }
                          onClick={() => toggle(inspectorPanel)}
                        >
                          <PanelRight />
                        </Button>
                      </div>
                      <TabsContent
                        value="preview"
                        forceMount
                        hidden={contentTab !== "preview"}
                        className="mt-1.5 flex min-h-0 flex-col data-[state=inactive]:hidden"
                      >
                        {!builder && lostConnection && canEdit ? (
                          <ConnectionSwitch
                            spaceId={change.spaceId}
                            connection={lostConnection}
                            onSwitched={async () => {

                              if (dirty) await persist();
                              await reload();
                              setPreviewRuns({});
                            }}
                          />
                        ) : null}
                        {!builder && previewNode}
                      </TabsContent>
                      <TabsContent value="source" className="mt-3">
                        <FieldGroup>
                          <Field>
                            <FieldLabel>{translate("host:m_38e1e77b3ef3")}</FieldLabel>
                            <p className="text-sm">{sourceLabel(entry.source.kind)}</p>
                          </Field>
                          {datasets.error && (
                            <Alert variant="destructive">
                              <AlertDescription>{datasets.error.message}</AlertDescription>
                            </Alert>
                          )}
                          <EntrySourceFields
                            key={entry.id}
                            source={entry.source}
                            datasets={pickable}
                            inputCandidates={sqlInputCandidates(tables, entry.id)}
                            uploading={uploading || !canUpload}
                            disabled={readOnly}
                            uploaded={uploads[entry.id]}
                            uploadKey={`${id}.${entry.id}`}
                            onEditSql={() => {
                              setNewSqlTable(null);
                              setBuilding(entry.id);
                            }}
                            onUpload={async (file) => {
                              if (uploading || !canUpload || readOnly) return;
                              const result = await upload.mutateAsync({
                                file,
                                spaceId: draft.space_id,
                              });


                              let registered: string | null = null;
                              let failure = "";
                              try {
                                await registerUpload(
                                  draft.space_id ?? "",
                                  `${id}.${entry.id}`,
                                  result.upload_id,
                                );
                                registered = `${id}.${entry.id}`;
                                void reload();
                              } catch (error) {
                                failure = error instanceof Error ? error.message : String(error);
                              }
                              setUploads((previous) => ({
                                ...previous,
                                [entry.id]: {
                                  id: result.upload_id,
                                  fileName: file.name,
                                  registered,
                                  failure,
                                },
                              }));
                            }}
                            onChange={(source) => {
                              dispatch({ type: "sourceChanged", tableId: entry.id, source });
                              setIssues([]);
                            }}
                            onGrain={(grain) => {
                              updateEntry(withDateGrain(entry, grain));
                              setIssues([]);
                            }}
                          />
                          {entry.unavailable_reason && (
                            <Alert variant="destructive">
                              <AlertDescription>{entry.unavailable_reason}</AlertDescription>
                            </Alert>
                          )}
                        </FieldGroup>
                      </TabsContent>
                    </Tabs>
                  </>
                ) : (
                  <Empty>
                    <EmptyHeader>
                      <EmptyTitle>{translate("host:m_aa55dfaa0d7f")}</EmptyTitle>
                      <EmptyDescription> {translate("host:m_fc8d9c24ff33")} </EmptyDescription>
                    </EmptyHeader>
                    {addButton}
                  </Empty>
                )}
              </main>
            </ResizablePanel>
            <ResizableHandle withHandle />
            <ResizablePanel
              panelRef={inspectorPanel}
              defaultSize={340}
              minSize={240}
              maxSize={560}
              collapsible
              collapsedSize={0}
            >
              <aside
                data-slot="workspace-panel"
                data-panel-kind="inspector"
                data-workspace-panel="inspector"
                className="flex h-full min-h-0 flex-col gap-4 overflow-auto border-l p-4"
              >
                {entry ? (
                  <>
                    <h2 className="text-sm font-medium">{translate("host:m_fa2c3b8488cb")}</h2>
                    <EntrySettings entry={entry} onChange={updateEntry} disabled={editBlocked} />
                    {jobError && (
                      <Alert variant="destructive">
                        <AlertDescription>{jobError}</AlertDescription>
                      </Alert>
                    )}
                  </>
                ) : (
                  <p className="text-muted-foreground text-sm">{tx("pickTable")}</p>
                )}
              </aside>
            </ResizablePanel>
          </ResizablePanelGroup>
        </ResponsiveWorkspace>
      </TabsContent>
      <AddDataDialog open={addOpen} onOpenChange={setAddOpen} onPick={add} canUpload={canUpload} />
      {scheduleOpen && (
        <DatasetScheduleDialog
          id={id}
          tables={schedulableTables(publishedTables ?? []).map((t) => ({ id: t.id, name: t.name }))}
          onClose={() => setScheduleOpen(false)}
        />
      )}
      <VersionsDialog
        open={versionsOpen}
        onOpenChange={setVersionsOpen}
        snapshots={build.snapshots}
        tables={publishedTables.length ? publishedTables : tables}
      />
      {builder && (
        <SqlBuilder
          open
          onOpenChange={(next) => !next && setBuilding(null)}
          entry={builder}
          tables={tables}
          datasets={pickable}
          catalog={catalog}
          catalogComplete={!!datasets.data}
          catalogErrors={datasets.error ? [datasets.error.message] : []}
          collectionId={id}
          canRun={canPreview}
          deployed={deployed}
          resultColumns={resultColumns[builder.id] ?? null}
          onSetup={async (patch) => {


            const next = {
              ...draft,
              tables: tables.map((t) => (t.id === builder.id ? { ...t, ...patch } : t)),
            };
            const ran = previewRuns[builder.id];
            edit(next);
            const saved = await persist(next);
            if (saved && ran)
              setPreviewRuns((prev) => ({
                ...prev,
                [builder.id]: { ...ran, definition: previewDefinitionKey(saved.draft) },
              }));
          }}
          issues={issues}
          running={save.isPending || previewStatus === "running"}
          status={previewStatus}
          runError={jobError}
          preview={previewNode}
          onChange={(source: SqlSource) => {
            dispatch({ type: "sourceChanged", tableId: builder.id, source });
            setIssues([]);
          }}
          onRename={(name) => updateEntry({ ...builder, name })}
          onGoToTable={(tableId) => {
            setBuilding(null);
            setSelected(tableId);
            setContentTab("source");
          }}
          onRun={runPreview}
          onDone={() => {
            setNewSqlTable(null);
            setBuilding(null);
            setContentTab("preview");
          }}
          onCancel={() => {

            if (newSqlTable === builder.id && previewStatus !== "ok") {
              previewRef.current?.cancel();
              edit({ ...draft, tables: tables.filter((t) => t.id !== builder.id) });
              setSelected(null);
            }
            setNewSqlTable(null);
            setBuilding(null);
          }}
        />
      )}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{translate("host:m_786192a0082a")}</DialogTitle>
            <DialogDescription>{tx("settingsHint")}</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="collection-name">{translate("host:m_d44e9b3d3b31")}</FieldLabel>
              <Input
                id="collection-name"
                value={draft.name}
                disabled={editBlocked}
                onChange={(e) => edit({ ...draft, name: e.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="collection-description">
                {translate("host:m_4262c45dc797")}
              </FieldLabel>
              <Textarea
                id="collection-description"
                value={draft.description ?? ""}
                disabled={editBlocked}
                onChange={(e) => edit({ ...draft, description: e.target.value })}
              />
            </Field>
          </FieldGroup>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {" "}
              {translate("host:m_29fee767c36f")}
              {localizedRecordField(
                tables.find((t) => t.id === removing),
                "name",
                uiLocale,
              )}
              」？
            </AlertDialogTitle>
            <AlertDialogDescription>{tx("removeHint")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{translate("host:m_2cd0f3be8738")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={editBlocked}
              onClick={() => {
                edit({ ...draft, tables: tables.filter((t) => t.id !== removing) });
                setSelected(null);
                setRemoving(null);
              }}
            >
              {" "}
              {translate("host:m_6135d4159e89")}{" "}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={state.conflict !== null}
        onOpenChange={(open) => {
          if (!open) dispatch({ type: "dismissConflict" });
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{translate("host:m_8c2c84c9bbb0")}</AlertDialogTitle>
            <AlertDialogDescription>
              {state.conflict}
              {translate("host:m_2dabf5e9f319")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tx("keepEditing")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {

                const fresh = await reload().catch(() => null);
                if (fresh) {
                  dispatch({ type: "discardForServerVersion", document: fresh });
                  setEpoch((n) => n + 1);
                  const definition = draftOf(fresh);
                  if (definition)
                    updateCodeState(createDefinitionCodeState(definition, codeState.format));
                  setPreviewRuns({});
                } else toast.error(translate("host:m_185dc55b2c17"));
              }}
            >
              {tx("reload")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Tabs>
  );
}


function IssueList({
  issues,
  repair,
}: {
  issues: CodeResourceDocument["issues"];

  repair?: { code: string; label: string; canEdit: boolean };
}) {
  useLocale();
  const errors = issues.filter((issue) => issue.severity === "error");
  const warnings = issues.filter((issue) => issue.severity !== "error");
  return (
    <>
      {errors.length > 0 && (
        <Alert variant="destructive" className="shrink-0">
          <AlertDescription className="flex flex-col gap-1">
            <span className="flex items-center gap-2 font-medium">
              {tx("issuesErrors")}
              {repair ? (
                <RepairButton
                  kind="dataset"
                  code={repair.code}
                  label={repair.label}
                  canEdit={repair.canEdit}
                  className="ml-auto h-6 px-2 text-xs"
                  issues={issues}
                />
              ) : null}
            </span>
            <ul className="list-inside list-disc text-xs">
              {errors.map((issue, index) => (
                <li key={index}>
                  <span className="figure">{issue.path}</span>：{issue.message}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {warnings.length > 0 && (
        <Alert className="shrink-0">
          <AlertDescription className="flex flex-col gap-1">
            <span className="font-medium">{tx("issuesWarnings")}</span>
            <ul className="list-inside list-disc text-xs">
              {warnings.map((issue, index) => (
                <li key={index}>
                  <span className="figure">{issue.path}</span>：{issue.message}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}
