import { describe, expect, it } from "vitest";
import { orderedY, strandPoints, strandY, type Field } from "./comb-field";

const base: Field = {
  width: 800,
  height: 900,
  combX: 440,
  count: 40,
  order: 0,
  snag: 0,
  time: 0,
};

describe("梳理画面的几何", () => {
  it("理顺（order=1）之后，梳子右边是等间距的平行线，并且不随时间晃动", () => {
    const x = base.combX + base.width * 0.2;
    const ys = (time: number) =>
      Array.from({ length: base.count }, (_, i) => strandY(i, x, { ...base, order: 1, time }));
    const a = ys(0);
    expect(ys(7.3)).toEqual(a);
    const gaps = a.slice(1).map((y, i) => y - a[i]);
    const expected = orderedY(1, base.count, base.height) - orderedY(0, base.count, base.height);
    for (const gap of gaps) expect(gap).toBeCloseTo(expected, 6);
  });

  it("没理顺时，梳子左边的线在动；所有线在梳子处都落进自己的齿缝", () => {
    const left = (time: number) => strandY(3, base.width * 0.15, { ...base, time });
    expect(left(0)).not.toBeCloseTo(left(4), 1);
    for (let i = 0; i < base.count; i += 1) {
      expect(strandY(i, base.combX, base)).toBeCloseTo(orderedY(i, base.count, base.height), 6);
    }
  });

  it("order 越高越整齐：梳子左边各线相对齿缝的偏离在缩小", () => {
    const spread = (order: number) => {
      const x = base.width * 0.12;
      let total = 0;
      for (let i = 0; i < base.count; i += 1)
        total += Math.abs(strandY(i, x, { ...base, order }) - orderedY(i, base.count, base.height));
      return total / base.count;
    };
    expect(spread(1)).toBeLessThan(spread(0.5));
    expect(spread(0.5)).toBeLessThan(spread(0));
  });

  it("出错的一次缠住（snag）会把杂乱程度临时推高", () => {
    const x = base.width * 0.15;
    const calm = strandY(5, x, { ...base, order: 0.8 });
    const snagged = strandY(5, x, { ...base, order: 0.8, snag: 1 });
    expect(Math.abs(snagged - calm)).toBeGreaterThan(0.5);
  });

  it("指针拨开附近的线，但不去动梳子右边已经理顺的线", () => {
    const x = base.width * 0.1;
    const y0 = strandY(10, x, base);
    const pushed = strandY(10, x, { ...base, pointer: { x, y: y0 + 4 } });
    expect(pushed).toBeLessThan(y0 - 5);
    const right = base.combX + base.width * 0.25;
    const yr = strandY(10, right, { ...base, order: 1 });
    expect(strandY(10, right, { ...base, order: 1, pointer: { x: right, y: yr + 2 } })).toBeCloseTo(
      yr,
      0,
    );
  });

  it("入场只画出前一段（reveal），同样的输入得到同样的点", () => {
    const full = strandPoints(2, base, 60);
    expect(full).toHaveLength(61 * 2);
    expect(strandPoints(2, base, 60, 0.5)).toHaveLength(31 * 2);
    expect(strandPoints(2, base, 60)).toEqual(full);
  });
});
