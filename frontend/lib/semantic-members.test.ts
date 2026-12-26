import { describe, expect, it } from "vitest";

import type { SemanticModelDraft } from "./contracts.gen";
import { cubes, objects, type NativeObject } from "./semantic-model";
import {
  addMembersToView,
  convertMembers,
  memberReferences,
  newMeasure,
  patchMembers,
  rangeSelect,
  removeMembers,
  viewFieldsUsing,
  viewTargets,
  visibleSelection,
} from "./semantic-members";

const draft: SemanticModelDraft = {
  id: "m",
  name: "示例",
  bindings: {},
  layout: {},
  native: {
    cubes: [
      {
        name: "orders",
        dimensions: [
          { name: "id", sql: '{CUBE}."id"', type: "string", primary_key: true },
          { name: "region", sql: '{CUBE}."region"', type: "string" },
        ],
        measures: [
          { name: "n", type: "count" },
          { name: "amount_sum", type: "sum", sql: '{CUBE}."amount"' },
          { name: "rows_x", type: "count", public: false },
        ],
      },
      { name: "lonely", dimensions: [{ name: "k", sql: "{CUBE}.k", type: "string" }] },
    ],
    views: [
      { name: "sales", title: "销售", cubes: [{ join_path: "orders", includes: ["region", "n"] }] },
      { name: "all", cubes: [{ join_path: "orders", includes: "*" }] },
    ],
  },
};

const cube = (d: SemanticModelDraft, name: string) => cubes(d).find((c) => c.name === name)!;
const member = (d: SemanticModelDraft, kind: string, name: string) =>
  objects(cube(d, "orders")[kind]).find((m) => m.name === name) as NativeObject;
const includes = (d: SemanticModelDraft, view: string) =>
  objects(objects(d.native?.views).find((v) => v.name === view)?.cubes)[0]?.includes;

describe("批量改成员", () => {
  it("改类型跳过主键，并报出跳过了谁", () => {
    const { draft: next, skipped } = patchMembers(draft, "orders", "dimensions", ["id", "region"], {
      type: "number",
    });
    expect(member(next, "dimensions", "region").type).toBe("number");
    expect(member(next, "dimensions", "id").type).toBe("string");
    expect(skipped).toEqual(["id"]);
  });

  it("公开 / 隐藏不受主键限制", () => {
    const { draft: next, skipped } = patchMembers(draft, "orders", "dimensions", ["id"], {
      public: false,
    });
    expect(member(next, "dimensions", "id").public).toBe(false);
    expect(skipped).toEqual([]);
  });

  it("删除成员连带从视图里去掉，主键留着", () => {
    const { draft: next, skipped } = removeMembers(draft, "orders", "measures", ["n"]);
    expect(objects(cube(next, "orders").measures).map((m) => m.name)).toEqual([
      "amount_sum",
      "rows_x",
    ]);
    expect(includes(next, "sales")).toEqual(["region"]);
    expect(includes(next, "all")).toBe("*");
    expect(skipped).toEqual([]);
    const pk = removeMembers(draft, "orders", "dimensions", ["id", "region"]);
    expect(objects(cube(pk.draft, "orders").dimensions).map((m) => m.name)).toEqual(["id"]);
    expect(pk.skipped).toEqual(["id"]);
  });

  it("删除成员也从多事实视图（多个根）里去掉：原来读不了多根视图就跳过，留下引用不存在的成员", () => {
    const multi: SemanticModelDraft = {
      ...draft,
      native: {
        ...draft.native,
        views: [
          {
            name: "mf",
            cubes: [
              { join_path: "orders", includes: ["n", "region"] },
              { join_path: "customers", includes: ["name"] },
            ],
          },
        ],
      },
    };
    const { draft: next } = removeMembers(multi, "orders", "measures", ["n"]);
    expect(objects(next.native?.views)[0].cubes).toEqual([
      { join_path: "orders", includes: ["region"] },
      { join_path: "customers", includes: ["name"] },
    ]);
  });

  it("维度转成度量：数值求和、日期取最大、其余去重计数；新成员顶替视图里旧成员的位置，主键跳过", () => {
    const withCols: SemanticModelDraft = {
      ...draft,
      native: {
        ...draft.native,
        cubes: [
          {
            ...cube(draft, "orders"),
            dimensions: [
              ...objects(cube(draft, "orders").dimensions),
              { name: "qty", sql: '{CUBE}."qty"', type: "number", title: "数量" },
              { name: "paid_at", sql: '{CUBE}."paid_at"', type: "time" },
            ],
          },
          cube(draft, "lonely"),
        ],
        views: [{ name: "sales", cubes: [{ join_path: "orders", includes: ["region", "qty"] }] }],
      },
    };
    const { draft: next, skipped } = convertMembers(withCols, "orders", "dimensions", [
      "qty",
      "paid_at",
      "region",
      "id",
    ]);
    expect(skipped).toEqual(["id"]);
    expect(objects(cube(next, "orders").dimensions).map((d) => d.name)).toEqual(["id"]);
    const measures = objects(cube(next, "orders").measures);
    expect(measures.slice(-3).map((m) => [m.name, m.type, m.sql])).toEqual([
      ["qty_sum", "sum", '{CUBE}."qty"'],
      ["paid_at_max", "max", '{CUBE}."paid_at"'],
      ["region_distinct", "count_distinct", '{CUBE}."region"'],
    ]);
    expect(measures.find((m) => m.name === "qty_sum")?.title).toBe("数量 求和");
    expect(includes(next, "sales")).toEqual(["region_distinct", "qty_sum"]);
  });

  it("度量转成维度：只认直接对一列求和 / 平均 / 最值 / 去重的；被别的度量引用的、算行数的跳过", () => {
    const withRef: SemanticModelDraft = {
      ...draft,
      native: {
        ...draft.native,
        cubes: [
          {
            ...cube(draft, "orders"),
            measures: [
              ...objects(cube(draft, "orders").measures),
              { name: "share", type: "number", sql: "{amount_sum} / NULLIF({n}, 0)" },
            ],
          },
          cube(draft, "lonely"),
        ],
      },
    };
    const { draft: next, skipped } = convertMembers(withRef, "orders", "measures", [
      "amount_sum",
      "n",
      "rows_x",
    ]);
    expect(skipped).toEqual(["amount_sum", "n", "rows_x"]);
    const free = convertMembers(draft, "orders", "measures", ["amount_sum"]);
    expect(free.skipped).toEqual([]);
    expect(objects(cube(free.draft, "orders").dimensions).at(-1)).toEqual({
      name: "amount",
      sql: '{CUBE}."amount"',
      type: "number",
    });
    expect(next).toBe(withRef);
  });

  it("删除前列出会从视图里消失的字段", () => {

    expect(viewFieldsUsing(draft, "orders", ["n", "amount_sum"])).toEqual([
      "sales.n",
      "all.n",
      "all.amount_sum",
    ]);
  });

  it("能加入哪些视图：通配视图和没有这张表的视图说明原因", () => {
    expect(viewTargets(draft, "orders")).toEqual([
      { view: "sales", title: "销售", reason: "" },
      { view: "all", title: "all", reason: "unreadable", message: expect.any(String) },
    ]);
    expect(viewTargets(draft, "lonely").map((t) => t.reason)).toEqual(["no_path", "unreadable"]);
  });

  it("加入视图：追加到这张表的路径上，已有的不重复", () => {
    const next = addMembersToView(draft, "sales", "orders", ["n", "amount_sum"]);
    expect(includes(next, "sales")).toEqual(["region", "n", "amount_sum"]);
  });
});

