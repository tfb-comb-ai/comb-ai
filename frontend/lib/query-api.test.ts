import { describe, expect, it } from "vitest";

import type { NativeQueryRequest } from "./contracts.gen";
import { publicRequest, toPgSql } from "./query-api";

const request = (query: NativeQueryRequest["query"]): NativeQueryRequest => ({
  model_id: "m1",
  view: "sales",
  release_id: "r1",
  snapshot_set_id: "s1",
  cursor: "c1",
  query,
});

describe("同一个查询的几种调用方式（像 Cube Playground：结果、生成的 SQL、SQL API、REST API）", () => {
  it("REST API 的请求体去掉平台内部翻页、钉版本用的字段，复制就能跑", () => {
    expect(publicRequest(request({ measures: ["sales.amount"], limit: 100 }))).toEqual({
      model_id: "m1",
      view: "sales",
      query: { measures: ["sales.amount"], limit: 100 },
    });
  });

  it("PG 端口：维度分组、度量包 MEASURE、筛选进 WHERE / HAVING、时间粒度用 DATE_TRUNC", () => {
    const sql = toPgSql(
      request({
        dimensions: ["sales.region"],
        measures: ["sales.amount"],
        timeDimensions: [
          {
            dimension: "sales.order_date",
            granularity: "month",
            dateRange: ["2026-01-01", "2026-03-31"],
          },
        ],
        filters: [
          { member: "sales.region", operator: "equals", values: ["华东", "O'Neil"] },
          { member: "sales.amount", operator: "gt", values: ["100"] },
          { member: "sales.channel", operator: "set" },
        ],
        order: [["sales.amount", "desc"]],
        limit: 50,
      }),
    );
    expect(sql).toBe(
      [
        "SELECT region, DATE_TRUNC('month', order_date), MEASURE(amount)",
        "FROM sales",
        "WHERE region IN ('华东', 'O''Neil') AND channel IS NOT NULL" +
          " AND order_date >= '2026-01-01' AND order_date <= '2026-03-31'",
        "GROUP BY 1, 2",
        "HAVING MEASURE(amount) > 100",
        "ORDER BY 3 DESC",
        "LIMIT 50;",
      ].join("\n"),
    );
  });

  it("名字不全是小写的加双引号；表达不了的（叠加计算、后处理）不硬凑", () => {
    expect(toPgSql(request({ measures: ["sales.NOI_ytd"] }))).toBe(
      'SELECT MEASURE("NOI_ytd")\nFROM sales;',
    );
    expect(
      toPgSql({ ...request({ measures: ["sales.amount"] }), overlay: { dimensions: [] } } as never),
    ).toBeNull();

    expect(
      toPgSql({
        ...request({ measures: ["sales.amount"] }),
        join: { table: "t", on: [{ member: "sales.store", column: "store" }] },
      } as never),
    ).toBeNull();
  });
});
