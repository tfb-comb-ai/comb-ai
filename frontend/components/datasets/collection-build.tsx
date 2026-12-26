"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { RefreshCw } from "@/components/icons/animated";
import { motion } from "motion/react";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { localizedRecordField } from "@/i18n/record-text";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/animate-ui/components/radix/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { api, ApiError } from "@/lib/api";
import type {
  CollectionJobRecord,
  CollectionSnapshotRecord,
  DatasetTableEntry,
} from "@/lib/contracts.gen";
import {
  buildProgressText,
  defaultRefreshPick,
  refreshChoices,
} from "@/lib/dataset-collection-form";
import {
  useActiveCollectionBuild,
  useCancelCollectionBuild,
  useCollectionSnapshots,
  useEnqueueRefresh,
  useWhoAmI,
} from "@/lib/hooks";
import { datasetPermissionHint } from "@/lib/dataset-exec";

export interface CollectionBuild {
  job: ReturnType<typeof useActiveCollectionBuild>["data"];
  snapshots: CollectionSnapshotRecord[];

  settled: boolean;
  current: CollectionSnapshotRecord | undefined;

  failure: CollectionSnapshotRecord | undefined;
  busy: boolean;
  canRun: boolean;
  canCancel: boolean;

  refresh: (opts?: { tables?: string[] | null; retryOf?: string }) => void;
  cancel: () => void;
}






