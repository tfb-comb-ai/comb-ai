import { describe, expect, it } from "vitest";

import { usageCsv } from "./usage-csv";

const row = (key: string, label: string) => ({
  key,
  label,
  input_tokens: 1200,
  cache_read_tokens: 3,
  cache_write_tokens: 2,
  output_tokens: 130,
  requests: 9,
  estimated_requests: 1,
});

describe("usageCsv：用量导出", () => {
  it("带 BOM（Excel 才认 UTF-8），表头 + 每行一条，换行用 CRLF", () => {
    const text = usageCsv([row("u1", "张三")], "user_id", "用户");
    expect(text.startsWith("﻿")).toBe(true);
    const lines = text.slice(1).split("\r\n");
    expect(lines[0]).toBe(
      "user_id,用户,input_tokens,cache_read_tokens,cache_write_tokens,output_tokens,requests,estimated_requests",
    );
    expect(lines[1]).toBe("u1,张三,1200,3,2,130,9,1");
  });
  it("含逗号、引号、换行的单元格按 CSV 规则加引号", () => {
    const text = usageCsv([row("a,b", 'He said "hi"\nbye')], "k", "l");
    expect(text).toContain('"a,b","He said ""hi""\nbye"');
  });
  it("以 = + - @ 开头的文字前面补一个单引号，防止在表格软件里被当成公式", () => {
    const text = usageCsv([row("u1", '=HYPERLINK("http://x")'), row("u2", "+1")], "k", "l");
    expect(text).toContain("'=HYPERLINK");
    expect(text).toContain("u2,'+1,");
    expect(text).not.toMatch(/,=HYPERLINK/);
  });
  it("没有名称列时只输出键", () => {
    const text = usageCsv([row("2026-10-01", "2026-10-01")], "date");
    expect(text.slice(1).split("\r\n")[1]).toBe("2026-10-01,1200,3,2,130,9,1");
  });
});
