





import type { ChartConfig, CustomFormat } from "@lightdash/common";
import type { ChartSpec, CustomChart, StandardChart } from "./spec";

export type CompileContext = {

  memberToField: Map<string, string>;

  palette?: string[];

  pivotValues?: unknown[];
};

export type CompiledChart = {
  chartConfig: ChartConfig;

  pivotDimensions: string[];

  metricOverrides: Record<string, { formatOptions: CustomFormat }>;

  palette: string[] | undefined;
  title: string | undefined;
  subtitle: string | undefined;
};

const NUMBER_FORMATS = {
  number: { type: "number", round: 2 },
  currency: { type: "currency", currency: "CNY", round: 2 },
  percent: { type: "percent", round: 2 },
  compact_cn: { type: "number", compact: "wan", round: 2 },
} as const;



const GRID = { containLabel: true };

function labelPosition(type: StandardChart["type"], kind: string | null | undefined) {

  if (type === "bar") return "right" as const;
  if (kind === "bar" || type === "column" || type === "combo") return "top" as const;
  return "top" as const;
}

function fieldOf(ctx: CompileContext, member: string): string {
  const id = ctx.memberToField.get(member);
  if (!id) throw new Error(`图里引用的成员不在这次查询里：${member}`);
  return id;
}


function withDefaults<T extends Record<string, unknown>>(
  defaults: Record<string, unknown>,
  given: T | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...defaults };
  for (const [key, value] of Object.entries(given ?? {})) {
    const base = out[key];
    out[key] =
      base &&
      value &&
      typeof base === "object" &&
      typeof value === "object" &&
      !Array.isArray(value)
        ? withDefaults(base as Record<string, unknown>, value as Record<string, unknown>)
        : value;
  }
  return out;
}

function compileCustom(spec: CustomChart, ctx: CompileContext): CompiledChart {
  const copy = structuredClone(spec.spec) as Record<string, unknown>;
  if (ctx.palette?.length) {
    copy.config = withDefaults(
      { mark: { color: ctx.palette[0] }, range: { category: ctx.palette } },
      copy.config as Record<string, unknown> | undefined,
    );
  }
  return {
    chartConfig: { type: "custom", config: { spec: copy } } as unknown as ChartConfig,
    pivotDimensions: [],
    metricOverrides: {},
    palette: undefined,
    title: spec.title ?? undefined,
    subtitle: undefined,
  };
}

function compileStandard(spec: StandardChart, ctx: CompileContext): CompiledChart {
  const style = spec.style ?? {};
  const xField = spec.x ? fieldOf(ctx, spec.x) : undefined;
  const ys = (spec.y ?? []).map((item) => ({ ...item, field: fieldOf(ctx, item.member) }));
  const seriesBy = spec.series_by ? fieldOf(ctx, spec.series_by) : undefined;
  const metricOverrides: CompiledChart["metricOverrides"] = {};
  if (style.number_format)
    for (const { field } of ys)
      metricOverrides[field] = {
        formatOptions: { ...NUMBER_FORMATS[style.number_format] } as CustomFormat,
      };

  let chartConfig: unknown;
  switch (spec.type) {
    case "pie":
      chartConfig = {
        type: "pie",
        config: {
          groupFieldIds: [xField],
          metricId: ys[0]!.field,
          isDonut: style.donut ?? false,
          showPercentage: true,
          ...(style.show_labels ? { showValue: true, valueLabel: "outside" } : {}),
          ...(style.legend === undefined ? {} : { showLegend: style.legend }),
        },
      };
      break;
    case "funnel":
      chartConfig = { type: "funnel", config: { dataInput: "row", fieldId: ys[0]!.field } };
      break;
    case "big_number":
      chartConfig = {
        type: "big_number",
        config: {
          selectedField: ys[0]!.field,
          showBigNumberLabel: false,
          showTableNamesInLabel: false,
        },
      };
      break;
    case "table":
      chartConfig = { type: "table", config: {} };
      break;
    default: {
      const rightAxis = ys.some((y) => y.axis === "right");
      const palette = style.palette;
      const kindOf = (kind: string | null | undefined) =>
        spec.type === "scatter"
          ? "scatter"
          : spec.type === "combo"
            ? (kind ?? "bar")
            : spec.type === "bar" || spec.type === "column"
              ? "bar"
              : "line";
      const values = seriesBy ? (ctx.pivotValues ?? []) : [];
      const series = ys.flatMap((y) => {
        const base = (pivot?: unknown) => ({
          type: kindOf(y.kind),
          encode: {
            xRef: { field: xField },
            yRef: {
              field: y.field,
              ...(pivot !== undefined && seriesBy
                ? { pivotValues: [{ field: seriesBy, value: pivot }] }
                : {}),
            },
          },
          ...(y.stack ? { stack: y.stack } : {}),
          ...(y.axis === "right" ? { yAxisIndex: 1 } : {}),
          ...(spec.type === "area" ? { areaStyle: {} } : {}),
          ...(style.show_labels
            ? {
                label: {
                  show: true,
                  position: labelPosition(spec.type, y.kind),

                  showOverlappingLabels: false,
                },
              }
            : {}),
          ...(style.smooth ? { smooth: true } : {}),
        });
        return values.length ? values.map((value) => base(value)) : [base()];
      });

      if (palette?.length)
        series.forEach((item, i) => Object.assign(item, { color: palette[i % palette.length] }));
      chartConfig = {
        type: "cartesian",
        config: {
          layout: {
            xField,
            yField: ys.map((y) => y.field),
            ...(spec.type === "bar" ? { flipAxes: true } : {}),
          },
          eChartsConfig: {
            series,
            grid: GRID,
            ...(style.legend === undefined ? {} : { legend: { show: style.legend } }),
            ...(style.x_title ? { xAxis: [{ name: style.x_title }] } : {}),
            ...(style.y_title || rightAxis
              ? {
                  yAxis: [
                    { ...(style.y_title ? { name: style.y_title } : {}) },
                    ...(rightAxis ? [{}] : []),
                  ],
                }
              : {}),
          },
        },
      };
    }
  }
  return {
    chartConfig: chartConfig as ChartConfig,
    pivotDimensions: seriesBy ? [seriesBy] : [],
    metricOverrides,
    palette: style.palette ?? undefined,
    title: spec.title ?? undefined,
    subtitle: spec.subtitle ?? undefined,
  };
}

export function compileChart(spec: ChartSpec, ctx: CompileContext): CompiledChart {
  return spec.type === "custom" ? compileCustom(spec, ctx) : compileStandard(spec, ctx);
}
