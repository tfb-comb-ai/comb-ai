import { beforeEach, describe, expect, it } from "vitest";
import type { ResponseMeta } from "@/lib/api";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import { recordChartQuery, recordDashboardName, resetAskAi } from "./ask-ai";
import {
  clientTiming,
  dashboardTimings,
  lastExploreTiming,
  lastQueryTiming,
  perfFor,
  perfHeadersFor,
  perfTargetFor,
  recordQueryTiming,
  registerPerfHost,
  resetPerf,
  type ClientTiming,
  type PerfTarget,
} from "./perf";

const timing = (patch: Partial<ClientTiming> = {}): ClientTiming => ({
  prepareMs: 1,
  networkMs: 0,
  renderMs: null,
  serverMs: {},
  requestIds: [],
  recordedPages: [],
  bytes: 0,
  rows: 0,
  at: 0,
  ...patch,
});

beforeEach(resetPerf);

describe("记下每张图最近一次取数的分段", () => {
  it("records per chart and per dashboard, latest wins", () => {
    recordQueryTiming({ chartUuid: "c1", dashboardUuid: "d1" }, timing({ networkMs: 5 }));
    recordQueryTiming({ chartUuid: "c1", dashboardUuid: "d1" }, timing({ networkMs: 9 }));
    expect(lastQueryTiming("c1", "d1")?.networkMs).toBe(9);
    expect(dashboardTimings("d1").map((t) => t.chartUuid)).toEqual(["c1"]);
  });

  it("有看板先取（看板, 图表）那份，没有退回不带看板的；别的看板的不混进来", () => {
    recordQueryTiming({ chartUuid: "c1" }, timing({ networkMs: 1 }));
    expect(lastQueryTiming("c1", "never")?.networkMs).toBe(1);
    recordQueryTiming({ chartUuid: "c1", dashboardUuid: "A" }, timing({ networkMs: 2 }));
    recordQueryTiming({ chartUuid: "c2", dashboardUuid: "B" }, timing({ networkMs: 3 }));
    expect(lastQueryTiming("c1", "A")?.networkMs).toBe(2);
    expect(dashboardTimings("A").map((t) => t.chartUuid)).toEqual(["c1"]);
    expect(dashboardTimings("none")).toEqual([]);
  });

  it("看板的各图块按执行顺序（再跑一次排到最后），带记下的图表名", () => {
    for (const id of ["a", "b", "c"]) {
      recordChartQuery({ chartUuid: id, dashboardUuid: "D" }, {} as never, `图${id}`);
      recordQueryTiming({ chartUuid: id, dashboardUuid: "D" }, timing({ rows: 1 }));
    }
    recordQueryTiming({ chartUuid: "a", dashboardUuid: "D" }, timing({ rows: 2 }));
    expect(dashboardTimings("D").map((t) => [t.chartUuid, t.label, t.timing.rows])).toEqual([
      ["b", "图b", 1],
      ["c", "图c", 1],
      ["a", "图a", 2],
    ]);
  });

  it("探索页单独一份，只留最近一次", () => {
    expect(lastExploreTiming()).toBeUndefined();
    recordQueryTiming({ explore: true }, timing({ rows: 1 }));
    recordQueryTiming({ explore: true }, timing({ rows: 2 }));
    expect(lastExploreTiming()?.rows).toBe(2);
    expect(lastQueryTiming("c1")).toBeUndefined();
  });

  it("试查询（草稿预览）单独一份：不盖掉线上探索页的，线上的也不冒充草稿的", () => {
    recordQueryTiming({ explore: true }, timing({ rows: 1 }));
    expect(lastExploreTiming(true)).toBeUndefined();
    recordQueryTiming({ explore: true, draft: true }, timing({ rows: 9 }));
    expect(lastExploreTiming(true)?.rows).toBe(9);
    expect(lastExploreTiming()?.rows).toBe(1);
    recordQueryTiming({ explore: true }, timing({ rows: 2 }));
    expect(lastExploreTiming(true)?.rows).toBe(9);
  });

  it("最多 200 个键，最早的先挤掉", () => {
    for (let i = 0; i < 201; i += 1) recordQueryTiming({ chartUuid: `c${i}` }, timing());
    expect(lastQueryTiming("c0")).toBeUndefined();
    expect(lastQueryTiming("c1")).toBeDefined();
    expect(lastQueryTiming("c200")).toBeDefined();
  });
});

const meta = (over: Partial<ResponseMeta>): ResponseMeta => ({
  requestId: null,
  perfRecorded: false,
  serverTiming: {},
  bytes: 0,
  startedAt: 0,
  finishedAt: 0,
  ...over,
});

describe("clientTiming：各页相加", () => {
  it("网络 = 各页（总时长 - 服务端 total）之和；服务端各段、字节、请求编号跨页相加", () => {
    const out = clientTiming(
      3,
      [
        meta({
          requestId: "r1",
          bytes: 100,
          startedAt: 100,
          finishedAt: 1100,
          serverTiming: { resolve: 12, cube_load: 850, total: 862 },
        }),
        meta({
          requestId: "r2",
          bytes: 50,
          startedAt: 1100,
          finishedAt: 1600,
          serverTiming: { cube_load: 380, total: 400 },
        }),
      ],
      70,
    );
    expect(out).toMatchObject({
      prepareMs: 3,
      networkMs: 1000 - 862 + (500 - 400),
      renderMs: null,
      serverMs: { resolve: 12, cube_load: 1230, total: 1262 },
      requestIds: ["r1", "r2"],
      bytes: 150,
      rows: 70,
    });
    expect(out?.at).toBeGreaterThan(0);
  });

  it("没有 Server-Timing 的页：整段都算网络；没有请求编号的不进列表", () => {
    const out = clientTiming(0, [meta({ startedAt: 10, finishedAt: 60 })], 0);
    expect(out).toMatchObject({ networkMs: 50, serverMs: {}, requestIds: [] });
  });

  it("一页都没收到（共用了别人的在飞请求）：没有分段可记", () => {
    expect(clientTiming(1, [], 5)).toBeUndefined();
  });

  it("被监控记下的页单独列出来（补报用）：只认响应头，各页网络各算各的", () => {
    const out = clientTiming(
      3,
      [
        meta({
          requestId: "r1",
          perfRecorded: true,
          startedAt: 0,
          finishedAt: 100,
          serverTiming: { total: 60 },
        }),
        meta({ requestId: "r2", startedAt: 0, finishedAt: 50 }),
      ],
      1,
    );
    expect(out?.recordedPages).toEqual([{ requestId: "r1", networkMs: 40 }]);
    expect(out?.requestIds).toEqual(["r1", "r2"]);
  });
});

