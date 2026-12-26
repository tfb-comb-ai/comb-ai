import { describe, expect, it } from "vitest";
import type { AskAi } from "@/lightdash/adapter";

import {
  explorerAsk,
  hostAvailable,
  labeled,
  mergeContext,
  shortcutsFor,
  toContextItem,
} from "./ask-ai";

const query = { model_id: "m", view: "v", query: { measures: ["v.amount"] } } as never;
const text = {
  summarizeChart: () => "总结这张图",
  summarizeDashboard: () => "总结这个看板",
  compare: () => "和上期比变了多少、为什么",
  anomalies: () => "有没有异常值",
  split: () => "按某个维度拆开看",
  focus: () => "哪几张图最值得关注",
};

describe("toContextItem：点的是什么，助手就拿到什么", () => {
  it("看板里的图块：带查询和所属看板的编号", () => {
    const ask: AskAi = { kind: "chart", id: "c1", label: "营收", dashboardId: "d1", query };
    expect(toContextItem(ask)).toEqual({
      kind: "chart",
      id: "c1",
      label: "营收",
      report: "d1",
      query,
    });
  });

  it("图表页上的图：没有看板就没有 report；图还没跑完（没有查询）也不带 query", () => {
    expect(toContextItem({ kind: "chart", id: "c1", label: "营收", query })).toEqual({
      kind: "chart",
      id: "c1",
      label: "营收",
      query,
    });
    const pending = toContextItem({ kind: "chart", id: "c1", label: "营收" });
    expect(pending).toEqual({ kind: "chart", id: "c1", label: "营收" });
    expect("query" in pending).toBe(false);
  });

  it("看板：带各图块最近一次的查询（标签 + 查询）", () => {
    const ask: AskAi = {
      kind: "dashboard",
      id: "d1",
      label: "售后看板",
      queries: [
        { chartUuid: "c1", label: "退款额", query },
        { chartUuid: "c2", label: "退款率", query },
      ],
    };
    expect(toContextItem(ask)).toEqual({
      kind: "dashboard",
      id: "d1",
      label: "售后看板",
      queries: [
        { label: "退款额", query },
        { label: "退款率", query },
      ],
    });
  });

  it("一个图块的查询也没记到的看板：不带 queries（助手先用 report_get 读定义）", () => {
    const item = toContextItem({ kind: "dashboard", id: "d1", label: "看板", queries: [] });
    expect("queries" in item).toBe(false);
  });

  it("数据应用等：只有名字，没有查询", () => {
    expect(toContextItem({ kind: "dataapp", id: "a1", label: "小工具" })).toEqual({
      kind: "dataapp",
      id: "a1",
      label: "小工具",
    });
  });
});

describe("labeled：适配层没记到名字时退回编号", () => {
  it("有名字就用名字；没有就用编号的前 8 位（标签不能是空的）", () => {
    expect(labeled({ kind: "chart", id: "c1", label: "营收" }).label).toBe("营收");
    expect(labeled({ kind: "chart", id: "46a37b3d-e637-5bbb-8ce1", label: "" }).label).toBe(
      "46a37b3d",
    );
  });
});

describe("shortcutsFor：快捷问题", () => {
  it("图固定四条；看板三条（总结这个看板、和上期比、哪几张图最值得关注）", () => {
    expect(shortcutsFor({ kind: "chart", id: "c", label: "x" }, text)).toEqual([
      "总结这张图",
      "和上期比变了多少、为什么",
      "有没有异常值",
      "按某个维度拆开看",
    ]);
    expect(shortcutsFor({ kind: "dashboard", id: "d", label: "x" }, text)).toEqual([
      "总结这个看板",
      "和上期比变了多少、为什么",
      "哪几张图最值得关注",
    ]);
  });

  it("其余报表类型按图的四条", () => {
    expect(shortcutsFor({ kind: "perspective", id: "p", label: "x" }, text)).toHaveLength(4);
  });
});

describe("hostAvailable：有没有可用的大模型", () => {
  it("还在加载算有（按钮不闪），空列表没有，其余有", () => {
    expect(hostAvailable(undefined)).toBe(true);
    expect(hostAvailable([])).toBe(false);
    expect(hostAvailable([1])).toBe(true);
  });
});

describe("mergeContext：问 AI 带的上下文和页面登记的合并", () => {
  const registered = [
    { kind: "dashboard", id: "d1", label: "看板（页面登记的）" },
    { kind: "view", id: "m.v", label: "v" },
  ];

  it("kind+id 相同的以问 AI 带的为准（它带着查询）", () => {
    const ask = { kind: "dashboard", id: "d1", label: "看板", queries: [{ label: "图", query }] };
    const merged = mergeContext(registered, [ask]);
    expect(merged).toHaveLength(2);
    expect(merged.find((item) => item.id === "d1")).toBe(ask);
  });

  it("超过 8 条时丢页面登记里最早的，问 AI 带的永远在", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      kind: "view",
      id: `v${i}`,
      label: `v${i}`,
    }));
    const ask = { kind: "chart", id: "c1", label: "图" };
    const merged = mergeContext(many, [ask]);
    expect(merged).toHaveLength(8);
    expect(merged.at(-1)).toBe(ask);
    expect(merged.map((item) => item.id)).not.toContain("v0");
  });

  it("没有问 AI 的上下文时原样返回页面登记的", () => {
    expect(mergeContext(registered, [])).toEqual(registered);
  });
});

describe("自有报表（透视表、可视化图表）上的问 AI", () => {
  const model = {
    id: "valuation",
    release_id: "rel1",
    members: [
      {
        name: "asset_view",
        measures: [{ name: "book_value" }, { name: "asset_count" }],
        dimensions: [{ name: "asset_name" }, { name: "region" }],
      },
    ],
  };
  const semantic = { kind: "semantic_view", model, view_name: "asset_view" } as never;
  const dataset = { kind: "dataset", dataset_id: "assets", version: null } as never;

  it("接语义模型视图：查询是探索器取数的那份（视图的全部度量和维度）", () => {
    const ask = explorerAsk("perspective", "r1", "资产透视", semantic)!;
    expect(ask).toMatchObject({ kind: "perspective", id: "r1", label: "资产透视" });
    expect(ask.query).toMatchObject({
      model_id: "valuation",
      view: "asset_view",
      query: {
        measures: ["asset_view.book_value", "asset_view.asset_count"],
        dimensions: ["asset_view.asset_name", "asset_view.region"],
      },
    });
  });

  it("接数据集（物理表）的不给：让助手分析它就是绕过 Cube；没绑定、视图不在模型里也不给", () => {
    expect(explorerAsk("graphic", "r1", "x", dataset)).toBeNull();
    expect(explorerAsk("graphic", "r1", "x", null)).toBeNull();
    const gone = { kind: "semantic_view", model, view_name: "removed" } as never;
    expect(explorerAsk("graphic", "r1", "x", gone)).toBeNull();
  });

  it("透视表的查询带进上下文（不只是图表带查询）", () => {
    const ask = explorerAsk("perspective", "r1", "资产透视", semantic)!;
    const item = toContextItem(ask);
    expect(item.kind).toBe("perspective");
    expect(item.query).toBe(ask.query);
    expect("report" in item).toBe(false);
  });
});
