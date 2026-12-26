import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";
import { createCodeFixture, fulfillCode, selectChange } from "./code-fixtures.mjs";


const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch();
const context = await browser.newContext({
  locale: "zh-CN",
  viewport: { width: 1440, height: 1000 },
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

const stayOnPage = async () => {
  const dialog = page.getByRole("alertdialog");
  await dialog.getByText("有未保存的修改", { exact: true }).waitFor();
  await dialog.getByRole("button", { name: "继续编辑", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
};
const columns = [{ column: "amount", type: "decimal", precision: 38, scale: 6 }];
const entry = (id) => ({
  id: id === "订单" ? "orders" : "calendar",
  name: id,
  source: { kind: "date_table", start: "2026-01-01", end: "2026-01-31", grain: "day" },
  columns,
  grain: [],
  storage_mode: "materialized",
});


const space = { id: "visual-space", kind: "personal" };
const me = { tenant_id: "default", actor_type: "user", actor_id: "visual-review" };
const code = createCodeFixture({
  spaceId: space.id,
  datasets: {
    prep_smoke: {
      id: "prep_smoke",
      name: "销售数据准备",
      space_id: space.id,
      tables: [entry("订单"), entry("日历")],
    },
  },
});
await selectChange(context, {
  tenant: me.tenant_id,
  actorType: me.actor_type,
  actorId: me.actor_id,
  spaceId: space.id,
  changeId: code.openChange(),
});
const saved = () => code.resources.get("dataset/prep_smoke").definition;
const previews = () => code.writes.filter((w) => w.kind === "preview").length;
let conflict = false;
let saveDelay = 0;
let role = "admin";
let uploaded = 0;
let releaseUpload;
let uploadCompletion = new Promise((resolve) => {
  releaseUpload = resolve;
});
await installVisualFixtures(context, { code });
await page.route("**/api/v1/**", async (route) => {
  const req = route.request(),
    url = new URL(req.url()),
    path = url.pathname.replace("/api/v1", "");
  const reply = (body, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

  if (path === "/auth/me") return reply({ ...me, display_name: "设计验收", role });
  if (req.method() === "PUT" && path.endsWith("/resources/dataset/prep_smoke")) {
    if (conflict)
      return reply(
        { error: { code: "CONFLICT", message: "资源已被其他人修改", request_id: "v" } },
        409,
      );
    if (saveDelay) await new Promise((resolve) => setTimeout(resolve, saveDelay));
  }
  let body;
  try {
    body = req.postDataJSON();
  } catch {}
  const handled = code.handle(req.method(), path, body);
  if (handled) return fulfillCode(route, handled);

  if (path === "/dataset-collections/prep_smoke")
    return reply({ error: { code: "NOT_FOUND", message: "数据集不存在", request_id: "v" } }, 404);
  if (path === "/dataset-collections/uploads") {
    await uploadCompletion;
    return reply({ upload_id: "staged_fixture_" + ++uploaded });
  }
  if (path.startsWith("/dataset-collections/jobs/preview-prep_smoke-"))
    return reply({
      job_id: path.split("/").at(-1),
      status: "success",
      kind: "preview",
      result: { columns, rows: [{ amount: "123456789012345678901.123456" }] },
    });
  return route.fallback();
});
const table = (name) =>
  page
    .getByRole("navigation", { name: "数据集表列表" })
    .getByRole("button", { name: new RegExp("^" + name + " ") });
const open = () => page.goto(base + "/admin/collections/edit?id=prep_smoke");
try {
  await open();
  await page.getByRole("cell", { name: "123456789012345678901.123456", exact: true }).waitFor();
  await page.getByRole("tab", { name: "数据来源", exact: true }).click();
  await page.getByLabel("开始日期", { exact: true }).fill("2026-01-05");
  await table("日历").click();
  assert.equal(await page.getByLabel("开始日期", { exact: true }).inputValue(), "2026-01-01");
  await table("订单").click();
  assert.equal(await page.getByLabel("开始日期", { exact: true }).inputValue(), "2026-01-05");
  await page.getByRole("tab", { name: "数据预览", exact: true }).click();
  await page.getByRole("button", { name: "保存并预览", exact: true }).click();
  await page.getByRole("cell", { name: "123456789012345678901.123456", exact: true }).waitFor();
  assert.equal(previews(), 2);
  assert.equal(saved().tables[0].source.start, "2026-01-05");
  await page.getByRole("tab", { name: "数据来源", exact: true }).click();
  await page.getByLabel("开始日期", { exact: true }).fill("2026-01-06");
  await page.getByRole("tab", { name: "数据预览", exact: true }).click();
  await page
    .getByText("定义已修改，以下是之前的预览。请重新预览后采用字段结构。", { exact: true })
    .waitFor();
  assert.ok(await page.getByRole("button", { name: "使用预览字段结构", exact: true }).isDisabled());
  await page.screenshot({ path: "/tmp/preparation-desktop.png" });
  await page.getByRole("button", { name: "刷新此页", exact: true }).click();
  await stayOnPage();
  await page.getByRole("button", { name: "关闭 销售数据准备", exact: true }).click();
  await stayOnPage();
  await page.getByRole("link", { name: "返回数据工厂", exact: true }).click();
  await page.waitForURL("**/data-factory");
  await page.goBack();
  await page.getByRole("tab", { name: "数据来源", exact: true }).click();
  assert.equal(await page.getByLabel("开始日期", { exact: true }).inputValue(), "2026-01-06");
  conflict = true;
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog").waitFor();
  await page.getByRole("button", { name: "继续编辑我的改动", exact: true }).click();
  await page.getByRole("tab", { name: "数据来源", exact: true }).click();
  assert.equal(await page.getByLabel("开始日期", { exact: true }).inputValue(), "2026-01-06");
  conflict = false;
  saveDelay = 500;
  const saving = page.waitForRequest((req) => req.method() === "PUT");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await saving;
  await page.getByLabel("开始日期", { exact: true }).fill("2026-01-07");
  await page
    .getByText(/已保存到草稿/)
    .first()
    .waitFor();
  assert.equal(await page.getByLabel("开始日期", { exact: true }).inputValue(), "2026-01-07");
  assert.equal(saved().tables[0].source.start, "2026-01-06");
  assert.ok(await page.getByRole("button", { name: "保存", exact: true }).isEnabled());
  saveDelay = 0;
  await page.getByRole("button", { name: "添加数据", exact: true }).click();

  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^上传文件/ })
    .click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "orders.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("id,amount\n1,2.00"),
  });
  await page.getByLabel("工作表（可选）", { exact: true }).fill("保留工作表");
  await table("日历").click();
  await page.getByLabel("开始日期", { exact: true }).fill("2026-01-09");
  await table("上传数据").click();
  assert.ok(await page.getByRole("button", { name: /选择文件并上传/ }).isDisabled());
  await page.getByLabel("工作表（可选）", { exact: true }).fill("保留工作表");
  await page.getByRole("link", { name: "返回数据工厂", exact: true }).click();
  await page.waitForURL("**/data-factory");
  await page.goBack();
  await table("上传数据").click();
  await page.getByRole("tab", { name: "数据来源", exact: true }).click();
  assert.ok(await page.getByRole("button", { name: /选择文件并上传/ }).isDisabled());
  await page.getByLabel("工作表（可选）", { exact: true }).fill("跨页后工作表");
  await page.getByRole("link", { name: "返回数据工厂", exact: true }).click();
  await page.waitForURL("**/data-factory");
  const uploadResponse = page.waitForResponse((response) =>
    response.url().endsWith("/dataset-collections/uploads"),
  );
  releaseUpload();
  await uploadResponse;
  await page.goBack();
  await table("上传数据").click();
  await page.getByRole("tab", { name: "数据来源", exact: true }).click();
  assert.equal(
    await page.getByLabel("工作表（可选）", { exact: true }).inputValue(),
    "跨页后工作表",
  );
  await page.getByRole("button", { name: "重新上传", exact: true }).waitFor();
  await table("日历").click();
  assert.equal(await page.getByLabel("开始日期", { exact: true }).inputValue(), "2026-01-09");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "表与查询", exact: true }).click();
  await table("订单").click();
  await page.getByRole("button", { name: "数据", exact: true }).click();
  assert.equal(await page.getByLabel("开始日期", { exact: true }).inputValue(), "2026-01-07");
  await page.getByRole("button", { name: "准备设置", exact: true }).click();
  await page.getByLabel("表名称", { exact: true }).fill("订单准备");
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2),
    false,
  );
  await page.screenshot({ path: "/tmp/preparation-mobile.png" });
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.waitForFunction(() =>
    [...document.querySelectorAll("button")].some(
      (b) => b.textContent.trim() === "保存" && b.disabled,
    ),
  );
  assert.equal(saved().tables[0].name, "订单准备");

  uploadCompletion = new Promise((resolve) => {
    releaseUpload = resolve;
  });
  await page.getByRole("button", { name: "表与查询", exact: true }).click();
  await table("上传数据").click();
  await page.getByRole("button", { name: "数据", exact: true }).click();
  await page.getByRole("tab", { name: "数据来源", exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "updated.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("id,amount\n1,3.00"),
  });
  await page.getByRole("link", { name: "返回数据工厂", exact: true }).click();
  await page.waitForURL("**/data-factory");
  const backgroundUpload = page.waitForResponse((response) =>
    response.url().endsWith("/dataset-collections/uploads"),
  );
  releaseUpload();
  await backgroundUpload;


  for (
    let i = 0;
    i < 50 && !Object.values(code.environment.uploads).includes(`staged_fixture_${uploaded}`);
    i++
  )
    await page.waitForTimeout(100);
  assert.deepEqual(Object.values(code.environment.uploads), [`staged_fixture_${uploaded}`]);
  assert.ok(Object.keys(code.environment.uploads)[0].startsWith("prep_smoke."));
  await page.getByRole("button", { name: "关闭 销售数据准备", exact: true }).click();
  await page.getByRole("alertdialog").waitFor({ state: "hidden" });
  code.resources.set("dataset/prep_smoke", {
    name: "销售数据准备",
    version: 50,
    definition: { ...saved(), tables: [] },
  });
  await open();
  await page.getByText("添加第一份数据", { exact: true }).waitFor();

  role = "viewer";
  code.setLevel("view");
  await open();
  await page
    .getByText(/只有查看权限，不能修改/)
    .first()
    .waitFor();
  assert.ok(await page.getByRole("button", { name: "保存", exact: true }).isDisabled());
  assert.deepEqual(errors, []);
  console.log(
    "PASS: change-based save and preview, exact decimal, stale result, conflict retention, edits during save/upload, upload registered to the environment, mobile, empty state, read-only repository; writes intercepted",
  );
} catch (error) {
  await page.screenshot({ path: "/tmp/preparation-failure.png" });
  console.error(await page.locator("body").innerText(), errors);
  throw error;
} finally {
  await browser.close();
}
