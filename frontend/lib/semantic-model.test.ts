import { describe, it, expect } from "vitest";
import {
  pairTwoWayJoins,
  softenUnpublished,
  describeMember,
  addCube,
  addCubeFromCandidate,
  addCubeFromWarehouse,
  arrangeCubes,
  duplicateAsRole,
  identifierFrom,
  inferRelationship,
  issueTarget,
  joinSql,
  keepLineage,
  latestCandidate,
  liveBindings,
  memberColumn,
  missingBindings,
  splitUnpublished,
  parseJoinKeys,
  patchCube,
  removeCube,
  removeView,
  objects,
  renameCube,
  renameMember,
  reverseJoin,
  uniqueName,
  upsertJoin,
  viewsUsingCube,
  type NativeObject,
  draftSource,
} from "./semantic-model";
import type { CollectionTableCandidate, DatasetSpec, SemanticModelDraft } from "./contracts.gen";
import { modelIds } from "./lineage";

const draft: SemanticModelDraft = {
  id: "demo",
  name: "示例",
  native: { cubes: [], views: [] },
  bindings: {},
  layout: {},
};
const dataset: DatasetSpec = {
  id: "orders",
  name: "订单",
  primary_key: ["id"],
  columns: [
    { column: "id", type: "integer", nullable: false },
    { column: "amount", type: "decimal", precision: 38, scale: 6, label: "金额" },
  ],
};
const cubeList = (d: SemanticModelDraft) => d.native!.cubes as NativeObject[];
const viewList = (d: SemanticModelDraft) => d.native!.views as NativeObject[];
const cubeOf = (d: SemanticModelDraft, name: string) => cubeList(d).find((c) => c.name === name)!;

