// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { effectiveTier, readTier, webOpens, writeTier } from "./tier";

const KEY = "shuzi.office.tier.v1";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("记住的档位", () => {
  it("没有记录 = Web 版", () => {
    expect(readTier()).toBe("web");
  });

  it("写了标准版读回来是标准版，再写 Web 版读回 Web 版", () => {
    writeTier("standard");
    expect(localStorage.getItem(KEY)).toBe("standard");
    expect(readTier()).toBe("standard");
    writeTier("web");
    expect(readTier()).toBe("web");
  });

  it("值不认识（比如高阶版的插槽编号被写进来）= Web 版", () => {
    localStorage.setItem(KEY, "collabora");
    expect(readTier()).toBe("web");
  });

  it("localStorage 抛错：读当 Web 版，写不抛", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readTier()).toBe("web");
    expect(() => writeTier("standard")).not.toThrow();
  });
});

describe("Web 版开得了哪些文件", () => {
  it("xlsx / docx / pptx 能开，大小写不论；xlsm、md、没有扩展名的不能", () => {
    expect(webOpens("a.xlsx")).toBe(true);
    expect(webOpens("报告.DOCX")).toBe(true);
    expect(webOpens("a.b.pptx")).toBe(true);
    expect(webOpens("a.xlsm")).toBe(false);
    expect(webOpens("a.md")).toBe(false);
    expect(webOpens("xlsx")).toBe(false);
  });

  it("Web 版开不了的一律用标准版，其余照记住的", () => {
    expect(effectiveTier("web", "a.xlsm")).toBe("standard");
    expect(effectiveTier("web", "a.docx")).toBe("web");
    expect(effectiveTier("standard", "a.docx")).toBe("standard");
    expect(effectiveTier("standard", "a.xlsm")).toBe("standard");
  });
});
