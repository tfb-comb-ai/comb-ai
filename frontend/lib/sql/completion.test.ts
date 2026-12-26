import { afterEach, describe, expect, it, vi } from "vitest";
import { analyzeRules } from "./context";
import { buildOptions, sqlCompletionSource } from "./completion";
import { cachedProvider, platformFetchers } from "./schema-provider";
import type { SqlDataset } from "@/lib/contracts.gen";

const provider = cachedProvider(
  {
    databases: async () => [
      { name: "sales", isDefault: true },
      { name: "Dim", isDefault: false },
    ],
    tables: async (db) =>
      db === "sales"
        ? [
            { name: "orders", kind: "table", comment: "订单", conflict: false },
            { name: "v_orders", kind: "view", comment: "", conflict: false },
          ]
        : [],
    columns: async (_db, table) =>
      table === "orders"
        ? [
            { name: "id", type: "int", comment: "主键" },
            { name: "Order Date", type: "date", comment: "" },
          ]
        : [],
  },
  "sales",
);
const deps = { provider, dialect: "mysql" as const };
const labels = (options: readonly { label: string }[]) => options.map((o) => o.label);

describe("buildOptions", () => {
  it("FROM 后：库（带点的补全）和默认库的表", async () => {
    const plan = analyzeRules("SELECT * FROM ", 14);
    const options = await buildOptions(plan, deps);
    const db = options.find((o) => o.label === "sales" && o.type === "namespace");
    expect(db?.apply).toBe("sales.");
    expect(labels(options)).toEqual(expect.arrayContaining(["orders", "v_orders", "Dim"]));
    expect(options.find((o) => o.label === "v_orders")?.detail).toBe("view");
  });
  it("需要引号的名字补全时带上引号；已经在引号里就不再补", async () => {
    const [sql, offset] = ["SELECT o. FROM sales.orders o", 9];
    const cols = await buildOptions(analyzeRules(sql, offset), deps);
    expect(cols.find((o) => o.label === "Order Date")?.apply).toBe("`Order Date`");
    expect(cols.find((o) => o.label === "id")?.apply).toBe("id");
    const quoted = await buildOptions({ ...analyzeRules(sql, offset), inQuote: "`" }, deps);
    expect(quoted.find((o) => o.label === "Order Date")?.apply).toBe("Order Date");
  });
  it("列：右侧显示中文名和类型（只看英文列名认不出是哪个字段），注释也放说明里", async () => {
    const cols = await buildOptions(analyzeRules("SELECT o. FROM sales.orders o", 9), deps);
    const id = cols.find((o) => o.label === "id");
    expect(id?.detail).toBe("主键 · int");
    expect(id?.info).toBeTruthy();
    expect(cols.find((o) => o.label === "Order Date")?.detail).toBe("date");
  });
  it("按语境排序：表位置表在关键字前，列位置列在函数和关键字前", async () => {
    const options = await buildOptions(analyzeRules("SELECT  FROM sales.orders", 7), deps);
    const rank = (type: string) =>
      Math.max(...options.filter((o) => o.type === type).map((o) => o.boost ?? 0));
    expect(rank("property")).toBeGreaterThan(rank("function"));
    expect(rank("function")).toBeGreaterThan(rank("keyword"));
  });
  it("元数据取不到时不抛错，其余建议照给（关键字和函数）", async () => {
    const broken = cachedProvider({
      databases: async () => {
        throw new Error("down");
      },
      tables: async () => {
        throw new Error("down");
      },
      columns: async () => {
        throw new Error("down");
      },
    });
    const options = await buildOptions(analyzeRules("SELECT  FROM t", 7), {
      provider: broken,
      dialect: "hive",
    });
    expect(options.some((o) => o.type === "keyword")).toBe(true);
    expect(options.some((o) => o.type === "function")).toBe(true);
  });
  it("某个表引用取不到列（规则层认错的假引用）时跳过它，真表的列照给", async () => {


    const columns = vi.fn(async (_db: string, table: string) => {
      if (table === "bogus") throw new Error("no such table");
      return [{ name: "id", type: "int", comment: "" }];
    });
    const flaky = cachedProvider(
      {
        databases: async () => [],
        tables: async () => [],
        columns,
      },
      "sales",
    );
    const options = await buildOptions(
      {
        suggest: [
          {
            type: "column",
            refs: [
              { database: null, table: "bogus" },
              { database: null, table: "orders" },
            ],
          },
        ],
        prefix: "",
        inQuote: "",
      },
      { provider: flaky, dialect: "mysql" },
    );
    expect(columns).toHaveBeenCalledWith("sales", "bogus");
    expect(labels(options)).toEqual(["id"]);
    expect(options[0].detail).toBe("orders · int");
  });
  it("同名的关键字和函数只出一项，留函数（大小写不敏感）", async () => {

    const options = await buildOptions(analyzeRules("SELECT  FROM t", 7), {
      provider,
      dialect: "hive",
    });
    const explode = options.filter((o) => o.label.toLowerCase() === "explode");
    expect(explode).toHaveLength(1);
    expect(explode[0].type).toBe("function");
    const seen = labels(options).map((l) => l.toLowerCase());
    expect(new Set(seen).size).toBe(seen.length);
  });
  it("库和表同名时两项都给（去重只发生在关键字和函数之间）", async () => {
    const same = cachedProvider(
      {
        databases: async () => [{ name: "orders", isDefault: false }],
        tables: async () => [{ name: "orders", kind: "table", comment: "", conflict: false }],
        columns: async () => [],
      },
      "sales",
    );
    const options = await buildOptions(analyzeRules("SELECT * FROM ", 14), {
      provider: same,
      dialect: "mysql",
    });
    const sameName = options.filter((o) => o.label === "orders");
    expect(sameName.map((o) => o.type).sort()).toEqual(["class", "namespace"]);
  });
  it("自连接同一张表时列只给一遍", async () => {
    const options = await buildOptions(
      analyzeRules("SELECT  FROM sales.orders a JOIN sales.orders b ON a.id = b.id", 7),
      deps,
    );
    expect(options.filter((o) => o.label === "id")).toHaveLength(1);
  });
  it("函数名原样插入，不改大小写（ClickHouse 区分大小写）", async () => {
    const options = await buildOptions(analyzeRules("SELECT  FROM t", 7), {
      provider,
      dialect: "clickhouse",
    });
    const fn = options.find((o) => o.type === "function" && o.label === "arrayJoin");
    expect(fn?.apply).toBe("arrayJoin(");
  });
});

