import { describe, expect, it } from "vitest";
import { analyzeRules, collectTables, statementTokens, tokenize } from "./context";
import { cmDialect } from "./dialects";
import { lexicalOptions } from "./source";


function at(text: string): [string, number] {
  const offset = text.indexOf("|");
  return [text.replace("|", ""), offset];
}
const plan = (text: string, options = {}) => analyzeRules(...at(text), options);

describe("表位置：FROM / JOIN 之后", () => {
  it("FROM 后什么都没写：库和默认库的表", () => {
    expect(plan("SELECT * FROM |")).toEqual({
      suggest: [{ type: "database" }, { type: "table", database: null }],
      prefix: "",
      inQuote: "",
    });
  });
  it("正在输入的词算前缀", () => {
    expect(plan("SELECT * FROM sal|").prefix).toBe("sal");
  });
  it("库名加点：只补这个库里的表", () => {
    expect(plan("SELECT * FROM sales.|")).toEqual({
      suggest: [{ type: "table", database: "sales" }],
      prefix: "",
      inQuote: "",
    });
    expect(plan("SELECT * FROM sales.ord|").prefix).toBe("ord");
  });
  it("逗号和 JOIN 之后还是表位置", () => {
    expect(plan("SELECT * FROM a, |").suggest[1]).toEqual({ type: "table", database: null });
    expect(plan("SELECT * FROM a JOIN |").suggest[0]).toEqual({ type: "database" });
  });
  it("表名已经写完（后面该是别名 / 关键字）：只给关键字", () => {
    expect(plan("SELECT * FROM orders |").suggest).toEqual([{ type: "keyword" }]);
  });
});

describe("列位置", () => {
  it("SELECT 之后：当前语句里 FROM 的表的列 + 函数 + 关键字", () => {
    const p = plan("SELECT | FROM sales.orders o JOIN dim.cust c ON o.cid = c.id");
    expect(p.suggest).toEqual([
      {
        type: "column",
        refs: [
          { database: "sales", table: "orders" },
          { database: "dim", table: "cust" },
        ],
      },
      { type: "function" },
      { type: "keyword" },
    ]);
  });
  it("别名加点：只补那张表的列", () => {
    expect(plan("SELECT o.| FROM sales.orders o").suggest).toEqual([
      { type: "column", refs: [{ database: "sales", table: "orders" }] },
    ]);
  });
  it("不带库的表名当限定词也行", () => {
    expect(plan("SELECT orders.| FROM orders").suggest).toEqual([
      { type: "column", refs: [{ database: null, table: "orders" }] },
    ]);
  });
  it("库.表. 之后：补这张表的列", () => {
    expect(plan("SELECT sales.orders.| FROM sales.orders").suggest).toEqual([
      { type: "column", refs: [{ database: "sales", table: "orders" }] },
    ]);
  });
  it("WHERE / ON / GROUP BY / ORDER BY 之后都是列位置", () => {
    for (const clause of ["WHERE", "GROUP BY", "ORDER BY", "HAVING"]) {
      expect(plan(`SELECT 1 FROM t ${clause} |`).suggest[0]).toMatchObject({ type: "column" });
    }
  });
  it("括号里的子查询：FROM 在括号里时按子查询的上下文", () => {
    expect(plan("SELECT * FROM (SELECT * FROM |").suggest[0]).toEqual({ type: "database" });
  });
  it("AS 别名、逗号分隔的 FROM 列表都能解析", () => {
    expect(collectTables(statementTokens(tokenize("SELECT 1 FROM a x, sales.b AS y"), 0))).toEqual([
      { database: null, table: "a", alias: "x" },
      { database: "sales", table: "b", alias: "y" },
    ]);
  });
  it("没有 FROM 的表时列建议为空，函数和关键字照给", () => {
    expect(plan("SELECT |").suggest[0]).toEqual({ type: "column", refs: [] });
  });
});

