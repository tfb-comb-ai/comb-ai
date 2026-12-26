import { describe, expect, it, vi } from "vitest";
import type { SqlDataset } from "@/lib/contracts.gen";
import { buildOptions } from "./completion";
import { analyzeRules } from "./context";
import {
  cachedProvider,
  completeKnownTable,
  connectionFetchers,
  loadConnectionCatalog,
  platformFetchers,
  tablesProvider,
} from "./schema-provider";

describe("准备 SQL 的连接目录", () => {
  it("多个连接共享最多4个元数据请求，不让所有schema同时占用数据源", async () => {
    let active = 0;
    let peak = 0;
    const get = async <T>(path: string): Promise<T> => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      active--;
      return (
        path.endsWith("/schemas")
          ? Array.from({ length: 8 }, (_, n) => ({ name: `schema_${n}` }))
          : [{ name: "orders" }]
      ) as T;
    };
    const catalogs = await Promise.all([
      loadConnectionCatalog("dw_a", get),
      loadConnectionCatalog("dw_b", get),
    ]);
    expect(peak).toBeLessThanOrEqual(4);
    expect(catalogs.map((catalog) => catalog.tables.length)).toEqual([8, 8]);
  });

  it("加载所有可见库，保留库名，不把同名表混成默认库的表", async () => {
    const get = async <T>(path: string): Promise<T> => {
      if (path.endsWith("/schemas")) return [{ name: "sales" }, { name: "archive" }] as T;
      const schema = new URL(path, "https://fixture.invalid").searchParams.get("schema");
      return [{ name: "orders", schema_name: schema, kind: "table" }] as T;
    };
    expect(await loadConnectionCatalog("dw", get)).toEqual({
      tables: [
        { name: "orders", schema_name: "sales", kind: "table" },
        { name: "orders", schema_name: "archive", kind: "table" },
      ],
      errors: [],
    });
  });
  it("一个库列失败时保留其余库，并明确返回失败库的原因", async () => {
    const get = async <T>(path: string): Promise<T> => {
      if (path.endsWith("/schemas")) return [{ name: "sales" }, { name: "archive" }] as T;
      if (path.includes("archive")) throw new Error("permission denied");
      return [{ name: "orders", schema_name: "sales" }] as T;
    };
    const catalog = await loadConnectionCatalog("dw", get);
    expect(catalog.tables).toEqual([{ name: "orders", schema_name: "sales" }]);
    expect(catalog.errors).toEqual(["archive: permission denied"]);
  });
});

describe("cachedProvider", () => {
  it("同一份元数据只取一次（包括并发请求）", async () => {
    const tables = vi.fn(async () => [
      { name: "t", kind: "table" as const, comment: "", conflict: false },
    ]);
    const provider = cachedProvider({ databases: async () => [], tables, columns: async () => [] });
    await Promise.all([provider.tables("a"), provider.tables("a")]);
    await provider.tables("a");
    expect(tables).toHaveBeenCalledTimes(1);
    await provider.tables("b");
    expect(tables).toHaveBeenCalledTimes(2);
  });

  it("失败不缓存：下次补全还会再试，不能一次网络抖动就让这个库永远没有补全", async () => {
    const databases = vi
      .fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce([{ name: "sales", isDefault: true }]);
    const provider = cachedProvider({ databases, tables: async () => [], columns: async () => [] });
    await expect(provider.databases()).rejects.toThrow("boom");
    expect(await provider.databases()).toEqual([{ name: "sales", isDefault: true }]);
  });

  it("列按 (库, 表) 缓存：库名里带点也不会串", async () => {
    const columns = vi.fn(async () => []);
    const provider = cachedProvider({ databases: async () => [], tables: async () => [], columns });
    await provider.columns("a.b", "c");
    await provider.columns("a", "b.c");
    expect(columns).toHaveBeenCalledTimes(2);
  });

  it("defaultDatabase 原样返回", () => {
    const provider = cachedProvider(
      { databases: async () => [], tables: async () => [], columns: async () => [] },
      "sales",
    );
    expect(provider.defaultDatabase()).toBe("sales");
  });
});

