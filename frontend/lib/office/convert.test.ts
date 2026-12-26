// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";

import ExcelJS from "exceljs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import { readSources, SOURCES_PROPERTY, writeSources } from "./ai/sources";
import { blankDocx, xlsxOf } from "./blank";
import {
  importDocx,
  importXlsx,
  officeFormatOf,
  REWRITE_NOTICE,
  saveDocx,
  saveXlsx,
} from "./convert";
import { displayBullet } from "./docx-fixes";
import { prepareForExcelJS, relativeTarget } from "./exceljs-prepass";
import { scanLossy } from "./lossy-scan";
import { OoxmlPackage } from "./vendor/what-iff/shared/ooxml";
import type { UniverWorkbook } from "./vendor/what-iff/xlsx/univer-sheet-types";

const kept = <T>(value: T | undefined): T | null => value ?? null;

const fixture = (name: string) =>

  new Uint8Array(readFileSync(join(process.cwd(), "../assistant/tests/fixtures/office", name)));
const clone = <T>(value: T): T => structuredClone(value);
const part = async (bytes: Uint8Array, path: string) =>
  (await JSZip.loadAsync(bytes)).file(path)?.async("string");
const sheetId = (book: UniverWorkbook, name: string) =>
  book.sheetOrder.find((id) => book.sheets[id]!.name === name)!;

describe("ExcelJS 读 openpyxl 文件之前的修补", () => {
  it("不修就崩（reading 'anchors'），修了能读——撤掉修补这条会红", async () => {
    const bytes = fixture("openpyxl.xlsx");
    await expect(new ExcelJS.Workbook().xlsx.load(bytes as never)).rejects.toThrow(/anchors/);
    const pkg = await OoxmlPackage.open(bytes);
    expect(await prepareForExcelJS(pkg)).toBe(true);
    const fixed = await pkg.save("application/octet-stream");
    const book = await new ExcelJS.Workbook().xlsx.load(fixed as never);
    expect(book.getWorksheet("明细")!.getCell("B2").value).toBe(110);
  });

  it("绝对目标换成相对所在目录的写法", () => {
    expect(relativeTarget("xl/worksheets/_rels/sheet1.xml.rels", "/xl/drawings/drawing1.xml")).toBe(
      "../drawings/drawing1.xml",
    );
    expect(relativeTarget("xl/_rels/workbook.xml.rels", "/xl/worksheets/sheet1.xml")).toBe(
      "worksheets/sheet1.xml",
    );
    expect(relativeTarget("_rels/.rels", "/xl/workbook.xml")).toBe("xl/workbook.xml");
  });
});

