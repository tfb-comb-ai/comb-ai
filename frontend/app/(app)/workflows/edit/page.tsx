"use client";
import { StashResumeDialog } from "@/components/code/stash-resume";
import { localizedRecordField } from "@/i18n/record-text";
import { WorkflowBackLink } from "@/components/flow/workflow-back-link";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { ElementSettingsButton } from "@/components/spaces/element-settings-button";
import { HistoryDialog } from "@/components/workspace/history-dialog";
import { DraftBar } from "@/components/code/draft-bar";
import { useUnsavedGuard } from "@/components/use-unsaved-guard";
import { useTabState } from "@/lib/tab-state";
import { useAppearance } from "@/components/appearance/provider";
import { ConnectionDialog } from "@/components/workspace/connection-dialog";
import { ResponsiveWorkspace } from "@/components/workspace/responsive-workspace";
import { DownloadCenterButton } from "@/components/download-center-button";
import { InboxButton } from "@/components/inbox-button";
import { JobQueueButton } from "@/components/job-queue-button";
import { AssistantDockButton } from "@/components/assistant/assistant-dock";
import { codeOfInstance } from "@/lib/assistant/context-label";
import { useAssistantContext } from "@/lib/assistant/context-registry";
import { PageTabs } from "@/components/page-tabs";
import { usePageTabTitle, usePageTabs } from "@/components/page-tabs-provider";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  addEdge,
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  applyEdgeChanges,
  applyNodeChanges,
  type EdgeChange,
  type NodeChange,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  ArrowLeft,
  CircleAlert,
  CircleHelp,
  GitBranch,
  Pencil,
  Play,
  Save,
  Square,
  SquareChevronRight,
  Zap,
} from "lucide-react";
import { Plus } from "@/components/icons/animated";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { DebugDock } from "@/components/flow/debug-dock";
import { ErrorPanel, type NodeRetry } from "@/components/flow/error-panel";
import {
  FlowNode,
  FlowNodeActionsProvider,
  type FlowNodeActions,
  type FlowNodeData,
  type RunStatus,
} from "@/components/flow/flow-node";
import { FlowEdge } from "@/components/flow/flow-edge";
import { HistoryDock, type HistoryPick } from "@/components/flow/history-dock";
import { NodeHelp } from "@/components/flow/node-help";
import { NodeRenameDialog } from "@/components/flow/node-rename-dialog";
import { Inspector } from "@/components/flow/inspector";
import { OutlinePanel } from "@/components/flow/outline-panel";
import { VariablesPanel } from "@/components/flow/variables-panel";
import { Rail, type RailKey } from "@/components/flow/rail";
import { ResizeHandle } from "@/components/flow/resize-handle";
import { SettingsPanel, type WorkflowSettings } from "@/components/flow/settings-panel";
import { TriggerPanel } from "@/components/flow/trigger-panel";
import { VersionHistory } from "@/components/flow/version-history";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Emphasis } from "@/components/flow/emphasis";
import { NodeHeaderSlotProvider } from "@/components/flow/node-header-slot";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Spinner } from "@/components/ui/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { UndoControls } from "@/components/undo-controls";
import { pasteKey, useEditorShortcuts } from "@/lib/editor-shortcuts";
import { describeFlowChange, nodeFromClip, type NodeClip } from "@/lib/flow-undo";
import { NOUN } from "@/lib/undo-labels";
import { useUndoHistory } from "@/lib/use-undo-history";
import { useBuilderAccess } from "@/lib/builder-access-hooks";
import { ApiError, stream } from "@/lib/api";
import type {
  FlowCheck,
  FlowRunResult,
  FlowSpec,
  RunEvent,
  RunRecord,
  StepResult,
  WorkflowDefinition,
} from "@/lib/contracts.gen";
import {
  isBoundary,
  NODE_GROUPS,
  NODE_ICONS,
  NODE_META,
  nodesInGroup,
  type NodeKind,
} from "@/lib/flow-types";
import { createNodeData } from "@/lib/flow-catalog";
import { fromSpec, toSpec } from "@/lib/flow-graph";
import { availableVars, flowOrder, freshCode, freshName, rewriteRefs } from "@/lib/flow-vars";
import {
  useDebugCached,
  TERMINAL_RUN_STATUSES,
  useCancelRun,
  useDraft,
  useFlowCheck,
  useRunDetail,
  useWorkflows,
  useNodeCatalog,
  useVariables,
  useCredentials,
} from "@/lib/hooks";
import {
  baseOf,
  errorsOf,
  liveIsApplied,
  runWorkflowInChange,
  saveResource,
  useCodeRepo,
  useCodeResource,
} from "@/lib/code-change";
import { ApplyDialog } from "@/components/code/apply-dialog";
import {
  applyRequestsKey,
  isPendingRequest,
  RequestNotice,
} from "@/components/code/request-notice";
import { StashBar } from "@/components/code/stash-bar";
import { applyInFlight, stashSaveMode } from "@/lib/code-apply";
import {
  deleteStash,
  getStash,
  sameDefinition,
  STASH_PREVIEW,
  stashSynced,
  useAdoptDraft,
  useNewFromStash,
  useStash,
} from "@/lib/code-stash";
import type { CodeApplyItem, CodeApplyRecord, CodeStash } from "@/lib/contracts.gen";
import { modelApplyText } from "@/lib/model-apply-text";
import { legacyDefinition, seedSpec } from "@/lib/workflow-code";
import { workflowLibraryHref } from "@/lib/workflow-folders";
import { useSpace } from "@/components/space-provider";

