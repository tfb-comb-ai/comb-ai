
import {
  derivePivotConfigurationFromChart,
  normalizeIndexColumns,
  type ChartConfig,
  type ItemsMap,
  type MetricQuery,
  type ResultColumns,
  type ResultRow,
} from "@lightdash/common";
import type { NativeQueryRequest, NativeQueryResult } from "@/lib/contracts.gen";
import { ApiError } from "@/lib/api";
import { translate } from "@/i18n/runtime";
import type { Backend } from "../api/backend";
import { pivotRows } from "../cube/pivot";

const DEFAULT_LIMIT = 1000;


export const isForbidden = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 403;


export async function fetchRows(backend: Backend, request: NativeQueryRequest) {
  const limit = request.query.limit ?? DEFAULT_LIMIT;
  const rows: Record<string, unknown>[] = [];
  let cursor: string | null | undefined = null;
  do {
    const page: NativeQueryResult = await backend.send<NativeQueryResult>("POST", "/query", {
      ...request,
      cursor,
    });
    rows.push(...page.data);
    cursor = page.next_cursor;
  } while (cursor && rows.length < limit);
  return { rows: rows.slice(0, limit), more: !!cursor || rows.length > limit };
}


export function distinctValues(rows: ResultRow[], fieldId: string): unknown[] {
  const seen = new Set<unknown>();
  for (const row of rows) {
    const raw = row[fieldId]?.value.raw;
    if (raw !== null && raw !== undefined) seen.add(raw);
  }
  return [...seen];
}


const PIVOT_COLUMN_LIMIT = 60;






export function pivotForChart(
  chartConfig: ChartConfig,
  pivotDimensions: string[],
  metricQuery: MetricQuery,
  items: ItemsMap,
  rows: ResultRow[],
  columns: ResultColumns,
) {
  if (!pivotDimensions.length) return null;
  const config = derivePivotConfigurationFromChart(
    { chartConfig, pivotConfig: { columns: pivotDimensions } },
    metricQuery,
    items,
  );
  if (!config) return null;

  const xField = chartConfig.type === "cartesian" ? chartConfig.config?.layout?.xField : undefined;
  const index = normalizeIndexColumns(config.indexColumn).filter(
    (column) => !xField || column.reference === xField,
  );

  const cells = new Set(
    rows.map((row) =>
      JSON.stringify(
        [...index.map((c) => c.reference), ...pivotDimensions].map(
          (id) => row[id]?.value.raw ?? null,
        ),
      ),
    ),
  );
  if (cells.size < rows.length)
    throw new Error(
      "同一个横轴取值、同一条系列下有多行数据：查询里有图没用到的维度，请去掉或换成 series_by",
    );
  const out = pivotRows(
    rows,
    columns,
    { ...config, indexColumn: index },
    items,
    Math.max(rows.length, 1),
    PIVOT_COLUMN_LIMIT,
  );

  const { totalColumnCount, valuesColumns } = out.pivotDetails;
  if (totalColumnCount && totalColumnCount > valuesColumns.length)
    throw new Error(
      translate("host:m_554f6578a7ea", { v0: totalColumnCount, v1: valuesColumns.length }),
    );
  return out;
}


export function plotSize(kind: string, width: number, height: number) {
  const pad = kind === "custom" ? 10 : 0;
  return { width: Math.max(0, width - pad), height: Math.max(0, height - pad) };
}


export function tableOf(rows: ResultRow[], columns: { id: string; label: string }[]) {
  return {
    columns,
    rows: rows.map((row) =>
      Object.fromEntries(
        columns.map(({ id }) => {
          const raw = row[id]?.value.raw;
          return [id, raw === null || raw === undefined ? "" : String(raw)];
        }),
      ),
    ),
  };
}