describe("xlsx 在原文件上只改动过的部分", () => {
  it("改一个值：其余部件逐字节不动，主题颜色、数字格式、列宽都还在", async () => {
    const original = fixture("sales.xlsx");
    const { workbook, preserved } = await importXlsx(original, "sales.xlsx");
    const current = clone(workbook);
    const sid = sheetId(current, "月度销售");
    current.sheets[sid]!.cellData[2]![1]!.v = 999;
    const out = await saveXlsx({
      original,
      baseline: workbook,
      current,
      preserved: kept(preserved),
    });
    expect(out.savedAs).toBe("patch");
    expect(out.cells).toBe(1);
    for (const path of [
      "xl/styles.xml",
      "xl/theme/theme1.xml",
      "xl/charts/chart1.xml",
      "xl/worksheets/sheet2.xml",
    ])
      expect(await part(out.bytes, path)).toBe(await part(original, path));
    const before = (await part(original, "xl/worksheets/sheet1.xml"))!;
    const after = (await part(out.bytes, "xl/worksheets/sheet1.xml"))!;
    expect(after).toContain('<c r="B3" s="');
    expect(after).toContain("<v>999</v>");

    const cell = (xml: string, ref: string) =>
      new RegExp(`<c r="${ref}"[^>]*?(?:/>|>[\\s\\S]*?</c>)`).exec(xml)?.[0];
    for (const ref of ["A1", "A2", "B2", "B4", "B5", "G3"])
      expect(cell(after, ref)).toBe(cell(before, ref));
    expect(after.match(/<cols>[\s\S]*?<\/cols>/)?.[0]).toBe(
      before.match(/<cols>[\s\S]*?<\/cols>/)?.[0],
    );
    expect(await part(out.bytes, "xl/workbook.xml")).toContain('fullCalcOnLoad="1"');
    const again = await importXlsx(out.bytes, "sales.xlsx");
    expect(again.workbook.sheets[sheetId(again.workbook, "月度销售")]!.cellData[2]![1]!.v).toBe(
      999,
    );
  });

  it("带数据来源记录（docProps/custom.xml 的 shuzi.sources）：改一格存出来，这个文件逐字不变", async () => {

    const zip = await JSZip.loadAsync(fixture("sales.xlsx"));
    await writeSources(zip, [
      {
        sheet: "月度销售",
        range: "A1:B5",
        query_id: "q_1",
        header: true,
        request: { measures: ["sales.amount"] },
        at: "2026-11-22T00:00:00Z",
      },
    ]);
    const original = await zip.generateAsync({ type: "uint8array" });
    const custom = await part(original, "docProps/custom.xml");
    expect(custom).toContain(SOURCES_PROPERTY);
    const { workbook, preserved } = await importXlsx(original, "sales.xlsx");
    const current = clone(workbook);
    current.sheets[sheetId(current, "月度销售")]!.cellData[2]![1]!.v = 999;
    const out = await saveXlsx({
      original,
      baseline: workbook,
      current,
      preserved: kept(preserved),
    });
    expect(out.savedAs).toBe("patch");
    expect(await part(out.bytes, "docProps/custom.xml")).toBe(custom);

    expect((await readSources(out.bytes)).map((s) => s.query_id)).toEqual(["q_1"]);
  });

  it("什么都没改：原样的字节", async () => {
    const original = fixture("sales.xlsx");
    const { workbook, preserved } = await importXlsx(original, "sales.xlsx");
    const out = await saveXlsx({
      original,
      baseline: workbook,
      current: clone(workbook),
      preserved: kept(preserved),
    });
    expect(out.savedAs).toBe("original");
    expect(out.bytes).toBe(original);
  });

  it("改样式：只追加新的 xf，换的只有变了的那一组（加粗只换字体）", async () => {
    const original = fixture("sales.xlsx");
    const { workbook, preserved } = await importXlsx(original, "sales.xlsx");
    const current = clone(workbook);
    const sid = sheetId(current, "月度销售");
    const cell = current.sheets[sid]!.cellData[2]![1]!;
    const base = typeof cell.s === "string" ? current.styles[cell.s]! : {};
    current.styles.boldB3 = { ...base, bl: 1 };
    cell.s = "boldB3";
    const out = await saveXlsx({
      original,
      baseline: workbook,
      current,
      preserved: kept(preserved),
    });
    expect(out.savedAs).toBe("patch");
    const styles = (await part(out.bytes, "xl/styles.xml"))!;
    const xfs = (xml: string) =>
      [...xml.matchAll(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/g)][0]![1]!.match(
        /<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g,
      )!;
    const oldXfs = xfs((await part(original, "xl/styles.xml"))!);
    const newXfs = xfs(styles);
    expect(newXfs.slice(0, oldXfs.length)).toEqual(oldXfs);
    expect(newXfs.length).toBe(oldXfs.length + 1);
    const sheet = (await part(out.bytes, "xl/worksheets/sheet1.xml"))!;
    const s = Number(/<c r="B3" s="(\d+)"/.exec(sheet)![1]);
    const oldS = Number(
      /<c r="B3" s="(\d+)"/.exec((await part(original, "xl/worksheets/sheet1.xml"))!)![1],
    );
    const attr = (xf: string, name: string) => new RegExp(`${name}="(\\d+)"`).exec(xf)?.[1];
    expect(attr(newXfs[s]!, "numFmtId")).toBe(attr(oldXfs[oldS]!, "numFmtId"));
    expect(attr(newXfs[s]!, "fillId")).toBe(attr(oldXfs[oldS]!, "fillId"));
    expect(attr(newXfs[s]!, "fontId")).not.toBe(attr(oldXfs[oldS]!, "fontId"));
    const again = await importXlsx(out.bytes, "sales.xlsx");
    const b3 = again.workbook.sheets[sheetId(again.workbook, "月度销售")]!.cellData[2]![1]!;
    expect(again.workbook.styles[b3.s as string]!.bl).toBe(1);
  });

  it("文字、公式、合并、列宽、行高都能补丁写；公式改了删掉计算链", async () => {
    const original = fixture("openpyxl.xlsx");
    const { workbook, preserved } = await importXlsx(original, "openpyxl.xlsx");
    const current = clone(workbook);
    const sheet = current.sheets[sheetId(current, "明细")]!;
    sheet.cellData[1]![0] = { ...sheet.cellData[1]![0], v: "一月 <&>", t: 1 };
    sheet.cellData[1]![3] = { ...sheet.cellData[1]![3], f: "=B2+C2", v: 170 };
    sheet.cellData[9] = { 0: { v: "新增一行", t: 1 } };
    sheet.mergeData = [
      ...sheet.mergeData,
      { startRow: 9, startColumn: 0, endRow: 9, endColumn: 1 },
    ];
    sheet.columnData = { ...sheet.columnData, 0: { ...sheet.columnData[0], w: 200 } };
    sheet.rowData = { ...sheet.rowData, 9: { h: 40 } };
    const out = await saveXlsx({
      original,
      baseline: workbook,
      current,
      preserved: kept(preserved),
    });
    expect(out.savedAs).toBe("patch");
    const xml = (await part(out.bytes, "xl/worksheets/sheet1.xml"))!;
    expect(xml).toContain("一月 &lt;&amp;&gt;");
    expect(xml).toContain("<f>B2+C2</f>");
    expect(xml).toMatch(/<row (?=[^>]*r="10")(?=[^>]*ht="30")[^>]*>/);
    expect(xml).toContain('ref="A10:B10"');

    const reread = await importXlsx(out.bytes, "openpyxl.xlsx");
    const again = reread.workbook.sheets[sheetId(reread.workbook, "明细")]!;
    expect(again.cellData[1]![0]!.v).toBe("一月 <&>");
    expect(again.cellData[1]![3]!.f).toBe("=B2+C2");
    expect(again.cellData[9]![0]!.v).toBe("新增一行");
    expect(again.columnData[6]!.w).toBe(
      workbook.sheets[sheetId(workbook, "明细")]!.columnData[6]!.w,
    );
    expect(again.columnData[0]!.w).toBeGreaterThan(150);
    expect(again.mergeData).toHaveLength(2);

    expect(await part(out.bytes, "xl/charts/chart1.xml")).toBe(
      await part(original, "xl/charts/chart1.xml"),
    );
  });

  it("改了结构（工作表改名）：整份重写，报告里写明", async () => {
    const original = fixture("sales.xlsx");
    const { workbook, preserved } = await importXlsx(original, "sales.xlsx");
    const current = clone(workbook);
    current.sheets[current.sheetOrder[1]!]!.name = "占比";
    const out = await saveXlsx({
      original,
      baseline: workbook,
      current,
      preserved: kept(preserved),
    });
    expect(out.savedAs).toBe("rewrite");
    expect(out.report.warnings[0]!.feature).toBe(REWRITE_NOTICE);
    const again = await importXlsx(out.bytes, "sales.xlsx");
    expect(again.workbook.sheetOrder.map((id) => again.workbook.sheets[id]!.name)).toContain(
      "占比",
    );
  });

  it("新建的空白表格能打开、能存", async () => {
    const blank = await xlsxOf("工作表1");
    const { workbook, preserved } = await importXlsx(blank, "新表格.xlsx");
    const current = clone(workbook);
    current.sheets[current.sheetOrder[0]!]!.cellData = { 0: { 0: { v: 42, t: 2 } } };
    const out = await saveXlsx({
      original: blank,
      baseline: workbook,
      current,
      preserved: kept(preserved),
    });
    expect(out.savedAs).toBe("patch");
    const again = await importXlsx(out.bytes, "新表格.xlsx");
    expect(again.workbook.sheets[again.workbook.sheetOrder[0]!]!.cellData[0]![0]!.v).toBe(42);
  });
});

