import { describe, expect, it } from "vitest";

import {
  directConnection,
  resolveSqlBindings,
  sqlWithTable,
  type SqlCatalogEntry,
} from "./sql-bindings";


const catalog: SqlCatalogEntry[] = [
  {
    name: "fact_apm_valuation",
    origin: "平台数据表",
    binding: { kind: "asset", table_asset_id: "apm_valuation" },
  },
  {
    name: "源数据",
    origin: "本数据集的表",
    binding: { kind: "entry", table_id: "calendar" },
  },
];

const resolve = (sql: string, extra: SqlCatalogEntry[] = []) =>
  resolveSqlBindings(sql, [...catalog, ...extra]);
const VALUATION = [{ alias: "fact_apm_valuation", table_asset_id: "apm_valuation" }];

describe("平台来源：从 SQL 文本解析读了哪些表", () => {
  it("平台数据表绑成有版本的输入，本数据集的表绑成表入口", () => {
    expect(resolve("SELECT * FROM fact_apm_valuation JOIN 源数据 ON true").inputs).toEqual([
      ...VALUATION,
      { alias: "源数据", table_id: "calendar" },
    ]);
  });

  it("没被引用的表不会被绑进来", () => {

    expect(resolve("SELECT 1").inputs).toEqual([]);
  });

  it("带引号的标识符不当成字符串抹掉", () => {
    expect(resolve('SELECT * FROM "fact_apm_valuation"').inputs).toEqual(VALUATION);
  });

  it("注释、字符串字面量里的表名不算", () => {
    expect(resolve("-- 以前用的是 fact_apm_valuation\nSELECT 1").inputs).toEqual([]);
    expect(resolve("/* fact_apm_valuation */ SELECT 1").inputs).toEqual([]);
    expect(resolve("SELECT 'fact_apm_valuation' AS note").inputs).toEqual([]);
  });

  it("字符串里的注释符号不吞掉后面的真实表引用", () => {
    expect(resolve("SELECT '-- note' AS note FROM fact_apm_valuation").inputs).toEqual(VALUATION);
    expect(resolve("SELECT '/* note' AS note FROM fact_apm_valuation").inputs).toEqual(VALUATION);
  });

  it("未闭合的字符串不猜，不误绑里面的 FROM", () => {
    expect(resolve("SELECT 'x FROM fact_apm_valuation").inputs).toEqual([]);
  });

  it("列、别名与表同名时不绑", () => {
    expect(resolve("SELECT fact_apm_valuation AS x FROM 源数据").inputs).toEqual([
      { alias: "源数据", table_id: "calendar" },
    ]);
  });

  it("FROM 出现在 EXTRACT 的函数参数中时不误绑同名表", () => {
    expect(resolve("SELECT EXTRACT(YEAR FROM fact_apm_valuation) FROM 源数据").inputs).toEqual([
      { alias: "源数据", table_id: "calendar" },
    ]);
  });

  it("CTE 自己定义的名字不绑，带列名清单、带引号的中文名也认得出", () => {
    expect(
      resolve("WITH fact_apm_valuation AS (SELECT 1) SELECT * FROM fact_apm_valuation").inputs,
    ).toEqual([]);
    expect(
      resolve("WITH fact_apm_valuation(id) AS (SELECT 1) SELECT * FROM fact_apm_valuation").inputs,
    ).toEqual([]);
    expect(resolve('WITH "源数据" AS (SELECT 1 AS id) SELECT * FROM "源数据"').inputs).toEqual([]);
  });

  it("非递归 CTE 的同名底表仍然绑定，嵌套 CTE 不遮掉外层底表", () => {
    expect(
      resolve(
        "WITH fact_apm_valuation AS (SELECT * FROM fact_apm_valuation) SELECT * FROM fact_apm_valuation",
      ).inputs,
    ).toEqual(VALUATION);
    expect(
      resolve(
        "SELECT * FROM fact_apm_valuation WHERE EXISTS (WITH fact_apm_valuation AS (SELECT 1) SELECT * FROM fact_apm_valuation)",
      ).inputs,
    ).toEqual(VALUATION);
  });

  it("同名撞车时报歧义并列出候选，不猜一个", () => {
    const { ambiguous, inputs } = resolve("SELECT * FROM 源数据", [
      { name: "源数据", origin: "平台数据表", binding: { kind: "asset", table_asset_id: "x" } },
    ]);
    expect(ambiguous).toEqual([{ name: "源数据", origins: ["本数据集的表", "平台数据表"] }]);
    expect(inputs).toEqual([]);
  });

  it("大小写不影响匹配", () => {
    expect(resolve("select * from FACT_APM_VALUATION").inputs).toEqual(VALUATION);
  });

  it("同一段 SQL 解析两次结果一致，只多了空格也一样", () => {
    const sql = "SELECT * FROM 源数据 JOIN fact_apm_valuation ON true";
    expect(resolve(sql)).toEqual(resolve(sql));
    expect(resolve(sql)).toEqual(resolve(sql.replace(/ /g, "  ")));
  });
});

describe("往编辑器里插表名", () => {
  it("空编辑器给一条能跑的起手式", () => {
    expect(sqlWithTable("", "app_user")).toBe("SELECT * FROM app_user");
    expect(sqlWithTable("   \n ", "app_user")).toBe("SELECT * FROM app_user");
  });

  it("已经写了东西就只追加表名，不动人家的查询", () => {
    expect(sqlWithTable("SELECT * FROM a JOIN ", "b")).toBe("SELECT * FROM a JOIN b");
  });
});

