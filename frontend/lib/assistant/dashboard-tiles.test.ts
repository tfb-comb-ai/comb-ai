import { describe, expect, it } from "vitest";

import { reportId } from "../code-change";
import { newDashboard, newTiles, type DashboardConfig } from "./dashboard-tiles";

const SPACE = "space-1";
const tile = (over: Record<string, unknown> = {}) => ({
  uuid: "t0",
  type: "saved_chart",
  x: 0,
  y: 0,
  w: 18,
  h: 6,
  tabUuid: null,
  properties: { title: "", hideTitle: false, savedChartUuid: "old-chart" },
  ...over,
});

describe("newTiles：看板图块的确定性排版", () => {
  it("空看板：两个图块并排一行（36 栅格，宽 18，高 6），引用的是图表的报表编号", async () => {
    const tiles = await newTiles({
      spaceId: SPACE,
      dashboardCode: "看板",
      config: { tiles: [] },
      charts: [{ code: "图一" }, { code: "图二" }],
    });
    expect(tiles.map((t) => [t.x, t.y, t.w, t.h])).toEqual([
      [0, 0, 18, 6],
      [18, 0, 18, 6],
    ]);
    expect(tiles[0].properties.savedChartUuid).toBe(await reportId(SPACE, "chart", "图一"));
    expect(tiles[1].properties.savedChartUuid).toBe(await reportId(SPACE, "chart", "图二"));
    expect(tiles.every((t) => t.type === "saved_chart" && t.tabUuid === null)).toBe(true);
    expect(tiles[0].properties).toMatchObject({ title: "", hideTitle: false });
  });

  it("接在已有图块的最下沿，另起一行", async () => {
    const config: DashboardConfig = {
      tiles: [tile({ y: 0, h: 2 }), tile({ uuid: "t1", x: 18, y: 2, h: 6 })],
    };
    const [added] = await newTiles({
      spaceId: SPACE,
      dashboardCode: "看板",
      config,
      charts: [{ code: "图一" }],
    });
    expect([added.x, added.y]).toEqual([0, 8]);
  });

  it("三个图块：第三个换行；大数字图（big_number）矮一些", async () => {
    const tiles = await newTiles({
      spaceId: SPACE,
      dashboardCode: "看板",
      config: { tiles: [] },
      charts: [{ code: "a", big: true }, { code: "b", big: true }, { code: "c" }],
    });
    expect(tiles.map((t) => [t.x, t.y, t.h])).toEqual([
      [0, 0, 2],
      [18, 0, 2],
      [0, 2, 6],
    ]);
  });

  it("有标签页：放进第一个标签页，排在那个标签页的图块下面", async () => {
    const config: DashboardConfig = {
      tabs: [{ uuid: "tab-a" }, { uuid: "tab-b" }],
      tiles: [
        tile({ tabUuid: "tab-a", y: 0, h: 6 }),
        tile({ uuid: "t1", tabUuid: "tab-b", y: 0, h: 20 }),
      ],
    };
    const [added] = await newTiles({
      spaceId: SPACE,
      dashboardCode: "看板",
      config,
      charts: [{ code: "图一" }],
    });
    expect([added.tabUuid, added.y]).toEqual(["tab-a", 6]);
  });

  it("看板上已经有这张图的图块：不再加（同一个提议被再批准一次不会重复）", async () => {
    const chart = await reportId(SPACE, "chart", "图一");
    const config: DashboardConfig = {
      tiles: [tile({ properties: { title: "", hideTitle: false, savedChartUuid: chart } })],
    };
    const added = await newTiles({
      spaceId: SPACE,
      dashboardCode: "看板",
      config,
      charts: [{ code: "图一" }, { code: "图二" }],
    });
    expect(added).toHaveLength(1);
    expect(added[0].properties.savedChartUuid).toBe(await reportId(SPACE, "chart", "图二"));
  });

  it("同样的输入同样的输出（图块编号确定），换看板编码编号就不同", async () => {
    const args = { spaceId: SPACE, config: { tiles: [] }, charts: [{ code: "图一" }] };
    const a = await newTiles({ ...args, dashboardCode: "看板" });
    const b = await newTiles({ ...args, dashboardCode: "看板" });
    const c = await newTiles({ ...args, dashboardCode: "别的看板" });
    expect(a).toEqual(b);
    expect(a[0].uuid).not.toBe(c[0].uuid);
    expect(a[0].uuid).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("newDashboard：新看板的完整定义", () => {
  it("空筛选、空标签页，带图块和说明；没有说明就没有这个键", async () => {
    const tiles = await newTiles({
      spaceId: SPACE,
      dashboardCode: "看板",
      config: { tiles: [] },
      charts: [{ code: "图一" }],
    });
    expect(newDashboard(tiles, "说明")).toEqual({
      kind: "dashboard",
      binding: null,
      config: {
        tiles,
        filters: { dimensions: [], metrics: [], tableCalculations: [] },
        tabs: [],
        description: "说明",
      },
    });
    expect(newDashboard(tiles).config).not.toHaveProperty("description");
  });
});