describe("docx 往返", () => {
  it("改一段文字：样式、主题、编号定义、分栏原样，编号从 1 起、项目符号不是方框", async () => {
    const original = fixture("report.docx");
    const imported = await importDocx(original, "report.docx");
    const doc = clone(imported.document);
    expect(doc.body.dataStream).toContain("58%");
    doc.body.dataStream = doc.body.dataStream.replace("58%", "61%");
    const out = await saveDocx({ original, current: doc, imported });
    for (const path of ["word/styles.xml", "word/theme/theme1.xml", "word/numbering.xml"]) {
      const before = await part(original, path);
      if (before !== undefined) expect(await part(out.bytes, path)).toBe(before);
    }
    const body = (await part(out.bytes, "word/document.xml"))!;
    expect(body).toContain("61%");
    const cols = /<w:cols\b[^>]*\/>/.exec((await part(original, "word/document.xml"))!)?.[0];
    if (cols) expect(body).toContain(cols);
    const again = await importDocx(out.bytes, "report.docx");
    expect(again.document.body.dataStream).toContain("61%");
    const levels = Object.values(again.document.lists ?? {}).flatMap((l) =>
      l.nestingLevel.slice(0, 1),
    );
    for (const level of levels) {
      if (level.glyphType === 0) expect(level.glyphSymbol).not.toMatch(/[-]/);
      else expect(level.startNumber).toBe(0);
    }
  });

  it("私用区的项目符号换成能显示的字符", () => {
    expect(displayBullet("")).toBe("•");
    expect(displayBullet("")).toBe("▪");
    expect(displayBullet("")).toBe("•");
    expect(displayBullet("–")).toBe("–");
  });

  it("新建的空白文档能打开、能存", async () => {
    const blank = await blankDocx();
    const imported = await importDocx(blank, "新文档.docx");
    const doc = clone(imported.document);
    const out = await saveDocx({ original: blank, current: doc, imported });
    const again = await importDocx(out.bytes, "新文档.docx");
    expect(again.document.body.dataStream).toContain("\r");
  });
});

