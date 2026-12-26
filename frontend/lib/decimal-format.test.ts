import { describe, expect, it } from "vitest";
import { formatDecimal } from "./decimal-format";
import { formatAmount, formatCell } from "./format";

describe("formatDecimal", () => {
  it("超出 double 精度的金额原样保住每一位", () => {
    expect(formatDecimal("12345678901234567890.129", { digits: 2 })).toBe(
      "12,345,678,901,234,567,890.12",
    );
  });

  it("截断而不是四舍五入——展示层无权改变数值", () => {


    expect(formatDecimal("0.005", { digits: 2 })).toBe("0.00");
    expect(formatDecimal("0.999", { digits: 2 })).toBe("0.99");
  });

  it("负零不显示成 -0.00", () => {
    expect(formatDecimal("-0.005", { digits: 2 })).toBe("0.00");
  });

  it("带货币符号，负号在符号外面", () => {
    expect(formatDecimal("1234.5", { digits: 2, currency: "¥" })).toBe("¥1,234.50");
    expect(formatDecimal("-1234.5", { digits: 2, currency: "¥" })).toBe("-¥1,234.50");
  });

  it("空值不渲染成 0", () => {
    expect(formatDecimal(null, { digits: 2 })).toBe("—");
    expect(formatDecimal(undefined, { digits: 2 })).toBe("—");
    expect(formatDecimal("", { digits: 2 })).toBe("—");
  });
});

describe("同一笔钱在各处显示必须逐字相同", () => {



  const poison = [
    "12345678901234567890.129",
    "0.000000000000000001",
    "9007199254740993",
    "-987654321.987654321",
  ];

  for (const value of poison) {
    it(`${value} 在 tooltip 与表格里一致`, () => {
      const tooltip = formatDecimal(value, { digits: 2 });
      const table = formatCell(value, "decimal", { scale: 2 });
      expect(tooltip).toBe(table);
      expect(tooltip).toBe(formatAmount(value, { scale: 2 }));
    });
  }
});
