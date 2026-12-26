"use client";

import "../shell/installUpstreamWarningFilter";
import type { ItemsMap, MetricQuery, ResultRow } from "@lightdash/common";
import { useElementSize } from "@mantine/hooks";
import { useTheme } from "next-themes";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { getLocale } from "@/i18n/runtime";
import type { SpaceSummary } from "@/lib/contracts.gen";
import { useWhoAmI } from "@/lib/hooks";
import { isModelGone } from "@/lib/model-gone";
import LightdashVisualization from "../../frontend/components/LightdashVisualization";
import VisualizationProvider from "../../frontend/components/LightdashVisualization/VisualizationProvider";
import { hostBackend } from "../api/backend";
import { acquirePassiveHandlers } from "../api/handlers";
import type { CubeExplore } from "../cube/explore";
import { itemsFor, toResultColumns, toResultRows } from "../cube/results";
import { toCsv } from "../export/csv";
import { toXlsx, xlsxSheet } from "../export/xlsx";
import { compileChart, type CompiledChart } from "./compile";
import { distinctValues, fetchRows, isForbidden, pivotForChart, plotSize, tableOf } from "./data";
import { loadTarget } from "./explore-meta";
import { fromNative, type FromNative } from "./from-native";
import { hostPalette } from "./palette";
import { chartToPng } from "./png";
import { InlineScope } from "./scope";
import type { InlineChartHandle, InlineChartState, LightdashInlineChartProps } from "./types";


const fallbackSpace = {
  id: "assistant-inline",
  tenant_id: "",
  name: "",
  archived: false,
  permissions: [],
} as unknown as SpaceSummary;

type Loaded = {
  target: CubeExplore;
  mapped: FromNative;
  data: Record<string, unknown>[];
  more: boolean;
};

type Built =
  | {
      ok: true;
      compiled: CompiledChart;
      rows: ResultRow[];
      items: ItemsMap;
      metricQuery: MetricQuery;
      palette: string[];
      fieldIds: string[];
      columns: ReturnType<typeof toResultColumns>;

      pivoted: ReturnType<typeof pivotForChart>;
    }
  | { ok: false; error: string };

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";



function useAppearanceTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const observer = new MutationObserver(() => setTick((n) => n + 1));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-scheme", "data-theme"],
    });
    return () => observer.disconnect();
  }, []);
  return tick;
}

