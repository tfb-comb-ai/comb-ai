import { describe, expect, it } from "vitest";

import type {
  NativeQueryRequest,
  NativeQueryResult,
  PublishedSemanticModel,
} from "@/lib/contracts.gen";
import {
  describeRequest,
  goneRequests,
  entriesOf,
  MAX_PER_CARD,
  recordQuery,
  recordSnapshot,
  requestsOf,
  snapshotOf,
  stableKey,
} from "./card-queries";

const request = (extra: Record<string, unknown> = {}, view = "sales"): NativeQueryRequest =>
  ({
    model_id: "m1",
    view,
    query: { measures: [`${view}.gmv`], ...extra },
  }) as NativeQueryRequest;
const result = (n: number) =>
  ({ annotation: {}, data: [{ n }], release_id: "r", snapshot_set_id: "s" }) as NativeQueryResult;

describe("stableKey：键排序后的 JSON", () => {
  it("对象键顺序不影响；数组顺序有意义；嵌套的也排", () => {
    expect(stableKey({ a: 1, b: { d: 1, c: 2 } })).toBe(stableKey({ b: { c: 2, d: 1 }, a: 1 }));
    expect(stableKey({ a: [1, 2] })).not.toBe(stableKey({ a: [2, 1] }));
    expect(stableKey({ a: 1 })).not.toBe(stableKey({ a: "1" }));
  });
  it("undefined 的键和没有这个键一样（JSON 序列化会丢它）", () => {
    expect(stableKey({ a: 1, b: undefined })).toBe(stableKey({ a: 1 }));
  });
});

describe("recordQuery：每张图卡眼下真正发出的请求", () => {
  it("同一张图卡同一份请求只留一份，结果换成最新的（请求的键顺序换了也算同一份）", () => {
    let state = recordQuery({}, { card: "trend", request: request(), result: result(1) });
    state = recordQuery(state, {
      card: "trend",
      request: { query: { measures: ["sales.gmv"] }, view: "sales", model_id: "m1" } as never,
      result: result(2),
    });
    expect(entriesOf(state, "trend")).toHaveLength(1);
    expect(entriesOf(state, "trend")[0]!.result).toEqual(result(2));
  });

  it("再发一次旧请求：它成为最近的一份（「最近一份」是 requestsOf 的最后一个）", () => {
    const a = request({ limit: 1 });
    const b = request({ limit: 2 });
    let state = recordQuery({}, { card: "c", request: a, result: result(1) });
    state = recordQuery(state, { card: "c", request: b, result: result(2) });
    state = recordQuery(state, { card: "c", request: a, result: result(3) });
    expect(requestsOf(state, "c")).toEqual([b, a]);
  });

  it(`每张图卡最多 ${MAX_PER_CARD} 份，超了丢最早的；别的图卡不受影响`, () => {
    let state = recordQuery({}, { card: "other", request: request(), result: result(0) });
    for (let i = 0; i < MAX_PER_CARD + 2; i++)
      state = recordQuery(state, { card: "c", request: request({ limit: i }), result: result(i) });
    const kept = requestsOf(state, "c");
    expect(kept).toHaveLength(MAX_PER_CARD);
    expect((kept[0]!.query as { limit?: number }).limit).toBe(2);
    expect((kept.at(-1)!.query as { limit?: number }).limit).toBe(MAX_PER_CARD + 1);
    expect(requestsOf(state, "other")).toHaveLength(1);
  });

  it("没有图卡编号的记在空字符串下", () => {
    const state = recordQuery({}, { request: request(), result: result(1) });
    expect(requestsOf(state, "")).toHaveLength(1);
    expect(requestsOf(state, "trend")).toEqual([]);
  });

  it("失败的取数也记下请求和原因；同一请求之后成功了，原因去掉", () => {
    let state = recordQuery({}, { card: "c", request: request(), error: "没有权限" });
    expect(entriesOf(state, "c")[0]).toMatchObject({ error: "没有权限" });
    expect(entriesOf(state, "c")[0]!.result).toBeUndefined();
    state = recordQuery(state, { card: "c", request: request(), result: result(1) });
    expect(entriesOf(state, "c")).toHaveLength(1);
    expect(entriesOf(state, "c")[0]!.error).toBeUndefined();
    expect(entriesOf(state, "c")[0]!.result).toEqual(result(1));
  });

  it("不改传进来的状态（React 的 setState 要新对象）", () => {
    const before = recordQuery({}, { card: "c", request: request(), result: result(1) });
    const frozen = JSON.stringify(before);
    recordQuery(before, { card: "c", request: request({ limit: 5 }), result: result(2) });
    expect(JSON.stringify(before)).toBe(frozen);
  });
});

