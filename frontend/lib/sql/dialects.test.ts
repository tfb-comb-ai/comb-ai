import { sql } from "@codemirror/lang-sql";
import { describe, expect, it } from "vitest";
import type { SqlDialect } from "./source";
import { cmDialect, functionsOf, keywordsOf } from "./dialects";

const ALL: SqlDialect[] = [
  "duckdb",
  "postgresql",
  "mysql",
  "doris",
  "starrocks",
  "hive",
  "spark",
  "impala",
  "clickhouse",
  "oracle",
  "sqlserver",
];


function tokens(dialect: SqlDialect, text: string): [string, string][] {
  const tree = sql({ dialect: cmDialect(dialect) }).language.parser.parse(text);
  const out: [string, string][] = [];
  tree.iterate({
    enter: (node) => {
      out.push([node.name, text.slice(node.from, node.to)]);
    },
  });
  return out;
}

describe("cmDialect", () => {
  it("每种方言都能定义出来，并有 select 关键字", () => {
    for (const d of ALL) expect(keywordsOf(d)).toContain("select");
  });
  it("数仓方言有自己的关键字：hive / spark / impala 认 lateral view、distribute by", () => {
    for (const d of ["hive", "spark"] as const) {
      expect(keywordsOf(d)).toContain("lateral");
      expect(keywordsOf(d)).toContain("distribute");
    }
    expect(keywordsOf("impala")).toContain("straight_join");
    expect(keywordsOf("postgresql")).not.toContain("msck");
  });
  it("clickhouse 认 prewhere / final", () => {
    expect(keywordsOf("clickhouse")).toEqual(expect.arrayContaining(["prewhere", "final"]));
  });
  it("数仓和 mysql 系用反引号标识符，sqlserver 认方括号", () => {
    expect(cmDialect("hive").spec.identifierQuotes).toContain("`");
    expect(cmDialect("mysql").spec.identifierQuotes).toContain("`");
    expect(cmDialect("sqlserver").spec.identifierQuotes).toContain("[");
  });
  it("函数表按方言：hive 有 get_json_object，clickhouse 有 arrayJoin（保留原大小写），通用有 count", () => {
    expect(functionsOf("hive")).toContain("get_json_object");
    expect(functionsOf("clickhouse")).toContain("arrayJoin");
    for (const d of ALL) expect(functionsOf(d)).toContain("count");
  });
  it("Impala 不建议只在 Hive/Spark 可用的生成器和集合函数", () => {
    const functions = functionsOf("impala");
    expect(functions).toContain("group_concat");
    for (const name of [
      "explode",
      "posexplode",
      "collect_list",
      "collect_set",
      "named_struct",
      "json_tuple",
    ])
      expect(functions).not.toContain(name);
    expect(functionsOf("hive")).toContain("explode");
  });
  it("通用函数表不把别家数据库的日期和空值函数带入 PostgreSQL/Oracle/SQL Server", () => {
    expect(functionsOf("postgresql")).not.toContain("ifnull");
    expect(functionsOf("postgresql")).not.toContain("isnull");
    expect(functionsOf("oracle")).not.toContain("date_trunc");
    expect(functionsOf("sqlserver")).not.toContain("now");
  });
  it("Doris/StarRocks 有自己的聚合函数，DuckDB 不冒充 PostgreSQL JSON 函数", () => {
    for (const dialect of ["doris", "starrocks"] as const) {
      expect(functionsOf(dialect)).toEqual(
        expect.arrayContaining(["array_agg", "bitmap_union", "to_bitmap", "approx_count_distinct"]),
      );
      expect(cmDialect(dialect).spec.identifierQuotes).toContain("`");
    }
    expect(functionsOf("duckdb")).not.toContain("jsonb_build_object");
  });
  it("每个方言族有自己的真函数：mysql / postgresql / duckdb / oracle / clickhouse / sqlserver", () => {
    expect(functionsOf("mysql")).toContain("group_concat");
    expect(functionsOf("postgresql")).toContain("string_agg");
    expect(functionsOf("duckdb")).toContain("string_agg");
    expect(functionsOf("oracle")).toContain("nvl");
    expect(functionsOf("sqlserver")).toContain("dateadd");
  });
  it("函数表里没有客户端命令：mysql CLI 的 quit / system / status、sql*plus 的 arraysize 不是函数", () => {
    for (const d of ["mysql", "hive", "spark", "impala"] as const) {
      for (const w of ["quit", "system", "status", "source", "tee"]) {
        expect(functionsOf(d)).not.toContain(w);
      }
    }
    expect(functionsOf("oracle")).not.toContain("arraysize");
    expect(functionsOf("oracle")).not.toContain("spool");
  });
  it("函数表里没有关键字 / 类型：case、over、array、map、struct、if 不会被当函数补全", () => {
    for (const d of ALL) {
      const lower = functionsOf(d).map((f) => f.toLowerCase());
      for (const w of [
        "case",
        "over",
        "array",
        "map",
        "struct",
        "if",
        "cast",
        "extract",
        "current_date",
        "current_timestamp",
      ]) {
        expect(lower, `${d} 的函数表不该有 ${w}`).not.toContain(w);
      }
    }
  });
  it("函数名保留原大小写：clickhouse 区分大小写，补全插入 arrayjoin 会报 Unknown function", () => {
    const ch = functionsOf("clickhouse");
    for (const w of [
      "arrayJoin",
      "groupArray",
      "groupUniqArray",
      "uniqExact",
      "toDate",
      "multiIf",
    ]) {
      expect(ch).toContain(w);
    }
    expect(ch).not.toContain("arrayjoin");

    expect(ch).toContain("nullIf");
    expect(ch).not.toContain("nullif");
    for (const d of ALL) {
      const lower = functionsOf(d).map((f) => f.toLowerCase());
      expect(new Set(lower).size, `${d} 的函数表有大小写不同的重复项`).toBe(lower.length);
    }
  });
  it("clickhouse 的 camelCase 函数仍按 Builtin 高亮（lang-sql 用小写 token 查表，spec 里存小写）", () => {
    expect(tokens("clickhouse", "select arrayJoin(x)")).toContainEqual(["Builtin", "arrayJoin"]);
  });
  it("hive / spark / impala 的 -- 后不要求空格：--注释 里的撇号不能开一个吞掉后文的字符串", () => {
    const text = "select 1 --注释 it's\nfrom t";
    for (const d of ["hive", "spark", "impala"] as const) {
      const toks = tokens(d, text);
      expect(toks, `${d} 应把 --注释 it's 整行当注释`).toContainEqual([
        "LineComment",
        "--注释 it's",
      ]);
      expect(toks, `${d} 注释之后的 from 应是关键字`).toContainEqual(["Keyword", "from"]);
    }
  });
  it("同一方言返回同一个对象（避免每次补全都重建语言）", () => {
    expect(cmDialect("hive")).toBe(cmDialect("hive"));
  });
});
