import { describe, expect, it } from "vitest";
import { parseServerTiming } from "./server-timing";

describe("parseServerTiming", () => {
  it("parses names and durations, skips junk", () => {
    expect(parseServerTiming("resolve;dur=12, cube_load;dur=850.4, junk, total;dur=862")).toEqual({
      resolve: 12,
      cube_load: 850.4,
      total: 862,
    });
  });

  it("没有头、空头：空对象", () => {
    expect(parseServerTiming(null)).toEqual({});
    expect(parseServerTiming("")).toEqual({});
  });

  it("dur 不是数字、没有 dur、负数都跳过；别的参数（desc）不碍事", () => {
    expect(
      parseServerTiming(
        'a;dur=abc, b;desc="x", c;dur=-1, d;desc="y";dur=3.5, e;dur=Infinity, f;dur=0',
      ),
    ).toEqual({ d: 3.5, f: 0 });
  });
});
