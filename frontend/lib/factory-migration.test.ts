import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import type {
  FactoryExportTable,
  FactoryImportPreview,
  FactoryImportSeedOut,
} from "./contracts.gen";
import {
  exportData,
  exportTableKey,
  exportTitle,
  importConfirmState,
  missingDependencies,
  packageTree,
  readPackage,
  receiptOf,
  stamp,
  treeKeys,
  withDependencies,
} from "./factory-migration";

describe("数据工厂迁移包", () => {
  it("文件名带到秒（本地时间）：一项用它的编码，多项用统一的名字", () => {
    const at = new Date(2026, 9, 26, 7, 5, 9);
    expect(stamp(at)).toBe("20261026-070509");
    expect(exportTitle(["sales"], at)).toBe("sales_20261026-070509");
    expect(exportTitle(["sales", "sales"], at)).toBe("sales_20261026-070509");
    expect(exportTitle(["sales", "finance"], at)).toMatch(/_20261026-070509$/);
    expect(exportTitle(["sales", "finance"], at)).not.toMatch(/^sales_/);
  });

  it("只读包里的清单就能预览：有哪些资源、各带几张表的数据", async () => {
    const manifest = {
      format: "shuzi-factory/1",
      resources: [
        { kind: "dataset", code: "sales", name: "销售", directory: "sales", files: {} },
        { kind: "model", code: "finance", name: "财务", directory: "finance", files: {} },
      ],
      tables: [
        { kind: "dataset", code: "sales", table_id: "orders", rows: 3, file: "data/0.parquet" },
        { kind: "dataset", code: "sales", table_id: "items", rows: 5, file: "data/1.parquet" },
      ],
    };
    const zip = zipSync({
      "manifest.json": strToU8(JSON.stringify(manifest)),
      "data/0.parquet": new Uint8Array([1, 2, 3]),
    });
    const preview = await readPackage(new File([zip], "包.zip"));
    expect(
      preview.resources.map(({ kind, code, name, tables, rows }) => ({
        kind,
        code,
        name,
        tables,
        rows,
      })),
    ).toEqual([
      { kind: "dataset", code: "sales", name: "销售", tables: 2, rows: 8 },
      { kind: "model", code: "finance", name: "财务", tables: 0, rows: 0 },
    ]);
  });

  it("树按原来的仓库目录分组；数据集下面列出带数据的表（名字取表的 yaml）；模型记下用到的数据集", async () => {
    const manifest = {
      format: "shuzi-factory/1",
      resources: [
        {
          kind: "dataset",
          code: "sales",
          name: "销售",
          directory: "datasets/sales",
          files: {
            "dataset.yaml": "name: 销售\n",
            "orders.yaml": "name: 订单\nstorage: materialized\n",
          },
        },
        {
          kind: "model",
          code: "finance",
          name: "财务",
          directory: "models/finance",
          files: {
            "model.yaml": "name: 财务\n",
            "cubes/orders.yml": "dataset: sales\ntable: orders\n",
          },
        },
        {
          kind: "table",
          code: "raw",
          name: "原始",
          directory: "raw",
          files: { "table.yaml": "x" },
        },
      ],
      tables: [
        { kind: "dataset", code: "sales", table_id: "orders", rows: 3, file: "data/0.parquet" },
      ],
    };
    const zip = zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)) });
    const { resources } = await readPackage(new File([zip], "包.zip"));
    const sales = resources.find((r) => r.code === "sales")!;
    expect(sales.tableList).toEqual([{ id: "orders", name: "订单", rows: 3 }]);
    expect(resources.find((r) => r.code === "finance")!.uses).toEqual(["dataset:sales"]);

    const tree = packageTree(resources);
    expect(tree.map((n) => n.name)).toEqual(["datasets", "models", "raw"]);
    expect(tree[0]!.children.map((n) => n.resource?.code)).toEqual(["sales"]);
    expect(tree[2]!.resource?.code).toBe("raw");


    expect([...withDependencies(new Set(["model:finance"]), resources)].sort()).toEqual([
      "dataset:sales",
      "model:finance",
    ]);
  });

  it("勾了模型、没勾它用到的数据集：列出来提醒（导入后发布报还没有可用的数据）", async () => {
    const manifest = {
      format: "shuzi-factory/1",
      commit: "0123456789abcdef",
      deployed_at: "2026-10-27T08:00:00+00:00",
      resources: [
        {
          kind: "dataset",
          code: "sales",
          name: "销售",
          directory: "datasets/sales",
          files: { "dataset.yaml": "name: 销售" },
        },
        {
          kind: "model",
          code: "finance",
          name: "财务",
          directory: "models/finance",
          files: { "cubes/o.yml": "sql_table: sales.orders" },
        },
      ],
      tables: [],
    };
    const zip = zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)) });
    const { resources, version } = await readPackage(new File([zip], "包.zip"));
    expect(version).toEqual({
      commit: "0123456789abcdef",
      deployedAt: "2026-10-27T08:00:00+00:00",
    });
    expect(missingDependencies(new Set(["model:finance"]), resources)).toEqual([
      { model: "财务", used: "销售" },
    ]);
    expect(missingDependencies(new Set(["model:finance", "dataset:sales"]), resources)).toEqual([]);
  });

  it("不是迁移包就直说，不往后端传", async () => {
    await expect(readPackage(new File([new Uint8Array([1, 2])], "x.zip"))).rejects.toThrow();
    const other = zipSync({ "manifest.json": strToU8(JSON.stringify({ format: "x" })) });
    await expect(readPackage(new File([other], "x.zip"))).rejects.toThrow();
  });

  it("v2 包里没带数据的表不计入张数和行数（导出时选了不带）", async () => {
    const manifest = {
      format: "shuzi-factory/2",
      resources: [{ kind: "dataset", code: "sales", name: "销售", directory: "sales", files: {} }],
      tables: [
        {
          kind: "dataset",
          code: "sales",
          table_id: "orders",
          rows: 3,
          included: true,
          file: "data/0.parquet",
        },
        { kind: "dataset", code: "sales", table_id: "items", rows: 5, included: false },
      ],
    };
    const zip = zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)) });
    const [sales] = (await readPackage(new File([zip], "包.zip"))).resources;
    expect([sales!.tables, sales!.rows, sales!.tableList.map((t) => t.id)]).toEqual([
      1,
      3,
      ["orders"],
    ]);
  });
});

