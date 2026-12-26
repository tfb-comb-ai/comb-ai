// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { WEEK_COLORS } from "./color-schemes.gen";
import week from "./comb-week.json";
import {
  combDay,
  exportColorMap,
  recolor,
  watchCombDay,
  weekChartColors,
  weekDayOf,
} from "./comb-week";

const root = document.documentElement;
afterEach(() => {
  vi.useRealTimers();
  delete root.dataset.scheme;
  delete root.dataset.combDay;
});

describe("星期 → 每周配色", () => {
  it("周一初芽 … 周日暮云，按本地日期取", () => {

    const names = Array.from({ length: 7 }, (_, i) => {
      const day = combDay(new Date(2026, 11, 21 + i, 12));
      return week[day - 1]!.name;
    });
    expect(names).toEqual(["初芽", "晴空", "藤影", "风禾", "晚霞", "海盐", "暮云"]);
  });

  it("周日之后回到周一，跨月跨年也一样", () => {
    expect(combDay(new Date(2026, 11, 27, 23, 59, 59))).toBe(7);
    expect(combDay(new Date(2026, 11, 28, 0, 0, 0))).toBe(1);
    expect(combDay(new Date(2027, 0, 3))).toBe(7);
    expect(combDay(new Date(2027, 0, 4))).toBe(1);
  });

  it("同一明暗下图表 c1–c8 和四组状态色（含底色）整周固定，只换界面主题", () => {
    const fixed = ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8"].concat(
      ["ok", "warn", "error", "info"].flatMap((k) => [k, `${k}Bg`]),
    );
    for (const mode of ["light", "dark"] as const)
      for (const key of fixed) {
        const values = new Set(week.map((d) => (d[mode] as Record<string, unknown>)[key]));
        expect(values.size, `${mode} ${key}`).toBe(1);
      }
  });

  it("接入包里七天按 weekday 1–7 排好（下标就是星期几减一）", () => {
    expect(week.map((d) => d.weekday)).toEqual([1, 2, 3, 4, 5, 6, 7]);

    week.forEach((d, i) => {
      expect(WEEK_COLORS[i]!.light.chart[0]).toBe(d.light.c1);
      expect(WEEK_COLORS[i]!.dark.chart[7]).toBe(d.dark.c8);
    });
  });
});

describe("开着页面换天", () => {
  it("跨过本地零点不刷新也换到第二天", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 27, 23, 59, 58));
    const seen: number[] = [];
    const stop = watchCombDay((d) => seen.push(d), new EventTarget(), new EventTarget());
    expect(seen).toEqual([7]);
    vi.advanceTimersByTime(3_000);
    expect(seen).toEqual([7, 1]);
    stop();
  });

  it("休眠或后台标签页恢复时（定时器没跑）靠可见性 / 焦点事件补上", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 23, 18));
    const doc = new EventTarget();
    const win = new EventTarget();
    const seen: number[] = [];
    const stop = watchCombDay((d) => seen.push(d), doc, win);

    vi.setSystemTime(new Date(2026, 11, 25, 9));
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(seen).toEqual([3, 5]);
    vi.setSystemTime(new Date(2026, 11, 26, 9));
    win.dispatchEvent(new Event("focus"));
    vi.setSystemTime(new Date(2026, 11, 27, 9));
    win.dispatchEvent(new Event("pageshow"));
    expect(seen).toEqual([3, 5, 6, 7]);

    win.dispatchEvent(new Event("focus"));
    expect(seen).toEqual([3, 5, 6, 7]);
    stop();
    vi.setSystemTime(new Date(2026, 11, 28, 9));
    win.dispatchEvent(new Event("focus"));
    expect(seen).toEqual([3, 5, 6, 7]);
  });
});

describe("报表图表色板和导出", () => {
  it("轮换中取当天，固定选某一套取那一套，其他方案不给", () => {
    root.dataset.scheme = "week";
    root.dataset.combDay = "3";
    expect(weekDayOf(root)).toBe(3);
    expect(weekChartColors()?.light).toEqual([...WEEK_COLORS[2]!.light.chart]);
    root.dataset.scheme = "week-6";
    expect(weekDayOf(root)).toBe(6);
    expect(weekChartColors()?.dark).toEqual([...WEEK_COLORS[5]!.dark.chart]);
    root.dataset.scheme = "vivid-lime";
    expect(weekChartColors()).toBeNull();
    root.dataset.scheme = "default";
    expect(weekChartColors()).toBeNull();
  });

  it("轮换中导出把当天的颜色换成周一的；固定选一套或别的方案不换", () => {
    root.dataset.scheme = "week";
    root.dataset.combDay = "5";
    const map = exportColorMap("light")!;
    const friday = WEEK_COLORS[4]!.light;
    const monday = WEEK_COLORS[0]!.light;
    expect(map.get(friday.chart[0]!.toLowerCase())).toBe(monday.chart[0]);
    expect(map.get(friday.chart[7]!.toLowerCase())).toBe(monday.chart[7]);
    expect(map.get(friday.page.toLowerCase())).toBe(monday.page);
    root.dataset.combDay = "1";
    expect(exportColorMap("light")).toBeNull();
    root.dataset.scheme = "week-5";
    expect(exportColorMap("light")).toBeNull();
    root.dataset.scheme = "original-apple";
    expect(exportColorMap("dark")).toBeNull();
  });

  it("换色只换对照表里的颜色，大小写不敏感，不动原对象", () => {
    const map = new Map([["#aabbcc", "#112233"]]);
    const option = {
      color: ["#AABBCC", "#999999"],
      series: [{ itemStyle: { color: "#aabbcc" }, data: [1, 2], name: "A" }],
      animation: true,
    };
    expect(recolor(option, map)).toEqual({
      color: ["#112233", "#999999"],
      series: [{ itemStyle: { color: "#112233" }, data: [1, 2], name: "A" }],
      animation: true,
    });
    expect(option.color[0]).toBe("#AABBCC");
  });
});
