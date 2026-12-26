import { describe, expect, it } from "vitest";

import { locateBackendError, locateRunError, parseErrorRange, syntaxIssues } from "./lint";

describe("parseErrorRange：解析器的行列 → 文档偏移", () => {
  const sql = "SELECT a\nFORM t";
  it("行列从 1 开始，结束列是开区间", () => {

    expect(
      parseErrorRange(sql, { startLine: 2, endLine: 2, startColumn: 1, endColumn: 5 }),
    ).toEqual({ from: 9, to: 13 });
  });
  it("零宽或越界的位置也至少标一个字符，不超出文档", () => {
    expect(
      parseErrorRange(sql, { startLine: 9, endLine: 9, startColumn: 1, endColumn: 1 }),
    ).toEqual({ from: 14, to: 15 });
    expect(parseErrorRange("", { startLine: 1, endLine: 1, startColumn: 1, endColumn: 1 })).toEqual(
      {
        from: 0,
        to: 0,
      },
    );
  });
});

describe("locateBackendError：DuckDB 的报错没有位置，按报错里点名的东西找", () => {
  it("引号里的列名", () => {
    const sql = "SELECT amonut FROM t";
    const at = locateBackendError(
      sql,
      'Binder Error: Referenced column "amonut" not found in FROM clause!',
    );
    expect(sql.slice(at.from, at.to)).toBe("amonut");
  });
  it("不存在的表名（大小写不敏感、整词匹配）", () => {
    const sql = "select * from food join Foo on 1=1";
    const at = locateBackendError(sql, "Catalog Error: Table with name foo does not exist!");
    expect(sql.slice(at.from, at.to)).toBe("Foo");
  });
  it("定位列错误时跳过同名注释和方言字符串", () => {
    const sql = '-- amonut\nSELECT "amonut" AS note, amonut FROM t';
    expect(locateBackendError(sql, 'Unknown column "amonut"', "impala").from).toBe(
      sql.lastIndexOf("amonut"),
    );
  });
  it("语句没写完：标在末尾", () => {
    const sql = "SELECT id FROM t WHERE";
    const at = locateBackendError(sql, "Parser Error: syntax error at end of input");
    expect(at).toEqual({ from: sql.length - 1, to: sql.length });
  });
  it("找不到点名的东西：标第一行有内容的行", () => {
    const sql = "\n  SELECT 1\nFROM t";
    const at = locateBackendError(sql, "只允许单条 SELECT");
    expect(sql.slice(at.from, at.to)).toBe("  SELECT 1");
  });
});

describe("syntaxIssues：按方言用真实解析器查语法", () => {
  it("MySQL：FORM 拼错标出来，正确的语句没有问题", async () => {
    const bad = "SELECT a FORM t";
    const issues = await syntaxIssues("mysql", bad, "zh_CN");
    expect(issues.length).toBeGreaterThan(0);
    expect(issues[0].from).toBeGreaterThanOrEqual(0);
    expect(issues[0].to).toBeLessThanOrEqual(bad.length);
    expect(await syntaxIssues("mysql", "SELECT a FROM t WHERE b = 1", "zh_CN")).toEqual([]);
  }, 60_000);
  it("DuckDB（平台来源）和没有解析器的方言不在这里查：前者交给后端 PREPARE", async () => {
    expect(await syntaxIssues("duckdb", "SELECT a FORM t", "zh_CN")).toEqual([]);
    expect(await syntaxIssues("oracle", "SELECT a FORM t", "zh_CN")).toEqual([]);
  });
});

describe("locateRunError：执行失败后在编辑器里标出出错的位置（参考 Hue 的 ERROR_REGEX）", () => {
  const pick = (sql: string, message: string) => {
    const at = locateRunError(sql, message);
    return at ? sql.slice(at.from, at.to) : null;
  };
  it("Hive：line 行:列 指到那个词", () => {
    const sql = "SELECT *\nFROM t FORM x";
    expect(
      pick(
        sql,
        "Error while compiling statement: FAILED: ParseException line 2:7 cannot recognize input near 'FORM' 'x'",
      ),
    ).toBe("FORM");
  });
  it("Impala：只给行号时标整行", () => {
    const sql = "SELECT a\nFORM t";
    expect(pick(sql, "Query 1:2 failed:\nParseException: Syntax error in line 2:\nFORM t\n^")).toBe(
      "FORM t",
    );
  });
  it("MySQL：near '…' at line N", () => {
    const sql = "SELECT a\nFROM t WHRE b = 1";
    expect(
      pick(
        sql,
        "(1064, \"You have an error in your SQL syntax; check the manual near 'WHRE b = 1' at line 2\")",
      ),
    ).toBe("WHRE b = 1");
  });
  it("没有位置但点了名（Impala 的 AnalysisException）：标那个名字", () => {
    const sql = "SELECT amonut FROM t";
    expect(
      pick(
        sql,
        "Query x failed:\nAnalysisException: Could not resolve column/field reference: 'amonut'",
      ),
    ).toBe("amonut");
  });
  it("什么线索都没有：不标", () => {
    expect(locateRunError("SELECT 1", "connection reset by peer")).toBeNull();
  });
});
