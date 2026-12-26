import type { ResultRow } from "@lightdash/common";
import { describe, expect, it } from "vitest";
import type { NativeQueryRequest, NativeQueryResult } from "@/lib/contracts.gen";
import type { Backend } from "../api/backend";
import { ApiError } from "@/lib/api";
import { compileChart } from "./compile";
import { distinctValues, fetchRows, isForbidden, pivotForChart, plotSize, tableOf } from "./data";

const request = (limit?: number) =>
  ({
    model_id: "m",
    view: "v",
    query: { dimensions: ["v.a"], measures: ["v.b"], ...(limit ? { limit } : {}) },
  }) as unknown as NativeQueryRequest;

function pages(...chunks: Record<string, unknown>[][]): { backend: Backend; sent: unknown[] } {
  const sent: unknown[] = [];
  const backend: Backend = {
    get: () => Promise.reject(new Error("不该调用")),
    send: ((_method: string, _path: string, body: unknown) => {
      sent.push(body);
      const index = sent.length - 1;
      const result: Partial<NativeQueryResult> = {
        data: chunks[index] ?? [],
        next_cursor: index + 1 < chunks.length ? `c${index + 1}` : null,
      };
      return Promise.resolve(result);
    }) as Backend["send"],
  };
  return { backend, sent };
}
const row = (n: number) => ({ "v.a": `r${n}`, "v.b": String(n) });

describe("fetchRows：按游标取到上限为止", () => {
  it("一页就完：发一次请求，原样带上请求体，游标为空", async () => {
    const { backend, sent } = pages([row(1), row(2)]);
    const out = await fetchRows(backend, request(10));
    expect(out).toEqual({ rows: [row(1), row(2)], more: false });
    expect(sent).toEqual([{ ...request(10), cursor: null }]);
  });

  it("多页：带着上一页的游标接着取，凑够上限就停并标出还有", async () => {
    const { backend, sent } = pages([row(1), row(2)], [row(3), row(4)], [row(5)]);
    const out = await fetchRows(backend, request(3));
    expect(out.rows).toEqual([row(1), row(2), row(3)]);
    expect(out.more).toBe(true);
    expect(sent.map((s) => (s as { cursor: string | null }).cursor)).toEqual([null, "c1"]);
  });

  it("没写 limit 时取 1000 行为界", async () => {
    const { backend } = pages(Array.from({ length: 1500 }, (_, i) => row(i)));
    const out = await fetchRows(backend, request());
    expect(out.rows).toHaveLength(1000);
    expect(out.more).toBe(true);
  });

  it("后端报错原样抛出", async () => {
    const backend: Backend = {
      get: () => Promise.reject(new Error("x")),
      send: () => Promise.reject(new Error("无权访问")),
    };
    await expect(fetchRows(backend, request())).rejects.toThrow("无权访问");
  });
});

const resultRow = (raw: unknown): ResultRow => ({ f: { value: { raw, formatted: String(raw) } } });

describe("distinctValues", () => {
  it("按出现顺序去重，保留原值（不转字符串），空值不算", () => {
    const rows = [resultRow("甲"), resultRow("乙"), resultRow("甲"), resultRow(null), resultRow(3)];
    expect(distinctValues(rows, "f")).toEqual(["甲", "乙", 3]);
  });
});

describe("plotSize：Vega 画布比容器各多 10px 内边距", () => {
  it("自定义图扣掉，其余原样，不出负数", () => {
    expect(plotSize("custom", 800, 320)).toEqual({ width: 790, height: 310 });
    expect(plotSize("cartesian", 800, 320)).toEqual({ width: 800, height: 320 });
    expect(plotSize("custom", 4, 0)).toEqual({ width: 0, height: 0 });
  });
});

describe("tableOf：给导出和报告用的表，金额是原值字符串", () => {
  it("取原值（不是格式化后的），列带标签", () => {
    const big = "123456789012345678.129";
    const rows: ResultRow[] = [
      { a: { value: { raw: big, formatted: "CN¥123,456,789,012,345,678.12" } } },
    ];
    const out = tableOf(rows, [{ id: "a", label: "账面价值" }]);
    expect(out.columns).toEqual([{ id: "a", label: "账面价值" }]);
    expect(out.rows).toEqual([{ a: big }]);
  });
});

describe("isForbidden", () => {
  it("只有 403 算权限问题", () => {
    expect(isForbidden(new ApiError("FORBIDDEN", "无权访问", 403, null))).toBe(true);
    expect(isForbidden(new ApiError("X", "出错", 500, null))).toBe(false);
    expect(isForbidden(new Error("无权访问"))).toBe(false);
    expect(isForbidden(undefined)).toBe(false);
  });
});