describe("buildOptions：平台来源下没写业务域的裸表名", () => {
  const platform = cachedProvider(
    platformFetchers([
      {
        name: "fact_valuation",
        source_id: "a",
        database: "fund",
        conflict_with: [],
        columns: [{ name: "amount", type: "decimal", label: "金额", description: "" }],
      },
      { name: "orders", source_id: "b", database: "fund", conflict_with: [], columns: [] },
      {
        name: "orders",
        source_id: "c",
        database: "energy",
        conflict_with: [],
        columns: [{ name: "wrong", type: "string", label: "", description: "" }],
      },
    ] as unknown as SqlDataset[]),
  );
  const platformDeps = { provider: platform, dialect: "duckdb" as const };

  it("FROM fact_valuation o WHERE o.| 补得出列（后端保留了全局唯一表名的裸名别名）", async () => {
    const sql = "SELECT * FROM fact_valuation o WHERE o.";
    const options = await buildOptions(analyzeRules(sql, sql.length), platformDeps);
    expect(labels(options)).toContain("amount");
  });
  it("裸写的表名在多个域里都有：后端查不到它，所以不拿别的域的列来补", async () => {
    const sql = "SELECT * FROM orders o WHERE o.";
    const options = await buildOptions(analyzeRules(sql, sql.length), platformDeps);
    expect(labels(options)).not.toContain("wrong");
  });
});

