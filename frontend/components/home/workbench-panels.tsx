"use client";

import { useQuery } from "@tanstack/react-query";
import { translate } from "@/i18n/runtime";
import {
  AppWindow,
  ArrowUpRight,
  CircleCheck,
  FileChartColumn,
  Box,
  LayoutDashboard,
  Table2,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";

import { iconForTab } from "@/components/page-tabs";
import { useSpace } from "@/components/space-provider";
import { StatusBadge } from "@/components/status-badge";
import { NotebookCell } from "@/components/ui/notebook-cell";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import { localizedRecordField } from "@/i18n/record-text";
import { api } from "@/lib/api";
import type {
  DatasetSpec,
  LibraryItem,
  LibraryPage,
  PublishedSemanticModel,
  SyncRunSummary,
  WorkflowSummary,
} from "@/lib/contracts.gen";
import { formatCount, formatRelative } from "@/lib/format";
import { displayTabLabel, type PageTab } from "@/lib/page-tabs";
import { currentSpaceFirst, spaceSuffix } from "@/lib/model-space";
import { inSpace } from "@/lib/space-scope";
import { cn } from "@/lib/utils";









const DAY = 24 * 3600_000;



export function usePublishedModels() {
  const space = useSpace().current?.id;
  return useQuery({

    queryKey: ["published-workbench-models"],
    queryFn: () => api.request<PublishedSemanticModel[]>("/semantic-models/published"),

    select: (list) => currentSpaceFirst(list, space),
  });
}

export function useRecentFiles() {
  const space = useSpace().current?.id;
  return useQuery({
    queryKey: ["home-recent-files", space],

    queryFn: () =>
      api.request<LibraryPage>(
        `/spaces/${space}/files?` + new URLSearchParams({ recursive: "true", limit: "200" }),
      ),
    enabled: Boolean(space),
    retry: false,
    select: (page) => {
      const files = page.items.filter((item) => item.kind !== "folder");
      return {
        files,

        more: page.total > page.items.length,
        recent: [...files].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 4),
      };
    },
  });
}



function SoftNote({ children }: { children: React.ReactNode }) {
  return <p className="text-muted-foreground px-3 py-4 text-sm">{children}</p>;
}

function RowSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-1 px-1">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-2.5 py-2">
          <Skeleton className="size-8 rounded-lg" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3.5 w-1/2" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

function PanelLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="text-primary text-xs font-medium hover:underline">
      {children}
    </Link>
  );
}

const rowClass =
  "hover:bg-muted/60 focus-visible:bg-muted/60 group flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm transition-colors outline-none";

function RowIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="bg-accent text-accent-foreground flex size-8 shrink-0 items-center justify-center rounded-lg">
      <Icon className="size-4" />
    </span>
  );
}

const reveal =
  "text-muted-foreground size-4 shrink-0 translate-y-0.5 -translate-x-1 opacity-0 transition-[opacity,transform] duration-200 ease-[var(--ease-out)] group-hover:translate-0 group-hover:opacity-100 group-focus-visible:translate-0 group-focus-visible:opacity-100";



export type Stat = {
  key: string;
  label: string;
  value: string;
  hint: React.ReactNode;
  href: string;
};

