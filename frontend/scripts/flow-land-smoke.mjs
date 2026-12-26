



import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures, savedSpec, workflowCode } from "./visual-fixtures.mjs";
const browser = await chromium.launch();
try {


  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 1100 },
  });
  const columns = [
    { column: "id", label: "编号", type: "string", nullable: false },
    { column: "amount", label: "金额", type: "decimal", precision: 20, scale: 2, nullable: true },
  ];
  const target = { id: "orders", name: "订单", columns, primary_key: ["id"] };
  const flow = {
    nodes: ["start", "source", "land", "end"].map((id, i) => ({
      id,
      kind: id === "source" ? "http" : id,
      label: id,
      config: id === "land" ? { dataset_id: "", mode: "full" } : {},
      position: { x: 100, y: 40 + i * 150 },
    })),
    edges: [
      { source: "start", target: "source" },
      { source: "source", target: "land" },
      { source: "land", target: "end" },
    ],
  };
  const code = workflowCode(flow);
  await installVisualFixtures(context, { code });
  const previews = [];
  await context.route("**/api/v1/flows/node-types", (r) =>
    r.fulfill({
      json: ["start", "http", "land", "end"].map((kind) => ({
        kind,
        version: "1",
        latest: true,
        config_schema: {},
        default_config: {},
        repeatable: "never",
        local_vars: [],
        literal_fields: [],
      })),
    }),
  );
  await context.route("**/api/v1/datasets", (r) => r.fulfill({ json: [target] }));
  await context.route("**/api/v1/flows/visual/land-preview", async (r) => {
    const body = r.request().postDataJSON();
    previews.push(body);
    assert.deepEqual(body.input_nodes, ["source"]);
    await r.fulfill({
      json: {
        dataset_id: body.config.dataset_id,
        bound: false,
        target: body.config.dataset_id ? target : null,
        source_columns: [
          ...columns,
          { column: "note", label: "备注", type: "string", nullable: true },
        ],
        input_columns: ["编号", "金额", "备注"],
        sample_rows: 2,
        sample_at: "2026-09-23T00:00:00Z",
        issues: [],
        warnings: [],
      },
    });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(
    (process.env.SHOT_BASE ?? "http://127.0.0.1:5173") + "/workflows/edit?id=visual",
    { waitUntil: "networkidle" },
  );



  for (let stable = 0, i = 0; stable < 2 && i < 20; i++) {
    await page.evaluate(() => {

      const shell = document.querySelector("[class*='sidebar-wrapper']");
      if (shell) shell.dataset.settle = "1";
    });
    await page.waitForTimeout(1500);
    stable = (await page.locator("[data-settle='1']").count()) ? stable + 1 : 0;
  }
  await page.locator('.react-flow__node[data-id="land"]').click();

  assert.equal(await page.getByRole("button", { name: "首次运行建表", exact: true }).count(), 0);
  await page.getByLabel("已有表资产", { exact: true }).click();
  await page.getByRole("option", { name: "订单（orders）", exact: true }).click();
  await page.locator("#land-map-id").waitFor();
  await page.locator("#land-map-id").fill("编号");
  await page.locator("#land-map-amount").fill("金额");

  const row = page.locator("#land-map-id").locator("xpath=ancestor::tr");
  assert.match(await row.innerText(), /\bid\b/);
  assert.equal(await row.locator("input").count(), 1, "目标结构应只读，只能改来源映射");
  await page.getByLabel("查找字段", { exact: true }).fill("金额");
  assert.equal(await page.locator("#land-map-id").count(), 0);
  assert.equal(await page.locator("#land-map-amount").inputValue(), "金额");
  await page.getByLabel("查找字段", { exact: true }).fill("not_a_field");
  await page.getByText("没有符合条件的字段，请调整搜索或筛选条件。", { exact: true }).waitFor();
  await page.getByLabel("查找字段", { exact: true }).fill("");
  await page.getByLabel("字段筛选", { exact: true }).click();
  await page.getByRole("option", { name: "唯一键", exact: true }).click();
  assert.equal(await page.locator("#land-map-amount").count(), 0);
  await page.getByLabel("字段筛选", { exact: true }).click();
  await page.getByRole("option", { name: "全部字段", exact: true }).click();
  await page.getByRole("button", { name: "按唯一键更新", exact: true }).click();
  await page
    .locator('.react-flow__node[data-id="land"]')
    .getByText("按唯一键更新 → orders", { exact: true })
    .waitFor();


  await page.getByText(/这些上游列不在表结构里/).waitFor();
  assert.equal(await page.getByRole("button", { name: /^新增可空列/ }).count(), 0);
  await page.getByLabel("忽略 备注", { exact: true }).click();
  await page.getByRole("button", { name: "确认当前目标结构与唯一键", exact: true }).click();
  async function check() {
    await page.getByRole("button", { name: "预检落地配置", exact: true }).click();
    await page.getByText("样本预检通过，运行时仍会校验完整数据。", { exact: true }).waitFor();
  }
  await check();
  const config = previews.findLast((p) => p.config.expected_columns?.length).config;
  assert.equal(config.dataset_id, "orders");
  assert.equal(config.mode, "incremental");
  assert.deepEqual(config.ignored_columns, ["备注"]);
  assert.deepEqual(config.expected_columns, columns);
  assert.deepEqual(config.expected_primary_key, ["id"]);
  assert.deepEqual(config.column_mapping, { id: "编号", amount: "金额" });

  const saved = page.waitForResponse(
    (r) => r.url().endsWith("/resources/workflow/visual") && r.request().method() === "PUT",
  );
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await saved;
  const land = savedSpec(code).nodes.find((n) => n.id === "land").config;
  assert.equal(land.dataset_id, "orders");
  assert.ok(!land.new_table && !land.add_columns?.length, "不该再写出运行时建表、加列");


  target.columns = [
    ...columns,
    ...Array.from({ length: 60 }, (_, index) => ({
      column: `extra_${index}`,
      type: "string",
      nullable: true,
    })),
  ];
  await page.getByRole("button", { name: "刷新上游样本", exact: true }).click();
  await page.getByText("62 / 62 个字段", { exact: true }).waitFor();
  await page.getByLabel("查找字段", { exact: true }).fill("extra_59");
  await page.locator("#land-map-extra_59").fill("upstream_last");
  await page.getByLabel("查找字段", { exact: true }).fill("");
  const listScrolls = await page
    .getByLabel("目标字段列表", { exact: true })
    .evaluate((element) => element.scrollHeight > element.clientHeight);
  assert.equal(listScrolls, true);
  await check();
  assert.equal(
    previews.findLast((p) => p.config.column_mapping?.extra_59).config.column_mapping.extra_59,
    "upstream_last",
  );
  assert.deepEqual(errors, []);
  console.log(
    "flow-land-smoke: PASS (existing table only, read-only structure, mapping, filter, incremental, ignore extra, confirm, preview, save to change, wide table)",
  );
} finally {
  await browser.close();
}
