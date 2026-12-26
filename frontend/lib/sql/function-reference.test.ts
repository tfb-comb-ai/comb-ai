import { describe, expect, it } from "vitest";
import { functionsOf } from "./dialects";
import { functionReference } from "./function-reference";

describe("按引擎核实的函数资料", () => {
  it("Impala / Doris / Hive / Spark / DuckDB 的目录全部有签名、双语用法和真实 SQL 示例", () => {

    for (const dialect of ["impala", "doris", "hive", "spark", "duckdb"] as const) {
      for (const name of functionsOf(dialect)) {
        const detail = functionReference(dialect, name);
        expect(detail, `${dialect}.${name}`).toBeDefined();
        expect(detail?.syntax.toLowerCase()).toContain(`${name.toLowerCase()}(`);
        expect(detail?.usage.zh).toBeTruthy();
        expect(detail?.usage.en).toBeTruthy();
        expect(detail?.example).toMatch(/^SELECT /);
        expect(detail?.example.toLowerCase()).toContain(`${name.toLowerCase()}(`);
        expect(detail?.example).not.toMatch(/\.\.\.|<[^>]+>/);
      }
    }
  });
  it("同名日期与聚合函数保持原生参数顺序和能力差异", () => {
    expect(functionReference("impala", "date_trunc")?.syntax).toBe("date_trunc(unit, timestamp)");
    expect(functionReference("doris", "date_trunc")?.syntax).toBe("date_trunc(datetime, unit)");
    expect(functionReference("impala", "group_concat")?.syntax).not.toContain("ORDER BY");
    expect(functionReference("doris", "group_concat")?.syntax).toContain("ORDER BY");
    expect(functionReference("impala", "unix_timestamp")?.example).toContain("yyyy-MM-dd");
    expect(functionReference("doris", "unix_timestamp")?.example).toContain("%Y-%m-%d");
    expect(functionReference("impala", "stddev")?.usage.en).toContain("sample");
    expect(functionReference("doris", "stddev")?.usage.en).toContain("population");
    expect(functionReference("impala", "variance")?.usage.en).toContain("sample");
    expect(functionReference("doris", "variance")?.usage.en).toContain("population");
    expect(functionReference("hive", "split")?.syntax).not.toContain("limit");
    expect(functionReference("spark", "split")?.syntax).toContain("limit");
    expect(functionReference("hive", "instr")?.syntax).toContain("occurrence");
    expect(functionReference("spark", "instr")?.syntax).toBe("instr(string, substring)");
    expect(functionReference("hive", "regexp_extract")?.usage.en).toContain("default 1");
    expect(functionReference("duckdb", "regexp_extract")?.usage.en).toContain("default 0");
    expect(functionReference("duckdb", "regexp_replace")?.usage.en).toContain("first match");
    expect(functionReference("hive", "date_trunc")).toBeUndefined();
    expect(functionReference("impala", "bitmap_union")).toBeUndefined();
    expect(functionReference("doris", "appx_median")).toBeUndefined();
  });
  it("补全和参考目录同步增加常用函数，保留关键字高亮", () => {
    expect(functionsOf("impala")).toEqual(
      expect.arrayContaining([
        "ntile",
        "percent_rank",
        "stddev",
        "var_pop",
        "year",
        "split_part",
        "regexp_like",
      ]),
    );
    expect(functionsOf("doris")).toEqual(
      expect.arrayContaining([
        "bitmap_count",
        "bitmap_union_count",
        "hll_hash",
        "hll_cardinality",
        "year",
        "json_extract_string",
        "percentile_approx",
      ]),
    );
    for (const dialect of ["impala", "doris"] as const) {
      for (const keyword of ["cast", "if", "extract", "current_date", "current_timestamp"])
        expect(functionsOf(dialect)).not.toContain(keyword);
    }
    expect(functionsOf("doris")).not.toContain("regexp_like");
  });
  it("其他引擎共用基础资料，并保留可验证的引擎差异", () => {
    for (const dialect of [
      "duckdb",
      "postgresql",
      "mysql",
      "starrocks",
      "hive",
      "spark",
      "clickhouse",
      "oracle",
      "sqlserver",
    ] as const) {
      expect(functionReference(dialect, "count")?.example).toBe("SELECT count(*) FROM orders;");
      expect(functionReference(dialect, "row_number")?.example).toContain("OVER (ORDER BY");
    }
    expect(functionReference("oracle", "concat")?.syntax).toBe("concat(string1, string2)");
    expect(functionReference("sqlserver", "round")?.syntax).toBe(
      "round(number, decimals [, operation])",
    );
    expect(functionReference("postgresql", "bitmap_union")).toBeUndefined();
  });
});
