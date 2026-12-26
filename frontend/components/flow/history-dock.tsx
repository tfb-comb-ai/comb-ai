"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect } from "react";
import { Maximize2, X } from "lucide-react";
import { RefreshCw } from "@/components/icons/animated";

import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { formatInstant } from "@/lib/format";
import { useRunDetail, useWorkflowRuns } from "@/lib/hooks";
import { cn } from "@/lib/utils";


export interface HistoryPick {
  runId: string | null;
  nodeId: string | null;
}

interface Props {
  workflowId: string;
  pick: HistoryPick;
  onPick: (next: HistoryPick) => void;
  onSelectNode: (id: string) => void;

  onClose?: () => void;
  onExpand?: () => void;
}










export function HistoryDock({ workflowId, pick, onPick, onSelectNode, onClose, onExpand }: Props) {
  const { locale: uiLocale } = useLocale();

  const runs = useWorkflowRuns(workflowId);
  const { runId, nodeId } = pick;
  const detail = useRunDetail(runId);


  useEffect(() => {
    if (!runId && runs.data?.length) onPick({ runId: runs.data[0].id, nodeId: null });
  }, [runs.data, runId, onPick]);

  const nodes = detail.data?.nodes ?? [];
  const node = nodes.find((n) => n.node_id === nodeId) ?? nodes[0] ?? null;

  return (
    <div
      data-slot="workspace-panel"
      data-panel-kind="results"
      className="bg-card flex h-64 shrink-0 border-t"
    >

      <div className="flex w-56 shrink-0 flex-col border-r">
        <div
          data-slot="workspace-panel-header"
          className="flex h-9 shrink-0 items-center gap-1 border-b px-3"
        >
          <span className="text-xs font-medium">{translate("host:m_37cdec47bd12")}</span>
          <Button
            variant="ghost"
            size="icon"
            className="ml-auto size-6"
            aria-label={translate("host:m_aee887434131")}
            onClick={() => void runs.refetch()}
          >
            <RefreshCw className={cn("size-3", runs.isFetching && "animate-spin")} />
          </Button>
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="p-1.5">
            {runs.isLoading ? <Skeleton className="h-8 w-full" /> : null}
            {!runs.isLoading && (runs.data ?? []).length === 0 ? (
              <p className="text-muted-foreground px-2 py-4 text-xs">
                {translate("host:m_e3f49d6c80d7")}
              </p>
            ) : null}
            {(runs.data ?? []).map((run) => (
              <button
                key={run.id}
                type="button"
                onClick={() => onPick({ runId: run.id, nodeId: null })}
                className={cn(
                  "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left",
                  run.id === runId ? "bg-sidebar-accent" : "hover:bg-muted/60",
                )}
              >
                <StatusBadge status={run.status} />
                <span className="figure truncate text-[11px]">{formatInstant(run.started_at)}</span>
                <span className="text-muted-foreground ml-auto shrink-0 text-[10px]">
                  {run.version === 0 ? translate("host:m_2a2fd29bd27a") : `v${run.version}`}
                </span>
              </button>
            ))}
          </div>
        </ScrollArea>
      </div>


      <div className="flex w-64 shrink-0 flex-col border-r">
        <div
          data-slot="workspace-panel-header"
          className="flex h-9 shrink-0 items-center border-b px-3"
        >
          <span className="text-xs font-medium">{translate("host:m_2410d860f093")}</span>
          <span className="figure text-muted-foreground ml-auto text-[10px]">
            {nodes.reduce((sum, n) => sum + (n.duration_ms ?? 0), 0)} ms
          </span>
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="p-1.5">
            {detail.isLoading ? <Skeleton className="h-8 w-full" /> : null}
            {nodes.map((n) => (
              <button
                key={n.node_id}
                type="button"
                onClick={() => {
                  onPick({ runId, nodeId: n.node_id });
                  onSelectNode(n.node_id);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left",
                  n.node_id === node?.node_id ? "bg-sidebar-accent" : "hover:bg-muted/60",
                )}
              >
                <StatusBadge status={n.status} />
                <span className="truncate text-[11px]">
                  {localizedRecordField(n, "label", uiLocale)}
                </span>
                <span className="figure text-muted-foreground ml-auto shrink-0 text-[10px]">
                  {n.row_count == null ? "" : translate("host:m_013f8092e7ca", { v0: n.row_count })}
                  {n.duration_ms ?? 0} ms
                </span>
              </button>
            ))}
          </div>
        </ScrollArea>
      </div>


      <div className="flex min-w-0 flex-1 flex-col">
        <div
          data-slot="workspace-panel-header"
          className="flex h-9 shrink-0 items-center gap-2 border-b px-3"
        >
          <span className="text-xs font-medium">
            {node ? node.label : translate("host:m_979a332955c8")}
          </span>
          {onExpand ? (
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto h-6 px-1.5 text-xs"
              onClick={onExpand}
            >
              <Maximize2 className="size-3" />
              {translate("host:m_bc22d3e7ea73")}
            </Button>
          ) : null}
          {onClose ? (
            <Button
              variant="ghost"
              size="icon"
              className={cn("size-6", !onExpand && "ml-auto")}
              aria-label={translate("host:m_eb85d29b08b6")}
              onClick={onClose}
            >
              <X className="size-3.5" />
            </Button>
          ) : null}
        </div>
        <ScrollArea className="min-h-0 flex-1">
          {!node ? (
            <p className="text-muted-foreground p-3 text-xs">{translate("host:m_f1125ad05700")}</p>
          ) : (
            <div className="space-y-2 p-3">
              {node.error ? (
                <p className="text-destructive figure text-[11px] leading-snug">{node.error}</p>
              ) : (
                <p className="text-muted-foreground text-[11px]">
                  {node.note || translate("host:m_e7d6e9bd7665")}
                </p>
              )}
              {(node.sample ?? []).length > 0 ? (
                <pre className="bg-muted/40 figure rounded-sm p-2 text-[10px] leading-relaxed">
                  {JSON.stringify(node.sample, null, 2)}
                </pre>
              ) : null}
            </div>
          )}
          <ScrollBar orientation="horizontal" />
        </ScrollArea>
      </div>
    </div>
  );
}
