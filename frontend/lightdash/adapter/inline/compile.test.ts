import Ajv from "ajv";
import { describe, expect, it } from "vitest";
import chartAsCodeSchema from "../../common/schemas/json/chart-as-code-1.0.json";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import { toCubeExplore } from "../cube/explore";
import { MODEL } from "../cube/model.test.fixture";
import { compileChart } from "./compile";
import { fromNative } from "./from-native";
import type { ChartSpec } from "./spec";

const target = toCubeExplore(MODEL, MODEL.members[0]!, "zh-CN");
const request = {
  model_id: "valuation",
  view: "asset_view",
  query: {
    dimensions: ["asset_view.asset_name"],
    timeDimensions: [{ dimension: "asset_view.valuation_date", granularity: "month" }],
    measures: ["asset_view.book_value", "asset_view.asset_count"],
    filters: [],
    order: [],
    limit: 100,
  },
} as unknown as NativeQueryRequest;
const { metricQuery, fieldIds, memberToField } = fromNative(request, target);


const validate = new Ajv({ strict: false, validateFormats: false }).compile(chartAsCodeSchema);
function schemaErrors(compiled: ReturnType<typeof compileChart>) {
  const ok = validate({
    version: 1,
    name: "t",
    slug: "t",
    spaceSlug: "s",
    tableName: target.explore.name,
    metricQuery: { ...metricQuery, metricOverrides: compiled.metricOverrides },
    chartConfig: compiled.chartConfig,
    tableConfig: { columnOrder: fieldIds },
  });
  return ok ? [] : validate.errors;
}

const NAME = "asset_view.asset_name";
const DATE = "asset_view.valuation_date";
const AMOUNT = "asset_view.book_value";
const COUNT = "asset_view.asset_count";
const compile = (spec: object, pivotValues?: string[]) =>
  compileChart({ version: 1, ...spec } as ChartSpec, { memberToField, pivotValues });

type Cartesian = {
  type: string;
  config: {
    layout: { xField: string; yField: string[]; flipAxes?: boolean };
    eChartsConfig: {
      series: Record<string, unknown>[];
      grid?: Record<string, unknown>;
      legend?: { show: boolean };
      xAxis?: { name?: string; rotate?: number }[];
      yAxis?: { name?: string; rotate?: number }[];
    };
  };
};
const cartesian = (spec: object, pivotValues?: string[]) =>
  compile(spec, pivotValues).chartConfig as unknown as Cartesian;

