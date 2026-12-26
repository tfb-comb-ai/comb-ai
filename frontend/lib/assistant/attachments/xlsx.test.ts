// @vitest-environment jsdom
import { strToU8, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { parseXlsx } from "./xlsx";

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function book(opts: {
  sheets: { name: string; xml: string; target?: string }[];
  shared?: string;
  extra?: Record<string, Uint8Array>;
}): Uint8Array {
  const files: Record<string, Uint8Array> = {
    "xl/workbook.xml": strToU8(
      `<workbook ${NS} ${R}><sheets>${opts.sheets
        .map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join("")}</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${opts.sheets
        .map(
          (s, i) =>
            `<Relationship Id="rId${i + 1}" Type="x" Target="${s.target ?? `worksheets/sheet${i + 1}.xml`}"/>`,
        )
        .join("")}</Relationships>`,
    ),
    ...opts.extra,
  };
  opts.sheets.forEach((s, i) => {
    const path = s.target ? s.target.replace(/^\//, "") : `xl/worksheets/sheet${i + 1}.xml`;
    files[path] = strToU8(`<worksheet ${NS}><sheetData>${s.xml}</sheetData></worksheet>`);
  });
  if (opts.shared) files["xl/sharedStrings.xml"] = strToU8(`<sst ${NS}>${opts.shared}</sst>`);
  return zipSync(files);
}

describe("parseXlsx", () => {
  it("多个工作表：每个一段 CSV，带名字和序号", () => {
    const bytes = book({
      shared: "<si><t>name</t></si><si><t>amount</t></si><si><t>Alice</t></si>",
      sheets: [
        {
          name: "Sales",
          xml:
            '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
            '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>12345.670000</v></c></row>',
        },
        { name: "Other", xml: '<row r="1"><c r="A1"><v>1</v></c></row>' },
      ],
    });
    const { text, images } = parseXlsx(bytes, "s.xlsx");
    expect(text).toBe(
      [
        '<excel filename="s.xlsx">',
        '<sheet name="Sales" index="1">',
        "name,amount",
        "Alice,12345.670000",
        "</sheet>",
        '<sheet name="Other" index="2">',
        "1",
        "</sheet>",
        "</excel>",
      ].join("\n"),
    );
    expect(images).toEqual([]);
  });

  it("数字、日期序列号原样；布尔、内联字符串、公式字符串、错误值", () => {
    const bytes = book({
      sheets: [
        {
          name: "T",
          xml:
            '<row r="1">' +
            '<c r="A1" s="3"><v>45292</v></c>' +
            '<c r="B1"><v>0.1</v></c>' +
            '<c r="C1" t="b"><v>1</v></c>' +
            '<c r="D1" t="b"><v>0</v></c>' +
            '<c r="E1" t="inlineStr"><is><t>inline</t></is></c>' +
            '<c r="F1" t="str"><f>A1&amp;"x"</f><v>45292x</v></c>' +
            '<c r="G1" t="e"><v>#DIV/0!</v></c>' +
            "</row>",
        },
      ],
    });
    expect(parseXlsx(bytes, "t.xlsx").text).toContain("45292,0.1,TRUE,FALSE,inline,45292x,#DIV/0!");
  });

  it("空单元格保持列位置，缺的行保持行位置（每行只写到最后一个有值的单元格），CSV 按引号规则转义", () => {
    const bytes = book({
      shared:
        '<si><t>has,comma</t></si><si><t>say "hi"</t></si><si><r><t>multi</t></r><r><t xml:space="preserve">\nline</t></r></si>',
      sheets: [
        {
          name: "Q",
          xml:
            '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>' +
            '<row r="3"><c r="B3" t="s"><v>2</v></c><c r="D3"><v>9</v></c></row>',
        },
      ],
    });
    expect(parseXlsx(bytes, "q.xlsx").text).toContain(
      '<sheet name="Q" index="1">\n"has,comma",,"say ""hi"""\n\n,"multi\nline",,9\n</sheet>',
    );
  });

  it("只有样式、没有值的单元格不撑大范围", () => {
    const bytes = book({
      sheets: [
        {
          name: "S",
          xml: '<row r="1"><c r="A1"><v>1</v></c></row><row r="900000"><c r="Z900000" s="2"/></row>',
        },
      ],
    });
    expect(parseXlsx(bytes, "s.xlsx").text).toContain('<sheet name="S" index="1">\n1\n</sheet>');
  });

  it("共享字符串里的拼音标注不读；Target 写成绝对路径也能找到", () => {
    const bytes = book({
      shared: "<si><t>漢字</t><rPh><t>ignored</t></rPh></si>",
      sheets: [
        {
          name: "A",
          target: "/xl/worksheets/sheet9.xml",
          xml: '<row r="1"><c r="A1" t="s"><v>0</v></c></row>',
        },
      ],
    });
    const { text } = parseXlsx(bytes, "a.xlsx");
    expect(text).toContain("漢字");
    expect(text).not.toContain("ignored");
  });

  it("xl/media/* 抽成图片，类型按扩展名；EMF / WMF 这类浏览器和大模型都看不了的不抽", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 9]);
    const bytes = book({
      sheets: [{ name: "A", xml: "" }],
      extra: {
        "xl/media/image1.png": png,
        "xl/media/photo.JPG": jpg,
        "xl/media/x.bin": new Uint8Array([1]),
        "xl/media/image2.emf": new Uint8Array([1, 2]),
        "xl/media/image3.WMF": new Uint8Array([1, 2]),
      },
    });
    const { images } = parseXlsx(bytes, "a.xlsx");
    expect(images.map((i) => [i.name, i.mediaType, i.data.size])).toEqual([
      ["image1.png", "image/png", 7],
      ["photo.JPG", "image/jpeg", 4],
    ]);
    expect(images[0].data.type).toBe("image/png");
  });

  it("Excel 里带 x14ac:dyDescent 这类前缀属性的行（前缀在根上声明）照样读", () => {
    const bytes = zip({
      xml: '<row r="1" spans="1:2" x14ac:dyDescent="0.25"><c r="A1"><v>7</v></c></row>',
      root: `<worksheet ${NS} xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac">`,
    });
    expect(parseXlsx(bytes, "x.xlsx").text).toContain('<sheet name="S" index="1">\n7\n</sheet>');
  });

  it("不是 xlsx → 抛错", () => {
    expect(() => parseXlsx(zipSync({ "a.txt": strToU8("x") }), "a.xlsx")).toThrow();
  });
});