describe("加表", () => {
  it("主键列生成维度、金额列默认求和成度量，附带 count 度量，同表可多次绑定", () => {
    const a = addCube(addCube(draft, dataset), dataset);
    expect(Object.keys(a.bindings!)).toEqual(["orders", "orders_2"]);
    const cube = cubeList(a)[0];
    expect(cube.measures).toEqual([
      { name: "count", type: "count" },
      { name: "amount_sum", title: "金额 求和", type: "sum", sql: '{CUBE}."amount"' },
    ]);
    expect(cube.dimensions).toContainEqual({
      name: "id",
      sql: '{CUBE}."id"',
      type: "number",
      primary_key: true,
    });
  });

  it("数据集绑定保留准备修订和快照，不降级成裸表绑定", () => {
    const binding = {
      collection_id: "prepared",
      definition_revision: 3,
      table_id: "orders",
      version: "v1",
    };
    const model = addCube(draft, dataset, binding);
    expect(model.bindings?.orders).toEqual(binding);
    expect(model.bindings?.orders.dataset_id).toBeUndefined();
  });

  const candidate = (name: string, tableId: string): CollectionTableCandidate => ({
    available: true,
    collection_id: "sales",
    collection_name: "销售",
    columns: [],
    definition_revision: 5,
    grain: ["id"],
    name,
    storage_mode: "materialized",
    table_id: tableId,
    version: "v9",

    dataset: {
      ...dataset,
      id: "ta_int_3fa9c0ffee",
      name,
      columns: [
        { column: "id", type: "integer", nullable: false },
        { column: "count", type: "integer", description: "件数" },
      ],
    },
  });

  it("全中文的表名、编码又是旧的随机串（t_<32 位十六进制>）：cube 名用 table，不把那串怪字符带进视图", () => {
    const hash = "t_99b9b9abadbc4688a00c0873bcf9af56";
    const a = addCubeFromCandidate(draft, candidate("日历表", hash));
    const b = addCubeFromCandidate(a, candidate("订单表", "t_" + "0123456789abcdef".repeat(2)));
    expect(cubeList(a)[0].name).toBe("table");
    expect(cubeList(a)[0].title).toBe("日历表");
    expect(cubeList(b)[1].name).toBe("table_2");

    const made = candidate("指标明细", "ws_assetkongjian_k3f9_tbl_zhibiaomingxi_7x2m");
    expect(cubeList(addCubeFromCandidate(draft, made))[0].name).toBe("zhibiaomingxi");
    expect(cubeList(addCubeFromCandidate(draft, candidate("日历表", "calendar")))[0].name).toBe(
      "calendar",
    );
  });

  it("表入口：cube 名用入口名，全中文时退回 table_id；version 为 null；count 度量不和列撞名", () => {
    const a = addCubeFromCandidate(draft, candidate("Order Header", "t_orders"));
    expect(cubeList(a)[0].name).toBe("Order_Header");
    const b = addCubeFromCandidate(a, candidate("订单", "t_orders"));
    const cube = cubeList(b)[1];
    expect(cube.name).toBe("t_orders");
    expect(cube.title).toBe("订单");
    expect(JSON.stringify(b)).not.toContain('"ta_int_');
    expect(b.bindings?.t_orders).toEqual({
      collection_id: "sales",
      definition_revision: 5,
      table_id: "t_orders",
      version: null,
    });

    expect(cube.measures).toEqual([
      { name: "count", type: "count" },
      {
        name: "count_sum",
        title: "件数 求和",
        type: "sum",
        sql: '{CUBE}."count"',
        description: "件数",
      },
    ]);
  });

  it("加表时先分好维度和度量（像 Tableau、Power BI 数值列默认汇总）：编码、主键、日期部件、标记留作维度，比率取平均", () => {
    const columns = [
      { column: "id", type: "integer" as const, nullable: false },
      { column: "park_code", type: "string" as const },
      { column: "area", type: "decimal" as const, label: "面积" },
      { column: "entity_id", type: "integer" as const },
      { column: "year", type: "integer" as const },
      { column: "same_store_flag", type: "integer" as const },
      { column: "occupancy_rate_kpi310", type: "decimal" as const },
      { column: "created_at", type: "timestamp" as const },
      { column: "biz_date", type: "date" as const },
      { column: "is_active", type: "boolean" as const },
    ];
    const next = addCubeFromCandidate(draft, {
      ...candidate("园区", "parks"),
      dataset: { ...candidate("园区", "parks").dataset!, columns },
    });
    const cube = cubeList(next)[0] as unknown as {
      dimensions: { name: string; type: string }[];
      measures: { name: string; type: string; title?: string }[];
    };
    expect(cube.dimensions.map((d) => [d.name, d.type])).toEqual([
      ["id", "number"],
      ["park_code", "string"],
      ["entity_id", "number"],
      ["year", "number"],
      ["same_store_flag", "number"],
      ["created_at", "time"],
      ["biz_date", "time"],
      ["is_active", "boolean"],
    ]);
    expect(cube.measures.map((m) => [m.name, m.type, m.title])).toEqual([
      ["count", "count", undefined],
      ["area_sum", "sum", "面积 求和"],
      ["occupancy_rate_kpi310_avg", "avg", "occupancy_rate_kpi310 平均"],
    ]);
  });

  it("新表落在网格空位，不会一路往右排成一行", () => {
    let model = draft;
    for (let i = 0; i < 5; i++) model = addCube(model, dataset);
    const spots = Object.values(model.layout!).map((p) => `${p.x},${p.y}`);
    expect(new Set(spots).size).toBe(5);
    expect(Math.max(...Object.values(model.layout!).map((p) => p.x!))).toBeLessThan(1100);
    expect(addCube(draft, dataset, undefined, { x: 5, y: 6 }).layout!.orders).toEqual({
      x: 5,
      y: 6,
      role: "",
    });
  });
});

describe("命名", () => {
  it("identifierFrom 清洗成标识符，没有字母时用 fallback", () => {
    expect(identifierFrom("Order Header-2024", "x")).toBe("Order_Header_2024");
    expect(identifierFrom("2024 sales", "x")).toBe("_2024_sales");
    expect(identifierFrom("订单明细", "orders")).toBe("orders");
    expect(identifierFrom("订单_2", "orders")).toBe("orders");
  });

  it("uniqueName 同时避开 cube 名和视图名", () => {
    const model = addCube(draft, dataset);
    model.native!.views = [{ name: "orders_2", cubes: [] }];
    expect(uniqueName(model, "orders")).toBe("orders_3");
    expect(uniqueName(model, "customers")).toBe("customers");
  });
});

