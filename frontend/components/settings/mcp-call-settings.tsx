"use client";








import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { EChartsOption } from "echarts";
import dynamic from "next/dynamic";
import { Fragment, useMemo, useState } from "react";

import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChartContainer } from "@/components/ui/chart";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UserRef } from "@/components/user-ref";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import { chartTheme } from "@/lib/chart-theme";
import type { McpCallDetail, McpCallEntry, McpCallPage, McpCallSummary } from "@/lib/contracts.gen";
import { formatInstant } from "@/lib/format";

const ReactECharts = dynamic(() => import("echarts-for-react"), {
  ssr: false,
  loading: () => <Skeleton className="h-56 w-full" />,
});

type GroupBy = "user" | "day" | "model" | "tool";
type Filter = { by: GroupBy; key: string; label: string } | null;
export type McpCallMode = "mine" | "manage";


const RANGES = [
  ["1", "host:m_ab2c18802e55"],
  ["7", "host:m_2b39b90c0558"],
  ["30", "host:m_c5f1c28c0d5f"],
] as const;

const SCOPE_TEXT: Record<string, string> = {
  tenant: "host:m_868212c56cef",
  spaces: "host:m_1ffc01e1a4a6",
  self: "host:m_7d73d4e88d59",
};

const VIA_TEXT: Record<string, string> = {
  assistant: "host:m_bfb597e05c02",
  oauth: "host:m_09a1b407cfd4",
  pat: "host:m_704e6ae12b41",
  login: "host:m_5e7a349f963e",
};

const STATUS_TEXT: Record<string, string> = {
  ok: "host:m_053461ce86d2",
  empty: "host:m_e892e62af349",
  error: "host:m_01ad2bc5d2bf",
  timeout: "host:m_e512cf016f96",
};

const TAB_TEXT: Record<GroupBy, string> = {
  user: "host:m_79fab3cc2de2",
  day: "host:m_e12978bbcbcb",
  model: "host:m_19e7c0223eb5",
  tool: "host:m_f37dc858228a",
};

