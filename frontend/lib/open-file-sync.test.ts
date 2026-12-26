import { describe, expect, it } from "vitest";

import { editedTextSync, externalChange, fileSyncAction } from "./open-file-sync";

const file = (over: Partial<Parameters<typeof fileSyncAction>[0]> = {}) => ({
  blob: "b1",
  base: "a: 1\n",
  text: "a: 1\n",
  loading: false,
  saving: false,
  ...over,
});

describe("代码页里打开的文件和仓库此刻的版本：别处（比如助手）改过之后怎么办", () => {
  it("版本没变就不动", () => {
    expect(fileSyncAction(file(), "b1")).toBe("keep");
  });

  it("版本变了、你没有未保存的修改：直接换成最新的，不然接着改就和别处的修改冲突", () => {
    expect(fileSyncAction(file(), "b2")).toBe("reload");
  });

  it("版本变了、你有未保存的修改：不覆盖，标成“已被改过”让你自己决定", () => {
    expect(fileSyncAction(file({ text: "a: 2\n" }), "b2")).toBe("stale");
  });

  it("保存中 / 读取中 / 新建还没存的文件不动（保存回来时基线自己会换）", () => {
    expect(fileSyncAction(file({ saving: true }), "b2")).toBe("keep");
    expect(fileSyncAction(file({ loading: true }), "b2")).toBe("keep");
    expect(fileSyncAction(file({ blob: null }), "b2")).toBe("keep");
  });

  it("文件在仓库里已经不在了（别人删了）：不替你关页签，也不覆盖你的文本", () => {
    expect(fileSyncAction(file(), undefined)).toBe("keep");
  });
});

describe("资源（模型 / 数据集）在别处被改过、而你有未保存的修改", () => {
  const base = { "model.yaml": "v1", "cubes/a.yml": "v1" };

  it("文件版本没变就没事", () => {
    expect(externalChange(true, base, { ...base })).toBe(false);
  });

  it("版本变了、你有未保存的修改：要提示（不覆盖你的，也别等保存时才发现 409）", () => {
    expect(externalChange(true, base, { ...base, "model.yaml": "v2" })).toBe(true);
    expect(externalChange(true, base, { "model.yaml": "v1" })).toBe(true);
  });

  it("版本变了、你没有未保存的修改：编辑页会自己换成最新的，不用提示", () => {
    expect(externalChange(false, base, { ...base, "model.yaml": "v2" })).toBe(false);
  });
});

describe("数据应用正在“编辑 HTML”时，已保存的页面被别处整份替换了", () => {
  it("已保存的没变：照旧", () => {
    expect(editedTextSync("<p>改着</p>", "<p>原</p>", "<p>原</p>")).toBe("keep");
  });

  it("你还没动手改：直接换成新的页面", () => {
    expect(editedTextSync("<p>原</p>", "<p>原</p>", "<p>助手写的</p>")).toBe("adopt");
  });

  it("你已经改了几笔：不覆盖，提示；不然保存会把助手写的页面悄悄盖回旧的", () => {
    expect(editedTextSync("<p>原 + 我改的</p>", "<p>原</p>", "<p>助手写的</p>")).toBe("stale");
  });
});
