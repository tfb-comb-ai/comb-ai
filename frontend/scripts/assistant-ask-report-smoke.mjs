









import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture, reportIdOf } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const MODEL = {
  id: "valuation",
  name: "估值模型",
  semantic_revision: "rev1",
  views: ["asset_view"],
  release_id: "rel1",
  artifact_id: "art1",
  timezone: "UTC",
  members: [
    {
      name: "asset_view",
      title: "资产估值",
      description: "",
      measures: [
        { name: "book_value", label: "账面价值", type: "number", agg_type: "sum", description: "" },
      ],
      dimensions: [
        { name: "asset_name", label: "资产名称", type: "string", description: "", format: null },
      ],
    },
  ],
};
const code = createCodeFixture({ spaceId: "seed" });
code.resources.set("perspective/model_pivot", {
  definition: {
    kind: "perspective",
    binding: { kind: "semantic_view", model: MODEL, view_name: "asset_view" },
    config: {},
  },
  name: "模型透视",
  version: 1,
});
code.resources.set("perspective/table_pivot", {
  definition: {
    kind: "perspective",
    binding: { kind: "dataset", dataset_id: "demo_trade", version: null },
    config: {},
  },
  name: "数据表透视",
  version: 1,
});
code.resources.set("dataapp/small_app", {
  definition: { kind: "dataapp", config: { html: "<p>hello</p>" } },
  name: "小工具",
  version: 1,
});

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, locale: "en" });
await installVisualFixtures(context, { code });
await context.route("**/api/v1/spaces", (route) =>
  route.fulfill({
    json: [
      {
        id: "seed",
        name: "Smoke",
        kind: "personal",
        tenant_id: "smoke",
        owner_id: "visual-review",
        revision: 1,
        archived: false,
        permissions: ["reports.edit", "reports.view", "models.view", "code.admin"],
      },
    ],
  }),
);


await context.route("**/api/v1/spaces/seed/files/**", (route) =>
  route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "undeployed" } } }),
);


await context.route("**/api/v1/table-data/rows", (route) =>
  route.fulfill({
    json: {
      columns: [{ name: "name", label: "name", type: "string", role: "dimension" }],
      rows: [["债券 A"]],
      version: "v1",
      execution_time_ms: 1,
    },
  }),
);
await context.route("**/api/v1/query", (route) =>
  route.fulfill({
    json: {
      data: [{ "asset_view.asset_name": "债券 A", "asset_view.book_value": "1" }],
      annotation: {
        measures: { "asset_view.book_value": { title: "账面价值", type: "number" } },
        dimensions: { "asset_view.asset_name": { title: "资产名称", type: "string" } },
      },
      release_id: "rel1",
      snapshot_set_id: "a".repeat(64),
    },
  }),
);

let models = [];
const chats = [];
const now = () => new Date().toISOString();
const sse = (events) =>
  events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";
await context.route("**/api/v1/assistant/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
  if (path === "/options")
    return route.fulfill({
      json: {
        models,
        modes: [
          {
            key: "ask",
            name: "Ask",
            description: "",
            default_model: null,
            examples: [],
            builtin: true,
            queries_data: true,
          },
        ],
        default_model: models[0]?.id ?? null,
        default_mode: "ask",
      },
    });
  if (path.endsWith("/context"))
    return route.fulfill({
      json: { used_tokens: 0, window: 128000, compacted: false, summary: null, kept_from: null },
    });
  if (path === "/sessions" && request.method() === "GET") return route.fulfill({ json: [] });
  if (path === "/sessions" && request.method() === "POST")
    return route.fulfill({
      status: 201,
      json: {
        id: "22222222-2222-2222-2222-222222222222",
        title: "",
        title_source: "auto",
        space_id: null,
        archived: false,
        created_at: now(),
        updated_at: now(),
        last_message_at: now(),
      },
    });
  if (path === "/chat" && request.method() === "POST") {
    chats.push(request.postDataJSON());
    return route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
      body: sse([
        { type: "start" },
        { type: "start-step" },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "好的" },
        { type: "text-end", id: "t1" },
        { type: "finish-step" },
        { type: "finish" },
      ]),
    });
  }
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});

const page = await context.newPage();

const bar = page
  .locator('[data-slot="workspace-toolbar"]')
  .filter({ hasText: /Back|返回/ })
  .first();
const button = page.locator('[data-slot="ask-ai-button"]');
const open = async (path) => {
  await page.goto(base + path, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await bar.waitFor({ timeout: 60_000 });

  await page.waitForTimeout(1500);
};


await open(`/perspective?file=${reportIdOf("seed", "perspective", "model_pivot")}`);
assert.equal(await button.count(), 0, "没有可用的大模型，不该有“问 AI”按钮");


models = [
  { id: "1", label: "GPT X", is_default: true, context_window: 128000, max_output_tokens: 8192 },
];
await open(`/perspective?file=${reportIdOf("seed", "perspective", "model_pivot")}`);
await button.waitFor({ timeout: 30_000 });
await button.click();
const dock = page.locator('[data-slot="assistant-dock"]');
await dock.waitFor({ state: "visible", timeout: 15_000 });
await dock
  .locator('[data-slot="context-tag"]')
  .filter({ hasText: /模型透视/ })
  .waitFor();
await dock.locator('[data-slot="ask-suggestions"] button').first().click();
for (let i = 0; i < 60 && chats.length === 0; i += 1) await page.waitForTimeout(250);
assert.ok(chats.length, "点了快捷问题，没有发出聊天请求");
const asked = chats[0].context.find((item) => item.kind === "perspective");
assert.ok(asked, "上下文里没有这份透视表：" + JSON.stringify(chats[0].context));
assert.equal(asked.query.model_id, "valuation");
assert.equal(asked.query.view, "asset_view");
assert.deepEqual(asked.query.query.measures, ["asset_view.book_value"]);
assert.deepEqual(asked.query.query.dimensions, ["asset_view.asset_name"]);
console.log("ask-report: model-bound pivot carries the explorer query");


await open(`/perspective?file=${reportIdOf("seed", "perspective", "table_pivot")}`);
assert.equal(await button.count(), 0, "接物理表的透视表不该有“问 AI”按钮");
console.log("ask-report: dataset-bound pivot has no ask-AI button");


chats.length = 0;
await page.goto(`${base}/reports?file=${reportIdOf("seed", "dataapp", "small_app")}`, {
  waitUntil: "domcontentloaded",
});
await bar.waitFor({ timeout: 60_000 });
await button.waitFor({ timeout: 30_000 });
await button.click();
await dock
  .locator('[data-slot="context-tag"]')
  .filter({ hasText: /小工具/ })
  .waitFor();
await dock.locator('[data-slot="ask-suggestions"] button').first().click();
for (let i = 0; i < 60 && chats.length === 0; i += 1) await page.waitForTimeout(250);
const app = chats[0]?.context?.find((item) => item.kind === "dataapp");
assert.ok(app, "上下文里没有这个数据应用：" + JSON.stringify(chats[0]?.context));
assert.equal(app.query, undefined, "数据应用不带查询");
console.log("ask-report: data app is asked about by name only");

await browser.close();
console.log("✅ assistant-ask-report-smoke 通过");
