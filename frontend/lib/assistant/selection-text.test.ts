import { describe, expect, it } from "vitest";

import { quickPrompts, sbt } from "./selection-text";

const labels = (editable: boolean, sheet?: boolean) =>
  quickPrompts(editable, sheet).map(([label]) => label);

describe("选中操作条的一键提示", () => {
  it("文字类（文档、演示、Markdown）能改时：润色 / 精简 / 翻译", () => {
    expect(labels(true)).toEqual([sbt.polish(), sbt.shorten(), sbt.translate()]);
  });

  it("只能看的文字（PDF）：解释 / 翻译 / 总结", () => {
    expect(labels(false)).toEqual([sbt.explain(), sbt.translate(), sbt.summarize()]);
  });


  it("表格能改时不给一键提示", () => {
    expect(labels(true, true)).toEqual([]);
  });

  it("表格只读时只留解释和总结", () => {
    expect(labels(false, true)).toEqual([sbt.explain(), sbt.summarize()]);
  });
});
