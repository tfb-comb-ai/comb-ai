








import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const spaceId = "visual-space";
const code = createCodeFixture({ spaceId });
code.setApplyReady(true);
code.setModelApplyReady(true);
const browser = await chromium.launch();
const context = await browser.newContext({
  locale: "zh-CN",
  viewport: { width: 1440, height: 1000 },
});
await installVisualFixtures(context, { code });
const page = await context.newPage();
page.setDefaultTimeout(15000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const legacy = {
  id: "smoke_asset",
  name: "旧表资产",
  table: "smoke_asset",
  space_id: spaceId,
  columns: [{ column: "id", type: "string", nullable: false }],
  primary_key: ["id"],
};
const access = (id) => ({
  kind: "table",
  resource_id: id,
  space_id: spaceId,
  inherit: true,
  grants: [],
  inherited_grants: [],
  allowed_actions: ["view", "edit", "delete", "manage", "export", "preview"],
  revision: 1,
  explanation: [],
  grant_subjects: [],
  grantable_actions: [],
  grantable_actions_by_scope: { self: [], self_and_descendants: [], descendants: [] },
});
await page.route("**/api/v1/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1", "");
  const reply = (body) => route.fulfill({ json: body });
  const accessPath = path.match(/^\/spaces\/[^/]+\/resources\/table\/([^/]+)\/access$/);
  if (accessPath) return reply(access(accessPath[1]));
  if (path === "/datasets") return reply([legacy]);
  if (path === "/dataset-assets/smoke_asset") return reply({ dataset: legacy, revision: 1 });
  if (path.startsWith("/dataset-assets/"))
    return route.fulfill({ status: 404, json: { detail: "没有" } });
  if (path.includes("/versions") || path.endsWith("/collection-references")) return reply([]);
  if (path === "/uploads/preview")
    return reply({
      sheets: [
        {
          name: "Sheet1",
          row_count: 1,
          columns: [
            { column: "code", type: "string", nullable: true },
            { column: "amount", type: "decimal", precision: 20, scale: 2, nullable: true },
          ],
          rows: [{ code: "A", amount: "1.00" }],
        },
      ],
    });
  return route.fallback();
});

const until = async (check, message) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(message);
};