describe("platformFetchers：库 = 业务域", () => {
  const datasets = [
    {
      name: "orders",
      label: "订单",
      source_id: "a",
      database: "fund",
      conflict_with: [],
      columns: [{ name: "id", type: "string", label: "编号", description: "" }],
    },
    { name: "orders", source_id: "b", database: "energy", conflict_with: [], columns: [] },
    { name: "dup", source_id: "c", database: "fund", conflict_with: ["甲", "乙"], columns: [] },
  ] as unknown as SqlDataset[];

  it("库按业务域去重排序", async () => {
    expect(await platformFetchers(datasets).databases()).toEqual([
      { name: "energy", isDefault: false },
      { name: "fund", isDefault: false },
    ]);
  });
  it("表按库过滤，冲突标出来", async () => {
    const tables = await platformFetchers(datasets).tables("fund");
    expect(tables.map((t) => [t.name, t.conflict])).toEqual([
      ["dup", true],
      ["orders", false],
    ]);

    expect(tables.map((t) => t.comment)).toEqual(["", "订单"]);
  });
  it("列用标签或备注当注释", async () => {
    expect(await platformFetchers(datasets).columns("fund", "orders")).toEqual([
      { name: "id", type: "string", comment: "编号" },
    ]);
    expect(await platformFetchers(datasets).columns("fund", "nope")).toEqual([]);
  });

  describe("库名为空串：SQL 里没写业务域的裸表名", () => {


    const withUnique = [
      ...datasets,
      {
        name: "fact_valuation",
        source_id: "d",
        database: "fund",
        conflict_with: [],
        columns: [{ name: "amount", type: "decimal", label: "", description: "金额" }],
      },
    ] as unknown as SqlDataset[];

    it("全局唯一的表名：按表名找到列（FROM fact_valuation o WHERE o.| 要补得出）", async () => {
      expect(await platformFetchers(withUnique).columns("", "fact_valuation")).toEqual([
        { name: "amount", type: "decimal", comment: "金额" },
      ]);
    });
    it("裸名不区分大小写，和后端按 casefold 判唯一一致", async () => {
      expect(await platformFetchers(withUnique).columns("", "FACT_Valuation")).toHaveLength(1);
    });
    it("表名在多个域里都有：不唯一，裸名在后端查不到，所以不给列（宁缺毋错）", async () => {
      expect(await platformFetchers(withUnique).columns("", "orders")).toEqual([]);
    });
    it("同域重名同样不唯一；不存在的表是空数组而不是抛错", async () => {
      const twice = [
        {
          name: "x",
          source_id: "1",
          database: "fund",
          conflict_with: ["甲", "乙"],
          columns: [{ name: "a", type: "string" }],
        },
        {
          name: "x",
          source_id: "2",
          database: "fund",
          conflict_with: ["甲", "乙"],
          columns: [{ name: "b", type: "string" }],
        },
      ] as unknown as SqlDataset[];
      expect(await platformFetchers(twice).columns("", "x")).toEqual([]);
      expect(await platformFetchers(withUnique).columns("", "nope")).toEqual([]);
    });
    it("表清单：空库名不返回任何表（不把所有域的表糊成一个库）", async () => {
      expect(await platformFetchers(withUnique).tables("")).toEqual([]);
    });
    it("指定了业务域时不受影响：仍按（库, 表）精确找", async () => {
      expect(await platformFetchers(withUnique).columns("energy", "orders")).toEqual([]);
      expect(await platformFetchers(withUnique).columns("fund", "fact_valuation")).toHaveLength(1);
    });
  });
});

describe("connectionFetchers：走 /connections 三个接口", () => {
  it("库 / 表 / 列", async () => {
    const get = vi.fn(async (path: string) => {
      if (path === "/connections/c1/schemas") return [{ name: "sales", is_default: true }];
      if (path === "/connections/c1/tables?schema=sales")
        return [{ name: "orders", kind: "view", comment: "订单", schema_name: "sales" }];
      if (path === "/connections/c1/tables/orders?schema=sales&sample=false")
        return { columns: [{ name: "id", type: "int", comment: "主键" }] };
      throw new Error("unexpected " + path);
    }) as never;
    const f = connectionFetchers("c1", get);
    expect(await f.databases()).toEqual([{ name: "sales", isDefault: true }]);
    expect(await f.tables("sales")).toEqual([
      { name: "orders", kind: "view", comment: "订单", conflict: false },
    ]);
    expect(await f.columns("sales", "orders")).toEqual([
      { name: "id", type: "int", comment: "主键" },
    ]);
  });
});

describe("connectionFetchers.columns：补全只要列，不取样", () => {
  const detail = { columns: [{ name: "id", type: "int" }] };

  it("带 sample=false：否则每次补全都会对生产数仓发一条 SELECT … LIMIT", async () => {
    const get = vi.fn(async () => detail) as never;
    await connectionFetchers("c1", get).columns("sales", "orders");
    expect(get).toHaveBeenCalledWith("/connections/c1/tables/orders?schema=sales&sample=false");
  });

  it("没有库名时只带 sample=false，不留悬空的 ?schema=；表名和库名都转义", async () => {
    const get = vi.fn(async () => detail) as never;
    const f = connectionFetchers("c 1", get);
    await f.columns("", "orders");
    await f.columns("a&b", "订单/明细");
    expect(get).toHaveBeenNthCalledWith(1, "/connections/c%201/tables/orders?sample=false");
    expect(get).toHaveBeenNthCalledWith(
      2,
      `/connections/c%201/tables/${encodeURIComponent("订单/明细")}?schema=a%26b&sample=false`,
    );
  });

  it("库 / 表两个接口的路径不受影响（它们本来就不取样）", async () => {
    const get = vi.fn(async () => []) as never;
    const f = connectionFetchers("c1", get);
    await f.databases();
    await f.tables("sales");
    expect(get).toHaveBeenNthCalledWith(1, "/connections/c1/schemas");
    expect(get).toHaveBeenNthCalledWith(2, "/connections/c1/tables?schema=sales");
  });
});

