

import {
  BinType,
  ChartType,
  DimensionType,
  derivePivotConfigurationFromChart,
  getItemLabel,
  getItemLabelWithoutTableName,
  getItemMap,
  CustomDimensionType,
  DEFAULT_RESULTS_PAGE_SIZE,
  QueryHistoryStatus,
  SchedulerFormat,
  SessionStorageKeys,
  expandSelectedTabs,
  getCustomLabelsFromTableConfig,
  getHiddenTableFields,
  isDashboardChartTileType,
  isTileInSelectedTabs,
  sortTilesByDashboardOrder,
  type ApiExecuteAsyncDashboardChartQueryResults,
  type ApiExecuteAsyncMetricQueryResults,
  type ApiGetAsyncQueryResults,
  type CustomDimension,
  type DashboardChartTile,
  type DashboardFilters,
  type FieldValueSearchResult,
  type FixedNumberBinDimension,
  type MetricQuery,
  type PivotConfiguration,
  type SavedChartDAO,
  type SchedulerCsvOptions,
} from "@lightdash/common";
import { strToU8, zipSync } from "fflate";
import type { ResponseMeta } from "@/lib/api";
import type { NativeQueryRequest, NativeQueryResult, OverlayRange } from "@/lib/contracts.gen";
import type { CubeExplore } from "../../cube/explore";
import { i18n } from "@/i18n/runtime";
import { queryDataReady } from "../../query-readiness";
import { fixedNumberRanges } from "../../cube/overlay";
import { pivotRows } from "../../cube/pivot";
import { toCsv, type CsvColumn } from "../../export/csv";
import { captureDashboard, type TileShot } from "../../export/screenshot";
import { toXlsx, xlsxSheet } from "../../export/xlsx";
import { validateFormula } from "../../cube/postprocess";
import { memberRef } from "../../cube/explore";
import {
  toNativeQuery,
  totalsQuery,
  withDashboardFilters,
  withDashboardSorts,
  withDateZoom,
} from "../../cube/query";
import { itemsFor, toResultColumns, toResultRows } from "../../cube/results";
import { underlyingQuery, type UnderlyingRequest } from "../../cube/underlying";
import { lightdashError } from "../errors";
import { registerHandler } from "../router";
import { readReport } from "./code";
import { toDashboard } from "./dashboards";
import { chartDocumentOf, chartNameOf, chartVersionDocument, embeddedId, folders } from "./saved";
import { recordChartQuery, recordExploreQuery } from "../../ask-ai";
import { reportClientTiming } from "@/lib/perf/monitor-api";
import { clientTiming, perfHeadersFor, recordQueryTiming, type TimingKey } from "../../perf";
import {
  assertProject,
  notSupported,
  parse,
  type AdapterContext,
  type QueryEntry,
  type Session,
} from "./session";


type FacetValuesOut = { member: string; values: string[]; truncated: boolean };


const MAX_ROWS = 100_000;



const limitOf = (chartLimit: number, requested: number | null | undefined) =>
  requested === null
    ? MAX_ROWS
    : Math.min(typeof requested === "number" ? requested : chartLimit, MAX_ROWS);

const PIVOT_COLUMN_LIMIT = 60;


async function fetchAll(
  session: Session,
  request: NativeQueryRequest,
  target: CubeExplore,
  key?: TimingKey,
) {
  const limit = request.query.limit ?? 1000;
  const rows: Record<string, unknown>[] = [];
  const metas: ResponseMeta[] = [];
  let cursor: string | null | undefined = null;

  const { preview } = target;
  const path = preview ? `${preview.path}/query` : "/query";
  const pinned = preview
    ? {
        artifact_id: preview.artifactId,

        ...(preview.viewAs ? { view_as: preview.viewAs } : {}),
      }
    : {};

  const headers = perfHeadersFor(key);
  let pages = 0;
  do {
    pages += 1;
    const page: NativeQueryResult = await session.backend.send<NativeQueryResult>(
      "POST",
      path,
      { ...request, ...pinned, cursor },
      (meta) => metas.push(meta),
      headers,
    );
    rows.push(...page.data);
    cursor = page.next_cursor;
  } while (cursor && rows.length < limit);

  return {
    rows: rows.slice(0, limit),
    more: !!cursor || rows.length > limit,
    metas: metas.length === pages ? metas : [],
  };
}