describe("sqlCompletionSource", () => {

  const context = (text: string, explicit = false) => {
    const pos = text.indexOf("|");
    const doc = text.replace("|", "");
    return {
      pos,
      explicit,
      aborted: false,
      state: { doc: { toString: () => doc } },
      matchBefore: (re: RegExp) => {
        const before = doc.slice(0, pos);
        const m = new RegExp(`(?:${re.source})$`).exec(before);
        return m ? { from: pos - m[0].length, to: pos, text: m[0] } : null;
      },
    } as never;
  };

  it("库名加点后给这个库的表，替换起点在点之后", async () => {
    const source = sqlCompletionSource(deps);
    const result = await source(context("SELECT * FROM sales.or|"));
    expect(result && "options" in result && labels(result.options)).toContain("orders");
    expect(result?.from).toBe("SELECT * FROM sales.".length);
  });
  it("规划器（解析器层）优先；它返回 null 时退回规则层", async () => {
    const planner = vi.fn(async () => null);
    const source = sqlCompletionSource({ ...deps, planner });
    const result = await source(context("SELECT * FROM sales.|", true));
    expect(planner).toHaveBeenCalled();
    expect(result && "options" in result && labels(result.options)).toContain("orders");
  });
  it("注释里不给补全", async () => {
    const source = sqlCompletionSource(deps);
    expect(await source(context("SELECT 1 -- FROM |"))).toBeNull();
  });
  it("空白处不是显式触发就不弹", async () => {
    const source = sqlCompletionSource(deps);
    expect(await source(context("SELECT * FROM t |"))).toBeNull();
    expect(await source(context("SELECT * FROM t |", true))).not.toBeNull();
  });


  it("数字字面量后面不是显式触发就不弹（回车不能被补全吃掉）", async () => {
    const source = sqlCompletionSource(deps);
    expect(await source(context("SELECT * FROM sales.orders WHERE id = 1|"))).toBeNull();
    expect(await source(context("SELECT * FROM sales.orders LIMIT 10|"))).toBeNull();
    expect(await source(context("SELECT * FROM sales.orders WHERE amount > 1.|"))).toBeNull();
    expect(await source(context("SELECT * FROM sales.orders WHERE id = 1|", true))).not.toBeNull();
  });
  it("标识符里带数字照常弹：t1. 后补列，ord 后补表", async () => {
    const source = sqlCompletionSource(deps);
    expect(await source(context("SELECT t1.| FROM sales.orders t1"))).not.toBeNull();
    expect(await source(context("SELECT * FROM sales.ord|"))).not.toBeNull();
  });
});

describe("buildOptions：表的右侧显示标记和注释", () => {
  const tablesOf = (
    rows: { name: string; kind: "table" | "view"; comment: string; conflict: boolean }[],
  ) =>
    cachedProvider(
      { databases: async () => [], tables: async () => rows, columns: async () => [] },
      "sales",
    );
  const detailOf = async (row: {
    name: string;
    kind: "table" | "view";
    comment: string;
    conflict: boolean;
  }) => {
    const options = await buildOptions(analyzeRules("SELECT * FROM ", 14), {
      provider: tablesOf([row]),
      dialect: "mysql",
    });
    return options.find((o) => o.label === row.name)?.detail;
  };

  it("表注释在右侧；视图和冲突标记排在注释前面，用 · 隔开", async () => {
    expect(await detailOf({ name: "t", kind: "table", comment: "订单", conflict: false })).toBe(
      "订单",
    );
    expect(await detailOf({ name: "t", kind: "view", comment: "", conflict: false })).toBe("view");
    expect(await detailOf({ name: "t", kind: "view", comment: "订单", conflict: false })).toBe(
      "view · 订单",
    );
    expect(await detailOf({ name: "t", kind: "table", comment: "订单", conflict: true })).toBe(
      "⚠ · 订单",
    );
    expect(await detailOf({ name: "t", kind: "table", comment: "", conflict: false })).toBe("");
  });
});

