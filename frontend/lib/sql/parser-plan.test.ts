import { afterEach, describe, expect, it, vi } from "vitest";
import { parserFor, planFromParser, planWithParser, toCaret } from "./parser-plan";

const at = (text: string): [string, number] => [text.replace("|", ""), text.indexOf("|")];

describe("parserFor", () => {
  it("有解析器的方言", () => {
    expect(parserFor("hive")).toBe("hive");
    expect(parserFor("spark")).toBe("spark");
    expect(parserFor("impala")).toBe("impala");
    expect(parserFor("mysql")).toBe("mysql");
    expect(parserFor("postgresql")).toBe("postgresql");
    expect(parserFor("duckdb")).toBe("postgresql");
  });
  it("没有解析器的方言退回规则层", () => {
    for (const d of ["clickhouse", "oracle", "sqlserver"] as const) expect(parserFor(d)).toBeNull();
  });
});

describe("toCaret：偏移量 → 行列（从 1 开始）", () => {
  it("单行、多行", () => {
    expect(toCaret("SELECT 1", 7)).toEqual({ lineNumber: 1, column: 8 });
    expect(toCaret("SELECT 1\nFROM t", 14)).toEqual({ lineNumber: 2, column: 6 });
  });
});

describe("planFromParser：解析器的结论 → 补全计划", () => {
  it("表位置、没写限定：库 + 默认库的表", () => {
    const [sql, offset] = at("SELECT * FROM |");
    expect(
      planFromParser(sql, offset, { types: ["table", "view"], hasKeywords: true, tables: [] }),
    ).toEqual({
      suggest: [{ type: "database" }, { type: "table", database: null }, { type: "keyword" }],
      prefix: "",
      inQuote: "",
    });
  });
  it("表位置、写了库.：只补这个库的表，不再给关键字", () => {
    const [sql, offset] = at("SELECT * FROM sales.|");
    expect(
      planFromParser(sql, offset, { types: ["view", "table"], hasKeywords: true, tables: [] })
        ?.suggest,
    ).toEqual([{ type: "table", database: "sales" }]);
  });
  it("别名. 解析成实体里的表", () => {
    const [sql, offset] = at("SELECT o.| FROM sales.orders o");
    expect(
      planFromParser(sql, offset, {
        types: ["function", "column"],
        hasKeywords: true,
        tables: [{ database: "sales", table: "orders", alias: "o" }],
      })?.suggest,
    ).toEqual([{ type: "column", refs: [{ database: "sales", table: "orders" }] }]);
  });
  it("没写限定的列位置：语句里所有表的列 + 函数 + 关键字", () => {
    const [sql, offset] = at("SELECT | FROM sales.orders o");
    expect(
      planFromParser(sql, offset, {
        types: ["column", "function"],
        hasKeywords: true,
        tables: [{ database: "sales", table: "orders", alias: "o" }],
      })?.suggest,
    ).toEqual([
      { type: "column", refs: [{ database: "sales", table: "orders" }] },
      { type: "function" },
      { type: "keyword" },
    ]);
  });
  it("解析器没给表（tables 为 null）：列的来源退回规则层从语句里扫出来的表", () => {
    const [sql, offset] = at("SELECT * FROM sales.orders o WHERE o.id = 1 AND |");
    expect(
      planFromParser(sql, offset, {
        types: ["column", "function"],
        hasKeywords: false,
        tables: null,
      })?.suggest,
    ).toEqual([
      { type: "column", refs: [{ database: "sales", table: "orders" }] },
      { type: "function" },
    ]);
  });
  it("解析器给的表是空数组（语句没写完时实体取不全）：同样退回规则层，不能给出 refs 为空的列建议", () => {
    const [sql, offset] = at("SELECT * FROM sales.orders o WHERE o.id = 1 AND |");
    expect(
      planFromParser(sql, offset, { types: ["column", "function"], hasKeywords: false, tables: [] })
        ?.suggest,
    ).toEqual([
      { type: "column", refs: [{ database: "sales", table: "orders" }] },
      { type: "function" },
    ]);
  });
  it("database 类型（USE / SHOW TABLES IN）", () => {
    const [sql, offset] = at("USE |");
    expect(
      planFromParser(sql, offset, { types: ["database"], hasKeywords: false, tables: [] })?.suggest,
    ).toEqual([{ type: "database" }]);
  });
  it("解析器没给建议：返回 null，由调用方退回规则层", () => {
    const [sql, offset] = at("SELECT |");
    expect(planFromParser(sql, offset, { types: [], hasKeywords: false, tables: [] })).toBeNull();
  });
  it("注释里不给建议", () => {
    const [sql, offset] = at("SELECT 1 -- FROM |");
    expect(
      planFromParser(sql, offset, { types: ["table"], hasKeywords: true, tables: [] })?.suggest,
    ).toEqual([]);
  });
});