describe("表格选择", () => {
  it("Shift 连选从上一次点的行到这一行", () => {
    expect([...rangeSelect(["a", "b", "c", "d"], "b", "d", new Set(["a"]))].sort()).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
    expect([...rangeSelect(["a", "b"], null, "b", new Set())]).toEqual(["b"]);
  });

  it("表头勾选只动当前可见的行：收起的不公开成员不会被一起选上", () => {
    const once = visibleSelection(["a", "b"], new Set(["a", "x"]));
    expect([...once].sort()).toEqual(["a", "b", "x"]);
    expect([...visibleSelection(["a", "b"], once)]).toEqual(["x"]);
  });
});

describe("新建度量", () => {
  it("对一列求和：名字是 列_sum，显示名用列的中文名，重名往后编号", () => {
    expect(
      newMeasure({ type: "sum", column: "amount", label: "成交金额", taken: new Set() }),
    ).toEqual({ name: "amount_sum", title: "成交金额 求和", type: "sum", sql: '{CUBE}."amount"' });
    expect(
      newMeasure({ type: "sum", column: "amount", label: "", taken: new Set(["amount_sum"]) }).name,
    ).toBe("amount_sum_2");
  });

  it("不选列的计数就是数行数：没有 SQL", () => {
    expect(newMeasure({ type: "count", taken: new Set(["count"]) })).toEqual({
      name: "count_2",
      title: "计数",
      type: "count",
    });
  });

  it("自定义表达式先建一个空的，名字 measure", () => {
    expect(newMeasure({ type: "number", taken: new Set() })).toEqual({
      name: "measure",
      type: "number",
      sql: "",
    });
  });
});

describe("表达式里能引用的东西（敲 { 补全）", () => {
  it('本表的列插成 {CUBE}."列"、带备注；本表别的成员插成 {名字}；不列自己', () => {
    const refs = memberReferences(
      [
        { column: "amount", type: "decimal", precision: 18, scale: 2, description: "成交金额" },
        { column: "order date", type: "date" },
      ],
      [
        { name: "amount_sum", title: "金额合计", kind: "measures" },
        { name: "region", kind: "dimensions" },
        { name: "self", kind: "measures" },
      ],
      "self",
    );

    expect(refs).toEqual([
      {
        label: "{CUBE}.amount",
        match: "{amount}",
        apply: '{CUBE}."amount"',
        detail: "成交金额",
        type: "property",
      },
      {
        label: "{CUBE}.order date",
        match: "{order date}",
        apply: '{CUBE}."order date"',
        detail: "",
        type: "property",
      },
      {
        label: "{amount_sum}",
        match: "{amount_sum}",
        apply: "{amount_sum}",
        detail: "金额合计",
        type: "variable",
      },
      { label: "{region}", match: "{region}", apply: "{region}", detail: "", type: "variable" },
    ]);
  });
});
