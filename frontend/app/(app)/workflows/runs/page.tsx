"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Square } from "lucide-react";
import { History } from "@/components/icons/animated";

import { RunDetailSheet } from "@/components/flow/run-detail-sheet";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCount, formatInstant } from "@/lib/format";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useCancelRun, useWorkflowRuns, useWorkflows } from "@/lib/hooks";

const ALL = "__all__";

const TRIGGER_LABEL: Record<string, string> = {
  get manual() {
    return translate("host:m_962f41ef825b");
  },
  get schedule() {
    return translate("host:m_6a2b5eb8d433");
  },
  get api() {
    return translate("host:m_c80d519245a7");
  },
};

function duration(started: string, finished: string | null | undefined): string {
  if (!finished) return translate("host:m_dc9591e56d50");
  const ms = new Date(finished).getTime() - new Date(started).getTime();
  if (Number.isNaN(ms)) return "—";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return translate("host:m_8e97467fb5ee", {
    v0: Math.floor(ms / 60000),
    v1: Math.round((ms % 60000) / 1000),
  });
}

function WorkflowRunsContent() {
  const { locale: uiLocale } = useLocale();

  const [workflowId, setWorkflowId] = useState(ALL);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const requestedRun = useSearchParams().get("run");
  const router = useRouter();
  useEffect(() => {
    if (requestedRun) setOpenRun(requestedRun);
  }, [requestedRun]);
  function openDetails(runId: string) {
    setOpenRun(runId);
    if (requestedRun && requestedRun !== runId)
      router.replace("/workflows/runs", { scroll: false });
  }
  const workflows = useWorkflows();
  const everyWorkflow = useWorkflows({ allSpaces: true });
  const runs = useWorkflowRuns(workflowId === ALL ? null : workflowId);
  const cancelRun = useCancelRun();

  const nameOf = new Map((everyWorkflow.data ?? []).map((w) => [w.id, w.name]));

  const openSpace = (everyWorkflow.data ?? []).find(
    (w) => w.id === runs.data?.find((run) => run.id === openRun)?.workflow_id,
  )?.space_id;

  const inScope = new Set((workflows.data ?? []).map((w) => w.id));
  const visibleRuns = (runs.data ?? []).filter(
    (run) => inScope.has(run.workflow_id) || !nameOf.has(run.workflow_id),
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title={translate("host:m_6e55e0f207bf")}
        description={translate("host:m_905346a93fd2")}
        actions={
          <Select value={workflowId} onValueChange={setWorkflowId}>
            <SelectTrigger size="sm" className="w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{translate("host:m_871e861429b2")}</SelectItem>
              {(workflows.data ?? []).map((w) => (
                <SelectItem key={w.id} value={w.id}>
                  {w.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          {runs.isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-9 w-full" />
              ))}
            </div>
          ) : visibleRuns.length === 0 ? (
            <Empty className="border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <History />
                </EmptyMedia>
                <EmptyTitle>{translate("host:m_35d7a7756ff2")}</EmptyTitle>
                <EmptyDescription> {translate("host:m_08b59a60f3da")} </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ScrollArea className="w-full">
              <Table
                containerClassName="w-max min-w-full overflow-x-visible"
                className="w-max min-w-full"
              >
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{translate("host:m_c71d0bca46eb")}</TableHead>
                    <TableHead>{translate("host:m_5f76b2bf82dd")}</TableHead>
                    <TableHead>{translate("host:m_250bf9d56316")}</TableHead>
                    <TableHead>{translate("host:m_6320b4a8722a")}</TableHead>
                    <TableHead>{translate("host:m_d2bb025a2e51")}</TableHead>
                    <TableHead>{translate("host:m_8d6d315ea308")}</TableHead>
                    <TableHead className="text-right">{translate("host:m_5c783c467965")}</TableHead>
                    <TableHead>{translate("host:m_a6f16c8ea872")}</TableHead>
                    <TableHead className="w-10" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleRuns.map((run) => (
                    <TableRow
                      key={run.id}
                      className="cursor-pointer"
                      onClick={() => openDetails(run.id)}
                    >
                      <TableCell className="text-sm">
                        <button
                          type="button"
                          className="text-left"
                          aria-label={translate("host:m_2e723dcf630c", {
                            v0: nameOf.get(run.workflow_id) ?? run.workflow_id,
                          })}
                        >
                          {nameOf.get(run.workflow_id) ?? run.workflow_id}
                        </button>
                      </TableCell>
                      <TableCell className="figure text-xs">
                        {run.version === 0 ? translate("host:m_2a2fd29bd27a") : `v${run.version}`}
                      </TableCell>
                      <TableCell className="text-sm">
                        {TRIGGER_LABEL[run.trigger_type] ?? run.trigger_type}
                        {run.until_node ? translate("host:m_9e0ea7e85d80") : ""}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={run.status} />
                      </TableCell>
                      <TableCell className="text-sm whitespace-nowrap">
                        {formatInstant(run.started_at)}
                      </TableCell>
                      <TableCell className="figure text-xs whitespace-nowrap">
                        {duration(run.started_at, run.finished_at)}
                      </TableCell>
                      <TableCell className="figure text-right text-xs">
                        {formatCount(run.rows_written)}
                      </TableCell>
                      <TableCell className="figure text-xs whitespace-nowrap">
                        {run.version_id ?? "—"}
                        {run.error ? (
                          <p className="text-destructive max-w-xs truncate text-xs">{run.error}</p>
                        ) : null}
                      </TableCell>
                      <TableCell>


                        {run.status === "running" ||
                        run.status === "queued" ||
                        run.status === "waiting" ? (
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={translate("host:m_ca4d973c0b00")}


                            title={
                              run.cancel_requested
                                ? translate("host:m_9c5b147cc970")
                                : translate("host:m_f2e3ea232540")
                            }
                            disabled={run.cancel_requested || cancelRun.isPending}
                            className="text-muted-foreground hover:text-destructive size-7"
                            onClick={(e) => {
                              e.stopPropagation();
                              cancelRun.mutate(run.id, {
                                onSuccess: () =>
                                  toast.info(translate("host:m_85993ad465f4"), {
                                    description: translate("host:m_2c2bec6badf8"),
                                  }),
                                onError: (error) =>
                                  toast.error(translate("host:m_d4530d9c44db"), {
                                    description:
                                      error instanceof Error ? error.message : String(error),
                                  }),
                              });
                            }}
                          >
                            <Square className="size-3.5" />
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <ScrollBar orientation="horizontal" />
            </ScrollArea>
          )}
        </CardContent>
      </Card>
      <RunDetailSheet
        runId={openRun}
        spaceId={openSpace}
        onClose={() => {
          setOpenRun(null);
          if (requestedRun) router.replace("/workflows/runs", { scroll: false });
        }}
      />
    </div>
  );
}

export default function WorkflowRunsPage() {
  const { locale: uiLocale } = useLocale();

  return (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      <WorkflowRunsContent />
    </Suspense>
  );
}