describe("导出向导（设计 2026-10-30 §3.1）", () => {
  const table = (code: string, table_id: string): FactoryExportTable => ({
    kind: "dataset",
    code,
    name: code,
    table_id,
    rows: 1,
  });
  const tables = [table("sales", "orders"), table("sales", "items"), table("hr", "staff")];

  it("全部包含：每张表都带", () => {
    expect(exportData("all", tables, new Set())).toEqual({ include_data: true, skip_tables: [] });
  });

  it("全部不包含：只带定义", () => {
    expect(exportData("none", tables, new Set())).toEqual({ include_data: false, skip_tables: [] });
  });

  it("自定义：没勾的不带", () => {
    const kept = new Set([exportTableKey(tables[0]!), exportTableKey(tables[2]!)]);
    expect(exportData("custom", tables, kept)).toEqual({
      include_data: true,
      skip_tables: ["dataset:sales:items"],
    });
  });

  it("目录树：按仓库目录分组，勾目录 = 勾它下面的全部资源", () => {
    const resources = [
      { key: "collection:a", directory: "财务/a" },
      { key: "model:b", directory: "财务/报表/b" },
      { key: "table:c", directory: "c" },
    ];
    const [folder, leaf] = packageTree(resources);
    expect(folder!.name).toBe("财务");
    expect(treeKeys(folder!, (r) => r.key)).toEqual(["collection:a", "model:b"]);
    expect(treeKeys(leaf!, (r) => r.key)).toEqual(["table:c"]);
  });
});

