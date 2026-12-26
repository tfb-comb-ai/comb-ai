import { describe, expect, it } from "vitest";
import { formatSql } from "./format";

describe("formatSql", () => {
  it("关键字大写、子句换行", () => {
    const out = formatSql("select a,b from t where x=1", "mysql");
    expect(out).toContain("SELECT");
    expect(out.split("\n").length).toBeGreaterThan(2);
  });
  it("各方言都不抛错", () => {
    for (const d of [
      "duckdb",
      "postgresql",
      "mysql",
      "hive",
      "spark",
      "impala",
      "clickhouse",
      "oracle",
      "sqlserver",
    ] as const) {
      expect(() => formatSql("select 1 as x from t", d)).not.toThrow();
    }
  });
  it("hive 的反引号标识符原样保留", () => {
    expect(formatSql("select `a b` from `sales`.`t`", "hive")).toContain("`a b`");
  });
});
