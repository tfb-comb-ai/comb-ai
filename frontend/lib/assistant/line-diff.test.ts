import { describe, expect, it } from "vitest";

import { charCount, diffLines } from "./line-diff";

describe("diffLines：保存前看和当前版本差在哪", () => {
  it("没改动全是 same", () => {
    expect(diffLines("甲\n乙", "甲\n乙")).toEqual([
      { kind: "same", text: "甲" },
      { kind: "same", text: "乙" },
    ]);
  });
  it("新增、删除、修改（= 删一行加一行），顺序稳定", () => {
    expect(diffLines("甲\n乙\n丙", "甲\n丁\n丙\n戊")).toEqual([
      { kind: "same", text: "甲" },
      { kind: "del", text: "乙" },
      { kind: "add", text: "丁" },
      { kind: "same", text: "丙" },
      { kind: "add", text: "戊" },
    ]);
  });
  it("空文本当没有行，整段新增 / 整段删除", () => {
    expect(diffLines("", "甲")).toEqual([{ kind: "add", text: "甲" }]);
    expect(diffLines("甲", "")).toEqual([{ kind: "del", text: "甲" }]);
    expect(diffLines("", "")).toEqual([]);
  });
  it("换行符风格不同不算改动", () => {
    expect(diffLines("甲\r\n乙", "甲\n乙").every((line) => line.kind === "same")).toBe(true);
  });
});

describe("charCount：和服务端一样按字符（码点）数，不是 UTF-16 单元", () => {
  it("emoji 算一个字符", () => {
    expect(charCount("ab")).toBe(2);
    expect(charCount("字😀")).toBe(2);
    expect("字😀".length).toBe(3);
  });
});
