import { describe, expect, it } from "vitest";

import { fontVars, readFontSize, saveFontSize } from "./font-size";

class Memory {
  data = new Map<string, string>();
  getItem = (key: string) => this.data.get(key) ?? null;
  setItem = (key: string, value: string) => void this.data.set(key, value);
}

describe("对话字号", () => {
  it("没设置过默认“中”；设置过的记住；不认识的值当没设置", () => {
    const storage = new Memory();
    expect(readFontSize(storage)).toBe("medium");
    saveFontSize("small", storage);
    expect(readFontSize(storage)).toBe("small");
    storage.setItem("assistant.fontsize.v1", "huge");
    expect(readFontSize(storage)).toBe("medium");
  });

  it("存储不可用（隐私模式）时不抛，照常用默认", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(readFontSize(broken)).toBe("medium");
    expect(() => saveFontSize("large", broken)).not.toThrow();
  });

  it("三档依次变大，“大”就是改之前的字号（text-sm = 0.875rem）", () => {
    const px = (size: "small" | "medium" | "large") =>
      parseFloat(String(fontVars(size)["--text-sm"]));
    expect(px("small")).toBeLessThan(px("medium"));
    expect(px("medium")).toBeLessThan(px("large"));
    expect(fontVars("large")["--text-sm"]).toBe("0.875rem");
  });

  it("按比例缩 xs / sm / base，行高跟着给，别的组件不受影响（只是内联变量）", () => {
    const vars = fontVars("small");
    for (const key of ["--text-xs", "--text-sm", "--text-base"] as const) {
      expect(vars[key]).toMatch(/rem$/);
      expect(vars[`${key}--line-height`]).toMatch(/rem$/);
    }
  });
});
