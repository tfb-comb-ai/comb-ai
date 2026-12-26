import { describe, expect, it } from "vitest";

import { mapBindingsBack, replaceItem } from "./copy-replace";


const copy = {
  id: "finance_copy",
  name: "财务（副本）",
  bindings: {
    orders: { collection_id: "sales_copy", table_id: "orders" },
    rates: { collection_id: "fx__0a1b2c3d", table_id: "rates" },
    other: { collection_id: "other_copy__0a1b2c3d", table_id: "x" },
    days: { asset: "calendar" },
  },
};

describe("mapBindingsBack", () => {
  it("同一次复制出来的副本数据集换回原本的编码（不拼副本的实例后缀）；别的绑定不动", () => {
    const out = mapBindingsBack(copy, { sales_copy: "sales", other_copy: "other" }) as typeof copy;
    expect(out.bindings.orders.collection_id).toBe("sales");
    expect(out.bindings.other.collection_id).toBe("other");
    expect(out.bindings.rates.collection_id).toBe("fx__0a1b2c3d");
    expect(out.bindings.days).toEqual({ asset: "calendar" });
    expect(out.bindings.orders.table_id).toBe("orders");
  });
  it("没有要映射的：原样返回", () => {
    expect(mapBindingsBack(copy, {})).toBe(copy);
  });
});

describe("replaceItem", () => {
  it("编码、名字换回原本的（原本有名字用原本的，否则去掉“（副本）”），基线是原本的文件", () => {
    const item = replaceItem("model", "finance", copy, "财务", { "finance/model.yaml": "1" });
    expect(item).toMatchObject({
      kind: "model",
      code: "finance",
      op: "save",
      base: { "finance/model.yaml": "1" },
    });
    expect(item.definition).toMatchObject({ id: "finance", name: "财务" });
    expect(replaceItem("model", "finance", copy, undefined, {}).definition).toMatchObject({
      name: "财务",
    });
  });
});
