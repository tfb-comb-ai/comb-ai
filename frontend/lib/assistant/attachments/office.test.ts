// @vitest-environment jsdom
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { MAX_UNZIPPED_BYTES, parseDocx, parsePptx } from "./office";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

const wp = (...runs: string[]) =>
  `<w:p>${runs.map((t) => `<w:r><w:t>${t}</w:t></w:r>`).join("")}</w:p>`;
const wtc = (t: string) => `<w:tc>${wp(t)}</w:tc>`;
const wtr = (...cells: string[]) => `<w:tr>${cells.map(wtc).join("")}</w:tr>`;

function docx(body: string): Uint8Array {
  return zipSync({
    "word/document.xml": strToU8(
      `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`,
    ),
  });
}

describe("parseDocx", () => {
  it("段落和表格，表格行用 ' | '、包 [Table]", () => {
    const body =
      wp("Title line") +
      wp("Hello ", "World") +
      `<w:tbl>${wtr("A1", "B1")}${wtr("A2", "B2")}</w:tbl>` +
      wp("After");
    expect(parseDocx(docx(body), "a.docx").text).toBe(
      [
        '<docx filename="a.docx">',
        '<page number="1">',
        "Title line",
        "Hello World",
        "[Table]",
        "A1 | B1",
        "A2 | B2",
        "[/Table]",
        "After",
        "</page>",
        "</docx>",
      ].join("\n"),
    );
  });

  it("空段落跳过；tab 和换行保留；内容控件里的段落读得到；mc:Fallback 不重复", () => {
    const body =
      "<w:p/>" +
      `<w:p><w:r><w:t>a</w:t><w:tab/><w:t>b</w:t><w:br/><w:t>c</w:t></w:r></w:p>` +
      `<w:sdt><w:sdtContent>${wp("in sdt")}</w:sdtContent></w:sdt>` +
      `<w:p><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice><w:r><w:t>once</w:t></w:r></mc:Choice><mc:Fallback><w:r><w:t>once</w:t></w:r></mc:Fallback></mc:AlternateContent></w:p>`;
    const out = parseDocx(docx(body), "b.docx").text;
    expect(out).toContain("a\tb\nc");
    expect(out).toContain("in sdt");
    expect(out.match(/once/g)).toHaveLength(1);
    expect(out).not.toContain("\n\n");
  });

  it("文件名里的引号被转义，不会破坏标签", () => {
    expect(
      parseDocx(docx(wp("x")), 'a"b.docx').text.startsWith('<docx filename="a&quot;b.docx">'),
    ).toBe(true);
  });

  it("不是 docx（缺 word/document.xml 或不是 zip）→ 抛错", () => {
    expect(() => parseDocx(zipSync({ "x.txt": strToU8("hi") }), "a.docx")).toThrow();
    expect(() => parseDocx(strToU8("not a zip"), "a.docx")).toThrow();
  });
});

const ap = (...paras: string[]) =>
  paras.map((t) => `<a:p><a:r><a:t>${t}</a:t></a:r></a:p>`).join("");
const slideXml = (shapes: string) =>
  `<p:sld ${P} ${A}><p:cSld><p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`;
const sp = (inner: string, ph = "") =>
  `<p:sp><p:nvSpPr><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:txBody>${inner}</p:txBody></p:sp>`;