describe("planWithParser：真实解析器", { timeout: 60_000 }, () => {
  it("Hive：库.后补表", async () => {
    const [sql, offset] = at("SELECT * FROM sales.|");
    const plan = await planWithParser("hive", sql, offset);
    expect(plan?.suggest).toContainEqual({ type: "table", database: "sales" });
  });
  it("Hive：别名.后补那张表的列，别名从语句里解出来", async () => {
    const [sql, offset] = at("SELECT o.| FROM sales.orders o");
    const plan = await planWithParser("hive", sql, offset);
    expect(plan?.suggest).toContainEqual({
      type: "column",
      refs: [{ database: "sales", table: "orders" }],
    });
  });
  it("MySQL：FROM 后补库和表", async () => {
    const [sql, offset] = at("SELECT * FROM |");
    const plan = await planWithParser("mysql", sql, offset);
    expect(plan?.suggest).toContainEqual({ type: "database" });
    expect(plan?.suggest).toContainEqual({ type: "table", database: null });
  });
  it("PostgreSQL：SELECT 后补列和函数", async () => {
    const [sql, offset] = at("SELECT | FROM t");
    const plan = await planWithParser("postgresql", sql, offset);
    expect(plan?.suggest.map((s) => s.type)).toEqual(
      expect.arrayContaining(["column", "function"]),
    );
  });
  it("光标之前就有语法错误：返回 null 或空建议，不抛错", async () => {
    const [sql, offset] = at("SELECT o.id, FROM sales.orders o WHERE o.|");
    const plan = await planWithParser("mysql", sql, offset);
    expect(plan === null || Array.isArray(plan.suggest)).toBe(true);
  });
  it("MySQL：WHERE 里写到一半，解析器取不到表实体，列补全仍用语句里扫出来的表", async () => {
    const [sql, offset] = at("SELECT * FROM sales.orders o WHERE o.id = 1 AND |");
    const plan = await planWithParser("mysql", sql, offset);
    expect(plan?.suggest).toContainEqual({
      type: "column",
      refs: [{ database: "sales", table: "orders" }],
    });
  });
  it("没有解析器的方言直接返回 null", async () => {
    expect(await planWithParser("oracle", "SELECT 1", 7)).toBeNull();
  });
  it("方言字符串里的光标不等待解析器、不回退出函数补全", async () => {
    const [sql, offset] = at(String.raw`SELECT "a\" FROM | bogus" FROM orders`);
    expect((await planWithParser("impala", sql, offset))?.suggest).toEqual([]);
  });
});

describe("planWithParser：解析器加载失败不会被缓存", () => {
  afterEach(() => {
    vi.doUnmock("dt-sql-parser/dist/parser/hive");
    vi.resetModules();
  });

  it("第一次动态 import 失败（网络抖动 / 发版换了分块），第二次重新加载并成功", async () => {
    let loads = 0;
    vi.resetModules();

    vi.doMock("dt-sql-parser/dist/parser/hive", () => {
      loads += 1;
      if (loads === 1) throw new Error("Failed to fetch dynamically imported module");
      return {
        HiveSQL: class {
          getSuggestionAtCaretPosition() {
            return { syntax: [{ syntaxContextType: "table" }], keywords: [] };
          }
          getAllEntities() {
            return [];
          }
        },
      };
    });
    const fresh = await import("./parser-plan");
    const [sql, offset] = at("SELECT * FROM |");

    expect(await fresh.planWithParser("hive", sql, offset)).toBeNull();
    const second = await fresh.planWithParser("hive", sql, offset);
    expect(second?.suggest).toContainEqual({ type: "table", database: null });
    expect(loads).toBe(2);
  });
});

describe("planWithParser：输入长度上限", () => {
  afterEach(() => {
    vi.doUnmock("dt-sql-parser/dist/parser/hive");
    vi.resetModules();
  });



  async function withCountingParser() {
    let loads = 0;
    let parses = 0;
    vi.resetModules();
    vi.doMock("dt-sql-parser/dist/parser/hive", () => {
      loads += 1;
      return {
        HiveSQL: class {
          getSuggestionAtCaretPosition() {
            parses += 1;
            return { syntax: [{ syntaxContextType: "table" }], keywords: [] };
          }
          getAllEntities() {
            return [];
          }
        },
      };
    });
    const fresh = await import("./parser-plan");
    return { fresh, counts: () => ({ loads, parses }) };
  }
  const padded = (length: number) => "SELECT * FROM ".padEnd(length, " ");

  it("超过上限的文本直接返回 null（退回规则层），连解析器都不加载", async () => {
    const { fresh, counts } = await withCountingParser();
    expect(fresh.PARSER_MAX_CHARS).toBe(20_000);
    expect(await fresh.planWithParser("hive", padded(fresh.PARSER_MAX_CHARS + 1), 14)).toBeNull();
    expect(counts()).toEqual({ loads: 0, parses: 0 });
  });

  it("恰好在上限上仍然走解析器：上限是「超过」才挡", async () => {
    const { fresh, counts } = await withCountingParser();
    const plan = await fresh.planWithParser("hive", padded(fresh.PARSER_MAX_CHARS), 14);
    expect(plan?.suggest).toContainEqual({ type: "table", database: null });
    expect(counts()).toEqual({ loads: 1, parses: 1 });
  });
});