describe("有损扫描", () => {
  it("认出宏、SmartArt；普通文件（带 customXml、图表数据）不报", async () => {
    expect((await scanLossy(fixture("macro.xlsm"))).map((h) => h.feature)).toContain("vba");
    expect((await scanLossy(fixture("smartart.docx"))).map((h) => h.feature)).toContain("smartart");
    expect(await scanLossy(fixture("report.docx"))).toEqual([]);
    expect(await scanLossy(fixture("sales.xlsx"))).toEqual([]);
    expect(await scanLossy(new Uint8Array([1, 2, 3]))).toEqual([]);
  });
});

describe("导入别的格式", () => {
  it("按扩展名分：直接打开 / 先转换 / 不支持", () => {
    expect(officeFormatOf("a.XLSX")).toBe("xlsx");
    expect(officeFormatOf("a.xlsm")).toBe("xlsx");
    expect(officeFormatOf("a.docx")).toBe("docx");
    expect(officeFormatOf("a.csv")).toBe("convert");
    expect(officeFormatOf("a.ods")).toBe("convert");
    expect(officeFormatOf("a.pptx")).toBe("pptx");
    expect(officeFormatOf("a.ppt")).toBeNull();
    expect(officeFormatOf("a.doc")).toBe("convert");
  });
});

