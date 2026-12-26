import { beforeEach, describe, expect, it } from "vitest";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import {
  askAi,
  askFor,
  dashboardNameOf,
  dashboardQueries,
  hasAskAiHost,
  lastChartQuery,
  recordChartQuery,
  recordExploreQuery,
  recordDashboardName,
  registerAskAiHost,
  resetAskAi,
  type AskAi,
  exploreQueryFor,
} from "./ask-ai";

const request = (tag: string, model = "m1", view = "v1"): NativeQueryRequest =>
  ({
    model_id: model,
    view,
    query: { measures: [`${view}.${tag}`], dimensions: [], filters: [] },
  }) as unknown as NativeQueryRequest;
const tag = (r: NativeQueryRequest | undefined) =>
  (r?.query as { measures: string[] } | undefined)?.measures[0]?.split(".")[1];

beforeEach(resetAskAi);

describe("记下每张图最近一次的查询", () => {
  it("同一张图先后在看板 A 上记两次：取后一次（带不带看板都是）", () => {
    recordChartQuery({ chartUuid: "c", dashboardUuid: "A" }, request("first"), "营收");
    recordChartQuery({ chartUuid: "c", dashboardUuid: "A" }, request("second"), "营收");
    expect(tag(lastChartQuery("c", "A"))).toBe("second");
    expect(tag(lastChartQuery("c"))).toBe("second");
  });

  it("看板 B 上没记过：退回不带看板的那份（图表页上跑过的）", () => {
    recordChartQuery({ chartUuid: "c" }, request("alone"), "营收");
    recordChartQuery({ chartUuid: "c", dashboardUuid: "A" }, request("onA"), "营收");
    expect(tag(lastChartQuery("c", "B"))).toBe("onA");
    resetAskAi();
    recordChartQuery({ chartUuid: "c" }, request("alone"), "营收");
    expect(tag(lastChartQuery("c", "B"))).toBe("alone");
  });

  it("同一张图在看板的两张卡片上：按（看板, 图表）取，不传卡片编号", () => {
    recordChartQuery({ chartUuid: "c", dashboardUuid: "A" }, request("tile1"), "营收");
    recordChartQuery({ chartUuid: "c", dashboardUuid: "A" }, request("tile2"), "营收");
    expect(dashboardQueries("A")).toHaveLength(1);
    expect(tag(dashboardQueries("A")[0]!.query)).toBe("tile2");
  });

  it("看板的各图块：每张图只留最近一次，最多 12 个，旧的在前", () => {
    for (const id of ["a", "b", "c"]) {
      recordChartQuery({ chartUuid: id, dashboardUuid: "A" }, request(`${id}1`), `图${id}`);
    }
    recordChartQuery({ chartUuid: "b", dashboardUuid: "A" }, request("b2"), "图b");
    const tiles = dashboardQueries("A");
    expect(tiles.map((t) => [t.chartUuid, t.label, tag(t.query)])).toEqual([
      ["a", "图a", "a1"],
      ["c", "图c", "c1"],
      ["b", "图b", "b2"],
    ]);

    resetAskAi();
    for (let i = 0; i < 13; i += 1) {
      recordChartQuery({ chartUuid: `c${i}`, dashboardUuid: "A" }, request(`q${i}`), `图${i}`);
    }
    const last = dashboardQueries("A");
    expect(last).toHaveLength(12);
    expect(last[0]!.chartUuid).toBe("c1");
    expect(last.at(-1)!.chartUuid).toBe("c12");
  });

  it("别的看板的图块不混进来", () => {
    recordChartQuery({ chartUuid: "x", dashboardUuid: "A" }, request("onA"), "图x");
    recordChartQuery({ chartUuid: "y", dashboardUuid: "B" }, request("onB"), "图y");
    expect(dashboardQueries("A").map((t) => t.chartUuid)).toEqual(["x"]);
    expect(dashboardQueries("none")).toEqual([]);
  });

  it("最多保留 200 个键，超出淘汰最早的", () => {
    for (let i = 0; i < 201; i += 1) recordChartQuery({ chartUuid: `c${i}` }, request(`q${i}`), "");
    expect(lastChartQuery("c0")).toBeUndefined();
    expect(tag(lastChartQuery("c1"))).toBe("q1");
    expect(tag(lastChartQuery("c200"))).toBe("q200");
  });

  it("没记过的图查不到（图还没跑完就点问 AI）", () => {
    expect(lastChartQuery("never")).toBeUndefined();
    expect(lastChartQuery("never", "A")).toBeUndefined();
  });
});