describe("关联条件解析", () => {
  it.each([
    ['{CUBE}."owner" = {people}."id"', [{ source: "owner", target: "id" }]],
    ['{people}."id" = {orders}."owner"', [{ source: "owner", target: "id" }]],
    ["{CUBE}.owner = {people}.id", [{ source: "owner", target: "id" }]],
    ['{CUBE}."we""ird" = {people}."i""d"', [{ source: 'we"ird', target: 'i"d' }]],
    [
      '{CUBE}."region" = {people}."region" AND {orders}.owner = {people}."id"',
      [
        { source: "region", target: "region" },
        { source: "owner", target: "id" },
      ],
    ],
    [
      "  {people}.region={CUBE}.region and {people}.id = {CUBE}.owner ",
      [
        { source: "region", target: "region" },
        { source: "owner", target: "id" },
      ],
    ],
  ])("%s", (sql, expected) => {
    expect(parseJoinKeys(sql, "orders", "people")).toEqual(expected);
  });

  it.each([
    '{CUBE}."a" = {people}."b" OR {CUBE}."c" = {people}."d"',
    'lower({CUBE}."a") = {people}."b"',
    '({CUBE}."a" = {people}."b")',
    '{CUBE}."a" = {people}."b" AND',
    '{other}."a" = {people}."b"',
    '{CUBE}."a" = {CUBE}."b"',
    '{CUBE}."a" = 1',

    '{CUBE}."" = {people}."b"',

    "{CUBE}.a = {people}.band {CUBE}.c = {people}.d",
    "{CUBE}.a = {people}.bAND{CUBE}.c = {people}.d",
    "",
  ])("解析不了：%s", (sql) => {
    expect(parseJoinKeys(sql, "orders", "people")).toBeNull();
  });

  it("joinSql 源一侧写 {CUBE}，能和 parseJoinKeys 往返", () => {
    const pairs = [
      { source: "region", target: "region" },
      { source: 'we"ird', target: "id" },
    ];
    const sql = joinSql("people", pairs);
    expect(sql).toBe('{CUBE}."region" = {people}."region" AND {CUBE}."we""ird" = {people}."id"');
    expect(parseJoinKeys(sql, "orders", "people")).toEqual(pairs);
  });

  it("memberColumn 只认直接列引用", () => {
    expect(memberColumn('{CUBE}."a""b"')).toBe('a"b');
    expect(memberColumn("{CUBE}.amount")).toBe("amount");
    expect(memberColumn('sum({CUBE}."amount")')).toBeNull();
    expect(memberColumn('{orders}."amount"')).toBeNull();
    expect(memberColumn(undefined)).toBeNull();
    expect(memberColumn('{CUBE}.""')).toBeNull();
  });
});

describe("基数推断", () => {
  const pair = (source: string, target: string) => ({ source, target });
  it("目标覆盖完整主键 → 多对一", () => {
    expect(inferRelationship(["id"], ["id"], [pair("customer_id", "id")])).toEqual({
      relationship: "many_to_one",
      missingTargetPk: [],
    });
  });
  it("两侧都覆盖完整主键 → 一对一", () => {
    expect(inferRelationship(["id"], ["id"], [pair("id", "id")]).relationship).toBe("one_to_one");
  });
  it("只有源一侧覆盖完整主键 → 一对多（明细表复合主键的一部分也算这类）", () => {
    expect(
      inferRelationship(["id"], ["order_id", "line_no"], [pair("id", "order_id")]).relationship,
    ).toBe("one_to_many");
  });
  it("目标列只是复合主键的一部分 → 先填多对一，并列出缺的列", () => {
    expect(inferRelationship(["id"], ["region", "id"], [pair("customer_id", "id")])).toEqual({
      relationship: "many_to_one",
      missingTargetPk: ["region"],
    });

    expect(
      inferRelationship(["id"], ["region", "id"], [pair("customer_id", "id"), pair("nm", "name")]),
    ).toEqual({ relationship: "many_to_one", missingTargetPk: ["region"] });
  });
  it("两侧都没覆盖 → 留空", () => {
    expect(inferRelationship(["id"], ["id"], [pair("name", "name")])).toEqual({
      relationship: null,
      missingTargetPk: [],
    });
  });
});

