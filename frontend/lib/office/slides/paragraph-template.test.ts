// @vitest-environment jsdom





import { readFileSync } from "node:fs";
import { join } from "node:path";

import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import { importPptx, savePptx } from "./deck";
import { applyDeckOp } from "./ops";

const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const REVIEW = new Uint8Array(
  readFileSync(join(process.cwd(), "../assistant/tests/fixtures/office", "review.pptx")),
);


async function withParagraphs(): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(REVIEW);
  const xml = await zip.file("ppt/slides/slide1.xml")!.async("string");
  const body =
    '<a:p><a:pPr algn="l"/><a:r><a:rPr lang="zh-CN" b="1"/><a:t>第一段</a:t></a:r></a:p>' +
    '<a:p><a:pPr algn="ctr"/><a:endParaRPr lang="zh-CN"/></a:p>' +
    '<a:p><a:pPr lvl="1" algn="r"/><a:r><a:rPr lang="zh-CN" i="1"/><a:t>第三段</a:t></a:r></a:p>';
  const at = xml.indexOf('name="Subtitle 2"');
  const start = xml.indexOf("<a:p>", at);
  const end = xml.indexOf("</p:txBody>", at);
  zip.file("ppt/slides/slide1.xml", xml.slice(0, start) + body + xml.slice(end));
  return zip.generateAsync({ type: "uint8array" });
}

const paragraphsOf = async (bytes: Uint8Array) => {
  const xml = await (await JSZip.loadAsync(bytes)).file("ppt/slides/slide1.xml")!.async("string");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const sp = [...doc.getElementsByTagName("p:sp")].find((s) =>
    s.innerHTML.includes('name="Subtitle 2"'),
  )!;
  return [...sp.getElementsByTagNameNS(A, "p")].map((p) => {
    const pPr = p.getElementsByTagNameNS(A, "pPr")[0];
    const rPr = p.getElementsByTagNameNS(A, "rPr")[0];
    return {
      text: [...p.getElementsByTagNameNS(A, "t")].map((t) => t.textContent).join(""),
      algn: pPr?.getAttribute("algn") ?? null,
      lvl: pPr?.getAttribute("lvl") ?? null,
      b: rPr?.getAttribute("b") ?? null,
      i: rPr?.getAttribute("i") ?? null,
    };
  });
};

describe("保存时段落沿用原来那一段的格式", () => {
  it("只改第三段的字：没改的段落原样写回（空段以前会多出一个空格），第三段还是二级右对齐、斜体", async () => {
    const bytes = await withParagraphs();
    const { deck } = await importPptx(bytes, "x.pptx");
    const el = deck.slides[0]!.elements.find((e) => e.id === "s1-sp68")!;
    if (el.kind !== "shape" || !el.text) throw new Error("not a text shape");
    expect(el.text.paragraphs).toHaveLength(3);
    const paragraphs = el.text.paragraphs.map((p, i) =>
      i === 2 ? { ...p, runs: p.runs.map((r) => ({ ...r, text: "第三段（改）" })) } : p,
    );
    const out = applyDeckOp(deck, { op: "set_text", slide: "s1", element: "s1-sp68", paragraphs });
    if (!out.ok) throw new Error(out.error);
    const saved = await savePptx({ original: bytes, imported: deck, current: out.deck });
    expect(await paragraphsOf(saved.bytes)).toEqual([
      { text: "第一段", algn: "l", lvl: null, b: "1", i: null },
      { text: "", algn: "ctr", lvl: null, b: null, i: null },
      { text: "第三段（改）", algn: "r", lvl: "1", b: null, i: "1" },
    ]);
  });

  it("删掉中间那一段：后面的段落带着自己的格式走（以前按位置套上了被删那一段的格式）", async () => {
    const bytes = await withParagraphs();
    const { deck } = await importPptx(bytes, "x.pptx");
    const el = deck.slides[0]!.elements.find((e) => e.id === "s1-sp68")!;
    if (el.kind !== "shape" || !el.text) throw new Error("not a text shape");
    const paragraphs = [el.text.paragraphs[0]!, el.text.paragraphs[2]!];
    const out = applyDeckOp(deck, { op: "set_text", slide: "s1", element: "s1-sp68", paragraphs });
    if (!out.ok) throw new Error(out.error);
    const saved = await savePptx({ original: bytes, imported: deck, current: out.deck });
    const got = await paragraphsOf(saved.bytes);
    expect(got.map((p) => p.text)).toEqual(["第一段", "第三段"]);

    expect(got[1]).toMatchObject({ algn: "r", lvl: "1", i: "1" });
  });
});