describe("不该弹出建议的地方", () => {
  it("Doris 的块注释可嵌套，内部 FROM 不产生补全", () => {
    expect(
      plan("SELECT 1 /* outer /* inner */ FROM | app_user */", lexicalOptions("doris")).suggest,
    ).toEqual([]);
  });
  it("Impala 的单双引号字符串和反斜杠转义都遮住内部 FROM", () => {
    const options = cmDialect("impala").spec;
    expect(plan(String.raw`SELECT 'it\'s FROM | app_user' FROM orders`, options).suggest).toEqual(
      [],
    );
    expect(plan(String.raw`SELECT "a\" FROM | app_user" FROM orders`, options).suggest).toEqual([]);
    expect(
      tokenize('SELECT "FROM app_user" FROM orders', options).filter(
        (token) => token.type === "string",
      ),
    ).toHaveLength(1);
  });
  it("MySQL 的 -- 需要空白，# 是行注释；Impala 的 -- 不要求空白", () => {
    expect(
      tokenize("SELECT 1--2 FROM orders", cmDialect("mysql").spec).some(
        (token) => token.type === "comment",
      ),
    ).toBe(false);
    expect(plan("SELECT 1 # FROM | app_user", cmDialect("mysql").spec).suggest).toEqual([]);
    expect(plan("SELECT 1 --\t FROM | app_user", cmDialect("mysql").spec).suggest).toEqual([]);
    expect(plan("SELECT 1 --FROM | app_user", cmDialect("impala").spec).suggest).toEqual([]);
  });
  it("PostgreSQL 的双引号是标识符，E 字符串和 dollar 字符串不漏出表名", () => {
    expect(
      tokenize('SELECT "app_user" FROM orders').filter((token) => token.type === "quoted"),
    ).toHaveLength(1);
    expect(
      plan(String.raw`SELECT E'it\'s FROM | app_user' FROM orders`, { escapedStringPrefixes: true })
        .suggest,
    ).toEqual([]);
    expect(
      plan("SELECT $tag$ FROM | app_user $tag$ FROM orders", { dollarQuotedStrings: true }).suggest,
    ).toEqual([]);
  });
  it("注释里", () => {
    expect(plan("SELECT 1 -- FROM |").suggest).toEqual([]);
    expect(plan("SELECT /* FROM | */ 1").suggest).toEqual([]);
  });
  it("字符串里", () => {
    expect(plan("SELECT * FROM t WHERE a = 'FROM |'").suggest).toEqual([]);
  });
  it("注释已经结束后正常补全", () => {
    expect(plan("SELECT 1 -- x\nFROM |").suggest[0]).toEqual({ type: "database" });
  });
});

describe("多语句：只看光标所在的那一条", () => {
  it("第二条语句看不到第一条的表", () => {
    const p = plan("SELECT * FROM first_table f; SELECT | FROM second_table");
    expect(p.suggest[0]).toEqual({
      type: "column",
      refs: [{ database: null, table: "second_table" }],
    });
  });
  it("分号在字符串里不算语句边界", () => {
    const p = plan("SELECT ';' AS s, | FROM only_table");
    expect(p.suggest[0]).toEqual({
      type: "column",
      refs: [{ database: null, table: "only_table" }],
    });
  });
});

describe("引号标识符", () => {
  it("反引号 / 双引号里的限定词和前缀", () => {
    expect(plan("SELECT * FROM `sales`.|").suggest).toEqual([{ type: "table", database: "sales" }]);
    const p = plan("SELECT * FROM `sa|");
    expect(p).toMatchObject({ prefix: "sa", inQuote: "`" });
    expect(p.suggest[0]).toEqual({ type: "database" });
  });
  it("方括号只在 sqlserver 里是引号", () => {
    expect(plan("SELECT * FROM [dbo].|", { brackets: true }).suggest).toEqual([
      { type: "table", database: "dbo" },
    ]);
  });
  it("引号没闭合也不崩", () => {
    expect(() => plan('SELECT "abc| FROM')).not.toThrow();
  });
});

describe("没写完的语句不崩", () => {
  it("空文本、只有光标、只有标点", () => {
    for (const text of ["|", "(|", "SELECT , , |", ".|", "FROM FROM |"]) {
      expect(() => plan(text)).not.toThrow();
    }
    expect(plan("|").suggest).toEqual([{ type: "keyword" }]);
  });
});
