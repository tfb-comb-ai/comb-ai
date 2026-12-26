// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { WEEK_COLORS } from "@/lib/color-schemes.gen";
import { inlineSvgVars, recolorCharts } from "./screenshot";

const charts = new Map<Element, { getOption: () => object; setOption: ReturnType<typeof vi.fn> }>();
vi.mock("echarts", () => ({ getInstanceByDom: (node: Element) => charts.get(node) }));

const html = document.documentElement;
afterEach(() => {
  charts.clear();
  delete html.dataset.scheme;
  delete html.dataset.combDay;
  document.body.innerHTML = "";
});

function grid() {
  const container = document.createElement("div");
  const node = document.createElement("div");
  node.setAttribute("_echarts_instance_", "ec_1");
  container.append(node);
  const friday = WEEK_COLORS[4]!.light;
  const chart = {
    getOption: () => ({ backgroundColor: friday.paper, color: [friday.chart[1]] }),
    setOption: vi.fn(),
  };
  charts.set(node, chart);
  return { container, chart };
}

describe("recolorCharts", () => {
  it("周五轮换中：看板截图里的图换成周一的颜色", async () => {
    html.dataset.scheme = "week";
    html.dataset.combDay = "5";
    const { container, chart } = grid();
    await recolorCharts(container);
    const monday = WEEK_COLORS[0]!.light;
    expect(chart.setOption).toHaveBeenCalledWith(
      expect.objectContaining({ backgroundColor: monday.paper, color: [monday.chart[1]] }),
    );
  });

  it("周一或固定选一套：不动", async () => {
    html.dataset.scheme = "week-5";
    const { container, chart } = grid();
    await recolorCharts(container);
    expect(chart.setOption).not.toHaveBeenCalled();
  });
});

describe("inlineSvgVars", () => {
  it("SVG 属性里的 var() 换成计算值，没写变量的不动（深色导出的坐标轴文字不落到浅色回退色）", () => {
    document.body.innerHTML =

      '<svg><text style="--mantine-color-ldGray-7: #c1c2c5" fill="var(--mantine-color-ldGray-7, #495057)">1</text>' +
      '<path stroke="var(--missing, #222222)" fill="#ff0000"></path></svg>';
    inlineSvgVars(document.body);
    expect(document.querySelector("text")!.getAttribute("fill")).toBe("#c1c2c5");
    expect(document.querySelector("path")!.getAttribute("stroke")).toBe("#222222");
    expect(document.querySelector("path")!.getAttribute("fill")).toBe("#ff0000");
  });
});
