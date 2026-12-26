// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WEEK_COLORS } from "@/lib/color-schemes.gen";
import { chartToPng } from "./png";

const shots: { node: HTMLElement; inExport: boolean; options: Record<string, unknown> }[] = [];
vi.mock("html-to-image", () => ({
  toBlob: async (node: HTMLElement, options: Record<string, unknown>) => {
    shots.push({ node, inExport: !!node.closest("[data-comb-export]"), options });
    return new Blob([], { type: "image/png" });
  },
}));

const html = document.documentElement;
const friday = WEEK_COLORS[4]!.light;
const monday = WEEK_COLORS[0]!.light;

function fakeChart(option: object, fail?: "set" | "url") {
  const setOption = vi.fn((next: object) => {
    if (fail === "set" && next !== option) throw new Error("setOption 坏了");
  });
  let exported: unknown;
  const instance = {
    getOption: () => option,
    setOption,
    getDataURL: () => {
      exported = setOption.mock.calls.at(-1)?.[0];
      if (fail === "url") throw new Error("getDataURL 坏了");
      return "data:image/png;base64,iVBORw0KGgo=";
    },
  };
  return { handle: { getEchartsInstance: () => instance }, setOption, exported: () => exported };
}

beforeEach(() => {
  vi.stubGlobal("fetch", async () => ({ blob: async () => new Blob([], { type: "image/png" }) }));
  shots.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete html.dataset.scheme;
  delete html.dataset.combDay;
  document.body.innerHTML = "";
});

describe("chartToPng", () => {
  it("导出前把图里的 var() 换成容器上的计算值，出完换回原样", async () => {
    const container = document.createElement("div");
    container.style.setProperty("--mantine-color-ldGray-7", "#c1c2c5");
    document.body.append(container);
    const original = {
      xAxis: [{ axisLabel: { color: "var(--mantine-color-ldGray-7, #495057)" } }],
    };
    const chart = fakeChart(original);
    await chartToPng(container, chart.handle);
    expect(chart.exported()).toMatchObject({ xAxis: [{ axisLabel: { color: "#c1c2c5" } }] });
    expect(chart.setOption.mock.calls.at(-1)?.[0]).toBe(original);
  });

  it.each(["set", "url"] as const)("换色或出图出错（%s）也换回原图", async (fail) => {
    const container = document.createElement("div");
    document.body.append(container);
    const original = { color: ["#123456"] };
    const chart = fakeChart(original, fail);
    await expect(chartToPng(container, chart.handle)).rejects.toThrow();
    expect(chart.setOption.mock.calls.at(-1)?.[0]).toBe(original);
  });

  it("周五轮换中导出 ECharts：卡片色、页面色换成周一（初芽）", async () => {
    html.dataset.scheme = "week";
    html.dataset.combDay = "5";
    const container = document.createElement("div");
    document.body.append(container);
    const chart = fakeChart({ backgroundColor: friday.paper, color: [friday.chart[0]] });
    await chartToPng(container, chart.handle);
    expect(chart.exported()).toMatchObject({
      backgroundColor: monday.paper,
      color: [monday.chart[0]],
    });
  });

  it("周五轮换中导出表格 / 大数字：截屏幕外套着 data-comb-export 的副本，界面上那份不动，截完拆掉", async () => {
    html.dataset.scheme = "week";
    html.dataset.combDay = "5";
    const parent = document.createElement("div");
    const container = document.createElement("div");
    container.innerHTML = "<table><tr><td>1</td></tr></table>";
    container.style.setProperty("--mantine-color-body", friday.paper);
    parent.append(container);
    document.body.append(parent);
    const before = parent.innerHTML;
    await chartToPng(container, null);
    expect(shots).toHaveLength(1);
    expect(shots[0]!.node).not.toBe(container);
    expect(shots[0]!.inExport).toBe(true);
    expect(shots[0]!.options.backgroundColor).toBe(monday.paper);
    expect(parent.innerHTML).toBe(before);
    expect(document.querySelector("[data-comb-export]")).toBeNull();
  });

  it("不在轮换中：直接截界面上那份", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    await chartToPng(container, null);
    expect(shots[0]!.node).toBe(container);
    expect(shots[0]!.inExport).toBe(false);
  });
});
