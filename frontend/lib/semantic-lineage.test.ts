import { describe, expect, it } from "vitest";

import type { SemanticModelDraft } from "./contracts.gen";
import { buildLineage, collapsePassthrough, memberColumns, memberFlags } from "./semantic-lineage";
import { cubes, objects } from "./semantic-model";

const draft: SemanticModelDraft = {
  id: "m",
  name: "示例",
  bindings: {},
  layout: {},
  native: {
    cubes: [
      {
        name: "orders",
        joins: [
          {
            name: "customers",
            relationship: "many_to_one",
            sql: '{CUBE}."customer_id" = {customers}."id"',
          },
        ],
        dimensions: [
          { name: "id", sql: '{CUBE}."id"', type: "string", primary_key: true },
          { name: "channel", sql: "{CUBE}.channel", type: "string" },
        ],
        measures: [
          { name: "n", type: "count" },
          { name: "amount_sum", type: "sum", sql: '{CUBE}."amount"' },
          {
            name: "rows_online",
            type: "count",
            public: false,
            filters: [{ sql: "{CUBE}.channel = 'online'" }],
          },
          {
            name: "online_share",
            title: "线上占比",
            type: "number",
            sql: "{rows_online} / {CUBE.n}",
          },
          { name: "top", type: "number", sql: "(select max(amount) from x)" },
          { name: "cross", type: "number", sql: "{customers.c} * 2" },
          { name: "loop", type: "number", sql: "{loop} + 1" },
        ],
      },
      {
        name: "customers",
        dimensions: [
          { name: "id", sql: '{CUBE}."id"', type: "string", primary_key: true },
          { name: "region", sql: '{CUBE}."region"', type: "string" },
        ],
        measures: [{ name: "c", type: "count_distinct", sql: '{CUBE}."id"' }],
      },
    ],
    views: [
      {
        name: "sales",
        cubes: [
          { join_path: "orders", includes: ["online_share", "n"] },
          { join_path: "orders.customers", prefix: true, includes: ["region"] },
        ],
      },
    ],
  },
};
const m = (name: string) => objects(cubes(draft)[0].measures).find((x) => x.name === name)!;

describe("成员用到哪些列", () => {
  it("直接取列", () => {
    expect(memberColumns(draft, "orders", "amount_sum")).toEqual([
      { cube: "orders", columns: ["amount"] },
    ]);
  });

  it("顺着引用链找到筛选条件里的列，没有列的计数不算", () => {
    expect(memberColumns(draft, "orders", "online_share")).toEqual([
      { cube: "orders", columns: ["channel"] },
    ]);
  });

  it("引用别的表的成员，落到那张表的列上", () => {
    expect(memberColumns(draft, "orders", "cross")).toEqual([
      { cube: "customers", columns: ["id"] },
    ]);
  });

  it("自己引用自己不会死循环", () => {
    expect(memberColumns(draft, "orders", "loop")).toEqual([]);
  });
});

describe("成员上的逻辑标记", () => {
  it("按模型定义分类", () => {
    expect(memberFlags(m("amount_sum"), "measures")).toEqual(["aggregate"]);
    expect(memberFlags(m("rows_online"), "measures")).toEqual(["aggregate", "filter"]);
    expect(memberFlags(m("online_share"), "measures")).toEqual(["compute"]);
    expect(memberFlags(m("top"), "measures")).toEqual(["compute", "advanced"]);
    expect(
      memberFlags({ name: "r", sql: '{CUBE}."region"', type: "string" }, "dimensions"),
    ).toEqual([]);
  });
});

describe("试查询图谱", () => {
  const lineage = buildLineage(draft, "sales", ["online_share", "customers_region"], (cube) =>
    cube === "orders" ? "订单表" : "客户表",
  );
  const ids = lineage.nodes.map((node) => node.id);
  const edge = (source: string, target: string) =>
    lineage.edges.find((e) => e.source === source && e.target === target);

  it("从源表画到结果列，不公开的中间度量也画出来", () => {
    expect(ids).toEqual(
      expect.arrayContaining([
        "source:orders",
        "cube:orders",
        "col:orders.channel",
        "member:orders.rows_online",
        "member:orders.n",
        "member:orders.online_share",
        "result:online_share",
        "result:customers_region",
      ]),
    );
    expect(edge("member:orders.rows_online", "member:orders.online_share")).toBeTruthy();
    expect(edge("col:orders.channel", "member:orders.rows_online")).toBeTruthy();
    expect(lineage.nodes.find((n) => n.id === "member:orders.rows_online")?.filters).toEqual([
      "channel = 'online'",
    ]);
  });

  it("视图的关联路径画成表之间的边", () => {
    expect(edge("cube:orders", "cube:customers")?.label).toMatch(/N:1/);
  });

  it("按类计数：筛选、计算、聚合", () => {
    expect(lineage.counts).toEqual({ filter: 1, compute: 1, aggregate: 2, advanced: 0 });
  });

  it("引用越深的成员越靠右，结果列在最右", () => {
    const depth = (id: string) => lineage.nodes.find((n) => n.id === id)!.depth;
    expect(depth("member:orders.online_share")).toBeGreaterThan(depth("member:orders.rows_online"));
    expect(depth("result:online_share")).toBeGreaterThan(depth("member:orders.online_share"));
    expect(depth("result:customers_region")).toBe(depth("result:online_share"));
  });

  it("只看有逻辑的步骤：列和只是传递的成员折叠掉，边接到下一个保留的节点", () => {
    const collapsed = collapsePassthrough(lineage);
    const kept = collapsed.nodes.map((n) => n.id);
    expect(kept.some((id) => id.startsWith("col:"))).toBe(false);
    expect(kept).not.toContain("member:customers.region");
    expect(
      collapsed.edges.some(
        (e) => e.source === "cube:customers" && e.target === "result:customers_region",
      ),
    ).toBe(true);
    expect(
      collapsed.edges.some(
        (e) => e.source === "cube:orders" && e.target === "member:orders.rows_online",
      ),
    ).toBe(true);
  });
});
