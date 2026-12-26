"use client";
import { UserRef } from "@/components/user-ref";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { Fragment, useState } from "react";
import Link from "next/link";
import { ChevronDown, ExternalLink, ListChecks, Square } from "lucide-react";
import { toast } from "sonner";

import { RunDetailSheet } from "@/components/flow/run-detail-sheet";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Job } from "@/lib/contracts.gen";
import { formatCount, formatInstant } from "@/lib/format";
import { useCancelJob, useJobs } from "@/lib/hooks";
import { cn } from "@/lib/utils";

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

const KIND_LABEL: Record<Job["kind"], string> = {
  get workflow() {
    return translate("host:m_c71d0bca46eb");
  },
  get export() {
    return translate("host:m_658a062de235");
  },
  get landing() {
    return translate("host:m_ba28c763d8ae");
  },
  get dataset() {
    return translate("host:m_cf93c46e2af9");
  },
};







function elapsed(job: Job): string {
  const from = job.started_at ?? job.queued_at;
  const to = job.finished_at ? new Date(job.finished_at).getTime() : Date.now();
  const ms = to - new Date(from).getTime();
  if (Number.isNaN(ms) || ms < 0) return "—";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return translate("host:m_8e97467fb5ee", {
    v0: Math.floor(ms / 60000),
    v1: Math.round((ms % 60000) / 1000),
  });
}

function WorkflowRunRow({
  run,
  grouped,
  onOpen,
}: {
  run: Job;
  grouped: boolean;
  onOpen: (id: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <TableRow data-run-id={run.id}>
      <TableCell
        className={cn("text-xs", grouped ? "text-muted-foreground pl-8" : "text-foreground")}
      >
        {grouped ? translate("host:m_c7d4a22e47ca") : translate("host:m_00120c0591c9")}
      </TableCell>
      <TableCell className={grouped ? "pl-8" : undefined}>
        <span className="block max-w-64 truncate text-sm">
          {localizedRecordField(run, "title", uiLocale)}
        </span>
        <span className="text-muted-foreground block max-w-64 truncate text-xs" title={run.id}>
          {" "}
          {translate("host:m_45a7d3d347a2")}
          {run.id}
        </span>
      </TableCell>
      <TableCell>
        <StatusBadge status={run.status ?? ""} />
      </TableCell>
      <TableCell className="text-xs">
        {TRIGGER_LABEL[run.trigger_type ?? ""] ?? run.trigger_type ?? "—"} ·{" "}
        {run.version === 0 ? translate("host:m_2a2fd29bd27a") : `v${run.version ?? "—"}`}
      </TableCell>
      <TableCell className="text-xs whitespace-nowrap">{formatInstant(run.queued_at)}</TableCell>
      <TableCell className="text-xs whitespace-nowrap">
        {formatInstant(run.finished_at ?? run.queued_at)}
      </TableCell>
      <TableCell className="text-xs">
        <UserRef id={run.actor_id} />
      </TableCell>
      <TableCell className="figure text-xs whitespace-nowrap">
        {elapsed(run)} {translate("host:m_f96294132da4")} {formatCount(run.rows_written ?? 0)}{" "}
        {translate("host:m_4cc7b00050cb")}{" "}
        {run.version_id ? (
          <span className="text-muted-foreground block">
            {translate("host:m_a6f16c8ea872")} {run.version_id}
          </span>
        ) : null}
      </TableCell>
      <TableCell>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onOpen(run.id)}
          aria-label={translate("host:m_233833feb975", {
            v0: run.title,
            v1: run.version ?? translate("host:m_4d8c1c5b4283"),
          })}
        >
          {" "}
          {translate("host:m_659875587949")}{" "}
        </Button>
      </TableCell>
    </TableRow>
  );
}

