"use client";







import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { useSpace } from "@/components/space-provider";
import { useDatasetNames } from "@/components/tasks/schedule-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import type { TaskRun, TaskRunPage, TaskSchedule } from "@/lib/contracts.gen";
import { useWhoAmI } from "@/lib/hooks";
import { useSpaces } from "@/lib/space-hooks";
import {
  ACTIVE,
  describeSchedule,
  duration,
  formatTime,
  runStatusLabel,
  statusTone,
  triggerLabel,
} from "@/lib/tasks";
import { cn } from "@/lib/utils";

export function useOverviewAllowed(): boolean {
  const me = useWhoAmI().data;
  return me?.role === "admin" && me.tenant_id === "default";
}

function Status({ status }: { status: TaskRun["status"] }) {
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
      {runStatusLabel(status)}
    </Badge>
  );
}

export function AllSpacesOverview({ onExit }: { onExit: () => void }) {
  useLocale();
  const current = useSpace().current;
  const spaces = useSpaces();
  const names = useDatasetNames();
  const spaceName = (id: string | null | undefined) =>
    id ? (spaces.data?.find((s) => s.id === id)?.name ?? id) : "—";
  const target = (row: { kind: string; target_id: string }) =>
    row.kind === "environment"
      ? translate("host:m_2cf1808491ee")
      : (names.get(row.target_id) ?? row.target_id);

  const schedules = useQuery({
    queryKey: ["task-schedules", "all"],
    queryFn: ({ signal }) => api.get<TaskSchedule[]>("/tasks/schedules", signal),
  });
  const runs = useInfiniteQuery({
    queryKey: ["task-runs", "all"],
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams();
      params.set("since", new Date(Date.now() - 7 * 86400_000).toISOString());
      if (pageParam) params.set("cursor", pageParam);
      return api.get<TaskRunPage>(`/tasks/runs?${params}`, signal);
    },
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    refetchInterval: (query) =>
      query.state.data?.pages.some((p) => p.items.some((r) => ACTIVE.includes(r.status)))
        ? 10_000
        : false,
  });
  const items = runs.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="mx-auto grid max-w-6xl gap-4 p-4" data-testid="task-center-all">
      <div>
        <h1 className="text-lg font-semibold">
          {translate("host:m_3c39e9bde120")} · {translate("host:m_7bf030709161")}
        </h1>
        <p className="text-muted-foreground text-sm">{translate("host:m_daf9c55dd135")}</p>
        {current && (
          <Button size="sm" variant="outline" className="mt-2" onClick={onExit}>
            {current.name}
          </Button>
        )}
      </div>
      <section className="grid gap-2">
        <h2 className="font-medium">{translate("host:m_3c39e9bde120")}</h2>
        {schedules.isLoading ? (
          <p className="text-muted-foreground p-4 text-sm">{translate("host:m_03ddcecd6af0")}</p>
        ) : !schedules.data?.length ? (
          <p className="text-muted-foreground rounded-md border border-dashed p-8 text-center text-sm">
            {translate("host:m_f872f7a9c011")}
          </p>
        ) : (
          <Table data-testid="task-schedules-all">
            <TableHeader>
              <TableRow>
                <TableHead>{translate("host:m_3347e052c0f1")}</TableHead>
                <TableHead>{translate("host:m_53f92c063963")}</TableHead>
                <TableHead>{translate("host:m_98cbdc548557")}</TableHead>
                <TableHead>{translate("host:m_bdedfc1bb069")}</TableHead>
                <TableHead>{translate("host:m_97a579c26a4d")}</TableHead>
                <TableHead>{translate("host:m_aafffc93dd05")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {schedules.data.map((row) => (
                <TableRow key={row.id} className={cn(!row.enabled && "opacity-60")}>
                  <TableCell>{spaceName(row.space_id)}</TableCell>
                  <TableCell className="font-medium">{target(row)}</TableCell>
                  <TableCell>
                    {describeSchedule(row)}
                    <span className="text-muted-foreground ml-1 text-xs">{row.timezone}</span>
                  </TableCell>
                  <TableCell>
                    {row.enabled && row.trigger_mode !== "upstream"
                      ? formatTime(row.next_fire_at)
                      : "—"}
                  </TableCell>
                  <TableCell>
                    {row.last_status ? (
                      <Status status={row.last_status} />
                    ) : (
                      <span className="text-muted-foreground text-xs">
                        {translate("host:m_02d9adc19d26")}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>{formatTime(row.data_as_of)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
      <section className="grid gap-2">
        <h2 className="font-medium">{translate("host:m_17337902d692")}</h2>
        {runs.isLoading ? (
          <p className="text-muted-foreground p-4 text-sm">{translate("host:m_03ddcecd6af0")}</p>
        ) : items.length === 0 ? (
          <p className="text-muted-foreground rounded-md border border-dashed p-8 text-center text-sm">
            {translate("host:m_5f1b2d1b3772")}
          </p>
        ) : (
          <Table data-testid="task-runs-all">
            <TableHeader>
              <TableRow>
                <TableHead>{translate("host:m_3347e052c0f1")}</TableHead>
                <TableHead>{translate("host:m_53f92c063963")}</TableHead>
                <TableHead>{translate("host:m_6320b4a8722a")}</TableHead>
                <TableHead>{translate("host:m_3c7b79b73494")}</TableHead>
                <TableHead>{translate("host:m_d2bb025a2e51")}</TableHead>
                <TableHead>{translate("host:m_e77e3d58b0dc")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((run) => (
                <TableRow key={run.id}>
                  <TableCell>{spaceName(run.space_id)}</TableCell>
                  <TableCell className="font-medium" title={run.reason ?? undefined}>
                    {target(run)}
                  </TableCell>
                  <TableCell>
                    <Status status={run.status} />
                  </TableCell>
                  <TableCell>{triggerLabel(run.trigger)}</TableCell>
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
      </section>
    </div>
  );
}
