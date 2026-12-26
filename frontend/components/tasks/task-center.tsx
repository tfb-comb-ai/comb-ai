"use client";






import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { useSpace } from "@/components/space-provider";
import { AllSpacesOverview, useOverviewAllowed } from "@/components/tasks/all-spaces";
import { AlertChannels } from "@/components/tasks/alert-channels";
import { ScheduleDialog, useDatasetNames } from "@/components/tasks/schedule-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import type {
  TaskRun,
  TaskRunDetail,
  TaskRunPage,
  TaskSchedule,
  TaskScheduleSave,
} from "@/lib/contracts.gen";
import { datasetPermissionHint, useDatasetExec } from "@/lib/dataset-exec";
import { useDatasetCollections } from "@/lib/hooks";
import {
  ACTIVE,
  describeSchedule,
  duration,
  extraTables,
  formatTime,
  nodeKindLabel,
  nodeStatusLabel,
  runStatusLabel,
  statusTone,
  tasksPath,
  triggerLabel,
  useTaskSchedules,
  workflowRunHref,
} from "@/lib/tasks";
import { cn } from "@/lib/utils";

const RANGES = { "1d": 1, "7d": 7, "30d": 30 } as const;
const STATUSES: TaskRun["status"][] = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "skipped",
  "missed",
  "cancelled",
];
const TRIGGERS: TaskRun["trigger"][] = ["schedule", "upstream", "manual", "retry", "catchup"];
const KINDS: TaskRun["kind"][] = ["dataset", "environment", "workflow"];
const ALL = "all";

function Tone({ status, label }: { status: string; label: string }) {
  const tone = statusTone(status);
  return (
    <Badge
      variant="outline"
      className={cn(
        tone === "ok" && "border-emerald-500/50 text-emerald-700 dark:text-emerald-400",
        tone === "bad" && "border-destructive/60 text-destructive",
        tone === "busy" && "border-sky-500/50 text-sky-700 dark:text-sky-400",
      )}
    >
      {label}
    </Badge>
  );
}

export function TaskCenter() {
  useLocale();
  const spaceId = useSpace().current?.id;
  const [tab, setTab] = useState("schedules");
  const [openRun, setOpenRun] = useState<string | null>(null);
  useEffect(() => {

    const run = new URLSearchParams(window.location.search).get("run");
    if (run) {
      setTab("runs");
      setOpenRun(run);
    }
  }, []);

  const overviewAllowed = useOverviewAllowed();
  const [allSpaces, setAllSpaces] = useState(false);
  if (allSpaces && overviewAllowed) return <AllSpacesOverview onExit={() => setAllSpaces(false)} />;
  if (!spaceId) return null;
  return (
    <div
      className="mx-auto grid w-full max-w-6xl min-w-0 grid-cols-[minmax(0,1fr)] gap-4 p-4"
      data-testid="task-center"
    >
      <div>
        <h1 className="text-lg font-semibold">{translate("host:m_3c39e9bde120")}</h1>
        <p className="text-muted-foreground text-sm">{translate("host:m_6d21666a2856")}</p>
        {overviewAllowed && (
          <Button size="sm" variant="outline" className="mt-2" onClick={() => setAllSpaces(true)}>
            {translate("host:m_7bf030709161")}
          </Button>
        )}
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="schedules">{translate("host:m_3c39e9bde120")}</TabsTrigger>
          <TabsTrigger value="runs">{translate("host:m_17337902d692")}</TabsTrigger>
          <TabsTrigger value="channels">{translate("host:m_885115a46c02")}</TabsTrigger>
        </TabsList>
        <TabsContent value="schedules">
          <Schedules spaceId={spaceId} onOpenRun={setOpenRun} />
        </TabsContent>
        <TabsContent value="runs">
          <Runs spaceId={spaceId} onOpenRun={setOpenRun} />
        </TabsContent>
        <TabsContent value="channels">
          <AlertChannels spaceId={spaceId} />
        </TabsContent>
      </Tabs>
      {openRun && (
        <RunSheet
          spaceId={spaceId}
          runId={openRun}
          onOpenRun={setOpenRun}
          onClose={() => setOpenRun(null)}
        />
      )}
    </div>
  );
}