describe("directConnection：只读一个数据源时整段交给它执行（和后端 direct_source 同一条规则）", () => {
  const external = (alias: string, connection_id: string) => ({
    alias,
    connection_id,
    sql: `SELECT * FROM ${alias}`,
  });
  it("只有同一个数据源的表：返回那个数据源", () => {
    expect(
      directConnection(
        { inputs: [], externals: [external("a", "dw"), external("b", "dw")] },
        "SELECT * FROM a JOIN b ON true",
      ),
    ).toBe("dw");
  });
  it("注释、字符串和合法双引号不让同源聚合退回全表取数", () => {
    const bindings = {
      inputs: [],
      externals: [{ alias: "orders", connection_id: "dw", sql: "SELECT * FROM sales.orders" }],
    };
    expect(directConnection(bindings, 'SELECT SUM(amount) FROM "sales"."orders"')).toBe("dw");
    expect(directConnection(bindings, 'SELECT SUM(amount) FROM sales.orders -- "note"')).toBe("dw");
    expect(directConnection(bindings, `SELECT 'sales.orders' AS note FROM orders`)).toBeNull();
    expect(directConnection(bindings, "SELECT sales.orders FROM other")).toBeNull();
  });
  it("跨数据源、带平台表或本集合的表、一张表都没读：在平台上执行", () => {
    expect(
      directConnection(
        { inputs: [], externals: [external("a", "dw"), external("b", "pg")] },
        "SELECT * FROM a JOIN b ON true",
      ),
    ).toBeNull();
    expect(
      directConnection(
        {
          inputs: [{ alias: "t", table_id: "x" }],
          externals: [external("a", "dw")],
        },
        "SELECT * FROM a",
      ),
    ).toBeNull();
    expect(directConnection({ inputs: [], externals: [] }, "SELECT 1")).toBeNull();
  });
  it("只有实体一致的简单取数才直连，保留别名和过滤语义", () => {
    const bindings = {
      inputs: [],
      externals: [{ alias: "orders", connection_id: "dw", sql: "SELECT * FROM sales.orders" }],
    };
    expect(directConnection(bindings, "SELECT * FROM orders")).toBeNull();
    expect(directConnection(bindings, "SELECT * FROM sales.orders")).toBe("dw");
    expect(directConnection(bindings, "SELECT orders.amount FROM sales.orders")).toBe("dw");
    expect(directConnection(bindings, "SELECT orders . amount FROM sales.orders")).toBe("dw");
    expect(directConnection(bindings, 'SELECT * FROM "sales"."orders"')).toBe("dw");
    expect(directConnection(bindings, "SELECT * FROM `sales`.`orders`")).toBe("dw");
    expect(directConnection(bindings, 'SELECT * FROM "sales.orders"')).toBeNull();
    expect(
      directConnection(bindings, "SELECT * FROM sales.orders UNION ALL SELECT * FROM orders"),
    ).toBeNull();
    bindings.externals[0].sql += " WHERE included = true";
    expect(directConnection(bindings, "SELECT * FROM sales.orders")).toBeNull();
    bindings.externals[0] = { alias: "Orders", connection_id: "dw", sql: 'SELECT * FROM "Orders"' };
    expect(directConnection(bindings, "SELECT * FROM Orders", "postgresql")).toBeNull();
    bindings.externals[0].sql = "SELECT * FROM Orders";
    expect(directConnection(bindings, 'SELECT * FROM "Orders"', "postgresql")).toBeNull();
    bindings.externals[0] = { alias: "orders", connection_id: "dw", sql: "SELECT * FROM orders" };
    expect(directConnection(bindings, 'SELECT * FROM "orders"')).toBe("dw");
  });
});

describe("平台数据表写成「业务域.表名」（和 SQL 查询一样）", () => {
  const twoDomains: SqlCatalogEntry[] = [
    {
      name: "orders",
      origin: "平台数据表",
      qualifier: "fund",
      binding: { kind: "asset", table_asset_id: "fund_orders" },
    },
    {
      name: "orders",
      origin: "平台数据表",
      qualifier: "energy",
      binding: { kind: "asset", table_asset_id: "energy_orders" },
    },
  ];
  it("业务域点名了是哪一张：不算撞名", () => {
    const { inputs, ambiguous } = resolve("SELECT * FROM energy.orders", twoDomains);
    expect(ambiguous).toEqual([]);
    expect(inputs).toEqual([{ alias: "orders", table_asset_id: "energy_orders" }]);
  });
  it("引号括起来的业务域、表名也认", () => {
    const { inputs } = resolve('SELECT * FROM "fund"."orders"', twoDomains);
    expect(inputs).toEqual([{ alias: "orders", table_asset_id: "fund_orders" }]);
  });
  it("只写裸表名、两个域都有：仍然要人说清楚", () => {
    expect(resolve("SELECT * FROM orders", twoDomains).ambiguous).toHaveLength(1);
  });
  it("CTE 与平台表同名时，带业务域的引用仍然绑定实体表", () => {
    const { inputs, ambiguous } = resolve(
      "WITH orders AS (SELECT * FROM energy.orders) SELECT * FROM orders",
      twoDomains,
    );
    expect(ambiguous).toEqual([]);
    expect(inputs).toEqual([{ alias: "orders", table_asset_id: "energy_orders" }]);
  });
});
