import { describe, expect, it } from "vitest";
import { zoomWindow } from "./data-zoom";

describe("图表底部时间轴的初始窗口", () => {
  it("类目轴保持上游：按行号、固定宽度", () => {
    expect(zoomWindow("category", 90, 99, 99, 9)).toEqual({
      startValue: 90,
      endValue: 99,
      zoomLock: true,
      minValueSpan: 9,
      maxValueSpan: 9,
    });
  });
  it("时间轴按百分比给窗口、不锁宽度（行号当时间戳会落到 1970 年，图是空的）", () => {

    const w = zoomWindow("time", 1366 - 499, 1366, 1366, 499);
    expect(w).toEqual({ start: ((1366 - 499) / 1366) * 100, end: 100 });
    expect("zoomLock" in w).toBe(false);
  });
  it("数值轴同理；窗口比数据还长就是全段", () => {
    expect(zoomWindow("value", 0, 0, 0, 499)).toEqual({ start: 100, end: 100 });
    expect(zoomWindow("time", 0, 20, 20, 499)).toEqual({ start: 0, end: 100 });
  });
});
