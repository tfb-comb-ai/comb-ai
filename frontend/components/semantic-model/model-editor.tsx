"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { usePageTabTitle } from "@/components/page-tabs-provider";
import { useUnsavedGuard } from "@/components/use-unsaved-guard";
import { PageTabs } from "@/components/page-tabs";
import { AssistantDockButton } from "@/components/assistant/assistant-dock";
import { InboxButton } from "@/components/inbox-button";
import { JobQueueButton } from "@/components/job-queue-button";
import { DownloadCenterButton } from "@/components/download-center-button";
import { DraftBar } from "@/components/code/draft-bar";
import { ApplyDialog } from "@/components/code/apply-dialog";
import { CopyBanner } from "@/components/code/copy-banner";
import { StashBar } from "@/components/code/stash-bar";
import { StashResumeDialog } from "@/components/code/stash-resume";
import {
  applyRequestsKey,
  isPendingRequest,
  RequestNotice,
} from "@/components/code/request-notice";
import { ResponsiveWorkspace } from "@/components/workspace/responsive-workspace";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAssistantContext } from "@/lib/assistant/context-registry";
import {
  baseOf,
  liveIsApplied,
  useCodeRepo,
  useCodeResource,
  useCodeResources,
  useLiveResource,
} from "@/lib/code-change";
import { useBaseline } from "@/lib/use-baseline";
import { applyInFlight, modelSaveMode } from "@/lib/code-apply";
import {
  useAdoptDraft,
  deleteStash,
  getStash,
  STASH_PREVIEW,
  stashPreviewKey,
  stashSynced,
  syncStashForPreview,
  useNewFromStash,
  useStash,
} from "@/lib/code-stash";
import { modelApplyText } from "@/lib/model-apply-text";
import { recreatedOf, trackRemoved } from "@/lib/model-recreated";
import { t as draftText } from "@/lib/draft-text";
import { externalChange } from "@/lib/open-file-sync";
import { useDatasets, useSemanticModelCheck, useSystemTimezone } from "@/lib/hooks";
import { useModelNotes, useSemanticPublications } from "@/lib/semantic-model-hooks";
import {
  draftOf,
  isConflict,
  previewKey,
  restoreGate,
  saveModel,
  shouldAdopt,
  stashDiffers,
  trialView,
} from "@/lib/semantic-model-code";
import { columnRows } from "@/lib/view-columns";
import { copyModelItem, describeModelChange, pasteModelItem } from "@/lib/semantic-model-undo";
import { pasteKey, useEditorShortcuts } from "@/lib/editor-shortcuts";
import { useUndoHistory } from "@/lib/use-undo-history";
import { NOUN } from "@/lib/undo-labels";
import { DataFreshnessLine } from "@/components/tasks/data-freshness";
import { UndoControls } from "@/components/undo-controls";
import type {
  CodeApplyItem,
  CodeApplyRecord,
  CodeResourceDocument,
  CollectionTableCandidate,
  SemanticModelDraft,
} from "@/lib/contracts.gen";
import {
  addCubeFromCandidate,
  addCubeFromWarehouse,
  cubes,
  memberColumn,
  draftSource,
  duplicateAsRole,
  findJoin,
  issueTarget,
  keepLineage,
  latestCandidate,
  liveBindings,
  objects,
  removeCube,
  removeView,
  softenUnpublished,
  viewsUsingCube,
  type Selection,
  type WarehouseSource,
} from "@/lib/semantic-model";
import { memberColumns } from "@/lib/semantic-lineage";
import { t as t2 } from "@/lib/model-editor-text";
import { cn } from "@/lib/utils";
import {
  applyNative,
  dumpNative,
  parseNativeText,
  vanishedCubes,
  type NativeFormat,
} from "@/lib/semantic-text";
import { ModelCanvas, type CanvasHandle } from "./model-canvas";
import { EditorToolbar, type EditorMode } from "./editor-toolbar";
import { SourceTree } from "./source-tree";
import { WarehouseTables } from "./warehouse-tables";
import { MissingDatasets } from "./missing-datasets";
import { ModelOutline } from "./model-outline";
import { ModelSettings } from "./model-settings";
import { FieldTree } from "./field-tree";
import { TablePage } from "./table-page";
import { cubeTrialMembers, TableTrial, type TrialMember } from "./table-trial";
import { CubeEditDialog } from "./cube-edit-dialog";
import { JoinInspector } from "./join-inspector";
import { NewViewDialog, ViewEditor, ViewSettingsDialog } from "./view-editor";
import { ViewColumnsPanel } from "./view-columns-panel";
import { ViewRowCoverage } from "./view-row-coverage";
import { useRowCoverage } from "./use-row-coverage";
import { ViewWorkbenchProvider } from "./view-workbench";
import { TrialQuery, type PreviewHost } from "./trial-query";
import { issuesAt, ProblemsBar } from "./issues-badge";
import { ArrowLeft, PanelLeft, PanelRight, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import type { VersionRow } from "@/components/version-switcher";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { SidebarTrigger } from "@/components/ui/sidebar";
import type { PanelImperativeHandle } from "react-resizable-panels";
import { formatInstant } from "@/lib/format";
import { confirmDialog } from "@/lib/confirm";
import { HistoryDialog } from "@/components/code/history-dialog";
import { ElementSettingsButton } from "@/components/spaces/element-settings-button";
import { useSpace } from "@/components/space-provider";

const t = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.modelEditor.${key}`, params);


const NativeEditor = dynamic(() => import("./native-editor").then((m) => m.NativeEditor), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full" />,
});

const shortRevision = (value: string) => (value.length > 12 ? `${value.slice(0, 12)}…` : value);
type Confirm = {
  title: string;
  description: ReactNode;
  action: string;
  destructive?: boolean;
  onConfirm: () => void;
  alt?: { label: string; onClick: () => void };
};
const NO_NATIVE = {};






export function ModelEditor({ id }: { id: string }) {
  useLocale();

  const resource = useCodeResource("model", id || null);
  const repo = useCodeRepo();

  const data = useNewFromStash(
    resource.change.spaceId,
    "model",
    id,
    resource.data,
    repo.canEdit && modelSaveMode(resource.change.apply, id) === "stash",
  );

  const [doc, setDoc] = useState<CodeResourceDocument | null>(null);
  if (data && data !== doc) setDoc(data);

  if (!id || (data === null && !doc))
    return (
      <Alert className="m-4 w-auto">
        <AlertDescription className="flex flex-col items-start gap-2">
          {t("notFound", { code: id })}
          <Button size="sm" variant="outline" asChild>
            <Link href="/data-factory?kind=model">{t("toFactory")}</Link>
          </Button>
        </AlertDescription>
      </Alert>
    );
  if (!doc)
    return resource.error ? (
      <Alert variant="destructive" className="m-4 w-auto">
        <AlertDescription>
          {resource.error.message}
          <Button onClick={() => void resource.refetch()}>
            {translate("host:m_b8784c8dd563")}
          </Button>
        </AlertDescription>
      </Alert>
    ) : (
      <Skeleton className="h-96 w-full" />
    );
  if (repo.isLoading) return <Skeleton className="h-96 w-full" />;
  if (!draftOf(doc))
    return (
      <Alert variant="destructive" className="m-4 w-auto">
        <AlertDescription className="flex flex-col items-start gap-2">
          {t("broken")}
          <FileIssues issues={doc.issues} />
          <div className="flex gap-2">
            <Button size="sm" variant="outline" asChild>
              <Link href="/code">{t("openCode")}</Link>
            </Button>
            <Button size="sm" variant="outline" onClick={() => void resource.refetch()}>
              {translate("host:m_b8784c8dd563")}
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    );
  return <LoadedModelEditor id={id} doc={doc} resource={resource} canEdit={repo.canEdit} />;
}


function FileIssues({ issues }: { issues: CodeResourceDocument["issues"] }) {
  useLocale();

  if (!issues.length) return null;
  const errors = issues.filter((issue) => issue.severity === "error").length;
  return (
    <div className="flex max-h-40 w-full flex-col gap-1 overflow-auto text-xs">
      <p className={errors ? "text-destructive font-medium" : "font-medium"}>
        {t("issuesTitle", { count: issues.length })}
      </p>
      <ul className="flex flex-col gap-1">
        {issues.map((issue, index) => (
          <li key={index} className="flex gap-2">
            <span
              role="img"
              aria-label={translate(`common:codeRepo.severity.${issue.severity}`)}
              className={`mt-1 size-2 shrink-0 rounded-full ${
                issue.severity === "error" ? "bg-destructive" : "bg-warning"
              }`}
            />
            <span className="min-w-0">
              <span className="font-mono">{issue.path}</span>
              <span className="block break-words">{issue.message}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LoadedModelEditor({
  id,
  doc,
  resource,
  canEdit,
}: {
  id: string;
  doc: CodeResourceDocument;
  resource: ReturnType<typeof useCodeResource>;
  canEdit: boolean;
}) {
  const { locale: uiLocale } = useLocale();

  const router = useRouter();
  const { current: workspaceSpace } = useSpace();
  const systemTimezone = useSystemTimezone();
  const { change } = resource;
  const datasets = useDatasets({ allSpaces: true });
  const history = useSemanticPublications(id);
  const notes = useModelNotes(id);
  const [draft, setDraft] = useState<SemanticModelDraft>(() => draftOf(doc)!);

  useAssistantContext({ kind: "semantic_model", id, label: draft.name || id });

  const [base, setBase] = useState(() => baseOf(doc));
  const [baseline, setBaseline] = useState(() => JSON.stringify(draftOf(doc)));
  const [fileIssues, setFileIssues] = useState(doc.issues);
  const [seen, setSeen] = useState(doc);

  const modelSpace = draft.space_id ?? workspaceSpace?.id;
  const candidates = useQuery({
    queryKey: ["collection-binding-candidates", modelSpace ?? null],
    queryFn: () =>
      api.get<CollectionTableCandidate[]>(
        `/dataset-collections/binding-candidates${modelSpace ? `?space_id=${encodeURIComponent(modelSpace)}` : ""}`,
      ),

    enabled: !!modelSpace,
  });
  usePageTabTitle(draft.name || id);

  const codeResources = useCodeResources();
  const drafted = useMemo(() => {

    const live = new Set(
      (candidates.data ?? []).map((c) => c.collection_id.replace(/__[0-9a-f]{8}$/, "")),
    );
    return new Set(
      (codeResources.data ?? [])
        .filter((r) => r.kind === "dataset" && !live.has(r.code))
        .map((r) => r.code),
    );
  }, [codeResources.data, candidates.data]);
  const [selection, setSelection] = useState<Selection>({ kind: "model" });

  const [openCube, setOpenCube] = useState<string | null>(null);
  const [modelSettingsOpen, setModelSettingsOpen] = useState(false);
  const [mode, setMode] = useState<EditorMode>("canvas");
  const [queryVisited, setQueryVisited] = useState(false);
  if (mode === "query" && !queryVisited) setQueryVisited(true);
  const [codeBuffer, setCodeBuffer] = useState<string | null>(null);
  const [codeFormat, setCodeFormat] = useState<NativeFormat>("yaml");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [previewArtifact, setPreviewArtifact] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [newViewOpen, setNewViewOpen] = useState(false);

  const [viewSettingsOpen, setViewSettingsOpen] = useState(false);

  const [editingCube, setEditingCube] = useState<string | null>(null);

  const [locateRequest, setLocateRequest] = useState<string[] | null>(null);
  const clearLocate = useCallback(() => setLocateRequest(null), []);
  const [workspaceView, setWorkspaceView] = useState("canvas");
  const resourcesPanel = useRef<PanelImperativeHandle | null>(null);
  const inspectorPanel = useRef<PanelImperativeHandle | null>(null);

  const [resourcesOpen, setResourcesOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const canvas = useRef<CanvasHandle | null>(null);


  const dumped = useMemo(
    () => (mode === "code" ? dumpNative(draft.native, codeFormat) : ""),
    [mode, draft.native, codeFormat],
  );
  const codeDirty = codeBuffer !== null && codeBuffer !== dumped;
  const codeDirtyRef = useRef(codeDirty);
  useEffect(() => {
    codeDirtyRef.current = codeDirty;
  });


  const liveDocument = useLiveResource(change, "model", id);
  const liveText = useMemo(() => {
    if (mode !== "code" || liveDocument === undefined) return undefined;
    const native = liveDocument ? draftOf(liveDocument)?.native : undefined;
    return native ? dumpNative(native, codeFormat) : null;
  }, [mode, liveDocument, codeFormat]);
  const savedText = useMemo(() => {
    if (mode !== "code") return null;
    try {
      const native = (JSON.parse(baseline) as SemanticModelDraft | null)?.native;
      return native ? dumpNative(native, codeFormat) : null;
    } catch {
      return null;
    }
  }, [mode, baseline, codeFormat]);
  const codeText = codeBuffer ?? dumped;
  const codeDiff = useBaseline({
    live: liveText,
    saved: savedText,
    text: codeText,
    ready: mode === "code",
  });
  const codeParsed = useMemo(
    () => (codeDirty && codeBuffer !== null ? parseNativeText(codeBuffer).value : null),
    [codeDirty, codeBuffer],
  );
  const hasCubes = cubes(draft).length > 0;

  const checkBindings = useMemo(
    () => liveBindings(draft.bindings, candidates.data),
    [draft.bindings, candidates.data],
  );

  const check = useSemanticModelCheck(
    codeParsed ?? draft.native ?? NO_NATIVE,
    checkBindings,
    hasCubes && canEdit && !candidates.isPending,
    draft.space_id,
  );

  const issues = hasCubes
    ? softenUnpublished(check.data?.issues ?? [], draft.bindings, drafted)
    : [];

  const fresh = Object.keys(baseOf(doc)).length === 0;
  const dirty = JSON.stringify(draft) !== baseline || codeDirty;

  const external = externalChange(dirty, base, baseOf(doc));



  const stashing = canEdit && modelSaveMode(change.apply, id) === "stash";

  const stash = useStash(change.spaceId, id, stashing, "model", (stashed) =>
    stashDiffers(stashed, doc),
  );

  const locked = codeDirty || saving || !canEdit || (stashing && !stash.loaded);
  useAdoptDraft({
    spaceId: change.spaceId,
    kind: "model",
    code: id,
    enabled:
      canEdit &&
      !!(change.apply?.modelReady || change.apply?.review) &&
      !!change.apply?.inDraft.has(`model:${id}`) &&
      change.current?.status === "open",
    refresh: change.refresh,
  });
  const client = useQueryClient();
  const askResume = stash.ask;
  const [applyItem, setApplyItem] = useState<CodeApplyItem | null>(null);
  const [applying, setApplying] = useState<CodeApplyRecord | null>(null);

  const [removed, setRemoved] = useState<Set<string>>(() => new Set());
  const previousDraft = useRef(draft);
  useEffect(() => {
    if (previousDraft.current === draft) return;
    const before = previousDraft.current;
    previousDraft.current = draft;
    setRemoved((r) => trackRemoved(r, before, draft));
  }, [draft]);
  useEffect(() => {
    if (!stashing || !stash.writer || askResume || codeDirty) return;
    if (!dirty && !stash.writer.touched) return;
    stash.writer.schedule(draft, base);
  }, [draft, base, stashing, stash.writer, askResume, dirty, codeDirty]);
  const resumeStash = () => {
    const saved = stash.stash;
    if (!saved) return;
    setDraft(saved.definition as unknown as SemanticModelDraft);
    setBase(saved.base);
    setEpoch((n) => n + 1);
    stash.settle();
  };

  const dropStash = async () => {
    await deleteStash(change.spaceId, "model", id);
    stash.writer?.reset();
    stash.settle();
  };

  const submittedRef = useRef<SemanticModelDraft | null>(null);
  const openApply = async () => {
    if (!hasCubes) {
      toast.error(translate("host:m_673f0b4c9d82"));
      return;
    }
    submittedRef.current = draft;
    await stash.writer?.flush();
    setApplyItem({
      kind: "model",
      code: id,
      op: "save",
      definition: draft as unknown as Record<string, unknown>,
      base,
      recreated: recreatedOf(removed, draftOf(doc), draft),
    });
  };

  const discardMine = () => {
    stash.settle();
    setRemoved(new Set());
    void deleteStash(change.spaceId, "model", id)
      .then(() => stash.writer?.reset())
      .finally(reload);
  };
  const doneRef = useRef<string | null>(null);
  const applyDone = (record: CodeApplyRecord) => {

    setApplying(record);

    if (record.state !== "applied" || doneRef.current === record.id) return;
    doneRef.current = record.id;



    setRemoved(new Set());
    const writer = stash.writer;
    const submitted = submittedRef.current;
    void (async () => {
      await writer?.flush();
      const kept = await getStash(change.spaceId, "model", id).catch(() => undefined);
      if (kept === null) writer?.reset();
      await reloaded({ submitted, commit: record.candidate_commit });
    })();
  };



  const [epoch, setEpoch] = useState(0);
  const workspace = useRef<HTMLDivElement>(null);
  const undo = useUndoHistory({
    value: draft,
    apply: (next: SemanticModelDraft) => {
      setDraft(next);

      setSelection((current) =>
        (current.kind === "cube" && !cubes(next).some((c) => c.name === current.name)) ||
        (current.kind === "view" &&
          !objects(next.native?.views).some((v) => v.name === current.name))
          ? { kind: "model" }
          : current,
      );
    },
    describe: describeModelChange,
    resetKey: epoch,
    disabled: locked,
  });

  useEditorShortcuts(workspace, {
    undo: undo.undo,
    redo: undo.redo,
    copy: () => {
      const text = copyModelItem(draft, selection);
      if (text && (selection.kind === "cube" || selection.kind === "view"))
        toast.success(
          translate("host:m_28563520d642", {
            v0: selection.kind === "cube" ? NOUN.table() : NOUN.view(),
            v1: selection.name,
            v2: pasteKey(),
          }),
        );
      return text;
    },
    paste: (text) => {
      const pasted = pasteModelItem(draft, text);
      if (!pasted || locked) return !!pasted;

      const before = draftSource(draft);
      const after = draftSource(pasted.draft);
      if (before.kind !== "empty" && JSON.stringify(before) !== JSON.stringify(after)) {
        toast.error(translate("host:m_f4720bfae586"));
        return true;
      }
      edit(pasted.draft);
      select(pasted.selection);
      if (pasted.selection.kind === "cube" || pasted.selection.kind === "view")
        toast.success(
          translate("host:m_ac7d35bfbfea", {
            v0: pasted.selection.kind === "cube" ? NOUN.table() : NOUN.view(),
            v1: pasted.selection.name,
          }),
        );
      return true;
    },
  });

  const adopt = (next: CodeResourceDocument) => {
    const incoming = draftOf(next);
    setBase(baseOf(next));
    setFileIssues(next.issues);
    if (incoming) {
      setDraft(incoming);
      setBaseline(JSON.stringify(incoming));
    }
  };

  if (doc !== seen) {
    setSeen(doc);
    if (draftOf(doc) && shouldAdopt(base, baseOf(doc), dirty || saving)) {
      adopt(doc);
      setEpoch((n) => n + 1);
      setCodeBuffer(null);
      setError("");
      setConflict(false);
    }
  }


  const unsaved = codeDirty || (dirty && !(stashing && stash.status.kind === "saved"));
  const guardLeave = useUnsavedGuard(unsaved);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const skip =
        'input,textarea,select,[contenteditable="true"],[role="dialog"],[role="alertdialog"],[role="menu"]';



      const modal = document.querySelector('[role="dialog"],[role="alertdialog"]');
      if (e.key === "Escape" && !modal && !(e.target as Element).closest?.(skip)) {
        setSelection({ kind: "model" });
        setOpenCube(null);
        canvas.current?.highlight(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const edit = (next: SemanticModelDraft) => {
    if (saving || !canEdit) return;

    setDraft(keepLineage(draft, next));
  };
  const [historyOpen, setHistoryOpen] = useState(false);

  const restoreVersion = async (document: CodeResourceDocument) => {
    const old = draftOf(document);
    if (!old) {
      toast.error(translate("host:m_388fac26b6cc"));
      return;
    }
    const gate = restoreGate({ saving, codeDirty, dirty });
    if (gate === "busy") {
      toast.info(translate("host:m_6123a8eab67c"));
      return;
    }
    if (gate === "code") {
      toast.info(translate("host:m_d1b15f0ceeda"));
      return;
    }
    if (
      gate === "confirm" &&
      !(await confirmDialog({
        title: translate("host:m_e800342ec8ae"),
        description: translate("host:m_2a2b575f393a"),
        confirmLabel: translate("host:m_e0534b8a4e46"),
      }))
    )
      return;
    edit(old);
    toast.success(translate("host:m_a45f6e3ed3d2"));
  };

  const reveal = () => {
    inspectorPanel.current?.expand();
    setWorkspaceView("inspector");
  };
  const select = (next: Selection) => {
    setSelection(next);
    canvas.current?.highlight(null);

    if (next.kind === "join" || next.kind === "view") reveal();
  };

  const openTable = (name: string) => {
    setSelection({ kind: "cube", name });
    setOpenCube(name);
    canvas.current?.highlight(null);
    setWorkspaceView("canvas");
  };
  const backToGraph = useCallback(() => {
    setOpenCube(null);
    setSelection({ kind: "model" });
  }, []);
  const locate = (path: string[]) => {
    const target = issueTarget(path);
    setSelection(target);

    setOpenCube(target.kind === "cube" ? target.name : null);
    if (target.kind === "model") setModelSettingsOpen(true);
    else if (target.kind !== "cube") reveal();
    if (target.kind === "cube") canvas.current?.focus([target.name]);
    if (target.kind === "join") canvas.current?.focus([target.source, target.target]);
    if (target.kind === "cube" && path[2] === "binding") setEditingCube(target.name);
    if (target.kind === "cube" && (path[2] === "dimensions" || path[2] === "measures") && path[3])
      setLocateRequest(path);
  };

  const current: Selection =
    (selection.kind === "cube" && !cubes(draft).some((c) => c.name === selection.name)) ||
    (selection.kind === "join" && !findJoin(draft, selection.source, selection.target)) ||
    (selection.kind === "view" &&
      !objects(draft.native?.views).some((v) => v.name === selection.name))
      ? { kind: "model" }
      : selection;


  const sourceOf = useCallback(
    (cube: string) => {
      const binding = draft.bindings?.[cube];

      if (binding?.registration_id && binding.table)
        return {
          dataset: {
            id: binding.table,
            name: binding.table,
            primary_key: binding.primary_key ?? [],
            columns: binding.columns ?? [],
          },
          label: binding.schema_name ? `${binding.schema_name}.${binding.table}` : binding.table,
        };
      const prepared = latestCandidate(candidates.data ?? [], binding);
      const legacy = binding?.dataset_id
        ? datasets.data?.find((d) => d.id === binding.dataset_id)
        : undefined;
      return {
        dataset: prepared?.dataset ?? legacy,
        label: prepared
          ? `${prepared.collection_name} / ${prepared.name} · r${prepared.definition_revision}`
          : (legacy?.name ?? binding?.dataset_id ?? translate("host:m_df4189736ad6")),
      };
    },
    [draft.bindings, candidates.data, datasets.data],
  );
  const datasetOf = (cube: string) => sourceOf(cube).dataset;
  const sourceLabel = useCallback((cube: string) => sourceOf(cube).label, [sourceOf]);

  function addTable(candidate: CollectionTableCandidate) {
    if (!candidate.available) return;

    if (draftSource(draft).kind === "warehouse")
      return void toast.error(translate("host:m_f4720bfae586"));
    const next = addCubeFromCandidate(draft, candidate, canvas.current?.centre());
    const mounted = next.collections ?? [];

    edit(
      mounted.includes(candidate.collection_id)
        ? next
        : { ...next, collections: [...mounted, candidate.collection_id] },
    );
    select({ kind: "cube", name: String(cubes(next).at(-1)?.name) });
  }
  function addWarehouseTable(source: WarehouseSource) {
    const existing = draftSource(draft);
    if (
      existing.kind === "local" ||
      (existing.kind === "warehouse" && existing.registration_id !== source.registration_id)
    )
      return void toast.error(translate("host:m_f4720bfae586"));
    const next = addCubeFromWarehouse(draft, source, canvas.current?.centre());
    edit(next);
    select({ kind: "cube", name: String(cubes(next).at(-1)?.name) });
  }
  function duplicate(name: string) {
    const copy = duplicateAsRole(draft, name);
    if (!copy) return void toast.error(translate("host:m_ced8b2bb54be"));
    edit(copy.draft);
    select({ kind: "cube", name: copy.name });
  }
  function requestRemove(name: string) {
    const used = viewsUsingCube(draft, name);
    setConfirm({
      title: translate("host:m_e73c39963753", { v0: name }),
      description: used.length
        ? translate("host:m_b1aacd064690", { v0: used.join("、") })
        : translate("host:m_62596e6d0eca"),
      action: translate("host:m_6135d4159e89"),
      destructive: true,
      onConfirm: () => edit(removeCube(draft, name)),
    });
  }
  function requestRemoveView(name: string) {
    setConfirm({
      title: t2.removeViewTitle(name),
      description: t2.removeViewBody(),
      action: translate("host:m_2f9daa828907"),
      destructive: true,
      onConfirm: () => {
        edit(removeView(draft, name));
        if (current.kind === "view" && current.name === name) setSelection({ kind: "model" });
      },
    });
  }
  function selfConnect(name: string) {
    setConfirm({
      title: translate("host:m_1f03dcb15dde"),
      description: translate("host:m_6b6be5228c64"),
      action: translate("host:m_63a7dbc1f652"),
      onConfirm: () => duplicate(name),
    });
  }

  function applyCode(then?: () => void) {
    if (codeBuffer === null) return then?.();
    const parsed = parseNativeText(codeBuffer);
    if (parsed.error)
      return setError(
        translate("host:m_fbc4e0724d33", { v0: parsed.error.line, v1: parsed.error.message }),
      );
    const commit = () => {
      const applied = applyNative(draft, parsed.value);
      if (applied.draft === null) return setError(applied.error);
      edit(applied.draft);
      setCodeBuffer(null);
      setError("");
      then?.();
    };
    const gone = vanishedCubes(draft, parsed.value);
    if (!gone.length) return commit();
    setConfirm({
      title: translate("host:m_b577d7dff986"),
      description: translate("host:m_f76bc6560d5d", { v0: gone.join("、") }),
      action: translate("host:m_669cadf6208f"),
      destructive: true,
      onConfirm: commit,
    });
  }
  function changeFormat(format: NativeFormat) {
    if (codeDirty && codeBuffer !== null) {
      const parsed = parseNativeText(codeBuffer);
      if (parsed.error) return;
      setCodeBuffer(dumpNative(parsed.value, format));
    } else setCodeBuffer(null);
    setCodeFormat(format);
  }
  function changeMode(next: EditorMode) {
    if (next === "code") return setMode("code");

    const toCanvas = () => {
      setCodeBuffer(null);
      setMode(next);
    };
    if (!codeDirty) return toCanvas();
    setConfirm({
      title: translate("host:m_1d32464d686b"),
      description: translate("host:m_2a7776354171"),
      action: translate("host:m_63c73c4730f4"),
      onConfirm: () => applyCode(toCanvas),
      alt: { label: translate("host:m_e7f51b070eff"), onClick: toCanvas },
    });
  }


  async function save(): Promise<{ change: string; key: string } | null> {
    if (!canEdit || saving) return null;
    setSaving(true);
    setError("");
    setConflict(false);
    try {
      if (codeDirty) throw new Error(translate("host:m_18a7be6267b5"));
      const autoTitle = translate("common:codeRepo.change.autoTitle", { name: draft.name || id });
      const title = change.current?.title ?? autoTitle;
      const changeId = await change.ensure(autoTitle);
      const saved = await saveModel(change.spaceId, changeId, draft, base);
      adopt(saved);
      void change.refresh();
      toast.success(translate("common:codeRepo.change.saved", { title }));
      return { change: changeId, key: previewKey(changeId, baseOf(saved)) };
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setConflict(isConflict(e));
      return null;
    } finally {
      setSaving(false);
    }
  }





  const reloaded = async (applied?: {
    submitted: SemanticModelDraft | null;
    commit?: string | null;
  }) => {
    const { data, isError } = await resource.refetch();
    const incoming = data && draftOf(data);

    if (!data || !incoming || (applied && isError)) return;
    setSeen(data);
    if (applied && !(await liveIsApplied(change.spaceId, "model", id, applied.commit, data)))
      return;
    if (applied) {
      const submitted = applied.submitted && JSON.stringify(applied.submitted);
      setBase(baseOf(data));
      setFileIssues(data.issues);
      setBaseline(JSON.stringify(incoming));
      setDraft((current) => (JSON.stringify(current) === submitted ? incoming : current));
    } else adopt(data);
    setEpoch((n) => n + 1);

    if (!(applied && codeDirtyRef.current)) setCodeBuffer(null);
    setError("");
    setConflict(false);
  };
  const reload = () => void reloaded();





  const refreshLatest = async (): Promise<boolean> => {
    if (
      (dirty || askResume) &&
      !(await confirmDialog({
        title: t("reloadTitle"),
        description: t("reloadBody"),
        confirmLabel: t("reload"),
      }))
    )
      return false;
    if (stashing && (dirty || stash.stash)) {
      await deleteStash(change.spaceId, "model", id).catch(() => undefined);
      stash.writer?.reset();
      stash.settle();
    }
    await reloaded();
    return true;
  };

  const draftPreview: PreviewHost = {
    canPreview: canEdit || !!change.current,
    dirty,
    refresh: refreshLatest,
    key: previewKey(change.current?.id ?? "", base),
    prepare: async () =>
      !canEdit || (!dirty && change.current)
        ? change.current
          ? { change: change.current.id, key: previewKey(change.current.id, base) }
          : null
        : save(),
  };


  const stashPreview: PreviewHost = {
    canPreview: true,
    dirty: !stashSynced(stash.status),
    refresh: refreshLatest,
    key: stashPreviewKey(stash.status),
    prepare: async () => {
      if (askResume) return null;


      if (stash.writer && !codeDirty)
        await syncStashForPreview(stash.writer, draft, base, !dirty, () =>
          getStash(change.spaceId, "model", id),
        );
      await stash.writer?.flush();
      const status = stash.writer?.status ?? stash.status;
      if (!stashSynced(status)) {
        setError(
          status.kind === "conflict"
            ? modelApplyText.conflict()
            : modelApplyText.offline(status.kind === "offline" ? status.message : ""),
        );
        return null;
      }
      return { change: STASH_PREVIEW, key: stashPreviewKey(status) };
    },
  };
  const preview = stashing ? stashPreview : draftPreview;

  const rowCoverage = useRowCoverage({ spaceId: modelSpace ?? "", code: id, host: preview });
  const goBack = () => router.push("/data-factory?kind=model");

  const leftToggle = (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={translate("host:m_e92e07c610c0")}
      aria-expanded={resourcesOpen}
      title={translate("host:m_e92e07c610c0")}
      onClick={() => togglePanel(resourcesPanel.current, setResourcesOpen)}
    >
      <PanelLeft />
    </Button>
  );


  const togglePanel = (panel: PanelImperativeHandle | null, setOpen: (open: boolean) => void) => {
    if (!panel) return;
    const opening = panel.isCollapsed();
    if (opening) panel.expand();
    else panel.collapse();
    setOpen(opening);
  };


  const publication = history.data?.[0];
  const versionRows: VersionRow[] = (history.data ?? []).map((p) => ({
    id: p.artifact_id,
    label: translate("host:m_ab862691a052", { v0: shortRevision(p.semantic_revision) }),
    time: formatInstant(p.published_at),
    isCurrent: p.artifact_id === publication?.artifact_id,
  }));
  const previewPublication = history.data?.find((p) => p.artifact_id === previewArtifact);

  const tableOpen = mode === "canvas" && current.kind === "cube" && openCube === current.name;
  const viewOpen = mode === "canvas" && current.kind === "view";

  const fieldTree = (
    <FieldTree
      draft={draft}
      active={current.kind === "cube" ? current.name : null}
      onOpen={openTable}
      onPick={(cube, section, member) => {
        if (openCube !== null && mode === "canvas") {
          openTable(cube);
          setLocateRequest(["cubes", cube, section, member]);
          return;
        }
        setSelection({ kind: "cube", name: cube });
        const used = memberColumns(draft, cube, member);
        canvas.current?.highlight(used.length ? used : [{ cube, columns: [] }]);
      }}
    />
  );
  const inspector =
    current.kind === "join" ? (
      <div className="flex flex-col gap-2">
        <Button
          variant="ghost"
          size="xs"
          className="self-start"
          onClick={() => select({ kind: "model" })}
        >
          <ArrowLeft /> {t2.backToFields()}
        </Button>
        <JoinInspector
          key={`join:${current.source}>${current.target}`}
          draft={draft}
          source={current.source}
          target={current.target}
          datasetOf={datasetOf}
          issues={issuesAt(issues, ["cubes", current.source, "joins", current.target])}
          disabled={locked}
          onChange={edit}
          onSelect={select}
        />
      </div>
    ) : current.kind === "view" ? (
      <ViewEditor key={`view:${current.name}`} onOpenSettings={() => setViewSettingsOpen(true)} />
    ) : (
      fieldTree
    );

  const viewTrial = (() => {
    if (current.kind !== "view") return null;
    const view = objects(draft.native?.views).find((v) => v.name === current.name);
    if (!view) return null;
    const rows = columnRows(draft, view);
    const sourceOf = (row: (typeof rows)[number]) =>
      (["dimensions", "measures"] as const)
        .flatMap((key) => objects(cubes(draft).find((c) => c.name === row.cube)?.[key]))
        .find((m) => m.name === row.member);

    const of = (kind: string): TrialMember[] =>
      rows
        .filter((row) => row.kind === kind && sourceOf(row)?.public !== false)
        .map((row) => ({
          name: row.exposed,
          label: row.title || row.exposed,
          percent: sourceOf(row)?.format === "percent",
        }));
    return { dimensions: of("dimension"), measures: of("measure") };
  })();
  const tablePage =
    current.kind === "cube" && tableOpen ? (
      <TablePage
        key={`cube:${current.name}`}
        draft={draft}
        name={current.name}
        sourceLabel={sourceLabel(current.name)}
        dataset={datasetOf(current.name)}
        issues={issuesAt(issues, ["cubes", current.name])}
        disabled={locked}
        onChange={edit}
        onSelect={select}
        onDuplicateAsRole={duplicate}
        locateRequest={locateRequest}
        onLocated={clearLocate}
        onSettings={() => setEditingCube(current.name)}
        trial={
          modelSpace ? (
            <TableTrial
              id={id}
              spaceId={modelSpace}
              view={trialView(current.name)}
              cube={current.name}
              {...cubeTrialMembers(draft, current.name)}
              host={preview}
            />
          ) : null
        }
      />
    ) : null;

  return (
    <>
      <ResponsiveWorkspace
        ref={workspace}
        className="semantic-model-workspace h-full min-h-0 overflow-hidden"
        view={workspaceView}
        onViewChange={setWorkspaceView}
      >
        <header className="model-global-header bg-background flex h-10 shrink-0 items-center gap-2 border-b px-2">
          <SidebarTrigger className="size-8" />
          <PageTabs className="mx-1" />
          <div className="flex shrink-0 items-center gap-1">
            <AssistantDockButton />
            <JobQueueButton />
            <DownloadCenterButton />
            <InboxButton />
          </div>
        </header>
        <EditorToolbar
          name={draft.name}

          dirty={unsaved}
          live={draftSource(draft).kind === "warehouse"}
          publishedLabel={publication ? shortRevision(publication.semantic_revision) : null}
          versionRows={versionRows}
          onPreviewVersion={setPreviewArtifact}
          onOpenHistory={() => setHistoryOpen(true)}

          settings={
            publication ? (
              <ElementSettingsButton kind="model" id={id} name={draft.name || id} compact />
            ) : undefined
          }
          issues={issues}
          checking={check.isFetching}
          checkError={check.error?.message}
          onLocate={locate}
          repair={{ code: id, label: draft.name || id, canEdit }}
          mode={mode}
          onModeChange={changeMode}
          saving={saving}
          canSave={
            canEdit &&
            !saving &&
            !codeDirty &&
            !!draft.name &&
            (!stashing ||
              ((dirty || fresh) && !askResume && !(applying && applyInFlight(applying))))
          }
          saveLabel={
            stashing
              ? change.apply.review
                ? modelApplyText.submitRequest()
                : modelApplyText.applyLabel()
              : undefined
          }
          canArrange={mode === "canvas" && hasCubes && !locked}
          onBack={() => guardLeave(goBack)}
          onEditModel={() => {
            setSelection({ kind: "model" });
            reveal();
          }}
          onSave={() => void (stashing ? openApply() : save())}
          history={
            <>

              <DataFreshnessLine kind="model" id={id} />
              <UndoControls api={undo} />
            </>
          }
          draftSlot={
            stashing ? (
              <>
                <RequestNotice
                  spaceId={change.spaceId}
                  kind="model"
                  code={id}
                  since={stash.status.kind === "saved" ? stash.status.at : null}
                />
                <StashBar
                  spaceId={change.spaceId}
                  status={stash.status}
                  applying={applying}
                  onApplyDone={applyDone}
                  onUseTheirs={() => {
                    if (stash.status.kind !== "conflict" || !stash.status.theirs) return;
                    const theirs = stash.status.theirs;
                    setDraft(theirs.definition as unknown as SemanticModelDraft);
                    setBase(theirs.base);
                    setEpoch((n) => n + 1);
                    stash.writer?.adopt(theirs);
                  }}
                  onKeepMine={() => void stash.writer?.overwrite(draft, base)}
                />
              </>
            ) : (
              <DraftBar resource={{ kind: "model", code: id }} />
            )
          }
          onArrange={() => canvas.current?.arrange()}
        />

        <CopyBanner spaceId={change.spaceId} kind="model" code={id} />
        {askResume && stash.stash && (
          <StashResumeDialog
            updatedAt={stash.stash.updated_at}
            onKeep={resumeStash}
            onDrop={dropStash}
          />
        )}
        {applyItem && (
          <ApplyDialog
            spaceId={change.spaceId}
            name={draft.name || id}
            item={applyItem}
            request={change.apply.review}
            onDiscardMine={discardMine}
            onClose={() => setApplyItem(null)}
            onQueued={(record) => {
              setApplyItem(null);
              void client.invalidateQueries({ queryKey: applyRequestsKey(change.spaceId) });
              if (isPendingRequest(record)) return void toast.success(modelApplyText.submitted());
              setApplying(record);
              toast.success(modelApplyText.queued());
            }}
          />
        )}
        {fileIssues.length > 0 && (
          <Alert
            variant={fileIssues.some((i) => i.severity === "error") ? "destructive" : "default"}
          >
            <AlertDescription>
              <FileIssues issues={fileIssues} />
            </AlertDescription>
          </Alert>
        )}
        {external && !conflict ? (
          <Alert data-slot="external-changed">
            <AlertDescription className="flex flex-wrap items-center gap-2">
              <span>{draftText.externalChanged()}</span>
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  setConfirm({
                    title: t("reloadTitle"),
                    description: t("reloadBody"),
                    action: t("reload"),
                    destructive: true,
                    onConfirm: reload,
                  })
                }
              >
                {draftText.reloadLatest()}
              </Button>
              <span className="text-muted-foreground text-xs">{draftText.reloadLatestHint()}</span>
            </AlertDescription>
          </Alert>
        ) : null}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>
              {error}
              {conflict && (
                <>
                  <p>{t("conflict")}</p>
                  <Button
                    variant="outline"
                    onClick={() =>
                      setConfirm({
                        title: t("reloadTitle"),
                        description: t("reloadBody"),
                        action: t("reload"),
                        destructive: true,
                        onConfirm: reload,
                      })
                    }
                  >
                    {t("reload")}
                  </Button>
                </>
              )}
            </AlertDescription>
          </Alert>
        )}
        <ViewWorkbenchProvider
          columnType={(cube, sql) =>
            datasetOf(cube)?.columns.find((c) => c.column === memberColumn(sql))?.type
          }
          draft={draft}
          name={current.kind === "view" ? current.name : null}
          disabled={locked}
          onChange={edit}
          onSelect={select}
        >
          <ResizablePanelGroup
            orientation="horizontal"
            className="workspace-body workspace-resizable min-h-0 flex-1"
          >
            <ResizablePanel
              id="resources"
              panelRef={resourcesPanel}
              defaultSize={260}
              minSize={210}
              maxSize={380}
              collapsible
              collapsedSize={0}
              onResize={(size) => setResourcesOpen(size.inPixels > 0)}
            >
              <aside
                data-slot="workspace-panel"
                data-panel-kind="resources"
                data-workspace-panel="resources"
                className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto border-r p-3"
              >
                <MissingDatasets draft={draft} candidates={candidates.data} drafted={drafted} />
                <SourceTree
                  draft={draft}
                  candidates={candidates.data}
                  loading={candidates.isLoading}
                  error={candidates.error?.message}
                  disabled={locked}
                  onAdd={addTable}
                  onCollectionsChange={(collections) => edit({ ...draft, collections })}
                />

                <WarehouseTables
                  spaceId={modelSpace}
                  disabled={locked}
                  taken={new Set(cubes(draft).map((c) => String(c.name)))}
                  onAdd={addWarehouseTable}
                />
                <ModelOutline
                  draft={draft}
                  issues={issues}
                  selection={current}
                  disabled={locked}
                  onSelect={(next) => (next.kind === "cube" ? openTable(next.name) : select(next))}
                  onNewView={() => setNewViewOpen(true)}
                  sourceLabel={sourceLabel}
                  onEdit={setEditingCube}
                  onDuplicate={duplicate}
                  onRemove={requestRemove}
                  onRemoveView={requestRemoveView}
                  onEditView={(name) => {
                    select({ kind: "view", name });
                    setViewSettingsOpen(true);
                  }}
                />
              </aside>
            </ResizablePanel>
            <ResizableHandle withHandle />
            <ResizablePanel id="main" minSize={320}>
              <main
                data-workspace-panel="canvas"
                className="relative flex h-full min-h-0 min-w-0 flex-col"
              >




                {mode !== "query" ? (
                  <div className="flex h-9 shrink-0 items-center gap-1 border-b px-1.5">
                    <span className="hidden xl:inline-flex">{leftToggle}</span>

                    {mode === "canvas" ? (
                      <nav
                        className="flex min-w-0 items-center gap-1 text-xs"
                        data-slot="model-crumbs"
                      >
                        <Button
                          variant="ghost"
                          size="xs"
                          className={cn(!tableOpen && !viewOpen && "font-medium")}
                          onClick={backToGraph}
                        >
                          {t2.relationGraph()}
                        </Button>
                        {tableOpen || viewOpen ? (
                          <>
                            <span className="text-muted-foreground">/</span>
                            <span className="truncate px-1 font-medium">
                              {String(
                                (current.kind === "cube"
                                  ? cubes(draft).find((c) => c.name === current.name)?.title
                                  : null) || ("name" in current ? current.name : ""),
                              )}
                            </span>
                          </>
                        ) : hasCubes ? (
                          <span className="text-muted-foreground hidden truncate lg:inline">
                            {t2.openTableHint()}
                          </span>
                        ) : null}
                      </nav>
                    ) : null}
                    <Button
                      variant="ghost"
                      size="xs"
                      className="ml-auto shrink-0"
                      onClick={() => setModelSettingsOpen(true)}
                    >
                      <Settings2 /> {t2.modelSettings()}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="hidden xl:inline-flex"
                      aria-label={translate("host:m_ef709c74ce38")}
                      aria-expanded={inspectorOpen}
                      title={translate("host:m_ef709c74ce38")}
                      onClick={() => togglePanel(inspectorPanel.current, setInspectorOpen)}
                    >
                      <PanelRight />
                    </Button>
                  </div>
                ) : null}
                <div className="relative min-h-0 flex-1">
                  {mode === "canvas" ? (

                    <div
                      className={cn(
                        "absolute inset-0",
                        (tableOpen || viewOpen) && "pointer-events-none invisible",
                      )}
                    >
                      <ModelCanvas
                        ref={canvas}
                        draft={draft}
                        modelId={id}
                        canAddNote={canEdit && notes.isSuccess}
                        sourceOf={sourceOf}
                        issues={issues}
                        selection={current}
                        disabled={locked}
                        onChange={edit}
                        onSelect={select}
                        onSelfConnect={selfConnect}
                        onRequestRemove={requestRemove}
                        onDuplicateAsRole={duplicate}
                        onEditCube={setEditingCube}
                        onOpenCube={openTable}
                      />
                    </div>
                  ) : mode === "code" ? (
                    <NativeEditor
                      text={codeText}
                      format={codeFormat}
                      diff={liveText === undefined ? null : codeDiff}
                      dirty={codeDirty}
                      disabled={saving || !canEdit}
                      issues={issues}

                      onTextChange={(text) => setCodeBuffer(text === dumped ? null : text)}
                      onFormatChange={changeFormat}
                      onApply={() => applyCode()}
                      onDiscard={() => setCodeBuffer(null)}
                    />
                  ) : null}
                  {tablePage ? (
                    <div className="bg-background absolute inset-0">{tablePage}</div>
                  ) : viewOpen ? (
                    <div className="bg-background absolute inset-0 flex flex-col overflow-y-auto">

                      {modelSpace ? (
                        <ViewRowCoverage
                          view={current.name}
                          draft={draft}
                          canPreview={preview.canPreview}
                          coverage={rowCoverage}
                          onOpenSettings={() => setModelSettingsOpen(true)}
                        />
                      ) : null}
                      {modelSpace &&
                      viewTrial &&
                      viewTrial.dimensions.length + viewTrial.measures.length > 0 ? (
                        <TableTrial
                          key={current.name}
                          id={id}
                          spaceId={modelSpace}
                          view={current.name}
                          {...viewTrial}
                          host={preview}
                        />
                      ) : null}
                      <div className="mx-auto min-h-0 w-full max-w-3xl flex-1">
                        <ViewColumnsPanel />
                      </div>
                    </div>
                  ) : null}

                  {queryVisited ? (
                    <div className={mode === "query" ? "h-full" : "hidden"}>
                      <TrialQuery
                        id={id}
                        leading={<span className="hidden xl:inline-flex">{leftToggle}</span>}
                        active={mode === "query"}
                        host={preview}
                        draft={draft}
                        sourceLabel={sourceLabel}
                      />
                    </div>
                  ) : null}
                </div>
              </main>
            </ResizablePanel>

            {mode !== "query" ? <ResizableHandle withHandle /> : null}
            {mode !== "query" ? (
              <ResizablePanel
                id="inspector"
                panelRef={inspectorPanel}
                defaultSize={360}
                minSize={300}
                maxSize={560}
                collapsible
                collapsedSize={0}
                onResize={(size) => setInspectorOpen(size.inPixels > 0)}
              >
                <aside
                  data-slot="workspace-panel"
                  data-panel-kind="inspector"
                  data-workspace-panel="inspector"
                  className="h-full min-h-0 overflow-y-auto border-l p-3"
                >
                  {inspector}
                </aside>
              </ResizablePanel>
            ) : null}
          </ResizablePanelGroup>
          <ViewSettingsDialog
            open={viewSettingsOpen && current.kind === "view"}
            onOpenChange={setViewSettingsOpen}
            onRemove={() => current.kind === "view" && requestRemoveView(current.name)}
          />
        </ViewWorkbenchProvider>
        <ProblemsBar
          issues={issues}
          checking={check.isFetching}
          error={check.error?.message}
          onLocate={locate}
        />
      </ResponsiveWorkspace>
      <NewViewDialog
        draft={draft}
        open={newViewOpen}
        onOpenChange={setNewViewOpen}
        onCreate={(next, viewName) => {
          edit(next);
          select({ kind: "view", name: viewName });
        }}
      />
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} />
      <Dialog open={modelSettingsOpen} onOpenChange={setModelSettingsOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t2.modelSettings()}</DialogTitle>
          </DialogHeader>
          <ModelSettings
            draft={draft}
            code={id}
            spaceId={modelSpace}
            published={!!publication}
            publishedTimezone={publication?.timezone ?? null}
            systemTimezone={systemTimezone.data?.timezone}
            issues={issues.filter((issue) => !issue.path.length)}
            disabled={locked}
            onChange={edit}
            onSelect={(next) => {
              setModelSettingsOpen(false);
              select(next);
            }}
          />
        </DialogContent>
      </Dialog>
      <CubeEditDialog
        draft={draft}
        spaceId={modelSpace}
        name={editingCube}
        dataset={editingCube ? datasetOf(editingCube) : undefined}
        candidates={candidates.data ?? []}
        disabled={locked}
        onClose={() => setEditingCube(null)}
        onRemove={(name) => {
          setEditingCube(null);
          requestRemove(name);
        }}
        onChange={edit}
        onRenamed={(to) => {
          setEditingCube(to);
          setOpenCube((open) => (open === null ? null : to));
          select({ kind: "cube", name: to });
        }}
      />
      {historyOpen && (
        <HistoryDialog
          resource={{ kind: "model", code: id, name: draft.name || id }}
          onClose={() => setHistoryOpen(false)}
          onRestore={canEdit ? (document) => void restoreVersion(document) : undefined}
        />
      )}
      <Dialog open={previewArtifact !== null} onOpenChange={(v) => !v && setPreviewArtifact(null)}>
        <DialogContent>
          {previewPublication && (
            <>
              <DialogHeader>
                <DialogTitle className="break-all">
                  {" "}
                  {translate("host:m_0dcd014156b8")} {previewPublication.semantic_revision}
                </DialogTitle>
                <DialogDescription>
                  {formatInstant(previewPublication.published_at)}{" "}
                  {translate("host:m_644bc8684d0b")} {previewPublication.timezone}
                </DialogDescription>
              </DialogHeader>
              <div className="max-h-72 space-y-1 overflow-y-auto text-sm">
                {Object.entries(previewPublication.snapshots).length === 0 ? (
                  <p className="text-muted-foreground">{translate("host:m_864c97c2c626")}</p>
                ) : (
                  Object.entries(previewPublication.snapshots).map(([name, b]) => (
                    <div key={name} className="flex items-center justify-between gap-2">
                      <span className="truncate">{name}</span>
                      <span className="text-muted-foreground shrink-0 text-xs">
                        {b.dataset_id} / {b.version}
                      </span>
                    </div>
                  ))
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setPreviewArtifact(null)}>
                  {" "}
                  {translate("host:m_3fd47edce45b")}{" "}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}


function ConfirmDialog({ confirm, onClose }: { confirm: Confirm | null; onClose: () => void }) {
  const { locale: uiLocale } = useLocale();

  const run = (fn: () => void) => {
    onClose();
    fn();
  };
  return (
    <AlertDialog open={!!confirm} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        {confirm && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {localizedRecordField(confirm, "title", uiLocale)}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {localizedRecordField(confirm, "description", uiLocale)}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{translate("host:m_2cd0f3be8738")}</AlertDialogCancel>
              {confirm.alt && (
                <Button variant="outline" onClick={() => run(confirm.alt!.onClick)}>
                  {localizedRecordField(confirm.alt, "label", uiLocale)}
                </Button>
              )}
              <Button
                variant={confirm.destructive ? "destructive" : "default"}
                onClick={() => run(confirm.onConfirm)}
              >
                {confirm.action}
              </Button>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
