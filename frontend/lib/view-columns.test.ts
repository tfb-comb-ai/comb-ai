import { describe, expect, it } from "vitest";

import type { SemanticModelDraft } from "./contracts.gen";
import type { NativeObject } from "./semantic-model";
import { columnRows, cubeLabel, displayName, groupByKind, sortByName } from "./view-columns";

const draft = (cubes: NativeObject[], views: NativeObject[]): SemanticModelDraft => ({
  id: "m",
  name: "m",
  native: { cubes, views },
  bindings: {},
  layout: {},
});

describe("显示名与排序：方便用户快速找列", () => {
  it("显示名优先取标题，没有标题才用技术名", () => {
    expect(displayName({ name: "net_revenue", title: "净销售收入" })).toBe("净销售收入");
    expect(displayName({ name: "net_revenue", title: "" })).toBe("net_revenue");
    expect(displayName({ name: "net_revenue" })).toBe("net_revenue");
  });

  it("按显示名排序：中文按拼音，英文不分大小写，同名再比技术名", () => {
    const sorted = sortByName([
      { name: "c", title: "苹果" },
      { name: "a", title: "安徽" },
      { name: "b", title: "北京" },
      { name: "Zeta" },
      { name: "alpha" },
      { name: "x2", title: "同名" },
      { name: "x1", title: "同名" },
    ]);
    const names = sorted.map((m) => displayName(m));
    expect(names.indexOf("安徽")).toBeLessThan(names.indexOf("北京"));
    expect(names.indexOf("北京")).toBeLessThan(names.indexOf("苹果"));
    expect(names.indexOf("alpha")).toBeLessThan(names.indexOf("Zeta"));
    expect(sorted.filter((m) => m.title === "同名").map((m) => m.name)).toEqual(["x1", "x2"]);
  });

  it("不改入参", () => {
    const input = [{ name: "b" }, { name: "a" }];
    sortByName(input);
    expect(input.map((m) => m.name)).toEqual(["b", "a"]);
  });
});

describe("按维度 / 度量 / 筛选分组", () => {
  it("固定顺序：维度、度量、筛选；组内按显示名；空组不出现", () => {
    const groups = groupByKind([
      { name: "m2", title: "利润", kind: "measure" as const },
      { name: "d2", title: "区域", kind: "dimension" as const },
      { name: "m1", title: "收入", kind: "measure" as const },
      { name: "d1", title: "城市", kind: "dimension" as const },
    ]);
    expect(groups.map((g) => g.kind)).toEqual(["dimension", "measure"]);
    expect(groups[0].items.map((m) => m.name)).toEqual(["d1", "d2"]);
    expect(groups[1].items.map((m) => m.name)).toEqual(["m2", "m1"]);
  });

  it("不认识类型的成员（表上已不存在）单独放最后，不丢", () => {
    const groups = groupByKind([{ name: "gone" }, { name: "d", kind: "dimension" as const }]);
    expect(groups.map((g) => g.kind)).toEqual(["dimension", "missing"]);
  });
});

describe("视图里已选的列（右侧栏）", () => {
  const orders = {
    name: "orders",
    title: "订单",
    dimensions: [
      { name: "region", title: "区域", sql: "x", type: "string" },
      { name: "city", title: "城市", sql: "x", type: "string" },
    ],
    measures: [{ name: "revenue", title: "收入", type: "sum", sql: "x" }],
    joins: [{ name: "customers", relationship: "many_to_one", sql: "x" }],
  };
  const customers = {
    name: "customers",
    title: "客户",
    dimensions: [{ name: "level", title: "客户等级", sql: "x", type: "string" }],
    joins: [],
  };
  const view = {
    name: "v",
    cubes: [
      { join_path: "orders", includes: ["revenue", "region", { name: "city", alias: "town" }] },
      { join_path: "orders.customers", prefix: true, includes: ["level"] },
    ],
  };

  it("维度在前度量在后，各自按显示名排；带上表的显示名和对外的名字", () => {
    const rows = columnRows(draft([orders, customers], [view]), view);
    expect(rows.map((r) => [r.kind, r.member])).toEqual([
      ["dimension", "city"],
      ["dimension", "level"],
      ["dimension", "region"],
      ["measure", "revenue"],
    ]);
    const city = rows[0];
    expect(city).toMatchObject({
      exposed: "town",
      alias: "town",
      cubeTitle: "订单",
      title: "城市",
    });
    const level = rows[1];
    expect(level).toMatchObject({
      exposed: "customers_level",
      cubeTitle: "客户",
      joinPath: "orders.customers",
    });
    expect(rows.every((r) => r.key === `${r.joinPath}|${r.member}`)).toBe(true);
  });

  it("表的显示名没有时用表名；全是中文标题时不出现随机串", () => {
    expect(cubeLabel({ name: "t_99b9b9abadbc4688a00c0873bcf9af56", title: "日历表" })).toBe(
      "日历表",
    );
    expect(cubeLabel({ name: "orders" })).toBe("orders");
  });
});