describe("compileChart：标准图型", () => {
  it("column：竖柱，字段换成 Lightdash 字段 ID", () => {
    const compiled = compile({ type: "column", x: NAME, y: [{ member: AMOUNT }] });
    expect(schemaErrors(compiled)).toEqual([]);
    const chart = compiled.chartConfig as unknown as Cartesian;
    expect(chart.type).toBe("cartesian");
    expect(chart.config.layout).toEqual({
      xField: "asset_view_asset_name",
      yField: ["asset_view_book_value"],
    });
    expect(chart.config.eChartsConfig.series).toMatchObject([
      {
        type: "bar",
        encode: {
          xRef: { field: "asset_view_asset_name" },
          yRef: { field: "asset_view_book_value" },
        },
      },
    ]);
    expect(compiled.pivotDimensions).toEqual([]);
  });

  it("bar：横条 = 翻转坐标轴", () => {
    const chart = cartesian({ type: "bar", x: NAME, y: [{ member: AMOUNT }] });
    expect(chart.config.layout.flipAxes).toBe(true);
    expect(chart.config.eChartsConfig.series[0]).toMatchObject({ type: "bar" });
  });

  it("line / area / scatter", () => {
    expect(
      cartesian({ type: "line", x: DATE, y: [{ member: AMOUNT }] }).config.eChartsConfig.series[0],
    ).toMatchObject({ type: "line" });
    const area = cartesian({ type: "area", x: DATE, y: [{ member: AMOUNT }] });
    expect(area.config.eChartsConfig.series[0]).toMatchObject({ type: "line", areaStyle: {} });
    expect(
      cartesian({ type: "scatter", x: COUNT, y: [{ member: AMOUNT }] }).config.eChartsConfig
        .series[0],
    ).toMatchObject({ type: "scatter" });
    for (const t of ["line", "area"]) {
      const compiled = compile({ type: t, x: DATE, y: [{ member: AMOUNT }] });
      expect(schemaErrors(compiled)).toEqual([]);
    }
  });

  it("combo：每个系列各自的图型，右轴用第二根 y 轴；stack 同名叠在一起", () => {
    const compiled = compile({
      type: "combo",
      x: DATE,
      y: [
        { member: AMOUNT, kind: "bar", stack: "s" },
        { member: COUNT, kind: "line", axis: "right" },
      ],
    });
    expect(schemaErrors(compiled)).toEqual([]);
    const { series, yAxis } = (compiled.chartConfig as unknown as Cartesian).config.eChartsConfig;
    expect(series[0]).toMatchObject({ type: "bar", stack: "s" });
    expect(series[0]).not.toHaveProperty("yAxisIndex");
    expect(series[1]).toMatchObject({ type: "line", yAxisIndex: 1 });
    expect(yAxis).toHaveLength(2);
  });

  it("series_by：每个度量 × 每个取值一条系列，透视维度单独给出", () => {
    const compiled = compile(
      { type: "column", x: DATE, y: [{ member: AMOUNT }], series_by: NAME },
      ["甲", "乙"],
    );
    expect(schemaErrors(compiled)).toEqual([]);
    expect(compiled.pivotDimensions).toEqual(["asset_view_asset_name"]);
    const { series } = (compiled.chartConfig as unknown as Cartesian).config.eChartsConfig;
    expect(series).toHaveLength(2);
    expect(series[1]).toMatchObject({
      encode: {
        yRef: {
          field: "asset_view_book_value",
          pivotValues: [{ field: "asset_view_asset_name", value: "乙" }],
        },
      },
    });
  });

  it("series_by 但还没有取值（数据没到）：先不拆", () => {
    const compiled = compile({ type: "column", x: DATE, y: [{ member: AMOUNT }], series_by: NAME });
    expect(compiled.pivotDimensions).toEqual(["asset_view_asset_name"]);
    expect((compiled.chartConfig as unknown as Cartesian).config.eChartsConfig.series).toHaveLength(
      1,
    );
  });

  it("pie：分组与度量，donut 随样式", () => {
    const compiled = compile({
      type: "pie",
      x: NAME,
      y: [{ member: AMOUNT }],
      style: { donut: true, show_labels: true },
    });
    expect(schemaErrors(compiled)).toEqual([]);
    expect(compiled.chartConfig).toMatchObject({
      type: "pie",
      config: {
        groupFieldIds: ["asset_view_asset_name"],
        metricId: "asset_view_book_value",
        isDonut: true,
        showPercentage: true,
      },
    });
  });

  it("funnel / big_number / table", () => {
    const funnel = compile({ type: "funnel", x: NAME, y: [{ member: COUNT }] });
    expect(schemaErrors(funnel)).toEqual([]);
    expect(funnel.chartConfig).toMatchObject({
      type: "funnel",
      config: { dataInput: "row", fieldId: "asset_view_asset_count" },
    });
    const number = compile({ type: "big_number", y: [{ member: AMOUNT }], title: "总额" });
    expect(schemaErrors(number)).toEqual([]);
    expect(number.chartConfig).toMatchObject({
      type: "big_number",
      config: { selectedField: "asset_view_book_value" },
    });
    expect(schemaErrors(compile({ type: "table" }))).toEqual([]);
  });
});