describe("buildOptions：元数据慢不能拖住整个弹窗", () => {
  const never = () => new Promise<never>(() => {});
  const hung = cachedProvider({ databases: never, tables: never, columns: never }, "sales");
  const quick = { metadataTimeoutMs: 20 };

  afterEach(() => {
    vi.useRealTimers();
  });

  it("关键字按正在打的大小写插入：打 sel 给 select，打 SEL / 什么都没打给 SELECT", async () => {
    const keywordsFor = async (prefix: string) =>
      (await buildOptions({ suggest: [{ type: "keyword" }], prefix, inQuote: "" }, deps)).find(
        (o) => o.label.toLowerCase() === "select",
      );

    expect(await keywordsFor("sel")).toMatchObject({ label: "select", apply: "select" });
    expect(await keywordsFor("SEL")).toMatchObject({ label: "SELECT", apply: "SELECT" });
    expect(await keywordsFor("Sel")).toMatchObject({ apply: "SELECT" });
    expect(await keywordsFor("")).toMatchObject({ apply: "SELECT" });
  });
  it("列取不回来：函数和关键字照给，限时内返回", { timeout: 1000 }, async () => {
    const options = await buildOptions(analyzeRules("SELECT  FROM t", 7), {
      provider: hung,
      dialect: "hive",
      ...quick,
    });
    expect(options.some((o) => o.type === "function")).toBe(true);
    expect(options.some((o) => o.type === "keyword")).toBe(true);
    expect(options.some((o) => o.type === "property")).toBe(false);
  });
  it("库和表取不回来：别的建议照给", { timeout: 1000 }, async () => {
    const options = await buildOptions(
      {
        suggest: [{ type: "database" }, { type: "table", database: null }, { type: "keyword" }],
        prefix: "",
        inQuote: "",
      },
      { provider: hung, dialect: "mysql", ...quick },
    );
    expect(options.length).toBeGreaterThan(0);
    expect(options.every((o) => o.type === "keyword")).toBe(true);
  });
  it(
    "多张表里只有一张慢：慢的跳过，别的列照给；各引用并行限时，总时长就是一次超时",
    { timeout: 1000 },
    async () => {
      vi.useFakeTimers();
      const mixed = cachedProvider(
        {
          databases: async () => [],
          tables: async () => [],
          columns: async (_db, table) =>
            table.startsWith("slow") ? never() : [{ name: "id", type: "int", comment: "" }],
        },
        "sales",
      );
      const pending = buildOptions(
        {
          suggest: [
            {
              type: "column",
              refs: [
                { database: null, table: "slow" },
                { database: null, table: "orders" },
                { database: null, table: "slow2" },
                { database: null, table: "slow3" },
              ],
            },
          ],
          prefix: "",
          inQuote: "",
        },
        { provider: mixed, dialect: "mysql", metadataTimeoutMs: 50 },
      );

      await vi.advanceTimersByTimeAsync(50);
      expect((await pending).map((o) => o.label)).toEqual(["id"]);
    },
  );
  it(
    "超时只是不等了，不取消：迟到的结果留在缓存里，下一次按键就能用上",
    { timeout: 1000 },
    async () => {
      let release: (
        rows: { name: string; kind: "table"; comment: string; conflict: boolean }[],
      ) => void = () => {};
      const tables = vi.fn(
        () =>
          new Promise<{ name: string; kind: "table"; comment: string; conflict: boolean }[]>(
            (resolve) => {
              release = resolve;
            },
          ),
      );
      const late = cachedProvider(
        { databases: async () => [], tables, columns: async () => [] },
        "sales",
      );
      const plan = {
        suggest: [{ type: "table" as const, database: null }],
        prefix: "",
        inQuote: "",
      };
      const deps = { provider: late, dialect: "mysql" as const, ...quick };

      expect(await buildOptions(plan, deps)).toEqual([]);
      release([{ name: "orders", kind: "table", comment: "", conflict: false }]);
      expect(labels(await buildOptions(plan, deps))).toEqual(["orders"]);
      expect(tables).toHaveBeenCalledTimes(1);
    },
  );
  it("计时器在竞速结束后清掉，不留尾巴", async () => {
    vi.useFakeTimers();
    const options = await buildOptions(analyzeRules("SELECT * FROM ", 14), {
      provider,
      dialect: "mysql",
    });
    expect(options.length).toBeGreaterThan(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("sqlCompletionSource：解析器层慢不能挡住第一次弹窗", () => {
  const context = (text: string, explicit = false) => {
    const pos = text.indexOf("|");
    const doc = text.replace("|", "");
    return {
      pos,
      explicit,
      aborted: false,
      state: { doc: { toString: () => doc } },
      matchBefore: (re: RegExp) => {
        const before = doc.slice(0, pos);
        const m = new RegExp(`(?:${re.source})$`).exec(before);
        return m ? { from: pos - m[0].length, to: pos, text: m[0] } : null;
      },
    } as never;
  };

  it("规划器一直不返回：限时后退回规则层", { timeout: 1000 }, async () => {
    const planner = vi.fn(() => new Promise<never>(() => {}));
    const source = sqlCompletionSource({ ...deps, planner, metadataTimeoutMs: 20 });
    const result = await source(context("SELECT * FROM sales.|", true));
    expect(planner).toHaveBeenCalled();
    expect(result && "options" in result && labels(result.options)).toContain("orders");
  });
  it("规划器抛错或同步抛错：同样退回规则层", async () => {
    const rejecting = sqlCompletionSource({
      ...deps,
      planner: async () => {
        throw new Error("parser load failed");
      },
    });
    const throwing = sqlCompletionSource({
      ...deps,
      planner: () => {
        throw new Error("sync");
      },
    });
    for (const source of [rejecting, throwing]) {
      const result = await source(context("SELECT * FROM sales.|", true));
      expect(result && "options" in result && labels(result.options)).toContain("orders");
    }
  });
});