export function useCollectionBuild(

  collectionId: string | null,

  names: Record<string, string>,
  permissions: { canRun: boolean; canView: boolean },
): CollectionBuild {
  const { locale } = useLocale();
  const latest = useRef({ names, locale });
  latest.current = { names, locale };
  const client = useQueryClient();
  const active = useActiveCollectionBuild(collectionId);
  const who = useWhoAmI();
  const snapshots = useCollectionSnapshots(collectionId);
  const enqueue = useEnqueueRefresh();
  const cancel = useCancelCollectionBuild();
  const watching = useRef<string | null>(null);
  const job = active.data ?? null;

  const canCancel =
    permissions.canView &&
    ((!!who.data?.actor_id && job?.actor_id === who.data.actor_id) || permissions.canRun);



  const jobId = job?.job_id ?? null;
  useEffect(() => {
    const finished = watching.current;
    watching.current = jobId;
    if (!finished || finished === jobId) return;
    const report = async () => {
      for (const key of [
        ["collection-snapshots", collectionId],
        ["collection-revisions", collectionId],
        ["collection-binding-candidates"],
        ["collection-statuses"],
        ["dataset-collections"],
      ])
        void client.invalidateQueries({ queryKey: key });
      const { data } = await snapshots.refetch();
      const snap = data?.find((s) => s.job_id === finished);
      if (snap?.status === "ready")
        return void toast.success(translate("host:m_6d684b27f7b3", { v0: snap.number }));
      if (snap) {
        const { names: byId, locale: uiLocale } = latest.current;
        const failed = Object.keys(snap.failed_tables ?? {}).map((id) => byId[id] ?? id);

        const description = failed.length
          ? translate("host:m_4b45358a1bb1", {
              v0: new Intl.ListFormat(uiLocale, { type: "conjunction" }).format(failed),
            })
          : (snap.error ?? translate("host:m_0747f6e05980"));
        return void toast.error(
          snap.status === "cancelled"
            ? translate("host:m_a37778f17c5f")
            : translate("host:m_c4bcacbf4eda"),
          { description },
        );
      }

      const record = await api
        .get<CollectionJobRecord>(`/dataset-collections/jobs/${finished}`)
        .catch(() => null);
      if (record?.status === "queued" || record?.status === "running") {
        if (watching.current === null) watching.current = finished;
        return;
      }
      toast.error(translate("host:m_34494a47f655"), {
        description: record?.error ?? translate("host:m_0747f6e05980"),
      });
    };
    void report();


  }, [jobId, active.dataUpdatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = snapshots.data ?? [];
  const current = list.find((s) => s.current);
  const failure = list.find(
    (s) => (s.status === "failed" || s.status === "cancelled") && s.number > (current?.number ?? 0),
  );
  const onQueued = (res?: { job_id: string }) => {
    if (res) watching.current = res.job_id;
    void client.invalidateQueries({ queryKey: ["collection-active-build", collectionId] });
  };
  const onError = (title: string) => (err: unknown) =>
    toast.error(title, {
      description: err instanceof ApiError ? err.message : translate("host:m_4af4331eb2a6"),
    });

  return {
    job,
    snapshots: list,

    settled: !snapshots.isLoading,
    current,
    failure,
    busy: enqueue.isPending || !!job,
    canRun: permissions.canRun,
    canCancel,
    refresh(opts = {}) {
      if (!collectionId || !permissions.canRun) return;
      enqueue.mutate(
        { collectionId, tables: opts.tables, retryOf: opts.retryOf },
        { onSuccess: onQueued, onError: onError(translate("host:m_251e64498401")) },
      );
    },
    cancel() {
      if (job && canCancel)
        cancel.mutate(job.job_id, {
          onSuccess: () => onQueued(),
          onError: onError(translate("host:m_2a5d88777b6f")),
        });
    },
  };
}

export function BuildBanner({ build }: { build: CollectionBuild }) {
  useLocale();
  const reduceMotion = usePrefersReducedMotion();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!build.job) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [build.job]);
  const job = build.job;
  if (!job) return null;
  const total = job.progress?.total ?? 0;
  const done = job.progress?.done ?? 0;
  const kindText =
    job.kind === "publish"
      ? translate("common:codeRepo.datasetEditor.deployBuild")
      : translate("host:m_0468ee76ee3d");
  const percent = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-b px-4 py-2">

      <span className="sr-only" role="status" aria-live="polite">
        {kindText}{" "}
        {buildProgressText(
          { ...job, progress: { ...job.progress, current_started_at: null } } as typeof job,
          now,
        )}
      </span>
      <div className="flex items-center gap-2 text-xs">
        <Spinner aria-hidden="true" />
        <span className="font-medium" aria-hidden="true">
          {kindText}
        </span>
        <span className="text-muted-foreground" aria-hidden="true">
          {buildProgressText(job, now)}
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto h-6 text-xs"
          disabled={job.cancel_requested || !build.canCancel}
          title={!build.canCancel ? translate("common:settings.managementDenied") : undefined}
          onClick={build.cancel}
        >
          {job.cancel_requested
            ? translate("host:m_8a99be840844")
            : translate("host:m_2cd0f3be8738")}
        </Button>
      </div>
      <div className="bg-muted relative h-1 overflow-hidden rounded-full">
        {total ? (
          <div className="bg-primary h-full transition-[width]" style={{ width: `${percent}%` }} />
        ) : reduceMotion ? (

          <div className="bg-primary/40 h-full w-1/3" />
        ) : (

          <motion.div
            className="bg-primary/70 absolute inset-y-0 w-1/3 rounded-full"
            initial={{ left: "-33%" }}
            animate={{ left: "100%" }}
            transition={{ duration: 1.2, ease: "easeInOut", repeat: Infinity }}
          />
        )}
      </div>
      {job.follow?.waiting && (
        <p className="text-xs" data-testid="build-waiting">
          {job.follow.waiting}
        </p>
      )}
      <p className="text-muted-foreground text-[11px]">{translate("host:m_5dcac13f6f6c")}</p>
    </div>
  );
}

