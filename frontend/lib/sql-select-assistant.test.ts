import { describe, expect, it } from "vitest";

import { assistantProblem, selectSql } from "./sql-select-assistant";

describe("SQL 生成助手", () => {
  it("改名的列写 AS，没改的原样写", () => {
    expect(
      selectSql({ table: "orders" }, [
        { name: "order_id", as: "order_id" },
        { name: "amount", as: "revenue" },
      ]),
    ).toBe("SELECT\n  order_id,\n  amount AS revenue\nFROM orders");
  });

  it("中文表名、保留字和大写列名加引号；引号里的引号成对写", () => {
    expect(
      selectSql({ table: "销售明细" }, [
        { name: "Order", as: "订单" },
        { name: 'a"b', as: "b" },
      ]),
    ).toBe('SELECT\n  "Order" AS "订单",\n  "a""b" AS b\nFROM "销售明细"');
  });

  it("平台数据表带业务域，才能和同名的别的表区分开", () => {
    expect(
      selectSql({ database: "valuation", table: "fx_rates" }, [{ name: "rate", as: "rate" }]),
    ).toBe("SELECT\n  rate\nFROM valuation.fx_rates");
  });

  it("新名字为空、输出列重名、一列没选都不能生成", () => {
    expect(assistantProblem([])).toBe("empty");
    expect(assistantProblem([{ name: "a", as: " " }])).toBe("blank");
    expect(
      assistantProblem([
        { name: "a", as: "x" },
        { name: "b", as: "X" },
      ]),
    ).toBe("duplicate");
    expect(assistantProblem([{ name: "a", as: "x" }])).toBeNull();
  });
});