const nodeTypes = { step: FlowNode };
const edgeTypes = { deletable: FlowEdge };
const codeText = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.workflow.${key}`, params);


function withAncestors(nodeId: string, edges: Edge[]): Set<string> {
  const parents = new Map<string, string[]>();
  for (const e of edges) parents.set(e.target, [...(parents.get(e.target) ?? []), e.source]);
  const keep = new Set<string>();
  const queue = [nodeId];
  while (queue.length) {
    const current = queue.shift()!;
    if (keep.has(current)) continue;
    keep.add(current);
    queue.push(...(parents.get(current) ?? []));
  }
  return keep;
}


function miniMapColor(node: Node): string {
  const status = (node.data as FlowNodeData).runStatus;
  if (status === "failed") return "var(--destructive)";
  if (status === "success") return "var(--success)";
  if (status === "running" || status === "waiting") return "var(--primary)";
  return "var(--muted-foreground)";
}


const WIDE_INSPECTOR = 760;






let hasAutoCollapsedSidebarOnce = false;

function Editor({ workflowId }: { workflowId: string }) {
  const { locale: uiLocale } = useLocale();

  const { resolvedMode } = useAppearance();
  const { activePath: tabPath } = usePageTabs();
  const router = useRouter();
  const { current: space } = useSpace();

  const code = useCodeResource("workflow", workflowId);
  const document = code.data;
  const repo = useCodeRepo();
  const catalog = useNodeCatalog();
  const workflows = useWorkflows({ allSpaces: true });
  const meta = (workflows.data ?? []).find((w) => w.id === workflowId);
  const access = useBuilderAccess("workflow", meta ? workflowId : "", meta?.space_id);

  const foreign = !!meta && meta.space_id !== space?.id;
  const canEdit = repo.canEdit && !foreign && !space?.archived;


  const stashing = canEdit && stashSaveMode(code.change.apply, "workflow", workflowId) === "stash";

  const fresh = useNewFromStash(code.change.spaceId, "workflow", workflowId, document, stashing);
  const repoDefinition = (document ?? fresh)?.definition as WorkflowDefinition | null | undefined;

  const draft = useDraft(document === null && fresh === null ? workflowId : null);

  const source = useMemo(
    () =>
      repoDefinition ??
      (document === null && draft.data
        ? legacyDefinition(meta, workflowId, draft.data)
        : undefined),
    [repoDefinition, document, draft.data, meta, workflowId],
  );
  useAdoptDraft({
    spaceId: code.change.spaceId,
    kind: "workflow",
    code: workflowId,
    enabled:
      canEdit &&
      (code.change.apply.modelReady || code.change.apply.review) &&
      code.change.apply.inDraft.has(`workflow:${workflowId}`) &&
      code.change.current?.status === "open",
    refresh: code.change.refresh,
  });

  const canRun = access.isAdmin;
  const runnable = canRun && (stashing || !!code.change.current);
  const runBlocked = !canRun
    ? translate("common:settings.executionRequiresAdmin")
    : !runnable
      ? codeText("runNeedsChange")
      : undefined;
  const cached = useDebugCached(canRun ? workflowId : null);
  const canvas = useReactFlow();
  const sidebar = useSidebar();








  const sidebarRef = useRef(sidebar);
  useEffect(() => {
    sidebarRef.current = sidebar;
  });
  useEffect(() => {
    if (hasAutoCollapsedSidebarOnce) return;
    hasAutoCollapsedSidebarOnce = true;
    const before = sidebarRef.current.open;
    sidebarRef.current.setOpen(false);
    return () => {

      if (!sidebarRef.current.open) sidebarRef.current.setOpen(before);
    };
  }, []);










  const [nodes, setNodes] = useTabState<Node<FlowNodeData>[]>(tabPath, "flow.nodes", []);
  const [edges, setEdges] = useTabState<Edge[]>(tabPath, "flow.edges", []);
  const onNodesChange = useCallback(
    (changes: NodeChange<Node<FlowNodeData>>[]) =>
      setNodes((current) => applyNodeChanges(changes, current)),
    [setNodes],
  );
  const onEdgesChange = useCallback(
    (changes: EdgeChange<Edge>[]) => setEdges((current) => applyEdgeChanges(changes, current)),
    [setEdges],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [result, setResult] = useState<FlowRunResult | null>(null);


  const [runToken, setRunToken] = useState("0");
  const client = useQueryClient();


  const [dirty, setDirty] = useTabState(tabPath, "flow.dirty", false);


  const [base, setBase] = useTabState<Record<string, string> | null>(tabPath, "flow.base", null);
  const [saving, setSaving] = useState(false);

  const [settings, setSettings] = useTabState<WorkflowSettings | null>(
    tabPath,
    "flow.settings",
    null,
  );

  useAssistantContext({
    kind: "workflow",
    id: codeOfInstance(workflowId),
    label: settings?.name || meta?.name || workflowId,
  });
  const [rail, setRail] = useState<RailKey | null>("outline");

  const [enabledVars, setEnabledVars] = useTabState<string[]>(tabPath, "flow.vars", []);
  const spec = useMemo(() => toSpec(nodes, edges, enabledVars), [nodes, edges, enabledVars]);
  const definitionNow = useMemo(() => (settings ? { ...settings, spec } : null), [settings, spec]);



  const stash = useStash(
    code.change.spaceId,
    workflowId,
    stashing,
    "workflow",
    source && definitionNow
      ? (stashed) => !sameDefinition(stashed, source) && !sameDefinition(stashed, definitionNow)
      : null,
  );

  const unsaved = dirty && !(stashing && stash.status.kind === "saved");
  const guardLeave = useUnsavedGuard(unsaved);

  const variables = useVariables();
  const credentials = useCredentials();
  const [dockOpen, setDockOpen] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);

  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [historyPick, setHistoryPick] = useState<HistoryPick>({ runId: null, nodeId: null });
  const closeHistory = () => {
    setHistoryOpen(false);
    setHistoryExpanded(false);
  };
  const [busy, setBusy] = useState(false);

  const [liveRun, setLiveRun] = useState<string | null>(null);


  const [cancelling, setCancelling] = useState(false);
  const cancelRun = useCancelRun();
  const streamAbort = useRef<AbortController | null>(null);


  const abortRun = useCallback(() => {
    streamAbort.current?.abort();
    streamAbort.current = new AbortController();
    return streamAbort.current.signal;
  }, []);
  const [detail, setDetail] = useState<{ id: string; tab: "help" | "info" } | null>(null);
  const [editingNode, setEditingNode] = useState<string | null>(null);

  const [inspectorWidth, setInspectorWidth] = useState(360);
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);

  const widthPinned = useRef(false);
  const [params, setParams] = useState<Record<string, string>>({});


  const [loadedFrom, setLoadedFrom] = useTabState<string | null | undefined>(
    tabPath,
    "flow.loadedFrom",
    undefined,
  );
  const loaded = useRef(loadedFrom !== undefined);

  const [historyEpoch, setHistoryEpoch] = useState(0);
  const workspaceRoot = useRef<HTMLDivElement>(null);



  usePageTabTitle(settings?.name ?? meta?.name);

  const ref = code.ref;




  useEffect(() => {
    if (!source || code.change.isLoading || workflows.isPending) return;
    if (loadedFrom !== undefined && (loadedFrom === ref || dirty)) return;
    const { spec: graph, ...rest } = source;


    const empty = !(graph?.nodes ?? []).length;
    const restored = fromSpec(empty || !graph ? seedSpec() : graph);
    const vars = graph?.variables ?? [];
    setNodes(restored.nodes);
    setEdges(restored.edges);
    setEnabledVars(vars);
    setSettings(rest);
    setBase(baseOf(document));
    loaded.current = true;
    setLoadedFrom(ref);
    setHistoryEpoch((n) => n + 1);
    setDirty(empty);
  }, [
    source,
    ref,
    loadedFrom,
    dirty,
    code.change.isLoading,
    workflows.isPending,
    setNodes,
    setEdges,
    setEnabledVars,
    setSettings,
    setBase,
    document,
    setLoadedFrom,
    setDirty,
  ]);

  const check = useFlowCheck(spec);


  const askResume = stash.ask;
  const [applyItem, setApplyItem] = useState<CodeApplyItem | null>(null);


  const [applying, setApplying] = useTabState<CodeApplyRecord | null>(
    tabPath,
    "flow.applying",
    null,
  );
  const [submitted, setSubmitted] = useTabState<unknown>(tabPath, "flow.submitted", null);
  const [doneId, setDoneId] = useTabState<string | null>(tabPath, "flow.applyDone", null);
  const latestRef = useRef(definitionNow);
  useEffect(() => {
    latestRef.current = definitionNow;
  });


  const unsettled =
    !!applying &&
    (applyInFlight(applying) || applying.state === "applied") &&
    doneId !== applying.id;
  useEffect(() => {
    if (!stashing || !stash.writer || askResume || !definitionNow) return;
    if (!dirty && !stash.writer.touched) return;
    if (unsettled && !stash.writer.touched && sameDefinition(definitionNow, submitted)) return;
    stash.writer.schedule(definitionNow, base ?? baseOf(document));
  }, [
    stashing,
    stash.writer,
    askResume,
    dirty,
    definitionNow,
    base,
    document,
    unsettled,
    submitted,
  ]);

  const layOut = useCallback(
    (definition: WorkflowDefinition, files: Record<string, string>) => {
      const { spec: graph, ...rest } = definition;
      const restored = fromSpec(graph?.nodes?.length ? graph : seedSpec());
      setNodes(restored.nodes);
      setEdges(restored.edges);
      setEnabledVars(graph?.variables ?? []);
      setSettings(rest);
      setBase(files);
      setHistoryEpoch((n) => n + 1);
      setDirty(true);
    },
    [setNodes, setEdges, setEnabledVars, setSettings, setBase, setDirty],
  );
  const resumeStash = () => {
    const saved = stash.stash;
    if (!saved) return;
    layOut(saved.definition as unknown as WorkflowDefinition, saved.base);
    stash.settle();
  };
  const dropStash = async () => {
    await deleteStash(code.change.spaceId, "workflow", workflowId);
    stash.writer?.reset();
    stash.settle();
  };

  const openApply = async () => {
    if (!definitionNow) return;
    await stash.writer?.flush();
    setApplyItem({
      kind: "workflow",
      code: workflowId,
      op: "save",
      definition: definitionNow as unknown as Record<string, unknown>,
      base: base ?? baseOf(document),

      ...(document ? {} : { directory: workflowId }),
    });
  };

  const reloadLive = useCallback(async () => {
    await code.refetch();
    setBase(null);
    setDirty(false);
    setLoadedFrom(undefined);
    void client.invalidateQueries({ queryKey: ["workflows"] });
  }, [code, setBase, setDirty, setLoadedFrom, client]);


  const doneRef = useRef(doneId);
  const applyDone = (record: CodeApplyRecord) => {
    setApplying(record);
    if (record.state !== "applied" || doneRef.current === record.id) return;
    doneRef.current = record.id;


    const writer = stash.writer;
    const commit = record.candidate_commit;
    void (async () => {
      await writer?.flush();
      const kept = await getStash(code.change.spaceId, "workflow", workflowId).catch(
        () => undefined,
      );
      if (kept === null) writer?.reset();

      const { data, isError } = await code.refetch();
      void client.invalidateQueries({ queryKey: ["workflows"] });

      if (isError) return;
      const applied =
        !!data && (await liveIsApplied(code.change.spaceId, "workflow", workflowId, commit, data));

      if (applied && submitted && sameDefinition(latestRef.current, submitted)) {

        if (kept === null) writer?.reset();
        setBase(null);
        setDirty(false);
        setLoadedFrom(undefined);
      } else if (applied && data) setBase(baseOf(data));
      setDoneId(record.id);
    })();
  };
  const discardMine = () => {
    stash.settle();
    void deleteStash(code.change.spaceId, "workflow", workflowId)
      .then(() => stash.writer?.reset())
      .finally(() => void reloadLive());
  };

  const deleteEdge = useCallback(
    (id: string) => {
      setEdges((current) => current.filter((e) => e.id !== id));
      markDirty();
    },
    [setEdges],
  );


  const canvasEdges = useMemo(
    () => edges.map((e) => ({ ...e, type: "deletable", data: { onDelete: deleteEdge } })),
    [edges, deleteEdge],
  );








  const applySpec = useCallback(
    (parsed: FlowSpec) => {
      const restored = fromSpec(parsed);
      setNodes(restored.nodes);
      setEdges(restored.edges);

      setEnabledVars(parsed.variables ?? []);
      setDirty(true);
    },
    [setNodes, setEdges],
  );
  const history = useUndoHistory({
    value: spec,
    apply: applySpec,
    describe: describeFlowChange,
    resetKey: historyEpoch,
    delay: 400,
  });



  const cachedIds = useMemo(() => new Set(cached.data ?? []), [cached.data]);
  useEffect(() => {
    setNodes((current) =>
      current.map((n) =>
        n.data.cached === cachedIds.has(n.id)
          ? n
          : { ...n, data: { ...n.data, cached: cachedIds.has(n.id) } },
      ),
    );
  }, [cachedIds, setNodes]);



  const startNode = nodes.find((n) => n.data.kind === "start") ?? null;
  const declared = useMemo(
    () => (startNode?.data.config.params ?? {}) as Record<string, string>,
    [startNode?.data.config.params],
  );
  useEffect(() => {

    setParams((current) => {
      const next = Object.fromEntries(Object.entries(current).filter(([key]) => key in declared));
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, [declared]);

  const patchSettings = useCallback(
    (part: Partial<WorkflowSettings>) => {
      setSettings((current) => (current ? { ...current, ...part } : current));
      setDirty(true);
    },
    [setSettings, setDirty],
  );







  const saveToChange = useCallback(async () => {
    if (!settings) throw new Error(translate("host:m_4af4331eb2a6"));
    const title =
      code.change.current?.title ??
      translate("common:codeRepo.change.autoTitle", { name: settings.name || workflowId });
    const into = await code.change.ensure(title);
    const saved = await saveResource(code.change.spaceId, into, "workflow", workflowId, {
      definition: { ...settings, spec },
      base: base ?? baseOf(document),
    });
    setBase(baseOf(saved));

    setLoadedFrom(into);
    setDirty(false);
    await code.change.refresh();
    return { id: into, title };
  }, [settings, spec, base, document, setBase, code.change, workflowId, setLoadedFrom, setDirty]);

  const saveFailed = useCallback(
    (error: unknown) => {
      toast.error(translate("host:m_6309a3bb5ba4"), {
        description: error instanceof ApiError ? error.message : String(error),
      });


      if (error instanceof ApiError && error.status === 409)
        void code.change.refresh().then(() => setBase(null));
    },
    [code.change, setBase],
  );

  const save = async () => {
    setSaving(true);
    try {
      const { title } = await saveToChange();
      toast.success(translate("common:codeRepo.change.saved", { title }));
    } catch (error) {
      saveFailed(error);
    } finally {
      setSaving(false);
    }
  };

  const markDirty = () => setDirty(true);

  const addNode = (kind: NodeKind) => {
    const id = freshCode(
      kind,
      nodes.map((n) => n.id),
    );
    const label = freshName(
      NODE_META[kind].label,
      nodes.map((n) => n.data.label),
    );
    const data = createNodeData(kind, label, catalog.data);
    if (!data) {
      toast.error(translate("host:m_212639e45394"));
      return;
    }



    const center = canvas.screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    });
    setNodes((current) => [
      ...current,
      {
        id,
        type: "step",
        position: { x: center.x - 100, y: center.y - 100 + current.length * 40 },
        deletable: true,
        data,
      },
    ]);
    setSelectedId(id);
    markDirty();
  };

  const duplicateNode = (id: string) => {
    const source = nodes.find((n) => n.id === id);
    if (!source) return;
    const copyId = freshCode(
      source.data.kind,
      nodes.map((n) => n.id),
    );
    const label = freshName(
      translate("host:m_bf2759f768de", { v0: source.data.label }),
      nodes.map((n) => n.data.label),
    );
    setNodes((current) => [
      ...current,
      {
        ...source,
        id: copyId,
        data: { ...source.data, label, runStatus: undefined, cached: false },
        position: { x: source.position.x + 40, y: source.position.y + 40 },
        selected: false,
      },
    ]);
    setSelectedId(copyId);
    markDirty();
  };

  const deleteNode = (id: string) => {
    if (isBoundary(nodes.find((n) => n.id === id)?.data.kind ?? "http")) return;
    setNodes((current) => current.filter((n) => n.id !== id));
    setEdges((current) => current.filter((e) => e.source !== id && e.target !== id));
    if (selectedId === id) setSelectedId(null);
    markDirty();
  };

  const focusNode = useCallback(
    (id: string) => {
      setSelectedId(id);
      const node = canvas.getNode(id);
      if (node) void canvas.setCenter(node.position.x + 130, node.position.y + 60, { zoom: 1 });
    },
    [canvas],
  );

  const patchNode = useCallback(
    (id: string, part: Partial<FlowNodeData>) => {
      setNodes((current) =>
        current.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...part } } : n)),
      );
      setDirty(true);
    },
    [setNodes],
  );

  const setRetry = useCallback(
    (id: string, retry: NodeRetry | undefined) => patchNode(id, { retry }),
    [patchNode],
  );


  const mark = useCallback(
    (ids: Set<string> | null, status: RunStatus | undefined) => {
      setNodes((current) =>
        current.map((n) =>
          ids && !ids.has(n.id)
            ? {
                ...n,
                data: { ...n.data, runStatus: undefined, runNote: undefined, runError: undefined },
              }
            : {
                ...n,
                data: { ...n.data, runStatus: status, runNote: undefined, runError: undefined },
              },
        ),
      );
    },
    [setNodes],
  );

  const applyStep = useCallback(
    (step: StepResult) => {
      setNodes((current) =>
        current.map((n) =>
          n.id === step.node_id
            ? {
                ...n,
                data: {
                  ...n.data,
                  runStatus: step.status as RunStatus,
                  runNote: step.note || undefined,
                  runError: step.error || undefined,
                },
              }
            : n,
        ),
      );










      void client.invalidateQueries({ queryKey: ["flow-node-data", workflowId, step.node_id] });
      void client.invalidateQueries({ queryKey: ["flow-node-stats", workflowId, step.node_id] });
    },
    [client, setNodes, workflowId],
  );


  const deliveredRun = useRef<Set<string>>(new Set());

  const applyResult = useCallback(
    (r: FlowRunResult) => {
      setResult(r);
      setRunToken(String(Date.now()));
      setDockOpen(true);
      void cached.refetch();
      for (const step of r.steps ?? []) applyStep(step);

      const steps = r.steps ?? [];
      const sole = steps.length === 1 ? steps[0] : null;
      if (r.status === "success" && sole) {
        toast.success(translate("host:m_27f7bc41dcdf", { v0: sole.label }), {
          description: sole.note,
        });
      } else if (r.status === "success") {
        toast.success(translate("host:m_d226aebefb1d"), {
          description: translate("host:m_aa1854ba7a21", {
            v0: r.rows_written,
            v1: r.version_id ? `，版本 ${r.version_id}` : "",
          }),
        });
      } else if (r.status === "cancelled") {

        toast.info(translate("host:m_f006455e3baf"), { description: r.error ?? undefined });
      } else if (r.status === "waiting") {

        const waiting = steps.find((s) => s.status === "waiting");
        toast.info(translate("host:m_0d94ab368943"), {
          description: translate("host:m_86fbf13de54c", {
            v0: waiting?.note ?? translate("host:m_199f1e9fe9e1"),
          }),
        });
      } else {
        const failed = (r.steps ?? []).find((s) => s.status === "failed");
        toast.error(
          failed
            ? translate("host:m_398519ac4f80", { v0: failed.label })
            : translate("host:m_9344597efd49"),
          {
            description: failed?.error ?? r.error ?? translate("host:m_0618220462f8"),
          },
        );

        if (failed) focusNode(failed.node_id);
      }
    },
    [applyStep, cached, focusNode],
  );







  const watch = useCallback(
    async (runId: string, signal: AbortSignal) => {
      await stream(
        `/flows/runs/${runId}/stream`,
        (event) => {
          const e = event as RunEvent;
          if (e.type === "node_started" && e.node_id) {
            setNodes((current) =>
              current.map((n) =>
                n.id === e.node_id ? { ...n, data: { ...n.data, runStatus: "running" } } : n,
              ),
            );
          } else if (e.type === "node_finished" && e.step) {
            applyStep(e.step);


            void client.invalidateQueries({ queryKey: ["flow-debug", workflowId] });
          } else if (e.type === "done") {

            if (e.result?.status !== "waiting") deliveredRun.current.add(runId);

            if (e.result) applyResult(e.result);
            else
              toast.error(translate("host:m_4a0ad1596d50"), {
                description: translate("host:m_1a2d6eb1cf73"),
              });
          }
        },
        signal,
      );
    },
    [applyResult, applyStep, client, setNodes, workflowId],
  );











  const live = useRunDetail(liveRun, true);
  const settle = useCallback(
    (record: RunRecord) => {
      streamAbort.current?.abort();
      setBusy(false);
      setLiveRun(null);
      setCancelling(false);


      setNodes((current) =>
        current.map((n) =>
          n.data.runStatus === "queued" ||
          n.data.runStatus === "running" ||
          n.data.runStatus === "waiting"
            ? { ...n, data: { ...n.data, runStatus: undefined } }
            : n,
        ),
      );

      if (!deliveredRun.current.has(record.id)) {
        deliveredRun.current.add(record.id);
        applyResult({
          status: record.status as FlowRunResult["status"],
          steps: (record.nodes ?? []).map((n) => ({
            ...n,
            kind: n.kind as NodeKind,
            status: n.status as StepResult["status"],
          })),
          rows_written: record.rows_written ?? 0,
          version_id: record.version_id ?? null,
          error: record.error ?? null,
        });
      }
    },
    [applyResult, setNodes],
  );

  useEffect(() => {
    const record = live.data;
    if (record && liveRun === record.id && TERMINAL_RUN_STATUSES.includes(record.status)) {
      settle(record);
    }
  }, [live.data, liveRun, settle]);







  const ensureSaved = useCallback(async () => {
    if (stashing) {

      if (definitionNow && (dirty || !document))
        stash.writer?.schedule(definitionNow, base ?? baseOf(document), true);
      await stash.writer?.flush();

      const status = stash.writer?.status ?? stash.status;
      if (!stashSynced(status))
        throw new Error(
          status.kind === "conflict"
            ? modelApplyText.conflict()
            : modelApplyText.offline(status.kind === "offline" ? status.message : ""),
        );
      return STASH_PREVIEW;
    }
    return dirty || !document ? (await saveToChange()).id : code.change.current!.id;
  }, [
    stashing,
    definitionNow,
    dirty,
    document,
    stash.writer,
    stash.status,
    base,
    saveToChange,
    code.change,
  ]);

  const run = useCallback(
    async (until?: string) => {
      if (!runnable) return;
      const scope = until ? withAncestors(until, edges) : null;
      mark(scope, "queued");
      setBusy(true);





      let queued: RunRecord;
      try {


        const change = await ensureSaved();
        queued = await runWorkflowInChange(code.change.spaceId, change, workflowId, {
          until: until ?? null,
          params,
        });
      } catch (error) {
        mark(null, undefined);
        setBusy(false);
        toast.error(translate("host:m_879f07eddb90"), {
          description: error instanceof Error ? error.message : String(error),
        });
        return;
      }

      setLiveRun(queued.id);
      try {
        await watch(queued.id, abortRun());
      } catch (error) {


        if (!(error instanceof DOMException && error.name === "AbortError")) {
          toast.warning(translate("host:m_51a64c6d6fbe"), {
            description: translate("host:m_ad300de2ca0e"),
          });
        }
      }
    },
    [abortRun, edges, ensureSaved, mark, params, watch, workflowId, runnable, code.change.spaceId],
  );


  const debugOne = useCallback(
    async (nodeId: string) => {
      if (!runnable) return;
      const clear = () =>
        setNodes((current) =>
          current.map((n) =>
            n.id === nodeId ? { ...n, data: { ...n.data, runStatus: undefined } } : n,
          ),
        );
      setBusy(true);
      setNodes((current) =>
        current.map((n) =>
          n.id === nodeId ? { ...n, data: { ...n.data, runStatus: "running" } } : n,
        ),
      );

      let queued: RunRecord;
      try {
        const change = await ensureSaved();
        queued = await runWorkflowInChange(code.change.spaceId, change, workflowId, {
          node_id: nodeId,
          params,
        });
        void client.invalidateQueries({ queryKey: ["flow-debug", workflowId] });
      } catch (error) {


        clear();
        setBusy(false);
        toast.error(translate("host:m_216176af1680"), {
          description: error instanceof Error ? error.message : String(error),
        });
        return;
      }

      setLiveRun(queued.id);
      try {
        await watch(queued.id, abortRun());
      } catch (error) {

        if (!(error instanceof DOMException && error.name === "AbortError")) {
          toast.warning(translate("host:m_51a64c6d6fbe"), {
            description: translate("host:m_ad300de2ca0e"),
          });
        }
      }
    },
    [
      abortRun,
      client,
      ensureSaved,
      params,
      setNodes,
      watch,
      workflowId,
      runnable,
      code.change.spaceId,
    ],
  );



  const vars = useMemo(
    () =>
      availableVars(
        nodes,
        edges,
        selectedId,
        result?.steps ?? [],

        (variables.data ?? []).filter((v) => enabledVars.includes(v.id)),
        credentials.data ?? [],
      ),
    [nodes, edges, selectedId, result, variables.data, enabledVars, credentials.data],
  );


  const orderedNodes = useMemo(() => flowOrder(nodes, edges), [nodes, edges]);

  const boundaryIds = useMemo(
    () => new Set(nodes.filter((n) => isBoundary(n.data.kind)).map((n) => n.id)),
    [nodes],
  );














  const renameNode = useCallback(
    (id: string, label: string) => {
      const current = nodes.find((n) => n.id === id);
      if (!current || current.data.label === label) return;
      const from = current.data.label;
      const wasUnique = nodes.filter((n) => n.data.label === from).length === 1;
      setNodes((all) =>
        all.map((n) =>
          n.id === id
            ? { ...n, data: { ...n.data, label } }
            : wasUnique
              ? { ...n, data: { ...n.data, config: rewriteRefs(n.data.config, from, label) } }
              : n,
        ),
      );
      if (nodes.some((n) => n.id !== id && n.data.label === label)) {
        toast.warning(translate("host:m_8e7e8627db45"), {
          description: translate("host:m_98e25caf552d"),
        });
      }
      setDirty(true);
    },
    [nodes, setNodes],
  );




  const recodeNode = useCallback(
    (id: string, code: string) => {
      if (id === code) return;
      if (nodes.some((n) => n.id === code)) {
        toast.error(translate("host:m_790a3e082da3"));
        return;
      }
      setNodes((all) => all.map((n) => (n.id === id ? { ...n, id: code } : n)));
      setEdges((all) =>
        all.map((e) => ({
          ...e,
          source: e.source === id ? code : e.source,
          target: e.target === id ? code : e.target,
        })),
      );
      setSelectedId((current) => (current === id ? code : current));
      setDirty(true);
    },
    [nodes, setNodes, setEdges],
  );


  const copyNode = useCallback(
    (id: string) => {
      const node = nodes.find((n) => n.id === id);
      if (!node) return;
      void navigator.clipboard.writeText(JSON.stringify(nodePayload(node), null, 2));
      toast.success(translate("host:m_108c2c524e40"), {
        description: translate("host:m_7421c8665deb", { v0: node.data.label }),
      });
    },
    [nodes],
  );


  const pasteNode = (clip: NodeClip) => {
    const kind = clip.kind as NodeKind;
    const id = freshCode(
      kind,
      nodes.map((n) => n.id),
    );
    const label = freshName(
      clip.label || NODE_META[kind].label,
      nodes.map((n) => n.data.label),
    );
    const data = createNodeData(kind, label, catalog.data);
    if (!data) return void toast.error(translate("host:m_212639e45394"));
    const anchor =
      nodes.find((n) => n.id === selectedId)?.position ??
      canvas.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    setNodes((current) => [
      ...current.map((n) => ({ ...n, selected: false })),
      {
        id,
        type: "step",
        position: { x: anchor.x + 40, y: anchor.y + 40 },
        deletable: true,
        data: {
          ...data,
          config: structuredClone(clip.config ?? data.config),
          version: clip.version ?? data.version,
          retry: clip.retry ?? data.retry,
          request_timeout_seconds: clip.request_timeout_seconds ?? data.request_timeout_seconds,
        },
      },
    ]);
    setSelectedId(id);
    markDirty();
    toast.success(translate("host:m_ac7d35bfbfea", { v0: NOUN.node(), v1: label }));
  };


  useEditorShortcuts(workspaceRoot, {
    undo: history.undo,
    redo: history.redo,
    copy: () => {
      const node = nodes.find((n) => n.id === selectedId);
      if (!node || isBoundary(node.data.kind)) return null;
      toast.success(
        translate("host:m_28563520d642", {
          v0: NOUN.node(),
          v1: node.data.label,
          v2: pasteKey(),
        }),
      );
      return JSON.stringify(nodePayload(node), null, 2);
    },
    paste: (text) => {
      const clip = nodeFromClip(text, (kind) => kind in NODE_META);
      if (!clip) return false;
      pasteNode(clip);
      return true;
    },
  });








  const changeKind = useCallback(
    (id: string, kind: NodeKind) => {
      const node = nodes.find((n) => n.id === id);
      if (!node || node.data.kind === kind) return;
      const from = NODE_META[node.data.kind].label;
      const data = createNodeData(kind, node.data.label, catalog.data);
      if (!data) {
        toast.error(translate("host:m_212639e45394"));
        return;
      }
      patchNode(id, { ...data, retry: undefined, runStatus: undefined });
      toast.info(translate("host:m_3c9cc82670e9", { v0: from, v1: NODE_META[kind].label }), {
        description: translate("host:m_01bcd080a8ac"),
      });
    },
    [nodes, patchNode, catalog.data],
  );

  const actions: FlowNodeActions = useMemo(
    () => ({
      onRunUntil: (id) => void run(id),
      onDebugNode: debugOne,
      onRename: renameNode,
      onDuplicate: duplicateNode,
      onCopy: copyNode,
      onChangeKind: changeKind,
      onDelete: deleteNode,
      onEdit: setEditingNode,
      onHelp: (id) => setDetail({ id, tab: "help" }),
      onInfo: (id) => setDetail({ id, tab: "info" }),
      busy,
      canRun: runnable,
    }),


    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busy, changeKind, copyNode, debugOne, renameNode, run, runnable],
  );

  const selected = nodes.find((n) => n.id === selectedId) ?? null;


  const needsWide =
    selected?.data.kind === "land" ||
    (selected?.data.kind === "transform" && selected.data.config.mode === "steps");
  useEffect(() => {
    if (needsWide && !widthPinned.current) setInspectorWidth((w) => Math.max(w, WIDE_INSPECTOR));
  }, [needsWide]);





  const failure =
    (document === undefined ? code.error : null) ?? (document === null ? draft.error : null);
  if (failure) {
    const status = failure instanceof ApiError ? failure.status : 0;
    return (
      <div className="mx-auto max-w-md p-10 text-center">
        <p className="text-lg font-medium">{translate("host:m_9ff177421140")}</p>
        <p className="text-muted-foreground mt-2 text-sm">
          {status === 404
            ? translate("host:m_ede4eeefed16")
            : failure instanceof Error
              ? failure.message
              : translate("host:m_4af4331eb2a6")}
        </p>
        <p className="figure text-muted-foreground mt-1 text-xs">{workflowId}</p>
        <Button variant="outline" size="sm" className="mt-4" asChild>
          <WorkflowBackLink workflow={meta}>{translate("host:m_fcc968421f96")}</WorkflowBackLink>
        </Button>
      </div>
    );
  }

  if (document && !repoDefinition) {
    return (
      <div className="mx-auto max-w-md p-10">
        <Alert variant="destructive">
          <AlertDescription>
            <p>{codeText("unreadable")}</p>
            <ul className="list-disc pl-5">
              {errorsOf(document).map((issue) => (
                <li key={`${issue.path}:${issue.message}`}>{issue.message}</li>
              ))}
            </ul>
            <Link href="/code" className="text-primary underline underline-offset-2">
              {codeText("openCode")}
            </Link>
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (
    loadedFrom === undefined ||
    !settings ||
    access.pending ||
    repo.isLoading ||
    (stashing && !stash.loaded)
  ) {
    return (
      <div className="p-6">
        <Skeleton className="h-[70vh] w-full" />
      </div>
    );
  }
  if (!canEdit)
    return (
      <Alert>
        <AlertDescription>
          {foreign ? (

            <>
              {translate("common:codeRepo.reports.notInRepo")}{" "}
              <WorkflowBackLink
                workflow={meta}
                className="text-primary underline-offset-2 hover:underline"
              >
                {codeText("openInSpace")}
              </WorkflowBackLink>
            </>
          ) : (
            translate("common:settings.managementDenied")
          )}
        </AlertDescription>
      </Alert>
    );
  const issues = errorsOf(document);

  const connectNodes = (c: Connection) => {
    setEdges((e) =>
      addEdge(
        {
          ...c,
          style: c.sourceHandle
            ? {
                stroke: c.sourceHandle === "true" ? "var(--success)" : "var(--destructive)",
              }
            : undefined,
        },
        e,
      ),
    );
    markDirty();
  };
  return (
    <ResponsiveWorkspace
      ref={workspaceRoot}
      className="workflow-workspace h-full"
      views={[
        { id: "resources", label: translate("host:m_daa6d02a55bc") },
        { id: "canvas", label: translate("host:m_3906276fd1bd") },
        { id: "inspector", label: translate("host:m_148d195e21b0") },
        { id: "results", label: translate("host:m_75b269496f69") },
      ]}
    >
      <header className="workflow-global-header bg-background flex h-10 shrink-0 items-center gap-2 border-b px-2">





        <SidebarTrigger className="size-8" />
        <PageTabs className="mx-1" />
        <div className="flex shrink-0 items-center gap-1">
          <AssistantDockButton />
          <JobQueueButton />
          <DownloadCenterButton />
          <InboxButton />
        </div>
      </header>
      <header
        data-slot="workspace-toolbar"
        className="workflow-global-header bg-card flex h-12 shrink-0 items-center gap-2 border-b px-2"
      >
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          asChild
          aria-label={translate("host:m_e9d5ca6c1406")}
        >
          <WorkflowBackLink
            workflow={meta}
            onClick={(event) => {

              if (!unsaved) return;
              event.preventDefault();
              guardLeave(() => router.push(workflowLibraryHref(meta)));
            }}
          >
            <ArrowLeft />
          </WorkflowBackLink>
        </Button>
        <div className="flex shrink-0 items-center gap-2">
          <Badge variant="secondary" className="h-4 shrink-0 rounded-sm px-1 text-[10px]">
            {meta?.published_version
              ? codeText("deployed", { version: meta.published_version })
              : translate("common:codeRepo.platform.factory.undeployed")}
          </Badge>
          <span role="status" className="text-muted-foreground shrink-0 text-[11px]">
            {saving
              ? translate("host:m_ff509c9ba052")
              : dirty && !stashing
                ? translate("host:m_535083c5e543")
                : ""}
          </span>
        </div>

        <div className="min-w-0 flex-1" />

        <div className="workflow-actions flex shrink-0 flex-wrap items-center gap-1.5">
          <UndoControls api={history} />
          <Separator orientation="vertical" className="mx-0.5 data-[orientation=vertical]:h-4" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-8">
                <Plus /> {translate("host:m_771b4e0346ae")}{" "}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {NODE_GROUPS.map((group) => (
                <DropdownMenuGroup key={group}>
                  <DropdownMenuLabel className="text-muted-foreground text-xs">
                    {group}
                  </DropdownMenuLabel>
                  {nodesInGroup(group).map((kind) => {
                    const Icon = NODE_ICONS[kind];
                    return (
                      <DropdownMenuItem key={kind} onClick={() => addNode(kind)}>
                        <Icon />
                        {localizedRecordField(NODE_META[kind], "label", uiLocale)}
                      </DropdownMenuItem>
                    );
                  })}
                  <DropdownMenuSeparator />
                </DropdownMenuGroup>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>


          {meta ? (
            <ElementSettingsButton kind="workflow" id={meta.id} name={meta.name} compact />
          ) : null}
          {meta ? (
            <VersionHistory
              workflowId={workflowId}
              spaceId={meta.space_id}
              publishedVersion={meta.published_version}
              trigger={
                <Button variant="outline" size="sm" className="h-8">
                  <GitBranch /> {translate("host:m_5f76b2bf82dd")}{" "}
                </Button>
              }
            />
          ) : null}

          {stashing ? (
            <>
              <Button
                variant="outline"
                size="sm"
                className="h-8"
                data-testid="workflow-apply"
                disabled={
                  busy ||
                  askResume ||
                  !(dirty || !document) ||
                  !!(applying && applyInFlight(applying))
                }
                onClick={() => void openApply()}
              >
                <Save />
                {code.change.apply.review
                  ? modelApplyText.submitRequest()
                  : modelApplyText.applyLabel()}
              </Button>
              <RequestNotice
                spaceId={code.change.spaceId}
                kind="workflow"
                code={workflowId}
                since={stash.status.kind === "saved" ? stash.status.at : null}
              />
              <StashBar
                spaceId={code.change.spaceId}
                status={stash.status}
                applying={applying}
                onApplyDone={applyDone}
                onUseTheirs={() => {
                  if (stash.status.kind !== "conflict" || !stash.status.theirs) return;
                  const theirs: CodeStash = stash.status.theirs;
                  layOut(theirs.definition as unknown as WorkflowDefinition, theirs.base);
                  stash.writer?.adopt(theirs);
                }}
                onKeepMine={() =>
                  definitionNow &&
                  void stash.writer?.overwrite(definitionNow, base ?? baseOf(document))
                }
              />
            </>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                className="h-8"
                disabled={saving || busy}
                onClick={() => void save()}
              >
                {saving ? <Spinner /> : <Save />} {translate("common:codeRepo.reports.save")}
              </Button>

              <DraftBar
                resource={workflowId ? { kind: "workflow", code: workflowId } : undefined}
              />
            </>
          )}




          <FlowCheckBadge check={check.data} onSelect={setSelectedId} />



          {busy && liveRun ? (
            <Button
              variant="destructive"
              size="sm"
              className="h-8"
              disabled={cancelling || cancelRun.isPending}
              onClick={() => {
                setCancelling(true);
                cancelRun.mutate(liveRun, {
                  onError: (error) => {



                    if (error instanceof ApiError && error.code === "CONFLICT") {
                      toast.info(translate("host:m_74bfc50354cd"));
                      streamAbort.current?.abort();
                      setBusy(false);
                      setLiveRun(null);
                    } else {
                      toast.error(translate("host:m_d4530d9c44db"), { description: String(error) });
                    }
                    setCancelling(false);
                  },
                });
              }}
            >
              {cancelling ? <Spinner /> : <Square />}

              {cancelling ? translate("host:m_02099d7931da") : translate("host:m_ca4d973c0b00")}
            </Button>
          ) : (
            <Button
              size="sm"
              className="h-8"
              disabled={busy || !runnable}
              title={runBlocked}
              onClick={() => void run()}
            >
              {busy ? <Spinner /> : <Play />} {translate("host:m_3a09f7ce81bb")}{" "}
            </Button>
          )}
        </div>
      </header>
      {askResume && stash.stash && (
        <StashResumeDialog
          updatedAt={stash.stash.updated_at}
          onKeep={resumeStash}
          onDrop={dropStash}
        />
      )}
      {applyItem && (
        <ApplyDialog
          spaceId={code.change.spaceId}
          name={settings.name || workflowId}
          item={applyItem}
          request={code.change.apply.review}
          onDiscardMine={discardMine}
          onClose={() => setApplyItem(null)}
          onQueued={(record) => {
            setApplyItem(null);
            void client.invalidateQueries({ queryKey: applyRequestsKey(code.change.spaceId) });
            if (isPendingRequest(record)) return void toast.success(modelApplyText.submitted());
            setSubmitted(applyItem?.definition ?? null);
            setApplying(record);
            toast.success(modelApplyText.queued());
          }}
        />
      )}

      {issues.length > 0 && (
        <Alert variant="destructive" className="workflow-global-header shrink-0 rounded-none">
          <AlertDescription>
            <p>{codeText("issues", { count: issues.length })}</p>
            <ul className="list-disc pl-5">
              {issues.map((issue) => (
                <li key={`${issue.path}:${issue.message}`}>{issue.message}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <div className="workspace-body flex min-h-0 flex-1">
        <div className="workspace-resources" data-workspace-panel="resources">
          <Rail
            active={rail}
            onSelect={setRail}
            historyOpen={historyOpen}
            onToggleHistory={() => canRun && (historyOpen ? closeHistory() : setHistoryOpen(true))}
          />

          {rail === "outline" ? (
            <OutlinePanel
              nodes={orderedNodes}
              selectedId={selectedId}
              onSelect={focusNode}
              onEdit={setEditingNode}
              onDuplicate={duplicateNode}
              onDelete={deleteNode}
            />
          ) : null}
          {rail === "trigger" ? (
            <TriggerPanel
              workflowId={workflowId}
              schedule={settings.schedule}
              onChange={(schedule) => patchSettings({ schedule })}
              workflow={meta}
            />
          ) : null}
          {rail === "variables" ? (
            <VariablesPanel
              enabled={enabledVars}
              onChange={(ids) => {
                setEnabledVars(ids);
                markDirty();
              }}
            />
          ) : null}
          {rail === "error" ? (
            <ErrorPanel
              nodes={orderedNodes}
              selectedId={selectedId}
              onSelect={focusNode}
              onChangeRetry={setRetry}
              workflowId={workflowId}

              change={
                code.change.current && !stashing
                  ? { spaceId: code.change.spaceId, id: code.change.current.id }
                  : null
              }
              handlers={settings.error_handlers ?? []}

              onChangeHandlers={(handlers) => patchSettings({ error_handlers: handlers })}
            />
          ) : null}
          {rail === "settings" ? (
            <SettingsPanel
              workflowId={workflowId}
              settings={settings}
              onChange={patchSettings}
              workflow={meta}
              canSchedule={access.can("schedule")}
            />
          ) : null}
        </div>
        <div
          data-slot="workspace-panel"
          data-panel-kind="inspector"
          data-workspace-panel="inspector"
          className="bg-card flex shrink-0 flex-col border-r"
          style={{ width: inspectorWidth }}
        >


          <div
            data-slot="workspace-panel-header"
            className="flex h-10 shrink-0 items-center gap-2 px-3"
          >
            {selected ? (
              <NodeTitle
                key={selected.id}
                node={selected}
                onRename={(label) => renameNode(selected.id, label)}
              />
            ) : (
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {translate("host:m_33e74eb6dba0")}
              </span>
            )}

            <div ref={setHeaderSlot} className="flex shrink-0 items-center" />
            <div className="min-w-0 flex-1" />
            {selected ? (
              <>
                <Badge variant="secondary" className="h-4 shrink-0 rounded-sm px-1 text-[10px]">
                  {localizedRecordField(NODE_META[selected.data.kind], "label", uiLocale)}
                </Badge>
                {!isBoundary(selected.data.kind) ? (
                  <>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="outline"
                          size="icon"
                          className="size-7 shrink-0"
                          aria-label={translate("host:m_34b2db9152dc")}
                          disabled={busy || !runnable}
                          title={runBlocked}
                          onClick={() => void run(selected.id)}
                        >
                          <SquareChevronRight className="size-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{translate("host:m_faf5b7c2e8ff")}</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="outline"
                          size="icon"
                          className="size-7 shrink-0"
                          aria-label={translate("host:m_8f2550f55d58")}
                          disabled={busy || !runnable}
                          title={runBlocked}
                          onClick={() => void debugOne(selected.id)}
                        >
                          <Zap className="size-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-56">
                        {" "}
                        {translate("host:m_717d4e0b4f59")}{" "}
                      </TooltipContent>
                    </Tooltip>
                  </>
                ) : null}
              </>
            ) : null}
          </div>
          <div className="border-b" />


          <NodeHeaderSlotProvider target={headerSlot}>
            {needsWide ? (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <Inspector
                  node={selected}
                  onChange={patchNode}
                  vars={vars}
                  inputNodes={edges
                    .filter((edge) => edge.target === selected?.id)
                    .map((edge) => edge.source)}
                  workflowId={canRun ? workflowId : null}
                  fill
                />
              </div>
            ) : (
              <ScrollArea className="min-h-0 flex-1">
                <Inspector
                  node={selected}
                  onChange={patchNode}
                  vars={vars}
                  inputNodes={edges
                    .filter((edge) => edge.target === selected?.id)
                    .map((edge) => edge.source)}
                  workflowId={canRun ? workflowId : null}
                />
              </ScrollArea>
            )}
          </NodeHeaderSlotProvider>
          <div className="workspace-debug">
            {canRun ? (
              <DebugDock
                workflowId={workflowId}
                result={result}
                runToken={runToken}
                selected={selected}
                cachedIds={cachedIds}
                open={dockOpen}
                onOpenChange={setDockOpen}
                onSelectNode={focusNode}
                defaults={declared}
                params={params}
                onParamsChange={setParams}
                busy={busy || !runnable}
                onRunAll={() => void run()}
              />
            ) : (
              <Alert>
                <AlertDescription>
                  {translate("common:settings.executionRequiresAdmin")}
                </AlertDescription>
              </Alert>
            )}
          </div>
        </div>


        <ResizeHandle
          width={inspectorWidth}
          max={1040}
          onWidth={(next) => {
            widthPinned.current = true;
            setInspectorWidth(next);
          }}
          direction={1}
        />

        <div data-workspace-panel="canvas" className="min-w-0 flex-1">
          <FlowNodeActionsProvider value={actions}>
            <ReactFlow
              colorMode={resolvedMode}
              nodes={nodes}
              edges={canvasEdges}
              onNodesChange={(c) => {


                const allowed = c.filter((x) => x.type !== "remove" || !boundaryIds.has(x.id));
                onNodesChange(allowed);
                if (allowed.some((x) => x.type === "position" || x.type === "remove")) markDirty();
              }}
              onEdgesChange={(c) => {
                onEdgesChange(c);
                markDirty();
              }}
              onConnect={connectNodes}
              onNodeClick={(_, node) => setSelectedId(node.id)}
              onPaneClick={() => setSelectedId(null)}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              fitView
              deleteKeyCode={["Backspace", "Delete"]}
              proOptions={{ hideAttribution: true }}
            >
              <ConnectionDialog
                onConnect={connectNodes}
                onDeleteEdge={(id) => {
                  setEdges((current) => current.filter((edge) => edge.id !== id));
                  markDirty();
                }}
              />
              <Background gap={16} />
              <Controls showInteractive={false} />
              <MiniMap
                pannable
                zoomable
                className="!bg-card !border"
                maskColor="var(--muted)"
                nodeColor={miniMapColor}
                style={{ width: 150, height: 100 }}
              />
            </ReactFlow>
          </FlowNodeActionsProvider>
        </div>
      </div>

      {canRun && historyOpen ? (


        <div className="animate-in slide-in-from-bottom min-w-0 shrink-0 overflow-x-auto duration-200">
          <HistoryDock
            workflowId={workflowId}
            pick={historyPick}
            onPick={setHistoryPick}
            onSelectNode={focusNode}
            onClose={closeHistory}
            onExpand={() => setHistoryExpanded(true)}
          />
        </div>
      ) : null}
      {canRun && historyOpen && historyExpanded ? (
        <HistoryDialog onClose={() => setHistoryExpanded(false)}>
          <HistoryDock
            workflowId={workflowId}
            pick={historyPick}
            onPick={setHistoryPick}
            onSelectNode={focusNode}
          />
        </HistoryDialog>
      ) : null}

      <NodeRenameDialog
        open={editingNode !== null}
        onOpenChange={(open) => !open && setEditingNode(null)}
        code={editingNode ?? ""}
        name={nodes.find((n) => n.id === editingNode)?.data.label ?? ""}
        takenCodes={nodes.filter((n) => n.id !== editingNode).map((n) => n.id)}
        takenNames={nodes.filter((n) => n.id !== editingNode).map((n) => n.data.label)}
        onSubmit={({ code, name }) => {
          if (!editingNode) return;
          renameNode(editingNode, name);
          recodeNode(editingNode, code);
          setEditingNode(null);
        }}
      />

      <NodeHelp
        node={detail ? (nodes.find((n) => n.id === detail.id) ?? null) : null}
        tab={detail?.tab ?? "help"}
        onOpenChange={(open) => !open && setDetail(null)}
        step={(result?.steps ?? []).find((s) => s.node_id === detail?.id)}
        cached={cachedIds.has(detail?.id ?? "")}
      />
    </ResponsiveWorkspace>
  );
}











function NodeTitle({
  node,
  onRename,
}: {
  node: { id: string; data: FlowNodeData };
  onRename: (label: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const [editing, setEditing] = useState(false);
  const meta = NODE_META[node.data.kind];

  if (editing) {
    return (
      <Input
        autoFocus
        defaultValue={node.data.label}
        size="sm"
        className="min-w-0 flex-1 text-sm font-medium"
        onBlur={(e) => {
          onRename(e.target.value.trim() || node.data.label);
          setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setEditing(false);
        }}
      />
    );
  }

  return (
    <div className="group/title flex min-w-0 items-center gap-1">
      <span className="truncate text-sm font-medium">
        {localizedRecordField(node.data, "label", uiLocale)}
      </span>
      <Button
        variant="ghost"
        size="icon"
        aria-label={translate("host:m_83c37e8a4a5f")}
        title={translate("host:m_6f57805f4e95")}
        onClick={() => setEditing(true)}
        className="text-muted-foreground hover:text-foreground size-6 shrink-0 opacity-0 transition-opacity group-hover/title:opacity-100 focus-visible:opacity-100 [&_svg]:size-3.5"
      >
        <Pencil />
      </Button>

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={translate("host:m_33d6673574b8")}
            className="text-muted-foreground hover:text-foreground shrink-0"
          >
            <CircleHelp className="size-3.5" />
          </button>
        </TooltipTrigger>

        <TooltipContent side="bottom" className="w-72 flex-col items-start gap-1.5">
          <p className="font-medium">{localizedRecordField(meta, "label", uiLocale)}</p>
          <p className="leading-relaxed">
            <Emphasis text={meta.doc.when} />
          </p>
          {meta.doc.caveat ? (
            <p className="leading-relaxed opacity-80">
              ⚠ <Emphasis text={meta.doc.caveat} />
            </p>
          ) : null}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}







function FlowCheckBadge({
  check,
  onSelect,
}: {
  check: FlowCheck | undefined;
  onSelect: (id: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const issues = check?.issues ?? [];
  const count = issues.reduce((n, item) => n + (item.problems?.length ?? 0), 0);
  if (!check || (check.ok && !check.blocking)) return null;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="text-destructive h-8 gap-1.5">
          <CircleAlert className="size-4" />
          {check.blocking
            ? translate("host:m_c882cb48d46e")
            : translate("host:m_5b9a924f9638", { v0: count })}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 p-0">
        {check.blocking ? (
          <p className="p-3 text-xs">{check.blocking}</p>
        ) : (
          <ul className="max-h-80 overflow-auto py-1">
            {issues.map((item) => (
              <li key={item.node_id}>
                <button
                  type="button"
                  onClick={() => onSelect(item.node_id)}
                  className="hover:bg-accent w-full px-3 py-1.5 text-left"
                >
                  <span className="text-xs font-medium">
                    {localizedRecordField(item, "label", uiLocale)}
                  </span>
                  <ul className="text-muted-foreground mt-0.5 space-y-0.5 text-[11px]">
                    {(item.problems ?? []).map((problem, i) => (
                      <li key={i}>· {problem}</li>
                    ))}
                  </ul>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

function EditorGate() {
  const { locale: uiLocale } = useLocale();

  const params = useSearchParams();
  const id = params.get("id");
  if (!id) {
    return (
      <p className="text-muted-foreground p-6 text-sm">
        {" "}
        {translate("host:m_a8f847c1c8f1")}{" "}
        <Link href="/workflows" className="text-primary underline underline-offset-2">
          {" "}
          {translate("host:m_865ce4989456")}{" "}
        </Link>{" "}
        {translate("host:m_e01c235d5a1b")}{" "}
      </p>
    );
  }




  return (
    <ReactFlowProvider key={id}>
      <Editor workflowId={id} />
    </ReactFlowProvider>
  );
}


function nodePayload(node: { data: FlowNodeData }) {
  return {
    kind: node.data.kind,
    label: node.data.label,
    version: node.data.version || "1",
    config: node.data.config,
    retry: node.data.retry,
    request_timeout_seconds: node.data.request_timeout_seconds ?? 60,
  };
}

export default function EditWorkflowPage() {
  const { locale: uiLocale } = useLocale();


  return (
    <Suspense
      fallback={
        <div className="p-6">
          <Skeleton className="h-[70vh] w-full" />
        </div>
      }
    >
      <EditorGate />
    </Suspense>
  );
}
