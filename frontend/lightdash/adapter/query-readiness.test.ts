import { ChartType, type MetricQuery } from "@lightdash/common";
import { describe, expect, it } from "vitest";
import { buildQueryArgs } from "../frontend/hooks/explorer/buildQueryArgs";
import { toCubeExplore } from "./cube/explore";
import { MODEL } from "./cube/model.test.fixture";

const explore = toCubeExplore(MODEL, MODEL.members[0]).explore;
const query: MetricQuery = {
  exploreName: explore.name,
  dimensions: ["asset_view_asset_name"],
  metrics: ["asset_view_book_value"],
  filters: {},
  sorts: [],
  limit: 500,
  tableCalculations: [],
};
const options = {
  activeFields: new Set([...query.dimensions, ...query.metrics]),
  tableName: explore.name,
  projectUuid: "s1",
  explore,
  computedMetricQuery: query,
  parameters: {},
  isEditMode: true,
  minimal: false,
  savedChart: { chartConfig: { type: ChartType.TABLE } },
};

describe("取数字段目录的数据就绪状态", () => {
  it.each([true, false])("未就绪的视图不生成查询参数（编辑模式=%s）", (isEditMode) => {
    expect(
      buildQueryArgs({
        ...options,
        isEditMode,
        viewModeQueryArgs: { chartUuid: "saved-chart" },
        explore: { ...explore, customMeta: { shuziQueryReady: false } },
      }),
    ).toBeNull();
  });

  it.each([undefined, true])("正常视图仍可执行查询（就绪标记=%s）", (ready) => {
    const args = buildQueryArgs({
      ...options,
      explore: { ...explore, customMeta: ready === undefined ? {} : { shuziQueryReady: ready } },
    });
    expect(args).toMatchObject({
      projectUuid: "s1",
      tableId: explore.name,
      query,
      invalidateCache: true,
    });
  });
});
