// @vitest-environment jsdom
import { File as NodeFile } from "node:buffer";
import { strToU8, zipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";

const parseImage = vi.fn();
const parsePdf = vi.fn();
vi.mock("./image", async (orig) => ({
  ...(await orig<typeof import("./image")>()),
  parseImage: (...a: unknown[]) => parseImage(...a),
}));
vi.mock("./pdf", () => ({ parsePdf: (...a: unknown[]) => parsePdf(...a) }));

import { parseAttachment } from "./parse";


function mk(content: string | Uint8Array, name: string, type = ""): File {
  const part = typeof content === "string" ? strToU8(content) : content;
  return new NodeFile([part], name, { type }) as unknown as File;
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const docxBytes = zipSync({
  "word/document.xml": strToU8(
    `<w:document ${W}><w:body><w:p><w:r><w:t>hi docx</w:t></w:r></w:p></w:body></w:document>`,
  ),
});

beforeEach(() => {
  parseImage.mockReset();
  parsePdf.mockReset();
});

describe("parseAttachment", () => {
  it("文本类：不包标签，原文；类型缺省时按扩展名给", async () => {
    const r = await parseAttachment(mk("a,b\n1,2\n", "data.csv"));
    expect(r).toEqual({ kind: "document", mediaType: "text/csv", text: "a,b\n1,2\n", images: [] });
  });

  it("CSV 即使被浏览器标成 application/vnd.ms-excel 也按文本，不包 <excel>", async () => {
    const r = await parseAttachment(mk("a,b\n", "x.csv", "application/vnd.ms-excel"));
    expect(r.text).toBe("a,b\n");
  });

  it("未知类型但前 8KB 是 UTF-8：当文本", async () => {
    const r = await parseAttachment(mk("hello 世界", "notes.weird", "application/x-foo"));
    expect(r.kind).toBe("document");
    expect(r.text).toBe("hello 世界");
  });

  it("没有类型的纯文本，媒体类型补 text/plain", async () => {
    const r = await parseAttachment(mk("hello", "README"));
    expect(r.mediaType).toBe("text/plain");
  });

  it("二进制 → binary，没有文字", async () => {
    const r = await parseAttachment(
      mk(new Uint8Array([0x50, 0x4b, 0, 1, 2, 0xff]), "a.zip", "application/zip"),
    );
    expect(r).toEqual({ kind: "binary", mediaType: "application/zip", images: [] });
  });


  const GBK = new Uint8Array([
    0xc3, 0xfb, 0xb3, 0xc6, 0x2c, 0xbd, 0xf0, 0xb6, 0xee, 0x0a, 0xc9, 0xcf, 0xba, 0xa3, 0x2c, 0x31,
    0x30, 0x30,
  ]);

  it("GBK 的 CSV（中文 Excel 另存的）：按 GB18030 读成文字", async () => {
    const r = await parseAttachment(mk(GBK, "gbk.csv", "text/csv"));
    expect(r).toEqual({
      kind: "document",
      mediaType: "text/csv",
      text: "名称,金额\n上海,100",
      images: [],
    });
  });

  it("未知类型的 GBK 文本也认", async () => {
    const r = await parseAttachment(mk(GBK, "export.dat", "application/octet-stream"));
    expect(r.kind).toBe("document");
    expect(r.text).toBe("名称,金额\n上海,100");
  });

  it("按文本扩展名但谁的编码都不是 → binary，没有文字", async () => {
    const r = await parseAttachment(mk(new Uint8Array([0xff, 0xff, 0x41, 0x42]), "junk.csv"));
    expect(r.kind).toBe("binary");
    expect(r.text).toBeUndefined();
  });

  it("老 .xls（BIFF 带 NUL）→ binary", async () => {
    const biff = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0]);
    const r = await parseAttachment(mk(biff, "old.xls", "application/vnd.ms-excel"));
    expect(r.kind).toBe("binary");
  });

  it("docx / pptx / xlsx 走各自的解析，带 Pi 的标签", async () => {
    const r = await parseAttachment(mk(docxBytes, "a.docx"));
    expect(r.kind).toBe("document");
    expect(r.mediaType).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(r.text).toBe('<docx filename="a.docx">\n<page number="1">\nhi docx\n</page>\n</docx>');
  });

  it("xlsx：文字 + 内嵌图片一并给出", async () => {
    const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const bytes = zipSync({
      "xl/workbook.xml": strToU8(
        `<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" r:id="rId1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet ${NS}><sheetData><row r="1"><c r="A1"><v>5</v></c></row></sheetData></worksheet>`,
      ),
      "xl/media/image1.png": new Uint8Array([1, 2, 3]),
    });
    const r = await parseAttachment(mk(bytes, "b.xlsx"));
    expect(r.text).toBe(
      '<excel filename="b.xlsx">\n<sheet name="S" index="1">\n5\n</sheet>\n</excel>',
    );
    expect(r.images.map((i) => [i.name, i.mediaType])).toEqual([["image1.png", "image/png"]]);
  });

  it("名字是 docx 但内容坏了 → binary，不抛", async () => {
    const r = await parseAttachment(mk("not a zip at all", "bad.docx"));
    expect(r.kind).toBe("binary");
  });

  it("超长文字截断并写明总长；maxTextChars 可调", async () => {
    const r = await parseAttachment(mk("x".repeat(30), "big.txt"), { maxTextChars: 10 });
    expect(r.text).toBe("xxxxxxxxxx\n[已截断：共 30 字符，只保留前 10 字符]");
    const d = await parseAttachment(mk("y".repeat(200_005), "big2.txt"));
    expect(d.text?.endsWith("\n[已截断：共 200005 字符，只保留前 200000 字符]")).toBe(true);
    expect(d.text?.length).toBe(
      200_000 + "\n[已截断：共 200005 字符，只保留前 200000 字符]".length,
    );
  });

  it("SVG 是文本：kind=document、保留 XML，不当图片栅格化", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>';
    const r = await parseAttachment(mk(svg, "a.svg", "image/svg+xml"));
    expect(parseImage).not.toHaveBeenCalled();
    expect(r).toEqual({ kind: "document", mediaType: "image/svg+xml", text: svg, images: [] });
  });

  it("图片交给 image 模块（含 bmp 等非常规格式、没有 MIME 只有扩展名）", async () => {
    parseImage.mockResolvedValue({ kind: "image", mediaType: "image/png", images: [] });
    for (const f of [mk("x", "a.bmp", "image/bmp"), mk("x", "b.PNG"), mk("x", "c.heic")]) {
      expect((await parseAttachment(f)).kind).toBe("image");
    }
    expect(parseImage).toHaveBeenCalledTimes(3);
    expect(parseImage.mock.calls[1][1]).toBe("image/png");
  });

  it("PDF 交给 pdf 模块，文字照样截断", async () => {
    parsePdf.mockResolvedValue({
      text: "p".repeat(20),
      early: false,
      thumbnail: "data:image/png;base64,AA==",
    });
    const r = await parseAttachment(mk("%PDF", "a.pdf", "application/pdf"), { maxTextChars: 5 });
    expect(r.kind).toBe("document");
    expect(r.mediaType).toBe("application/pdf");
    expect(r.thumbnail).toBe("data:image/png;base64,AA==");
    expect(r.text).toBe("ppppp\n[已截断：共 20 字符，只保留前 5 字符]");
  });

  it("解析器提前收手（early）：说明写“超过 N 字符”，不编一个总长", async () => {
    parsePdf.mockResolvedValue({ text: "p".repeat(20), early: true });
    const r = await parseAttachment(mk("%PDF", "a.pdf"), { maxTextChars: 5 });
    expect(r.text).toBe("ppppp\n[已截断：超过 5 字符，只保留前 5 字符]");
  });

  it("大 xlsx 真的走提前收手：行数远超上限，说明是“超过”，文字不超过上限太多", async () => {
    const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const rows = Array.from(
      { length: 20_000 },
      (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i}</v></c></row>`,
    ).join("");
    const bytes = zipSync({
      "xl/workbook.xml": strToU8(
        `<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" r:id="rId1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet ${NS}><sheetData>${rows}</sheetData></worksheet>`,
      ),
    });
    const r = await parseAttachment(mk(bytes, "big.xlsx"), { maxTextChars: 2000 });
    expect(r.text).toContain("[已截断：超过 2000 字符，只保留前 2000 字符]");
    expect(r.text).not.toContain("19999");
  });

  it("PDF 读不了（加密、损坏）→ binary", async () => {
    parsePdf.mockRejectedValue(new Error("bad pdf"));
    expect((await parseAttachment(mk("x", "a.pdf"))).kind).toBe("binary");
  });
});
