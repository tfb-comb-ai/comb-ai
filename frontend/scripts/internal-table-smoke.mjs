




import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const now = new Date().toISOString();
const SPACE = "visual-space";
const actions = ["view", "use", "preview", "edit", "delete", "publish", "export", "manage"];
const collection = {
  draft: { id: "dim_build", name: "维度构建", folder_id: null, space_id: SPACE, tables: [] },
  draft_revision: 2,
  published_revision: 1,
};
const columns = [
  { column: "park_code", type: "string", nullable: false },
  { column: "park_name_cn", type: "string", nullable: true },
];
const internal = {
  id: "ta_int_9d4c1a",
  name: "SQL 查询",
  description: "",
  table: "ta_int_9d4c1a",
  primary_key: ["park_code"],
  columns,
  space_id: SPACE,
  folder_id: null,
  enabled: true,
  origin: "dataset_internal",
  owner_dataset_id: "dim_build",
  retention: { keep_all_days: 7, keep_daily_days: 90, keep_monthly_months: 24 },
};
const shared = {
  ...internal,
  id: "ta_shared",
  name: "共享的表",
  table: "ta_shared",
  origin: "shared",
  owner_dataset_id: null,
};

const browser = await chromium.launch();
const context = await browser.newContext({
  locale: "zh-CN",
  viewport: { width: 1440, height: 900 },
});
await installVisualFixtures(context);
await context.route("**/api/v1/users/me", (route) =>
  route.fulfill({
    json: {
      id: "visual-review",
      code: "visual-review",
      display_name: "设计验收",
      role: "admin",
      has_password: true,
      enabled: true,
      identities: [],
    },
  }),
);
const calls = { datasets: [], shared: 0, writes: [] };
let sharedNow = false;
await context.route("**/api/v1/**", async (route) => {
  const request = route.request();
  const url = new URL(request.url());
  const path = url.pathname.replace("/api/v1", "");
  const method = request.method();
  const reply = (json, status = 200) => route.fulfill({ status, json });
  if (path === "/datasets" && method === "GET") {
    calls.datasets.push(url.search);

    const withInternal = url.searchParams.get("include_internal") === "true";
    return reply([
      shared,
      ...(withInternal
        ? [sharedNow ? { ...internal, origin: "shared", owner_dataset_id: null } : internal]
        : []),
    ]);
  }
  if (path === "/dataset-collections" && method === "GET") return reply([collection]);
  if (path === "/dataset-collections/status") return reply([]);
  if (path === "/semantic-models") return reply([]);
  if (path === "/data-factory/metadata") return reply([]);
  if (path === `/spaces/${SPACE}/files/folders`) return reply([]);
  if (path === `/spaces/${SPACE}/resources`) {
    const entry = (kind, id, name) => ({
      kind,
      id,
      name,
      space_id: SPACE,
      parent_kind: null,
      parent_id: null,
      inherit: true,
      permissions: actions,
      platform_required_actions: [],
      shared: false,
      source_space_id: null,
    });

    return reply({
      items: [entry("table", shared.id, shared.name), entry("collection", "dim_build", "维度构建")],
      counts: { table: 1, collection: 1 },
    });
  }
  if (path === `/dataset-assets/${internal.id}`)
    return reply({
      dataset: sharedNow ? { ...internal, origin: "shared", owner_dataset_id: null } : internal,
      revision: 1,
      created_by: "dev",
      updated_by: "dev",
      created_at: now,
      updated_at: now,
      tenant_id: "default",
    });
  if (path === `/datasets/${internal.id}/share` && method === "POST") {
    calls.shared += 1;
    sharedNow = true;
    return reply({ ...internal, origin: "shared", owner_dataset_id: null });
  }
  if (path === `/datasets/${internal.id}/versions`) return reply([]);
  if (path === `/dataset-assets/${internal.id}/collection-references`) return reply([]);

  if (path.endsWith("/code/presence")) {
    if (method === "DELETE") return route.fulfill({ status: 204 });
    return reply({ others: [] });
  }
  if (method !== "GET") {
    calls.writes.push(`${method} ${path}`);
  }
  return route.fallback();
});

const page = await context.newPage();
page.setDefaultTimeout(30_000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
try {
  await page.goto(`${base}/data-factory?kind=table`, { waitUntil: "domcontentloaded" });
  const files = page.getByRole("main", { name: "数据工厂文件" });

  await files.getByRole("button", { name: "共享的表", exact: true }).waitFor();
  await files.getByRole("button", { name: "SQL 查询", exact: true }).waitFor();
  const internalRow = files
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: "SQL 查询", exact: true }) });
  await internalRow.getByTestId("owner-badge").getByText("来自数据集「维度构建」").waitFor();
  const sharedRow = files
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: "共享的表", exact: true }) });
  assert.equal(await sharedRow.getByTestId("owner-badge").count(), 0);
  assert.ok(
    calls.datasets.some((search) => search.includes("include_internal=true")),
    "数据工厂要显式请求内部表",
  );


  await internalRow.getByRole("button", { name: /^操作 数据资源 SQL 查询/ }).click();
  assert.equal(await page.getByRole("menuitem", { name: "打开", exact: true }).isDisabled(), false);
  for (const name of ["重命名", "移动"]) {
    assert.equal(await page.getByRole("menuitem", { name }).isDisabled(), true, name);
  }
  assert.equal(await page.getByRole("menuitem", { name: /^删除/ }).isDisabled(), true);
  await page.screenshot({ path: "/tmp/internal-table-factory.png" });
  await page.keyboard.press("Escape");


  await internalRow.getByRole("button", { name: "SQL 查询", exact: true }).click();
  await page.waitForURL("**/admin/datasets/edit?id=ta_int_9d4c1a");
  const notice = page.getByTestId("internal-table-notice");
  await notice.getByText("这张表由数据集「维度构建」生成").waitFor();
  assert.equal(
    await notice.getByRole("link", { name: "打开数据集" }).getAttribute("href"),
    "/admin/collections/edit?id=dim_build",
  );
  assert.equal(await page.getByRole("button", { name: "保存", exact: true }).isDisabled(), true);
  await page.screenshot({ path: "/tmp/internal-table-page.png" });


  await notice.getByRole("button", { name: "转为共享表资产" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByText("把这张表转为共享表资产？").waitFor();
  await dialog.getByRole("button", { name: "取消" }).click();
  assert.equal(calls.shared, 0);
  await notice.getByRole("button", { name: "转为共享表资产" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "转为共享表资产" }).click();
  await page.getByText("已转为共享表资产").waitFor();
  assert.equal(calls.shared, 1);
  await notice.waitFor({ state: "detached" });

  assert.deepEqual(calls.writes, [], "除了转为共享，不该有别的写请求");
  assert.deepEqual(errors, []);
  console.log(
    "internal-table-smoke: PASS（数据工厂列出内部表并打标记、只读菜单、只读资产页、打开数据集、确认后转为共享）",
  );
} catch (error) {
  await page.screenshot({ path: "/tmp/internal-table-failure.png" });
  console.error(await page.locator("body").innerText());
  throw error;
} finally {
  await browser.close();
}