function joinedModel(): SemanticModelDraft {
  const customers: DatasetSpec = { ...dataset, id: "customers", name: "customers" };
  let model = addCube(addCube(draft, dataset), customers);
  model = patchCube(model, "orders", {
    dimensions: [
      ...(cubeOf(model, "orders").dimensions as NativeObject[]),

      { name: "amount", sql: '{CUBE}."amount"', type: "number" },
      { name: "net", sql: "{amount} - {CUBE.amount} + {orders.amount}", type: "number" },
    ],
    measures: [
      { name: "count", type: "count", drill_members: ["amount", "CUBE.id"] },
      { name: "total", type: "sum", sql: "{amount}" },
    ],
    pre_aggregations: [
      { name: "r", type: "rollup", measures: ["CUBE.count"], dimensions: ["amount"] },
    ],
    joins: [
      {
        name: "customers",
        relationship: "many_to_one",
        sql: joinSql("customers", [{ source: "id", target: "id" }]),
      },
    ],
  });
  model = patchCube(model, "customers", {
    dimensions: [
      ...(cubeOf(model, "customers").dimensions as NativeObject[]),
      { name: "amount", sql: '{CUBE}."amount"', type: "number" },
      { name: "order_amount", sql: "{orders.amount} + {amount}", type: "number" },
      { name: "via", sql: '{orders}."id" + {orders_x}."id"', type: "number" },
    ],
  });
  return {
    ...model,
    native: {
      ...model.native,
      views: [
        {
          name: "v",
          cubes: [
            { join_path: "orders", includes: ["amount", { name: "count", alias: "n" }] },
            { join_path: "orders.customers", prefix: true, includes: ["amount"] },
          ],
        },
      ],
    },
  };
}

describe("改名级联", () => {
  it("renameCube 改绑定、布局、别的表的 joins、{旧名} 引用和视图路径", () => {
    const model = patchCube(joinedModel(), "customers", {
      joins: [{ name: "orders", relationship: "one_to_many", sql: '{CUBE}."id" = {orders}."id"' }],
    });
    const renamed = renameCube(model, "orders", "sales");
    expect(Object.keys(renamed.bindings!)).toEqual(["sales", "customers"]);
    expect(Object.keys(renamed.layout!)).toEqual(["sales", "customers"]);
    expect(cubeOf(renamed, "sales")).toBeTruthy();
    const customers = cubeOf(renamed, "customers");
    expect((customers.joins as NativeObject[])[0]).toMatchObject({
      name: "sales",
      sql: '{CUBE}."id" = {sales}."id"',
    });
    const dims = customers.dimensions as NativeObject[];
    expect(dims.find((d) => d.name === "order_amount")!.sql).toBe("{sales.amount} + {amount}");

    expect(dims.find((d) => d.name === "via")!.sql).toBe('{sales}."id" + {orders_x}."id"');
    expect((viewList(renamed)[0].cubes as NativeObject[]).map((p) => p.join_path)).toEqual([
      "sales",
      "sales.customers",
    ]);
  });

  it("renameMember 改本表 {旧名}/{CUBE.旧名}、全局 {cube.旧名}、视图 includes、预聚合与 drill_members", () => {
    const renamed = renameMember(joinedModel(), "orders", "dimensions", "amount", "gross");
    const orders = cubeOf(renamed, "orders");
    const dims = orders.dimensions as NativeObject[];
    expect(dims.map((d) => d.name)).toContain("gross");
    expect(dims.find((d) => d.name === "net")!.sql).toBe("{gross} - {CUBE.gross} + {orders.gross}");
    expect((orders.measures as NativeObject[])[1].sql).toBe("{gross}");
    expect((orders.measures as NativeObject[])[0].drill_members).toEqual(["gross", "CUBE.id"]);
    expect((orders.pre_aggregations as NativeObject[])[0].dimensions).toEqual(["gross"]);

    const customerDims = cubeOf(renamed, "customers").dimensions as NativeObject[];
    expect(customerDims.find((d) => d.name === "order_amount")!.sql).toBe(
      "{orders.gross} + {amount}",
    );
    const paths = viewList(renamed)[0].cubes as NativeObject[];
    expect(paths[0].includes).toEqual(["gross", { name: "count", alias: "n" }]);

    expect(paths[1].includes).toEqual(["amount"]);
    expect(renameMember(joinedModel(), "orders", "measures", "count", "rows").native).toMatchObject(
      {
        views: [{ cubes: [{ includes: ["amount", { name: "rows", alias: "n" }] }, {}] }],
      },
    );
  });
});

