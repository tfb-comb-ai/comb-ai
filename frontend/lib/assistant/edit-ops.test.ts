import { describe, expect, it } from "vitest";

import { applyOps, applyOpsWithUndo, previewOp, sameJson, type EditOp } from "./edit-ops";

const definition = () => ({
  id: "sales",
  name: "销售",
  tables: [
    { id: "orders", source: { kind: "sql", sql: "select 1 as id, 'a' as name" }, columns: ["id"] },
    { id: "items", source: { kind: "sql", sql: "select 2" }, columns: [] },
  ],
  "a/b": { "c~d": 1 },
});

type Sample = ReturnType<typeof definition> & { description?: unknown; note?: string };
const ok = (ops: EditOp[], from: unknown = definition()) => {
  const result = applyOps(from, ops);
  if (!result.ok) throw new Error(`expected ok, got: ${result.error}`);
  return result.value as Sample;
};
const fail = (ops: EditOp[], from: unknown = definition()) => {
  const result = applyOps(from, ops);
  if (result.ok) throw new Error("expected a failure");
  return result;
};

describe("applyOps：对象", () => {
  it("add 设置键（已有就覆盖），replace 换掉已有的值，remove 删掉", () => {
    const next = ok([
      { op: "add", path: "/description", value: "新增" },
      { op: "add", path: "/name", value: "改名" },
      { op: "replace", path: "/tables/0/id", value: "orders2" },
      { op: "remove", path: "/tables/1/columns" },
    ]);
    expect(next.description).toBe("新增");
    expect(next.name).toBe("改名");
    expect(next.tables[0].id).toBe("orders2");
    expect("columns" in next.tables[1]).toBe(false);
  });

  it("null 是合法的值，不是“没给”", () => {
    expect(ok([{ op: "add", path: "/description", value: null }]).description).toBeNull();
  });

  it("replace / remove 一个不存在的键是错误，指出是第几条", () => {
    const replaced = fail([{ op: "replace", path: "/nope", value: 1 }]);
    expect(replaced.index).toBe(0);
    expect(replaced.error).toContain("/nope");
    const removed = fail([
      { op: "add", path: "/x", value: 1 },
      { op: "remove", path: "/tables/0/ghost" },
    ]);
    expect(removed.index).toBe(1);
    expect(removed.error).toContain("/tables/0/ghost");
  });

  it("路径中间断了（上一级不存在）是错误", () => {
    expect(fail([{ op: "add", path: "/ghost/child", value: 1 }]).error).toContain("/ghost");
    expect(fail([{ op: "add", path: "/name/child", value: 1 }]).error).toContain("/name");
  });

  it("~1 是 /、~0 是 ~", () => {
    const next = ok([{ op: "replace", path: "/a~1b/c~0d", value: 2 }]);
    expect(next["a/b"]["c~d"]).toBe(2);
  });
});

describe("applyOps：数组", () => {
  it("add 在下标处插入，- 追加到末尾", () => {
    const next = ok([
      { op: "add", path: "/tables/1", value: { id: "mid" } },
      { op: "add", path: "/tables/-", value: { id: "last" } },
    ]);
    expect(next.tables.map((t) => t.id)).toEqual(["orders", "mid", "items", "last"]);
  });

  it("add 的下标可以等于长度（等于追加），再大就是越界", () => {
    expect(ok([{ op: "add", path: "/tables/2", value: { id: "z" } }]).tables).toHaveLength(3);
    expect(fail([{ op: "add", path: "/tables/3", value: {} }]).error).toContain("/tables/3");
  });

  it("replace / remove 要求下标在范围内；后面的元素前移", () => {
    expect(fail([{ op: "replace", path: "/tables/2", value: {} }]).index).toBe(0);
    expect(fail([{ op: "remove", path: "/tables/-" }]).error).toContain("-");
    const next = ok([{ op: "remove", path: "/tables/0" }]);
    expect(next.tables.map((t) => t.id)).toEqual(["items"]);
  });

  it("下标必须是不带前导零的非负整数", () => {
    for (const bad of ["01", "-1", "1.5", "x", "1e0", " 1"]) {
      expect(fail([{ op: "replace", path: `/tables/${bad}/id`, value: "x" }]).error).toContain(
        `/tables/${bad}`,
      );
    }
    expect(ok([{ op: "replace", path: "/tables/0/id", value: "x" }]).tables[0].id).toBe("x");
  });
});