function useWorkflowNames(): Map<string, string> {
  const list = useQuery({
    queryKey: ["workflows"],
    queryFn: () => api.get<{ id: string; name: string }[]>("/flows"),
    retry: false,
  });
  return useMemo(() => new Map((list.data ?? []).map((w) => [w.id, w.name || w.id])), [list.data]);
}

function useTargetLabel() {
  const names = useDatasetNames();
  const flows = useWorkflowNames();
  return (row: { kind: string; target_id: string | null }) =>
    row.kind === "environment"
      ? translate("host:m_2cf1808491ee")
      : row.target_id
        ? row.kind === "workflow"
          ? (flows.get(row.target_id) ?? row.target_id)
          : (names.get(row.target_id) ?? row.target_id)
        : "";
}

function kindLabel(kind: TaskRun["kind"]): string {
  return {
    dataset: translate("host:m_bc51fb4e2e35"),
    environment: translate("host:m_19a8640f1576"),
    workflow: translate("host:m_c71d0bca46eb"),
  }[kind];
}


function useTableNames() {
  const collections = useDatasetCollections();
  return (collectionId: string | null, tableId: string) => {
    const record = collections.data?.find((c) => c.draft.id === collectionId);
    const entry = record?.draft.tables?.find((t) => t.id === tableId);
    return entry?.name || tableId;
  };
}


export function schedulePath(spaceId: string, row: Pick<TaskSchedule, "kind" | "target_id">) {
  const id = encodeURIComponent(row.target_id);
  return tasksPath(
    spaceId,
    row.kind === "environment" ? `/environments/${id}/schedule` : `/datasets/${id}/schedule`,
  );
}

