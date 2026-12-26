import { afterEach, describe, expect, it } from "vitest";

import { internalReportHref, readmeCollapsed, setReadmeCollapsed } from "./space-readme";

function stubStorage(store: Record<string, string> | "broken") {
  const storage =
    store === "broken"
      ? {
          getItem: () => {
            throw new Error("denied");
          },
          setItem: () => {
            throw new Error("denied");
          },
        }
      : {
          getItem: (key: string) => store[key] ?? null,
          setItem: (key: string, value: string) => void (store[key] = value),
        };
  (globalThis as { window?: unknown }).window = { localStorage: storage };
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

describe("空间说明横幅", () => {
  it("记住每个空间各自的收起状态", () => {
    stubStorage({});
    setReadmeCollapsed("s1", true);
    expect(readmeCollapsed("s1")).toBe(true);
    expect(readmeCollapsed("s2")).toBe(false);
    setReadmeCollapsed("s1", false);
    expect(readmeCollapsed("s1")).toBe(false);
  });

  it("存储不可用或内容坏了时当没收起，不抛错", () => {
    stubStorage("broken");
    expect(() => setReadmeCollapsed("s1", true)).not.toThrow();
    expect(readmeCollapsed("s1")).toBe(false);
    stubStorage({ "shuzi.readme.collapsed.v1": "{坏的" });
    expect(readmeCollapsed("s1")).toBe(false);
  });

  it("只认报表库内部的链接", () => {
    expect(internalReportHref("/reports?file=abc")).toBe("/reports?file=abc");
    expect(internalReportHref("https://example.com")).toBeNull();
    expect(internalReportHref("javascript:alert(1)")).toBeNull();
    expect(internalReportHref(undefined)).toBeNull();
  });
});
