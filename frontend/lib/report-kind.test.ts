import { afterEach, describe, expect, it } from "vitest";
import { setRuntimeLocale } from "@/i18n/runtime";
import type { LibraryItem } from "@/lib/contracts.gen";
import {
  chartTypeLabel,
  reportContentText,
  reportKindLabel,
  reportKindTone,
  reportTypeText,
} from "@/components/explorers/report-kind";

afterEach(() => setRuntimeLocale("zh-CN"));



const CHART_TYPES = [
  "bar",
  "line",
  "area",
  "scatter",
  "mixed",
  "pie",
  "table",
  "big_number",
  "treemap",
  "gauge",
  "funnel",
  "sankey",
  "custom",
];
const KINDS = ["folder", "chart", "dashboard", "perspective", "graphic", "dataapp"] as const;

describe("报表目录的类型名称", () => {
  it("图表带上具体样式：图表 · 柱状图", () => {
    expect(reportTypeText({ kind: "chart", chart_type: "bar" })).toBe("图表 · 柱状图");
    setRuntimeLocale("en");
    expect(reportTypeText({ kind: "chart", chart_type: "bar" })).toBe("Chart · Bar chart");
  });

  it("后端能给出的每一种图表样式都有名称，且互不相同", () => {
    const labels = CHART_TYPES.map((chart_type) => chartTypeLabel({ kind: "chart", chart_type }));
    expect(labels.every((label) => typeof label === "string" && label.length > 0)).toBe(true);
    expect(new Set(labels).size).toBe(CHART_TYPES.length);
  });

  it("不认识的样式、或者根本不是图表：只显示类型，不编出样式", () => {
    expect(reportTypeText({ kind: "chart", chart_type: "map" })).toBe("图表");
    expect(reportTypeText({ kind: "chart", chart_type: null })).toBe("图表");

    expect(reportTypeText({ kind: "dashboard", chart_type: "bar" })).toBe("看板");
  });

  it("每种类型都有名称", () => {
    const labels = KINDS.map(reportKindLabel);
    expect(new Set(labels).size).toBe(KINDS.length);
  });
});

describe("报表目录的类型颜色", () => {
  it("每种类型一个颜色、互不相同", () => {
    expect(new Set(KINDS.map(reportKindTone)).size).toBe(KINDS.length);
  });

  it("不用绿 / 琥珀：状态徽标拿它们表示已发布 / 有未发布修改，撞色会让人把类型和状态看成一件事", () => {
    for (const kind of KINDS)
      expect(reportKindTone(kind)).not.toMatch(/emerald|green|amber|yellow/);
  });
});

describe("内容摘要", () => {
  const base = { tile_count: null, metric_count: null, dimension_count: null } as Pick<
    LibraryItem,
    "tile_count" | "metric_count" | "dimension_count"
  >;
  const item = (patch: Partial<LibraryItem>) => ({ ...base, ...patch }) as LibraryItem;

  it("看板是图块数，图表是指标数和维度数", () => {
    expect(reportContentText(item({ kind: "dashboard", tile_count: 4 }))).toBe("4 个图块");
    expect(reportContentText(item({ kind: "chart", metric_count: 2, dimension_count: 1 }))).toBe(
      "2 个指标 · 1 个维度",
    );
  });

  it("没有数据（或不适用）就是 null，不显示 0 个", () => {
    expect(reportContentText(item({ kind: "dashboard" }))).toBeNull();
    expect(reportContentText(item({ kind: "chart" }))).toBeNull();
    expect(
      reportContentText(item({ kind: "perspective", metric_count: 1, dimension_count: 1 })),
    ).toBeNull();

    expect(reportContentText(item({ kind: "chart", metric_count: 1, dimension_count: 0 }))).toBe(
      "1 个指标 · 0 个维度",
    );
  });
});