function start(
  session: Session,
  target: CubeExplore,
  metricQuery: MetricQuery,
  request: NativeQueryRequest | null,
  fieldIds: string[],
  context: AdapterContext,
  pivot?: PivotConfiguration,
  exportResources?: QueryEntry["exportResources"],

  perf?: { key: TimingKey; prepareMs?: number },
): ApiExecuteAsyncMetricQueryResults {
  const queryUuid = crypto.randomUUID();
  assertContext(session, context);
  const entry: QueryEntry = {
    spaceId: context.space.id,
    actorId: context.userId,
    exportResources:
      exportResources ??
      (context.reportId ? [{ spaceId: context.space.id, resourceId: context.reportId }] : []),
    status: "pending",
    metricQuery,
    exploreName: target.explore.name,
    target,
    fields: itemsFor(fieldIds, target, metricQuery),
    startedAt: Date.now(),
    abort: new AbortController(),
    perfKey: perf?.key,
  };
  session.queries.set(queryUuid, entry);
  if (request === null) {
    entry.status = "error";
    entry.error = i18n.t("lightdash:query_data_not_ready_message");
    entry.finishedAt = Date.now();
  } else
    void fetchAll(session, request, target, perf?.key).then(
      ({ rows: data, more, metas }) => {
        if (entry.status === "cancelled") return;
        try {

          if (pivot && more)
            throw new Error(`透视数据超过 ${MAX_ROWS.toLocaleString()} 行，请加筛选或减少分组`);
          entry.rows = toResultRows(data, fieldIds, target, metricQuery);

          entry.truncated = more && (request.query.limit ?? 0) >= MAX_ROWS;
          entry.columns = toResultColumns(fieldIds, target, metricQuery);
          if (pivot) {
            const out = pivotRows(
              entry.rows,
              entry.columns,
              pivot,
              entry.fields,
              metricQuery.limit,
              PIVOT_COLUMN_LIMIT,
            );
            entry.rows = out.rows;
            entry.columns = out.columns;
            entry.pivotDetails = out.pivotDetails;
          }
          entry.status = "ready";
          const value =
            perf?.prepareMs !== undefined && clientTiming(perf.prepareMs, metas, data.length);
          if (perf && value) entry.timing = { key: perf.key, value, readyAt: performance.now() };
        } catch (e) {
          entry.status = "error";
          entry.error = e instanceof Error ? e.message : String(e);
        }
        entry.finishedAt = Date.now();
      },
      (e: unknown) => {
        if (entry.status === "cancelled") return;
        entry.status = "error";
        entry.error =
          (e as { error?: { message?: string } }).error?.message ??
          (e instanceof Error ? e.message : String(e));
        entry.finishedAt = Date.now();
      },
    );
  return {
    queryUuid,
    metricQuery,
    fields: entry.fields,
    cacheMetadata: { cacheHit: false },
    warnings: [],
    parameterReferences: [],
    usedParametersValues: {},
    resolvedTimezone: null,
  };
}

function page(
  queryUuid: string,
  entry: QueryEntry,
  query: URLSearchParams,
): ApiGetAsyncQueryResults {
  if (entry.status === "pending") return { status: QueryHistoryStatus.PENDING, queryUuid };
  if (entry.status === "cancelled") return { status: QueryHistoryStatus.CANCELLED, queryUuid };
  if (entry.status === "error")
    return { status: QueryHistoryStatus.ERROR, queryUuid, error: entry.error ?? null };
  const rows = entry.rows ?? [];
  const pageSize = Math.max(1, Number(query.get("pageSize")) || DEFAULT_RESULTS_PAGE_SIZE);
  const totalPageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(Math.max(1, Number(query.get("page")) || 1), totalPageCount);
  return {
    status: QueryHistoryStatus.READY,
    queryUuid,
    columns: entry.columns ?? {},
    rows: rows.slice((current - 1) * pageSize, current * pageSize),
    page: current,
    pageSize,
    totalPageCount,
    totalResults: rows.length,
    nextPage: current < totalPageCount ? current + 1 : undefined,
    previousPage: current > 1 ? current - 1 : undefined,
    resolvedTimezone: null,
    pivotDetails: entry.pivotDetails ?? null,
    metadata: {
      performance: {
        initialQueryExecutionMs: (entry.finishedAt ?? entry.startedAt) - entry.startedAt,
        resultsPageExecutionMs: 0,
        queueTimeMs: null,
      },
      preAggregate: null,
    },
  };
}


function deliverTiming(entry: QueryEntry) {
  const { timing } = entry;
  if (entry.status !== "ready" || !timing) return;
  entry.timing = undefined;
  const value = { ...timing.value, renderMs: Math.max(0, performance.now() - timing.readyAt) };
  recordQueryTiming(timing.key, value);

  reportClientTiming(value);
}

function entryOf(session: Session, queryUuid: string): QueryEntry {
  const entry = session.queries.get(queryUuid);
  if (!entry) throw lightdashError("NotFoundError", 404, "查询不存在或已过期，请重新运行");
  const context = session.ctx();
  if (entry.spaceId !== context.space.id || entry.actorId !== context.userId) {
    throw lightdashError("ForbiddenError", 403, "只能访问当前用户和空间的查询");
  }
  return entry;
}

