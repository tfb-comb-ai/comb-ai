import { describe, expect, it } from "vitest";

import {
  buildDsn,
  EMPTY_PARTS,
  parseDsn,
  pickableCredentials,
  secretName,
  secretRef,
  swapDriver,
} from "./dsn";

const PG = "postgresql+psycopg";

describe("buildDsn", () => {
  it("按分项拼出常规连接串", () => {
    expect(
      buildDsn(PG, {
        ...EMPTY_PARTS,
        host: "10.96.0.20",
        port: "5432",
        database: "warehouse",
        username: "reader",
        secret: secretRef("dw_pwd"),
      }),
    ).toBe("postgresql+psycopg://reader:{{secret.dw_pwd}}@10.96.0.20:5432/warehouse");
  });

  it("口令引用不做百分号编码", () => {


    const dsn = buildDsn(PG, {
      ...EMPTY_PARTS,
      host: "h",
      username: "u",
      secret: secretRef("p"),
    });
    expect(dsn).toContain("{{secret.p}}");
    expect(dsn).not.toContain("%7B");
  });

  it("用户名里的特殊字符要编码", () => {
    const dsn = buildDsn(PG, { ...EMPTY_PARTS, host: "h", username: "user@corp" });
    expect(dsn).toBe("postgresql+psycopg://user%40corp@h/");
  });

  it("Oracle 的库名落在 service_name 而不是路径", () => {
    expect(
      buildDsn(
        "oracle+oracledb",
        { ...EMPTY_PARTS, host: "h", port: "1521", database: "ORCL", username: "u" },
        "service_name",
      ),
    ).toBe("oracle+oracledb://u@h:1521/?service_name=ORCL");
  });

  it("DuckDB 只有一个文件路径", () => {
    expect(buildDsn("duckdb", { ...EMPTY_PARTS, database: "wh.duckdb" }, "", true)).toBe(
      "duckdb:///wh.duckdb",
    );
  });
});

describe("parseDsn", () => {
  it("能把自己拼的串原样拆回来", () => {
    const parts = {
      ...EMPTY_PARTS,
      host: "10.96.0.20",
      port: "5432",
      database: "warehouse",
      username: "reader",
      secret: secretRef("dw_pwd"),
      extra: "sslmode=require",
    };
    expect(parseDsn(buildDsn(PG, parts))).toEqual(parts);
  });

  it("Oracle 的 service_name 拆得回来，其余参数留在额外参数里", () => {
    const dsn = "oracle+oracledb://u@h:1521/?service_name=ORCL&encoding=UTF-8";
    expect(parseDsn(dsn, "service_name")).toMatchObject({
      host: "h",
      port: "1521",
      database: "ORCL",
      extra: "encoding=UTF-8",
    });
  });

  it("socket 连接也拆得回来：主机留空，socket 路径落在额外参数", () => {


    const dsn = "postgresql+psycopg://postgres@/analytics?host=/var/run/pg";
    expect(parseDsn(dsn)).toEqual({
      ...EMPTY_PARTS,
      username: "postgres",
      database: "analytics",
      extra: "host=/var/run/pg",
    });
  });

  it("拼不回原样的就返回 null，让人手写", () => {



    expect(parseDsn("oracle+oracledb://u:p@tnsalias")).toBeNull();
  });

  it("空串给一份空分项，不算失败", () => {
    expect(parseDsn("")).toEqual(EMPTY_PARTS);
  });

  it("DuckDB 拆出文件路径", () => {
    expect(parseDsn("duckdb:///wh.duckdb", "", true)).toMatchObject({ database: "wh.duckdb" });
  });
});

describe("secretName", () => {
  it("认出引用写法", () => {
    expect(secretName("{{secret.dw_pwd}}")).toBe("dw_pwd");
    expect(secretName("{{ secret.dw_pwd }}")).toBe("dw_pwd");
  });

  it("明文口令不是引用", () => {
    expect(secretName("hunter2")).toBe("");
  });
});

describe("swapDriver", () => {
  it("只换驱动前缀，后面原样保留", () => {
    expect(
      swapDriver("mysql+pymysql://reader:{{secret.p}}@10.0.0.5:3306/dw", "clickhouse+http"),
    ).toBe("clickhouse+http://reader:{{secret.p}}@10.0.0.5:3306/dw");
  });

  it("不是连接串的形状就不动它", () => {
    expect(swapDriver("还没写", "postgresql+psycopg")).toBe("还没写");
  });

  it("后面那截里再出现 :// 也不受影响", () => {
    expect(swapDriver("duckdb:///a://b.duckdb", "duckdb")).toBe("duckdb:///a://b.duckdb");
  });
});

describe("pickableCredentials：口令下拉按连接自己的空间列", () => {


  const list = [
    { code: "shared", space_id: null },
    { code: "mine", space_id: "s-new" },
    { code: "other", space_id: "s-old" },
    { code: "shared", space_id: "s-new" },
  ];

  it("空间里的连接：本空间的和平台级的都列，别的空间的不列；同编号优先本空间那条", () => {
    expect(pickableCredentials(list, "s-new")).toEqual([
      { code: "shared", space_id: "s-new" },
      { code: "mine", space_id: "s-new" },
    ]);
  });

  it("平台级连接只列平台级的口令", () => {
    expect(pickableCredentials(list, null)).toEqual([{ code: "shared", space_id: null }]);
  });
});