describe("宿主登记的“问 AI”回调", () => {
  const ask: AskAi = { kind: "chart", id: "c", label: "营收" };

  it("没有宿主时 askAi 不抛错，也没有按钮可显示", () => {
    expect(hasAskAiHost()).toBe(false);
    expect(() => askAi(ask)).not.toThrow();
  });

  it("登记后收到同一个对象；撤销后不再收到", () => {
    const got: AskAi[] = [];
    const off = registerAskAiHost((a) => got.push(a));
    expect(hasAskAiHost()).toBe(true);
    askAi(ask);
    expect(got).toEqual([ask]);
    expect(got[0]).toBe(ask);
    off();
    askAi(ask);
    expect(got).toHaveLength(1);
    expect(hasAskAiHost()).toBe(false);
  });

  it("挂着的外壳不止一个（页签保活）：最后登记的收，它撤销后退回上一个", () => {
    const first: AskAi[] = [];
    const second: AskAi[] = [];
    const offFirst = registerAskAiHost((a) => first.push(a));
    const offSecond = registerAskAiHost((a) => second.push(a));
    askAi(ask);
    offSecond();
    askAi(ask);
    expect([first.length, second.length]).toEqual([1, 1]);
    offFirst();
    expect(hasAskAiHost()).toBe(false);
  });
});

describe("探索页正在拼的查询", () => {
  it("记下 m1/v1 的查询后，用 m1/v1 取得到，用 m1/v2 或别的模型取不到", () => {
    recordExploreQuery(request("拼着", "m1", "v1"));
    expect(tag(exploreQueryFor("m1", "v1"))).toBe("拼着");
    expect(exploreQueryFor("m1", "v2")).toBeUndefined();
    expect(exploreQueryFor("m2", "v1")).toBeUndefined();
  });

  it("后来的覆盖先前的；换了模型后上一个页面留下的查询不会被带上", () => {
    recordExploreQuery(request("old", "m1", "v1"));
    recordExploreQuery(request("new", "m2", "v9"));
    expect(exploreQueryFor("m1", "v1")).toBeUndefined();
    expect(tag(exploreQueryFor("m2", "v9"))).toBe("new");
  });
});

describe("askFor：上游按钮只给编号，据此拼出“问的是什么”", () => {
  it("看板里的图块：带这张图在这个看板上最近一次的查询和名字", () => {
    recordChartQuery({ chartUuid: "c", dashboardUuid: "A" }, request("onA"), "退款额");
    recordChartQuery({ chartUuid: "c" }, request("alone"), "退款额");
    const ask = askFor({ chartUuid: "c", dashboardUuid: "A" });
    expect(ask).toMatchObject({ kind: "chart", id: "c", label: "退款额", dashboardId: "A" });
    expect(tag(ask.query)).toBe("onA");
  });

  it("图还没跑完（没记过）：只有编号，没有查询；助手先 report_get 读定义", () => {
    const ask = askFor({ chartUuid: "never", dashboardUuid: "A" });
    expect(ask).toEqual({ kind: "chart", id: "never", label: "", dashboardId: "A" });
    expect("query" in ask).toBe(false);
  });

  it("看板页头：各图块最近一次的查询，名字取看板被读到时记下的", () => {
    recordChartQuery({ chartUuid: "x", dashboardUuid: "A" }, request("qx"), "图x");
    recordDashboardName("A", "售后看板");
    const ask = askFor({ dashboardUuid: "A" });
    expect(ask).toMatchObject({ kind: "dashboard", id: "A", label: "售后看板" });
    expect(ask.queries).toHaveLength(1);
    expect(dashboardNameOf("never")).toBeUndefined();
  });

  it("数据应用：只有编号，不带查询", () => {
    expect(askFor({ dataAppUuid: "app1", dashboardUuid: "A" })).toEqual({
      kind: "dataapp",
      id: "app1",
      label: "",
    });
  });
});