function assertContext(session: Session, context: AdapterContext) {
  const current = session.ctx();
  if (context.space.id !== current.space.id || context.userId !== current.userId) {
    throw lightdashError("ForbiddenError", 403, "用户或空间已切换，请重新运行查询");
  }
}




function exportColumns(
  entry: QueryEntry,
  body: {
    columnOrder?: string[];
    hiddenFields?: string[];
    customLabels?: Record<string, string>;
    showTableNames?: boolean;
  },
): CsvColumn[] {
  const all = Object.keys(entry.columns ?? {});
  const wanted = (body.columnOrder ?? []).filter((id) => all.includes(id));
  const hidden = new Set(body.hiddenFields ?? []);
  const pivoted = new Map(
    (entry.pivotDetails?.valuesColumns ?? []).map((c) => [c.pivotColumnName, c]),
  );
  const fieldLabel = (id: string) => {
    if (body.customLabels?.[id]) return body.customLabels[id];
    const item = entry.fields[id];
    if (!item) return undefined;
    return body.showTableNames ? getItemLabel(item) : getItemLabelWithoutTableName(item);
  };
  return [...wanted, ...all.filter((id) => !wanted.includes(id))]
    .filter((id) => !hidden.has(pivoted.get(id)?.referenceField ?? id))
    .map((id) => {
      const value = pivoted.get(id);
      if (value) {
        const base = fieldLabel(value.referenceField) ?? value.referenceField;
        const groups = value.pivotValues.map((p) => p.formatted ?? String(p.value));
        return { id, label: [base, ...groups].join(" - ") };
      }
      const type = (entry.fields[id] as { type?: string } | undefined)?.type;
      const temporal =
        type === DimensionType.DATE
          ? ("date" as const)
          : type === DimensionType.TIMESTAMP
            ? ("timestamp" as const)
            : undefined;
      const label =
        fieldLabel(id) ?? (entry.columns?.[id] as { label?: string } | undefined)?.label ?? id;
      return { id, label, ...(temporal ? { temporal } : {}) };
    });
}




async function fixedRanges(
  session: Session,
  target: CubeExplore,
  query: MetricQuery,

  key?: TimingKey,
): Promise<Map<string, OverlayRange[]>> {
  const fixed = (query.customDimensions ?? []).filter(
    (d): d is FixedNumberBinDimension =>
      d.type === CustomDimensionType.BIN && d.binType === BinType.FIXED_NUMBER,
  );
  if (!fixed.length) return new Map();
  const base = (d: CustomDimension & { dimensionId: string }) => {
    const ref = memberRef(target, d.dimensionId);
    if (ref.granularity) throw notSupported("分箱只能基于视图里的普通维度（不含时间粒度）");
    return ref.member.slice(target.view.length + 1);
  };
  const measures = fixed.flatMap((d, i) => [
    { name: `x_min${i}`, aggregation: "min" as const, base: base(d) },
    { name: `x_max${i}`, aggregation: "max" as const, base: base(d) },
  ]);
  const {
    rows: [row],
  } = await fetchAll(
    session,
    {
      model_id: target.modelId,
      view: target.view,
      overlay: { measures },
      query: { measures: measures.map((m) => `${target.view}.${m.name}`), limit: 1 },
    },
    target,
    key,
  );
  return new Map(
    fixed.map((d, i) => {
      const min = row?.[`${target.view}.x_min${i}`];
      const max = row?.[`${target.view}.x_max${i}`];
      return [
        d.id,
        min == null || max == null
          ? [{ lower: "0" }]
          : fixedNumberRanges(String(min), String(max), d.binNumber),
      ];
    }),
  );
}

async function runMetricQuery(
  session: Session,
  base: CubeExplore,
  query: MetricQuery,
  options: {
    context: AdapterContext;
    dateZoom?: { granularity?: string; xAxisFieldId?: string };
    pivot?: PivotConfiguration;
    reportId?: string;

    record?: (request: NativeQueryRequest) => void;

    timingKey?: TimingKey;

    ungrouped?: boolean;

    exportResources?: QueryEntry["exportResources"];
  },
) {
  if (!queryDataReady(base.explore))
    return start(
      session,
      base,
      query,
      null,
      [
        ...query.dimensions,
        ...query.metrics,
        ...(query.tableCalculations ?? []).map((c) => c.name),
      ],
      options.context,
    );
  const target = withDateZoom(base, query, options.dateZoom);
  const ranges = await fixedRanges(session, target, query, options.timingKey);
  const prepareFrom = performance.now();
  const request = toNativeQuery(query, target, ranges);
  const prepareMs = performance.now() - prepareFrom;

  if (options.pivot) request.query = { ...request.query, limit: MAX_ROWS };
  if (options.ungrouped) request.query = { ...request.query, ungrouped: true };
  options.record?.(request);
  return start(
    session,
    target,
    query,
    request,
    [...query.dimensions, ...query.metrics, ...(query.tableCalculations ?? []).map((c) => c.name)],
    options.context,
    options.pivot,
    options.exportResources ??
      (options.reportId
        ? [
            ...new Set(
              [
                options.context.reportId,
                embeddedId(options.reportId)?.dashboardId ?? options.reportId,
              ].filter((id): id is string => !!id),
            ),
          ].map((resourceId) => ({ spaceId: options.context.space.id, resourceId }))
        : undefined),
    options.timingKey && { key: options.timingKey, prepareMs },
  );
}


