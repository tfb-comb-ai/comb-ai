import { describe, expect, it } from "vitest";

import {
  domainPath,
  domainsOf,
  domainTree,
  englishTitle,
  lastTwelveMonths,
  metricNames,
  type MetricDomainOut,
} from "./metrics";

const d = (
  id: string,
  name: string,
  parent_id: string | null = null,
  space_id: string | null = null,
) =>
  ({
    id,
    name,
    parent_id,
    space_id,
    position: 0,
    certifiers: [],
    certifier_names: {},
    count: 0,
    mine: false,
  }) as MetricDomainOut;

describe("指标中心的小工具", () => {
  it("近 12 个月从 11 个月前那个月的 1 号到今天（跨年）", () => {
    expect(lastTwelveMonths(new Date(2026, 1, 15))).toEqual(["2025-03-01", "2026-02-15"]);
  });

  it("指标只能挂同一级的主题：空间的只给本空间的，平台级的只给平台级的", () => {
    const all = [d("p", "运营"), d("a", "运营", null, "sa"), d("b", "运营", null, "sb")];
    expect(domainsOf(all, "sa").map((x) => x.id)).toEqual(["a"]);
    expect(domainsOf(all, null).map((x) => x.id)).toEqual(["p"]);
  });

  it("主题树两层，路径写成“上级 / 下级”", () => {
    const all = [d("a", "运营"), d("b", "出租", "a"), d("c", "财务")];
    expect(
      domainTree(all).map(({ root, children }) => [root.name, children.map((c) => c.name)]),
    ).toEqual([
      ["运营", ["出租"]],
      ["财务", []],
    ]);
    expect(domainPath(all, "b")).toBe("运营 / 出租");
    expect(domainPath(all, null)).toBe("");
  });
});

describe("英文名", () => {
  it("英文界面优先显示英文名，没填退回中文名；别的语种照旧中文", () => {
    const m = { name: "出租率", name_en: "Occupancy Rate" };
    expect(metricNames(m, "en")).toEqual({ primary: "Occupancy Rate", secondary: "出租率" });
    expect(metricNames(m, "zh-CN")).toEqual({ primary: "出租率", secondary: "Occupancy Rate" });
    expect(metricNames(m, "ja")).toEqual({ primary: "出租率", secondary: "Occupancy Rate" });
    expect(metricNames({ name: "出租率", name_en: "" }, "en")).toEqual({
      primary: "出租率",
      secondary: "",
    });
  });

  it("模型成员标题是英文时才当英文名带过去", () => {
    expect(englishTitle(" Net Revenue ")).toBe("Net Revenue");
    expect(englishTitle("净收入")).toBe("");
    expect(englishTitle("GMV（含税）")).toBe("");
  });
});
