import { describe, expect, it } from "vitest";

import type { NativeQueryRequest, SemanticModelLineageSource } from "@/lib/contracts.gen";
import { describeRequest } from "./card-queries";
import { sourcesOf } from "./card-sources";

const lineage = {
  name: "示例",
  bindings: {},
  sources: { orders: "销售库 / 订单明细", customers: "主数据 / 客户表" },
  native: {
    cubes: [
      {
        name: "orders",
        title: "订单",
        joins: [
          {
            name: "customers",
            relationship: "many_to_one",
            sql: '{CUBE}."customer_id" = {customers}."id"',
          },
        ],
        dimensions: [{ name: "id", sql: '{CUBE}."id"', type: "string", primary_key: true }],
        measures: [{ name: "n", type: "count" }],
      },
      {
        name: "customers",
        title: "客户",
        dimensions: [
          { name: "id", sql: '{CUBE}."id"', type: "string", primary_key: true },
          { name: "region", sql: '{CUBE}."region"', type: "string" },
        ],
        measures: [],
      },
    ],
    views: [
      {
        name: "sales",
        cubes: [
          { join_path: "orders", includes: ["n"] },
          { join_path: "orders.customers", prefix: true, includes: ["region"] },
        ],
      },
    ],
  },
} as unknown as SemanticModelLineageSource;

const request = (query: Record<string, unknown>) =>
  ({ model_id: "m1", view: "sales", query }) as NativeQueryRequest;
const rows = (query: Record<string, unknown>) => {
  const r = request(query);
  return sourcesOf(lineage, r, describeRequest(r));
};

describe("sourcesOf：这次查询用到的表和它们的数据来源", () => {
  it("只列查询里的成员落到的表：只取订单的度量，就不出现客户表", () => {
    expect(rows({ measures: ["sales.n"] })).toEqual([
      { source: "销售库 / 订单明细", table: "订单" },
    ]);
  });
  it("维度来自另一张表（视图里带前缀）：两张表都列；筛选和排序用到的成员也算", () => {
    expect(rows({ measures: ["sales.n"], dimensions: ["sales.customers_region"] })).toEqual([
      { source: "销售库 / 订单明细", table: "订单" },
      { source: "主数据 / 客户表", table: "客户" },
    ]);
    expect(
      rows({
        measures: ["sales.n"],
        filters: [{ member: "sales.customers_region", operator: "equals", values: ["华东"] }],
      }).map((r) => r.table),
    ).toEqual(["订单", "客户"]);
  });
  it("查询里的成员在模型里都找不到（页面写错了）：什么都不列，不抛错", () => {
    expect(rows({ measures: ["sales.nope"] })).toEqual([]);
  });
});