function Schedules({ spaceId, onOpenRun }: { spaceId: string; onOpenRun: (id: string) => void }) {
  const client = useQueryClient();
  const schedules = useTaskSchedules(spaceId);
  const collections = useDatasetCollections();
  const target = useTargetLabel();
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const can = useDatasetExec(spaceId);
  const canRun = can("run");
  const canSchedule = can("schedule");
  const refresh = () => void client.invalidateQueries({ queryKey: ["task-schedules", spaceId] });

  async function runNow(row: TaskSchedule) {
    setBusy(row.id);
    try {
      const run = await api.post<TaskRun>(tasksPath(spaceId, `/schedules/${row.id}/run`));
      toast.success(translate("host:m_693ab178537e"));
      refresh();
      onOpenRun(run.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function toggle(row: TaskSchedule, enabled: boolean) {
    setBusy(row.id);
    try {
      const body: TaskScheduleSave = {
        cron: row.cron,
        timezone: row.timezone,
        tables: row.tables,
        enabled,
        trigger_mode: row.trigger_mode,
        min_interval_seconds: row.min_interval_seconds,
        retry_max: row.retry_max,
        retry_interval_seconds: row.retry_interval_seconds,
        timeout_seconds: row.timeout_seconds,
        with_upstream: row.with_upstream,
        after: row.after,
        channel_ids: row.channel_ids,
        stale_after_hours: row.stale_after_hours,
      };
      await api.put(schedulePath(spaceId, row), body);
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const editingRow = schedules.data?.find((s) => s.id === editing);
  const editingTables = useMemo(() => {
    const record = collections.data?.find((c) => c.draft.id === editingRow?.target_id);
    return (record?.draft.tables ?? [])
      .filter((t) => t.storage_mode === "materialized")
      .map((t) => ({ id: t.id, name: t.name || t.id }));
  }, [collections.data, editingRow]);

  if (schedules.isLoading)
    return <p className="text-muted-foreground p-4 text-sm">{translate("host:m_03ddcecd6af0")}</p>;
  if (!schedules.data?.length)
    return (
      <div className="text-muted-foreground rounded-md border border-dashed p-8 text-center text-sm">
        {translate("host:m_f872f7a9c011")}
        <div className="mt-3">
          <Button variant="outline" size="sm" asChild>
            <Link href="/data-factory">{translate("host:m_420abfcd6351")}</Link>
          </Button>
        </div>
      </div>
    );
  return (
    <>
      <Table data-testid="task-schedules">
        <TableHeader>
          <TableRow>
            <TableHead>{translate("host:m_53f92c063963")}</TableHead>
            <TableHead>{translate("host:m_98cbdc548557")}</TableHead>
            <TableHead>{translate("host:m_bdedfc1bb069")}</TableHead>
            <TableHead>{translate("host:m_97a579c26a4d")}</TableHead>
            <TableHead>{translate("host:m_aafffc93dd05")}</TableHead>
            <TableHead>{translate("host:m_f4f0ead1116b")}</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {schedules.data.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="font-medium">
                {target(row)}
                {row.tables.length > 0 && (
                  <span className="text-muted-foreground ml-1 text-xs">
                    {translate("host:m_f4aae17f8a95", { v0: row.tables.length })}
                  </span>
                )}
              </TableCell>
              <TableCell>
                {describeSchedule(row)}
                {row.trigger_mode !== "upstream" && (
                  <span className="text-muted-foreground ml-1 text-xs">{row.timezone}</span>
                )}
              </TableCell>
              <TableCell>

                {row.enabled && row.trigger_mode !== "upstream"
                  ? formatTime(row.next_fire_at)
                  : "—"}
              </TableCell>
              <TableCell>
                {row.last_status && row.last_run_id ? (
                  <button type="button" onClick={() => onOpenRun(row.last_run_id!)}>
                    <Tone status={row.last_status} label={runStatusLabel(row.last_status)} />
                  </button>
                ) : (
                  <span className="text-muted-foreground text-xs">
                    {translate("host:m_02d9adc19d26")}
                  </span>
                )}
              </TableCell>
              <TableCell>{formatTime(row.data_as_of)}</TableCell>
              <TableCell>
                <Switch
                  checked={row.enabled}
                  disabled={busy === row.id || !canSchedule}
                  aria-label={translate("host:m_f4f0ead1116b")}
                  onCheckedChange={(on) => void toggle(row, on)}
                />
              </TableCell>
              <TableCell className="space-x-1 text-right whitespace-nowrap">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy === row.id || !canRun}
                  title={canRun ? undefined : datasetPermissionHint("run")}
                  onClick={() => void runNow(row)}
                >
                  {translate("host:m_04eb539709cf")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!canSchedule}
                  onClick={() => setEditing(row.id)}
                >
                  {translate("host:m_051836569928")}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {editingRow &&
        (editingRow.kind === "environment" ? (
          <ScheduleDialog
            spaceId={spaceId}
            environmentId={editingRow.target_id}
            onClose={() => setEditing(null)}
          />
        ) : (
          <ScheduleDialog
            spaceId={spaceId}
            collectionId={editingRow.target_id}
            tables={editingTables}
            onClose={() => setEditing(null)}
          />
        ))}
    </>
  );
}

function Runs({ spaceId, onOpenRun }: { spaceId: string; onOpenRun: (id: string) => void }) {
  const schedules = useTaskSchedules(spaceId);
  const target = useTargetLabel();
  const router = useRouter();
  const [range, setRange] = useState<keyof typeof RANGES>("7d");
  const [status, setStatus] = useState<string>(ALL);
  const [trigger, setTrigger] = useState<string>(ALL);
  const [kind, setKind] = useState<string>(ALL);
  const [object, setObject] = useState<string>(ALL);
  const filters = { range, status, trigger, kind, object };
  const runs = useInfiniteQuery({
    queryKey: ["task-runs", spaceId, filters],
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams();
      params.set("since", new Date(Date.now() - RANGES[range] * 86400_000).toISOString());
      if (status !== ALL) params.append("status", status);
      if (trigger !== ALL) params.append("trigger", trigger);
      if (kind !== ALL) params.set("kind", kind);
      if (object !== ALL) {
        const [kind, id] = object.split(":", 2);
        params.set("kind", kind);
        params.set("target_id", id);
      }
      if (pageParam) params.set("cursor", pageParam);
      return api.get<TaskRunPage>(tasksPath(spaceId, `/runs?${params}`), signal);
    },
    getNextPageParam: (last) => last.next_cursor ?? undefined,

    refetchInterval: (query) =>
      query.state.data?.pages.some((p) => p.items.some((r) => ACTIVE.includes(r.status)))
        ? 10_000
        : false,
  });
  const items = runs.data?.pages.flatMap((p) => p.items) ?? [];
  const objects = (schedules.data ?? []).map((s) => ({
    value: `${s.kind}:${s.target_id}`,
    label: target(s),
  }));
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap gap-2">
        <Filter
          value={range}
          onChange={(v) => setRange(v as keyof typeof RANGES)}
          label={translate("host:m_07eb730af899")}
        >
          <SelectItem value="1d">{translate("host:m_ab2c18802e55")}</SelectItem>
          <SelectItem value="7d">{translate("host:m_2b39b90c0558")}</SelectItem>
          <SelectItem value="30d">{translate("host:m_c5f1c28c0d5f")}</SelectItem>
        </Filter>
        <Filter value={status} onChange={setStatus} label={translate("host:m_6320b4a8722a")}>
          <SelectItem value={ALL}>{translate("host:m_0a379c1e7398")}</SelectItem>
          {STATUSES.map((s) => (
            <SelectItem key={s} value={s}>
              {runStatusLabel(s)}
            </SelectItem>
          ))}
        </Filter>
        <Filter value={trigger} onChange={setTrigger} label={translate("host:m_3c7b79b73494")}>
          <SelectItem value={ALL}>{translate("host:m_c2c3aed9ac23")}</SelectItem>
          {TRIGGERS.map((t) => (
            <SelectItem key={t} value={t}>
              {triggerLabel(t)}
            </SelectItem>
          ))}
        </Filter>
        <Filter value={kind} onChange={setKind} label={translate("host:m_a28cf187c617")}>
          <SelectItem value={ALL}>{translate("host:m_267c4a7a86dd")}</SelectItem>
          {KINDS.map((k) => (
            <SelectItem key={k} value={k}>
              {kindLabel(k)}
            </SelectItem>
          ))}
        </Filter>
        <Filter value={object} onChange={setObject} label={translate("host:m_53f92c063963")}>
          <SelectItem value={ALL}>{translate("host:m_c2b4a8fb91ee")}</SelectItem>
          {objects.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </Filter>
      </div>
      {runs.isLoading ? (
        <p className="text-muted-foreground p-4 text-sm">{translate("host:m_03ddcecd6af0")}</p>
      ) : items.length === 0 ? (
        <p className="text-muted-foreground rounded-md border border-dashed p-8 text-center text-sm">
          {translate("host:m_5f1b2d1b3772")}
        </p>
      ) : (
        <Table data-testid="task-runs">
          <TableHeader>
            <TableRow>
              <TableHead>{translate("host:m_53f92c063963")}</TableHead>
              <TableHead>{translate("host:m_6320b4a8722a")}</TableHead>
              <TableHead>{translate("host:m_3c7b79b73494")}</TableHead>
              <TableHead>{translate("host:m_f567fe428198")}</TableHead>
              <TableHead>{translate("host:m_d2bb025a2e51")}</TableHead>
              <TableHead>{translate("host:m_e77e3d58b0dc")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((run) => (
              <TableRow
                key={run.id}
                className="cursor-pointer"
                data-kind={run.kind}
                title={run.kind === "workflow" ? translate("host:m_ad30cfc211b6") : undefined}

                onClick={() =>
                  run.kind === "workflow" ? router.push(workflowRunHref(run.id)) : onOpenRun(run.id)
                }
              >
                <TableCell className="font-medium">
                  {target(run)}
                  {run.kind === "workflow" && (
                    <span className="text-muted-foreground ml-1 text-xs">
                      {kindLabel(run.kind)}
                    </span>
                  )}
                </TableCell>
                <TableCell>
                  <Tone status={run.status} label={runStatusLabel(run.status)} />
                </TableCell>
                <TableCell>{triggerLabel(run.trigger)}</TableCell>
                <TableCell>{formatTime(run.scheduled_for)}</TableCell>
                <TableCell>{formatTime(run.started_at ?? run.created_at)}</TableCell>
                <TableCell>{duration(run.started_at, run.finished_at)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {runs.hasNextPage && (
        <Button
          variant="outline"
          size="sm"
          className="justify-self-center"
          disabled={runs.isFetchingNextPage}
          onClick={() => void runs.fetchNextPage()}
        >
          {translate("host:m_af90a08fec8e")}
        </Button>
      )}
    </div>
  );
}

function Filter({
  value,
  onChange,
  label,
  children,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-40" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>{children}</SelectContent>
    </Select>
  );
}

function RunSheet({
  spaceId,
  runId,
  onOpenRun,
  onClose,
}: {
  spaceId: string;
  runId: string;
  onOpenRun: (id: string) => void;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const target = useTargetLabel();
  const tableNames = useTableNames();
  const [busy, setBusy] = useState(false);
  const canRun = useDatasetExec(spaceId)("run");
  const detail = useQuery({
    queryKey: ["task-run", spaceId, runId],
    queryFn: ({ signal }) => api.get<TaskRunDetail>(tasksPath(spaceId, `/runs/${runId}`), signal),
    refetchInterval: (query) =>
      query.state.data && ACTIVE.includes(query.state.data.status) ? 5_000 : false,
  });
  const run = detail.data;
  const order = useMemo(() => {
    const keys = ((run?.plan?.nodes as { key: string }[] | undefined) ?? []).map((n) => n.key);
    return [...(run?.nodes ?? [])].sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key));
  }, [run]);

  async function act(path: "retry" | "cancel") {
    setBusy(true);
    try {
      const next = await api.post<TaskRun>(tasksPath(spaceId, `/runs/${runId}/${path}`));
      void client.invalidateQueries({ queryKey: ["task-runs", spaceId] });
      void client.invalidateQueries({ queryKey: ["task-schedules", spaceId] });
      void client.invalidateQueries({ queryKey: ["task-run", spaceId, next.id] });
      toast.success(
        path === "retry" ? translate("host:m_5347d383dea3") : translate("host:m_0a8b91a093c1"),
      );

      if (next.id !== runId) onOpenRun(next.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl" data-testid="task-run-sheet">
        <SheetHeader>
          <SheetTitle>{run ? target(run) : translate("host:m_fc224290be75")}</SheetTitle>
        </SheetHeader>
        {!run ? (
          <p className="text-muted-foreground p-4 text-sm">{translate("host:m_03ddcecd6af0")}</p>
        ) : (
          <div className="grid gap-4 px-4 pb-6 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Tone status={run.status} label={runStatusLabel(run.status)} />
              <span className="text-muted-foreground">{triggerLabel(run.trigger)}</span>
              <span className="text-muted-foreground">
                {formatTime(run.started_at ?? run.created_at)}
                {run.finished_at && ` · ${duration(run.started_at, run.finished_at)}`}
              </span>
              <div className="ml-auto flex gap-2">
                {canRun && ACTIVE.includes(run.status) && !run.cancel_requested && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void act("cancel")}
                  >
                    {translate("host:m_2cd0f3be8738")}
                  </Button>
                )}
                {canRun && !ACTIVE.includes(run.status) && run.schedule_id && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void act("retry")}
                  >
                    {translate("host:m_b8784c8dd563")}
                  </Button>
                )}
              </div>
            </div>
            {run.reason && <p className="bg-muted/50 rounded p-2">{run.reason}</p>}
            <section>
              <h3 className="mb-2 font-medium">{translate("host:m_4ec7d4554df9")}</h3>
              <ol className="grid gap-2" data-testid="task-run-nodes">
                {order.map((node) => {
                  const rows = (node.detail?.rows ?? {}) as Record<string, number>;
                  const waiting = node.detail?.waiting as string | undefined;

                  const extra = (node.detail?.recomputed ?? node.detail?.added) as
                    Record<string, string> | undefined;
                  const shownKind =
                    node.kind === "workflow" || node.detail?.workflow ? "workflow" : "dataset";
                  return (
                    <li key={node.key} className="rounded-md border p-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{nodeKindLabel(node.kind)}</span>
                        {node.kind !== "models" && (
                          <span>
                            {node.detail?.schedule
                              ? translate("host:m_b1091225adbf", { v0: node.target_id ?? "" })
                              : target({ kind: shownKind, target_id: node.target_id })}
                          </span>
                        )}
                        <span className="ml-auto">
                          <Tone status={node.status} label={nodeStatusLabel(node.status)} />
                        </span>
                      </div>
                      <div className="text-muted-foreground mt-1 text-xs">
                        {node.started_at && duration(node.started_at, node.finished_at)}
                        {node.attempt > 1 &&
                          ` · ${translate("host:m_5c997236c67a", { v0: node.attempt })}`}
                        {Object.keys(rows).length > 0 &&
                          ` · ${Object.entries(rows)
                            .map(([t, n]) => `${t}: ${n}`)
                            .join("，")}`}
                      </div>
                      {node.kind === "dataset" && extra && Object.keys(extra).length > 0 && (
                        <div
                          className="text-muted-foreground mt-1 text-xs"
                          data-testid="node-extra"
                        >
                          {translate(
                            node.detail?.recomputed ? "host:m_b21da615dc20" : "host:m_f7f9fcd3a4a4",
                            { v0: extraTables(extra, (t) => tableNames(node.target_id, t)) },
                          )}
                        </div>
                      )}
                      {node.status === "waiting" && waiting && (
                        <div className="text-muted-foreground mt-1 text-xs">{waiting}</div>
                      )}
                      {node.error && (
                        <pre className="text-destructive mt-1 text-xs whitespace-pre-wrap">
                          {node.error}
                        </pre>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
            <section>
              <h3 className="mb-2 font-medium">{translate("host:m_9a61f1bfb60a")}</h3>
              <ul className="grid gap-1 font-mono text-xs" data-testid="task-run-events">
                {run.events.map((event) => (
                  <li
                    key={event.id}
                    className={cn(
                      event.level === "error" && "text-destructive",
                      event.level === "warning" && "text-amber-700 dark:text-amber-400",
                    )}
                  >
                    <span className="text-muted-foreground">
                      {new Date(event.created_at).toLocaleTimeString()}
                    </span>{" "}
                    {event.message}
                  </li>
                ))}
              </ul>
            </section>
            <div className="text-muted-foreground flex items-center gap-2 text-xs">
              {translate("host:m_41bc03aa57a5", { v0: run.id })}
              <Button
                size="icon"
                variant="ghost"
                className="size-6"
                aria-label={translate("host:m_63d90d977348")}
                onClick={() => void navigator.clipboard?.writeText(run.id)}
              >
                <Copy className="size-3" />
              </Button>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
