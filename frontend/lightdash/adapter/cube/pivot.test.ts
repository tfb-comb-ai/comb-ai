import { describe, expect, it } from "vitest";
import {
  SortByDirection,
  VizAggregationOptions,
  getItemMap,
  type PivotConfiguration,
  type ResultRow,
} from "@lightdash/common";
import { toCubeExplore } from "./explore";
import { MODEL } from "./model.test.fixture";
import { pivotRows } from "./pivot";
import { toResultColumns } from "./results";

const target = toCubeExplore(MODEL, MODEL.members[0]);
const items = getItemMap(target.explore);
const ids = [
  "asset_view_valuation_date_month",
  "asset_view_asset_name",
  "asset_view_book_value",
  "asset_view_asset_count",
];
const columns = toResultColumns(ids, target);
const cell = (raw: unknown) => ({ value: { raw, formatted: String(raw) } });
const row = (month: string, name: string | null, book: string, count: string): ResultRow => ({
  asset_view_valuation_date_month: cell(month),
  asset_view_asset_name: cell(name),
  asset_view_book_value: cell(book),
  asset_view_asset_count: cell(count),
});
const config = (over: Partial<PivotConfiguration> = {}): PivotConfiguration => ({
  indexColumn: { reference: "asset_view_valuation_date_month", type: "time" as never },
  valuesColumns: [
    { reference: "asset_view_book_value", aggregation: VizAggregationOptions.ANY },
    { reference: "asset_view_asset_count", aggregation: VizAggregationOptions.ANY },
  ],
  groupByColumns: [{ reference: "asset_view_asset_name" }],
  sortBy: undefined,
  ...over,
});
const BIG = "123456789012345678.129";
const flat = [
  row("2024-01", "B", "2", "1"),
  row("2024-01", "A", BIG, "3"),
  row("2024-02", "A", "5", "1"),
  row("2024-02", null, "7", "2"),
];

describe("pivotRows（上游 PivotQueryBuilder 的结果形状）", () => {
  it("分组值 × 指标 → 值列，列名走上游 getPivotValueColumnName；空值记作 <null>；金额原样", () => {
    const out = pivotRows(flat, columns, config(), items, 500, 60);
    expect(out.pivotDetails.valuesColumns.map((c) => c.pivotColumnName)).toEqual([
      "asset_view_book_value_any_A",
      "asset_view_asset_count_any_A",
      "asset_view_book_value_any_B",
      "asset_view_asset_count_any_B",
      "asset_view_book_value_any_<null>",
      "asset_view_asset_count_any_<null>",
    ]);
    expect(out.pivotDetails.valuesColumns[0]).toMatchObject({
      referenceField: "asset_view_book_value",
      aggregation: "any",
      columnIndex: 0,
      pivotValues: [{ referenceField: "asset_view_asset_name", value: "A" }],
    });

    expect(out.rows.map((r) => r.asset_view_valuation_date_month.value.raw)).toEqual([
      "2024-01",
      "2024-02",
    ]);
    expect(out.rows[0]["asset_view_book_value_any_A"].value.raw).toBe(BIG);
    expect(out.rows[0]["asset_view_book_value_any_<null>"]).toBeUndefined();
    expect(out.rows[1]["asset_view_book_value_any_<null>"].value.raw).toBe("7");
    expect(out.pivotDetails.totalColumnCount).toBe(6);
    expect(out.pivotDetails.originalColumns).toBe(columns);

    expect(out.columns["asset_view_book_value_any_A"]).toMatchObject({
      reference: "asset_view_book_value_any_A",
      label: expect.stringContaining("A"),
    });
    expect(out.columns.asset_view_valuation_date_month).toBe(
      columns.asset_view_valuation_date_month,
    );
  });

  it("列按分组维度的排序方向排；数值按十进制比较（不经 Number）", () => {
    const numeric = [
      row("2024-01", "10", "1", "1"),
      row("2024-01", "9", "2", "1"),
      row("2024-01", "-1", "3", "1"),
      row("2024-01", "123456789012345678.2", "4", "1"),
      row("2024-01", "123456789012345678.1", "5", "1"),
    ];
    const one = config({
      valuesColumns: [
        { reference: "asset_view_book_value", aggregation: VizAggregationOptions.ANY },
      ],
    });
    const asc = pivotRows(numeric, columns, one, items, 500, 60);
    expect(asc.pivotDetails.valuesColumns.map((c) => c.pivotValues[0].value)).toEqual([
      "-1",
      "9",
      "10",
      "123456789012345678.1",
      "123456789012345678.2",
    ]);
    const desc = pivotRows(
      numeric,
      columns,
      { ...one, sortBy: [{ reference: "asset_view_asset_name", direction: SortByDirection.DESC }] },
      items,
      500,
      60,
    );
    expect(desc.pivotDetails.valuesColumns[0].pivotValues[0].value).toBe("123456789012345678.2");
  });

  it("行数上限作用在透视后的行上；列数上限按值列数平分（上游 60 列）", () => {
    expect(pivotRows(flat, columns, config(), items, 1, 60).rows).toHaveLength(1);

    const capped = pivotRows(flat, columns, config(), items, 500, 4);
    expect(capped.pivotDetails.valuesColumns).toHaveLength(4);
    expect(capped.pivotDetails.totalColumnCount).toBe(6);
  });

  it("没有分组维度时值列名就是 指标_any（上游同）；聚合不是 any 时明确不支持", () => {
    const plain = pivotRows(flat, columns, config({ groupByColumns: [] }), items, 500, 60);
    expect(plain.pivotDetails.valuesColumns.map((c) => c.pivotColumnName)).toEqual([
      "asset_view_book_value_any",
      "asset_view_asset_count_any",
    ]);
    expect(() =>
      pivotRows(
        flat,
        columns,
        config({
          valuesColumns: [
            { reference: "asset_view_book_value", aggregation: VizAggregationOptions.SUM },
          ],
        }),
        items,
        500,
        60,
      ),
    ).toThrow();
  });

  it("两个分组值拼出同一个列名时报错，不静默合并（1b-3 终审：(a_b, c) 与 (a, b_c) 都是 …_a_b_c）", () => {
    const two = config({
      valuesColumns: [
        { reference: "asset_view_book_value", aggregation: VizAggregationOptions.ANY },
      ],
      groupByColumns: [
        { reference: "asset_view_asset_name" },
        { reference: "asset_view_asset_count" },
      ],
    });
    const clash = [row("2024-01", "a_b", "1", "c"), row("2024-01", "a", "999", "b_c")];
    let thrown: { error?: { message?: string } } | undefined;
    try {
      pivotRows(clash, columns, two, items, 500, 60);
    } catch (e) {
      thrown = e as typeof thrown;
    }
    expect(thrown?.error?.message).toMatch(/列名冲突/);
  });
});
