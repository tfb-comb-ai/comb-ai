import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import type { ResultRow } from "@lightdash/common";
import { toXlsx, xlsxSheet } from "./xlsx";

const cell = (raw: unknown, formatted: string) => ({ value: { raw, formatted } });
const rows: ResultRow[] = [
  {
    a: cell("A & <B>", "A & <B>"),
    b: cell("123456789012345678.129", "CN¥123,456,789,012,345,678.12"),
    c: cell(null, "∅"),
  },
  { a: cell("=1+1\u0007", "=1+1\u0007"), b: cell("-0.5", "-CN¥0.50"), c: cell(true, "True") },
];
const columns = [
  { id: "a", label: "资产名称" },
  { id: "b", label: "账面价值" },
  { id: "c", label: "有效" },
];

const open = (bytes: Uint8Array) =>
  Object.fromEntries(Object.entries(unzipSync(bytes)).map(([k, v]) => [k, strFromU8(v)]));

describe("toXlsx（最小 OOXML 工作簿）", () => {
  it("一个工作表一个部件，工作表名去掉非法字符、截到 31 字、重名加序号", () => {
    const files = open(
      toXlsx([
        xlsxSheet("收入/成本 [月度]", [], columns, { onlyRaw: false }),
        xlsxSheet("收入/成本 [月度]", [], columns, { onlyRaw: false }),
        xlsxSheet("一".repeat(40), [], columns, { onlyRaw: false }),
      ]),
    );
    expect(Object.keys(files).sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/_rels/workbook.xml.rels",
      "xl/workbook.xml",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
      "xl/worksheets/sheet3.xml",
    ]);
    const names = [...files["xl/workbook.xml"].matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1]);
    expect(names).toEqual(["收入成本 月度", "收入成本 月度 (2)", "一".repeat(31)]);
  });

  it("只要原值：15 位有效数字以内的十进制写成数字，更长的照字符串写（Excel 是双精度，写成数字就丢位）", () => {
    const sheet = open(toXlsx([xlsxSheet("s", rows, columns, { onlyRaw: true })]))[
      "xl/worksheets/sheet1.xml"
    ];
    expect(sheet).toContain('<c r="B3"><v>-0.5</v></c>');
    expect(sheet).toContain(
      '<c r="B2" t="inlineStr"><is><t xml:space="preserve">123456789012345678.129</t></is></c>',
    );
    expect(sheet).not.toContain('r="C2"');
  });

  it("格式化值都写文本；XML 转义，控制字符去掉；= 开头照原文（xlsx 的文本格子不会被当公式）", () => {
    const sheet = open(toXlsx([xlsxSheet("s", rows, columns, { onlyRaw: false })]))[
      "xl/worksheets/sheet1.xml"
    ];
    expect(sheet).toContain('<t xml:space="preserve">资产名称</t>');
    expect(sheet).toContain('<t xml:space="preserve">A &amp; &lt;B&gt;</t>');
    expect(sheet).toContain('<t xml:space="preserve">=1+1</t>');
    expect(sheet).toContain('<t xml:space="preserve">-CN¥0.50</t>');
  });
});