const chartLabel = (session: Session, chartUuid: string) =>
  chartNameOf(session, chartUuid).catch(() => "");


async function chartDocument(session: Session, chartUuid: string, versionUuid?: string) {
  const doc = versionUuid
    ? await chartVersionDocument(session, chartUuid, versionUuid)
    : await chartDocumentOf(session, chartUuid);
  const config =
    doc?.kind === "chart"
      ? (doc.config as {
          metricQuery?: MetricQuery;
          tableName?: string;
          chartConfig?: SavedChartDAO["chartConfig"];
          pivotConfig?: SavedChartDAO["pivotConfig"];
          tableConfig?: SavedChartDAO["tableConfig"];
        })
      : undefined;
  if (!config?.metricQuery || !config.tableName)
    throw lightdashError("NotFoundError", 404, "图表不存在，或还没有保存过查询");
  return {
    metricQuery: config.metricQuery,
    tableName: config.tableName,
    chartConfig: config.chartConfig,
    pivotConfig: config.pivotConfig,
    tableConfig: config.tableConfig,
  };
}

async function fieldValues(
  session: Session,
  table: string | undefined,
  fieldId: string,
  search: string,
  limit: number,
) {
  const target = session.byTable(table);
  const { member } = memberRef(target, fieldId);
  if (!queryDataReady(target.explore)) return [];
  const q = new URLSearchParams({
    model_id: target.modelId,
    view: target.view,
    member,
    limit: String(Math.min(Math.max(1, limit || 100), 1000)),
  });
  if (search) q.set("search", search);
  if (target.preview) {

    const { rows } = await fetchAll(
      session,
      {
        model_id: target.modelId,
        view: target.view,
        query: {
          dimensions: [member],
          order: [[member, "asc"]],
          limit: Number(q.get("limit")),
          ...(search ? { filters: [{ member, operator: "contains", values: [search] }] } : {}),
        },
      },
      target,
    );
    return rows
      .map((row) => row[member])
      .filter((v) => v != null)
      .map(String);
  }
  return (await session.backend.get<FacetValuesOut>(`/filter-values?${q}`)).values;
}


const chartPivot = (
  saved: Awaited<ReturnType<typeof chartDocument>>,
  query: MetricQuery,
  target: CubeExplore,
  pivotResults: boolean | undefined,
) =>
  pivotResults !== false && saved.chartConfig
    ? derivePivotConfigurationFromChart(
        { chartConfig: saved.chartConfig, pivotConfig: saved.pivotConfig },
        query,
        getItemMap(
          target.explore,
          query.additionalMetrics,
          query.tableCalculations,
          query.customDimensions,
        ),
      )
    : undefined;


async function assertExportable(session: Session, entry: QueryEntry) {
  const modelId = entry.target?.modelId ?? (await session.explore(entry.exploreName)).modelId;
  await session.backend.get<void>(`/query/export/check?model_id=${encodeURIComponent(modelId)}`);
  for (const resource of entry.exportResources ?? []) {
    await session.backend.get<void>(
      `/spaces/${encodeURIComponent(resource.spaceId)}/resources/report/${encodeURIComponent(resource.resourceId)}/export-check`,
    );
  }
}


async function settled(session: Session, queryUuid: string): Promise<QueryEntry> {
  const entry = session.queries.get(queryUuid);
  if (!entry) throw new Error("查询不存在或已过期");
  while (entry.status === "pending") await new Promise((r) => setTimeout(r, 100));
  if (entry.status !== "ready") throw new Error(entry.error ?? "查询失败");
  return entry;
}

const errorText = (e: unknown) =>
  (e as { error?: { message?: string } }).error?.message ??
  (e instanceof Error ? e.message : String(e));

