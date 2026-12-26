







import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture, fulfillCode, selectChange } from "./code-fixtures.mjs";
import { installModelFixtures } from "./semantic-model-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const problems = [];


{
  const ID = "copy_ds";
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 950 },
  });
  await installVisualFixtures(context);
  const code = createCodeFixture({
    datasets: {
      [ID]: {
        id: ID,
        name: "销售",
        space_id: "visual-space",
        tables: [
          {
            id: "orders",
            name: "订单",
            source: { kind: "sql", sql: "SELECT 1 AS id", inputs: [], query_context: {} },
            columns: [{ column: "id", type: "integer", nullable: true }],
            grain: [],
            storage_mode: "materialized",
            readiness: "ready",
          },
        ],
      },
    },
  });
  code.setApplyReady(true);
  code.setModelApplyReady(true);
  await selectChange(context, {
    tenant: undefined,
    actorType: "user",
    actorId: "visual-review",
    spaceId: "visual-space",
    changeId: code.openChange(),
  });
  const copyCalls = [];
  const page = await context.newPage();
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace("/api/v1", "");
    let body;
    try {
      body = req.postDataJSON();
    } catch {}
    if (path.endsWith("/code/copy/check")) {
      copyCalls.push({ path, body });
      return route.fulfill({
        json: {
          check_id: "chk1",
          base_commit: "0".repeat(40),
          blockers: [],
          copies: [{ kind: "dataset", code: ID, to: body.to, directory: body.to }],
          shared_datasets: [],
          copied_tables: [`${body.to}.orders`],
        },
      });
    }
    if (path.endsWith("/code/copy")) {
      copyCalls.push({ path, body });
      return route.fulfill({
        json: {
          id: "apply-copy",
          state: "applied",
          error: "",
          note: `复制自 ${ID}`,
          created_by: "visual-review",
          created_at: new Date().toISOString(),
          resources: [{ kind: "dataset", code: body.to, op: "save", follow: false, copy_of: ID }],
          base_commit: "0".repeat(40),
          candidate_commit: "1".repeat(40),
          environment_commit: "1".repeat(40),
          deployment_id: null,
          progress: null,
        },
      });
    }
    if (path.endsWith(`/resources/dataset/${ID}/copy-source`)) return route.fulfill({ json: null });
    const handled = code.handle(req.method(), path, body, new URL(req.url()).searchParams);
    if (handled) return fulfillCode(route, handled);
    if (path === `/dataset-collections/${ID}`)
      return route.fulfill({


        json: {
          draft: { id: ID, name: "销售", space_id: "visual-space", tables: [] },
          published_revision: 1,
          draft_revision: 1,
        },
      });

    if (path !== "/codes" && !["GET", "HEAD", "OPTIONS"].includes(req.method()))
      return route.abort();
    return route.fallback();
  });
  await page.goto(`${base}/admin/collections/edit?id=${ID}`);
  await page.getByRole("navigation", { name: "数据集表列表" }).waitFor({ timeout: 120_000 });
  await page.waitForTimeout(2000);
  assert.equal(await page.getByTestId("copy-banner").count(), 0, "不是副本：没有横幅");
  await page
    .getByRole("button", { name: "更多操作" })
    .last()
    .click()
    .catch(async () => {
      await page
        .locator("button:has(svg.lucide-ellipsis), button:has(svg.lucide-more-horizontal)")
        .last()
        .click();
    });
  await page.getByTestId("dataset-copy").click();
  const dialog = page.getByTestId("copy-dialog");
  await dialog.waitFor();
  assert.equal(await dialog.locator("input#copy-to").count(), 0, "编码不给填");
  await dialog.getByTestId("copy-check-button").click();
  await dialog.getByTestId("copy-check").waitFor();
  const to = await dialog.locator("#copy-to").getAttribute("data-code-value");
  assert.match(to, /^dataset_/);
  assert.ok((await dialog.getByTestId("copy-item").innerText()).includes(`copy_ds → ${to}`));
  assert.ok((await dialog.innerText()).includes(`${to}.orders`), "写明哪些表带首版数据");
  await dialog.getByTestId("copy-submit").click();
  await dialog.getByTestId("apply-progress").waitFor({ timeout: 10_000 });
  const [checkCall, copyCall] = copyCalls;
  assert.deepEqual(
    [checkCall.body.kind, checkCall.body.code, checkCall.body.to],
    ["dataset", ID, to],
  );
  assert.equal(copyCall.body.to, to, "检查和复制用的是同一个编码");
  assert.equal(copyCall.body.check_id, "chk1");
  assert.ok(copyCall.body.idempotency_key, "带幂等键");
  await context.close();
}


