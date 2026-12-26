import { describe, expect, it } from "vitest";

import type { DatasetCollectionDraft } from "./contracts.gen";
import { copyDatasetTable, describeDatasetChange, pasteDatasetTable } from "./dataset-undo";

const draft = () =>
  ({
    name: "估值",
    tables: [
      { id: "orders", name: "订单", source: { kind: "sql", sql: "select 1" } },
      { id: "users", name: "用户", source: { kind: "sql", sql: "select 2" } },
    ],
  }) as unknown as DatasetCollectionDraft;

describe("数据集的动作列表", () => {
  it("写出增删改了哪张表（用表名）", () => {
    const before = draft();
    const after = structuredClone(before);
    after.tables![0] = { ...after.tables![0], source: { kind: "sql", sql: "select 3" } } as never;
    after.tables!.pop();
    const label = describeDatasetChange(before, after);
    expect(label).toContain("订单");
    expect(label).toContain("用户");
  });
  it("只改了名字、说明：数据集设置", () => {
    const before = draft();
    expect(describeDatasetChange(before, { ...before, name: "新名字" })).not.toContain("订单");
  });
});

describe("复制粘贴表", () => {
  it("粘贴成新表：编码、名字不重", () => {
    const d = draft();
    const pasted = pasteDatasetTable(d, copyDatasetTable(d, "orders")!)!;
    expect(pasted.id).toBe("orders_2");
    expect(pasted.draft.tables!.map((t) => t.name)).toEqual(["订单", "用户", "订单 2"]);
    expect(pasted.draft.tables![2].source).toEqual(d.tables![0].source);
  });
  it("没选表、剪贴板里不是表：不复制、不粘贴", () => {
    const d = draft();
    expect(copyDatasetTable(d, null)).toBeNull();
    expect(copyDatasetTable(d, "nope")).toBeNull();
    expect(pasteDatasetTable(d, "订单")).toBeNull();
  });
});