export default function JobsPage() {
  const { locale: uiLocale } = useLocale();

  const [view, setView] = useState<"active" | "done">("done");
  const [kind, setKind] = useState<string>(ALL);
  const [workflowId, setWorkflowId] = useState(ALL);
  const [summaryMode, setSummaryMode] = useState(true);
  const [expandedWorkflow, setExpandedWorkflow] = useState<string | null>(null);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const jobs = useJobs(view, kind === ALL ? undefined : (kind as Job["kind"]));
  const cancel = useCancelJob();

  const items = jobs.data?.items ?? [];
  const grouped = new Map<string, Job[]>();
  if (view === "done") {
    for (const job of items) {
      if (job.kind !== "workflow") continue;
      const id = job.workflow_id ?? job.title;
      const runs = grouped.get(id);
      if (runs) runs.push(job);
      else grouped.set(id, [job]);
    }
  }
  const startedAt = (job: Job) => new Date(job.queued_at).getTime();
  const workflows = Array.from(grouped.entries()).map(
    ([id, runs]) => [id, runs.sort((a, b) => startedAt(b) - startedAt(a))] as const,
  );
  const otherItems = items.filter((job) => job.kind !== "workflow");
  const doneRows: (
    | { type: "workflow"; id: string; runs: Job[]; at: number }
    | { type: "run"; job: Job; at: number }
    | { type: "job"; job: Job; at: number }
  )[] = (
    summaryMode
      ? [
          ...workflows
            .filter(([id]) => workflowId === ALL || workflowId === id)
            .map(([id, runs]) => ({ type: "workflow" as const, id, runs, at: startedAt(runs[0]) })),
          ...(workflowId === ALL
            ? otherItems.map((job) => ({ type: "job" as const, job, at: startedAt(job) }))
            : []),
        ]
      : items
          .filter((job) => workflowId === ALL || job.workflow_id === workflowId)
          .map((job) => ({
            type: job.kind === "workflow" ? ("run" as const) : ("job" as const),
            job,
            at: startedAt(job),
          }))
  ).sort((a, b) => b.at - a.at);

  return (
    <div className="space-y-4">
      <PageHeader
        title={translate("host:m_a053c08d6de4")}
        description={translate("host:m_eaca522fbee9")}
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="bg-muted inline-flex rounded-md p-0.5">
          {(
            [
              [
                "active",
                translate("host:m_05c9496f709b", {
                  v0: jobs.data ? ` (${jobs.data.active_count})` : "",
                }),
              ],
              ["done", translate("host:m_f28461bb49c8")],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setView(value)}
              className={cn(
                "rounded-sm px-3 py-1 text-sm transition-colors",
                view === value
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <Select
          value={kind}
          onValueChange={(value) => {
            setKind(value);
            setWorkflowId(ALL);
            setExpandedWorkflow(null);
          }}
        >
          <SelectTrigger className="w-40" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{translate("host:m_267c4a7a86dd")}</SelectItem>
            {(Object.keys(KIND_LABEL) as Job["kind"][]).map((k) => (
              <SelectItem key={k} value={k}>
                {KIND_LABEL[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {view === "done" && workflows.length > 0 && kind !== "export" && kind !== "landing" ? (
          <Select value={workflowId} onValueChange={setWorkflowId}>
            <SelectTrigger className="w-48" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{translate("host:m_871e861429b2")}</SelectItem>
              {workflows.map(([id, runs]) => (
                <SelectItem key={id} value={id}>
                  {localizedRecordField(runs[0], "title", uiLocale)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}

        {view === "done" ? (
          <Button
            variant="outline"
            size="sm"
            aria-pressed={!summaryMode}
            onClick={() => setSummaryMode(!summaryMode)}
          >
            {summaryMode ? translate("host:m_99a46ab8e0cd") : translate("host:m_20ac23a43133")}
          </Button>
        ) : null}

        {view === "active" ? (
          <span className="text-muted-foreground text-xs">{translate("host:m_a131c8aa97fa")}</span>
        ) : (
          <span className="text-muted-foreground text-xs">{translate("host:m_ea3e1f92d7ec")}</span>
        )}
      </div>

      <Card>
        <CardContent className="p-0">
          {jobs.isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-8 w-full" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <Empty className="py-14">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ListChecks />
                </EmptyMedia>
                <EmptyTitle>
                  {view === "active"
                    ? translate("host:m_3e056418b8f3")
                    : translate("host:m_11d939c3e9d3")}
                </EmptyTitle>
                <EmptyDescription>
                  {view === "active"
                    ? translate("host:m_5fae3782f48b")
                    : translate("host:m_cf45ebbb5586")}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : view === "done" ? (
            <ScrollArea className="w-full">
              <Table
                containerClassName="w-max min-w-full overflow-x-visible"
                className="w-max min-w-full"
              >
                <TableHeader>
                  <TableRow>
                    <TableHead>{translate("host:m_ba40014ff496")}</TableHead>
                    <TableHead>{translate("host:m_da50f1f940b0")}</TableHead>
                    <TableHead>{translate("host:m_6320b4a8722a")}</TableHead>
                    <TableHead>{translate("host:m_418a1191dd3d")}</TableHead>
                    <TableHead>{translate("host:m_d2bb025a2e51")}</TableHead>
                    <TableHead>{translate("host:m_c0b3fbff51cc")}</TableHead>
                    <TableHead>{translate("host:m_eeaabdf69ce2")}</TableHead>
                    <TableHead>{translate("host:m_919e219ff0e0")}</TableHead>
                    <TableHead className="w-20" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {doneRows.map((entry) =>
                    entry.type === "workflow" ? (
                      <Fragment key={entry.id}>
                        <TableRow className="bg-muted/30" data-group-id={entry.id}>
                          <TableCell className="text-sm">
                            {translate("host:m_c71d0bca46eb")}
                          </TableCell>
                          <TableCell>
                            <button
                              type="button"
                              aria-expanded={expandedWorkflow === entry.id}
                              aria-label={translate("host:m_a38f09356090", {
                                v0: entry.runs[0].title,
                              })}
                              onClick={() =>
                                setExpandedWorkflow(expandedWorkflow === entry.id ? null : entry.id)
                              }
                              className="flex max-w-72 items-center gap-2 text-left font-medium hover:underline"
                            >
                              <ChevronDown
                                className={cn(
                                  "size-4 shrink-0 transition-transform",
                                  expandedWorkflow !== entry.id && "-rotate-90",
                                )}
                              />
                              <span className="truncate">
                                {localizedRecordField(entry.runs[0], "title", uiLocale)}
                              </span>
                            </button>
                            <span
                              className="text-muted-foreground ml-6 block max-w-64 truncate text-xs"
                              title={entry.id}
                            >
                              {entry.id}
                            </span>
                          </TableCell>
                          <TableCell>
                            <StatusBadge status={entry.runs[0].status ?? ""} />
                          </TableCell>
                          <TableCell className="figure text-xs">
                            {entry.runs[0].version === 0
                              ? translate("host:m_2a2fd29bd27a")
                              : translate("host:m_95b93cc51da9", {
                                  v0: entry.runs[0].version ?? "—",
                                })}
                          </TableCell>
                          <TableCell className="text-xs whitespace-nowrap">
                            {formatInstant(entry.runs[0].queued_at)}
                          </TableCell>
                          <TableCell className="text-xs whitespace-nowrap">
                            {formatInstant(entry.runs[0].finished_at ?? entry.runs[0].queued_at)}
                          </TableCell>
                          <TableCell className="text-xs">
                            <UserRef id={entry.runs[0].actor_id} />
                          </TableCell>
                          <TableCell className="figure text-xs">
                            {" "}
                            {translate("host:m_d987053fb587")} {entry.runs.length}{" "}
                            {translate("host:m_b2c456aee1ff")}{" "}
                          </TableCell>
                          <TableCell />
                        </TableRow>
                        {expandedWorkflow === entry.id &&
                          entry.runs.map((run) => (
                            <WorkflowRunRow key={run.id} run={run} grouped onOpen={setOpenRun} />
                          ))}
                      </Fragment>
                    ) : entry.type === "run" ? (
                      <WorkflowRunRow
                        key={entry.job.id}
                        run={entry.job}
                        grouped={false}
                        onOpen={setOpenRun}
                      />
                    ) : (
                      <TableRow
                        key={`${entry.job.kind}:${entry.job.id}`}
                        data-job-id={entry.job.id}
                      >
                        <TableCell className="text-sm">{KIND_LABEL[entry.job.kind]}</TableCell>
                        <TableCell className="max-w-64 truncate text-sm">
                          {localizedRecordField(entry.job, "title", uiLocale)}
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={entry.job.status ?? ""} />
                        </TableCell>
                        <TableCell className="text-xs">—</TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          {formatInstant(entry.job.queued_at)}
                        </TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          {formatInstant(entry.job.finished_at ?? entry.job.queued_at)}
                        </TableCell>
                        <TableCell className="text-xs">
                          <UserRef id={entry.job.actor_id} />
                        </TableCell>
                        <TableCell className="figure text-xs">{elapsed(entry.job)}</TableCell>
                        <TableCell>
                          {entry.job.detail_href ? (
                            <Button asChild variant="ghost" size="sm">
                              <Link href={entry.job.detail_href}>
                                <ExternalLink className="size-3.5" />{" "}
                                {translate("host:m_979a332955c8")}{" "}
                              </Link>
                            </Button>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ),
                  )}
                </TableBody>
              </Table>
              <ScrollBar orientation="horizontal" />
            </ScrollArea>
          ) : (
            <ScrollArea className="w-full">
              <Table
                containerClassName="w-max min-w-full overflow-x-visible"
                className="w-max min-w-full"
              >
                <TableHeader>
                  <TableRow>
                    <TableHead>{translate("host:m_ba40014ff496")}</TableHead>
                    <TableHead>{translate("host:m_d44e9b3d3b31")}</TableHead>
                    <TableHead>{translate("host:m_6320b4a8722a")}</TableHead>
                    <TableHead>{translate("host:m_0c04098e48ab")}</TableHead>
                    <TableHead>{translate("host:m_07c8087580f5")}</TableHead>
                    <TableHead>{translate("host:m_827286bc6f29")}</TableHead>
                    <TableHead>{translate("host:m_8ee12e2310d9")}</TableHead>
                    <TableHead>{translate("host:m_daede9881787")}</TableHead>
                    <TableHead className="w-20" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((job) => (
                    <TableRow key={`${job.kind}:${job.id}`}>
                      <TableCell className="text-sm whitespace-nowrap">
                        {KIND_LABEL[job.kind]}
                      </TableCell>
                      <TableCell className="max-w-56 truncate text-sm">
                        {localizedRecordField(job, "title", uiLocale)}
                      </TableCell>
                      <TableCell>
                        {job.kind === "workflow" ? (
                          <button
                            type="button"
                            onClick={() => setOpenRun(job.id)}
                            aria-label={translate("host:m_f4277a9734ba", { v0: job.title })}
                            title={translate("host:m_f89c1ac122d2")}
                            className="inline-flex rounded-sm hover:opacity-75 focus-visible:outline-2 focus-visible:outline-offset-2"
                          >
                            <StatusBadge status={job.status ?? ""} />
                          </button>
                        ) : (
                          <StatusBadge status={job.status ?? ""} />
                        )}
                      </TableCell>
                      <TableCell className="figure text-xs whitespace-nowrap">
                        {job.lane || "—"}
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        <UserRef id={job.actor_id} />
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        {formatInstant(job.queued_at)}
                      </TableCell>
                      <TableCell className="figure text-xs whitespace-nowrap">
                        {elapsed(job)}
                      </TableCell>
                      <TableCell className="max-w-72 text-xs">
                        {job.error ? (
                          <span className="text-destructive line-clamp-2">{job.error}</span>
                        ) : (
                          <span className="text-muted-foreground">{job.note || "—"}</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-0.5">
                          <StopButton
                            job={job}
                            pending={
                              cancel.isPending &&
                              cancel.variables?.id === job.id &&
                              cancel.variables?.kind === job.kind
                            }
                            onStop={() =>
                              cancel.mutate(
                                { kind: job.kind, id: job.id },
                                {
                                  onSuccess: () => toast.info(translate("host:m_85993ad465f4")),
                                  onError: (error) =>
                                    toast.error(translate("host:m_d4530d9c44db"), {
                                      description: String(error),
                                    }),
                                },
                              )
                            }
                          />
                          {job.detail_href && job.kind !== "workflow" ? (
                            <Button
                              asChild
                              variant="ghost"
                              size="icon"
                              className="text-muted-foreground hover:text-foreground size-7"
                            >
                              <Link
                                href={job.detail_href}
                                aria-label={translate("host:m_979a332955c8")}
                                title={translate("host:m_979a332955c8")}
                              >
                                <ExternalLink className="size-3.5" />
                              </Link>
                            </Button>
                          ) : null}
                        </div>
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
      <RunDetailSheet runId={openRun} onClose={() => setOpenRun(null)} />
    </div>
  );
}





function StopButton({ job, pending, onStop }: { job: Job; pending: boolean; onStop: () => void }) {
  const { locale: uiLocale } = useLocale();

  const active = job.status === "queued" || job.status === "running";
  if (!active) return null;

  const button = (
    <Button
      variant="ghost"
      size="icon"
      aria-label={translate("host:m_ca4d973c0b00")}
      disabled={!job.cancellable || pending}
      onClick={onStop}
      className="text-muted-foreground hover:text-destructive size-7"
    >
      <Square className="size-3.5" />
    </Button>
  );
  if (job.cancellable) return button;
  return (
    <Tooltip>

      <TooltipTrigger asChild>
        <span className="inline-flex">{button}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">
        {job.uncancellable_reason || translate("host:m_aedabbaaaae3")}
      </TooltipContent>
    </Tooltip>
  );
}
