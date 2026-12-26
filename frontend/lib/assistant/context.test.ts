import { describe, expect, it } from "vitest";

import { usagePercent } from "./context";

describe("usagePercent：上下文用了百分之几", () => {
  it("窗口未知（平台没配）就没有百分比", () => {
    expect(usagePercent(5000, null)).toBeNull();
    expect(usagePercent(5000, 0)).toBeNull();
  });
  it("四舍五入，超过窗口封顶 100", () => {
    expect(usagePercent(0, 10_000)).toBe(0);
    expect(usagePercent(1234, 10_000)).toBe(12);
    expect(usagePercent(20_000, 10_000)).toBe(100);
  });
});
