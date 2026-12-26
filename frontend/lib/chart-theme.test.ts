import { describe, expect, it } from "vitest";
import { chartTheme } from "./chart-theme";

describe("chartTheme", () => {
  it("把 shadcn 的 ChartConfig 配色翻成 ECharts 色板，保住主题联动", () => {


    const theme = chartTheme({
      amount: { label: "金额", color: "var(--chart-1)" },
      qty: { label: "数量", color: "var(--chart-2)" },
    });
    expect(theme.color).toEqual(["var(--chart-1)", "var(--chart-2)"]);
  });

  it("没配色的系列回落到 chart-N，不留空", () => {
    expect(chartTheme({ a: { label: "A" }, b: { label: "B" } }).color).toEqual([
      "var(--chart-1)",
      "var(--chart-2)",
    ]);
  });
});
