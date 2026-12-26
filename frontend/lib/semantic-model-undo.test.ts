import { describe, expect, it } from "vitest";

import type { SemanticModelDraft } from "./contracts.gen";
import { cubes, objects } from "./semantic-model";
import { copyModelItem, describeModelChange, pasteModelItem } from "./semantic-model-undo";

const draft = (): SemanticModelDraft =>
  ({
    id: "m",
    name: "模型",
    native: {
      cubes: [
        {
          name: "orders",
          sql_table: "orders",
          dimensions: [{ name: "id", sql: "id", type: "number", primary_key: true }],
          measures: [{ name: "amount", sql: "amount", type: "sum" }],
          joins: [{ name: "customers", sql: "1 = 1", relationship: "many_to_one" }],
        },
        { name: "customers", sql_table: "customers", dimensions: [], measures: [] },
      ],
      views: [{ name: "sales", cubes: [{ join_path: "orders", includes: "*" }] }],
    },
    bindings: {
      orders: { collection_id: "col_a", table_id: "t1" },
      customers: { collection_id: "col_a", table_id: "t2" },
    },
    layout: { orders: { x: 10, y: 20, role: "" } },
    collections: ["col_a"],
  }) as unknown as SemanticModelDraft;

describe("动作列表里写清楚这一步改了什么", () => {
  it("加了度量：写出表和度量名", () => {
    const before = draft();
    const after = structuredClone(before);
    cubes(after)[0].measures = [
      ...objects(cubes(after)[0].measures),
      { name: "qty", sql: "qty", type: "sum" },
    ];
    expect(describeModelChange(before, after)).toContain("qty");
    expect(describeModelChange(before, after)).toContain("orders");
  });

  it("删了表、加了视图", () => {
    const before = draft();
    const after = structuredClone(before);
    after.native!.cubes = [cubes(after)[0]];
    (after.native!.views as unknown[]).push({ name: "v2", cubes: [] });
    const label = describeModelChange(before, after);
    expect(label).toContain("customers");
    expect(label).toContain("v2");
  });

  it("只挪了位置：调整布局", () => {
    const before = draft();
    const after = { ...before, layout: { orders: { x: 99, y: 20, role: "" } } };
    expect(describeModelChange(before, after)).not.toBe(
      describeModelChange(before, { ...before, name: "改名" }),
    );
  });
});

describe("复制粘贴表和视图", () => {
  it("同一个模型里粘贴表：换个不重名的名字，带上数据来源，不带关联", () => {
    const d = draft();
    const text = copyModelItem(d, { kind: "cube", name: "orders" })!;
    const pasted = pasteModelItem(d, text)!;
    expect(pasted.selection).toEqual({ kind: "cube", name: "orders_2" });
    const copy = cubes(pasted.draft).find((c) => c.name === "orders_2")!;
    expect(objects(copy.measures).map((m) => m.name)).toEqual(["amount"]);
    expect(copy.joins).toEqual([]);
    expect(pasted.draft.bindings!.orders_2).toEqual(d.bindings!.orders);
    expect(pasted.draft.layout!.orders_2).toMatchObject({ x: 50, y: 200 });
  });

  it("粘到另一个模型：数据集跟着挂上", () => {
    const other = { ...draft(), native: { cubes: [], views: [] }, bindings: {}, collections: [] };
    const text = copyModelItem(draft(), { kind: "cube", name: "orders" })!;
    const pasted = pasteModelItem(other as unknown as SemanticModelDraft, text)!;
    expect(pasted.selection).toEqual({ kind: "cube", name: "orders" });
    expect(pasted.draft.collections).toEqual(["col_a"]);
  });

  it("粘贴视图换个名字", () => {
    const d = draft();
    const pasted = pasteModelItem(d, copyModelItem(d, { kind: "view", name: "sales" })!)!;
    expect(pasted.selection).toEqual({ kind: "view", name: "sales_2" });
    expect(objects(pasted.draft.native!.views).map((v) => v.name)).toEqual(["sales", "sales_2"]);
  });

  it("选着整个模型、关联，或剪贴板里不是模型对象：不复制、不粘贴", () => {
    const d = draft();
    expect(copyModelItem(d, { kind: "model" })).toBeNull();
    expect(copyModelItem(d, { kind: "join", source: "orders", target: "customers" })).toBeNull();
    expect(pasteModelItem(d, "orders")).toBeNull();
  });
});