describe("改了表格结构、整份重写时（第 1 阶段遗留核对）", () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );

  const withNewSheet = async (bytes: Uint8Array) => {
    const imported = await importXlsx(bytes, "a.xlsx");
    const baseline = imported.workbook as unknown as UniverWorkbook;
    const current = clone(baseline);
    const first = current.sheets[current.sheetOrder[0]!]!;
    current.sheets.added = {
      ...clone(first),
      id: "added",
      name: "新表",
      cellData: {},
      mergeData: [],
    };
    current.sheetOrder = [...current.sheetOrder, "added"];
    const out = await saveXlsx({
      original: bytes,
      baseline,
      current,
      preserved: imported.preserved ?? null,
    });
    expect(out.savedAs).toBe("rewrite");
    return out.bytes;
  };

  const linked = async (bytes: Uint8Array, sheet: string) => {
    const zip = await JSZip.loadAsync(bytes);
    const rels = (await zip.file(`xl/worksheets/_rels/${sheet}.xml.rels`)?.async("string")) ?? "";
    const drawing = /Target="\.\.\/drawings\/([^"]+)"/.exec(rels)?.[1];
    if (!drawing) return [];
    const drels = (await zip.file(`xl/drawings/_rels/${drawing}.rels`)?.async("string")) ?? "";
    return [...drels.matchAll(/Target="\.\.\/([^"]+)"/g)]
      .map((m) => `xl/${m[1]}`)
      .filter((p) => zip.file(p));
  };

  it("原生图表、条件格式、合并单元格都还在（图表 XML 原样带回）", async () => {
    const original = fixture("sales.xlsx");
    const out = await withNewSheet(original);
    expect(await linked(out, "sheet1")).toEqual(
      expect.arrayContaining([expect.stringMatching(/^xl\/charts\/chart\d\.xml$/)]),
    );
    for (const chart of ["xl/charts/chart1.xml", "xl/charts/chart2.xml", "xl/charts/chart3.xml"])
      expect(await part(out, chart)).toBe(await part(original, chart));
    const sheet = (await part(out, "xl/worksheets/sheet1.xml"))!;
    expect(sheet.match(/<conditionalFormatting/g)).toHaveLength(2);
    expect(sheet).toContain("<mergeCell ");
    expect(await part(out, "xl/worksheets/sheet3.xml")).toBeTruthy();
  });

  it("图片、数据验证、条件格式都还在", async () => {
    const book = new ExcelJS.Workbook();
    const ws = book.addWorksheet("数据");
    ws.addRow(["区域", "收入"]);
    ws.addRow(["华东", 120]);

    (
      ws as unknown as { dataValidations: { add(ref: string, rule: object): void } }
    ).dataValidations.add("A2:A10", { type: "list", allowBlank: true, formulae: ['"华东,华南"'] });
    ws.addConditionalFormatting({
      ref: "B2:B3",
      rules: [
        {
          type: "cellIs",
          operator: "greaterThan",
          formulae: [100],
          priority: 1,
          style: { fill: { type: "pattern", pattern: "solid", bgColor: { argb: "FFFF0000" } } },
        },
      ],
    });
    ws.addImage(book.addImage({ buffer: png as never, extension: "png" }), "D2:E5");
    const original = new Uint8Array((await book.xlsx.writeBuffer()) as ArrayBuffer);
    const out = await withNewSheet(original);
    const sheet = (await part(out, "xl/worksheets/sheet1.xml"))!;
    expect(sheet).toContain("<dataValidation ");
    expect(sheet).toContain("<conditionalFormatting");
    const media = await linked(out, "sheet1");
    expect(media.some((p) => /^xl\/media\/image\d+\.png$/.test(p))).toBe(true);
  });
});
