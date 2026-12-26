// @vitest-environment jsdom





import { readFileSync } from "node:fs";
import { join } from "node:path";

import { ALL_IMPLEMENTED_FUNCTIONS_SET } from "@univerjs/engine-formula";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import { importXlsx } from "./convert";
import { externalDataOf } from "./external-data";
import {
  keepCachedResults,
  restoreCachedErrors,
  scanFormulas,
  unsupportedIn,
} from "./formula-guard";
import { stripSheetData } from "./vendor/what-iff/shared/ooxml";
import type { UniverWorkbook } from "./vendor/what-iff/xlsx/univer-sheet-types";

const fixture = (name: string) =>
  new Uint8Array(readFileSync(join(process.cwd(), "../assistant/tests/fixtures/office", name)));
const EXTERNAL = fixture("external.xlsx");
const KNOWN = ALL_IMPLEMENTED_FUNCTIONS_SET as ReadonlySet<string>;

const sheetOf = (book: UniverWorkbook, name: string) =>
  book.sheets[book.sheetOrder.find((s) => book.sheets[s]!.name === name)!]!;

describe("公式里网页算不了的写法", () => {
  it("外部工作簿、加载项函数、表格的结构化引用、没有的函数", () => {
    expect(unsupportedIn('=[1]!WSD("000300.SH","turn")', KNOWN)).toEqual([
      { kind: "external", name: "[1]" },
      { kind: "function", name: "WSD" },
    ]);
    expect(unsupportedIn("=[2]Sheet1!A1+1", KNOWN)).toEqual([{ kind: "external", name: "[2]" }]);
    expect(
      unsupportedIn("=_xlfn.RANK.AVG(收益表[[#This Row],[收益]],B:B,1)/COUNTA(B:B)", KNOWN),
    ).toEqual([{ kind: "table", name: "收益表" }]);
    expect(unsupportedIn("=FOOBAR(A1)", KNOWN)).toEqual([{ kind: "function", name: "FOOBAR" }]);
  });

  it("网页能算的不算；字符串里的方括号、括号不算", () => {
    expect(unsupportedIn("=IF(SUM('综合指标-全市'!G2:G6)>0,1,0)", KNOWN)).toEqual([]);
    expect(unsupportedIn("=VLOOKUP(B10,'综合指标-全市'!$A:$E,5,FALSE)", KNOWN)).toEqual([]);
    expect(unsupportedIn('=IF(A1="[1]X(",TODAY(),"")', KNOWN)).toEqual([]);
    expect(unsupportedIn("=_xlfn.RANK.AVG(D2,D:D,1)", KNOWN)).toEqual([]);
  });
});

describe("打开时读到的公式结果", () => {
  it("缓存值 0 不丢（ExcelJS 的 FormulaValue 拷贝时把 0 当成没有）", async () => {
    const book = (await importXlsx(EXTERNAL, "external.xlsx")).workbook;
    const cell = sheetOf(book, "行情").cellData[1]![7]!;
    expect(cell.f).toBe("=C2-10");
    expect(cell.v).toBe(0);
  });

  it("扫出算不了的写法；文件是算过才存的，没存结果的（空字符串结果）不算", async () => {
    const book = (await importXlsx(EXTERNAL, "external.xlsx")).workbook;
    const scan = scanFormulas(book, KNOWN);
    expect(scan.anyCached).toBe(true);
    expect(scan.unsupported).toBe(5);
    expect(scan.reasons.map((r) => `${r.kind}:${r.name}:${r.cells}`)).toEqual([
      "table:收益表:4",
      "external:[1]:1",
      "function:WSD:1",
    ]);
  });

  it("外部数据：外部工作簿的文件名、数据连接", async () => {
    expect(await externalDataOf(await JSZip.loadAsync(EXTERNAL))).toEqual({
      workbooks: ["WindFunc.xla"],
      connections: ["Query - 收益"],
    });
  });

  it("工作表 XML 去掉格子再解析（条件格式、数据验证在后面，照样在）", () => {
    const xml =
      '<worksheet xmlns="m"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData><conditionalFormatting sqref="A1"/></worksheet>';
    expect(stripSheetData(xml)).toBe(
      '<worksheet xmlns="m"><sheetData/><conditionalFormatting sqref="A1"/></worksheet>',
    );
    expect(stripSheetData("<x:worksheet><x:sheetData><x:row/></x:sheetData></x:worksheet>")).toBe(
      "<x:worksheet><x:sheetData/></x:worksheet>",
    );
    expect(stripSheetData("<worksheet><sheetData/></worksheet>")).toBe(
      "<worksheet><sheetData/></worksheet>",
    );
  });
});

describe("算成错误值时保留文件里的结果", () => {
  const baseline = {
    sheets: {
      s1: {
        name: "表",
        cellData: {
          0: { 0: { f: "=[1]!WSD(1)", v: 3.5, t: 2 }, 1: { f: "=A1*2", v: 7, t: 2 } },
          1: { 0: { f: "=1/0", v: "#DIV/0!", t: 1 }, 1: { v: 1, t: 2 } },
        },
      },
    },
  } as unknown as UniverWorkbook;

  it("引擎写回的结果：错误值换回文件里的值；用户改过公式的照实显示；原来就是错误值的照实显示", () => {
    const kept = new Set<string>();
    const batch: Record<number, Record<number, { v: unknown; t?: number }>> = {
      0: { 0: { v: "#REF!", t: 1 }, 1: { v: "#VALUE!", t: 1 } },
      1: { 0: { v: "#DIV/0!", t: 1 } },
    };
    const now: Record<string, string> = { "0:0": "=[1]!WSD(1)|", "0:1": "=A1*3|", "1:0": "=1/0|" };
    const n = keepCachedResults(
      batch as never,
      baseline.sheets.s1,
      (r, c) => now[`${r}:${c}`]!,
      kept,
    );
    expect(n).toBe(1);
    expect(batch[0]![0]).toEqual({ v: 3.5, t: 2 });
    expect(batch[0]![1]!.v).toBe("#VALUE!");
    expect(batch[1]![0]!.v).toBe("#DIV/0!");
    expect([...kept]).toEqual(["0:0"]);

    keepCachedResults(
      { 0: { 0: { v: 4 } } } as never,
      baseline.sheets.s1,
      () => "=[1]!WSD(1)|",
      kept,
    );
    expect(kept.size).toBe(0);
  });

  it("存回文件前：错误值、公式没变、原来正常的格子换回原值，并报出是哪几格", () => {
    const current = structuredClone(baseline);
    current.sheets.s1!.cellData[0]![0] = { f: "=[1]!WSD(1)", v: "#REF!", t: 1 };
    current.sheets.s1!.cellData[0]![1] = { f: "=A1*2", v: "#VALUE!", t: 1 };
    current.sheets.s1!.cellData[1]![1] = { v: "#N/A", t: 1 };
    const { book, restored } = restoreCachedErrors(baseline, current);
    expect(restored).toEqual(["表!A1", "表!B1"]);
    expect(book.sheets.s1!.cellData[0]![0]!.v).toBe(3.5);
    expect(book.sheets.s1!.cellData[0]![1]!.v).toBe(7);

    expect(book.sheets.s1!.cellData[1]![1]!.v).toBe("#N/A");

    expect(restoreCachedErrors(baseline, current, new Set(["s1"])).restored).toEqual([]);
  });
});