export function StatStrip({ stats }: { stats: Stat[] }) {
  return (
    <div className="bg-card rounded-[2px] border border-(--rule,var(--border))">
      <div
        className={cn(
          "grid divide-x divide-dashed divide-[color-mix(in_srgb,var(--muted-foreground)_30%,transparent)] max-sm:grid-cols-2 max-sm:divide-y-0",
          stats.length === 4
            ? "sm:grid-cols-4"
            : stats.length === 3
              ? "sm:grid-cols-3"
              : "grid-cols-2",
        )}
      >
        {stats.map((stat) => (
          <Link
            key={stat.key}
            href={stat.href}
            className="hover:bg-muted/50 focus-visible:bg-muted/50 flex min-w-0 flex-col gap-0.5 px-4 py-3.5 transition-colors outline-none max-sm:nth-[n+3]:border-t"
          >
            <span className="minimal-label">{stat.label}</span>
            <span className="figure mt-1 text-[1.75rem] leading-tight font-medium tracking-tight">
              {stat.value}
            </span>
            <span className="text-muted-foreground truncate text-xs">{stat.hint}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}



export function ModelsPanel() {
  const { locale } = useLocale();
  const models = usePublishedModels();
  return (
    <NotebookCell
      label={translate("host:m_194fda9b716d")}
      action={<PanelLink href="/explore">{translate("host:m_f528a1013edc")}</PanelLink>}
      bodyClassName="px-1 pt-1 pb-2"
    >
      {models.isPending ? (
        <RowSkeleton />
      ) : models.isError ? (
        <SoftNote>{translate("host:m_1b03898f3531")}</SoftNote>
      ) : models.data.length === 0 ? (
        <SoftNote>{translate("host:m_33859a5af34b")}</SoftNote>
      ) : (
        <ul>
          {models.data.slice(0, 4).map((model) => {
            const view = model.members[0];
            const measures = model.members.reduce((n, v) => n + v.measures.length, 0);
            const dimensions = model.members.reduce((n, v) => n + v.dimensions.length, 0);
            return (
              <li key={model.id}>
                <Link
                  href={`/explore?model=${encodeURIComponent(model.id)}${view ? `&view=${encodeURIComponent(view.name)}` : ""}`}
                  className={rowClass}
                >
                  <RowIcon icon={Box} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      {localizedRecordField(model, "name", locale)}
                      {spaceSuffix(model)}
                    </span>
                    <span className="text-muted-foreground block truncate text-xs">
                      {translate("host:m_026958e9bec4", {
                        v0: model.members.length,
                        v1: measures,
                        v2: dimensions,
                      })}
                    </span>
                  </span>
                  <span className="text-primary flex shrink-0 items-center gap-1 text-xs font-medium">
                    {translate("host:m_590a4e600ccb")}
                    <ArrowUpRight className="size-3.5" />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </NotebookCell>
  );
}



const kindIcon: Record<string, LucideIcon> = {
  chart: FileChartColumn,
  dashboard: LayoutDashboard,
  graphic: FileChartColumn,
  perspective: Table2,
  dataapp: AppWindow,
};
const kindLabel = (kind: string) =>
  kind === "chart"
    ? translate("host:m_8cb443ab8379")
    : kind === "dashboard"
      ? translate("host:m_0072da457a09")
      : kind === "graphic"
        ? translate("host:m_999a7229a7f5")
        : kind === "perspective"
          ? translate("host:m_2efef4fbaf59")
          : kind === "dataapp"
            ? translate("host:m_78e74838ab3d")
            : kind;

function ReportRow({ item }: { item: LibraryItem }) {
  const Icon = kindIcon[item.kind] ?? FileChartColumn;
  const folder = item.path.includes("/") ? item.path.slice(0, item.path.lastIndexOf("/")) : "";
  return (
    <li>
      <Link href={`/reports?file=${encodeURIComponent(item.id)}`} className={rowClass}>
        <RowIcon icon={Icon} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{item.name}</span>
          <span className="text-muted-foreground block truncate text-xs">
            {kindLabel(item.kind)}
            {folder ? ` · ${folder}` : ""}
          </span>
        </span>
        {item.published_version ? (
          <StatusBadge status="success">{translate("host:m_d334724d6b2f")}</StatusBadge>
        ) : (
          <StatusBadge status="skipped">{translate("host:m_2a2fd29bd27a")}</StatusBadge>
        )}
        <span className="text-muted-foreground w-16 shrink-0 text-right text-xs">
          {formatRelative(item.updated_at)}
        </span>
      </Link>
    </li>
  );
}

export function ReportsPanel() {
  const files = useRecentFiles();
  return (
    <NotebookCell
      label={translate("host:m_24bf1c192ae8")}
      action={<PanelLink href="/reports">{translate("host:m_97515fe90029")}</PanelLink>}
      bodyClassName="px-1 pt-1 pb-2"
    >
      {files.isPending ? (
        <RowSkeleton />
      ) : files.isError ? (
        <SoftNote>{translate("host:m_0ec2d5a4e817")}</SoftNote>
      ) : files.data.recent.length === 0 ? (
        <SoftNote>{translate("host:m_26e3eced1b67")}</SoftNote>
      ) : (
        <ul>
          {files.data.recent.map((item) => (
            <ReportRow key={item.id} item={item} />
          ))}
        </ul>
      )}
    </NotebookCell>
  );
}




function niceMax(value: number) {
  if (value <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(value));
  const unit = [1, 2, 5, 10].find((u) => u * pow >= value) ?? 10;
  return unit * pow;
}

type Series = { id: string; name: string; color: string; days: number[] };







function buildSeries(runs: SyncRunSummary[], days = 14): { series: Series[]; labels: string[] } {
  const keys = Array.from({ length: days }, (_, i) =>
    new Date(Date.now() - (days - 1 - i) * DAY).toLocaleDateString("sv-SE"),
  );
  const ok: number[] = Array(days).fill(0);
  const failed: number[] = Array(days).fill(0);
  for (const run of runs) {
    const slot = keys.indexOf(
      new Date(run.finished_at ?? run.started_at).toLocaleDateString("sv-SE"),
    );
    if (slot < 0) continue;
    if (run.status === "success") ok[slot] += 1;
    else if (run.status === "failed") failed[slot] += 1;
  }
  return {
    series: [
      { id: "ok", name: translate("host:m_053461ce86d2"), color: "var(--success)", days: ok },
      {
        id: "failed",
        name: translate("host:m_28384d7afd2e"),
        color: "var(--destructive)",
        days: failed,
      },
    ],
    labels: [keys[0].slice(5), keys[days - 1].slice(5)],
  };
}

function RunsChart({ series, labels }: { series: Series[]; labels: string[] }) {
  const W = 420,
    H = 132,
    left = 34,
    top = 6,
    bottom = 18;
  const days = series[0].days.length;
  const totals = Array.from({ length: days }, (_, d) => series.reduce((n, s) => n + s.days[d], 0));
  const max = niceMax(Math.max(...totals));
  const plotH = H - top - bottom;
  const step = (W - left - 4) / days;
  const bar = Math.min(16, step - 4);
  return (
    <div className="px-4">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={translate("host:m_4e52d8fd824d")}
        className="w-full"
      >
        {[...new Set([0, Math.ceil(max / 2), max])].map((tick) => {
          const y = top + plotH - (tick / max) * plotH;
          return (
            <g key={tick}>
              <line x1={left} x2={W} y1={y} y2={y} className="stroke-border" strokeWidth={1} />
              <text
                x={left - 6}
                y={y + 3.5}
                textAnchor="end"
                fontSize={10.5}
                className="fill-muted-foreground"
              >
                {tick}
              </text>
            </g>
          );
        })}
        {Array.from({ length: days }, (_, d) => {
          let y = top + plotH;
          return series.map((s) => {
            const h = (s.days[d] / max) * plotH;
            if (!h) return null;
            y -= h;
            return (
              <rect
                key={`${d}-${s.id}`}
                x={left + d * step + (step - bar) / 2}
                y={y}
                width={bar}
                height={Math.max(h - 1, 1)}
                rx={2}
                style={{ fill: s.color }}
              />
            );
          });
        })}
        <text x={left + step / 2} y={H - 3} fontSize={10.5} className="fill-muted-foreground">
          {labels[0]}
        </text>
        <text
          x={W - 4}
          y={H - 3}
          textAnchor="end"
          fontSize={10.5}
          className="fill-muted-foreground"
        >
          {labels[1]}
        </text>
      </svg>
      <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 pt-1.5 text-xs">
        {series.map((s) => (
          <li key={s.id} className="flex items-center gap-1.5">
            <i className="size-2.5 rounded-[3px]" style={{ background: s.color }} />
            {s.name}
          </li>
        ))}
      </ul>
    </div>
  );
}


export function useAdminOverview(enabled: boolean) {
  const space = useSpace().current?.id;
  const { locale } = useLocale();
  const runs = useQuery({
    queryKey: ["runs", "all"],
    queryFn: () => api.request<SyncRunSummary[]>("/admin/runs"),
    enabled,
    retry: false,
  });
  const datasets = useQuery({
    queryKey: ["datasets", { uploadedOnly: false }],
    queryFn: () => api.request<DatasetSpec[]>("/datasets"),
    select: (list) => list.filter((d) => inSpace(d.space_id, space)),
    enabled,
    retry: false,
  });
  const workflows = useQuery({
    queryKey: ["workflows"],
    queryFn: () => api.request<WorkflowSummary[]>("/flows"),
    select: (list) => list.filter((w) => inSpace(w.space_id, space)),
    enabled,
    retry: false,
  });
  const names = new Map(
    (datasets.data ?? []).map((d) => [d.id, localizedRecordField(d, "name", locale)]),
  );
  const nameOf = (id: string) => names.get(id) || id;
  return { runs, datasets, workflows, nameOf };
}

export function RunsPanel({
  runs,
  nameOf,
}: {
  runs: ReturnType<typeof useAdminOverview>["runs"];
  nameOf: (id: string) => string;
}) {
  const built = runs.data ? buildSeries(runs.data) : null;
  const hasBars = built?.series.some((s) => s.days.some(Boolean));
  return (
    <NotebookCell
      label={translate("host:m_ba28c763d8ae")}
      action={translate("host:m_4065b11ca4f2")}
      bodyClassName="px-0 pt-1 pb-2"
    >
      {runs.isPending ? (
        <div className="px-4">
          <Skeleton className="h-32 w-full" />
        </div>
      ) : runs.isError ? (
        <SoftNote>{translate("host:m_a2b97b2daaf4")}</SoftNote>
      ) : (
        <>
          {built && hasBars ? (
            <RunsChart series={built.series} labels={built.labels} />
          ) : (
            <SoftNote>{translate("host:m_8f4f3d432051")}</SoftNote>
          )}
          <ul className="mt-2 px-1">
            {runs.data.slice(0, 4).map((run) => (
              <li
                key={run.id}
                className="grid grid-cols-[minmax(0,1fr)_auto_4rem_5rem] items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs"
              >
                <span className="truncate text-sm font-medium">{nameOf(run.source_id)}</span>
                <StatusBadge status={run.status} />
                <span className="figure text-right">
                  {run.status === "success" ? formatCount(run.rows_written) : "—"}
                </span>
                <span className="text-muted-foreground text-right">
                  {formatRelative(run.finished_at ?? run.started_at)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </NotebookCell>
  );
}



export type Attention = { key: string; title: string; detail: string; href: string };


export function attentionItems(
  runs: SyncRunSummary[] | undefined,
  workflows: WorkflowSummary[] | undefined,
  nameOf: (id: string) => string,
): Attention[] {
  const items: Attention[] = [];
  const latest = new Map<string, SyncRunSummary>();
  for (const run of runs ?? []) {
    const seen = latest.get(run.source_id);
    if (!seen || run.started_at > seen.started_at) latest.set(run.source_id, run);
  }
  for (const run of latest.values()) {
    if (run.status !== "failed" || Date.now() - new Date(run.started_at).getTime() > DAY) continue;
    items.push({
      key: `run:${run.id}`,
      title: translate("host:m_e295ea14d04c", { v0: nameOf(run.source_id) }),
      detail: run.error || translate("host:m_fd498a6225bb"),
      href: "/admin/runs",
    });
  }
  for (const flow of workflows ?? []) {
    if (flow.last_run_status !== "failed") continue;
    items.push({
      key: `flow:${flow.id}`,
      title: translate("host:m_d33dc926fe13", { v0: flow.name }),
      detail: translate("host:m_b9c3d38ac026", { v0: formatRelative(flow.last_run_at) }),
      href: `/workflows/edit?id=${encodeURIComponent(flow.id)}`,
    });
  }
  return items;
}

export function AttentionPanel({ items, ready }: { items: Attention[]; ready: boolean }) {
  return (
    <NotebookCell
      label={translate("host:m_f121ab742cef")}
      action={
        <>{ready && items.length ? translate("host:m_c846aa8a5cde", { v0: items.length }) : ""}</>
      }
      bodyClassName="flex flex-col gap-2 px-3 pt-1 pb-2"
    >
      {!ready ? (
        <Skeleton className="h-12 w-full" />
      ) : items.length === 0 ? (
        <p className="text-muted-foreground flex items-center gap-2 px-0.5 py-1 text-sm">
          <CircleCheck className="text-success size-4 shrink-0" />
          {translate("host:m_d0f87f1369b7")}
        </p>
      ) : (
        items.slice(0, 3).map((item) => (
          <Link
            key={item.key}
            href={item.href}
            className="bg-destructive/8 hover:bg-destructive/12 focus-visible:bg-destructive/12 flex gap-2.5 rounded-lg px-3 py-2.5 transition-colors outline-none"
          >
            <TriangleAlert className="text-destructive mt-0.5 size-4 shrink-0" />
            <span className="min-w-0">
              <span className="block text-sm font-medium">{item.title}</span>
              <span className="text-muted-foreground line-clamp-2 text-xs">{item.detail}</span>
            </span>
          </Link>
        ))
      )}
    </NotebookCell>
  );
}



export function OpenedPanel({ tabs }: { tabs: PageTab[] }) {
  if (tabs.length === 0) return null;
  return (
    <NotebookCell
      label={translate("host:m_940b9ff033a2")}
      action={<>{translate("host:m_1ad0de2ea00c", { v0: tabs.length })}</>}
      bodyClassName="px-1 pt-1 pb-2"
    >
      <ul>
        {tabs.map((tab) => {
          const Icon = iconForTab(tab);
          return (
            <li key={tab.path}>
              <Link href={tab.path} className={rowClass}>
                {Icon ? <Icon className="text-muted-foreground size-4 shrink-0" /> : null}
                <span className="min-w-0 flex-1 truncate font-medium">{displayTabLabel(tab)}</span>
                <ArrowUpRight className={reveal} />
              </Link>
            </li>
          );
        })}
      </ul>
    </NotebookCell>
  );
}
