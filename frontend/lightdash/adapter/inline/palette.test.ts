// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_PALETTE } from "../api/handlers/context";
import { hostPalette } from "./palette";

afterEach(() => {
  for (let i = 1; i <= 5; i++) document.documentElement.style.removeProperty(`--chart-${i}`);
});

describe("hostPalette", () => {
  it("读宿主的 --chart-1..5，轮着补到 10 色", () => {
    const colors = ["#5f509d", "#215db0", "#1c866b", "#c25b7b", "#c98414"];
    colors.forEach((c, i) => document.documentElement.style.setProperty(`--chart-${i + 1}`, c));
    expect(hostPalette()).toEqual([...colors, ...colors]);
  });

  it("读不到变量就回退到适配层的默认色板", () => {
    expect(hostPalette()).toEqual(DEFAULT_PALETTE);
  });

  it("只有前几个变量也能用", () => {
    document.documentElement.style.setProperty("--chart-1", "#112233");
    expect(hostPalette()).toEqual(Array.from({ length: 10 }, () => "#112233"));
  });
});