describe("关联编辑", () => {
  it("reverseJoin 对调键对并翻转基数；反向已存在或条件解析不了时拒绝", () => {
    const model = joinedModel();
    const reversed = reverseJoin(model, "orders", "customers")!;
    expect(cubeOf(reversed, "orders").joins).toEqual([]);
    expect(cubeOf(reversed, "customers").joins).toEqual([
      { name: "orders", relationship: "one_to_many", sql: '{CUBE}."id" = {orders}."id"' },
    ]);
    expect(
      reverseJoin(upsertJoin(model, "customers", "orders", { sql: "x" }), "orders", "customers"),
    ).toBeNull();
    expect(
      reverseJoin(
        upsertJoin(model, "orders", "customers", { sql: "lower(x)" }),
        "orders",
        "customers",
      ),
    ).toBeNull();
  });

  it("删除表清理绑定、关联和经过它的路径，但保留视图本身（B10）", () => {
    const model = joinedModel();
    expect(viewsUsingCube(model, "customers")).toEqual(["v"]);
    const removed = removeCube(model, "orders");
    expect(Object.keys(removed.bindings!)).toEqual(["customers"]);
    expect(viewList(removed)).toEqual([{ name: "v", cubes: [] }]);
    const leaf = removeCube(model, "customers");
    expect(cubeOf(leaf, "orders").joins).toEqual([]);
    expect((viewList(leaf)[0].cubes as NativeObject[]).map((p) => p.join_path)).toEqual(["orders"]);
  });

  it("角色副本保留绑定和成员但不复制关联", () => {
    const copied = duplicateAsRole(joinedModel(), "orders")!;
    expect(copied.name).toBe("orders_copy");
    expect(copied.draft.bindings?.orders_copy).toEqual(copied.draft.bindings?.orders);
    expect(cubeOf(copied.draft, "orders_copy").joins).toEqual([]);
    expect(duplicateAsRole(joinedModel(), "missing")).toBeNull();
  });
});

it("issue path 定位到选中对象", () => {
  expect(issueTarget([])).toEqual({ kind: "model" });
  expect(issueTarget(["cubes", "orders", "binding"])).toEqual({ kind: "cube", name: "orders" });
  expect(issueTarget(["cubes", "orders", "measures", "total"])).toEqual({
    kind: "cube",
    name: "orders",
  });
  expect(issueTarget(["cubes", "orders", "joins", "customers"])).toEqual({
    kind: "join",
    source: "orders",
    target: "customers",
  });
  expect(issueTarget(["views", "v", "members", "amount"])).toEqual({ kind: "view", name: "v" });
});

it("一键整理按关联层级摆放、保留角色，节点高度按实际渲染行数（B15）", () => {
  const joined = joinedModel();
  joined.layout!.orders.role = "事实";
  const arranged = arrangeCubes(joined);
  expect(arranged.layout!.customers.x!).toBeGreaterThan(arranged.layout!.orders.x!);
  expect(arranged.layout!.orders.role).toBe("事实");
  const two = addCube(addCube(draft, dataset), dataset);
  const gap = (d: SemanticModelDraft) => d.layout!.orders_2.y! - d.layout!.orders.y!;
  expect(gap(arrangeCubes(two, { orders: 30 }))).toBeGreaterThan(gap(arrangeCubes(two)) + 500);
});

describe("describeMember", () => {
  const scenario = { sql: `{CUBE}."scenario" IN ('Plan', 'Won')` };
  const account = { sql: `{CUBE}."account" = 'AL17'` };
  it.each([
    [
      { name: "rows_AL17", type: "count", filters: [scenario, account] },
      "measures",
      "计数 · scenario IN ('Plan', 'Won') · account = 'AL17'",
    ],
    [
      { name: "value_AL17", type: "sum", sql: '{CUBE}."amount"', filters: [account] },
      "measures",
      "求和 amount · account = 'AL17'",
    ],
    [
      {
        name: "AL17",
        type: "number",
        sql: "CASE WHEN {rows_AL17} = 1 THEN {value_AL17} ELSE NULL END",
      },
      "measures",
      "由 rows_AL17、value_AL17 算出",
    ],
    [
      { name: "ratio", type: "number", sql: "{CUBE.a} / {orders.b}" },
      "measures",
      "由 a、orders.b 算出",
    ],
    [
      { name: "net", type: "sum", sql: '{CUBE}."gross" - {CUBE}.tax' },
      "measures",
      "求和 gross - tax",
    ],
    [{ name: "count", type: "count" }, "measures", "计数"],
    [{ name: "region", sql: '{CUBE}."region"', type: "string" }, "dimensions", "列 region"],
    [
      { name: "ym", sql: "date_trunc('month', {CUBE}.\"d\")", type: "time" },
      "dimensions",
      "date_trunc('month', d)",
    ],
  ] as const)("%j", (member, kind, expected) => {
    expect(describeMember(member as never, kind)).toBe(expected);
  });
});

