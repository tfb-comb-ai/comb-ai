import { describe, expect, it } from "vitest";

import { displayOf, withDisplay } from "@/lib/member-display";

describe("模型里给度量定显示的小数位、单位（成员 meta）", () => {
  it("读：只认合法的值", () => {
    expect(displayOf({ meta: { decimals: 2, unit: "autoZh" } })).toEqual({
      decimals: 2,
      unit: "autoZh",
    });
    expect(displayOf({ meta: { decimals: -1, unit: "lots" } })).toEqual({});
    expect(displayOf({})).toEqual({});
  });

  it("写：只动这两个键，meta 里别的东西原样保留", () => {
    expect(withDisplay({ meta: { owner: "ops" } }, { decimals: 2 })).toEqual({
      meta: { owner: "ops", decimals: 2 },
    });
    expect(withDisplay({ meta: { decimals: 2, unit: "wan" } }, { unit: null })).toEqual({
      meta: { decimals: 2 },
    });
  });

  it("两个都清掉、又没有别的键：去掉 meta，YAML 里不留空壳", () => {
    expect(withDisplay({ meta: { decimals: 2 } }, { decimals: null })).toEqual({ meta: undefined });
  });
});
