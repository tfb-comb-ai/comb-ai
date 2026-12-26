import { describe, expect, it, vi } from "vitest";
import type { CustomFormat } from "@lightdash/common";

let locale = "en";
vi.mock("@/i18n/runtime", () => ({ getLocale: () => locale }));

const { localUnits } = await import("./units");
const { formatDecimal } = await import("./decimal");
const { applyCustomFormat } = await import("@lightdash/common");

const wanYuan = { type: "number", round: 2, compact: "wan", suffix: "元" } as CustomFormat;

describe("localUnits", () => {
  it("中文界面原样返回", () => {
    locale = "zh-CN";
    expect(localUnits(wanYuan)).toBe(wanYuan);
  });

  it("英文界面：万元换成人民币 + K/M/B，量词去掉，单位换英文", () => {
    locale = "en";
    expect(formatDecimal("6371500.123", localUnits(wanYuan))).toBe("CN¥6.37M");

    const wan0 = { type: "number", round: 0, compact: "wan", suffix: "元" } as CustomFormat;
    expect(formatDecimal("1990000", localUnits(wan0))).toBe("CN¥1.99M");

    expect(applyCustomFormat("1990000", wan0)).toBe("CN¥1.99M");

    const prefixed = localUnits({ ...wan0, prefix: "约" } as CustomFormat);
    expect(prefixed).toMatchObject({ type: "number", prefix: "约CN¥" });
    expect(localUnits({ type: "number", round: 0, suffix: "单" } as CustomFormat)?.suffix).toBe("");
    expect(localUnits({ type: "number", suffix: "平方米" } as CustomFormat)?.suffix).toBe(" sqm");
    const kg = { type: "number", suffix: "kg" } as CustomFormat;
    expect(localUnits(kg)).toBe(kg);
  });
});