describe("pivotForChart：拆系列的图要透视后的结果", () => {
  const cell = (raw: string) => ({ value: { raw, formatted: raw } });

  const rows = [
    { v_month: cell("2026-01"), v_code: cell("21288"), v_name: cell("甲"), v_rate: cell("0.86") },
    { v_month: cell("2026-01"), v_code: cell("21289"), v_name: cell("乙"), v_rate: cell("0.55") },
    { v_month: cell("2026-02"), v_code: cell("21288"), v_name: cell("甲"), v_rate: cell("0.96") },
  ] as unknown as ResultRow[];
  const dimension = (name: string) => ({
    name,
    table: "v",
    fieldType: "dimension",
    type: "string",
  });
  const items = {
    v_month: dimension("month"),
    v_code: dimension("code"),
    v_name: dimension("name"),
    v_rate: { name: "rate", table: "v", fieldType: "metric", type: "number" },
  } as never;
  const metricQuery = {
    exploreName: "v",
    dimensions: ["v_code", "v_name", "v_month"],
    metrics: ["v_rate"],
    filters: {},
    sorts: [],
    limit: 500,
    tableCalculations: [],
  } as never;
  const memberToField = new Map([
    ["v.month", "v_month"],
    ["v.code", "v_code"],
    ["v.rate", "v_rate"],
  ]);
  const compiled = (series_by?: string) =>
    compileChart({ type: "line", x: "v.month", y: [{ member: "v.rate" }], series_by } as never, {
      memberToField,
      pivotValues: ["21288", "21289"],
    });

  it("每条系列在结果里有自己的值列，同一个 x 并成一行", () => {
    const { chartConfig, pivotDimensions } = compiled("v.code");
    const out = pivotForChart(chartConfig, pivotDimensions, metricQuery, items, rows, {} as never)!;
    const columns = out.pivotDetails.valuesColumns;
    expect(columns.map((c) => [c.referenceField, c.pivotValues[0]?.value])).toEqual([
      ["v_rate", "21288"],
      ["v_rate", "21289"],
    ]);
    expect(out.rows).toHaveLength(2);
    expect(out.rows[0][columns[0].pivotColumnName].value.raw).toBe("0.86");
    expect(out.rows[0][columns[1].pivotColumnName].value.raw).toBe("0.55");
    expect(out.rows[1][columns[0].pivotColumnName].value.raw).toBe("0.96");
  });

  it("同一个 x、同一条系列下有多行：报错，不悄悄只画第一行", () => {
    const { chartConfig, pivotDimensions } = compiled("v.code");
    const more = [...rows, { ...rows[0], v_name: cell("丙") }] as ResultRow[];
    expect(() =>
      pivotForChart(chartConfig, pivotDimensions, metricQuery, items, more, {} as never),
    ).toThrow("多行数据");
  });


  const wide = (n: number, metrics: string[]) => {
    const many = Array.from({ length: n }, (_, i) => ({
      v_month: cell("2026-01"),
      v_code: cell(`c${String(i).padStart(3, "0")}`),
      ...Object.fromEntries(metrics.map((m) => [m, cell("1")])),
    })) as unknown as ResultRow[];
    const y = metrics.map((m) => ({ member: `v.${m.slice(2)}` }));
    const map = new Map([...memberToField, ...metrics.map((m) => [`v.${m.slice(2)}`, m] as const)]);
    const { chartConfig, pivotDimensions } = compileChart(
      { type: "line", x: "v.month", y, series_by: "v.code" } as never,
      { memberToField: map, pivotValues: distinctValues(many, "v_code") },
    );
    const allItems = {
      ...(items as object),
      ...Object.fromEntries(
        metrics.map((m) => [
          m,
          { name: m.slice(2), table: "v", fieldType: "metric", type: "number" },
        ]),
      ),
    } as never;
    const query = {
      ...(metricQuery as object),
      dimensions: ["v_code", "v_month"],
      metrics,
    } as never;
    return () => pivotForChart(chartConfig, pivotDimensions, query, allItems, many, {} as never)!;
  };

  it("系列超过上限：报错写明多少条、最多多少条，不悄悄少画", () => {
    expect(wide(61, ["v_rate"])).toThrow(/61[^0-9]+60/);
    expect(wide(60, ["v_rate"])().pivotDetails.valuesColumns).toHaveLength(60);
    expect(wide(31, ["v_rate", "v_cost"])).toThrow(/62[^0-9]+60/);
    expect(wide(30, ["v_rate", "v_cost"])().pivotDetails.valuesColumns).toHaveLength(60);
  });

  it.each([
    ["布尔", [true, false]],
    ["数字", [1, 2]],
  ])("series_by 的取值是%s：系列里的值和透视列的值严格相等", (_, values) => {
    const typed = values.map((v, i) => ({
      v_month: cell("2026-01"),
      v_flag: { value: { raw: v, formatted: String(v) } },
      v_rate: cell(String(i)),
    })) as unknown as ResultRow[];
    const { chartConfig, pivotDimensions } = compileChart(
      { type: "line", x: "v.month", y: [{ member: "v.rate" }], series_by: "v.flag" } as never,
      {
        memberToField: new Map([...memberToField, ["v.flag", "v_flag"]]),
        pivotValues: distinctValues(typed, "v_flag"),
      },
    );
    const out = pivotForChart(
      chartConfig,
      pivotDimensions,
      { ...(metricQuery as object), dimensions: ["v_flag", "v_month"] } as never,
      { ...(items as object), v_flag: dimension("flag") } as never,
      typed,
      {} as never,
    )!;
    const series = (
      chartConfig as {
        config: {
          eChartsConfig: { series: { encode: { yRef: { pivotValues: { value: unknown }[] } } }[] };
        };
      }
    ).config.eChartsConfig.series;
    const inSeries = series.map((s) => s.encode.yRef.pivotValues[0].value);
    const inPivot = out.pivotDetails.valuesColumns.map((c) => c.pivotValues[0].value);
    expect(inSeries).toEqual(values);
    inSeries.forEach((v) => expect(inPivot.some((p) => p === v)).toBe(true));
    expect(inPivot.every((p) => typeof p === typeof values[0])).toBe(true);
  });

  it("不拆系列：不透视，照扁平行画", () => {
    const { chartConfig, pivotDimensions } = compiled();
    expect(
      pivotForChart(chartConfig, pivotDimensions, metricQuery, items, rows, {} as never),
    ).toBeNull();
  });
});
