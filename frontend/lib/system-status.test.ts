import { describe, expect, it } from "vitest";
import { errorRate, fillDays, formatDuration, instanceLabel, todayIn } from "./system-status";

describe("system-status", () => {
  it("耗时：毫秒 / 秒", () => {
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(850)).toBe("850 ms");
    expect(formatDuration(1234)).toBe("1.2 s");
  });
  it("错误率：没有调用时不是 NaN", () => {
    expect(errorRate(0, 0)).toBe("—");
    expect(errorRate(200, 1)).toBe("0.5%");
  });
  it("按天补齐缺失日期（含首尾）", () => {
    const days = fillDays([{ day: "2026-09-27", calls: 3, errors: 1 }], "2026-09-26", 4);
    expect(days.map((d) => d.day)).toEqual([
      "2026-09-26",
      "2026-09-27",
      "2026-09-28",
      "2026-09-29",
    ]);
    expect(days.map((d) => d.calls)).toEqual([0, 3, 0, 0]);
  });
  it("实例地址去掉协议与凭据", () => {
    expect(instanceLabel("http://user:pw@cube-a:4000/")).toBe("cube-a:4000");
    expect(instanceLabel("cube-a")).toBe("cube-a");
  });
  it("今天的日期按展示时区算：上海 00:00–08:00 时 UTC 日期还是前一天（终审 I7）", () => {
    const at = new Date("2026-09-26T18:30:00Z");
    expect(todayIn("Asia/Shanghai", at)).toBe("2026-09-27");
    expect(todayIn("UTC", at)).toBe("2026-09-26");
  });
});