type DashboardExportBody = {
  format: SchedulerFormat;
  options?: SchedulerCsvOptions;
  dashboardFilters?: DashboardFilters;
  dateZoomGranularity?: string;
  customViewportWidth?: number;
  selectedTabs?: string[] | null;
  parameters?: Record<string, unknown>;
};
type DashboardExport = { url: string; fileType: string; numFailures: number };

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const PPTX_FORMAT = "pptx";
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const blobUrl = (bytes: Uint8Array | string, type: string) =>
  URL.createObjectURL(new Blob([bytes as BlobPart], { type }));


function fileNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw) => {
    const base = raw.replace(/[\\/:*?"<>|]/g, "").trim() || "chart";
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n})`;
    used.add(name.toLowerCase());
    return name;
  });
}




async function exportDashboard(
  session: Session,
  dashboardId: string,
  body: DashboardExportBody,
  context: AdapterContext,
): Promise<DashboardExport> {
  const dashboard = toDashboard(
    session,
    await readReport(session, dashboardId),
    await folders(session),
  );
  if (body.format === SchedulerFormat.IMAGE || (body.format as string) === PPTX_FORMAT) {
    const params = new URLSearchParams();
    const tabs = expandSelectedTabs(body.selectedTabs ?? null, dashboard.tiles);
    if (tabs.length) params.set("selectedTabs", JSON.stringify(tabs));
    if (body.dateZoomGranularity) params.set("dateZoom", body.dateZoomGranularity.toLowerCase());
    const pptx = (body.format as string) === PPTX_FORMAT;
    const { blob, failures, tiles } = await captureDashboard({
      path: `/minimal/projects/${context.space.id}/dashboards/${dashboard.uuid}?${params}`,
      width: body.customViewportWidth ?? 1400,
      storage: {
        [SessionStorageKeys.SEND_NOW_SCHEDULER_DASHBOARD_FILTERS]: body.dashboardFilters,
        [SessionStorageKeys.SEND_NOW_SCHEDULER_FILTERS]: body.dashboardFilters?.dimensions,
        [SessionStorageKeys.SEND_NOW_SCHEDULER_PARAMETERS]: body.parameters,
      },
      tiles: pptx,
    });
    if (pptx) {

      const shown = sortTilesByDashboardOrder(
        dashboard.tiles.filter((t) => isTileInSelectedTabs(t, body.selectedTabs ?? null)),
        dashboard.tabs,
      ).sort((a, b) => a.y - b.y || a.x - b.x);
      const names = await Promise.all(
        shown.map(async (t) => {
          const props = t.properties as {
            title?: string;
            chartName?: string;
            savedChartUuid?: string;
          };
          if (props.title) return props.title;
          if (props.chartName) return props.chartName;
          return props.savedChartUuid
            ? await chartNameOf(session, props.savedChartUuid).catch(() => "")
            : "";
        }),
      );
      const named =
        tiles && names.length === tiles.length
          ? tiles.map((tile, i) => ({ ...tile, title: tile.title || names[i] || "" }))
          : (tiles ?? []);
      const bytes = await dashboardDeck(dashboard.name, named);
      return { url: blobUrl(bytes, PPTX_MIME), fileType: "pptx", numFailures: failures };
    }
    return { url: URL.createObjectURL(blob), fileType: "png", numFailures: failures };
  }

  const options: Partial<SchedulerCsvOptions> = body.options ?? {};
  const onlyRaw = options.formatted === false;

  const limit =
    options.limit === "all" ? null : typeof options.limit === "number" ? options.limit : undefined;
  const filters = body.dashboardFilters ?? dashboard.filters;
  const dateZoom = body.dateZoomGranularity ? { granularity: body.dateZoomGranularity } : undefined;
  const tiles = sortTilesByDashboardOrder(
    dashboard.tiles.filter(
      (t): t is DashboardChartTile => isDashboardChartTileType(t) && !!t.properties.savedChartUuid,
    ),
    dashboard.tabs,
  ).filter((t) => isTileInSelectedTabs(t, body.selectedTabs ?? null));
  if (!tiles.length) throw new Error("所选页签里没有可导出的图表");

  const results = await Promise.allSettled(
    tiles.map(async (tile) => {
      const chartUuid = tile.properties.savedChartUuid!;
      const saved = await chartDocument(session, chartUuid);
      const target = await session.explore(saved.tableName);
      const { query: filtered } = withDashboardFilters(
        tile.uuid,
        filters,
        saved.metricQuery,
        target.explore,
      );
      const query: MetricQuery = { ...filtered, limit: limitOf(saved.metricQuery.limit, limit) };

      const pivoted =
        saved.chartConfig?.type !== ChartType.CARTESIAN || options.exportPivotedData !== false;
      const { queryUuid } = await runMetricQuery(session, target, query, {
        context,
        reportId: chartUuid,
        dateZoom,
        pivot: pivoted ? chartPivot(saved, query, target, true) : undefined,
      });
      const entry = await settled(session, queryUuid);
      await assertExportable(session, entry);
      return {
        name: await chartNameOf(session, chartUuid),
        rows: entry.rows ?? [],
        columns: exportColumns(entry, {
          columnOrder: saved.tableConfig?.columnOrder,
          hiddenFields: saved.chartConfig ? getHiddenTableFields(saved.chartConfig) : [],
          customLabels: getCustomLabelsFromTableConfig(saved.chartConfig?.config),
        }),
      };
    }),
  );
  const files = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  const numFailures = results.length - files.length;
  if (!files.length) throw new Error(errorText((results[0] as PromiseRejectedResult).reason));

  if (body.format === SchedulerFormat.XLSX && options.xlsxFileLayout === "workbook") {
    const workbook = toXlsx(files.map((f) => xlsxSheet(f.name, f.rows, f.columns, { onlyRaw })));
    return { url: blobUrl(workbook, XLSX_MIME), fileType: "xlsx", numFailures };
  }
  const ext = body.format === SchedulerFormat.XLSX ? "xlsx" : "csv";
  const names = fileNames(files.map((f) => f.name));
  const zip = zipSync(
    Object.fromEntries(
      files.map((f, i) => [
        `${names[i]}.${ext}`,
        ext === "xlsx"
          ? toXlsx([xlsxSheet(f.name, f.rows, f.columns, { onlyRaw })])
          : strToU8(toCsv(f.rows, f.columns, { onlyRaw })),
      ]),
    ),
  );
  return { url: blobUrl(zip, "application/zip"), fileType: "zip", numFailures };
}

export function register(session: Session): Array<() => void> {

  const downloads = new Map<string, { url: string; truncated: boolean }>();

  const exports = new Map<
    string,
    | { status: "started" }
    | { status: "completed"; details: DashboardExport }
    | { status: "error"; error: string }
  >();
  return [
    registerHandler("/projects/*/query/*/schedule-download", async (req) => {
      const { segments, body } = parse(req);
      assertProject(session, segments[1]);

      if (body.type && body.type !== "csv" && body.type !== "xlsx")
        throw notSupported("导出只支持 CSV 和 Excel");
      const entry = entryOf(session, segments[3]);
      if (entry.status !== "ready") throw notSupported("查询还没完成，完成后再导出");
      const context = session.ctx();
      if (entry.spaceId !== context.space.id || entry.actorId !== context.userId) {
        throw lightdashError("ForbiddenError", 403, "只能导出当前用户和空间的查询");
      }
      await assertExportable(session, entry);

      const target = await session.explore(entry.exploreName);
      const localized = {
        ...entry,
        fields: {
          ...entry.fields,
          ...itemsFor(Object.keys(entry.fields), target, entry.metricQuery),
        },
      };
      const columns = exportColumns(localized, body);
      const onlyRaw = !!body.onlyRaw;
      const jobId = crypto.randomUUID();
      downloads.set(jobId, {
        url:
          body.type === "xlsx"
            ? blobUrl(
                toXlsx([
                  xlsxSheet(target.explore.label || "Sheet1", entry.rows ?? [], columns, {
                    onlyRaw,
                  }),
                ]),
                XLSX_MIME,
              )
            : URL.createObjectURL(
                new Blob([toCsv(entry.rows ?? [], columns, { onlyRaw })], {
                  type: "text/csv;charset=utf-8",
                }),
              ),
        truncated: !!entry.truncated,
      });
      return { jobId };
    }),
    registerHandler("/schedulers/job/*/status", async (req) => {
      const id = parse(req).segments[2];
      const job = downloads.get(id);
      if (job)
        return { status: "completed", details: { fileUrl: job.url, truncated: job.truncated } };
      const exported = exports.get(id);
      if (!exported) throw lightdashError("NotFoundError", 404, "导出任务不存在或已过期");
      if (exported.status === "completed") return exported;
      if (exported.status === "error")
        return { status: "error", details: { error: exported.error } };
      return { status: "started", details: null };
    }),
    registerHandler("/dashboards/*/exports", async (req) => {
      const { segments, body } = parse(req);
      const dashboardId = decodeURIComponent(segments[1]);
      const request = body as DashboardExportBody;
      const formats: string[] = [
        SchedulerFormat.IMAGE,
        SchedulerFormat.CSV,
        SchedulerFormat.XLSX,
        PPTX_FORMAT,
      ];
      if (!formats.includes(request.format)) throw notSupported("不支持的导出格式");
      const context = { ...session.ctx() };


      if (request.format !== SchedulerFormat.IMAGE)
        await session.backend.get<void>(
          `/spaces/${encodeURIComponent(context.space.id)}/resources/report/${encodeURIComponent(dashboardId)}/export-check`,
        );
      const jobId = crypto.randomUUID();
      exports.set(jobId, { status: "started" });
      exportDashboard(session, dashboardId, request, context).then(
        (details) => exports.set(jobId, { status: "completed", details }),
        (e: unknown) => exports.set(jobId, { status: "error", error: errorText(e) }),
      );
      return { jobId };
    }),
    registerHandler("/csv/*", async (req) => {
      const job = downloads.get(parse(req).segments[1]);
      if (!job) throw lightdashError("NotFoundError", 404, "导出任务不存在或已过期");
      return { url: job.url, status: "completed", truncated: job.truncated, progress: null };
    }),
    registerHandler("/projects/*/query/metric-query", async (req) => {
      const { segments, body } = parse(req);
      assertProject(session, segments[1]);
      const context = { ...session.ctx() };
      const query = body.query as MetricQuery;
      const target = await session.explore(query.exploreName);
      return runMetricQuery(session, target, query, {
        context,
        dateZoom: body.dateZoom,
        pivot: body.pivotConfiguration,
        record: (request) => recordExploreQuery(request, !!target.preview),
        timingKey: { explore: true, draft: !!target.preview },
      });
    }),

    registerHandler("/projects/*/query/underlying-data", async (req) => {
      const { segments, body } = parse(req);
      assertProject(session, segments[1]);
      const context = { ...session.ctx() };
      const source = entryOf(session, String(body.underlyingDataSourceQueryUuid ?? ""));
      const target = await session.explore(source.exploreName);
      const query = underlyingQuery(source.metricQuery, target.explore, body as UnderlyingRequest);
      return runMetricQuery(session, target, query, {
        context,
        dateZoom: body.dateZoom,
        ungrouped: true,

        exportResources: source.exportResources,
      });
    }),
    registerHandler("/projects/*/query/chart", async (req) => {
      const { segments, body } = parse(req);
      assertProject(session, segments[1]);
      const context = { ...session.ctx() };
      const saved = await chartDocument(session, body.chartUuid, body.versionUuid);
      const query: MetricQuery = {
        ...saved.metricQuery,
        ...(body.filters ? { filters: body.filters } : {}),
        limit: limitOf(saved.metricQuery.limit, body.limit),
      };
      const target = await session.explore(saved.tableName);
      const label = await chartLabel(session, body.chartUuid);
      return runMetricQuery(session, target, query, {
        context,
        reportId: body.chartUuid,
        dateZoom: body.dateZoom,
        pivot: chartPivot(saved, query, target, body.pivotResults),
        record: (request) => recordChartQuery({ chartUuid: body.chartUuid }, request, label),
        timingKey: { chartUuid: body.chartUuid },
      });
    }),

    registerHandler(
      "/projects/*/query/dashboard-chart",
      async (req): Promise<ApiExecuteAsyncDashboardChartQueryResults> => {
        const { segments, body } = parse(req);
        assertProject(session, segments[1]);
        const context = { ...session.ctx() };
        const saved = await chartDocument(session, body.chartUuid);
        const target = await session.explore(saved.tableName);
        const { query: filtered, applied } = withDashboardFilters(
          body.tileUuid,
          body.dashboardFilters ?? { dimensions: [], metrics: [], tableCalculations: [] },
          saved.metricQuery,
          target.explore,
        );
        const query: MetricQuery = {
          ...withDashboardSorts(filtered, body.dashboardSorts),
          limit: limitOf(saved.metricQuery.limit, body.limit),
        };
        const label = await chartLabel(session, body.chartUuid);
        return {
          ...(await runMetricQuery(session, target, query, {
            context,
            reportId: body.chartUuid,
            dateZoom: body.dateZoom,
            pivot: chartPivot(saved, query, target, body.pivotResults),
            record: (request) =>
              recordChartQuery(
                { chartUuid: body.chartUuid, dashboardUuid: body.dashboardUuid },
                request,
                label,
              ),
            timingKey: { chartUuid: body.chartUuid, dashboardUuid: body.dashboardUuid },
          })),
          appliedDashboardFilters: applied,
          dateZoomApplied: !!body.dateZoom?.granularity,
        };
      },
    ),
    registerHandler("/projects/*/explores/*/validateFormula", async (req) => {
      const { segments, body } = parse(req);
      assertProject(session, segments[1]);
      const target = await session.explore(decodeURIComponent(segments[3]));
      return validateFormula(String(body.formula ?? ""), body.metricQuery as MetricQuery, target);
    }),
    registerHandler("/projects/*/query/*", async (req) => {
      const { segments, query } = parse(req);
      assertProject(session, segments[1]);
      const entry = entryOf(session, segments[3]);
      const result = page(segments[3], entry, query);
      deliverTiming(entry);
      return result;
    }),
    registerHandler("/projects/*/query/*/cancel", async (req) => {
      const { segments } = parse(req);
      assertProject(session, segments[1]);
      const entry = entryOf(session, segments[3]);
      if (entry.status === "pending") {
        entry.status = "cancelled";
        entry.abort.abort();
      }
      return undefined;
    }),
    registerHandler("/projects/*/query/*/calculate-total", async (req) => {
      const { segments, body } = parse(req);
      assertProject(session, segments[1]);
      const context = { ...session.ctx() };
      const source = entryOf(session, segments[3]);

      if (source.pivotDetails) throw notSupported("透视时的合计暂不支持");

      const target = source.target ?? (await session.explore(source.exploreName));
      const subtotal: string[] = Array.isArray(body?.subtotalDimensions)
        ? body.subtotalDimensions
        : [];
      if (!queryDataReady(target.explore))
        return start(
          session,
          target,
          source.metricQuery,
          null,
          [...subtotal, ...source.metricQuery.metrics],
          context,
          undefined,
          source.exportResources,
        );

      const ranges = await fixedRanges(session, target, source.metricQuery, source.perfKey);
      const request = totalsQuery(source.metricQuery, target, subtotal, ranges);
      return start(
        session,
        target,
        source.metricQuery,
        request,
        [...subtotal, ...source.metricQuery.metrics],
        context,
        undefined,
        source.exportResources,
        source.perfKey && { key: source.perfKey },
      );
    }),
    registerHandler("/projects/*/field/*/search", async (req): Promise<FieldValueSearchResult> => {
      const { segments, body } = parse(req);
      assertProject(session, segments[1]);
      const values = await fieldValues(
        session,
        body.table,
        decodeURIComponent(segments[3]),
        body.search ?? "",
        body.limit,
      );
      return { search: body.search ?? "", results: values, cached: false, refreshedAt: new Date() };
    }),
    registerHandler("/projects/*/query/field-values", async (req) => {
      const { segments, body } = parse(req);
      assertProject(session, segments[1]);
      const context = { ...session.ctx() };
      const target = session.byTable(body.table);
      const fieldId: string = body.fieldId;
      const values = await fieldValues(session, body.table, fieldId, body.search ?? "", body.limit);
      assertContext(session, context);

      const queryUuid = crypto.randomUUID();
      const now = Date.now();
      session.queries.set(queryUuid, {
        spaceId: context.space.id,
        actorId: context.userId,
        exportResources: context.reportId
          ? [{ spaceId: context.space.id, resourceId: context.reportId }]
          : [],
        status: "ready",
        metricQuery: {
          exploreName: target.explore.name,
          dimensions: [fieldId],
          metrics: [],
          filters: {},
          sorts: [],
          limit: values.length || 1,
          tableCalculations: [],
        },
        exploreName: target.explore.name,
        fields: itemsFor([fieldId], target),
        rows: values.map((v: string) => ({ [fieldId]: { value: { raw: v, formatted: v } } })),
        columns: toResultColumns([fieldId], target),
        startedAt: now,
        finishedAt: now,
        abort: new AbortController(),
      });
      return {
        queryUuid,
        cacheMetadata: { cacheHit: false },
        valueFieldId: fieldId,
        labelFieldId: null,
      };
    }),
  ];
}





async function dashboardDeck(name: string, tiles: TileShot[]): Promise<Uint8Array> {
  if (!tiles.length) throw new Error("看板上没有可导出的图块");
  const PptxGenJS = (await import("pptxgenjs")).default;
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  const W = 13.333;
  const H = 7.5;
  const cover = pptx.addSlide();
  cover.addText(name, { x: 0.6, y: 2.8, w: W - 1.2, h: 1.2, fontSize: 36, bold: true });
  cover.addText(new Date().toLocaleString(), {
    x: 0.6,
    y: 4.1,
    w: W - 1.2,
    h: 0.5,
    fontSize: 14,
    color: "666666",
  });
  for (const [i, tile] of tiles.entries()) {
    const slide = pptx.addSlide();
    const title = tile.title || `${name} · ${i + 1}`;
    slide.addText(title, { x: 0.5, y: 0.3, w: W - 1, h: 0.7, fontSize: 24, bold: true });
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(tile.blob);
    });
    const boxW = W - 1;
    const boxH = H - 1.4;
    const scale = Math.min(boxW / tile.width, boxH / tile.height);
    const w = tile.width * scale;
    const h = tile.height * scale;
    slide.addImage({ data, x: 0.5 + (boxW - w) / 2, y: 1.1 + (boxH - h) / 2, w, h });
  }
  const out = (await pptx.write({ outputType: "uint8array" })) as Uint8Array;
  return out;
}