describe("applyOps：replace_text", () => {
  const sql = (old: string, text: string): EditOp => ({
    op: "replace_text",
    path: "/tables/0/source/sql",
    old,
    new: text,
  });

  it("把字符串里恰好出现一次的那一小段换掉，其余原样", () => {
    expect(ok([sql("select 1", "select 9")]).tables[0].source.sql).toBe(
      "select 9 as id, 'a' as name",
    );
  });

  it("找不到 → 错误，带路径和 old 的开头", () => {
    const result = fail([sql("select 7", "x")]);
    expect(result.error).toContain("/tables/0/source/sql");
    expect(result.error).toContain("select 7");
    expect(result.error).toContain("找不到");
  });

  it("出现多处（含重叠）→ 不唯一，让模型带上更多上下文", () => {
    const from = { s: "aaa and a" };
    const op = (old: string): EditOp => ({ op: "replace_text", path: "/s", old, new: "x" });
    expect(fail([op("a")], from).error).toMatch(/不唯一|多处/);
    expect(fail([op("aa")], from).error).toMatch(/不唯一|多处/);
    expect((ok([op("aaa")], from) as unknown as { s: string }).s).toBe("x and a");
  });

  it("目标不是字符串 → 错误", () => {
    const result = fail([{ op: "replace_text", path: "/tables/0/columns", old: "id", new: "x" }]);
    expect(result.error).toContain("字符串");
  });

  it("old 里的正则符号、new 里的 $& $1 都按字面处理", () => {
    const from = { s: "price (a+b) * $1" };
    const next = applyOps(from, [
      { op: "replace_text", path: "/s", old: "(a+b) * $1", new: "$& $1 $$" },
    ]);
    expect(next.ok && (next.value as { s: string }).s).toBe("price $& $1 $$");
  });

  it("new 可以是空串（删掉那一小段）", () => {
    expect(ok([sql(" as name", "")]).tables[0].source.sql).toBe("select 1 as id, 'a'");
  });
});

describe("applyOps：replace_text 的近似匹配（借 pi）", () => {
  const text = (path: string, old: string, replacement: string): EditOp => ({
    op: "replace_text",
    path,
    old,
    new: replacement,
  });

  it("行尾空白 / 弯引号的写法差异也能命中，只换匹配到的那一段，其余原样（含中文全角标点）", () => {
    const from = { sql: "-- 收入，不含税（元）  \nselect a  \nfrom t   \nwhere x = 'v'" };
    const next = applyOps(from, [text("/sql", "select a\nfrom t", "select b\nfrom u")]);
    expect(next.ok && (next.value as typeof from).sql).toBe(
      "-- 收入，不含税（元）  \nselect b\nfrom u   \nwhere x = 'v'",
    );
    const quotes = applyOps(from, [text("/sql", "x = ‘v’", "x = 'w'")]);
    expect(quotes.ok && (quotes.value as typeof from).sql.endsWith("where x = 'w'")).toBe(true);
  });

  it("原文是 CRLF：写入的换行也是 CRLF", () => {
    const next = applyOps({ s: "a\r\nb\r\nc" }, [text("/s", "a\nb", "1\n2")]);
    expect(next.ok && (next.value as { s: string }).s).toBe("1\r\n2\r\nc");
  });

  it("近似之后出现多处 → 不唯一，错误里带路径；找不到时说明已经忽略了哪些写法差异", () => {
    const many = applyOps({ s: "a ‘x’ b ‘x’" }, [text("/s", "'x'", "y")]);
    expect(!many.ok && many.error).toMatch(/多处|不唯一/);
    const none = applyOps({ s: "select a" }, [text("/s", "select b", "y")]);
    expect(!none.ok && none.error).toContain("忽略行尾空白");
  });

  it("精确匹配永远优先：精确有一处就用它", () => {
    const next = applyOps({ s: "'v' and ‘v’" }, [text("/s", "'v'", "w")]);
    expect(next.ok && (next.value as { s: string }).s).toBe("w and ‘v’");
  });
});