function Inner({ request, chart, height = 320, onState, chartRef }: LightdashInlineChartProps) {
  const me = useWhoAmI();
  const owner = me.data?.actor_id;
  const { resolvedTheme } = useTheme();
  const tick = useAppearanceTick();
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState<
    Loaded | { error: string; forbidden?: boolean; gone?: boolean } | null
  >(null);
  const { ref: sizeRef, width, height: measured } = useElementSize();

  const echarts = useRef<RefObject<unknown> | undefined>(undefined);
  const setEchartsRef = useCallback((held: RefObject<unknown> | undefined) => {
    echarts.current = held;
  }, []);

  useEffect(() => {
    if (!owner) return;
    const off = acquirePassiveHandlers(hostBackend, { space: fallbackSpace, userId: owner });
    setReady(true);
    return () => {
      off();
      setReady(false);
    };
  }, [owner]);

  const requestKey = JSON.stringify(request);
  useEffect(() => {
    if (!ready || !owner) return;
    let alive = true;
    setLoaded(null);
    Promise.all([
      loadTarget(hostBackend, owner, request.model_id, request.view, getLocale()),
      fetchRows(hostBackend, request),
    ]).then(
      ([target, { rows, more }]) => {
        if (!alive) return;
        try {
          const mapped = fromNative(request, target);
          setLoaded({ target: mapped.target, mapped, data: rows, more });
        } catch (error) {
          setLoaded({ error: messageOf(error) });
        }
      },
      (error: unknown) => {
        if (alive)
          setLoaded({
            error: messageOf(error),
            forbidden: isForbidden(error),
            gone: isModelGone(error),
          });
      },
    );
    return () => {
      alive = false;
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, owner, requestKey]);


  const built = useMemo((): Built | null => {
    if (!loaded || "error" in loaded) return null;
    try {
      const { target, mapped, data } = loaded;
      const plain = toResultRows(data, mapped.fieldIds, target);
      const pivotField = chart.type === "custom" ? undefined : chart.series_by;
      const pivotValues = pivotField
        ? distinctValues(plain, mapped.memberToField.get(pivotField) ?? "")
        : undefined;
      const palette = hostPalette();
      const compiled = compileChart(chart, {
        memberToField: mapped.memberToField,
        pivotValues,
        palette,
      });
      const custom = { metricOverrides: compiled.metricOverrides } as Partial<MetricQuery>;
      const rows = toResultRows(data, mapped.fieldIds, target, custom);
      const items = itemsFor(mapped.fieldIds, target, custom);
      const metricQuery = { ...mapped.metricQuery, metricOverrides: compiled.metricOverrides };
      const columns = toResultColumns(mapped.fieldIds, target, custom);
      return {
        ok: true,
        compiled,
        rows,
        items,
        metricQuery,
        palette: compiled.palette ?? palette,
        fieldIds: mapped.fieldIds,
        columns,
        pivoted: pivotForChart(
          compiled.chartConfig,
          compiled.pivotDimensions,
          metricQuery,
          items,
          rows,
          columns,
        ),
      };
    } catch (error) {
      return { ok: false, error: messageOf(error) };
    }

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, chart, tick, resolvedTheme]);

  const error =
    loaded && "error" in loaded ? loaded.error : built?.ok === false ? built.error : null;
  const status: InlineChartState = error
    ? "error"
    : !built?.ok
      ? "loading"
      : built.rows.length === 0
        ? "empty"
        : "ready";
  useEffect(() => {
    onState?.(status, error ?? undefined, {
      forbidden: !!loaded && "error" in loaded && !!loaded.forbidden,
      gone: !!loaded && "error" in loaded && !!loaded.gone,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, error]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const bindRef = useCallback(
    (el: HTMLDivElement | null) => {
      containerRef.current = el;
      sizeRef(el);
    },
    [sizeRef],
  );

  useImperativeHandle(chartRef, (): InlineChartHandle => {
    const good = built?.ok ? built : null;
    const columns = () =>
      (good?.fieldIds ?? []).map((id) => ({
        id,
        label: String((good?.items[id] as { label?: string } | undefined)?.label ?? id),
      }));
    const rows = () => good?.rows ?? [];
    return {
      toPng: () =>
        containerRef.current
          ? chartToPng(containerRef.current, echarts.current?.current as never)
          : Promise.reject(new Error("图还没有画出来")),
      toCsv: () => new Blob([toCsv(rows(), columns(), { onlyRaw: true })], { type: "text/csv" }),
      toXlsx: () =>
        new Blob(
          [toXlsx([xlsxSheet("Sheet1", rows(), columns(), { onlyRaw: true })]) as BlobPart],
          { type: XLSX },
        ),
      table: () => tableOf(rows(), columns()),
    };
  }, [built]);

  const pivotDimensions = useMemo(
    () =>
      built?.ok && built.compiled.pivotDimensions.length
        ? built.compiled.pivotDimensions
        : undefined,
    [built],
  );



  const resultsData = useMemo(
    () =>
      built?.ok
        ? ({
            rows: built.pivoted?.rows ?? built.rows,
            columns: built.pivoted?.columns ?? built.columns,
            pivotDetails: built.pivoted?.pivotDetails ?? null,
            metricQuery: built.metricQuery,
            fields: built.items,
            isInitialLoading: false,
            isFetchingFirstPage: false,
            isFetchingRows: false,
            isFetchingAllPages: false,
            fetchMoreRows: () => {},
            refetchRows: async () => {},
            setFetchAll: () => {},
            fetchAll: true,
            hasFetchedAllRows: true,
            totalClientFetchTimeMs: 0,
            error: null,
          } as never)
        : undefined,
    [built],
  );
  const size = plotSize(chart.type === "custom" ? "custom" : "standard", width, measured);
  return (
    <div
      ref={bindRef}
      data-slot="inline-chart"
      data-state={status}
      style={{ height, width: "100%", minWidth: 0, overflow: "hidden" }}
    >
      {status === "ready" && built?.ok && size.width > 0 && size.height > 0 ? (
        <VisualizationProvider
          minimal
          chartConfig={built.compiled.chartConfig}
          initialPivotDimensions={pivotDimensions}
          resultsData={resultsData as never}
          isLoading={false}
          columnOrder={built.fieldIds}
          colorPalette={built.palette}
          containerWidth={size.width}
          containerHeight={size.height}
          hasExplorerStore={false}
          setEchartsRef={setEchartsRef as never}
        >
          <LightdashVisualization data-testid="inline-chart-visualization" />
        </VisualizationProvider>
      ) : null}
    </div>
  );
}

export function LightdashInlineChart(props: LightdashInlineChartProps) {
  return (
    <InlineScope>
      <Inner {...props} />
    </InlineScope>
  );
}
