import { describe, expect, it } from "vitest";
import { pieTooltipValue, pieValueForFormat } from "./pieTooltip";

describe("pieTooltipValue：饼图提示框的金额取十进制精确的那份", () => {
  it("数据里带着 meta.value.formatted 就用它，不去碰 float", () => {
    let called = false;
    const out = pieTooltipValue(
      { meta: { value: { formatted: "CN¥123,456,789,012,345,678.12" } } },
      () => {
        called = true;
        return "CN¥123,456,789,012,345,680.00";
      },
    );
    expect(out).toBe("CN¥123,456,789,012,345,678.12");
    expect(called).toBe(false);
  });

  it("没有 meta（别的路径生成的数据点）才回退到原来的格式化", () => {
    expect(pieTooltipValue({}, () => "42")).toBe("42");
    expect(pieTooltipValue(undefined, () => "42")).toBe("42");
    expect(pieTooltipValue({ meta: { value: {} } }, () => "42")).toBe("42");
  });
});

describe("pieValueForFormat：只有一行的分组用原值字符串去格式化", () => {
  const row = (raw: unknown) => ({ m: { value: { raw, formatted: String(raw) } } });

  it("一行：返回十进制原值（21 位金额不经 Number）", () => {
    expect(pieValueForFormat([row("123456789012345678.129")], "m", 1.2345678901234568e17)).toBe(
      "123456789012345678.129",
    );
  });

  it("同名的多行才是上游的求和：沿用求和值（只有这种情况下才可能超过 15 位精度）", () => {
    expect(pieValueForFormat([row("1"), row("2")], "m", 3)).toBe(3);
  });

  it("原值不是字符串或数字（空值等）时沿用求和值", () => {
    expect(pieValueForFormat([row(null)], "m", 0)).toBe(0);
  });
});
