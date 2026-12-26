"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { queryColumnLabel } from "@/i18n/record-text";

import { useSpace } from "@/components/space-provider";
import { currentSpaceFirst, spaceSuffix } from "@/lib/model-space";
import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useQuery } from "@tanstack/react-query";
import type { EChartsOption } from "echarts";
import { Play, TableProperties, ChartColumn, ChartLine } from "lucide-react";
import { RefreshCw } from "@/components/icons/animated";
import { api } from "@/lib/api";
import { useCubeInstances } from "@/lib/cube-ops-hooks";
import { formatDuration, instanceLabel } from "@/lib/system-status";
import type {
  PublishedSemanticModel,
  PublishedSemanticView,
  NativeQueryRequest,
  CubeInspectResult,
  NativeQueryResult,
  QueryResult,
  DimensionDescription,
} from "@/lib/contracts.gen";
import { appendPage, plotData } from "@/lib/workbench";
import { buildNativeQuery, toQueryResult } from "@/lib/native-query";
import { PageHeader } from "@/components/page-header";
import { ResponsiveWorkspace } from "@/components/workspace/responsive-workspace";
import { ResultTable } from "@/components/result-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel, FieldDescription } from "@/components/ui/field";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { ChartContainer } from "@/components/ui/chart";
import { chartTheme } from "@/lib/chart-theme";
import { Skeleton } from "@/components/ui/skeleton";
import { FilterRows, coerceValue, type DraftFilter } from "./filter-rows";

