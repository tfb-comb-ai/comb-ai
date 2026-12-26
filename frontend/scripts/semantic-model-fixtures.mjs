
import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const column = (name, type, extra = {}) => ({ column: name, type, nullable: false, ...extra });
export const ordersSpec = {
  id: "ta_int_0001",
  name: "订单",
  table: "orders",
  primary_key: ["order_id"],
  columns: [
    column("order_id", "string"),
    column("customer_id", "string"),
    column("order_date", "date"),
    column("amount", "decimal", { precision: 20, scale: 2 }),
    column("channel", "string", { description: "下单渠道（来源表备注）" }),
  ],
};
export const customersSpec = {
  id: "ta_int_0002",
  name: "客户",
  table: "customers",
  primary_key: ["customer_id"],
  columns: [column("customer_id", "string"), column("region", "string"), column("level", "string")],
};
const candidate = (table_id, spec, revision = 3) => ({
  collection_id: "col_sales",
  collection_name: "销售数据集",
  definition_revision: revision,
  table_id,
  name: spec.name,
  columns: spec.columns,
  grain: spec.primary_key,
  storage_mode: "materialized",
  available: true,
  reason: null,
  table_asset_id: spec.id,
  version: "v1",
  dataset: spec,
});
export const candidates = [
  candidate("orders", ordersSpec),
  candidate("customers", customersSpec),
  candidate("orders", ordersSpec, 2),
  {
    ...candidate("refunds", { ...ordersSpec, name: "退款" }),
    available: false,
    reason: "快照尚未发布",
  },
];
const dims = (spec) =>
  spec.columns.map((c) => ({
    name: c.column,
    sql: `{CUBE}."${c.column}"`,
    type: c.type === "decimal" ? "number" : c.type === "date" ? "time" : "string",
    ...(spec.primary_key.includes(c.column) ? { primary_key: true } : {}),
  }));
export function sampleDraft(id) {
  return {
    id,
    name: "销售分析",
    description: "",
    native: {
      cubes: [
        {
          name: "orders",
          title: "订单",
          dimensions: dims(ordersSpec),
          measures: [
            { name: "count", type: "count" },

            {
              name: "rows_online",
              type: "count",
              public: false,
              filters: [{ sql: `{CUBE}."channel" = 'online'` }],
            },
            { name: "online_orders", type: "number", title: "线上订单数", sql: "{rows_online}" },
          ],
          joins: [],
        },
        {
          name: "customers",
          title: "客户",
          dimensions: dims(customersSpec),
          measures: [{ name: "count", type: "count" }],
          joins: [],
        },
      ],
      views: [],
    },
    bindings: {
      orders: {
        collection_id: "col_sales",
        definition_revision: 3,
        table_id: "orders",
        version: null,
      },
      customers: {
        collection_id: "col_sales",
        definition_revision: 3,
        table_id: "customers",
        version: null,
      },
    },
    layout: { orders: { x: 80, y: 80, role: "" }, customers: { x: 520, y: 80, role: "" } },
    timezone: "Asia/Shanghai",
  };
}









export async function installModelFixtures(
  context,
  id,
  { issues = () => [], extraCollections = 0, mountExtra = false, mutate } = {},
) {
  const state = { notes: [], checks: [], code: undefined };
  const start = sampleDraft(id);

  mutate?.(start);
  const code = createCodeFixture({ models: { [id]: start } });
  state.code = code;
  Object.defineProperties(state, {
    draft: { get: () => code.resources.get(`model/${id}`).definition },
    puts: {
      get: () =>
        code.writes
          .filter((w) => w.method === "PUT" && w.kind === "model")
          .map((w) => w.body.definition),
    },
    revision: { get: () => code.resources.get(`model/${id}`).version },
  });
  await installVisualFixtures(context, { code });

  const extra = Array.from({ length: extraCollections }, (_, i) => ({
    ...candidate(`t${i}`, { ...customersSpec, name: `成员表 ${i}` }),
    collection_id: `col_${i}`,
    collection_name: `估值 · 成员集 ${i}`,
    definition_revision: 1,
  }));

  if (mountExtra) start.collections = extra.map((c) => c.collection_id);
  await context.route("**/api/v1/dataset-collections/binding-candidates*", (route) =>
    route.fulfill({ json: [...candidates, ...extra] }),
  );


  for (const path of ["**/preview/models/**", "**/preview/query"])
    await context.route(path, (route) =>
      route.fulfill({
        status: 409,
        json: { error: { code: "CONFLICT", message: "夹具里没有预览", request_id: "fixture" } },
      }),
    );
  await context.route("**/api/v1/system-timezone", (route) =>
    route.fulfill({ json: { timezone: "Asia/Shanghai" } }),
  );
  await context.route("**/api/v1/semantic-models/check", (route) => {
    const body = route.request().postDataJSON();
    state.checks.push(body);
    return route.fulfill({ json: { issues: issues(body) } });
  });
  await context.route(`**/api/v1/semantic-models/${id}**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    let body;
    try {
      body = request.postDataJSON();
    } catch {}
    let data;
    if (path.endsWith("/publications")) data = [];
    else if (path.endsWith("/notes")) {
      if (request.method() === "POST") {
        state.notes.push({
          id: "one",
          model_id: id,
          author_id: "visual-review",
          author_name: "设计验收",
          revision: 1,
          updated_at: new Date().toISOString(),
          ...body,
        });
        data = state.notes[0];
      } else data = state.notes;
    } else if (path.endsWith("/notes/one")) {
      state.notes[0] = { ...state.notes[0], ...body, revision: state.notes[0].revision + 1 };
      data = state.notes[0];
    } else {

      await route.fulfill({
        status: 404,
        json: { error: { code: "NOT_FOUND", message: "模型不存在", request_id: "v" } },
      });
      return;
    }
    await route.fulfill({ json: data });
  });
  return state;
}
