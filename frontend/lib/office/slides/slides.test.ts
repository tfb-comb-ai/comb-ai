// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";

import JSZip from "jszip";
import PptxGenJS from "pptxgenjs";
import { describe, expect, it } from "vitest";

import { plainText, type Deck, type ShapeElement } from "../vendor/what-iff/pptx/deck-model";
import { blankPptx, changedSlides, importPptx, savePptx } from "./deck";
import { DeckHistory } from "./history";
import { lintDeck, textHeight } from "./lint";
import { applyDeckOp, describeSelection, type DeckOp } from "./ops";

const fixture = (name: string) =>
  new Uint8Array(readFileSync(join(process.cwd(), "../assistant/tests/fixtures/office", name)));

const parts = async (bytes: Uint8Array) => {
  const zip = await JSZip.loadAsync(bytes);
  const out = new Map<string, Uint8Array>();
  for (const name of Object.keys(zip.files))
    if (!zip.files[name]!.dir) out.set(name, await zip.file(name)!.async("uint8array"));
  return out;
};
const text = async (bytes: Uint8Array, path: string) =>
  (await JSZip.loadAsync(bytes)).file(path)?.async("string");

const apply = (deck: Deck, op: DeckOp): Deck => {
  const out = applyDeckOp(deck, op);
  if (!out.ok) throw new Error(out.error);
  return out.deck;
};
const titleOf = (deck: Deck) =>
  deck.slides[0]!.elements.find(
    (e): e is ShapeElement => e.kind === "shape" && plainText(e.text).includes("经营回顾"),
  )!;


async function pptxgenDeck(): Promise<Uint8Array> {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9";
  const one = pptx.addSlide();
  one.addText("季度汇报", {
    x: 0.5,
    y: 0.4,
    w: 9,
    h: 1,
    fontSize: 36,
    bold: true,
    color: "1F4E79",
  });
  one.addText(
    [
      { text: "收入增长 12%", options: { bullet: true, breakLine: true } },
      { text: "成本下降 3%", options: { bullet: true } },
    ],
    { x: 0.5, y: 1.6, w: 6, h: 1.5, fontSize: 18 },
  );
  one.addShape(pptx.ShapeType.roundRect, {
    x: 7,
    y: 1.6,
    w: 2.5,
    h: 1.2,
    fill: { color: "ED7D31" },
  });
  const two = pptx.addSlide();
  two.addTable(
    [
      [{ text: "区域" }, { text: "收入" }],
      [{ text: "华东" }, { text: "120" }],
    ],
    { x: 0.5, y: 0.5, w: 6, colW: [3, 3] },
  );
  const out = await pptx.write({ outputType: "arraybuffer" });
  return new Uint8Array(out as ArrayBuffer);
}

