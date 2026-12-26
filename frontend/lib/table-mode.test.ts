import { describe, expect, it } from "vitest";

import { createTableEntry } from "@/lib/dataset-collection-form";
import type { DatasetTableEntry } from "@/lib/contracts.gen";
import {
  builderStorage,
  initialStorage,
  missingConnection,
  storageOptions,
  tableMode,
} from "@/lib/table-mode";

const entry = (over: Partial<DatasetTableEntry>): DatasetTableEntry => ({
  id: "t",
  name: "t",
  source: { kind: "sql", sql: "select 1 as a" },
  storage_mode: "query_ref",
  ...over,
});
const onConnection = {
  kind: "sql" as const,
  sql: "select 1",
  query_context: { connection_id: "c1" },
};

describe("存储方式只有本地物化和数仓直连两种（2026-10-29 spec）", () => {
  it("连接来源的 SQL 不物化 = 数仓直连，和后端 DatasetTableEntry.direct 同一条规则", () => {
    expect(tableMode(entry({ source: onConnection }))).toBe("direct");
    expect(tableMode(entry({ source: onConnection, storage_mode: "materialized" }))).toBe("stored");
  });

  it("引用一张数据资产算本地物化（数据资产本身有版本），存量的不存表是未物化", () => {
    expect(tableMode(entry({ source: { kind: "table_asset", table_asset_id: "ta" } }))).toBe(
      "asset",
    );
    expect(tableMode(entry({}))).toBe("unstored");
    const calendar = { kind: "date_table", start: "2026-01-01", end: "2026-12-31" } as const;
    expect(tableMode(entry({ source: calendar }))).toBe("unstored");
  });

  it("只有连接来源的 SQL 能在两种里选；其他来源只能本地物化；引用数据资产不用选", () => {
    expect(storageOptions(entry({ source: onConnection }))).toEqual(["materialized", "query_ref"]);
    expect(storageOptions(entry({}))).toEqual(["materialized"]);
    expect(
      storageOptions(entry({ source: { kind: "upload" } as DatasetTableEntry["source"] })),
    ).toEqual(["materialized"]);
    expect(
      storageOptions(entry({ source: { kind: "table_asset", table_asset_id: "ta" } })),
    ).toEqual([]);
  });

  it("新建的上传、日期表、SQL 表直接本地物化，不再从「不存」起步", () => {
    for (const kind of ["upload", "date_table", "sql"] as const) {
      const created = createTableEntry(kind, []);
      expect(created.storage_mode).toBe("materialized");
      expect(created.readiness).toBe("never_refreshed");
    }
    expect(createTableEntry("table_asset", []).storage_mode).toBe("query_ref");
  });
});

describe("查询器第二步：新表不预选存储方式", () => {
  it("连接来源的新表两种都列出、什么都不选，选了才算", () => {
    const fresh = entry({ source: onConnection, columns: [] });
    expect(builderStorage(fresh, null)).toEqual({
      options: ["materialized", "query_ref"],
      mode: null,
    });
    expect(builderStorage(fresh, "query_ref").mode).toBe("query_ref");
  });

  it("平台来源只有本地物化，不用选", () => {
    expect(builderStorage(entry({ columns: [] }), null)).toEqual({
      options: ["materialized"],
      mode: "materialized",
    });
  });

  it("存量「不存」的平台 SQL 重新编辑：照旧列出它现在的方式，不悄悄改成本地物化", () => {
    const legacy = entry({ columns: [{ column: "a", type: "integer" }] });
    expect(builderStorage(legacy, initialStorage(legacy))).toEqual({
      options: ["materialized", "query_ref"],
      mode: "query_ref",
    });
  });

  it("来源换回平台之后，之前选的数仓直连不再算数", () => {
    expect(builderStorage(entry({ columns: [] }), "query_ref").mode).toBe("materialized");
  });
});

describe("这张表的连接在这个环境里有没有（换连接提示用）", () => {
  const usable = [{ spec: { id: "here", enabled: true } }];
  it("连接来源的 SQL 用的连接不在这个环境里能用的连接里：返回它", () => {
    expect(missingConnection(entry({ source: onConnection }), usable)).toBe("c1");
    expect(
      missingConnection(
        entry({ source: { ...onConnection, query_context: { connection_id: "here" } } }),
        usable,
      ),
    ).toBeNull();
  });
  it("停用的连接也算没有；平台来源、连接清单还没取到都不提示", () => {
    const disabled = [{ spec: { id: "c1", enabled: false } }];
    expect(missingConnection(entry({ source: onConnection }), disabled)).toBe("c1");
    expect(missingConnection(entry({}), usable)).toBeNull();
    expect(missingConnection(entry({ source: onConnection }), undefined)).toBeNull();
  });
});