describe("parsePptx", () => {
  it("每页 <slide>，按页码数字排序；备注进 <notes>", () => {
    const files: Record<string, Uint8Array> = {};
    for (let n = 1; n <= 10; n++) {
      files[`ppt/slides/slide${n}.xml`] = strToU8(slideXml(sp(ap(`Title ${n}`, `Body ${n}`))));
    }
    files["ppt/notesSlides/notesSlide2.xml"] = strToU8(
      `<p:notes ${P} ${A}><p:cSld><p:spTree>` +
        sp(ap("1"), '<p:ph type="sldNum"/>') +
        sp(ap("Remember", "the figures"), '<p:ph type="body" idx="1"/>') +
        `</p:spTree></p:cSld></p:notes>`,
    );
    const out = parsePptx(zipSync(files), "d.pptx").text;
    const lines = out.split("\n");
    expect(lines[0]).toBe('<pptx filename="d.pptx">');
    expect(lines[1]).toBe('<slide number="1">');
    expect(lines[2]).toBe("Title 1");
    expect(lines[3]).toBe("Body 1");
    expect(lines[4]).toBe("</slide>");
    expect(out.indexOf('<slide number="2">')).toBeLessThan(out.indexOf('<slide number="10">'));
    expect(out).toContain("<notes>\n[Slide 2 notes]: Remember the figures\n</notes>\n</pptx>");
    expect(out.endsWith("</pptx>")).toBe(true);
  });

  it("没有备注就没有 <notes>；幻灯片页码占位符不进正文；a:br 是换行", () => {
    const xml = slideXml(
      sp(ap("Hello"), '<p:ph type="title"/>') +
        sp(ap("7"), '<p:ph type="sldNum"/>') +
        sp(`<a:p><a:r><a:t>x</a:t></a:r><a:br/><a:r><a:t>y</a:t></a:r></a:p>`),
    );
    const out = parsePptx(zipSync({ "ppt/slides/slide1.xml": strToU8(xml) }), "e.pptx").text;
    expect(out).toBe(
      [
        '<pptx filename="e.pptx">',
        '<slide number="1">',
        "Hello",
        "x\ny",
        "</slide>",
        "</pptx>",
      ].join("\n"),
    );
  });

  it("没有任何幻灯片 → 抛错", () => {
    expect(() => parsePptx(zipSync({ "x.txt": strToU8("hi") }), "f.pptx")).toThrow();
  });
});

describe("工作量封顶", () => {
  it("docx：段落超过文字上限就停，不读后面的；没超就不是 early", () => {
    const body = Array.from({ length: 1000 }, (_, i) => wp(`paragraph-${i}`)).join("");
    const r = parseDocx(docx(body), "big.docx", 100);
    expect(r.early).toBe(true);
    expect(r.text).toContain("paragraph-0");
    expect(r.text).not.toContain("paragraph-999");
    expect(r.text.endsWith("</page>\n</docx>")).toBe(true);
    expect(parseDocx(docx(wp("small")), "s.docx", 100).early).toBe(false);
  });

  it("docx：大表格停在行与行之间", () => {
    const rows = Array.from({ length: 500 }, (_, i) => wtr(`r${i}a`, `r${i}b`)).join("");
    const r = parseDocx(docx(`<w:tbl>${rows}</w:tbl>`), "t.docx", 80);
    expect(r.early).toBe(true);
    expect(r.text).toContain("r0a | r0b");
    expect(r.text).not.toContain("r499a");
    expect(r.text).toContain("[Table]");
  });

  it("pptx：幻灯片超限就停，后面的页和备注不再解析", () => {
    const files: Record<string, Uint8Array> = {};
    for (let n = 1; n <= 200; n++) {
      files[`ppt/slides/slide${n}.xml`] = strToU8(
        slideXml(sp(ap(`slide-${n} ` + "x".repeat(500)))),
      );
    }
    files["ppt/notesSlides/notesSlide1.xml"] = strToU8(
      `<p:notes ${P} ${A}><p:cSld><p:spTree>${sp(ap("late note"), '<p:ph type="body"/>')}</p:spTree></p:cSld></p:notes>`,
    );
    const r = parsePptx(zipSync(files), "big.pptx", 2000);
    expect(r.early).toBe(true);
    expect(r.text).toContain("slide-1 ");
    expect(r.text).not.toContain("slide-200");
    expect(r.text).not.toContain("late note");
    expect(r.text.endsWith("</pptx>")).toBe(true);
  });

  it("解压后声明的总大小超过 200MB 的压缩包不解压（改了头里的大小来模拟，不真造 200MB）", () => {
    const zip = docx(wp("x")).slice();
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    let patched = 0;
    for (let i = 0; i + 28 < zip.length; i++) {
      if (view.getUint32(i, true) === 0x02014b50) {
        view.setUint32(i + 24, MAX_UNZIPPED_BYTES + 1, true);
        patched++;
      }
    }
    expect(patched).toBe(1);
    expect(() => parseDocx(zip, "bomb.docx")).toThrow(/too large/);
  });
});
