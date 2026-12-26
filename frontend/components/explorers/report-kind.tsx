"use client";









import {
  AppWindow,
  ChartArea,
  ChartColumn,
  ChartColumnBig,
  ChartLine,
  ChartNoAxesColumnDecreasing,
  ChartNoAxesCombined,
  ChartPie,
  ChartScatter,
  CodeXml,
  FileChartColumn,
  Folder,
  Gauge,
  GitFork,
  Hash,
  LayoutDashboard,
  LayoutGrid,
  Table,
  Table2,
  type LucideIcon,
} from "lucide-react";
import { translate } from "@/i18n/runtime";
import type { LibraryItem } from "@/lib/contracts.gen";
import { cn } from "@/lib/utils";

type Kind = LibraryItem["kind"];

const KIND_ICONS: Record<Kind, LucideIcon> = {
  folder: Folder,
  chart: ChartColumnBig,
  dashboard: LayoutDashboard,
  perspective: Table2,
  graphic: FileChartColumn,
  dataapp: AppWindow,
};
const KIND_TONES: Record<Kind, string> = {
  folder: "text-muted-foreground",
  chart: "text-blue-600 dark:text-blue-400",
  dashboard: "text-violet-600 dark:text-violet-400",
  perspective: "text-cyan-600 dark:text-cyan-400",
  graphic: "text-fuchsia-600 dark:text-fuchsia-400",
  dataapp: "text-orange-600 dark:text-orange-400",
};

const CHART_ICONS: Record<string, LucideIcon> = {
  bar: ChartColumn,
  line: ChartLine,
  area: ChartArea,
  scatter: ChartScatter,
  mixed: ChartNoAxesCombined,
  pie: ChartPie,
  table: Table,
  big_number: Hash,
  treemap: LayoutGrid,
  gauge: Gauge,
  funnel: ChartNoAxesColumnDecreasing,
  sankey: GitFork,
  custom: CodeXml,
};
const CHART_LABELS: Record<string, string> = {
  bar: "common:chartBar",
  line: "common:chartLine",
  area: "common:chartArea",
  scatter: "common:chartScatter",
  mixed: "common:chartMixed",
  pie: "common:chartPie",
  table: "common:chartTable",
  big_number: "common:chartBigNumber",
  treemap: "common:chartTreemap",
  gauge: "common:chartGauge",
  funnel: "common:chartFunnel",
  sankey: "common:chartSankey",
  custom: "common:chartCustom",
};

export const reportKindTone = (kind: Kind): string => KIND_TONES[kind];
export const reportKindIcon = (kind: Kind): LucideIcon => KIND_ICONS[kind];

export function reportKindLabel(kind: Kind): string {
  switch (kind) {
    case "folder":
      return translate("host:m_7c7802d8adae");
    case "graphic":
      return translate("host:m_999a7229a7f5");
    case "chart":
      return translate("host:m_8cb443ab8379");
    case "dashboard":
      return translate("host:m_0072da457a09");
    case "dataapp":
      return translate("common:reportDataApp");
    default:
      return translate("host:m_2efef4fbaf59");
  }
}


export function chartTypeLabel(item: Pick<LibraryItem, "kind" | "chart_type">): string | null {
  const key = item.kind === "chart" && item.chart_type ? CHART_LABELS[item.chart_type] : undefined;
  return key ? translate(key) : null;
}


export function reportTypeText(item: Pick<LibraryItem, "kind" | "chart_type">): string {
  const style = chartTypeLabel(item);
  return style ? `${reportKindLabel(item.kind)} · ${style}` : reportKindLabel(item.kind);
}

export function ReportKindIcon({
  item,
  className,
}: {
  item: Pick<LibraryItem, "kind" | "chart_type">;
  className?: string;
}) {
  const Icon =
    (item.kind === "chart" && CHART_ICONS[item.chart_type ?? ""]) || KIND_ICONS[item.kind];
  return <Icon aria-hidden className={cn("size-4 shrink-0", KIND_TONES[item.kind], className)} />;
}


export function reportContentText(item: LibraryItem): string | null {
  if (item.kind === "dashboard" && item.tile_count != null)
    return translate("common:reportTiles", { count: item.tile_count });
  if (item.kind === "chart" && item.metric_count != null && item.dimension_count != null)
    return translate("common:reportFieldCounts", {
      metrics: item.metric_count,
      dimensions: item.dimension_count,
    });
  return null;
}