describe("绑定按最新修订解析", () => {

  const candidate = (
    collection_id: string,
    table_id: string,
    definition_revision: number,
    available = true,
  ) => ({ collection_id, table_id, definition_revision, available }) as CollectionTableCandidate;
  const candidates = [candidate("sales", "orders", 3), candidate("sales", "orders", 1)];
  const withBindings = (bindings: SemanticModelDraft["bindings"]) => ({ ...draft, bindings });

  it("latestCandidate 不认绑定里的修订号，只按数据集和表入口取最新", () => {
    const binding = { collection_id: "sales", table_id: "orders", definition_revision: 1 };
    expect(latestCandidate(candidates, binding)?.definition_revision).toBe(3);
    expect(latestCandidate(candidates, { collection_id: "sales", table_id: "x" })).toBeUndefined();
    expect(latestCandidate(candidates, { dataset_id: "asset" } as never)).toBeUndefined();
    expect(latestCandidate(candidates, undefined)).toBeUndefined();
  });

  it("最新修订没有可用数据（发布在编译模型时失败、留下的修订）时取最新可用的那一版", () => {


    const stuck = [candidate("sales", "orders", 3, false), candidate("sales", "orders", 1)];
    const binding = { collection_id: "sales", table_id: "orders" };
    expect(latestCandidate(stuck, binding)?.definition_revision).toBe(1);
    expect(
      liveBindings({ orders: { ...binding, definition_revision: 1 } }, stuck)!.orders,
    ).toMatchObject({ definition_revision: 1 });

    const none = [candidate("sales", "orders", 3, false), candidate("sales", "orders", 1, false)];
    expect(latestCandidate(none, binding)?.definition_revision).toBe(3);
  });

  it("liveBindings 只把占位修订换成最新修订，候选里没有的和表资产绑定原样保留", () => {
    const bindings = {
      orders: { collection_id: "sales", table_id: "orders", definition_revision: 1 },
      ghost: { collection_id: "gone", table_id: "t", definition_revision: 1 },
      legacy: { dataset_id: "asset" },
    } as SemanticModelDraft["bindings"];
    const live = liveBindings(bindings, candidates)!;
    expect(live.orders.definition_revision).toBe(3);
    expect(live.ghost).toBe(bindings!.ghost);
    expect(live.legacy).toBe(bindings!.legacy);

    expect(liveBindings(bindings, undefined)).toBe(bindings);
  });

  it("missingBindings 只报找不到可用修订的数据集表；表资产绑定不算", () => {
    const missing = missingBindings(
      withBindings({
        orders: { collection_id: "sales", table_id: "orders", definition_revision: 1 },
        building: { collection_id: "sales", table_id: "pending", definition_revision: 1 },
        ghost: { collection_id: "gone", table_id: "t", definition_revision: 1 },
        legacy: { dataset_id: "asset" },
      } as SemanticModelDraft["bindings"]),
      [...candidates, candidate("sales", "pending", 2, false)],
    );
    expect(missing).toEqual([
      { cube: "building", collection_id: "sales", table_id: "pending" },
      { cube: "ghost", collection_id: "gone", table_id: "t" },
    ]);
  });

  it("草稿里有、还没发布的数据集不算缺失（导入后模型报「缺失数据集」，其实只是还没发布）", () => {
    const missing = [
      { cube: "a", collection_id: "imported", table_id: "t1" },
      { cube: "b", collection_id: "imported__1a2b3c4d", table_id: "t2" },
      { cube: "c", collection_id: "gone", table_id: "t3" },
    ];
    const split = splitUnpublished(missing, new Set(["imported"]));
    expect(split.unpublished.map((m) => m.cube)).toEqual(["a", "b"]);
    expect(split.missing.map((m) => m.cube)).toEqual(["c"]);
  });
});



