import { describe, expect, it } from "vitest";
import { buildIndex, indexKey, queryIdOf, queryRequestOf, repairMessage } from "./charts";
import { receiptText, type Receipt } from "./receipt";
import type { UiPart } from "./tool-groups";

const query = (id: string, model = "m", output?: unknown): UiPart => ({
  type: "tool-cube_query",
  toolCallId: id,
  state: "output-available",
  input: { model_id: model, view: "v", query: {} },
  output,
});
const chart = (id: string, chartId: string, version: number, queryId: string): UiPart => ({
  type: "tool-make_chart",
  toolCallId: id,
  state: "output-available",
  input: { chart: { type: "column", x: "v.a", y: [{ member: "v.b" }], version } },
  output: { chart_id: chartId, version, query_id: queryId },
});

describe("queryIdOf：query_id 的三种来源", () => {
  it("落库后的引用、流式中的完整结果（带 query_id）、都没有时用调用 id", () => {
    expect(queryIdOf(query("call_1", "m", { queryId: "call_1~2", rowCount: 3 }))).toBe("call_1~2");
    expect(queryIdOf(query("call_1", "m", { query_id: "call_1~3", data: [] }))).toBe("call_1~3");
    expect(queryIdOf(query("call_9", "m", undefined))).toBe("call_9");
  });
});

describe("buildIndex", () => {
  it("图按 chart_id 归并成版本序列（跨消息），版本升序", () => {
    const index = buildIndex([
      { parts: [query("c1"), chart("t2", "chart_x", 2, "c1")] },
      { parts: [chart("t1", "chart_x", 1, "c1")] },
    ]);
    expect(index.charts.get("chart_x")!.map((v) => v.version)).toEqual([1, 2]);
    expect(index.charts.get("chart_x")![0]).toMatchObject({ toolCallId: "t1", queryId: "c1" });
  });

  it("查询按 query_id 记请求体：撞了调用 id 的两次查询各是各的", () => {
    const index = buildIndex([
      { parts: [query("call_1", "first", { queryId: "call_1" })] },
      { parts: [query("call_1", "second", { queryId: "call_1~2" })] },
    ]);
    expect((index.queries.get("call_1") as { model_id: string }).model_id).toBe("first");
    expect((index.queries.get("call_1~2") as { model_id: string }).model_id).toBe("second");
  });

  it("没跑完的图（还在流式）不进索引；缺 chart_id 的忽略", () => {
    const running: UiPart = {
      type: "tool-make_chart",
      toolCallId: "t",
      state: "input-available",
      input: {},
    };
    const broken: UiPart = { ...chart("t3", "", 1, "c1") };
    expect(buildIndex([{ parts: [running, broken] }]).charts.size).toBe(0);
  });
});

const COMPILED = {
  model_id: "m",
  view: "v",
  query: { measures: ["v.x_cur", "v.x_prev"], dimensions: ["v.region"] },
  overlay: { measures: [{ name: "x_cur", aggregation: "sum", source: "a" }] },
  post: { calculations: [{ name: "x_c0", sql: "1" }] },
};
const compare = (id: string, output?: unknown): UiPart => ({
  type: "tool-cube_compare",
  toolCallId: id,
  state: "output-available",

  input: { model_id: "m", view: "v", measure: "v.a", current: {}, previous: {} },
  output,
});

describe("buildIndex：cube_compare", () => {
  it("请求取自输出引用里的 request（编译后的查询），不是调用参数", () => {
    const index = buildIndex([
      { parts: [compare("call_c", { queryId: "call_c", rowCount: 2, request: COMPILED })] },
    ]);
    expect(index.queries.get("call_c")).toEqual(COMPILED);
  });

  it("没有 request（还在流式、或旧数据）就不进索引：不拿调用参数去顶", () => {
    const index = buildIndex([
      { parts: [compare("c1", undefined), compare("c2", { queryId: "c2", rowCount: 1 })] },
    ]);
    expect(index.queries.size).toBe(0);
  });

  it("图可以引用 cube_compare 的 query_id", () => {
    const index = buildIndex([
      {
        parts: [
          compare("call_c", { queryId: "call_c", request: COMPILED }),
          chart("t1", "chart_x", 1, "call_c"),
        ],
      },
    ]);
    expect(index.charts.get("chart_x")![0]!.queryId).toBe("call_c");
    expect(index.queries.has("call_c")).toBe(true);
  });
});

