import { describe, expect, it } from "vitest";

import { dragStep, keyStep, leadingNumber, normalize, stepFor } from "./scrub";

describe("数字框调值（照 DevTools 的按键、GrapesJS 的拖动）", () => {
  it("↑ / ↓ 一步，Shift ×10，Alt ×0.1，PageUp / PageDown ×10", () => {
    const b = { min: 8, max: 96, step: 1 };
    expect(keyStep("16", { key: "ArrowUp" }, b)).toBe(17);
    expect(keyStep("16", { key: "ArrowDown" }, b)).toBe(15);
    expect(keyStep("16", { key: "ArrowUp", shiftKey: true }, b)).toBe(26);
    expect(keyStep("16", { key: "ArrowDown", altKey: true }, b)).toBe(15.9);
    expect(keyStep("16", { key: "PageUp" }, b)).toBe(26);
    expect(keyStep("16", { key: "a" }, b)).toBeNull();
  });
  it("夹到边界、按步长的小数位取整（0.1 + 0.2 不显示成 0.30000000000000004）", () => {
    expect(keyStep("95", { key: "ArrowUp", shiftKey: true }, { min: 8, max: 96, step: 1 })).toBe(
      96,
    );
    expect(keyStep("0.2", { key: "ArrowUp", altKey: true }, { min: 0, max: 1, step: 1 })).toBe(0.3);
    expect(normalize(0.1 + 0.2, { step: 0.05 })).toBe(0.3);
    expect(stepFor({ shiftKey: true, altKey: true }, 1)).toBe(10);
  });
  it("四边不一样（“8 / 16”）、带单位（“50%”）取第一个数；读不出就从最小值起", () => {
    expect(leadingNumber("8 / 16")).toBe(8);
    expect(leadingNumber("50%")).toBe(50);
    expect(keyStep("8 / 16", { key: "ArrowUp" }, { min: 0, max: 96, step: 1 })).toBe(9);
    expect(keyStep("", { key: "ArrowUp" }, { min: 0, max: 96, step: 1 })).toBe(1);
  });
  it("标签上横向拖：每 2 像素一步，左减右加，修饰键同按键", () => {
    const b = { min: 0, max: 96, step: 1 };
    expect(dragStep(16, 10, {}, b)).toBe(21);
    expect(dragStep(16, -7, {}, b)).toBe(13);
    expect(dragStep(16, 4, { shiftKey: true }, b)).toBe(36);
    expect(dragStep(16, -400, {}, b)).toBe(0);
  });
});