function zip(o: { xml: string; root?: string; sheets?: number }): Uint8Array {
  const files: Record<string, Uint8Array> = {
    "xl/workbook.xml": strToU8(
      `<workbook ${NS} ${R}><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    "xl/worksheets/sheet1.xml": strToU8(
      `${o.root ?? `<worksheet ${NS}>`}<sheetData>${o.xml}</sheetData></worksheet>`,
    ),
  };
  return zipSync(files);
}

describe("parseXlsx 工作量封顶", () => {
  it("一个在 XFD 列的孤零零单元格：超过 512 列的不读，也不会炸出一行 16k 个逗号", () => {
    const bytes = zip({
      xml: '<row r="1"><c r="A1"><v>1</v></c><c r="XFD1"><v>9</v></c></row><row r="2"><c r="B2"><v>2</v></c></row>',
    });
    const { text } = parseXlsx(bytes, "w.xlsx");
    expect(text).toBe(
      [
        '<excel filename="w.xlsx">',
        '<sheet name="S" index="1">',
        "1",
        ",2",
        "[第 512 列之后的单元格已省略]",
        "</sheet>",
        "</excel>",
      ].join("\n"),
    );
  });

  it("第 512 列本身还读（边界）", () => {
    const bytes = zip({ xml: '<row r="1"><c r="SF1"><v>5</v></c></row>' });
    expect(parseXlsx(bytes, "w.xlsx").text).toContain(",".repeat(499) + "5");
  });

  it("行数远超文字上限：读到够了就停，只解析前面的行，early = true", () => {
    const rows = Array.from(
      { length: 50_000 },
      (_, i) =>
        `<row r="${i + 1}"><c r="A${i + 1}"><v>${i}</v></c><c r="B${i + 1}"><v>${i * 2}</v></c><c r="C${i + 1}"><v>row-${i}</v></c></row>`,
    ).join("");
    const spy = vi.spyOn(DOMParser.prototype, "parseFromString");
    try {
      const t0 = performance.now();
      const r = parseXlsx(zip({ xml: rows }), "big.xlsx", 1000);
      expect(performance.now() - t0).toBeLessThan(3000);
      expect(r.early).toBe(true);
      expect(r.text).toContain("0,0,row-0");
      expect(r.text).not.toContain("row-49999");
      expect(r.text.endsWith("</sheet>\n</excel>")).toBe(true);

      expect(spy.mock.calls.length).toBeLessThan(200);
    } finally {
      spy.mockRestore();
    }
  });

  it("只带样式、没有值的行不进 DOMParser；没超限就不是 early", () => {
    const empties = Array.from(
      { length: 5000 },
      (_, i) => `<row r="${i + 2}"><c r="A${i + 2}" s="1"/></row>`,
    ).join("");
    const spy = vi.spyOn(DOMParser.prototype, "parseFromString");
    try {
      const r = parseXlsx(
        zip({ xml: `<row r="1"><c r="A1"><v>1</v></c></row>${empties}` }),
        "e.xlsx",
      );
      expect(r.early).toBe(false);
      expect(r.text).toContain('<sheet name="S" index="1">\n1\n</sheet>');
      expect(spy.mock.calls.length).toBeLessThan(10);
    } finally {
      spy.mockRestore();
    }
  });

  it("共享字符串：用到哪项读到哪项，前几行不必解析全部字符串", () => {
    const sst = Array.from({ length: 20_000 }, (_, i) => `<si><t>s${i}</t></si>`).join("");
    const bytes = zipSync({
      "xl/workbook.xml": strToU8(
        `<workbook ${NS} ${R}><sheets><sheet name="S" r:id="rId1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
      "xl/sharedStrings.xml": strToU8(`<sst ${NS}>${sst}</sst>`),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="s"><v>2</v></c><c r="B1" t="s"><v>19999</v></c></row></sheetData></worksheet>`,
      ),
    });
    expect(parseXlsx(bytes, "ss.xlsx").text).toContain("s2,s19999");
    const spy = vi.spyOn(DOMParser.prototype, "parseFromString");
    try {
      const one = zipSync({
        "xl/workbook.xml": strToU8(
          `<workbook ${NS} ${R}><sheets><sheet name="S" r:id="rId1"/></sheets></workbook>`,
        ),
        "xl/_rels/workbook.xml.rels": strToU8(
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
        ),
        "xl/sharedStrings.xml": strToU8(`<sst ${NS}>${sst}</sst>`),
        "xl/worksheets/sheet1.xml": strToU8(
          `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="s"><v>1</v></c></row></sheetData></worksheet>`,
        ),
      });
      expect(parseXlsx(one, "ss.xlsx").text).toContain("s1");
      expect(spy.mock.calls.length).toBeLessThan(20);
    } finally {
      spy.mockRestore();
    }
  }, 30_000);
});
