import { describe, it, expect } from "vitest";
import type { SemanticModelDraft } from "./contracts.gen";
import type { NativeObject } from "./semantic-model";
import {
  defaultMultiViewModel,
  defaultViewModel,
  expandWildcard,
  exposedMembers,
  readView,
  setIncluded,
  suggestViewName,
  viewTree,
  writeView,
  type TreeNode,
} from "./semantic-view";

const cube = (name: string, joins: string[], members: NativeObject = {}): NativeObject => ({
  name,
  dimensions: [
    { name: "id", sql: '{CUBE}."id"', type: "number", primary_key: true },
    { name: "name", sql: '{CUBE}."name"', type: "string" },
  ],
  measures: [{ name: "count", type: "count" }],
  joins: joins.map((target) => ({ name: target, relationship: "many_to_one", sql: "x" })),
  ...members,
});
const model = (cubes: NativeObject[], views: NativeObject[] = []): SemanticModelDraft => ({
  id: "m",
  name: "m",
  native: { cubes, views },
  bindings: {},
  layout: {},
});
const paths = (node: TreeNode): string[] => [node.joinPath, ...node.children.flatMap(paths)];

describe("路径树", () => {
  it("菱形里同一张表经两条路径出现两次，每一跳带基数", () => {
    const tree = viewTree(
      model([cube("a", ["b", "c"]), cube("b", ["d"]), cube("c", ["d"]), cube("d", [])]),
      "a",
    );
    expect(paths(tree)).toEqual(["a", "a.b", "a.b.d", "a.c", "a.c.d"]);
    expect(tree.relationship).toBeNull();
    expect(tree.children[0].relationship).toBe("many_to_one");
  });

  it("环不会无限展开，逆向和指向不存在的表的边不走", () => {
    const tree = viewTree(
      model([cube("a", ["b", "ghost"]), cube("b", ["c", "a"]), cube("c", ["b"])]),
      "a",
    );
    expect(paths(tree)).toEqual(["a", "a.b", "a.b.c"]);
    expect(paths(viewTree(model([cube("a", ["b"]), cube("b", [])]), "b"))).toEqual(["b"]);
  });
});

describe("对外名称", () => {
  it("跨类型重名也算冲突（Cube 1.7.8 只查同类型）", () => {
    const draft = model([
      cube("orders", ["customers"], {
        measures: [{ name: "total", type: "sum", sql: '{CUBE}."amount"' }],
      }),
      cube("customers", [], {
        dimensions: [{ name: "total", sql: '{CUBE}."label"', type: "string" }],
      }),
    ]);
    const view = {
      name: "v",
      cubes: [
        { join_path: "orders", includes: ["total"] },
        { join_path: "orders.customers", includes: ["total"] },
      ],
    };
    const { collisions } = exposedMembers(draft, view);
    expect(collisions).toHaveLength(1);
    expect(collisions[0].exposed).toBe("total");
    expect(collisions[0].members.map((m) => m.kind)).toEqual(["measure", "dimension"]);
  });

  it("前缀用路径 alias 或终点表名，成员 alias 也会被加前缀", () => {
    const draft = model([cube("orders", ["customers"]), cube("customers", [])]);
    const view = {
      cubes: [
        { join_path: "orders", includes: ["name", { name: "count", alias: "orders_n" }] },
        { join_path: "orders.customers", prefix: true, includes: ["name", "missing"] },
        {
          join_path: "orders.customers",
          prefix: true,
          alias: "buyer",
          includes: [{ name: "name", alias: "nm" }],
        },
      ],
    };
    const { members, collisions } = exposedMembers(draft, view);
    expect(members.map((m) => m.exposed)).toEqual([
      "name",
      "orders_n",
      "customers_name",
      "buyer_nm",
    ]);
    expect(collisions).toEqual([]);
  });

  it("通配减去 excludes；expandWildcard 展开后暴露集合不变", () => {
    const draft = model([cube("orders", [])]);
    const view = {
      name: "v",
      title: "销售",
      cubes: [{ join_path: "orders", includes: "*", excludes: ["id"] }],
    };
    const before = exposedMembers(draft, view).members.map((m) => m.exposed);
    expect(before).toEqual(["name", "count"]);
    const expanded = expandWildcard(draft, view);
    expect(expanded).toEqual({
      name: "v",
      title: "销售",
      cubes: [{ join_path: "orders", includes: ["name", "count"] }],
    });
    expect(exposedMembers(draft, expanded).members.map((m) => m.exposed)).toEqual(before);
    expect(readView(draft, expanded).ok).toBe(true);
  });
});

