import { describe, expect, it } from "vitest";
import type { ResultRow } from "@lightdash/common";
import { toCsv } from "./csv";

const cell = (raw: unknown, formatted: string) => ({ value: { raw, formatted } });
const rows: ResultRow[] = [
  {
    a: cell("债券 A, 一期", "债券 A, 一期"),
    b: cell("123456789012345678.129", "CN¥123,456,789,012,345,678.12"),
    c: cell(null, "∅"),
  },
  {
    a: cell('说"明"\n第二行', '说"明"\n第二行'),
    b: cell("-0.5", "-CN¥0.50"),
    c: cell(true, "True"),
  },
];
const columns = [
  { id: "a", label: "资产名称" },
  { id: "b", label: "账面价值" },
  { id: "c", label: "有效" },
];

describe("toCsv（RFC 4180，UTF-8 BOM）", () => {
  it("格式化值：逗号、引号、换行按 RFC 4180 转义；中文表头；原值为空写空（同上游）", () => {
    expect(toCsv(rows, columns, { onlyRaw: false })).toBe(
      "\uFEFF" +
        "资产名称,账面价值,有效\r\n" +
        '"债券 A, 一期","CN¥123,456,789,012,345,678.12",\r\n' +
        '"说""明""\n第二行",-CN¥0.50,True\r\n',
    );
  });

  it("只要原值：18 位金额逐位、空值写空", () => {
    expect(toCsv(rows, columns, { onlyRaw: true }).split("\r\n")[1]).toBe(
      '"债券 A, 一期",123456789012345678.129,',
    );
  });

  it("表格公式注入：=、@、制表符、回车开头的单元格前加单引号（同上游 GoogleDriveClient），负数不动", () => {
    const risky: ResultRow[] = [
      {
        a: cell('=HYPERLINK("http://x")', '=HYPERLINK("http://x")'),
        b: cell("-5", "-5"),
        c: cell("@SUM(A1)", "@SUM(A1)"),
      },
    ];
    expect(toCsv(risky, columns, { onlyRaw: true }).split("\r\n")[1]).toBe(
      '"\'=HYPERLINK(""http://x"")",-5,\'@SUM(A1)',
    );
  });

  it("时间单元格写成墙上时间（照上游 formatTemporalCellForSpreadsheet）：不带适配层内部的 Z（1b-3 终审 I2）", () => {
    const times: ResultRow[] = [
      {
        a: cell("2024-01-01T00:00:00.000Z", "2024-01"),
        b: cell("2024-03-05T15:04:05.123Z", "x"),
        c: cell(null, "∅"),
      },
    ];
    const cols = [
      { id: "a", label: "月", temporal: "date" as const },
      { id: "b", label: "时间", temporal: "timestamp" as const },
      { id: "c", label: "空" },
    ];
    for (const onlyRaw of [true, false])
      expect(toCsv(times, cols, { onlyRaw }).split("\r\n")[1]).toBe(
        "2024-01-01,2024-03-05 15:04:05.123,",
      );
  });
});
