import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import type { PageComponent } from "@/lib/page-kit";

import type { PropSpec } from "./card-props";
import { checkValue, editTarget, groupProps, listAt, seriesCount } from "./edit-target";

const INDEX = JSON.parse(
  readFileSync(resolve(__dirname, "../../public/page-kit/index.json"), "utf8"),
) as { components: PageComponent[]; card: PropSpec[] };
const trend = INDEX.components.find((c) => c.id === "trend")!;

const PAGE = `<html><head><script type="application/json" id="sz-queries">${JSON.stringify({
  q: { source: "model", request: { query: { measures: ["v.a", "v.b"], dimensions: ["v.d"] } } },
})}</script></head><body><section data-sz="trend@1" data-card="t" data-card-title="趋势" data-query="q" data-x="v.d" data-y="v.a,v.b" data-colors="#112233"></section><p>说明</p></body></html>`;

describe("编辑面板：选中的是什么、参数怎么分组", () => {
  it("组件图卡：组件参数 + 每张图卡都有的标题字号，值从正在编辑的源码里读", () => {
    const target = editTarget(PAGE, "n1", INDEX.components, INDEX.card)!;
    expect(target.component?.id).toBe("trend");
    expect(target.values).toMatchObject({ "card-title": "趋势", y: "v.a,v.b", "title-size": "" });
    expect(target.queries).toEqual(["q"]);
    expect(target.members.q).toEqual(["v.a", "v.b", "v.d"]);
    expect(seriesCount(target)).toBe(2);
  });
  it("自由内容没有参数表", () => {
    const target = editTarget(PAGE, "n2", INDEX.components, INDEX.card)!;
    expect(target.component).toBeNull();
    expect(target.props).toEqual([]);
  });
  it("编辑面板的每一组都在：整体、坐标轴、图例、数据系列、高级", () => {
    const groups = groupProps([...trend.props!, ...INDEX.card]);
    const names = Object.fromEntries(groups.map((g) => [g.group, g.props.map((p) => p.name)]));
    expect(names.whole).toEqual(["height", "title-size"]);
    expect(names.axis).toEqual(
      expect.arrayContaining([
        "x-title",
        "y-title",
        "axis-font-size",
        "label-rotate",
        "axis-color",
      ]),
    );
    expect(names.legend).toEqual(["legend"]);
    expect(names.series).toEqual(expect.arrayContaining(["colors", "series-types"]));
    expect(names.advanced).toEqual(expect.arrayContaining(["chart-title"]));
    expect(names.data).toEqual(["query", "x", "y"]);
  });
});

describe("逐系列的颜色 / 类型：逗号分隔的列表里换一项", () => {
  const color = (i: number) => `var(--sz-series-${i + 1})`;
  it("前面缺的补风格的系列色，末尾补出来的去掉", () => {
    expect(listAt("", 1, "#ff0000", color)).toBe("var(--sz-series-1),#ff0000");
    expect(listAt("#111111,#222222", 1, "", color)).toBe("#111111");
    expect(listAt("bar", 2, "area", () => "auto")).toBe("bar,auto,area");
    expect(listAt("bar,auto,area", 2, "auto", () => "auto")).toBe("bar");
  });
});

describe("值的边界：面板夹到边界并提示，越界不写进页面", () => {
  const height = trend.props!.find((p) => p.name === "height")!;
  const rotate = trend.props!.find((p) => p.name === "label-rotate")!;
  const axisColor = trend.props!.find((p) => p.name === "axis-color")!;
  it("数字夹到范围、按步长取整", () => {
    expect(checkValue(height, "5000")).toEqual({ value: "1200", clamped: true });
    expect(checkValue(height, "320")).toEqual({ value: "320", clamped: false });
    expect(checkValue(rotate, "-120")).toEqual({ value: "-90", clamped: true });
    expect(checkValue(INDEX.card[0]!, "12.6")).toEqual({ value: "13", clamped: true });
    expect(checkValue(height, "abc").value).toBeNull();
  });
  it("颜色只收 #RRGGBB 或风格变量；超长的截断", () => {
    expect(checkValue(axisColor, "red").value).toBeNull();
    expect(checkValue(axisColor, "var(--sz-accent)").value).toBe("var(--sz-accent)");
    const title = trend.props!.find((p) => p.name === "chart-title")!;
    expect(checkValue(title, "x".repeat(100))).toEqual({ value: "x".repeat(80), clamped: true });
  });
});
