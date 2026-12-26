"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { History } from "@/components/icons/animated";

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
import { formatCount, formatInstant, formatVersionId } from "@/lib/format";
import { useRuns, useDatasets } from "@/lib/hooks";

const ALL = "__all__";

const TRIGGER_LABEL: Record<string, string> = {
  get scheduled() {
    return translate("host:m_6a2b5eb8d433");
  },
  get manual() {
    return translate("host:m_962f41ef825b");
  },
  get backfill() {
    return translate("host:m_ba5e1c266d1e");
  },
};


function duration(started: string, finished: string | null): string {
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

export default function RunsPage() {
  const { locale: uiLocale } = useLocale();

  const [sourceId, setSourceId] = useState<string>(ALL);
  const sources = useDatasets();
  const { data, isLoading } = useRuns(sourceId === ALL ? null : sourceId);

  return (
    <div className="space-y-4">
      <PageHeader
        title={translate("host:m_6e55e0f207bf")}
        description={translate("host:m_386c5d860369")}
        actions={
          <Select value={sourceId} onValueChange={setSourceId}>
            <SelectTrigger size="sm" className="w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{translate("host:m_f2d58e4a6576")}</SelectItem>
              {(sources.data ?? []).map((spec) => (
                <SelectItem key={spec.id} value={spec.id}>
                  {spec.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          {isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-9 w-full" />
              ))}
            </div>
          ) : (data ?? []).length === 0 ? (
            <Empty className="border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <History />
                </EmptyMedia>
                <EmptyTitle>{translate("host:m_35d7a7756ff2")}</EmptyTitle>
                <EmptyDescription> {translate("host:m_a4649417f859")} </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ScrollArea className="w-full">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{translate("host:m_186be2232e2c")}</TableHead>
                    <TableHead>{translate("host:m_6320b4a8722a")}</TableHead>
                    <TableHead>{translate("host:m_250bf9d56316")}</TableHead>
                    <TableHead>{translate("host:m_d2bb025a2e51")}</TableHead>
                    <TableHead>{translate("host:m_8d6d315ea308")}</TableHead>
                    <TableHead className="text-right">{translate("host:m_b4588d032129")}</TableHead>
                    <TableHead className="text-right">{translate("host:m_5c783c467965")}</TableHead>
                    <TableHead>{translate("host:m_a6f16c8ea872")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(data ?? []).map((run) => (
                    <TableRow key={run.id}>
                      <TableCell className="figure text-xs">{run.source_id}</TableCell>
                      <TableCell>
                        <StatusBadge status={run.status} />
                      </TableCell>
                      <TableCell className="text-sm">
                        {TRIGGER_LABEL[run.trigger_type] ?? run.trigger_type}
                      </TableCell>
                      <TableCell className="text-sm whitespace-nowrap">
                        {formatInstant(run.started_at)}
                      </TableCell>
                      <TableCell className="figure text-xs whitespace-nowrap">
                        {duration(run.started_at, run.finished_at)}
                      </TableCell>
                      <TableCell className="figure text-right text-xs">
                        {formatCount(run.rows_fetched)}
                      </TableCell>
                      <TableCell className="figure text-right text-xs">
                        {formatCount(run.rows_written)}
                      </TableCell>
                      <TableCell className="figure text-xs whitespace-nowrap">
                        {run.version_id ? formatVersionId(run.version_id) : "—"}
                        {run.error ? (
                          <p className="text-destructive max-w-xs truncate text-xs font-normal">
                            {run.error}
                          </p>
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
    </div>
  );
}
