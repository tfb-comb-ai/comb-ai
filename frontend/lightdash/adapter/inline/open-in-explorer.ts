

import type { NativeQueryRequest } from "@/lib/contracts.gen";
import { getLocale } from "@/i18n/runtime";
import { hostBackend, type Backend } from "../api/backend";
import { compileChart } from "./compile";
import { loadTarget } from "./explore-meta";
import { filtersFromNative } from "./filters-from-native";
import { fromNative } from "./from-native";
import type { ChartSpec } from "./spec";

export type ExploreHandoff = {

  path: string;

  params: string;

  dropped: number;
};



export async function buildChartVersion(
  request: NativeQueryRequest,
  chart: ChartSpec,
  owner: string,
  backend: Backend = hostBackend,
) {
  const target = await loadTarget(backend, owner, request.model_id, request.view, getLocale());
  if (request.overlay || request.post)
    throw new Error(
      "这张图用了对比计算列（本期、对比期、差值……），探索页里没有它们，暂时不能在探索中打开",
    );

  if (request.join)
    throw new Error(
      "这张图关联了一张数据表（表里的列、按表的列重新汇总），探索页里没有它们，暂时不能在探索中打开",
    );
  const mapped = fromNative(request, target);
  const { filters, dropped } = filtersFromNative(
    ((request.query as { filters?: unknown[] }).filters ?? []) as unknown[],
    target,
  );
  const compiled = compileChart(chart, { memberToField: mapped.memberToField });
  const version = {
    tableName: target.explore.name,
    metricQuery: { ...mapped.metricQuery, filters, metricOverrides: compiled.metricOverrides },
    chartConfig: compiled.chartConfig,
    tableConfig: { columnOrder: mapped.fieldIds },
    ...(compiled.pivotDimensions.length
      ? { pivotConfig: { columns: compiled.pivotDimensions } }
      : {}),
  };
  return { target, version, dropped };
}

export async function buildExploreHandoff(
  request: NativeQueryRequest,
  chart: ChartSpec,
  owner: string,
  backend: Backend = hostBackend,
): Promise<ExploreHandoff> {
  const { target, version, dropped } = await buildChartVersion(request, chart, owner, backend);
  return {
    path: `/projects/_/tables/${encodeURIComponent(target.explore.name)}`,
    params: new URLSearchParams({ create_saved_chart_version: JSON.stringify(version) }).toString(),
    dropped,
  };
}