try {

  await page.goto(base + "/admin/datasets/edit?id=smoke_asset");
  await page.getByLabel("名称", { exact: true }).waitFor();
  await page.waitForTimeout(2000);
  assert.equal(await page.getByRole("button", { name: "保存", exact: true }).count(), 0);
  await page.getByLabel("名称", { exact: true }).fill("调整后的表资产");
  await page
    .getByTestId("stash-bar")
    .getByText(/已暂存/)
    .waitFor();
  assert.equal(code.stashes.get("table/smoke_asset")?.definition.name, "调整后的表资产");
  assert.equal(
    code.writes.filter((w) => w.kind === "draft" || (w.method === "PUT" && w.kind === "table"))
      .length,
    0,
  );
  await page.getByTestId("table-apply").click();
  const dialog = page.getByTestId("apply-dialog");
  await dialog.getByText("应用表资产「调整后的表资产」").waitFor();
  await dialog.getByText(/检查通过/).waitFor();
  const sent = code.checks.at(-1).items[0];
  assert.deepEqual(sent.base, {}, "还没纳入仓库：基线是空的");
  assert.equal(sent.directory, "smoke_asset");
  await dialog.getByTestId("apply-submit").click();
  await dialog.waitFor({ state: "detached" });
  await page
    .locator('[data-testid="apply-progress"][data-state="applied"]')
    .waitFor({ timeout: 20000 });
  assert.equal(code.resources.get("table/smoke_asset").definition.name, "调整后的表资产");
  assert.equal(code.stashes.has("table/smoke_asset"), false);


  await page.goto(base + "/admin/datasets/edit?new=1");
  await page.locator("#d-id").waitFor();
  await page.waitForTimeout(2000);
  assert.equal(await page.locator("#d-table").count(), 0, "落地表名输入框去掉了");
  assert.equal(await page.locator("input#d-id").count(), 0, "编码不给填");
  assert.equal(await page.locator("#d-id").innerText(), "保存后自动生成");
  await page.locator("#d-name").fill("新表 2");

  await page.getByTestId("table-apply").click();
  await dialog.getByText(/检查通过/).waitFor();
  const made = code.checks.at(-1).items[0].code;
  assert.match(made, /^visual_tbl_new_\d{4}$/);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.equal(await page.locator("#d-id").getAttribute("data-code-value"), made);
  await page.getByTestId("table-apply").click();
  await dialog.getByText("应用表资产「新表 2」").waitFor();
  await dialog.getByText(/检查通过/).waitFor();
  assert.equal(code.checks.at(-1).items[0].code, made, "重新打开确认框不能换编码");
  assert.equal(code.checks.at(-1).items[0].directory, made);
  assert.equal(code.checks.at(-1).items[0].definition.table, "", "新表不写落地表名");
  assert.equal(
    [...code.stashes.keys()].filter((k) => k.startsWith("table/")).length,
    0,
    "新建不写暂存",
  );
  await dialog.getByTestId("apply-submit").click();
  await until(() => page.url().includes(`id=${made}`), "建好之后地址没换成 ?id=");
  assert.equal(code.resources.get(`table/${made}`).definition.name, "新表 2");
  assert.equal(code.writes.filter((w) => w.kind === "draft").length, 0, "从头到尾没写草稿");


  await page.goto(base + "/admin/upload");
  await page.locator('input[type="file"]').setInputFiles({
    name: "uploaded_rates.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("code,amount\nA,1.00\n"),
  });
  await page.locator("#u-id").waitFor();
  assert.equal(await page.locator("#u-table").count(), 0, "落地表名输入框去掉了");
  assert.equal(await page.locator("input#u-id").count(), 0, "编码不给填");
  await page.getByTestId("upload-apply-table").click();
  await dialog.getByText(/应用表资产「uploaded_rates」/).waitFor();
  await dialog.getByText(/检查通过/).waitFor();
  const upload = code.checks.at(-1).items[0];
  assert.equal(upload.kind, "table");
  assert.match(upload.code, /^visual_tbl_uploadedrates_\d{4}$/);
  assert.equal(upload.definition.table, "");
  assert.equal(upload.definition.uploads, true, "上传页建的表声明由它喂数据");
  assert.deepEqual(upload.definition.primary_key, ["code"]);
  await dialog.getByTestId("apply-submit").click();
  await page.getByText("表已上线：现在可以上传文件了").first().waitFor({ timeout: 20000 });
  assert.equal(code.writes.filter((w) => w.kind === "draft").length, 0, "上传页也没写草稿");


  await page.goto(base + "/admin/datasets/edit?id=smoke_asset");
  const name = page.getByLabel("名称", { exact: true });
  await name.waitFor();
  await page.waitForTimeout(2000);
  await name.fill("改第二次");
  await until(
    () => code.stashes.get("table/smoke_asset")?.definition.name === "改第二次",
    "改动没进暂存",
  );
  await page.getByTestId("table-apply").click();
  await dialog.getByText(/检查通过/).waitFor();
  await dialog.getByTestId("apply-submit").click();
  await dialog.waitFor({ state: "detached" });
  await name.fill("构建期间又改");
  await until(
    () => code.stashes.get("table/smoke_asset")?.definition.name === "构建期间又改",
    "构建期间的改动没进暂存",
  );
  await page
    .locator('[data-testid="apply-progress"][data-state="applied"]')
    .waitFor({ timeout: 20000 });
  assert.equal(
    code.resources.get("table/smoke_asset").definition.name,
    "改第二次",
    "上线的是交上去的",
  );
  await page.waitForTimeout(3000);
  assert.equal(await name.inputValue(), "构建期间又改", "构建期间的修改留在表单里");
  await name.fill("上线后接着改");
  await until(
    () => code.stashes.get("table/smoke_asset")?.definition.name === "上线后接着改",
    "上线后接着写暂存",
  );
  assert.equal(await page.getByTestId("stash-conflict").count(), 0, "不报在别处改过");

  assert.deepEqual(errors, []);
  console.log("✅ table-apply-smoke 通过");
} finally {
  await browser.close();
}
