




import { t } from "@/lib/perf/text";
import { usesComputedColumns } from "@/lib/perf/try-variants";
import { toCubeExplore } from "./cube/explore";
import { filtersFromNative } from "./inline/filters-from-native";
import { fromNative } from "./inline/from-native";
import { previewExploreName, type PreviewSource } from "./preview";
import type { NativeQueryRequest } from "@/lib/contracts.gen";

type Node = { member?: string; operator?: string; values?: unknown[]; and?: Node[]; or?: Node[] };
type TimeDimension = { dimension: string; granularity?: string; dateRange?: unknown };

export type PreviewHandoff = {

  path: string;

  search: string;

  dropped: number;
};





function rangeFilters(timeDimensions: TimeDimension[]): { filters: Node[]; dropped: number } {
  const filters: Node[] = [];
  let dropped = 0;
  for (const { dimension, dateRange } of timeDimensions) {
    if (dateRange === undefined || dateRange === null) continue;
    if (Array.isArray(dateRange) && dateRange.length === 2)
      filters.push({ member: dimension, operator: "inDateRange", values: [...dateRange] });
    else dropped += 1;
  }
  return { filters, dropped };
}

export function previewHandoff(
  source: PreviewSource,
  request: NativeQueryRequest,
  spaceId: string,
): PreviewHandoff {

  if (usesComputedColumns(request)) throw new Error(t.bringBackBlocked());
  const view = source.model.members.find((v) => v.name === request.view);
  if (!view) throw new Error(`试查询的预览产物里没有视图 ${request.view}`);
  const name = previewExploreName(source.model.id, view.name);
  const base = toCubeExplore(source.model, view);
  base.explore.name = name;
  const mapped = fromNative(request, base);
  const query = request.query as { filters?: unknown[]; timeDimensions?: TimeDimension[] };
  const ranges = rangeFilters(query.timeDimensions ?? []);
  const { filters, dropped } = filtersFromNative(
    [...(query.filters ?? []), ...ranges.filters],
    mapped.target,
  );
  const version = {
    tableName: name,
    metricQuery: { ...mapped.metricQuery, exploreName: name, filters },
    chartConfig: { type: "table", config: {} },
    tableConfig: { columnOrder: mapped.fieldIds },
  };
  return {
    path: `/projects/${spaceId}/tables/${encodeURIComponent(name)}`,
    search: new URLSearchParams({ create_saved_chart_version: JSON.stringify(version) }).toString(),
    dropped: dropped + ranges.dropped,
  };
}