export function RefreshButton({
  build,
  tables,
  disabled,
  reason,
}: {
  build: CollectionBuild;
  tables: DatasetTableEntry[];
  disabled: boolean;
  reason?: string;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const { locale } = useLocale();
  const rows = refreshChoices(
    tables.map((t) => ({ ...t, name: localizedRecordField(t, "name", locale) })),
    picked,
    new Set(Object.keys(build.current?.tables ?? {})),
  );
  const nothing = rows.length === 0;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={translate("host:m_0468ee76ee3d")}
        title={nothing ? translate("host:m_f4df8a9676cd") : disabled ? reason : undefined}
        disabled={disabled || !build.canRun || nothing || build.busy}
        onClick={() => {
          setPicked(defaultRefreshPick(tables));
          setOpen(true);
        }}
      >
        {build.job?.kind === "refresh" ? <Spinner /> : <RefreshCw data-icon="inline-start" />}
        <span className="hidden sm:inline">{translate("host:m_0468ee76ee3d")}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{translate("host:m_0468ee76ee3d")}</DialogTitle>
            <DialogDescription>{translate("host:m_6b47f15513c4")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            {rows.map((row) => (
              <div key={row.id} className="flex items-start gap-2">
                <Checkbox
                  id={`refresh-${row.id}`}
                  checked={row.checked}
                  disabled={row.lockedBy !== null || row.missing}
                  onCheckedChange={(value) => {
                    const next = new Set(picked);
                    if (value) next.add(row.id);
                    else next.delete(row.id);
                    setPicked(next);
                  }}
                />
                <Label
                  htmlFor={`refresh-${row.id}`}
                  className="flex flex-col items-start gap-0.5 font-normal"
                >
                  {row.name}
                  {row.missing ? (
                    <span className="text-muted-foreground text-xs">
                      {translate("host:m_02c3887bd6ef")}
                    </span>
                  ) : row.lockedBy ? (
                    <span className="text-muted-foreground text-xs">
                      {translate("host:m_f08ff6e28553", { v0: row.lockedBy })}
                    </span>
                  ) : null}
                </Label>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {translate("host:m_2cd0f3be8738")}
            </Button>
            <Button
              disabled={disabled || !build.canRun || build.busy || !rows.some((r) => r.checked)}
              onClick={() => {
                build.refresh({ tables: rows.filter((r) => r.checked).map((r) => r.id) });
                setOpen(false);
              }}
            >
              {translate("host:m_50bce71a9f94")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function FailureNotice({
  build,
  names,
  onSelect,
}: {
  build: CollectionBuild;
  names: Record<string, string>;

  onSelect?: (table: string) => void;
}) {
  useLocale();
  const failure = build.failure;
  if (!failure || build.job) return null;
  const cancelled = failure.status === "cancelled";
  const failedTables = Object.entries(failure.failed_tables ?? {});

  const fromDeployment = failure.trigger === "publish";
  return (
    <Alert variant="destructive" className="shrink-0">
      <AlertDescription className="flex flex-col gap-1">
        <span>
          {build.current
            ? translate(cancelled ? "host:m_92a5ab60f2e5" : "host:m_faeeff115a46", {
                v0: failure.number,
                v1: build.current.number,
              })
            : translate(cancelled ? "host:m_38f7e0c0187c" : "host:m_770007b82339", {
                v0: failure.number,
              })}
        </span>
        {failedTables.length ? (
          <ul className="list-inside list-disc text-xs">
            {failedTables.map(([id, reason]) => (
              <li key={id}>
                {onSelect ? (
                  <button
                    type="button"
                    className="text-left underline-offset-2 hover:underline"
                    onClick={() => onSelect(id)}
                  >
                    {translate("host:m_ba72ae65445d", { v0: names[id] ?? id, v1: reason })}
                  </button>
                ) : (
                  translate("host:m_ba72ae65445d", { v0: names[id] ?? id, v1: reason })
                )}
              </li>
            ))}
          </ul>
        ) : failure.error ? (
          <span className="text-xs">{failure.error}</span>
        ) : null}
        {fromDeployment ? (
          <span className="text-xs">{translate("common:codeRepo.datasetEditor.redeployHint")}</span>
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            disabled={build.busy || !build.canRun}
            title={!build.canRun ? datasetPermissionHint("run") : undefined}
            onClick={() => build.refresh({ retryOf: failure.id, tables: [] })}
          >
            {translate("host:m_b6397951e63f")}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
