import { Compact, CustomFormatType, TimeFrames } from "@lightdash/common";
import { describe, expect, it } from "vitest";
import { toCubeExplore } from "./explore";
import { MODEL } from "./model.test.fixture";
import { itemsFor, toResultColumns, toResultRows } from "./results";

const target = toCubeExplore(MODEL, MODEL.members[0]);
const ids = [
  "asset_view_asset_name",
  "asset_view_valuation_date_month",
  "asset_view_valuation_date_year",
  "asset_view_book_value",
];

describe("toResultRows", () => {
  const rows = toResultRows(
    [
      {
        "asset_view.asset_name": "债券 A",
        "asset_view.valuation_date.month": "2024-03-01T00:00:00.000",
        "asset_view.valuation_date.year": "2024-01-01T00:00:00.000",
        "asset_view.book_value": "123456789012345678.129",
      },
      {
        "asset_view.asset_name": null,
        "asset_view.valuation_date.month": null,
        "asset_view.valuation_date.year": null,
        "asset_view.book_value": "-0.004",
      },
    ],
    ids,
    target,
  );

  it("raw 原样保留十进制字符串，formatted 逐位精确（货币按币种 2 位截断）", () => {
    const { raw, formatted } = rows[0].asset_view_book_value.value;
    expect(raw).toBe("123456789012345678.129");
    expect(formatted).toMatch(/123,456,789,012,345,678\.12$/);
    expect(rows[1].asset_view_book_value.value.formatted).toMatch(/^[^-]*0\.00$/);
  });

  it("同一时间维度的两个粒度各取各的键，墙上时间不平移", () => {
    expect(rows[0].asset_view_valuation_date_month.value.formatted).toBe("2024-03");
    expect(rows[0].asset_view_valuation_date_year.value.formatted).toBe("2024");
    expect(rows[0].asset_view_valuation_date_month.value.raw).toBe("2024-03-01T00:00:00.000Z");
  });

  it("空值", () => {
    expect(rows[1].asset_view_asset_name.value).toEqual({ raw: null, formatted: "∅" });
  });

  it("Cube 结果缺键时报错，而不是当成空值", () => {
    expect(() => toResultRows([{}], ["asset_view_book_value"], target)).toThrow("缺少");
  });
});

describe("toResultColumns", () => {
  it("列类型", () => {
    const cols = toResultColumns(ids, target);
    expect(cols.asset_view_book_value).toMatchObject({
      reference: "asset_view_book_value",
      type: "number",
    });
    expect(cols.asset_view_valuation_date_month).toMatchObject({
      type: "date",
      timeInterval: "MONTH",
    });
  });
});

describe("结果列头菜单里「Edit format」改的格式（metricOverrides / dimensionOverrides）", () => {
  const data = [
    {
      "asset_view.asset_name": "债券 A",
      "asset_view.valuation_date.month": "2024-03-01T00:00:00.000",
      "asset_view.book_value": "1234567.891",
      "asset_view.avg_rate": "0.123456",
    },
  ];
  const fieldIds = [
    "asset_view_asset_name",
    "asset_view_valuation_date_month",
    "asset_view_book_value",
    "asset_view_avg_rate",
  ];
  const format = (query: object) => toResultRows(data, fieldIds, target, query as never)[0];

  it("没有覆盖时按模型里的格式（账面价值是人民币金额）", () => {
    expect(format({}).asset_view_book_value.value.formatted).toBe("CN\u00a5" + "1,234,567.89");
  });

  it("指标的覆盖改变 formatted；raw 不变，别的指标不受影响", () => {
    const row = format({
      metricOverrides: {
        asset_view_book_value: {
          formatOptions: { type: CustomFormatType.NUMBER, round: 0, compact: Compact.THOUSANDS },
        },
      },
    });
    expect(row.asset_view_book_value.value.formatted).toBe("1,234K");
    expect(row.asset_view_book_value.value.raw).toBe("1234567.891");
    expect(row.asset_view_avg_rate.value.formatted).toBe(
      format({}).asset_view_avg_rate.value.formatted,
    );
  });

  it("维度的覆盖同样生效（月粒度的时间维度改按年显示）", () => {
    const row = format({
      dimensionOverrides: {
        asset_view_valuation_date_month: {
          formatOptions: { type: CustomFormatType.DATE, timeInterval: TimeFrames.YEAR },
        },
      },
    });
    expect(row.asset_view_valuation_date_month.value.formatted).toBe("2024");
  });

  it("金额覆盖格式后仍逐位精确：18 位整数 + 小数不经 float", () => {
    const [row] = toResultRows(
      [{ "asset_view.book_value": "123456789012345678.129" }],
      ["asset_view_book_value"],
      target,
      {
        metricOverrides: {
          asset_view_book_value: { formatOptions: { type: CustomFormatType.NUMBER, round: 2 } },
        },
      },
    );
    expect(row.asset_view_book_value.value.formatted).toBe("123,456,789,012,345,678.12");
  });

  it("返回给前端的字段元数据（fields）也带上覆盖：图表坐标轴、合计行按同一份格式显示", () => {
    const fields = itemsFor(fieldIds, target, {
      metricOverrides: {
        asset_view_book_value: { formatOptions: { type: CustomFormatType.PERCENT } },
      },
    });
    expect((fields.asset_view_book_value as { formatOptions?: unknown }).formatOptions).toEqual({
      type: CustomFormatType.PERCENT,
    });
    expect(toResultColumns(fieldIds, target, {})).toHaveProperty("asset_view_book_value");
  });
});