describe("perfHeadersFor：按计时键给取数请求带上来源和归属", () => {
  it("图表页：来源 chart，报表是图表自己", () => {
    expect(perfHeadersFor({ chartUuid: "c1" })).toEqual({
      "X-Shuzi-Query-Source": "chart",
      "X-Shuzi-Report": "c1",
    });
  });

  it("看板图块：来源 dashboard，报表是看板、图块用图表编号标（同分析入口的约定）", () => {
    expect(perfHeadersFor({ chartUuid: "c1", dashboardUuid: "d1" })).toEqual({
      "X-Shuzi-Query-Source": "dashboard",
      "X-Shuzi-Report": "d1",
      "X-Shuzi-Tile": "c1",
    });
  });

  it("探索页是 explore，其中的试查询（草稿预览）是 trial", () => {
    expect(perfHeadersFor({ explore: true })).toEqual({ "X-Shuzi-Query-Source": "explore" });
    expect(perfHeadersFor({ explore: true, draft: true })).toEqual({
      "X-Shuzi-Query-Source": "trial",
    });
  });

  it("没有计时键（合计、分箱范围、导出）：不带任何头，后端当接口调用", () => {
    expect(perfHeadersFor(undefined)).toEqual({});
  });
});

const request = (tag: string) =>
  ({
    model_id: "m",
    view: "v",
    query: { measures: [`v.${tag}`] },
  }) as unknown as NativeQueryRequest;

describe("性能宿主：没登记就什么都不做", () => {
  beforeEach(() => {
    resetAskAi();
    resetPerf();
  });

  it("没有宿主时 perfFor 不触发任何回调", () => {
    recordChartQuery({ chartUuid: "c1" }, request("a"), "营收");
    const seen: PerfTarget[] = [];
    const off = registerPerfHost((target) => seen.push(target));
    off();
    perfFor({ chartUuid: "c1" });
    expect(seen).toEqual([]);
  });

  it("有宿主：图表给出真实发出的请求、计时、名字；多个宿主交给最后登记的", () => {
    recordChartQuery({ chartUuid: "c1" }, request("a"), "营收");
    recordQueryTiming({ chartUuid: "c1" }, timing({ rows: 7 }));
    const first: PerfTarget[] = [];
    const last: PerfTarget[] = [];
    registerPerfHost((target) => first.push(target));
    registerPerfHost((target) => last.push(target));
    perfFor({ chartUuid: "c1" });
    expect(first).toEqual([]);
    expect(last).toHaveLength(1);
    expect(last[0]).toMatchObject({ kind: "chart", id: "c1", label: "营收" });
    expect((last[0] as { client?: ClientTiming }).client?.rows).toBe(7);
  });

  it("图表还没跑过（没有记下的请求）：没有目标，宿主不会被叫", () => {
    const seen: PerfTarget[] = [];
    registerPerfHost((target) => seen.push(target));
    expect(perfTargetFor({ chartUuid: "never" })).toBeUndefined();
    perfFor({ chartUuid: "never" });
    expect(seen).toEqual([]);
  });

  it("看板上的图块：取（看板, 图表）那一份请求和计时，report / tile 编号分别是看板和图表", () => {
    recordChartQuery({ chartUuid: "c1", dashboardUuid: "D" }, request("onD"), "营收");
    recordChartQuery({ chartUuid: "c1" }, request("alone"), "营收");
    recordQueryTiming({ chartUuid: "c1", dashboardUuid: "D" }, timing({ rows: 3 }));
    const target = perfTargetFor({ chartUuid: "c1", dashboardUuid: "D" });
    expect(target).toMatchObject({
      kind: "chart",
      id: "c1",
      dashboardId: "D",
      source: "dashboard",
    });
    expect((target as { request: NativeQueryRequest }).request).toMatchObject({
      query: { measures: ["v.onD"] },
    });
  });

  it("看板页头：带各图块的计时（最近执行的在后）和看板名；一个都没有就没有目标", () => {
    expect(perfTargetFor({ dashboardUuid: "D" })).toBeUndefined();
    recordDashboardName("D", "月度看板");
    recordChartQuery({ chartUuid: "a", dashboardUuid: "D" }, request("a"), "图A");
    recordQueryTiming({ chartUuid: "a", dashboardUuid: "D" }, timing({ rows: 1 }));
    const target = perfTargetFor({ dashboardUuid: "D" });
    expect(target).toMatchObject({ kind: "dashboard", id: "D", label: "月度看板" });
    expect((target as { tiles: { chartUuid: string }[] }).tiles.map((t) => t.chartUuid)).toEqual([
      "a",
    ]);
  });

  it("数据应用不分析性能", () => {
    expect(perfTargetFor({ dataAppUuid: "x" })).toBeUndefined();
  });
});
