import { describe, expect, it } from "vitest";

import type { ShapeEntry } from "@/lib/contracts.gen";
import { explainPath, filterTree, fromShape, fromTables, fromVars } from "@/lib/expr-tree";

const shape: ShapeEntry[] = [
  { path: "$", name: "$", depth: 0, kind: "object", sample: "{code、data}" },
  { path: "$.code", name: "code", depth: 1, kind: "number", sample: "0" },
  { path: "$.data", name: "data", depth: 1, kind: "object", sample: "{rows、total}" },
  { path: "$.data.rows", name: "rows", depth: 2, kind: "array", count: 1200, sample: "1200 条" },
  { path: "$.data.rows[0]", name: "[0]", depth: 3, kind: "object", sample: "{id}" },
  { path: "$.data.total", name: "total", depth: 2, kind: "number", sample: "1200" },
];

describe("上次响应 → 树", () => {
  it("路径原样当插入内容，缩进跟着层级", () => {
    const rows = fromShape(shape).find((i) => i.id === "$.data.rows")!;
    expect(rows.insert).toBe("$.data.rows");
    expect(rows.depth).toBe(2);
  });

  it("数组把条数摆在最显眼的位置——一眼认出哪个才是要落成表的那个", () => {
    const rows = fromShape(shape).find((i) => i.id === "$.data.rows")!;
    expect(rows.meta).toBe("1200 条");
    expect(rows.detail).toContain("1200 条");
  });
});

describe("解释：照这个路径取出来是什么", () => {
  it("指到数组上，说清有多少条", () => {
    const got = explainPath(shape, "$.data.rows");
    expect(got.level).toBe("ok");
    expect(got.text).toContain("1200 条");
  });

  it("指到对象上，提醒它不是数据行", () => {


    expect(explainPath(shape, "$.data").text).toContain("不是数据行");
  });

  it("上次是 null 的位置要说出来——轮询节点跑一半时就是这样", () => {
    const withNull: ShapeEntry[] = [
      ...shape,
      { path: "$.err", name: "err", depth: 1, kind: "null", sample: "null" },
    ];
    expect(explainPath(withNull, "$.err").text).toContain("空值");
  });

  it("路径少写一段：不猜，但告诉他下面还有几项", () => {
    const got = explainPath(shape, "$.data.row");
    expect(got.level).toBe("warn");
  });

  it("完全对不上就直说，不做模糊匹配", () => {
    const got = explainPath(shape, "$.nothing.here");
    expect(got.level).toBe("warn");
    expect(got.text).toContain("没有这个位置");
  });

  it("还没跑过的时候，说的是「先跑一次」而不是「路径错了」", () => {
    const got = explainPath([], "$.data");
    expect(got.level).toBe("unknown");
    expect(got.text).toContain("先跑一次");
  });

  it("留空等于整份响应", () => {
    expect(explainPath(shape, "  ").level).toBe("ok");
  });
});

describe("变量池 → 树", () => {
  it("插入的是完整的 {{}} 写法", () => {
    const items = fromVars([
      {
        label: "清洗（数据转换）",
        name: "清洗",
        kind: "transform",
        columns: [],
        items: [{ ref: "{{清洗.count}}", name: "count", type: "数字", hint: "行数" }],
      },
    ]);
    expect(items[0].insert).toBe("{{清洗.count}}");
    expect(items[0].detail).toContain("行数");
  });
});

describe("上游 → SQL 里的表和列", () => {
  it("表名和列名都加引号——中文列名不加引号在 SQL 里是语法错", () => {
    const items = fromTables([
      { label: "取数（HTTP）", name: "取数", kind: "http", columns: ["实体编码"], items: [] },
    ]);
    expect(items[0].insert).toBe('"取数"');
    expect(items[1].insert).toBe('"实体编码"');
  });
});

describe("搜索", () => {
  const items = fromShape(shape);
  it("名字和完整写法都能命中", () => {
    expect(filterTree(items, "rows").map((i) => i.id)).toContain("$.data.rows");
    expect(filterTree(items, "$.data.tot").map((i) => i.id)).toEqual(["$.data.total"]);
  });
  it("空词给全部", () => {
    expect(filterTree(items, "  ")).toHaveLength(items.length);
  });
});
