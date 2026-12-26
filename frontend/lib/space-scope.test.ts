import { describe, expect, it } from "vitest";

import { inSpace } from "./space-scope";

describe("列表按当前空间收口", () => {
  it("平台级（无归属）在所有空间可见", () => {
    expect(inSpace(null, "a")).toBe(true);
    expect(inSpace(undefined, "a")).toBe(true);
    expect(inSpace("", "a")).toBe(true);
  });
  it("有归属的只在所属空间可见", () => {
    expect(inSpace("a", "a")).toBe(true);
    expect(inSpace("b", "a")).toBe(false);
  });
  it("当前空间未知时不过滤", () => {
    expect(inSpace("b", undefined)).toBe(true);
  });
});