describe("repairMessage", () => {
  it("带上 chart_id 和错误原文，要求沿用同一个 chart_id", () => {
    const text = repairMessage("chart_x", "Vega 报错：unknown field");
    expect(text).toContain("chart_x");
    expect(text).toContain("unknown field");
    expect(text).toContain("make_chart");
  });
});

describe("indexKey", () => {
  it("内容相同的两次重建，签名相同（流式输出每个事件都会重建索引）", () => {
    const parts = [query("q1"), chart("c1", "chart_a", 1, "q1")];
    const a = buildIndex([{ parts }]);
    const b = buildIndex([{ parts }]);
    expect(a).not.toBe(b);
    expect(indexKey(a)).toBe(indexKey(b));
  });

  it("多了一版图或换了查询，签名就变", () => {
    const base = indexKey(buildIndex([{ parts: [query("q1"), chart("c1", "chart_a", 1, "q1")] }]));
    const moreVersions = [
      query("q1"),
      chart("c1", "chart_a", 1, "q1"),
      chart("c2", "chart_a", 2, "q1"),
    ];
    expect(indexKey(buildIndex([{ parts: moreVersions }]))).not.toBe(base);
    const otherModel = [query("q1", "other"), chart("c1", "chart_a", 1, "q1")];
    expect(indexKey(buildIndex([{ parts: otherModel }]))).not.toBe(base);
  });
});

describe("buildIndex：写入回执", () => {
  const receipt: Receipt = {
    call: "call_edit",
    items: [{ kind: "model", code: "finance", status: "applied" }],
  };
  const text = (value: string): UiPart => ({ type: "text", text: value });

  it("用户消息里的回执按 call 进索引", () => {
    const index = buildIndex([{ role: "user", parts: [text(receiptText(receipt))] }]);
    expect(index.receipts.get("call_edit")).toEqual(receipt);
  });

  it("助手消息里的同样文字不算（回执只可能是用户这一侧发来的）", () => {
    const index = buildIndex([{ role: "assistant", parts: [text(receiptText(receipt))] }]);
    expect(index.receipts.size).toBe(0);
  });

  it("没写 role 的老调用方（图 / 查询索引）照旧", () => {
    expect(buildIndex([{ parts: [text(receiptText(receipt))] }]).receipts.size).toBe(0);
  });

  it("indexKey 随回执变化：卡片据此从“待处理”变成结果", () => {
    const before = indexKey(buildIndex([{ role: "user", parts: [text("你好")] }]));
    const after = indexKey(buildIndex([{ role: "user", parts: [text(receiptText(receipt))] }]));
    expect(after).not.toBe(before);
  });
});

describe("buildIndex：服务端修正过的图", () => {
  it("输出里带 chart（服务端修正过的规格）就用它画，调用参数里是大模型原样写的", () => {
    const repaired: UiPart = {
      type: "tool-make_chart",
      toolCallId: "t1",
      state: "output-available",
      input: { chart: { type: "line", x: "v.day.month", y: [{ member: "v.b" }] } },
      output: {
        chart_id: "chart_x",
        version: 1,
        query_id: "c1",
        chart: { type: "line", x: "v.day", y: [{ member: "v.b" }] },
        notes: ["x 已按「v.day」理解"],
      },
    };
    const index = buildIndex([{ parts: [query("c1"), repaired] }]);
    expect(index.charts.get("chart_x")![0]!.spec).toMatchObject({ x: "v.day" });
  });
});

describe("queryRequestOf：参数被服务端修正过的 cube_query", () => {
  it("输出引用里带 request 就用它重跑（调用参数是大模型写错的那份）", () => {
    const part: UiPart = {
      type: "tool-cube_query",
      toolCallId: "c1",
      state: "output-available",
      input: { model_id: "m", view: "v", query: { measures: ["v.a"], overlay: {} } },
      output: { queryId: "c1", request: { model_id: "m", view: "v", query: {}, overlay: {} } },
    };
    expect(queryRequestOf(part)).toMatchObject({ overlay: {}, query: {} });
    expect(queryRequestOf({ ...part, output: { queryId: "c1" } })).toBe(part.input);
  });

  it("重跑时去掉 responseFormat / compareShape：表按一行一个对象画", () => {
    const part: UiPart = {
      type: "tool-cube_query",
      toolCallId: "c2",
      state: "output-available",
      input: {
        model_id: "m",
        view: "v",
        query: { measures: ["v.a"], responseFormat: "compact" },
      },
      output: { queryId: "c2" },
    };
    expect(queryRequestOf(part)).toEqual({
      model_id: "m",
      view: "v",
      query: { measures: ["v.a"] },
    });
  });
});