describe("applyOps：整体", () => {
  it("按顺序依次套用：后一条能看到前一条加的键", () => {
    const next = ok([
      { op: "add", path: "/note", value: "alpha beta" },
      { op: "replace_text", path: "/note", old: "beta", new: "gamma" },
    ]);
    expect(next.note).toBe("alpha gamma");
  });

  it("失败时一个字节都不返回，也不改入参", () => {
    const input = definition();
    const snapshot = JSON.stringify(input);
    const result = applyOps(input, [
      { op: "replace", path: "/name", value: "已改" },
      { op: "remove", path: "/ghost" },
    ]);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(applyOps(input, [{ op: "replace", path: "/name", value: "已改" }]).ok).toBe(true);
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it("根路径、不以 / 开头、空的一段、坏的转义都拒绝", () => {
    for (const path of ["", "/", "name", "/a//b", "/a~2"]) {
      expect(fail([{ op: "remove", path }]).error).toContain("路径");
    }
  });

  it("原型污染的键一律拒绝", () => {
    for (const key of ["__proto__", "constructor", "prototype"]) {
      expect(fail([{ op: "add", path: `/${key}`, value: { polluted: true } }]).error).toContain(
        "不允许",
      );
      expect(fail([{ op: "add", path: `/tables/0/${key}/x`, value: 1 }]).error).toContain("不允许");
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("没有 ops 是错误（空提议不该走到这里）", () => {
    expect(fail([]).error).toContain("没有");
  });
});

describe("applyOpsWithUndo：逆向 ops（撤回用）", () => {
  const roundTrip = (ops: EditOp[], from: unknown = definition()) => {
    const applied = applyOpsWithUndo(from, ops);
    if (!applied.ok) throw new Error(`expected ok, got: ${applied.error}`);
    const restored = applyOps(applied.value, applied.undo);
    if (!restored.ok) throw new Error(`undo failed: ${restored.error}`);
    return { applied, restored: restored.value };
  };

  it("每种 op 做一遍再撤回，逐字回到原样", () => {
    const original = definition();
    const cases: [string, EditOp[]][] = [
      ["replace 对象里的值", [{ op: "replace", path: "/name", value: "改名" }]],
      ["add 新键", [{ op: "add", path: "/description", value: "新" }]],
      ["add 覆盖已有的键", [{ op: "add", path: "/name", value: "覆盖" }]],
      ["add 数组中间插入", [{ op: "add", path: "/tables/1", value: { id: "mid" } }]],
      ["add 数组末尾追加（-）", [{ op: "add", path: "/tables/-", value: { id: "last" } }]],
      ["remove 对象里的键", [{ op: "remove", path: "/tables/1/columns" }]],
      ["remove 数组元素", [{ op: "remove", path: "/tables/0" }]],
      [
        "replace_text（近似匹配也一样）",
        [{ op: "replace_text", path: "/tables/0/source/sql", old: "select 1", new: "select 9" }],
      ],
      ["转义过的路径", [{ op: "replace", path: "/a~1b/c~0d", value: 2 }]],
      [
        "多条顺序依赖：前一条加的键后一条改、再删数组元素",
        [
          { op: "add", path: "/note", value: "alpha beta" },
          { op: "replace_text", path: "/note", old: "beta", new: "gamma" },
          { op: "add", path: "/tables/-", value: { id: "t3" } },
          { op: "remove", path: "/tables/0" },
          { op: "add", path: "/tables/0", value: { id: "first" } },
        ],
      ],
    ];
    for (const [name, ops] of cases) {
      const { restored } = roundTrip(ops, original);
      expect(restored, name).toEqual(original);
    }
  });

  it("数组里的 - 在逆向 ops 里换成真实下标；撤回 ops 是倒序", () => {
    const applied = applyOpsWithUndo(definition(), [
      { op: "add", path: "/tables/-", value: { id: "a" } },
      { op: "add", path: "/tables/-", value: { id: "b" } },
    ]);
    expect(applied.ok && applied.undo).toEqual([
      { op: "remove", path: "/tables/3" },
      { op: "remove", path: "/tables/2" },
    ]);
  });

  it("失败时没有 undo；成功不改入参", () => {
    const input = definition();
    const snapshot = JSON.stringify(input);
    expect(applyOpsWithUndo(input, [{ op: "remove", path: "/ghost" }]).ok).toBe(false);
    expect(applyOpsWithUndo(input, [{ op: "replace", path: "/name", value: "x" }]).ok).toBe(true);
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it("逆向 ops 里不会带上原来的 ops 没碰过的东西（只有被改的那一块旧值）", () => {
    const applied = applyOpsWithUndo({ keep: "x".repeat(1000), name: "旧" }, [
      { op: "replace", path: "/name", value: "新" },
    ]);
    expect(JSON.stringify(applied.ok && applied.undo)).not.toContain("xxxx");
  });
});

describe("previewOp / sameJson", () => {
  it("previewOp 给出改动前的值，不存在是 undefined", () => {
    expect(previewOp(definition(), { op: "replace", path: "/tables/0/id", value: "x" })).toEqual({
      before: "orders",
    });
    expect(previewOp(definition(), { op: "add", path: "/tables/-", value: {} })).toEqual({
      before: undefined,
    });
    expect(previewOp(definition(), { op: "remove", path: "/nope/x" })).toEqual({
      before: undefined,
    });
  });

  it("sameJson：键序无关，数组顺序有关，null / 0 / 空串互不相等", () => {
    expect(sameJson({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true);
    expect(sameJson([1, 2], [2, 1])).toBe(false);
    expect(sameJson({ a: 1 }, { a: 1, b: undefined })).toBe(true);
    expect(sameJson(null, 0)).toBe(false);
    expect(sameJson("", 0)).toBe(false);
    expect(sameJson({ a: {} }, { a: [] })).toBe(false);
  });
});