describe("读写视图", () => {
  const draft = model([cube("orders", ["customers"]), cube("customers", [])]);
  it.each([
    [{ cubes: [{ join_path: "orders", includes: "*" }] }, "wildcard"],
    [{ cubes: [{ join_path: "orders", includes: ["name"], excludes: ["id"] }] }, "excludes"],
    [{ cubes: [{ join_path: "orders", includes: ["name"] }], folders: [{ name: "f" }] }, "folders"],
    [{ cubes: [{ includes: ["name"] }] }, "invalid"],
    [{ cubes: [{ join_path: "orders", includes: [1] }] }, "invalid"],
    [{ cubes: "orders" }, "invalid"],
  ])("编辑器表达不了的视图：%j → %s", (view, reason) => {
    const result = readView(draft, view);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe(reason);
  });

  it("多事实视图（多个根）也读得出：根按第一次出现的顺序（原来只能去代码模式）", () => {
    const read = readView(draft, {
      cubes: [
        { join_path: "orders", includes: ["count"] },
        { join_path: "customers", includes: ["name"] },
        { join_path: "orders.customers", includes: ["id"] },
      ],
    });
    expect(read.ok && read.model.roots).toEqual(["orders", "customers"]);
  });

  it("读出根和路径；删表后留下的空视图读成空根", () => {
    expect(
      readView(draft, {
        cubes: [
          { join_path: "orders", includes: ["name", { name: "count", alias: "n" }] },
          { join_path: "orders.customers", prefix: true, includes: ["name"] },
        ],
      }),
    ).toEqual({
      ok: true,
      model: {
        roots: ["orders"],
        paths: [
          {
            joinPath: "orders",
            prefix: false,
            includes: [{ name: "name" }, { name: "count", alias: "n" }],
          },
          { joinPath: "orders.customers", prefix: true, includes: [{ name: "name" }] },
        ],
      },
    });
    expect(readView(draft, { name: "v", cubes: [] })).toEqual({
      ok: true,
      model: { roots: [], paths: [] },
    });
  });

  it("写回：只输出勾了成员的路径，永不写 *，保留编辑器不认识的属性", () => {
    const view = {
      name: "v",
      title: "销售",
      public: true,
      cubes: [
        {
          join_path: "orders.customers",
          alias: "buyer",
          includes: [{ name: "name", title: "客户名" }],
        },
      ],
    };
    const written = writeView(view, {
      roots: ["orders"],
      paths: [
        { joinPath: "orders", prefix: false, includes: [{ name: "*" }, { name: "count" }] },
        {
          joinPath: "orders.customers",
          prefix: true,
          includes: [{ name: "name" }, { name: "id", alias: "cid" }],
        },
        { joinPath: "orders.customers.x", prefix: true, includes: [] },
      ],
    });
    expect(written).toEqual({
      name: "v",
      title: "销售",
      public: true,
      cubes: [
        { join_path: "orders", includes: ["count"] },
        {
          join_path: "orders.customers",
          alias: "buyer",
          prefix: true,
          includes: [
            { name: "name", title: "客户名" },
            { name: "id", alias: "cid" },
          ],
        },
      ],
    });
    expect(JSON.stringify(written)).not.toContain('"*"');
  });

  it("新视图默认勾根表非主键维度和全部度量，名字建议 <根>_view", () => {
    expect(defaultViewModel(draft, "orders")).toEqual({
      roots: ["orders"],
      paths: [
        { joinPath: "orders", prefix: false, includes: [{ name: "name" }, { name: "count" }] },
      ],
    });
    expect(suggestViewName(draft, "orders")).toBe("orders_view");
    expect(suggestViewName(model([cube("orders", [])], [{ name: "orders_view" }]), "orders")).toBe(
      "orders_view_2",
    );
  });
});

describe("新建多事实视图", () => {
  it("第一个根照单根的默认；后面的事实表带度量、维度表带非主键维度；和前面重名的加别名「表名_字段」", () => {
    const facts = model([
      cube("orders", ["customers"], {
        measures: [
          { name: "count", type: "count" },
          { name: "amount_sum", type: "sum" },
        ],
      }),
      cube("refunds", ["customers"], {
        measures: [
          { name: "count", type: "count" },
          { name: "refund_sum", type: "sum" },
        ],
      }),
      cube("customers", [], { measures: [] }),
    ]);
    expect(defaultMultiViewModel(facts, ["orders", "refunds", "customers"])).toEqual({
      roots: ["orders", "refunds", "customers"],
      paths: [
        {
          joinPath: "orders",
          prefix: false,
          includes: [{ name: "name" }, { name: "count" }, { name: "amount_sum" }],
        },
        {
          joinPath: "refunds",
          prefix: false,
          includes: [{ name: "count", alias: "refunds_count" }, { name: "refund_sum" }],
        },
        {
          joinPath: "customers",
          prefix: false,
          includes: [{ name: "name", alias: "customers_name" }],
        },
      ],
    });

    expect(defaultMultiViewModel(facts, ["orders"])).toEqual(defaultViewModel(facts, "orders"));
  });
});

describe("批量勾选视图字段（一个一个点太慢）", () => {
  it("一次勾上一组：已勾的原样保留（别名不丢），没勾的追加在后面", () => {
    const includes = [{ name: "a", alias: "x" }];
    expect(setIncluded(includes, ["a", "b", "c"], true)).toEqual([
      { name: "a", alias: "x" },
      { name: "b" },
      { name: "c" },
    ]);
  });

  it("一次去掉一组，组外的不动", () => {
    const includes = [{ name: "a" }, { name: "b", alias: "y" }, { name: "c" }];
    expect(setIncluded(includes, ["a", "c"], false)).toEqual([{ name: "b", alias: "y" }]);
  });
});
