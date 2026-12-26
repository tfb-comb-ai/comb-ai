import { describe, expect, it } from "vitest";

import { deckResultOf, findingsBySlide } from "./deck-card";

const FILE = "0f8fad5b-d9cb-469f-a165-70867728950e";
const sha = (c: string) => c.repeat(64);
const url = (c: string) => `/api/v1/assistant/files/${FILE}/previews/${sha(c)}`;


const created = {
  created: true,
  artifact_id: FILE,
  version: 1,
  format: "pptx",
  name: "2026 年 10 月经营分析.pptx",
  title: "2026 年 10 月经营分析",
  slides: 3,
  theme: "ocean",
  render: { status: "ok", visual_check: "已渲染每一页并做了像素检查（空白页、贴边）" },
  thumbnails: [
    { slide: 1, sha256: sha("a"), url: url("a") },
    { slide: 2, sha256: sha("b"), url: url("b") },
    { slide: 3, sha256: sha("c"), url: url("c") },
  ],
  findings: [
    {
      code: "long_title",
      severity: "warning",
      slide: 3,
      field: "slides[2].title",
      message: "标题偏长",
    },
    { code: "few_slides", severity: "warning", message: "整份只有 3 页" },
    { code: "dense", severity: "warning", slide: 1, message: "字偏多" },
  ],
  sources: { q_1: {} },
  images: "附上第 1 页的渲染图……",
};

describe("deck_create 的结果 → 卡片", () => {
  it("成功：文件名、页数、缩略图、按页的提醒", () => {
    const r = deckResultOf(created);
    expect(r).toMatchObject({
      created: true,
      artifactId: FILE,
      name: "2026 年 10 月经营分析.pptx",
      slides: 3,
      rendered: true,
      reason: "",
    });
    if (!r?.created) throw new Error("应当是成功的结果");
    expect(r.thumbnails).toEqual([
      { slide: 1, url: url("a") },
      { slide: 2, url: url("b") },
      { slide: 3, url: url("c") },
    ]);
    expect(findingsBySlide(r.findings).map((g) => [g.slide, g.items.map((f) => f.code)])).toEqual([
      [null, ["few_slides"]],
      [1, ["dense"]],
      [3, ["long_title"]],
    ]);
  });

  it("没渲染：不显示缩略图（就算结果里带着也不用），写明原因", () => {
    const r = deckResultOf({
      ...created,
      render: { status: "not_rendered", visual_check: "未做视觉核对", reason: "渲染超时" },
    });
    expect(r).toMatchObject({ created: true, rendered: false, reason: "渲染超时", thumbnails: [] });
  });

  it("只认助手服务自己的缩略图地址：别的地址不取", () => {
    const r = deckResultOf({
      ...created,
      thumbnails: [
        { slide: 1, url: "https://evil.example/x.png" },
        { slide: 2, url: `/api/v1/assistant/files/${FILE}/previews/zz` },
        { slide: 0, url: url("a") },
        { slide: 3, url: url("c") },
      ],
    });
    expect(r?.created && r.thumbnails).toEqual([{ slide: 3, url: url("c") }]);
  });

  it("老消息没有缩略图 / 提醒：照常显示文字", () => {
    const { thumbnails: _t, findings: _f, render: _r, ...old } = created;
    const r = deckResultOf(old);
    expect(r).toMatchObject({ created: true, rendered: false, thumbnails: [], findings: [] });
  });

  it("失败：显示错误；认不出的结果不画卡片", () => {
    expect(deckResultOf({ created: false, error: "演示生成器现在不可用" })).toEqual({
      created: false,
      error: "演示生成器现在不可用",
    });
    expect(deckResultOf(null)).toBeNull();
    expect(deckResultOf("已新建")).toBeNull();
    expect(deckResultOf({ created: true })).toBeNull();
  });
});
