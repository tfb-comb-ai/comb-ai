import { describe, expect, it } from "vitest";
import {
  explorerActions,
  explorerReducer,
} from "@/lightdash/frontend/features/explorer/store/explorerSlice";
import { resolvePivotRowFieldIds } from "@/lightdash/frontend/hooks/tableVisualization/pivotRows";
import { moveMetric, reorderColumnSlots } from "./table-column-order";

const D = ["asset_class", "side", "sector", "asset_name"];
const M = ["amount", "count"];

describe("没透视的表格：「行」里拖动的顺序就是表格列的顺序", () => {
  it("维度按新顺序填回它们原来占的位置，指标原地不动", () => {
    expect(
      reorderColumnSlots([...D, ...M], ["sector", "asset_class", "asset_name", "side"]),
    ).toEqual(["sector", "asset_class", "asset_name", "side", ...M]);

    expect(reorderColumnSlots(["side", "amount", "sector"], ["sector", "side"])).toEqual([
      "sector",
      "amount",
      "side",
    ]);

    expect(reorderColumnSlots(["side", "amount"], ["ghost", "side"])).toEqual(["side", "amount"]);
  });

  function state(columnOrder: string[], pivotColumns: string[]) {
    const initial = explorerReducer(undefined, { type: "@@init" });
    return {
      ...initial,
      unsavedChartVersion: {
        ...initial.unsavedChartVersion,
        metricQuery: {
          ...initial.unsavedChartVersion.metricQuery,
          dimensions: D,
          metrics: M,
          tableCalculations: [],
        },
        tableConfig: { columnOrder },
        pivotConfig: { columns: pivotColumns },
      },
    };
  }

  it("拖动「行」会改 tableConfig.columnOrder，不再单独存一份行顺序", () => {
    const rows = ["sector", "asset_class", "asset_name", "side"];
    const next = explorerReducer(state([...D, ...M], []), explorerActions.setPivotRows(rows));
    expect(next.unsavedChartVersion.tableConfig.columnOrder).toEqual([...rows, ...M]);
    expect(next.unsavedChartVersion.pivotConfig?.rows).toBeUndefined();
  });

  it("列顺序还是空的（从这里继续探索等）时按查询字段的默认顺序补齐再排", () => {
    const next = explorerReducer(
      state([], []),
      explorerActions.setPivotRows(["side", "asset_class", "sector", "asset_name"]),
    );
    expect(next.unsavedChartVersion.tableConfig.columnOrder).toEqual([
      "side",
      "asset_class",
      "sector",
      "asset_name",
      ...M,
    ]);
  });

  it("透视表照上游：行顺序单独存，列顺序不动", () => {
    const next = explorerReducer(
      state([...D, ...M], ["side"]),
      explorerActions.setPivotRows(["sector", "asset_class"]),
    );
    expect(next.unsavedChartVersion.pivotConfig?.rows).toEqual(["sector", "asset_class"]);
    expect(next.unsavedChartVersion.tableConfig.columnOrder).toEqual([...D, ...M]);
  });

  it("已经存成「面板和表格两样」的旧图表：没透视时面板按表格的真实列顺序显示", () => {
    const itemsMap = Object.fromEntries([
      ...D.map((id) => [id, { fieldType: "dimension", type: "string", name: id, table: "t" }]),
      ...M.map((id) => [id, { fieldType: "metric", type: "sum", name: id, table: "t" }]),
    ]);
    const rows = resolvePivotRowFieldIds({
      selectedItemIds: [...D, ...M],
      itemsMap: itemsMap as never,
      pivotDimensions: [],
      columnOrder: [...D, ...M],
      pivotRows: ["sector", "asset_class", "asset_name", "side"],
    });
    expect(rows).toEqual(D);
  });
});

describe("指标也能在配置栏里上下调整位置", () => {
  const order = ["asset_class", "side", "amount", "count", "fee"];
  const metrics = ["amount", "count", "fee"];

  it("把一个指标挪到新位置：只动指标的先后，维度原地不动", () => {

    expect(moveMetric(order, metrics, "fee", 0)).toEqual([
      "asset_class",
      "side",
      "fee",
      "amount",
      "count",
    ]);

    expect(moveMetric(order, metrics, "amount", 2)).toEqual([
      "asset_class",
      "side",
      "count",
      "fee",
      "amount",
    ]);
  });

  it("位置没变就原样返回；指标夹在维度中间时也只在指标的格子里换", () => {
    expect(moveMetric(order, metrics, "count", 1)).toEqual(order);
    expect(moveMetric(["amount", "side", "count"], ["amount", "count"], "count", 0)).toEqual([
      "count",
      "side",
      "amount",
    ]);
  });
});
