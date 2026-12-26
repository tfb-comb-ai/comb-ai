import { describe, expect, it, vi } from "vitest";

import { copyOf, pageBlock, pageForCopy } from "./page-copy";

describe("copyOf：这个对话里有没有这份数据应用的副本", () => {
  const copy = { id: "a1", origin: { kind: "dataapp", code: "ops_board" } };
  it("按来源的编码找", () => {
    expect(copyOf([{ id: "a0", origin: null }, copy], "ops_board")).toBe("a1");
  });
  it("别的数据应用的副本、不是副本的产物都不算", () => {
    expect(copyOf([copy, { id: "a2" }], "sales_board")).toBeUndefined();
    expect(copyOf([], "ops_board")).toBeUndefined();
    expect(copyOf(undefined, "ops_board")).toBeUndefined();
  });
});

describe("pageBlock：哪些页面取不了副本", () => {
  it("多文件的数据应用（整份替换会把脚本样式压成一个文件）", () => {
    expect(pageBlock("<html></html>", true)).toBe("multi");
  });
  it("超过 100,000 字符放不进对话；正好 100,000 可以", () => {
    expect(pageBlock("x".repeat(100_000), false)).toBeNull();
    expect(pageBlock("x".repeat(100_001), false)).toBe("long");
  });
  it("空页面没有东西可改", () => {
    expect(pageBlock("", false)).toBe("empty");
  });
});

describe("pageForCopy：取副本前重新读一次（设计 §9-1）", () => {
  const page = { spaceId: "sp", code: "ops_board", name: "经营看板" };
  const doc = (html: string, files: Record<string, string> = { "index.html": "x" }) =>
    ({ files, definition: { config: { html } } }) as never;

  it("交上去的是按给定的读法（草稿 / 线上）读到的那份，不是页面上显示的", async () => {
    const read = vi.fn(async () => doc("<p>草稿里的</p>"));
    await expect(pageForCopy(page, "draft-1", read)).resolves.toEqual({
      page: { ...page, html: "<p>草稿里的</p>" },
    });

    expect(read).toHaveBeenCalledWith("sp", "draft-1", "dataapp", "ops_board");
  });

  it("读到的那份是多文件 / 太长 / 读不到：不取副本，说明原因", async () => {
    const multi = vi.fn(async () => doc("<p>x</p>", { "index.html": "x", "app.js": "y" }));
    await expect(pageForCopy(page, null, multi)).resolves.toEqual({ block: "multi" });
    const long = vi.fn(async () => doc("x".repeat(100_001)));
    await expect(pageForCopy(page, null, long)).resolves.toEqual({ block: "long" });
    await expect(
      pageForCopy(
        page,
        null,
        vi.fn(async () => null),
      ),
    ).resolves.toEqual({
      block: "missing",
    });
  });
});
