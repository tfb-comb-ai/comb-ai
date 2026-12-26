import { describe, expect, it } from "vitest";

import { jumpToMessage } from "./jump";

describe("jumpToMessage", () => {
  it("找到就滚过去，找不到返回 false", () => {
    const scrolled: string[] = [];
    const el = { scrollIntoView: () => scrolled.push("m1") };
    const root = {
      querySelector: (selector: string) => (selector === '[data-message-id="m1"]' ? el : null),
    } as unknown as ParentNode;
    globalThis.CSS ??= { escape: (s: string) => s } as typeof CSS;
    expect(jumpToMessage("m1", root)).toBe(true);
    expect(scrolled).toEqual(["m1"]);
    expect(jumpToMessage("m2", root)).toBe(false);
  });
});