function ms(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${value} ms`;
}


function dayWindow(key: string): { from: string; to: string } {
  const start = new Date(`${key}T00:00:00`);
  return {
    from: start.toISOString(),
    to: new Date(start.getTime() + 86400_000 - 1).toISOString(),
  };
}

function DayTrend({ summary }: { summary: McpCallSummary }) {
  const config = useMemo(
    () => ({
      calls: { label: translate("host:m_aaf803e22bc4"), color: "var(--chart-1)" },
      errors: { label: translate("host:m_01ad2bc5d2bf"), color: "var(--destructive)" },
    }),
    [],
  );
  const option = useMemo<EChartsOption>(
    () => ({
      color: chartTheme(config).color,
      grid: { left: 48, right: 16, top: 24, bottom: 32 },
      legend: { top: 0, right: 0 },
      tooltip: { trigger: "axis" },
      xAxis: { type: "category", data: summary.rows.map((r) => r.key) },
      yAxis: {
        type: "value",
        minInterval: 1,
        splitLine: { lineStyle: { color: "var(--border)" } },
      },
      series: [
        {
          name: translate("host:m_aaf803e22bc4"),
          type: "bar",
          barMaxWidth: 32,
          data: summary.rows.map((r) => r.calls),
          animation: false,
        },
        {
          name: translate("host:m_01ad2bc5d2bf"),
          type: "line",
          data: summary.rows.map((r) => r.errors),
          animation: false,
        },
      ],
    }),
    [summary, config],
  );
  return (
    <ChartContainer config={config} className="h-56 w-full" data-testid="mcp-calls-trend">
      <ReactECharts
        option={option}
        opts={{ renderer: "svg" }}
        style={{ height: "100%", width: "100%" }}
      />
    </ChartContainer>
  );
}

function CallDetail({ row, base }: { row: McpCallEntry; base: URLSearchParams }) {
  const params = new URLSearchParams();
  if (base.get("mine")) params.set("mine", "true");
  const detail = useQuery({
    queryKey: ["mcp-calls", "one", row.id, params.toString()],
    queryFn: ({ signal }) => api.get<McpCallDetail>(`/admin/mcp-calls/${row.id}?${params}`, signal),
  });
  const block = (title: string, value: unknown, cut: boolean, testId: string) => (
    <div className="min-w-0 space-y-1">
      <div className="flex items-center gap-2 font-medium">
        {title}
        {cut && (
          <Badge variant="outline" className="rounded-sm text-[10px]">
            {translate("host:m_d3bde0a9b604")}
          </Badge>
        )}
      </div>
      <pre
        className="bg-background max-h-80 overflow-auto rounded border p-2 font-mono whitespace-pre-wrap"
        data-testid={testId}
      >
        {value == null ? "—" : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
  return (
    <div className="space-y-2">
      <div className="text-muted-foreground font-mono">
        request_id {row.request_id}
        {row.client_id ? ` · client ${row.client_id}` : ""}
        {row.error_code ? ` · ${row.error_code}` : ""}
      </div>
      {row.error && <div className="text-destructive">{row.error}</div>}
      {detail.error ? (
        <p className="text-destructive">{String(detail.error)}</p>
      ) : detail.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {block(
            translate("host:m_faaeed56625e"),
            detail.data.arguments,
            detail.data.arguments_truncated ?? false,
            "mcp-call-arguments",
          )}
          {block(
            translate("host:m_1d0f87003fef"),
            detail.data.result,
            detail.data.result_truncated ?? false,
            "mcp-call-result",
          )}
        </div>
      )}
    </div>
  );
}

export function McpCallSettings({
  mode = "mine",
  space,
}: {
  mode?: McpCallMode;

  space?: string;
}) {
  useLocale();
  const tabs: GroupBy[] = mode === "mine" ? ["day", "model", "tool"] : ["user", "day", "model"];
  const [range, setRange] = useState("7");
  const [groupBy, setGroupBy] = useState<GroupBy>(tabs[0]);
  const [filter, setFilter] = useState<Filter>(null);
  const [open, setOpen] = useState<number | null>(null);


  const since = useMemo(
    () => new Date(Date.now() - Number(range) * 86400_000).toISOString().slice(0, 13) + ":00:00Z",
    [range],
  );
  const base = useMemo(() => {
    const params = new URLSearchParams({ from: since });
    if (mode === "mine") params.set("mine", "true");
    if (space) params.set("space", space);
    return params;
  }, [since, mode, space]);
  const filterParams = useMemo(() => {
    const params = new URLSearchParams(base);
    if (filter?.by === "day") {
      const { from, to } = dayWindow(filter.key);
      params.set("from", from);
      params.set("to", to);
    } else if (filter) params.set(filter.by, filter.key);
    return params;
  }, [base, filter]);

  const summary = useQuery({
    queryKey: ["mcp-calls", "summary", base.toString(), groupBy],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams(base);
      params.set("group_by", groupBy);
      return api.get<McpCallSummary>(`/admin/mcp-calls/summary?${params}`, signal);
    },
  });
  const detail = useInfiniteQuery({
    queryKey: ["mcp-calls", "detail", filterParams.toString()],
    initialPageParam: null as number | null,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams(filterParams);
      if (pageParam) params.set("before", String(pageParam));
      return api.get<McpCallPage>(`/admin/mcp-calls?${params}`, signal);
    },
    getNextPageParam: (last) => last.next_cursor ?? null,
  });
  const items = detail.data?.pages.flatMap((page) => page.items) ?? [];
  const scope = summary.data?.scope ?? detail.data?.pages[0]?.scope;
  const description =
    mode === "mine" ? "host:m_5afe958e6211" : space ? "host:m_7f4356d79646" : "host:m_afe7d8a368ef";

  return (
    <div className="space-y-6">
      <PageHeader title={translate("host:m_9f304093e3f4")} description={translate(description)} />
      <div className="flex flex-wrap items-center gap-3">
        <Select value={range} onValueChange={setRange}>
          <SelectTrigger className="w-40" aria-label={translate("host:m_07eb730af899")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RANGES.map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {translate(label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {scope && (
          <span className="text-muted-foreground text-sm" data-testid="mcp-calls-scope">
            {translate(SCOPE_TEXT[scope] ?? SCOPE_TEXT.self)}
          </span>
        )}
      </div>

      <section className="space-y-3">
        <Tabs value={groupBy} onValueChange={(value) => setGroupBy(value as GroupBy)}>
          <TabsList>
            {tabs.map((tab) => (
              <TabsTrigger key={tab} value={tab}>
                {translate(TAB_TEXT[tab])}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {summary.error ? (
          <p className="text-destructive text-sm">{String(summary.error)}</p>
        ) : summary.isPending ? (
          <Skeleton className="h-32 w-full" />
        ) : !summary.data.rows.length ? (
          <p className="text-muted-foreground text-sm">{translate("host:m_5fa1de51a33f")}</p>
        ) : (
          <>
            {groupBy === "day" && <DayTrend summary={summary.data} />}
            <Table data-testid="mcp-calls-summary">
              <TableHeader>
                <TableRow>
                  <TableHead>{translate("host:m_d44e9b3d3b31")}</TableHead>
                  <TableHead className="w-24 text-right">
                    {translate("host:m_aaf803e22bc4")}
                  </TableHead>
                  <TableHead className="w-20 text-right">
                    {translate("host:m_01ad2bc5d2bf")}
                  </TableHead>
                  <TableHead className="w-28 text-right">
                    {translate("host:m_fa1901d7406e")}
                  </TableHead>
                  <TableHead className="w-28 text-right">
                    {translate("host:m_7a4c5459e138")}
                  </TableHead>
                  <TableHead className="w-44">{translate("host:m_c7ca79caf924")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summary.data.rows.map((row) => {
                  const label = row.label || row.key;
                  const active = filter?.by === groupBy && filter.key === row.key;
                  return (
                    <TableRow
                      key={row.key}
                      className="cursor-pointer"
                      data-state={active ? "selected" : undefined}
                      onClick={() => {
                        setOpen(null);
                        setFilter(active ? null : { by: groupBy, key: row.key, label });
                      }}
                    >
                      <TableCell className="max-w-80 truncate">
                        {groupBy === "user" ? (
                          <UserRef id={row.key} name={row.label} plain />
                        ) : (
                          label
                        )}
                        {row.label && row.label !== row.key && (
                          <span className="text-muted-foreground ml-2 font-mono text-xs">
                            {row.key}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="figure text-right">{row.calls}</TableCell>
                      <TableCell className="figure text-right">
                        {row.errors ? <span className="text-destructive">{row.errors}</span> : 0}
                      </TableCell>
                      <TableCell className="figure text-right">{ms(row.p50_ms)}</TableCell>
                      <TableCell className="figure text-right">{ms(row.p90_ms)}</TableCell>
                      <TableCell className="figure text-xs">{formatInstant(row.last_at)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-medium">{translate("host:m_d00bfaacc9b1")}</h3>
          {filter && (
            <Badge variant="secondary" className="gap-1">
              {filter.label}
              <button
                type="button"
                className="hover:text-foreground ml-1"
                aria-label={translate("host:m_657d9cbf45ec")}
                onClick={() => setFilter(null)}
              >
                ×
              </button>
            </Badge>
          )}
        </div>
        {detail.error ? (
          <p className="text-destructive text-sm">{String(detail.error)}</p>
        ) : detail.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : !items.length ? (
          <p className="text-muted-foreground text-sm">{translate("host:m_5fa1de51a33f")}</p>
        ) : (
          <Table data-testid="mcp-calls-detail">
            <TableHeader>
              <TableRow>
                <TableHead className="w-44">{translate("host:m_8b6ff498515b")}</TableHead>
                <TableHead>{translate("host:m_0d0e1a86b3aa")}</TableHead>
                <TableHead>{translate("host:m_a488e93d69cc")}</TableHead>
                <TableHead>{translate("host:m_5ca6730d4415")}</TableHead>
                <TableHead>{translate("host:m_11d8fa3c6a71")}</TableHead>
                <TableHead className="w-16 text-right">
                  {translate("host:m_b64884b06989")}
                </TableHead>
                <TableHead className="w-20 text-right">
                  {translate("host:m_e77e3d58b0dc")}
                </TableHead>
                <TableHead className="w-28">{translate("host:m_bb7ef73495dd")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((row) => (
                <Fragment key={row.id}>
                  <TableRow
                    className="cursor-pointer"
                    data-testid="mcp-call-row"
                    onClick={() => setOpen(open === row.id ? null : row.id)}
                  >
                    <TableCell className="figure text-xs">
                      {formatInstant(row.occurred_at)}
                    </TableCell>
                    <TableCell className="max-w-40 truncate">
                      <UserRef id={row.actor_id} name={row.actor_name} plain />
                    </TableCell>
                    <TableCell className="text-xs">
                      {translate(VIA_TEXT[row.via] ?? VIA_TEXT.login)}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{row.tool}</TableCell>
                    <TableCell className="max-w-56 truncate text-xs">
                      {row.model_id ? row.model_name || row.model_id : "—"}
                      {row.view ? ` · ${row.view}` : ""}
                    </TableCell>
                    <TableCell className="figure text-right">
                      {row.rows ?? "—"}
                      {row.truncated ? "+" : ""}
                    </TableCell>
                    <TableCell className="figure text-right">{ms(row.duration_ms)}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          row.status === "error" || row.status === "timeout"
                            ? "destructive"
                            : "outline"
                        }
                        className="rounded-sm text-[10px]"
                      >
                        {translate(STATUS_TEXT[row.status] ?? STATUS_TEXT.error)}
                      </Badge>
                    </TableCell>
                  </TableRow>
                  {open === row.id && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={8} className="bg-muted/40 text-xs whitespace-normal">
                        <CallDetail row={row} base={base} />
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        )}
        {detail.hasNextPage && (
          <Button
            variant="outline"
            size="sm"
            disabled={detail.isFetchingNextPage}
            onClick={() => void detail.fetchNextPage()}
          >
            {translate("host:m_af90a08fec8e")}
          </Button>
        )}
      </section>
    </div>
  );
}
