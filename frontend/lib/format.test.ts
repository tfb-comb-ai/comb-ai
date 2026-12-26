import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_TIMEZONE,
  formatAmount,
  formatCell,
  formatCount,
  formatDate,
  formatInstant,
  formatPercent,
  formatRelative,
  formatVersionId,
  setDisplayTimezone,
} from "./format";

describe("formatAmount：精度红线", () => {
  it("超过 double 精度的金额一位不丢", () => {

    expect(formatAmount("12345678901234.567890", { scale: 6, grouping: false })).toBe(
      "12345678901234.567890",
    );
  });

  it("末位 9 不会被浮点进位吃掉", () => {
    expect(formatAmount("0.1234567890123456789", { scale: 19, grouping: false })).toBe(
      "0.1234567890123456789",
    );
  });

  it("超出位数是截断而不是四舍五入——展示层无权改数值", () => {
    expect(formatAmount("1234567.899", { scale: 2 })).toBe("1,234,567.89");
    expect(formatAmount("0.999", { scale: 2 })).toBe("0.99");
  });

  it("位数不足补零", () => {
    expect(formatAmount("1234567.8", { scale: 2 })).toBe("1,234,567.80");
    expect(formatAmount("42", { scale: 2 })).toBe("42.00");
  });

  it("加千分位", () => {
    expect(formatAmount("1234567890", { scale: 0 })).toBe("1,234,567,890");
    expect(formatAmount("999", { scale: 0 })).toBe("999");
    expect(formatAmount("1000", { scale: 0 })).toBe("1,000");
  });

  it("负数保号，但负零不显示负号", () => {
    expect(formatAmount("-1234.5", { scale: 2 })).toBe("-1,234.50");
    expect(formatAmount("-0.00", { scale: 2 })).toBe("0.00");
    expect(formatAmount("-0", { scale: 0 })).toBe("0");
  });

  it("不给 scale 时去掉尾部多余的零", () => {
    expect(formatAmount("1234.5000")).toBe("1,234.5");
    expect(formatAmount("1234.0000")).toBe("1,234");
  });

  it("空值走占位符", () => {
    expect(formatAmount(null)).toBe("—");
    expect(formatAmount(undefined)).toBe("—");
    expect(formatAmount("")).toBe("—");
    expect(formatAmount(null, { placeholder: "无数据" })).toBe("无数据");
  });

  it("非数值原样返回，不静默变成 NaN", () => {
    expect(formatAmount("abc")).toBe("abc");
    expect(formatAmount("1.2.3")).toBe("1.2.3");
  });

  it("前导小数点与纯整数都能处理", () => {
    expect(formatAmount(".5", { scale: 2 })).toBe("0.50");
    expect(formatAmount("7.", { scale: 2 })).toBe("7.00");
  });
});

describe("formatCount", () => {
  it("整数加千分位", () => {
    expect(formatCount("1234567")).toBe("1,234,567");
    expect(formatCount(890)).toBe("890");
  });

  it("空值占位", () => {
    expect(formatCount(null)).toBe("—");
  });
});

describe("formatCell：按列类型分派", () => {
  it("decimal 走金额格式化", () => {
    expect(formatCell("1234.5", "decimal", { scale: 2 })).toBe("1,234.50");
  });

  it("integer 走计数", () => {
    expect(formatCell("1234", "integer")).toBe("1,234");
  });

  it("字符串类型原样", () => {
    expect(formatCell("2026-08", "string")).toBe("2026-08");
  });

  it("null 一律占位", () => {
    expect(formatCell(null, "decimal")).toBe("—");
  });
});

describe("formatVersionId", () => {
  it("拆成可读时间，但不做时区换算——版本号是标识符", () => {
    expect(formatVersionId("v20260901T104019753")).toBe("2026-09-01 10:40:19");
  });

  it("认不出的格式原样返回", () => {
    expect(formatVersionId("current")).toBe("current");
    expect(formatVersionId(null)).toBe("—");
  });
});

describe("formatRelative", () => {
  const now = new Date("2026-09-01T12:00:00Z").getTime();

  it("按粒度降级", () => {
    expect(formatRelative("2026-09-01T11:59:30Z", now)).toBe("刚刚");
    expect(formatRelative("2026-09-01T11:30:00Z", now)).toBe("30 分钟前");
    expect(formatRelative("2026-09-01T09:00:00Z", now)).toBe("3 小时前");
    expect(formatRelative("2026-08-29T12:00:00Z", now)).toBe("3 天前");
  });

  it("空值占位", () => {
    expect(formatRelative(null, now)).toBe("—");
  });
});

describe("formatInstant / formatDate：按系统配置时区展示，不是浏览器本地时区", () => {
  afterEach(() => setDisplayTimezone(DEFAULT_TIMEZONE));

  it("默认是 Asia/Shanghai（UTC+8）", () => {


    expect(formatInstant("2026-09-01T23:30:00Z")).toBe("2026-09-02 07:30");
  });

  it("换成别的时区后，同一个 UTC 时刻显示不同的墙钟时间", () => {
    setDisplayTimezone("America/New_York");

    expect(formatInstant("2026-09-01T23:30:00Z")).toBe("2026-09-01 19:30");
  });

  it("换成 UTC 本身，原样显示", () => {
    setDisplayTimezone("UTC");
    expect(formatInstant("2026-09-01T23:30:00Z")).toBe("2026-09-01 23:30");
  });

  it("午夜不显示成 24:00（hourCycle: h23 的边界情况）", () => {
    setDisplayTimezone("UTC");
    expect(formatInstant("2026-09-01T00:00:00Z")).toBe("2026-09-01 00:00");
  });

  it("空值占位、非法值原样返回", () => {
    expect(formatInstant(null)).toBe("—");
    expect(formatInstant("不是时间")).toBe("不是时间");
  });

  it("formatDate 只要日期，同样跟着配置的时区进位", () => {
    expect(formatDate("2026-09-01T23:30:00Z")).toBe("2026-09-02");
    expect(formatDate(null)).toBe("—");
  });
});

describe("formatPercent：比率按百分比显示（纯字符串，不过 float）", () => {
  it("乘 100、两位小数、截断不进位（和图上的百分比一致）", () => {
    expect(formatPercent("0.0560")).toBe("5.60%");
    expect(formatPercent("0.053571428571")).toBe("5.35%");
    expect(formatPercent("1.134657571068")).toBe("113.46%");
    expect(formatPercent("12")).toBe("1,200.00%");
  });
  it("负数、零、空值", () => {
    expect(formatPercent("-0.25")).toBe("-25.00%");
    expect(formatPercent("-0.00001")).toBe("0.00%");
    expect(formatPercent("0")).toBe("0.00%");
    expect(formatPercent(null)).toBe("—");
  });
  it("formatCell 对标了百分比的列走这里", () => {
    expect(formatCell("0.0712", "decimal", { percent: true })).toBe("7.12%");
    expect(formatCell("0.0712", "decimal")).toBe("0.0712");
  });
});