{
  const ID = "copy_model_copy";
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 950 },
  });
  const state = await installModelFixtures(context, ID);
  const code = state.code;
  code.setApplyReady(true);
  code.setModelApplyReady(true);
  const copyDraft = code.resources.get(`model/${ID}`).definition;
  code.resources.set("model/orig_model", {
    definition: { ...copyDraft, id: "orig_model", name: "原模型" },
    name: "原模型",
    version: 3,
  });

  code.resources.get(`model/${ID}`).definition = {
    ...copyDraft,
    name: "原模型（副本）",
    bindings: {
      ...copyDraft.bindings,
      a_cube: { collection_id: "sales_copy", table_id: "orders" },
      b_cube: { collection_id: "fx_copy", table_id: "rates" },
    },
  };
  const datasetSource = (code_, source, applyId) =>
    context.route(`**/api/v1/spaces/*/code/resources/dataset/${code_}/copy-source`, (route) =>
      route.fulfill({
        json: {
          kind: "dataset",
          code: code_,
          source_code: source,
          source_commit: "a".repeat(40),
          apply_id: applyId,
          created_by: "visual-review",
          created_at: new Date().toISOString(),
        },
      }),
    );
  await datasetSource("sales_copy", "sales", "apply-1");
  await datasetSource("fx_copy", "fx", "apply-9");
  await context.route(`**/api/v1/spaces/*/code/resources/model/${ID}/copy-source`, (route) =>
    route.fulfill({
      json: {
        kind: "model",
        code: ID,
        source_code: "orig_model",
        source_commit: "a".repeat(40),
        apply_id: "apply-1",
        created_by: "visual-review",
        created_at: new Date().toISOString(),
      },
    }),
  );
  const page = await context.newPage();
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto(`${base}/models/edit?id=${ID}`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  const banner = page.getByTestId("copy-banner");
  await banner.waitFor({ timeout: 120_000 });
  assert.match(await banner.innerText(), /这是「orig_model」的副本/);
  await banner.getByTestId("copy-replace").click();
  await page.getByTestId("apply-dialog").waitFor({ timeout: 30_000 });
  for (let i = 0; i < 50 && !code.checks.length; i++) await page.waitForTimeout(100);
  const item = code.checks.at(-1).items[0];
  assert.equal(item.code, "orig_model", "检查的是原本");
  assert.equal(item.definition.id, "orig_model", "编码换回原本的");
  assert.equal(item.definition.name, "原模型", "名字是原本的，不带“（副本）”");
  const originalFiles = code.handle("GET", "/spaces/visual-space/code/resources/model/orig_model")
    .body.files;
  assert.deepEqual(item.base, originalFiles, "基线是原本的文件");
  assert.equal(
    item.definition.bindings.a_cube.collection_id,
    "sales",
    "同一次复制出来的副本数据集映射回原本的",
  );
  assert.equal(item.definition.bindings.b_cube.collection_id, "fx_copy", "单独复制的数据集不碰");
  await context.close();
}

assert.deepEqual(problems, []);
await browser.close();
console.log("✅ copy-smoke 通过");
