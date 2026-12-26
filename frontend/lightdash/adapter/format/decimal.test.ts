import { describe, expect, it } from "vitest";
import {
  applyCustomFormat,
  buildWarehouseColumnTotals,
  CustomFormatType,
  formatItemValue,
  formatValueWithExpression,
  NumberSeparator,
  type CompiledMetric,
} from "@lightdash/common";
import {
  ChineseCompacts,
  Compact,
  getCompactOptionsForFormatType,
  convertCustomFormatToFormatExpression,
} from "@lightdash/common";
import { formatDecimal, isExactFloatString } from "./decimal";

const BIG = "123456789012345678.129";

describe("formatDecimal", () => {
  it("默认格式加千分位、最多 3 位小数（和上游一样；整数部分逐位精确）", () => {
    expect(formatDecimal(BIG)).toBe("123,456,789,012,345,678.129");
    expect(formatDecimal("-123456789012345678.1290")).toBe("-123,456,789,012,345,678.129");
  });
  it("没给小数位时最多 3 位：比率一除不再拖出 20 位小数", () => {
    expect(formatDecimal("0.84125051992716475954")).toBe("0.841");
    expect(formatDecimal("1234.5")).toBe("1,234.5");
    expect(formatDecimal("0.84125051992716475954", { type: CustomFormatType.NUMBER })).toBe(
      "0.841",
    );
    expect(formatDecimal("0.84125051992716475954", { type: CustomFormatType.PERCENT })).toBe(
      "84.125%",
    );

    expect(formatDecimal("1234.5678", { type: CustomFormatType.CURRENCY, currency: "USD" })).toBe(
      "$1,234.56",
    );
  });
  it("round 截断不进位，负零显示为 0", () => {
    expect(formatDecimal(BIG, { type: CustomFormatType.NUMBER, round: 2 })).toBe(
      "123,456,789,012,345,678.12",
    );
    expect(formatDecimal("-0.004", { type: CustomFormatType.NUMBER, round: 2 })).toBe("0.00");
  });
  it("百分比在字符串上移位", () => {
    expect(
      formatDecimal("0.123456789012345678", { type: CustomFormatType.PERCENT, round: 4 }),
    ).toBe("12.3456%");
  });
  it("货币", () => {
    expect(
      formatDecimal("987654321098765432.109", {
        type: CustomFormatType.CURRENCY,
        currency: "USD",
        separator: NumberSeparator.COMMA_PERIOD,
      }),
    ).toBe("$987,654,321,098,765,432.10");
  });
  it("压缩单位在字符串上移位", () => {
    expect(
      formatDecimal("1234567890123456789", {
        type: CustomFormatType.NUMBER,
        compact: "millions",
        round: 2,
      } as never),
    ).toBe("1,234,567,890,123.45M");
  });
  it("前后缀与分隔符", () => {
    expect(
      formatDecimal(BIG, {
        type: CustomFormatType.NUMBER,
        round: 2,
        prefix: "≈",
        suffix: " 元",
        separator: NumberSeparator.PERIOD_COMMA,
      }),
    ).toBe("≈123.456.789.012.345.678,12 元");
  });
  it("ID 原样", () => {
    expect(formatDecimal("00123", { type: CustomFormatType.ID })).toBe("00123");
  });
  it("不是十进制字符串、或不认识的格式，交还上游", () => {
    expect(formatDecimal("abc")).toBeUndefined();
    expect(formatDecimal("2024-01-01")).toBeUndefined();
    expect(formatDecimal(12.5)).toBeUndefined();
    expect(formatDecimal(BIG, { type: CustomFormatType.DATE })).toBeUndefined();
  });
  it("isExactFloatString", () => {
    expect(isExactFloatString("12.5")).toBe(true);
    expect(isExactFloatString("12.50")).toBe(true);
    expect(isExactFloatString(BIG)).toBe(false);
  });
});

describe("上游格式化入口（SHUZI-PATCH 已接上）", () => {
  const metric = {
    fieldType: "metric",
    type: "sum",
    name: "book_value",
    table: "v",
    label: "账面价值",
    tableLabel: "v",
    sql: "",
    hidden: false,
  } as unknown as CompiledMetric;

  it("formatItemValue", () => {
    expect(formatItemValue(metric, BIG)).toBe("123,456,789,012,345,678.129");
  });
  it("applyCustomFormat", () => {
    expect(applyCustomFormat(BIG, { type: CustomFormatType.NUMBER, round: 2 })).toBe(
      "123,456,789,012,345,678.12",
    );
  });
  it("自定义表达式遇到浮点表示不了的值，退回十进制默认格式而不是丢精度", () => {
    expect(formatValueWithExpression("#,##0.00", BIG)).toBe("123,456,789,012,345,678.129");
    expect(formatValueWithExpression("#,##0.00", "12.5")).toBe("12.50");
  });
});

describe("合计（SHUZI-PATCH pivotQueryResults.ts）", () => {
  it("合计行的十进制字符串原样保留，不转 float——页脚用它格式化显示", () => {
    const totals = buildWarehouseColumnTotals([
      { v_book_value: { value: { raw: "987654321098765432.109", formatted: "" } } },
    ]);
    expect(totals.v_book_value as unknown).toBe("987654321098765432.109");
  });
});

describe("数字筛选输入（SHUZI-PATCH FilterNumberInput.tsx，1a-2 终审 I4）", () => {
  it("输入的数字原样保留为十进制字符串，不经 parseFloat", async () => {
    const { parseNumberInput } =
      await import("../../frontend/components/common/Filters/FilterInputs/FilterNumberInput");
    expect(parseNumberInput("123456789012345.678")).toBe("123456789012345.678");
    expect(parseNumberInput("-42")).toBe("-42");
    expect(parseNumberInput("")).toBeNull();
    expect(parseNumberInput("1e5")).toBeNull();

  }, 60_000);
});

