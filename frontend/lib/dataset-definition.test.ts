import { describe, expect, it } from "vitest";

import type { DatasetCollectionDraft } from "./contracts.gen";
import { datasetDefinitionDraft } from "./dataset-definition";

const current: DatasetCollectionDraft = {
  id: "orders",
  name: "订单准备",
  space_id: "team",
  folder_id: "factory",
  tables: [],
};

describe("数据集完整定义代码", () => {
  it("保留 SQL、依赖、列、粒度和本地化，不重建定义", () => {
    const candidate = {
      ...current,
      description: "代码编辑",
      localizations: { en: { name: "Orders" } },
      tables: [
        {
          id: "prepared_orders",
          name: "订单",
          source: {
            kind: "sql",
            sql: "SELECT order_id, '123.45' AS amount FROM source\nWHERE day >= '2026-01-01'",
            inputs: [{ alias: "source", table_asset_id: "raw_orders" }],
          },
          columns: [{ column: "id", type: "string", nullable: false }],
          grain: ["id"],
          storage_mode: "materialized",
        },
      ],
    };

    expect(datasetDefinitionDraft(candidate, current)).toEqual(candidate);
    expect(current.tables).toEqual([]);
    expect(current.name).toBe("订单准备");
  });

  it.each([
    { space_id: "other-team" },
    { space_id: null },
    { folder_id: "other-folder" },
    { folder_id: undefined },
    { space_id: "other-env-space", folder_id: null },
  ])("从别的环境粘贴来的归属换成当前的，不报错：%j", (change) => {
    const result = datasetDefinitionDraft({ ...current, ...change, description: "粘贴" }, current);
    expect(result.space_id).toBe("team");
    expect(result.folder_id).toBe("factory");
    expect(result.description).toBe("粘贴");
  });

  it.each([{ id: "other" }, { id: undefined }])("拒绝身份变更，保留原草稿：%j", (change) => {
    expect(() => datasetDefinitionDraft({ ...current, ...change }, current)).toThrow();
    expect(current).toEqual({
      id: "orders",
      name: "订单准备",
      space_id: "team",
      folder_id: "factory",
      tables: [],
    });
  });

  it("未设置的空间和目录允许省略或显式 null", () => {
    const unassigned: DatasetCollectionDraft = { id: "personal", name: "个人", tables: [] };
    expect(
      datasetDefinitionDraft({ ...unassigned, space_id: null, folder_id: null }, unassigned),
    ).toEqual({ id: "personal", name: "个人", tables: [] });
  });

  it.each([null, [], "orders", 1])("拒绝非对象定义：%j", (value) => {
    expect(() => datasetDefinitionDraft(value, current)).toThrow();
  });
});
