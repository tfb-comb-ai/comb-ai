import { describe, expect, it } from "vitest";

import type { PickedElement } from "@/lib/data-app";

import { anchorOf, elementItem, popoverPosition } from "./picked";

const ART = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const picked = (over: Partial<PickedElement> = {}): PickedElement => ({
  card: "trend",
  title: "趋势",
  path: '[data-card="trend"]',
  tag: "section",
  text: "每日互动效率",
  rect: { x: 10, y: 20, width: 300, height: 200 },
  ...over,
});

describe("elementItem：拾取到的元素变成对话上下文里的一项", () => {
  it("图卡里按住 Alt 选到的更小的元素：label 写成“标题 / 标签名”，不然标签上是整张图卡的名字", () => {
    const child = picked({ path: '[data-card="trend"] > p:nth-of-type(1)', tag: "p" });
    expect(elementItem({ id: ART, version: 1 }, child).label).toBe("趋势 / p");
    const byId = picked({ path: "#chart", tag: "div" });
    expect(elementItem({ id: ART, version: 1 }, byId).label).toBe("趋势 / div");
  });

  it("有图卡标题时 label 是标题，没有时是标签名", () => {
    expect(elementItem({ id: ART, version: 1 }, picked()).label).toBe("趋势");
    const plain = picked({
      card: undefined,
      title: undefined,
      path: "body > p:nth-of-type(1)",
      tag: "p",
    });
    expect(elementItem({ id: ART, version: 1 }, plain).label).toBe("p");
  });

  it("kind 是 element，id = 产物编号#路径，超长截断到 200", () => {
    const item = elementItem({ id: ART, version: 1 }, picked());
    expect(item.kind).toBe("element");
    expect(item.id).toBe(`${ART}#[data-card="trend"]`);
    const long = elementItem({ id: ART, version: 1 }, picked({ path: "p".repeat(300) }));
    expect(long.id).toHaveLength(200);
    expect(long.id.startsWith(`${ART}#ppp`)).toBe(true);
  });

  it("element.version 是传入的版本（当前显示的那一版），不是最新版", () => {
    expect(elementItem({ id: ART, version: 7 }, picked()).element?.version).toBe(7);
    expect(elementItem({ id: ART, version: 2 }, picked()).element?.version).toBe(2);
  });

  it("element 带齐助手要的线索，没有图卡就不带 card；不带位置和整段 HTML", () => {
    const item = elementItem({ id: ART, version: 3 }, picked());
    expect(item.element).toEqual({
      artifact_id: ART,
      version: 3,
      card: "trend",
      path: '[data-card="trend"]',
      tag: "section",
      text: "每日互动效率",
    });
    const plain = elementItem({ id: ART, version: 3 }, picked({ card: undefined }));
    expect("card" in plain.element!).toBe(false);
  });

  it("标题很长也不超过上下文 label 的上限", () => {
    expect(
      elementItem({ id: ART, version: 1 }, picked({ title: "标".repeat(300) })).label,
    ).toHaveLength(200);
  });
});

describe("anchorOf：多个元素取外接矩形", () => {
  it("一个元素就是它自己，多个取并集", () => {
    expect(anchorOf([picked()])).toEqual({ x: 10, y: 20, width: 300, height: 200 });
    expect(
      anchorOf([
        picked({ rect: { x: 10, y: 20, width: 100, height: 50 } }),
        picked({ rect: { x: 200, y: 100, width: 100, height: 100 } }),
      ]),
    ).toEqual({ x: 10, y: 20, width: 290, height: 180 });
  });
});

describe("popoverPosition：弹层放在元素旁边，放不下翻到另一侧", () => {
  const size = { width: 320, height: 150 };
  const bounds = { width: 800, height: 600 };
  it("下面放得下就放下面，左边对齐元素", () => {
    expect(popoverPosition({ x: 100, y: 100, width: 200, height: 100 }, bounds, size)).toEqual({
      left: 100,
      top: 208,
    });
  });
  it("下面放不下翻到上面", () => {
    expect(popoverPosition({ x: 100, y: 450, width: 200, height: 100 }, bounds, size)).toEqual({
      left: 100,
      top: 292,
    });
  });
  it("上下都放不下（元素几乎占满）：放在容器底部里面，不超出", () => {
    const pos = popoverPosition({ x: 0, y: 0, width: 800, height: 600 }, bounds, size);
    expect(pos.top + size.height).toBeLessThanOrEqual(bounds.height);
    expect(pos.top).toBeGreaterThanOrEqual(0);
  });
  it("靠右的元素：水平方向夹在容器里，不超出右边", () => {
    const pos = popoverPosition({ x: 700, y: 100, width: 90, height: 50 }, bounds, size);
    expect(pos.left + size.width).toBeLessThanOrEqual(bounds.width);
    expect(pos.left).toBeGreaterThanOrEqual(0);
  });
  it("容器比弹层还窄也不出现负的位置", () => {
    const pos = popoverPosition(
      { x: 5, y: 5, width: 10, height: 10 },
      { width: 200, height: 100 },
      size,
    );
    expect(pos.left).toBeGreaterThanOrEqual(0);
    expect(pos.top).toBeGreaterThanOrEqual(0);
  });
});
