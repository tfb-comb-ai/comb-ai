import { describe, expect, it } from "vitest";

import { describeChartChange, describeDashboardChange } from "./history-labels";

const version = (patch: Record<string, unknown> = {}) => ({
  tableName: "v",
  metricQuery: {
    exploreName: "v",
    dimensions: ["v_city"],
    metrics: ["v_amount"],
    filters: {},
    sorts: [],
    limit: 500,
    tableCalculations: [],
    ...patch,
  },
  chartConfig: { type: "table" },
  tableConfig: { columnOrder: [] },
});

describe("图表的动作列表", () => {
  const label = (id: string) => ({ v_city: "城市", v_amount: "金额", v_qty: "数量" })[id] ?? id;
  it("加了字段：写字段的显示名", () => {
    const after = version({ metrics: ["v_amount", "v_qty"] });
    expect(describeChartChange(version(), after, label)).toContain("数量");
  });
  it("筛选、排序、换图各自写明", () => {
    const filtered = describeChartChange(
      version(),
      version({ filters: { dimensions: { id: "x" } } }),
      label,
    );
    const sorted = describeChartChange(
      version(),
      version({ sorts: [{ fieldId: "v_amount", descending: true }] }),
      label,
    );
    const charted = describeChartChange(
      version(),
      { ...version(), chartConfig: { type: "cartesian" } },
      label,
    );
    expect(new Set([filtered, sorted, charted]).size).toBe(3);
  });
});

describe("看板的动作列表", () => {
  const tile = (uuid: string, title: string, x = 0) => ({
    uuid,
    type: "markdown",
    x,
    y: 0,
    w: 6,
    h: 3,
    properties: { title, content: "" },
  });
  it("加图块写标题；只挪位置写调整布局", () => {
    const before = { tiles: [tile("a", "说明")], filters: {}, tabs: [] };
    const added = { ...before, tiles: [...before.tiles, tile("b", "趋势")] };
    expect(describeDashboardChange(before, added)).toContain("趋势");
    const moved = { ...before, tiles: [tile("a", "说明", 6)] };
    expect(describeDashboardChange(before, moved)).not.toContain("说明");
  });
});
