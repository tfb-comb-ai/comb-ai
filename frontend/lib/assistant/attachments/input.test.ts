import { describe, expect, it, vi } from "vitest";

import {
  droppedFiles,
  holding,
  isSessionFull,
  listNames,
  pastedFiles,
  quotesAttachments,
  unreadable,
} from "./input";

const png = new File([new Uint8Array(3)], "image.png", { type: "image/png" });
const clipboard = (text: string, files: File[]) => ({
  getData: (type: string) => (type === "text/plain" ? text : ""),
  items: files.map((f) => ({ kind: "file", getAsFile: () => f })),
});

describe("粘贴", () => {
  it("剪贴板里有文字（Windows Excel 复制单元格：文字 + 一张 png）按文字粘贴，不加附件", () => {
    expect(pastedFiles(clipboard("区域\t金额\n华东\t12", [png]))).toEqual([]);
  });
  it("只有文件（截图）才加附件；只有空白的文字不算有文字", () => {
    expect(pastedFiles(clipboard("", [png]))).toEqual([png]);
    expect(pastedFiles(clipboard(" \n", [png]))).toEqual([png]);
    expect(pastedFiles(clipboard("只有文字", []))).toEqual([]);
  });
});

describe("拖到对话区", () => {
  const drag = (files: File[], defaultPrevented = false) => ({
    defaultPrevented,
    dataTransfer: { types: files.length ? ["Files"] : ["text/plain"], files },
  });
  it("拖进来的是文件就接住", () => {
    expect(droppedFiles(drag([png]))).toEqual([png]);
  });
  it("输入框已经接了（事件冒泡上来）不再加一遍；拖的不是文件不管", () => {
    expect(droppedFiles(drag([png], true))).toBeNull();
    expect(droppedFiles(drag([]))).toBeNull();
  });
});

describe("上传中的开关", () => {
  it("正常返回、提前返回、抛出，开关都会关", async () => {
    const set = vi.fn();
    expect(await holding(set, async () => null)).toBeNull();
    expect(set.mock.calls).toEqual([[true], [false]]);
    set.mockClear();
    await expect(
      holding(set, async () => {
        throw new Error("断了");
      }),
    ).rejects.toThrow("断了");
    expect(set.mock.calls).toEqual([[true], [false]]);
  });
});

describe("附件条上的标记", () => {
  it("浏览器没读出内容的（.xls 等归 binary）标出来；助手生成的、读得出的、还在读的不标", () => {
    expect(unreadable({ kind: "binary" })).toBe(true);
    expect(unreadable({ kind: "binary", source: "upload" })).toBe(true);
    expect(unreadable({ kind: "binary", source: "generated" })).toBe(false);
    expect(unreadable({ kind: "document" })).toBe(false);
    expect(unreadable({ kind: "image" })).toBe(false);
    expect(unreadable({})).toBe(false);
  });
});

describe("分享提醒", () => {
  it("对话里有用户传的附件才提醒；只有助手生成的文件、没有附件不提醒", () => {
    expect(quotesAttachments([{ source: "upload" }])).toBe(true);
    expect(quotesAttachments([{ source: "generated" }])).toBe(false);
    expect(quotesAttachments([])).toBe(false);
    expect(quotesAttachments(undefined)).toBe(false);
  });
});

describe("文件名列表", () => {
  it("分隔符跟着界面语言走", () => {
    expect(listNames(["a.xlsx", "b.csv", "c.pdf"], "zh-CN")).toBe("a.xlsx、b.csv和c.pdf");
    expect(listNames(["a.xlsx", "b.csv", "c.pdf"], "en")).toBe("a.xlsx, b.csv, and c.pdf");
    expect(listNames(["a.xlsx"], "en")).toBe("a.xlsx");
  });
});

describe("上传报错", () => {
  it("认得出「这个对话的附件总量已满」", () => {
    expect(isSessionFull({ code: "SESSION_ATTACHMENTS_FULL", status: 413 })).toBe(true);
    expect(isSessionFull({ code: "PAYLOAD_TOO_LARGE", status: 413 })).toBe(false);
    expect(isSessionFull(new Error("网络错误"))).toBe(false);
    expect(isSessionFull(null)).toBe(false);
  });
});