describe("compileChart：样式", () => {
  it("保留上游图表的轴标签留白，并把数据标签放在不遮挡轴的位置", () => {
    const column = cartesian({
      type: "column",
      x: NAME,
      y: [{ member: AMOUNT }],
      style: { show_labels: true },
    });
    expect(column.config.eChartsConfig.grid).toEqual({ containLabel: true });
    expect(column.config.eChartsConfig.series[0]).toMatchObject({
      label: { show: true, position: "top", showOverlappingLabels: false },
    });

    const bar = cartesian({
      type: "bar",
      x: NAME,
      y: [{ member: AMOUNT }],
      style: { show_labels: true },
    });
    expect(bar.config.eChartsConfig.series[0]).toMatchObject({
      label: { show: true, position: "right", showOverlappingLabels: false },
    });
  });

  it("数据标签、图例、坐标轴标题、平滑", () => {
    const chart = cartesian({
      type: "line",
      x: DATE,
      y: [{ member: AMOUNT }],
      style: { show_labels: true, legend: false, x_title: "月份", y_title: "市值", smooth: true },
    });
    const e = chart.config.eChartsConfig;
    expect(e.series[0]).toMatchObject({ label: { show: true }, smooth: true });
    expect(e.legend).toEqual({ show: false });
    expect(e.xAxis).toEqual([{ name: "月份" }]);
    expect(e.yAxis).toEqual([{ name: "市值" }]);
    const compiled = compile({
      type: "line",
      x: DATE,
      y: [{ member: AMOUNT }],
      style: { show_labels: true, legend: false, x_title: "月份", y_title: "市值", smooth: true },
    });
    expect(schemaErrors(compiled)).toEqual([]);
  });

  it("色板按系列顺序给色，并原样交还（组件用它盖过宿主色板）", () => {
    const compiled = compile({
      type: "column",
      x: NAME,
      y: [{ member: AMOUNT }, { member: COUNT }],
      style: { palette: ["#112233", "#445566"] },
    });
    expect(compiled.palette).toEqual(["#112233", "#445566"]);
    const { series } = (compiled.chartConfig as unknown as Cartesian).config.eChartsConfig;
    expect(series.map((s) => s.color)).toEqual(["#112233", "#445566"]);
  });

  it("number_format 落成度量的格式覆盖（金额不过 float 的那条格式化路径）", () => {
    const compiled = compile({
      type: "column",
      x: NAME,
      y: [{ member: AMOUNT }],
      style: { number_format: "currency" },
    });
    expect(compiled.metricOverrides).toEqual({
      asset_view_book_value: { formatOptions: { type: "currency", currency: "CNY", round: 2 } },
    });
    expect(schemaErrors(compiled)).toEqual([]);
  });

  it("title / subtitle 交给卡片显示，不进图配置", () => {
    const compiled = compile({
      type: "column",
      x: NAME,
      y: [{ member: AMOUNT }],
      title: "各资产市值",
      subtitle: "单位：元",
    });
    expect([compiled.title, compiled.subtitle]).toEqual(["各资产市值", "单位：元"]);
  });
});

describe("compileChart：自定义图", () => {
  it("规格原样带过去（深拷贝），并用宿主色板补默认色，用户写的 config 优先", () => {
    const spec = {
      mark: "bar",
      encoding: { x: { field: "asset_view_asset_name" } },
      config: { mark: { color: "#abcdef" } },
    };
    const compiled = compileChart({ version: 1, type: "custom", spec } as ChartSpec, {
      memberToField,
      palette: ["#111111", "#222222"],
    });
    const out = compiled.chartConfig as unknown as {
      type: string;
      config: { spec: typeof spec & { config: Record<string, unknown> } };
    };
    expect(out.type).toBe("custom");
    expect(out.config.spec.config.mark).toEqual({ color: "#abcdef" });
    expect(out.config.spec.config.range).toEqual({ category: ["#111111", "#222222"] });
    expect(out.config.spec).not.toBe(spec);
    expect(spec.config).toEqual({ mark: { color: "#abcdef" } });
    expect(schemaErrors(compiled)).toEqual([]);
  });
});

describe("compileChart：错误", () => {
  it("引用了查询里没有的成员：报错并带成员名", () => {
    expect(() =>
      compile({ type: "column", x: "asset_view.nope", y: [{ member: AMOUNT }] }),
    ).toThrow(/asset_view\.nope/);
    expect(() => compile({ type: "column", x: NAME, y: [{ member: "asset_view.gone" }] })).toThrow(
      /asset_view\.gone/,
    );
  });
});