describe("导入预检 → 确认 → 回执（设计 2026-10-30 §3.2）", () => {
  const preview = (over: Partial<FactoryImportPreview> = {}): FactoryImportPreview => ({
    change_id: "c1",
    items: [],
    blockers: [],
    warnings: [],
    approval: "none",
    data_only: false,
    ...over,
  });
  const blocker = (kind: "error" | "row_policy" | "needs_admin" | "conflict") => ({
    kind,
    message: kind,
    paths: [],
  });

  it("只有数据：不给「只放进草稿」，可以直接导入数据", () => {
    expect(importConfirmState(preview({ data_only: true }), false)).toEqual({
      dataOnly: true,
      canPublish: true,
      askAdmin: false,
      needsApproval: false,
      canDraft: false,
    });
  });

  it("硬阻断不能上线，但能放进草稿", () => {
    const state = importConfirmState(preview({ blockers: [blocker("conflict")] }), false);
    expect([state.canPublish, state.canDraft]).toEqual([false, true]);
  });

  it("模型没选行权限：勾了「先按不受限」才能上线", () => {
    const held = preview({ blockers: [blocker("row_policy")] });
    expect(importConfirmState(held, false).canPublish).toBe(false);
    expect(importConfirmState(held, true).canPublish).toBe(true);
  });

  it("要平台管理员 / 要审批：能确认，确认后是申请", () => {
    expect(
      importConfirmState(preview({ blockers: [blocker("needs_admin")] }), false),
    ).toMatchObject({ canPublish: true, askAdmin: true });
    expect(importConfirmState(preview({ approval: "needed" }), false)).toMatchObject({
      canPublish: true,
      needsApproval: true,
    });
  });

  const seed = (status: FactoryImportSeedOut["status"]): FactoryImportSeedOut => ({
    kind: "dataset",
    code: "sales",
    table_id: "orders",
    rows: 3,
    created_at: "2026-10-30T00:00:00Z",
    status,
  });

  it("回执：用上了 / 还在路上 / 没用上（部署还没结束时不算没用上）", () => {
    expect(receiptOf(seed("used"), false)).toBe("used");
    expect(receiptOf(seed("running"), false)).toBe("pending");
    expect(receiptOf(seed("staged"), false)).toBe("pending");
    expect(receiptOf(seed("waiting"), true)).toBe("pending");
    expect(receiptOf(seed("waiting"), false)).toBe("unused");
  });

  it("勾报表时连它用的模型一起勾上（报表也能导入导出）", async () => {
    const manifest = {
      format: "shuzi-factory/2",
      resources: [
        {
          kind: "model",
          code: "finance",
          name: "财务",
          directory: "models/finance",
          files: { "model.yaml": "name: 财务\n" },
        },
        {
          kind: "chart",
          code: "monthly",
          name: "月度",
          directory: "reports/monthly",
          files: { "chart.yaml": "name: 月度\nmodel: finance\n" },
        },
      ],
      tables: [],
    };
    const zip = zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)) });
    const { resources } = await readPackage(new File([zip], "包.zip"));
    expect([...withDependencies(new Set(["chart:monthly"]), resources)].sort()).toEqual([
      "chart:monthly",
      "model:finance",
    ]);
  });

  it("报表页导出的文件名：单份用报表名，多份是「报表导出_时间」（2026-11-11）", () => {
    const at = new Date(2026, 10, 11, 9, 5, 7);
    expect(exportTitle(["月度业绩快报"], at, "reports")).toBe("月度业绩快报_20261111-090507");
    const many = exportTitle(["a", "b"], at, "reports");
    expect(many).toContain("20261111-090507");
    expect(many).not.toBe(exportTitle(["a", "b"], at));
  });
});