describe("pptx 读进来", () => {
  it("示例：三页、按演示顺序、稳定编号按部件和形状编号", async () => {
    const { deck } = await importPptx(fixture("review.pptx"), "review.pptx");
    expect(deck.slides).toHaveLength(3);
    expect(deck.slides.map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
    const title = titleOf(deck);
    expect(title.id).toBe("s1-sp67");
    expect(plainText(title.text)).toBe("2026 年经营回顾");

    const kinds = deck.slides.flatMap((s) => s.elements.map((e) => e.kind));
    expect(kinds).toContain("chart");
    expect(kinds).toContain("table");
  });
});

describe("pptx 在原文件包上只改动过的页", () => {
  it("没改：原样交回原文件", async () => {
    const original = fixture("review.pptx");
    const { deck } = await importPptx(original, "review.pptx");
    const out = await savePptx({ original, imported: deck, current: deck });
    expect(out.savedAs).toBe("original");
    expect(out.bytes).toBe(original);
  });

  it("改一页的标题：只有那一页变了，其余部件逐字节不动；主题颜色还是主题颜色", async () => {
    const original = fixture("review.pptx");
    const { deck } = await importPptx(original, "review.pptx");
    const edited = apply(deck, {
      op: "set_text",
      slide: "s1",
      element: "s1-sp67",
      text: "2026 年经营回顾（修订）",
    });
    expect(changedSlides(deck, edited)).toBe(1);
    const out = await savePptx({ original, imported: deck, current: edited });
    expect(out.savedAs).toBe("patch");
    const before = await parts(original);
    const after = await parts(out.bytes);
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    const changed = [...before.keys()].filter(
      (k) => !Buffer.from(before.get(k)!).equals(Buffer.from(after.get(k)!)),
    );
    expect(changed).toEqual(["ppt/slides/slide1.xml"]);
    const xml = (await text(out.bytes, "ppt/slides/slide1.xml"))!;
    expect(xml).toContain("（修订）");

    const title = xml.slice(
      xml.indexOf('name="Title 1"'),
      xml.indexOf("</p:sp>", xml.indexOf('name="Title 1"')),
    );
    expect(title).toContain('<a:schemeClr val="dk1"');
    expect(title).not.toContain("<a:srgbClr");

    const again = (await importPptx(out.bytes, "review.pptx")).deck;
    expect(plainText(titleOf(again).text)).toBe("2026 年经营回顾（修订）");
    expect(titleOf(again).id).toBe("s1-sp67");
  });

  it("拖动 / 改字号：只写位置和改了的那一项", async () => {
    const original = fixture("review.pptx");
    const { deck } = await importPptx(original, "review.pptx");
    let edited = apply(deck, {
      op: "set_geometry",
      slide: "s1",
      element: "s1-sp67",
      left: 40,
      top: 30,
    });
    edited = apply(edited, {
      op: "style_text",
      slide: "s1",
      element: "s1-sp67",
      run: { fontSize: 40 },
    });
    const out = await savePptx({ original, imported: deck, current: edited });
    const again = (await importPptx(out.bytes, "x.pptx")).deck;
    const title = titleOf(again);
    expect([title.left, title.top]).toEqual([40, 30]);
    expect(title.text!.paragraphs[0]!.runs[0]!.fontSize).toBe(40);
    const xml = (await text(out.bytes, "ppt/slides/slide1.xml"))!;
    expect(xml).toContain('sz="4000"');
    expect(xml).toContain('<a:schemeClr val="dk1"');
  });

  it("加一页、插入文本框 / 形状 / 线条 / 图片 / 表格、删一页、调顺序：再打开都对", async () => {
    const original = fixture("review.pptx");
    const { deck } = await importPptx(original, "review.pptx");
    const added = applyDeckOp(deck, { op: "add_slide", after: "s1" });
    if (!added.ok) throw new Error(added.error);
    const sid = added.created!;
    let d = added.deck;
    d = apply(d, {
      op: "add_element",
      slide: sid,
      element: { kind: "text", text: "新的一页", fontSize: 28 },
    });
    d = apply(d, {
      op: "add_element",
      slide: sid,
      element: { kind: "shape", shape: "ellipse", fill: "#70AD47" },
    });
    d = apply(d, { op: "add_element", slide: sid, element: { kind: "line", arrow: true } });
    const png =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    d = apply(d, {
      op: "add_element",
      slide: sid,
      element: { kind: "image", src: png, width: 40, height: 40 },
    });
    d = apply(d, {
      op: "add_element",
      slide: sid,
      element: {
        kind: "table",
        rows: 2,
        cols: 2,
        cells: [
          ["区域", "收入"],
          ["华东", "120"],
        ],
      },
    });
    d = apply(d, { op: "delete_slide", slide: "s2" });
    d = apply(d, { op: "move_slide", slide: "s3", to: 0 });
    const out = await savePptx({ original, imported: deck, current: d });
    const again = (await importPptx(out.bytes, "x.pptx")).deck;
    expect(again.slides).toHaveLength(3);

    expect(again.slides[0]!.id).toBe("s3");
    expect(again.slides[1]!.id).toBe("s1");
    const fresh = again.slides[2]!;
    const kinds = fresh.elements.map((e) => e.kind);
    expect(kinds).toEqual(["shape", "shape", "line", "image", "table"]);
    expect(plainText((fresh.elements[0] as ShapeElement).text)).toBe("新的一页");
    const table = fresh.elements[4]!;
    expect(
      table.kind === "table" &&
        plainText(table.rows[1]![0]!.text.paragraphs.length ? table.rows[1]![0]!.text : null),
    ).toBe("华东");

    const names = [...(await parts(out.bytes)).keys()];
    expect(names).not.toContain("ppt/slides/slide2.xml");

    const before = await parts(original);
    const after = await parts(out.bytes);
    for (const name of [
      "ppt/slideMasters/slideMaster1.xml",
      "ppt/theme/theme1.xml",
      "ppt/charts/chart1.xml",
    ])
      expect(Buffer.from(after.get(name)!).equals(Buffer.from(before.get(name)!))).toBe(true);
  });

  it("复制一页：复制出来的页也写进文件", async () => {
    const original = fixture("review.pptx");
    const { deck } = await importPptx(original, "review.pptx");
    const copy = applyDeckOp(deck, { op: "duplicate_slide", slide: "s1" });
    if (!copy.ok) throw new Error(copy.error);
    const out = await savePptx({ original, imported: deck, current: copy.deck });
    const again = (await importPptx(out.bytes, "x.pptx")).deck;
    expect(again.slides).toHaveLength(4);
    expect(plainText(titleOf({ ...again, slides: [again.slides[1]!] }).text)).toBe(
      "2026 年经营回顾",
    );
  });

  it("pptxgenjs 写的文件也能往返：改一处字、加一页", async () => {
    const original = await pptxgenDeck();
    const { deck } = await importPptx(original, "gen.pptx");
    expect(deck.slides).toHaveLength(2);
    const first = deck.slides[0]!;
    const title = first.elements.find(
      (e): e is ShapeElement => e.kind === "shape" && plainText(e.text) === "季度汇报",
    )!;
    expect(title).toBeTruthy();
    let d = apply(deck, {
      op: "set_text",
      slide: first.id,
      element: title.id,
      text: "季度汇报（第三季度）",
    });
    d = apply(d, { op: "add_slide" });
    const out = await savePptx({ original, imported: deck, current: d });
    const again = (await importPptx(out.bytes, "gen.pptx")).deck;
    expect(again.slides).toHaveLength(3);
    expect(
      again.slides[0]!.elements.some(
        (e) => e.kind === "shape" && plainText(e.text) === "季度汇报（第三季度）",
      ),
    ).toBe(true);

    expect(
      again.slides[0]!.elements.some(
        (e) => e.kind === "shape" && e.text?.paragraphs.some((p) => p.bullet),
      ),
    ).toBe(true);
    expect(again.slides[1]!.elements.some((e) => e.kind === "table")).toBe(true);

    const before = await parts(original);
    const after = await parts(out.bytes);
    expect(
      Buffer.from(after.get("ppt/slides/slide2.xml")!).equals(
        Buffer.from(before.get("ppt/slides/slide2.xml")!),
      ),
    ).toBe(true);
  });

  it("新建空白演示：一页、16:9，能打开也能接着改", async () => {
    const bytes = await blankPptx("新建演示");
    const { deck } = await importPptx(bytes, "新建演示.pptx");
    expect(deck.slides).toHaveLength(1);
    expect(deck.size.width / deck.size.height).toBeCloseTo(16 / 9, 2);
    const d = apply(deck, {
      op: "add_element",
      slide: deck.slides[0]!.id,
      element: { kind: "text", text: "标题" },
    });
    const out = await savePptx({ original: bytes, imported: deck, current: d });
    const again = (await importPptx(out.bytes, "x.pptx")).deck;
    expect(
      again.slides[0]!.elements.some((e) => e.kind === "shape" && plainText(e.text) === "标题"),
    ).toBe(true);
  });
});

describe("改法（applyDeckOp）", () => {
  it("不合法的改法给原因、不改", async () => {
    const { deck } = await importPptx(fixture("review.pptx"), "review.pptx");
    const bad: DeckOp[] = [
      { op: "set_text", slide: "nope", element: "x", text: "a" },
      { op: "style_text", slide: "s1", element: "s1-sp67", run: { color: "red" } },
      { op: "add_element", slide: "s1", element: { kind: "table", rows: 0, cols: 2 } },
      {
        op: "add_element",
        slide: "s1",
        element: { kind: "image", src: "https://x/a.png", width: 1, height: 1 },
      },
      { op: "set_geometry", slide: "s1", element: "s1-sp67", width: -1 },
      { op: "bogus" } as unknown as DeckOp,
    ];
    for (const op of bad) expect(applyDeckOp(deck, op).ok).toBe(false);
    const chart = deck.slides
      .flatMap((s) => s.elements.map((e) => ({ s: s.id, e })))
      .find((x) => x.e.kind === "chart")!;
    expect(
      applyDeckOp(deck, { op: "duplicate_element", slide: chart.s, element: chart.e.id }).ok,
    ).toBe(false);

    let one = deck;
    one = apply(one, { op: "delete_slide", slide: "s2" });
    one = apply(one, { op: "delete_slide", slide: "s3" });
    expect(applyDeckOp(one, { op: "delete_slide", slide: "s1" }).ok).toBe(false);
  });

  it("没动的页原样共用（撤销栈便宜的前提）", async () => {
    const { deck } = await importPptx(fixture("review.pptx"), "review.pptx");
    const d = apply(deck, { op: "set_geometry", slide: "s1", element: "s1-sp67", left: 10 });
    expect(d.slides[1]).toBe(deck.slides[1]);
    expect(d.slides[0]).not.toBe(deck.slides[0]);
  });

  it("选区描述：页码、元素编号、文字摘要", async () => {
    const { deck } = await importPptx(fixture("review.pptx"), "review.pptx");
    expect(describeSelection(deck, "s1", ["s1-sp67"])).toEqual({
      page: 1,
      slide: "s1",
      elements: [{ id: "s1-sp67", kind: "shape", name: "Title 1", text: "2026 年经营回顾" }],
    });
    expect(describeSelection(deck, "nope", [])).toBeNull();
  });
});

describe("撤销 / 重做", () => {
  it("一步一步撤回去、再重做回来；新修改清掉重做", async () => {
    const { deck: d0 } = await importPptx(fixture("review.pptx"), "review.pptx");
    const history = new DeckHistory();
    history.push(d0);
    const d1 = apply(d0, { op: "set_text", slide: "s1", element: "s1-sp67", text: "一" });
    history.push(d1);
    const d2 = apply(d1, { op: "add_slide" });
    expect(history.undo(d2)).toBe(d1);
    expect(history.undo(d1)).toBe(d0);
    expect(history.undo(d0)).toBeNull();
    expect(history.redo(d0)).toBe(d1);
    expect(history.redo(d1)).toBe(d2);
    expect(history.canRedo).toBe(false);
    history.undo(d2);
    history.push(d1);
    expect(history.canRedo).toBe(false);
  });

  it("同一个键、隔得近的连续修改（方向键微调）并成一步", () => {
    const history = new DeckHistory(100, 800);
    const a = { id: "a" } as Deck;
    const b = { id: "b" } as Deck;
    const c = { id: "c" } as Deck;
    history.push(a, "nudge:x", 1000);
    history.push(b, "nudge:x", 1300);
    expect(history.undo(c)).toBe(a);
    expect(history.canUndo).toBe(false);
    history.push(a, "nudge:x", 5000);
    history.push(b, "nudge:x", 9000);
    expect(history.undo(c)).toBe(b);
  });
});

describe("版面检查", () => {
  const deckWith = (elements: Deck["slides"][number]["elements"]): Deck => ({
    id: "d",
    name: "d",
    size: { width: 720, height: 405 },
    themeColors: [],
    slides: [{ id: "s1", background: null, notes: "", layoutElements: [], elements }],
  });
  const box = (
    id: string,
    left: number,
    top: number,
    width: number,
    height: number,
    words = "",
    size = 18,
  ) =>
    ({
      id,
      name: id,
      left,
      top,
      width,
      height,
      rotate: 0,
      flipH: false,
      flipV: false,
      kind: "shape",
      shapeType: "rect",
      fill: null,
      border: null,
      isTextBox: true,
      text: {
        paragraphs: words ? [{ align: "left", runs: [{ text: words, fontSize: size }] }] : [],
        vAlign: "top",
        inset: [7.2, 3.6, 7.2, 3.6],
        wrap: true,
        autoFit: "none",
      },
    }) as ShapeElement;

  it("超出页面、文字放不下、互相压住", () => {
    const issues = lintDeck(
      deckWith([
        box("off", 650, 20, 120, 40, "超出"),
        box("tight", 20, 100, 100, 30, "这一段文字很长很长，一行放不下，三十磅高的框肯定装不下"),
        box("a", 300, 200, 200, 80, "甲"),
        box("b", 350, 220, 200, 80, "乙"),
      ]),
    );
    const kinds = issues.map((i) => `${i.kind}:${i.elements.join("+")}`);
    expect(kinds).toContain("off_slide:off");
    expect(kinds).toContain("text_overflow:tight");
    expect(kinds).toContain("overlap:a+b");
    expect(issues.every((i) => i.page === 1)).toBe(true);
  });

  it("排得好的页没有问题；压在空白底色形状上的文字不算重叠", () => {
    const card = {
      ...box("card", 40, 40, 300, 200),
      fill: { type: "color", color: "#EEEEEE" },
    } as ShapeElement;
    expect(lintDeck(deckWith([card, box("t", 60, 60, 260, 40, "标题")]))).toEqual([]);
  });

  it("字号越大估出来越高、窄框比宽框高", () => {
    const body = box("x", 0, 0, 200, 50, "一二三四五六七八九十", 18).text!;
    expect(textHeight(body, 100)).toBeGreaterThan(textHeight(body, 400));
    const big = box("x", 0, 0, 200, 50, "一二三四五六七八九十", 36).text!;
    expect(textHeight(big, 200)).toBeGreaterThan(textHeight(body, 200));
  });
});
