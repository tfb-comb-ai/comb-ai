import { describe, expect, it } from "vitest";

import { attachmentLines, attachmentsOf, refOf, userParts } from "./refs";

const META = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "报表.pdf",
  media_type: "application/pdf",
  size: 2048,
  kind: "document" as const,
  source: "upload" as const,
  thumbnail: "data:image/png;base64,AAAA",
  has_text: true,
};

describe("附件部件", () => {
  it("上传返回的元信息 → 消息里的引用（和服务端存库的部件同一形状）", () => {
    expect(refOf(META)).toEqual({
      id: META.id,
      name: "报表.pdf",
      mediaType: "application/pdf",
      size: 2048,
      kind: "document",
      source: "upload",
      thumbnail: "data:image/png;base64,AAAA",
    });
    expect(refOf({ ...META, thumbnail: null })).not.toHaveProperty("thumbnail");
  });

  it("文字在前、附件在后；只有附件时没有文字部件", () => {
    const ref = refOf(META);
    expect(userParts("看看这份", [ref])).toEqual([
      { type: "text", text: "看看这份" },
      { type: "data-attachment", data: ref },
    ]);
    expect(userParts("", [ref])).toEqual([{ type: "data-attachment", data: ref }]);
    expect(userParts("只有字", [])).toEqual([{ type: "text", text: "只有字" }]);
  });

  it("从部件里取回附件（重试、编辑重发、排队都靠它带上附件）", () => {
    const ref = refOf(META);
    expect(attachmentsOf(userParts("x", [ref, { ...ref, name: "b.png" }]))).toEqual([
      ref,
      { ...ref, name: "b.png" },
    ]);
    expect(attachmentsOf([{ type: "text", text: "x" }])).toEqual([]);
  });

  it("导出 / 复制时写成文件名引用，不带缩略图和内容", () => {
    const text = attachmentLines([{ type: "data-attachment", data: refOf(META) }]);
    expect(text).toBe("[附件：报表.pdf]");
    expect(text).not.toContain("data:");
  });
});