describe("数仓直连", () => {
  const source = {
    registration_id: "reg-1",
    schema_name: "dw",
    table: "fact_valuation",
    columns: [
      { column: "id", type: "integer" as const, nullable: true },
      { column: "amount", type: "decimal" as const, nullable: true },
    ],
    primary_key: ["id"],
  };

  it("加表：绑定存登记、表、主键、列；成员沿用 PG 写法，由后端改写成反引号", () => {
    const next = addCubeFromWarehouse(draft, source);
    const cube = cubeList(next)[0];
    expect(cube.name).toBe("fact_valuation");
    expect(next.bindings?.fact_valuation).toEqual({
      registration_id: "reg-1",
      schema_name: "dw",
      table: "fact_valuation",
      primary_key: ["id"],
      columns: source.columns,
    });
    expect(
      (cube.dimensions as { name: string; sql: string; primary_key?: boolean }[])[0],
    ).toMatchObject({
      name: "id",
      sql: '{CUBE}."id"',
      primary_key: true,
    });
  });

  it("用 SQL 加表：绑定存 SQL 不存表名，cube 名取起的名字（2026-10-23 spec）", () => {
    const sql = "SELECT id, amount FROM dw.fact WHERE dt >= '2026-01-01'";
    const next = addCubeFromWarehouse(draft, {
      registration_id: "reg-1",
      schema_name: "",
      sql,
      name: "fact_recent",
      columns: source.columns,
      primary_key: ["id"],
    });
    expect(cubeList(next)[0].name).toBe("fact_recent");
    expect(next.bindings?.fact_recent).toEqual({
      registration_id: "reg-1",
      schema_name: "",
      sql,
      primary_key: ["id"],
      columns: source.columns,
    });
  });

  it("draftSource 区分空、本地、直连", () => {
    expect(draftSource(draft)).toEqual({ kind: "empty" });
    expect(draftSource(addCubeFromWarehouse(draft, source))).toEqual({
      kind: "warehouse",
      registration_id: "reg-1",
    });
    expect(
      draftSource({ ...draft, bindings: { a: { dataset_id: "ta_1", version: null } } }),
    ).toEqual({ kind: "local" });
  });

  it("直连表不算“找不到数据集”的绑定", () => {
    expect(missingBindings(addCubeFromWarehouse(draft, source), [])).toEqual([]);
  });
});

describe("删除视图", () => {
  it("视图、它的多语言名和视图字段的译名一起去掉，表成员的译名留着", () => {
    const base: SemanticModelDraft = {
      ...draft,
      native: {
        cubes: [
          {
            name: "orders",
            dimensions: [{ name: "region", sql: "{CUBE}.region", type: "string" }],
          },
        ],
        views: [
          { name: "sales", cubes: [{ join_path: "orders", includes: ["region"] }] },
          { name: "keep", cubes: [{ join_path: "orders", includes: ["region"] }] },
        ],
      },
      view_localizations: { sales: { en: { title: "Sales" } }, keep: { en: { title: "Keep" } } },
      member_localizations: {
        "orders.region": { en: { title: "Region" } },
        "sales.region": { en: { title: "Sales region" } },
        "keep.region": { en: { title: "Keep region" } },
      },
    } as SemanticModelDraft;
    const next = removeView(base, "sales");
    expect(objects(next.native?.views).map((v) => v.name)).toEqual(["keep"]);
    expect(Object.keys(next.view_localizations ?? {})).toEqual(["keep"]);
    expect(Object.keys(next.member_localizations ?? {}).sort()).toEqual([
      "keep.region",
      "orders.region",
    ]);
  });
});

describe("两个方向都定义了的关联（两张表之间出现两条线）", () => {
  const join = (
    source: string,
    target: string,
    relationship: string,
    pairs: { source: string; target: string }[] | null,
  ) => ({ source, target, relationship, pairs });
  it("同一组键的正反两条并成一条，画多对一那个方向", () => {
    const merged = pairTwoWayJoins([
      join("dim_park", "NOI", "one_to_many", [{ source: "park_code", target: "park_code" }]),
      join("NOI", "dim_park", "many_to_one", [{ source: "park_code", target: "park_code" }]),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ source: "NOI", target: "dim_park" });
    expect(merged[0].reverse).toMatchObject({ source: "dim_park", target: "NOI" });
  });
  it("键不同、或只有一个方向：照旧各画各的", () => {
    const merged = pairTwoWayJoins([
      join("a", "b", "many_to_one", [{ source: "x", target: "id" }]),
      join("b", "a", "one_to_many", [{ source: "id", target: "y" }]),
      join("a", "c", "many_to_one", [{ source: "c_id", target: "id" }]),
      join("c", "d", "many_to_one", null),
    ]);
    expect(merged).toHaveLength(4);
    expect(merged.every((j) => !j.reverse)).toBe(true);
  });
});