const ReactECharts = dynamic(() => import("echarts-for-react"), {
  ssr: false,
  loading: () => <Skeleton className="h-80 w-full" />,
});

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { name: string; label: string }[];
  onChange: (v: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label}>
          <SelectValue placeholder={translate("host:m_c11330b85234") + label} />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.name} value={o.name}>
              {localizedRecordField(o, "label", uiLocale)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
export function CubeWorkbench() {
  const { locale: uiLocale } = useLocale();

  const current = useSpace().current?.id;
  const models = useQuery({
    queryKey: ["published-workbench-models"],
    queryFn: ({ signal }) =>
      api.request<PublishedSemanticModel[]>("/semantic-models/published", { signal }),

    select: (list) => currentSpaceFirst(list, current),
    refetchOnWindowFocus: false,
  });
  const [id, setId] = useState("");
  const model = models.data?.find((m) => m.id === id) ?? models.data?.[0];
  return (
    <>
      <PageHeader
        title={translate("host:m_277cd37cb8a4")}
        description={translate("host:m_d0e644687316")}
        actions={
          <Button
            variant="outline"
            onClick={() => void models.refetch()}
            disabled={models.isFetching}
          >
            <RefreshCw /> {translate("host:m_a76952e53abf")}{" "}
          </Button>
        }
      />
      {models.isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : models.error ? (
        <Alert variant="destructive">
          <AlertDescription>{models.error.message}</AlertDescription>
        </Alert>
      ) : !model ? (
        <p className="text-muted-foreground">{translate("host:m_d85318d05207")}</p>
      ) : (
        <>
          <div className="max-w-md">
            <Choice
              label={translate("host:m_0dcd014156b8")}
              value={model.id}
              options={models.data!.map((m) => ({
                name: m.id,
                label: localizedRecordField(m, "name", uiLocale) + spaceSuffix(m),
              }))}
              onChange={setId}
            />
          </div>
          <ModelWorkspace key={model.id + model.artifact_id} model={model} />
        </>
      )}
    </>
  );
}
function ModelWorkspace({ model }: { model: PublishedSemanticModel }) {
  const { locale: uiLocale } = useLocale();

  const [view, setView] = useState(model.members[0]?.name ?? "");
  const selected = model.members.find((v) => v.name === view);
  return (
    <>
      <div className="max-w-md">
        <Choice
          label={translate("host:m_2734634c70a5")}
          value={view}
          options={model.members.map((v) => ({
            name: v.name,
            label: queryColumnLabel(v, uiLocale),
          }))}
          onChange={setView}
        />
      </div>
      {selected ? (
        <QueryWorkspace key={view} model={model} view={selected} />
      ) : (
        <p>{translate("host:m_bb96184e416d")}</p>
      )}
    </>
  );
}
function QueryWorkspace({
  model,
  view,
}: {
  model: PublishedSemanticModel;
  view: PublishedSemanticView;
}) {
  const { locale: uiLocale } = useLocale();

  const [metrics, setMetrics] = useState<string[]>([]),
    [dimensions, setDimensions] = useState<string[]>([]),
    [filters, setFilters] = useState<DraftFilter[]>([]);
  const [result, setResult] = useState<QueryResult | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [kind, setKind] = useState("table");

  const instances = useCubeInstances();
  const [instance, setInstance] = useState("");
  const [inspection, setInspection] = useState<CubeInspectResult | null>(null);
  const controller = useRef<AbortController | null>(null);
  const lastRequest = useRef<NativeQueryRequest | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  function clear() {
    controller.current?.abort();
    setBusy(false);
    setResult(null);
    setInspection(null);
    setError("");
    lastRequest.current = null;
  }
  function draft(): NativeQueryRequest {
    return buildNativeQuery({
      modelId: model.id,
      view: view.name,
      releaseId: model.release_id,
      measures: metrics,
      dimensions,
      filters: filters
        .filter((f) => f.field)
        .map((f) => ({ field: f.field, op: f.op, value: coerceValue(f.op, f.raw) })),
      order: dimensions.map((field) => [field, "asc"]),
      limit: 500,
    });
  }
  async function generate() {
    setError("");
    try {
      setInspection(
        await api.request<CubeInspectResult>("/admin/cube/inspect", {
          method: "POST",
          body: { request: draft(), instance: instance || null, compile_only: true },
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : translate("host:m_470f92db3d64"));
    }
  }
  async function run(next = false) {
    const ctrl = new AbortController();
    controller.current?.abort();
    controller.current = ctrl;
    setBusy(true);
    setError("");
    const query: NativeQueryRequest =
      next && lastRequest.current
        ? {
            ...lastRequest.current,
            cursor: result?.next_cursor,
            release_id: result?.semantic_revision,
            snapshot_set_id: result?.version,
          }
        : draft();
    if (!next) setResult(null);
    try {
      let response: NativeQueryResult;
      if (instance) {

        const inspected = await api.request<CubeInspectResult>("/admin/cube/inspect", {
          method: "POST",
          body: { request: query, instance },
          signal: ctrl.signal,
        });
        setInspection(inspected);
        response = inspected.result!;
      } else {
        response = await api.request<NativeQueryResult>("/query", {
          method: "POST",
          body: query,
          signal: ctrl.signal,
        });
      }
      const data = toQueryResult(response, query);
      ctrl.signal.throwIfAborted();
      if (data.semantic_revision !== model.release_id)
        throw new Error(translate("host:m_0d0a82200b78"));
      setResult(next && result ? appendPage(result, data) : data);
      lastRequest.current = query;
    } catch (e) {
      if (!ctrl.signal.aborted)
        setError(e instanceof Error ? e.message : translate("host:m_bf4cedf76a4e"));
    } finally {
      if (controller.current === ctrl) setBusy(false);
    }
  }
  const filterDimensions: DimensionDescription[] = view.dimensions.map((d) => ({
    name: d.name,
    label: queryColumnLabel(d, uiLocale),
    type:
      d.type === "boolean"
        ? "boolean"
        : d.type === "number"
          ? "decimal"
          : d.type === "time"
            ? "timestamp"
            : "string",
    dataset_id: model.id,
    hierarchical: false,
  }));
  return (
    <ResponsiveWorkspace
      className="cube-query-workspace"
      views={[
        { id: "resources", label: translate("host:m_0cdefad7cbbe") },
        { id: "results", label: translate("host:m_bb7ef73495dd") },
      ]}
      initialView="resources"
    >
      <div className="workspace-body query-workspace flex min-h-0 flex-1 flex-col gap-4 lg:flex-row">
        <Card
          data-slot="workspace-panel"
          data-panel-kind="resources"
          data-workspace-panel="resources"
          className="shrink-0 lg:w-[300px]"
        >
          <CardHeader data-slot="workspace-panel-header">
            <CardTitle>{translate("host:m_6a547f4f6e14")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            {[
              {
                label: translate("host:m_105181cf0135"),
                items: view.measures,
                value: metrics,
                set: setMetrics,
              },
              {
                label: translate("host:m_69a0f26d162e"),
                items: view.dimensions,
                value: dimensions,
                set: setDimensions,
              },
            ].map((group) => (
              <Field key={group.items === view.measures ? "measures" : "dimensions"}>
                <FieldLabel>{localizedRecordField(group, "label", uiLocale)}</FieldLabel>
                {group.items.map((m) => (
                  <label key={m.name} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={group.value.includes(m.name)}
                      onCheckedChange={(checked) => {
                        clear();
                        group.set(
                          checked
                            ? [...group.value, m.name]
                            : group.value.filter((n) => n !== m.name),
                        );
                      }}
                    />
                    {localizedRecordField(m, "label", uiLocale)}
                  </label>
                ))}
              </Field>
            ))}
            <Field>
              <FieldLabel>{translate("host:m_b5f15473fdc0")}</FieldLabel>
              <FilterRows
                dimensions={filterDimensions}
                value={filters}
                onChange={(v) => {
                  clear();
                  setFilters(v);
                }}
              />
            </Field>
            <Field>
              <FieldLabel>{translate("host:m_140e1a027856")}</FieldLabel>
              <Select
                value={instance || "auto"}
                onValueChange={(v) => {
                  clear();
                  setInstance(v === "auto" ? "" : v);
                }}
              >
                <SelectTrigger aria-label={translate("host:m_140e1a027856")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">{translate("host:m_455353534d91")}</SelectItem>
                  {(instances.data ?? []).map((i) => (
                    <SelectItem key={i.instance} value={i.instance}>
                      {instanceLabel(i.instance)}
                      {i.ready ? "" : translate("host:m_f0631097ee59")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <FieldDescription>{translate("host:m_c68fb96f5e79")}</FieldDescription>
            <Button
              className="w-full"
              variant="outline"
              disabled={!metrics.length || busy}
              onClick={() => void generate()}
            >
              {" "}
              {translate("host:m_a567474b1a6c")}{" "}
            </Button>
            <Button
              className="w-full"
              disabled={!metrics.length || busy}
              onClick={() => void run()}
            >
              <Play />
              {busy ? translate("host:m_d302f90b0996") : translate("host:m_bcd6771e08ec")}
            </Button>
          </CardContent>
        </Card>
        <Card
          data-slot="workspace-panel"
          data-panel-kind="results"
          data-workspace-panel="results"
          className="min-w-0 flex-1"
        >
          <CardHeader data-slot="workspace-panel-header" className="flex-wrap gap-3">
            <CardTitle>{translate("host:m_bbecd91f1104")}</CardTitle>
            <div className="flex flex-wrap gap-2">
              {[
                { id: "table", label: translate("host:m_22d9e7c54b88"), Icon: TableProperties },
                { id: "bar", label: translate("host:m_8aece403ca0b"), Icon: ChartColumn },
                { id: "line", label: translate("host:m_c24656699bd0"), Icon: ChartLine },
              ].map(({ id, label, Icon }) => (
                <Button
                  key={id}
                  size="sm"
                  variant={kind === id ? "secondary" : "ghost"}
                  aria-pressed={kind === id}
                  onClick={() => setKind(id)}
                >
                  <Icon />
                  {label}
                </Button>
              ))}
            </div>
            {result && (
              <p
                data-slot="workspace-statusbar"
                className="text-muted-foreground text-xs break-all"
              >
                {result.rows.length} {translate("host:m_7049a63d1e72")} {result.execution_time_ms}{" "}
                {translate("host:m_95b7c1fd3a10")} {result.version.slice(0, 12)}
              </p>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {kind === "table" || !result || busy ? (
              <ResultTable result={result} loading={busy} />
            ) : (
              <ResultChart key={kind} result={result} kind={kind} />
            )}
            {inspection && (
              <div className="space-y-2 text-xs">
                <p className="text-muted-foreground">
                  {" "}
                  {translate("host:m_b406ed8758f4")}{" "}
                  {inspection.instance ? instanceLabel(inspection.instance) : "—"} ·{" "}
                  {formatDuration(inspection.duration_ms)}
                </p>
                <p className="font-medium">{translate("host:m_c87f1280ed31")}</p>
                <pre
                  data-slot="workspace-cell"
                  data-cell-kind="query"
                  className="bg-muted overflow-auto rounded p-2"
                >
                  {JSON.stringify(inspection.cube_query, null, 2)}
                </pre>
                <p className="font-medium">SQL</p>
                <pre
                  data-slot="workspace-cell"
                  data-cell-kind="sql"
                  className="bg-muted overflow-auto rounded p-2"
                >
                  {inspection.sql}
                </pre>
                {inspection.params.length > 0 && (
                  <pre className="bg-muted overflow-auto rounded p-2">
                    {JSON.stringify(inspection.params)}
                  </pre>
                )}
              </div>
            )}
            {result?.next_cursor && (
              <Button variant="outline" disabled={busy} onClick={() => void run(true)}>
                {" "}
                {translate("host:m_13476593f4e1")}{" "}
              </Button>
            )}
          </CardContent>
        </Card>
      </div>
    </ResponsiveWorkspace>
  );
}
function ResultChart({ result, kind }: { result: QueryResult; kind: string }) {
  const { locale: uiLocale } = useLocale();

  const dimensions = result.columns.filter((c) => c.role === "dimension"),
    metrics = result.columns.filter((c) => c.role === "metric");
  const [x, setX] = useState(dimensions[0]?.name ?? ""),
    [y, setY] = useState(metrics[0]?.name ?? "");
  let rows: ReturnType<typeof plotData> = [],
    error = "";
  try {
    rows = plotData(result, x, y);
  } catch (e) {
    error = e instanceof Error ? e.message : translate("host:m_ba3eed0fad76");
  }
  const config = useMemo(() => ({ value: { label: y, color: "var(--chart-1)" } }), [y]);
  const option = useMemo<EChartsOption>(
    () => ({
      color: chartTheme(config).color,
      grid: { left: 75, right: 16, top: 16, bottom: 32 },
      xAxis: { type: "category", data: rows.map((r) => r.label) },
      yAxis: { type: "value", splitLine: { lineStyle: { color: "var(--border)" } } },
      tooltip: {
        trigger: "axis",
        formatter: (params) => {
          const p = Array.isArray(params) ? params[0] : params;
          const row = rows[p.dataIndex as number];
          return `${row?.label} · ${y}：${row?.exact ?? "—"}`;
        },
      },
      series: [
        {
          type: kind === "bar" ? "bar" : "line",
          data: rows.map((r) => r.value),
          connectNulls: false,
          animation: false,
        },
      ],
    }),
    [rows, kind, y, config],
  );
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Choice
          label={translate("host:m_a34fe762ee33")}
          value={x}
          options={dimensions.map((c) => ({ name: c.name, label: queryColumnLabel(c, uiLocale) }))}
          onChange={setX}
        />
        <Choice
          label={translate("host:m_8c6bc9cb946d")}
          value={y}
          options={metrics.map((c) => ({ name: c.name, label: queryColumnLabel(c, uiLocale) }))}
          onChange={setY}
        />
      </div>
      {error ? (
        <Alert>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : !rows.length ? (
        <p>{translate("host:m_2a9a697b2fcf")}</p>
      ) : (
        <ChartContainer config={config} className="h-80 w-full">
          <ReactECharts
            option={option}
            opts={{ renderer: "svg" }}
            style={{ height: "100%", width: "100%" }}
          />
        </ChartContainer>
      )}
      <p className="text-muted-foreground text-xs"> {translate("host:m_af687ff2868c")} </p>
    </div>
  );
}
