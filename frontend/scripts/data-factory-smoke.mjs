import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";
import { createCodeFixture, fulfillCode } from "./code-fixtures.mjs";
const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch();
const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

const space = { id: "visual-space", kind: "personal" };
const timestamp = new Date().toISOString();
const folders = [
  {
    id: "fixture_folder",
    name: "销售项目",
    kind: "folder",
    space_id: space.id,
    parent_id: null,
    path: "/销售项目",
    revision: 1,
    latest_version: 0,
    published_version: null,
    created_by: "dev",
    updated_by: "dev",
    created_at: timestamp,
    updated_at: timestamp,
    deleted_at: null,
    expires_at: null,
    trash_root_id: null,
  },
];
let dataset = {
  id: "fixture_table",
  name: "销售明细",

  columns: [{ column: "id", type: "string", nullable: false }],
  primary_key: ["id"],
  space_id: space.id,
  folder_id: folders[0].id,
};
let collection = {
  draft: {
    id: "fixture_collection",
    name: "销售数据集",
    folder_id: folders[0].id,
    space_id: space.id,
  },
  draft_revision: 1,
  published_revision: null,
};
const models = [
  {
    draft: {
      id: "fixture_model",
      name: "销售模型",
      space_id: space.id,
      native: { cubes: [], views: [] },
      bindings: {
        t: { collection_id: "fixture_collection", table_id: "t", definition_revision: 1 },
      },
      layout: {},
    },
    published_revision: "rel1",
    revision: 1,
    updated_at: timestamp,
  },
];