describe("数据集在草稿里还没发布（导入迁移包后满屏「数据表不存在或不可访问」）", () => {
  const issue = (cube: string) => ({
    severity: "error" as const,
    code: "binding_unavailable",
    path: ["cubes", cube, "binding"],
    message: "不存在或不可访问",
  });
  const bindings = {
    NOI: { collection_id: "collection_05e3__0a1b2c3d", table_id: "t1" },
    orders: { collection_id: "sales", table_id: "t2" },
  };
  it("绑的数据集在我草稿里：降成提示，说明发布后就有", () => {
    const [noi, orders] = softenUnpublished(
      [issue("NOI"), issue("orders")],
      bindings,
      new Set(["collection_05e3"]),
    );
    expect(noi.severity).toBe("info");
    expect(noi.message).toContain("collection_05e3");
    expect(orders.severity).toBe("error");
  });
});

describe("稳定编号：改名时保留身份（版本管理 spec §5.1）", () => {
  const ids = (model: SemanticModelDraft) => modelIds(model.native, model.lineage ?? {});

  it("成员改名：新名字记着旧编号", () => {
    const renamed = renameMember(joinedModel(), "orders", "measures", "total", "revenue");
    expect(renamed.lineage).toEqual({ "orders.revenue": "orders.total" });
    expect(ids(renamed)["orders.revenue"]).toBe("orders.total");
  });

  it("连续改名 A→B→C：C 记的仍是 A", () => {
    let model = renameMember(joinedModel(), "orders", "measures", "total", "b");
    model = renameMember(model, "orders", "measures", "b", "c");
    expect(model.lineage).toEqual({ "orders.c": "orders.total" });
  });

  it("改回原名：记录被清掉，编号就是路径本身", () => {
    let model = renameMember(joinedModel(), "orders", "measures", "total", "b");
    model = renameMember(model, "orders", "measures", "b", "total");
    expect(model.lineage).toEqual({});
  });

  it("cube 改名：只在 cube 上记一笔，成员跟着 cube 的编号走；成员已有的记录跟着换键", () => {
    let model = renameMember(joinedModel(), "orders", "measures", "total", "revenue");
    model = renameCube(model, "orders", "sales");
    expect(model.lineage).toEqual({ sales: "orders", "sales.revenue": "orders.total" });
    expect(ids(model)["sales.count"]).toBe("orders.count");
    expect(ids(model)["sales.revenue"]).toBe("orders.total");
  });

  it("删掉带记录的成员后，记录一起清掉：再新建同名成员不会继承旧身份", () => {
    const before = renameMember(joinedModel(), "orders", "measures", "total", "revenue");
    const removed = patchCube(before, "orders", {
      measures: objects(cubeOf(before, "orders").measures).filter((m) => m.name !== "revenue"),
    });
    const after = keepLineage(before, removed);
    expect(after.lineage).toEqual({});
  });

  it("没被删的记录不受影响，keepLineage 不动没有记录的草稿", () => {
    const before = renameMember(joinedModel(), "orders", "measures", "total", "revenue");
    const touched = patchCube(before, "customers", { title: "客户" });
    expect(keepLineage(before, touched).lineage).toEqual(before.lineage);
    const plain = joinedModel();
    expect(keepLineage(plain, plain)).toBe(plain);
  });

  it("复制成角色：新 cube 不继承原 cube 的编号记录", () => {
    const tagged = renameMember(joinedModel(), "orders", "measures", "total", "revenue");
    const copied = duplicateAsRole(tagged, "orders")!;
    expect(copied.draft.lineage).toEqual(tagged.lineage);
    expect(ids(copied.draft)[`${copied.name}.revenue`]).toBe(`${copied.name}.revenue`);
  });
});
