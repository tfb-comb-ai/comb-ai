
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5273";
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  locale: "zh-CN",
});

let code;
await context.addInitScript(() => localStorage.setItem("shuzi.space", "builder-space"));
const capabilities = [
  "models.create",
  "models.edit",
  "models.publish",
  "datasets.create",
  "datasets.edit",
  "tables.create",
  "tables.edit",
  "workflows.create",
  "workflows.edit",
];
const columns = [{ column: "id", label: "编号", type: "string", nullable: false }];
const table = {
  id: "builder-table",
  name: "授权数据表",
  table: "builder_table",
  space_id: "builder-space",
  columns,
  primary_key: ["id"],
  enabled: true,
  retention: { keep_all_days: 7, keep_daily_days: 90, keep_monthly_months: 24 },
};
const collection = {
  draft: {
    id: "builder-collection",
    name: "授权数据集",
    space_id: "builder-space",
    tables: [
      {
        id: "entry",
        name: "基础数据",
        source: { kind: "table_asset", table_asset_id: table.id },
        columns,
        grain: ["id"],
        steps: [],
        storage_mode: "materialized",
        enabled: true,
      },
    ],
  },
  draft_revision: 1,
  published_revision: 1,
};
let model = {
  draft: {
    id: "builder_model",
    name: "授权模型",
    space_id: "builder-space",
    description: "",
    native: { cubes: [], views: [] },
    bindings: {},
    layout: {},
    collections: [],
    timezone: "UTC",
  },
  revision: 1,
  updated_at: "2026-10-05T00:00:00Z",
};
const workflow = {
  id: "visual",
  name: "授权工作流",
  space_id: "builder-space",
  enabled: true,
  schedule: null,
  published_version: null,
  updated_at: "2026-10-05T00:00:00Z",
};
let collectionActiveJob = null;
const collectionFailure = {
  id: "failed-collection-snapshot",
  collection_id: collection.draft.id,
  number: 1,
  definition_revision: 1,
  trigger: "publish",
  status: "failed",
  tables: {},
  failed_tables: { entry: "模拟构建失败" },
  created_by: "builder-editor",
  created_at: "2026-10-05T00:00:00Z",
  finished_at: "2026-10-05T00:01:00Z",
  current: false,
};
code = createCodeFixture({
  level: "edit",
  spaceId: "builder-space",
  datasets: { [collection.draft.id]: collection.draft },
  models: { [model.draft.id]: model.draft },
});
await installVisualFixtures(context, { code });
const requests = [];
await context.route("**/api/v1/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1", "");
  requests.push({ path, method: request.method() });
  let data;
  if (path === "/auth/me")
    data = { actor_id: "builder-editor", actor_type: "user", role: "viewer", tenant_id: "default" };
  else if (path === "/spaces")
    data = [
      {
        id: "builder-space",
        code: "builder",
        name: "建设空间",
        kind: "team",
        role: "member",
        archived: false,
        tenant_id: "default",
        owner_id: "owner",
        can_manage: false,
        permissions: capabilities,
        member_count: 2,
        resource_count: 4,
      },
    ];
  else if (/^\/spaces\/[^/]+\/resources$/.test(path))
    data = {
      counts: {},
      items: [
        ["table", table.id],
        ["collection", collection.draft.id],
        ["model", model.draft.id],
        ["workflow", workflow.id],
      ].map(([kind, id]) => ({
        kind,
        id,
        name: id,
        space_id: "builder-space",
        permissions: ["view", "edit", "publish", "run", "preview"],
        platform_required_actions: [],
      })),
    };
  else if (path.endsWith("/access")) {
    const [, kind, id] = path.match(/\/resources\/([^/]+)\/([^/]+)\/access$/) ?? [];
    data = {
      kind,
      resource_id: id,
      space_id: "builder-space",
      revision: 1,
      inherit: true,
      grants: [],
      explanation: [],
      platform_required_actions: [],
      allowed_actions: ["view", "edit", "publish", "preview", "run"],
    };
  } else if (path === "/datasets") data = [table];
  else if (path === `/dataset-assets/${table.id}`)
    data = { dataset: table, revision: 1, sources: [], updates: [], shared: false };
  else if (path === "/dataset-collections") data = [collection];
  else if (path === `/dataset-collections/${collection.draft.id}`) data = collection;
  else if (path === `/dataset-collections/${collection.draft.id}/active-job`)
    data = collectionActiveJob;
  else if (path === `/dataset-collections/${collection.draft.id}/snapshots`)
    data = [collectionFailure];
  else if (path === `/dataset-collections/${collection.draft.id}/revisions`)
    data = [
      { revision: 1, definition: collection.draft, created_at: collectionFailure.created_at },
    ];
  else if (path === "/dataset-collections/jobs/builder-own-job/cancel") {
    collectionActiveJob = null;
    data = {
      job_id: "builder-own-job",
      collection_id: collection.draft.id,
      kind: "refresh",
      table_id: "",
      status: "cancelled",
      result: null,
      error: null,
    };
  } else if (path === "/semantic-models") data = [model];
  else if (path === `/semantic-models/${model.draft.id}`) {
    if (request.method() === "PUT")
      model = { ...model, draft: request.postDataJSON().draft, revision: model.revision + 1 };
    data = model;
  } else if (path === "/flows") data = [workflow];
  if (data === undefined) return route.fallback();
  await route.fulfill({ json: data });
});
const page = await context.newPage();
page.setDefaultTimeout(60_000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
try {
  await page.goto(`${base}/data-factory`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.getByText("授权模型", { exact: true }).first().waitFor();
  assert.equal(
    await page.getByRole("button", { name: "新建数据集", exact: true }).isEnabled(),
    true,
  );
  assert.equal(await page.locator('a[href="/sql"]').count(), 0, "SQL 导航保留平台门槛");
  await page.goto(`${base}/models/edit?id=builder_model`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await page.getByRole("button", { name: "模型设置" }).click();
  await page.locator("#model-name").waitFor();
  assert.equal(await page.locator("#model-name").isEnabled(), true);
  assert.equal(await page.getByRole("button", { name: "发布模型", exact: true }).count(), 0);
  await page.locator("#model-name").fill("编辑后的授权模型");
  await page.keyboard.press("Escape");
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/resources/model/builder_model") &&
      response.request().method() === "PUT",
  );
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await saved;
  assert.equal(code.resources.get("model/builder_model").definition.name, "编辑后的授权模型");
  code.setLevel("view");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "模型设置" }).click();
  await page.locator("#model-name").waitFor();
  assert.equal(await page.locator("#model-name").isEnabled(), false, "仓库降成只读后不能再改定义");
  code.setLevel("edit");
  await page.goto(`${base}/admin/collections/edit?id=builder-collection`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await page.getByRole("heading", { name: "授权数据集", exact: true }).waitFor();
  assert.equal(
    await page.getByRole("button", { name: "添加数据", exact: true }).first().isEnabled(),
    true,
  );


  const failedRow = page.locator('button[data-problem="true"]', { hasText: "基础数据" });
  await failedRow.waitFor();
  assert.equal(await failedRow.getAttribute("title"), "模拟构建失败");
  await page.getByRole("button", { name: /基础数据.*模拟构建失败/ }).click();
  assert.equal(await failedRow.getAttribute("aria-current"), "true");
  assert.equal(
    await page.getByRole("tab", { name: "数据来源", exact: true }).getAttribute("aria-selected"),
    "true",
  );
  assert.equal(
    await page.getByRole("button", { name: "刷新数据", exact: true }).isEnabled(),
    false,
  );
  collectionActiveJob = {
    job_id: "builder-own-job",
    collection_id: collection.draft.id,
    kind: "refresh",
    trigger: "manual",
    status: "running",
    actor_id: "someone-else",
    progress: { total: 1, done: 0 },
    created_at: collectionFailure.created_at,
    cancel_requested: false,
  };
  await page.reload({ waitUntil: "domcontentloaded" });
  const cancel = page.getByRole("button", { name: "取消", exact: true });
  await cancel.waitFor();
  assert.equal(await cancel.isEnabled(), false, "普通建设者不能取消别人的构建");
  collectionActiveJob.actor_id = "builder-editor";
  await page.reload({ waitUntil: "domcontentloaded" });
  await cancel.waitFor();
  assert.equal(await cancel.isEnabled(), true, "仍能查看自己任务时可安全停止，不能借此执行新任务");
  const cancelled = page.waitForResponse((response) =>
    response.url().endsWith("/dataset-collections/jobs/builder-own-job/cancel"),
  );
  await cancel.click();
  await cancelled;
  assert.equal(
    requests.filter(
      ({ path, method }) =>
        method === "POST" && /^\/dataset-collections\/[^/]+\/(publish|refresh)$/.test(path),
    ).length,
    0,
    "新构建组件保留平台执行门槛",
  );
  await page.goto(`${base}/admin/datasets/edit?id=builder-table`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await page.locator("#d-name").waitFor();
  assert.equal(await page.locator("#d-name").isEnabled(), true);
  assert.equal(await page.getByRole("tab", { name: "数据预览", exact: true }).isEnabled(), false);
  await page.goto(`${base}/workflows/edit?id=visual`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await page.locator(".react-flow").waitFor();
  assert.equal(await page.getByRole("button", { name: "试运行", exact: true }).isEnabled(), false);


  assert.equal(await page.getByRole("button", { name: "发布", exact: true }).count(), 0);
  await page.getByRole("button", { name: "申请发布", exact: true }).waitFor();
  const forbidden = requests.filter(
    ({ path }) =>
      /\/platform\/storage\/.+\/tables\//.test(path) ||
      /\/flows\/[^/]+\/debug(?:\/|$)/.test(path) ||
      /\/(preview|materialize|run|land-preview)$/.test(path),
  );
  assert.deepEqual(forbidden, [], "定义编辑页面不自动触发原始数据或执行接口");
  assert.deepEqual(errors, []);
  console.log(
    "委派定义编辑（仓库编写级别）、即时降级只读和 SQL/raw/工作流执行门槛浏览器验证通过。",
  );
} finally {
  await browser.close();
}