describe("中文数字缩写（百 / 千 / 万 / 百万 / 千万 / 亿 / 万亿）", () => {
  const number = (compact: string, round = 2) =>
    ({ type: CustomFormatType.NUMBER, round, compact }) as never;

  it("各单位在字符串上移位，后缀是中文", () => {
    expect(formatDecimal("12345.67", number(Compact.BAI))).toBe("123.45百");
    expect(formatDecimal("12345.67", number(Compact.QIAN))).toBe("12.34千");
    expect(formatDecimal("123456789", number(Compact.WAN))).toBe("12,345.67万");
    expect(formatDecimal("123456789", number(Compact.BAIWAN))).toBe("123.45百万");
    expect(formatDecimal("123456789", number(Compact.QIANWAN))).toBe("12.34千万");
    expect(formatDecimal("123456789", number(Compact.YI))).toBe("1.23亿");
    expect(formatDecimal("1234567890123", number(Compact.WANYI))).toBe("1.23万亿");
  });

  it("与英文单位并存、互不影响", () => {
    expect(formatDecimal("123456789", number(Compact.MILLIONS))).toBe("123.45M");
    expect(formatDecimal("123456789", number(Compact.THOUSANDS))).toBe("123,456.78K");
  });

  it("货币：符号在前，中文后缀在后", () => {
    expect(
      formatDecimal("397646501.83", {
        type: CustomFormatType.CURRENCY,
        currency: "CNY",
        round: 2,
        compact: Compact.YI,
      } as never),
    ).toBe("CN¥3.97亿");
  });

  it("金额仍逐位精确：18 位整数不经 float，截断不进位", () => {
    expect(formatDecimal(BIG, number(Compact.YI, 4))).toBe("1,234,567,890.1234亿");
    expect(formatDecimal("99999999.99", number(Compact.YI, 2))).toBe("0.99亿");
  });

  it("自动（中文）在 百 / 千 / 万 / 百万 / 亿 里按量级选最大的那档，再小不缩写", () => {
    const auto = number(Compact.AUTO_ZH);

    expect(formatDecimal("123456789012", auto)).toBe("1,234.56亿");
    expect(formatDecimal("123456789", auto)).toBe("1.23亿");
    expect(formatDecimal("-123456789", auto)).toBe("-1.23亿");

    expect(formatDecimal("99999999", auto)).toBe("99.99百万");
    expect(formatDecimal("12345678", auto)).toBe("12.34百万");
    expect(formatDecimal("1234567", auto)).toBe("1.23百万");

    expect(formatDecimal("999999", auto)).toBe("99.99万");
    expect(formatDecimal("12345", auto)).toBe("1.23万");

    expect(formatDecimal("9999", auto)).toBe("9.99千");
    expect(formatDecimal("1234", auto)).toBe("1.23千");
    expect(formatDecimal("999", auto)).toBe("9.99百");
    expect(formatDecimal("123", auto)).toBe("1.23百");

    expect(formatDecimal("99", auto)).toBe("99.00");
    expect(formatDecimal("0.5", auto)).toBe("0.50");
  });

  it("下拉选项：数字 / 货币里英文和中文两组都有，百分比不出现中文", () => {
    const options = getCompactOptionsForFormatType(CustomFormatType.NUMBER);
    expect(options).toEqual(
      expect.arrayContaining([
        Compact.AUTO,
        Compact.MILLIONS,
        Compact.AUTO_ZH,
        Compact.BAI,
        Compact.QIAN,
        Compact.WAN,
        Compact.BAIWAN,
        Compact.QIANWAN,
        Compact.YI,
        Compact.WANYI,
      ]),
    );
    expect(getCompactOptionsForFormatType(CustomFormatType.PERCENT)).not.toContain(Compact.WAN);
  });

  it("中文单位不生成格式表达式（万 = 10⁴ 表示不了），交给结构化路径", () => {
    for (const compact of [...ChineseCompacts, Compact.AUTO_ZH]) {
      expect(
        convertCustomFormatToFormatExpression({ type: CustomFormatType.NUMBER, compact } as never),
      ).toBeNull();
    }

    expect(
      convertCustomFormatToFormatExpression({
        type: CustomFormatType.NUMBER,
        compact: Compact.MILLIONS,
      } as never),
    ).toContain(',,"M"');
  });

  it("非十进制字符串（JS number）走上游结构化路径，同样是中文单位", () => {
    expect(
      applyCustomFormat(123456789, {
        type: CustomFormatType.NUMBER,
        round: 2,
        compact: Compact.YI,
      } as never),
    ).toBe("1.23亿");
    expect(
      applyCustomFormat(123456789, {
        type: CustomFormatType.NUMBER,
        round: 2,
        compact: Compact.AUTO_ZH,
      } as never),
    ).toBe("1.23亿");
    expect(
      applyCustomFormat(50000, {
        type: CustomFormatType.NUMBER,
        round: 0,
        compact: Compact.WAN,
      } as never),
    ).toBe("5万");
    expect(
      applyCustomFormat(1234, {
        type: CustomFormatType.NUMBER,
        round: 2,
        compact: Compact.AUTO_ZH,
      } as never),
    ).toBe("1.23千");
    expect(
      applyCustomFormat(123, {
        type: CustomFormatType.NUMBER,
        round: 2,
        compact: Compact.AUTO_ZH,
      } as never),
    ).toBe("1.23百");
    expect(
      applyCustomFormat(12345678, {
        type: CustomFormatType.NUMBER,
        round: 2,
        compact: Compact.AUTO_ZH,
      } as never),
    ).toBe("12.35百万");
  });
});