const code = createCodeFixture({
  spaceId: space.id,
  datasets: { fixture_collection: { ...collection.draft, tables: [] } },
  models: { fixture_model: models[0].draft },
});
await installVisualFixtures(page.context(), { code, permissions: ["folders.manage"] });
await page.route("**/api/v1/**", async (route) => {
  const req = route.request(),
    p = new URL(req.url()).pathname.replace("/api/v1", "");
  const reply = (body, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  let body;
  try {
    body = req.postDataJSON();
  } catch {}
  const handled = code.handle(req.method(), p, body);
  if (handled) return fulfillCode(route, handled);
  if (p === "/datasets") return reply([dataset]);
  if (p === "/dataset-collections/status")
    return reply([
      {
        collection_id: "fixture_collection",
        current: null,
        last_failure: null,
        active: {
          job_id: "j1",
          collection_id: "fixture_collection",
          kind: "refresh",
          trigger: "schedule",
          status: "running",
          progress: { total: 5, done: 2, current_table: "估值事实", rows: 0 },
          created_at: "2026-09-25T00:00:00Z",
          cancel_requested: false,
        },
      },
    ]);

  if (p === "/dataset-collections/binding-candidates")
    return reply([
      {
        collection_id: "fixture_collection",
        collection_name: "销售数据集",
        table_id: "t",
        name: "t",
        definition_revision: 2,
        available: true,
        columns: [],
        grain: [],
        storage_mode: "materialized",
      },
    ]);
  if (p === "/dataset-collections") return reply([collection]);
  if (p === "/semantic-models") return reply(models);
  if (p === "/data-factory/metadata")
    return reply([
      {
        kind: "table",
        id: dataset.id,
        created_by: "creator-id",
        created_by_name: "创建者甲",
        updated_by: "editor-id",
        updated_by_name: "更新者乙",
        created_at: "2026-09-01T01:00:00Z",
        updated_at: "2026-09-02T02:00:00Z",
        data_updated_at: "2026-09-03T03:00:00Z",
        references: ["draft", "published"].map((stage) => ({
          kind: "model",
          id: "fixture_model",
          name: "销售模型",
          stage,
          detail: "模型绑定 · Sales",
        })),
      },
      {
        kind: "collection",
        id: collection.draft.id,
        references: [],
        created_by: "创建者甲",
        created_at: timestamp,
        updated_at: timestamp,
      },
      { kind: "model", id: "fixture_model", references: [], updated_at: timestamp },
    ]);
  if (p === `/spaces/${space.id}/files/folders`) return reply(folders);


  if (p === `/spaces/${space.id}/resources`) {
    const actions = ["view", "use", "preview", "edit", "delete", "publish", "export", "manage"];
    const entry = (kind, id, name) => ({
      kind,
      id,
      name,
      space_id: space.id,
      parent_kind: null,
      parent_id: null,
      inherit: true,
      permissions: actions,
      platform_required_actions: [],
      shared: false,
      source_space_id: null,
    });
    const items = [
      ...folders.map((f) => entry("folder", f.id, f.name)),
      entry("table", dataset.id, dataset.name),
      entry("collection", collection.draft.id, collection.draft.name),
      ...models.map((m) => entry("model", m.draft.id, m.draft.name)),
    ];
    const counts = {};
    for (const item of items) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
    return reply({ items, counts });
  }
  if (p === `/spaces/${space.id}/files` && req.method() === "POST") {
    const body = req.postDataJSON();
    const f = { ...folders[0], ...body, id: "fixture_new", path: "/" + body.name };
    folders.push(f);
    return reply({ ...f, document: null }, 201);
  }
  if (p === "/dataset-assets/fixture_table")
    return reply({
      dataset,
      revision: 1,
      created_by: "dev",
      updated_by: "dev",
      created_at: timestamp,
      updated_at: timestamp,
      tenant_id: "default",
    });
  if (p === "/dataset-collections/fixture_collection") return reply(collection);
  return route.fallback();
});
try {
  await page.goto(base + "/data-factory");
  await page.waitForLoadState("networkidle");
  assert.equal(
    await page.getByRole("tab", { name: "全部", exact: true }).getAttribute("data-state"),
    "active",
  );
  await page.getByRole("tab", { name: "数据集", exact: true }).click();
  await page.waitForURL("**kind=collection");
  const files = page.getByRole("main", { name: "数据工厂文件" });
  await files.getByRole("button", { name: "销售项目", exact: true }).click();
  await files.getByRole("button", { name: "销售数据集", exact: true }).waitFor();
  await page.getByText("生成中 3/5", { exact: false }).waitFor();
  assert.equal(await files.getByRole("button", { name: "销售明细", exact: true }).count(), 0);

  await files.getByRole("button", { name: "操作 数据集 销售数据集", exact: true }).click();
  await page.getByRole("menuitem", { name: "重命名", exact: true }).click();
  await page.getByLabel("名称", { exact: true }).fill("销售准备");
  await page.getByRole("button", { name: "确定", exact: true }).click();

  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
  assert.equal(code.resources.get("dataset/fixture_collection").definition.name, "销售准备");
  await files.getByRole("button", { name: "销售数据集", exact: true }).waitFor();
  await page.getByRole("tab", { name: "数据资源", exact: true }).click();

  await page.getByRole("button", { name: "新建数据资源", exact: true }).waitFor();

  await page.getByRole("button", { name: "上传数据", exact: true }).waitFor();

  await files.getByRole("button", { name: "操作 数据资源 销售明细", exact: true }).click();
  assert.equal(await page.getByRole("menuitem", { name: /^移动/ }).isDisabled(), true);
  await page.keyboard.press("Escape");
  await files.getByRole("button", { name: "销售明细", exact: true }).waitFor();
  const assetRow = files
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: "销售明细", exact: true }) });
  assert.ok((await assetRow.innerText()).includes("创建者甲"));
  assert.ok((await assetRow.innerText()).includes("更新者乙"));
  assert.match(await assetRow.innerText(), /2026-09-01/);
  assert.match(await assetRow.innerText(), /2026-09-02/);
  assert.match(await assetRow.innerText(), /2026-09-03/);
  assert.equal(
    await assetRow
      .getByRole("button", { name: "销售明细", exact: true })
      .evaluate((el) => getComputedStyle(el).fontSize),
    "12px",
  );
  await assetRow.getByRole("button", { name: "查看 1 个关联对象" }).click();
  const referenceLinks = page.getByRole("link", { name: "语义模型 · 销售模型", exact: true });
  assert.equal(await referenceLinks.count(), 2);
  assert.equal(await referenceLinks.first().getAttribute("href"), "/models/edit?id=fixture_model");
  await page.keyboard.press("Escape");
  await page.screenshot({ path: "/tmp/data-factory-metadata-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2),
    false,
  );
  assert.ok(await files.evaluate((el) => el.scrollWidth > el.clientWidth));
  await files.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await assetRow.getByRole("button", { name: "查看 1 个关联对象" }).click();
  await page.getByRole("link", { name: "语义模型 · 销售模型", exact: true }).first().waitFor();
  await page.screenshot({ path: "/tmp/data-factory-metadata-mobile.png" });
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await files.evaluate((el) => {
    el.scrollLeft = 0;
  });
  await page.getByRole("button", { name: "新建文件夹", exact: true }).click();
  await page.getByLabel("名称", { exact: true }).fill("归档目录");
  await page.getByRole("button", { name: "确定", exact: true }).click();
  await files.getByRole("button", { name: "归档目录", exact: true }).waitFor();
  await page.getByRole("radio", { name: "卡片视图", exact: true }).click();
  await page.screenshot({ path: "/tmp/data-factory-desktop.png" });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollHeight > innerHeight + 2),
    false,
  );
  await page.getByRole("tab", { name: "数据集", exact: true }).click();
  await page.waitForURL("**kind=collection");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "目录", exact: true }).click();
  await page
    .getByRole("navigation", { name: "文件夹导航" })
    .getByRole("button", { name: "销售项目", exact: true })
    .click();
  await files.getByRole("button", { name: "销售数据集", exact: true }).waitFor();
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2),
    false,
  );
  await page.screenshot({ path: "/tmp/data-factory-mobile.png" });

  await page.goto(base + "/data-factory?kind=all");
  const workspaceTabs = page.getByRole("tablist", { name: "数据工厂工作区" });
  await workspaceTabs.getByRole("tab", { name: "语义模型", exact: true }).waitFor();
  assert.equal(await workspaceTabs.getByRole("tab").count(), 4);
  assert.equal(await workspaceTabs.getByRole("tab", { selected: true }).innerText(), "全部");
  await page.setViewportSize({ width: 1440, height: 1000 });

  await page.getByText("已发布 · 可升级").waitFor();
  await page.goto(base + "/admin/datasets");
  await page.waitForURL("**/data-factory?kind=table");
  const tabs = page.getByRole("tablist", { name: "已打开的页面" });
  await tabs.getByRole("tab").first().waitFor();
  await page.getByRole("tab", { name: "数据资源", exact: true }).waitFor();
  assert.equal(await tabs.getByRole("tab").count(), 2);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: shared folders, files in tree, rename into change, move disabled for code kinds, per-tab primary action, upload entry, 全部 tab default, list/cards, mobile navigation, legacy redirect and tab reuse; writes intercepted",
  );
} catch (e) {
  await page.screenshot({ path: "/tmp/data-factory-failure.png" });
  console.error(await page.locator("body").innerText());
  throw e;
} finally {
  await browser.close();
}
