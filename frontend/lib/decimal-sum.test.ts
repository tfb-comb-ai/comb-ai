import { describe, expect, it } from "vitest";
import { decimalCompare, sumDecimalStrings } from "./decimal-sum";

describe("sumDecimalStrings", () => {
  it("普通整数求和", () => {
    expect(sumDecimalStrings(["1", "2", "3"])).toBe("6");
  });

  it("不同小数位数对齐后求和", () => {
    expect(sumDecimalStrings(["1.1", "2.22", "3"])).toBe("6.32");
  });

  it("毒药值：超过 float 安全整数位数的大额小数，逐位精确求和", () => {


    expect(sumDecimalStrings(["12345678901234567890.123456789", "0.000000000000000001"])).toBe(
      "12345678901234567890.123456789000000001",
    );
  });

  it("负数正确参与求和，结果可能为负", () => {
    expect(sumDecimalStrings(["10", "-15"])).toBe("-5");
  });

  it("负零显示成 0，不带负号", () => {
    expect(sumDecimalStrings(["5", "-5"])).toBe("0");
    expect(sumDecimalStrings(["5.00", "-5"])).toBe("0");
  });

  it("null/undefined/非数字字符串一律跳过，不参与求和也不抛错", () => {
    expect(sumDecimalStrings(["10", null, undefined, "not-a-number", "5"])).toBe("15");
  });

  it("全部无效时返回 0", () => {
    expect(sumDecimalStrings([null, "abc", undefined])).toBe("0");
    expect(sumDecimalStrings([])).toBe("0");
  });

  it("科学计数法之类的怪异输入不识别，跳过而不是错误求和", () => {


    expect(sumDecimalStrings(["1e3", "10"])).toBe("10");
  });
});

describe("decimalCompare", () => {
  it("大小比较返回 -1/0/1", () => {
    expect(decimalCompare("1", "2")).toBe(-1);
    expect(decimalCompare("2", "1")).toBe(1);
    expect(decimalCompare("1", "1")).toBe(0);
  });

  it("毒药值：小数位远超 float 精度也能精确比较", () => {
    expect(decimalCompare("12345678901234567890.123456789", "12345678901234567890.123456788")).toBe(
      1,
    );
  });

  it("负数、不同小数位数都能正确对齐比较", () => {
    expect(decimalCompare("-1.5", "-1.4")).toBe(-1);
    expect(decimalCompare("1.10", "1.1")).toBe(0);
  });

  it("排序用途下，坏值当成 0 处理，不抛错", () => {
    expect(decimalCompare("not-a-number", "5")).toBe(-1);
    expect(decimalCompare(undefined, null)).toBe(0);
  });
});
