import { describe, expect, it } from "vitest";
import {
  PLATFORM_SOURCE,
  dialectOf,
  identText,
  qualifiedName,
  quoteIdent,
  restoreSource,
  sameSource,
  sourceKey,
  type SqlSource,
} from "./source";

const conn = (id: string, connectionKind: string): SqlSource => ({
  kind: "connection",
  id,
  name: `连接-${id}`,
  connectionKind: connectionKind as never,
  defaultSchema: "",
});

describe("dialectOf", () => {
  it("平台和 duckdb 是 duckdb，postgresql / kingbase 是 postgresql", () => {
    expect(dialectOf(PLATFORM_SOURCE)).toBe("duckdb");
    expect(dialectOf(conn("a", "duckdb"))).toBe("duckdb");
    expect(dialectOf(conn("a", "postgresql"))).toBe("postgresql");
    expect(dialectOf(conn("a", "kingbase"))).toBe("postgresql");
  });
  it("MySQL 协议不抹掉 Doris/StarRocks 的引擎方言", () => {
    for (const kind of ["mysql", "tidb"]) expect(dialectOf(conn("a", kind))).toBe("mysql");
    expect(dialectOf(conn("a", "doris"))).toBe("doris");
    expect(dialectOf(conn("a", "starrocks"))).toBe("starrocks");
  });
  it("数仓三家、clickhouse、oracle、sqlserver 各自一种", () => {
    expect(dialectOf(conn("a", "hive"))).toBe("hive");
    expect(dialectOf(conn("a", "spark"))).toBe("spark");
    expect(dialectOf(conn("a", "impala"))).toBe("impala");
    expect(dialectOf(conn("a", "clickhouse"))).toBe("clickhouse");
    expect(dialectOf(conn("a", "oracle"))).toBe("oracle");
    expect(dialectOf(conn("a", "sqlserver"))).toBe("sqlserver");
  });
});

describe("引号规则", () => {
  it("quoteIdent：mysql 系和数仓用反引号，sqlserver 用方括号，其余双引号；内部的引号要转义", () => {
    expect(quoteIdent("mysql", "a`b")).toBe("`a``b`");
    expect(quoteIdent("hive", "t")).toBe("`t`");
    expect(quoteIdent("sqlserver", "a]b")).toBe("[a]]b]");
    expect(quoteIdent("postgresql", 'a"b')).toBe('"a""b"');
    expect(quoteIdent("oracle", "T")).toBe('"T"');
  });
  it("identText：小写安全标识符不加引号，大写 / 中文 / 保留字 / 带符号的要加", () => {
    expect(identText("mysql", "orders")).toBe("orders");
    expect(identText("mysql", "Orders")).toBe("`Orders`");
    expect(identText("hive", "销售库")).toBe("`销售库`");
    expect(identText("postgresql", "order")).toBe('"order"');
    expect(identText("postgresql", "a-b")).toBe('"a-b"');
    expect(identText("oracle", "ORDERS")).toBe('"ORDERS"');
  });
  it("qualifiedName：库.表；没有库只写表", () => {
    expect(qualifiedName("mysql", "sales", "orders")).toBe("sales.orders");
    expect(qualifiedName("mysql", "Sales", "orders")).toBe("`Sales`.orders");
    expect(qualifiedName("postgresql", null, "orders")).toBe("orders");
    expect(qualifiedName("sqlserver", "dbo", "Orders")).toBe("dbo.[Orders]");
  });
});

describe("来源标识", () => {
  it("sourceKey / sameSource", () => {
    expect(sourceKey(PLATFORM_SOURCE)).toBe("platform");
    expect(sourceKey(conn("c1", "mysql"))).toBe("connection:c1");
    expect(sameSource(conn("c1", "mysql"), conn("c1", "hive"))).toBe(true);
    expect(sameSource(conn("c1", "mysql"), conn("c2", "mysql"))).toBe(false);
    expect(sameSource(PLATFORM_SOURCE, null)).toBe(false);
  });
});

describe("restoreSource：点历史恢复来源", () => {
  const sources = [PLATFORM_SOURCE, conn("c1", "mysql")];
  it("平台和存在的连接：原样恢复", () => {
    expect(restoreSource({ source_kind: "platform", connection_id: null }, sources)).toEqual({
      source: PLATFORM_SOURCE,
      reason: null,
    });
    expect(restoreSource({ source_kind: "connection", connection_id: "c1" }, sources).source).toBe(
      sources[1],
    );
  });
  it("旧记录（来源为空）：来源未知，不猜成平台", () => {
    expect(restoreSource({ source_kind: null, connection_id: null }, sources)).toEqual({
      source: null,
      reason: "unknown",
    });
  });
  it("连接已被删 / 停用：来源不可用，不落到别的来源", () => {
    expect(restoreSource({ source_kind: "connection", connection_id: "gone" }, sources)).toEqual({
      source: null,
      reason: "unavailable",
    });
  });
});