describe("tablesProvider：只知道 {表: [列]} 的嵌入式编辑器", () => {
  const tables = { orders: ["id", "amount"], customers: ["id", "name"] };

  it("没有库这一层：库列表为空，默认库是空串，表挂在空串库下", async () => {
    const provider = tablesProvider(tables);
    expect(provider.defaultDatabase()).toBe("");
    expect(await provider.databases()).toEqual([]);
    expect(await provider.tables("")).toEqual([
      { name: "orders", kind: "table", comment: "", conflict: false },
      { name: "customers", kind: "table", comment: "", conflict: false },
    ]);
  });
  it("列：类型和注释留空；不认识的表是空数组而不是抛错", async () => {
    const provider = tablesProvider(tables);
    expect(await provider.columns("", "orders")).toEqual([
      { name: "id", type: "", comment: "" },
      { name: "amount", type: "", comment: "" },
    ]);
    expect(await provider.columns("", "nope")).toEqual([]);
  });
  it("FROM 后补全给出所有表名", async () => {
    const options = await buildOptions(analyzeRules("SELECT * FROM ", 14), {
      provider: tablesProvider(tables),
      dialect: "duckdb",
    });
    expect(options.filter((o) => o.type === "class").map((o) => o.label)).toEqual([
      "orders",
      "customers",
    ]);
  });
  it("别名加点后补全这张表的列（不写库名也能解析到空串库）", async () => {
    const options = await buildOptions(analyzeRules("SELECT o. FROM orders o", 9), {
      provider: tablesProvider(tables),
      dialect: "duckdb",
    });
    expect(options.map((o) => o.label)).toEqual(["id", "amount"]);
  });
  it("表名叫 constructor / toString 之类时不会取到继承来的函数", async () => {

    const provider = tablesProvider({ orders: ["id"] });
    expect(await provider.columns("", "constructor")).toEqual([]);
    expect(await provider.columns("", "toString")).toEqual([]);
  });
});

describe("completeKnownTable：没有 FROM 的表达式里补「已知表名.」的列", () => {

  const names = ["CUBE", "orders"];
  const plan = (sql: string, offset = sql.length) =>
    completeKnownTable(analyzeRules(sql, offset), sql, offset, names);
  const columnsOf = (p: ReturnType<typeof plan>) => {
    const column = p.suggest.find((s) => s.type === "column");
    return column && "refs" in column ? column.refs.map((r) => r.table) : null;
  };

  it("规则层什么都不给的地方，补这张表的列；前缀照常", async () => {
    expect(analyzeRules("CUBE.", 5).suggest).toEqual([]);
    expect(columnsOf(plan("CUBE."))).toEqual(["CUBE"]);
    const partial = plan("SUM(CUBE.am");
    expect(columnsOf(partial)).toEqual(["CUBE"]);
    expect(partial.prefix).toBe("am");
    expect(columnsOf(plan("CUBE.id = orders."))).toEqual(["orders"]);
  });
  it("表名大小写不敏感，补出来的列走静态提供者", async () => {
    const p = plan("cube.");
    expect(columnsOf(p)).toEqual(["CUBE"]);
    const options = await buildOptions(p, {
      provider: tablesProvider({ CUBE: ["id", "amount"] }),
      dialect: "duckdb",
    });
    expect(options.map((o) => o.label)).toEqual(["id", "amount"]);
  });
  it("注释和字符串里不补：后面跟着注释的悬空「表名.」也算（注释 token 会被语句切分剥掉）", () => {

    for (const [sql, offset] of [
      ["CUBE. -- x", 10],
      ["CUBE./* no */", 10],
      ["CUBE.\n-- note here", 18],
      ["'CUBE.'", 6],
    ] as const) {
      const base = analyzeRules(sql, offset);
      expect(base.suggest, sql).toEqual([]);
      expect(completeKnownTable(base, sql, offset, names), sql).toBe(base);
    }
  });
  it("规则层已经认出来的（FROM 里的别名）不动；不认识的限定名、注释里也不动", () => {
    const resolved = analyzeRules("SELECT o. FROM orders o", 9);
    expect(completeKnownTable(resolved, "SELECT o. FROM orders o", 9, names)).toBe(resolved);

    const aliased = analyzeRules("SELECT orders. FROM x orders", 15);
    expect(completeKnownTable(aliased, "SELECT orders. FROM x orders", 15, names)).toBe(aliased);
    expect(plan("foo.").suggest).toEqual([]);
    expect(plan("-- CUBE.").suggest).toEqual([]);
    expect(plan("a.CUBE.").suggest).toEqual([]);
  });
});