describe("recordSnapshot：导出离线文件用的、不按图卡封顶的记录", () => {
  it("同一请求留最新的结果；失败的不进快照；没图卡编号也照样进", () => {
    let store = recordSnapshot({}, { request: request({ limit: 1 }), result: result(1) });
    store = recordSnapshot(store, { request: request({ limit: 1 }), result: result(2) });
    store = recordSnapshot(store, { card: "c", request: request({ limit: 2 }), error: "x" });
    const list = snapshotOf(store);
    expect(list).toHaveLength(1);
    expect(list[0]!.result).toEqual(result(2));
  });

  it("一张图卡发了很多份不同的请求（超过每图卡的上限）：快照一份都不丢", () => {
    let store = {};
    for (let i = 0; i < MAX_PER_CARD + 4; i++)
      store = recordSnapshot(store, {
        card: "c",
        request: request({ limit: i }),
        result: result(i),
      });
    expect(snapshotOf(store)).toHaveLength(MAX_PER_CARD + 4);
  });
});

describe("describeRequest：把请求翻成人看得懂的", () => {
  const model = {
    id: "m1",
    name: "销售模型",
    views: ["sales"],
    members: [
      {
        name: "sales",
        title: "销售视图",
        measures: [{ name: "gmv", label: "成交额", type: "number" }],
        dimensions: [
          { name: "region", label: "区域", type: "string" },
          { name: "day", label: "日期", type: "time" },
        ],
      },
    ],
  } as unknown as PublishedSemanticModel;

  it("度量、维度取显示名；取不到回退技术名；带视图前缀的成员也找得到", () => {
    const d = describeRequest(
      request({ measures: ["sales.gmv", "sales.unknown"], dimensions: ["sales.region"] }),
      model,
    );
    expect(d.model).toBe("销售模型");
    expect(d.view).toBe("销售视图");
    expect(d.measures).toEqual([
      { name: "sales.gmv", label: "成交额" },
      { name: "sales.unknown", label: "sales.unknown" },
    ]);
    expect(d.dimensions).toEqual([{ name: "sales.region", label: "区域" }]);
  });

  it("没有模型信息（没权限 / 没取到）：全用技术名，模型名用编号", () => {
    const d = describeRequest(request({ dimensions: ["sales.region"] }));
    expect(d.model).toBe("m1");
    expect(d.view).toBe("sales");
    expect(d.dimensions).toEqual([{ name: "sales.region", label: "sales.region" }]);
  });

  it("时间范围和粒度、筛选、排序、行数原样带出", () => {
    const d = describeRequest(
      request({
        timeDimensions: [
          { dimension: "sales.day", granularity: "month", dateRange: ["2026-01-01", "2026-06-30"] },
          { dimension: "sales.day", dateRange: "last 7 days" },
        ],
        filters: [
          { member: "sales.region", operator: "equals", values: ["华东", "华北"] },
          { member: "sales.region", operator: "set" },
        ],
        order: [["sales.gmv", "desc"]],
        limit: 50,
      }),
      model,
    );
    expect(d.time).toEqual([
      {
        field: { name: "sales.day", label: "日期" },
        granularity: "month",
        range: ["2026-01-01", "2026-06-30"],
      },
      { field: { name: "sales.day", label: "日期" }, range: "last 7 days" },
    ]);
    expect(d.filters).toEqual([
      {
        field: { name: "sales.region", label: "区域" },
        operator: "equals",
        values: ["华东", "华北"],
      },
      { field: { name: "sales.region", label: "区域" }, operator: "set", values: [] },
    ]);
    expect(d.order).toEqual([{ field: { name: "sales.gmv", label: "成交额" }, direction: "desc" }]);
    expect(d.limit).toBe(50);
  });

  it("嵌套的 and / or 筛选展开成叶子条件，or 里的带 group 标记", () => {
    const d = describeRequest(
      request({
        filters: [
          {
            or: [
              { member: "sales.region", operator: "equals", values: ["华东"] },
              { and: [{ member: "sales.day", operator: "gt", values: ["2026-01-01"] }] },
            ],
          },
        ],
      }),
      model,
    );
    expect(d.filters.map((f) => [f.field.name, f.group])).toEqual([
      ["sales.region", "or"],
      ["sales.day", "or"],
    ]);
  });

  it("页面自己拼的请求可能形状不对：不抛错，认得出的部分照给", () => {
    const d = describeRequest(
      {
        model_id: "m1",
        view: "sales",
        query: { measures: "oops", dimensions: [1, "sales.region"], order: { "sales.gmv": "asc" } },
      } as never,
      model,
    );
    expect(d.measures).toEqual([]);
    expect(d.dimensions).toEqual([{ name: "sales.region", label: "区域" }]);
    expect(d.order).toEqual([{ field: { name: "sales.gmv", label: "成交额" }, direction: "asc" }]);
  });
});

it("goneRequests：只取因为模型 / 视图用不了失败的，之后取到数了就不算", () => {
  const old = request({ dimensions: ["sales.region"] });
  const other = request({ dimensions: ["sales.month"] });
  let state = recordQuery({}, { card: "a", request: old, error: "用不了", gone: true });
  state = recordQuery(state, { card: "b", request: other, error: "没有权限", gone: false });
  expect(goneRequests(state)).toEqual([old]);
  state = recordQuery(state, { card: "a", request: old, result: {} as NativeQueryResult });
  expect(goneRequests(state)).toEqual([]);
});
