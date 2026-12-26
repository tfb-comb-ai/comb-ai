import { describe, expect, it } from "vitest";

import type { DatasetTableEntry } from "@/lib/contracts.gen";
import { previewDefault } from "@/lib/preview-default";

const sql = { kind: "sql" as const, sql: "select 1 as a" };
const stored = (over: Partial<DatasetTableEntry> = {}): DatasetTableEntry => ({
  id: "t",
  name: "t",
  source: sql,
  storage_mode: "materialized",
  ...over,
});

const used = { note: "" };

describe("预览默认看什么（2026-10-29 spec §5）：本地物化的表默认看正在用的那一版", () => {
  it("有版本、定义和构建这一版的定义一样：看版本数据，不跑定义", () => {
    expect(previewDefault(stored(), stored(), used)).toBe("version");
  });

  it("这一版里这张表是沿用上一版的数据（数据源在这个环境里读不到，没按新定义刷新）：按定义跑", () => {
    const carried = { note: "数据源在这个环境里读不到，沿用上一版数据，没按新定义刷新" };
    expect(previewDefault(stored(), stored(), carried)).toBe("run");
  });

  it("名字、说明、列的显示名改了不算定义改了", () => {
    const renamed = stored({
      name: "新名字",
      description: "说明",
      columns: [{ column: "a", type: "integer", label: "甲" }],
    });
    expect(
      previewDefault(renamed, stored({ columns: [{ column: "a", type: "integer" }] }), used),
    ).toBe("version");
  });

  it("SQL 改过、还没有版本、线上没有这张表：按定义试跑", () => {
    expect(
      previewDefault(stored({ source: { ...sql, sql: "select 2 as a" } }), stored(), used),
    ).toBe("run");
    expect(previewDefault(stored(), stored(), undefined)).toBe("run");
    expect(previewDefault(stored(), undefined, used)).toBe("run");
  });

  it("数仓直连、引用数据资产、未物化：照旧按定义跑", () => {
    const direct = stored({
      storage_mode: "query_ref",
      source: { ...sql, query_context: { connection_id: "c" } },
    });
    expect(previewDefault(direct, direct, used)).toBe("run");
    const asset = stored({
      storage_mode: "query_ref",
      source: { kind: "table_asset", table_asset_id: "ta" },
    });
    expect(previewDefault(asset, asset, used)).toBe("run");
  });
});
