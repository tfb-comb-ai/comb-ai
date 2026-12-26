






import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";

import { installModelFixtures } from "./semantic-model-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR;
const ID = "quota_smoke";
const texts = (locale, file) =>
  JSON.parse(readFileSync(new URL(`../i18n/locales/${locale}/${file}.json`, import.meta.url)));
const fill = (text, params) => text.replace(/\{\{(\w+)\}\}/g, (_, key) => String(params[key]));

const names = ["租约", "收缴", "出租率", "应收", "能耗", "工单", "客户"];
const models = names.map((name, i) => ({ code: `m_${i}`, name, space_name: "销售分析" }));
const params = {
  limit: 10,
  used: 10,
  opening: 1,
  models,
  listed: models.map((m) => `${m.name}（${m.space_name}）`).join("、"),
  hidden: 3,
};
const refused = {
  error: {
    code: "CONFLICT",
    message: "后端原文：界面应当显示按语言翻译的那句",
    message_key: "errors.rowPolicyQuotaPartial",
    params,
    request_id: "quota-smoke",
  },
};


const copyBlocker =
  "副本沿用原模型的行权限和视图与字段权限，名额不够，不能复制。" +
  `社区版整个平台最多 ${params.limit} 个语义模型使用行权限或视图与字段权限，` +
  `已用 ${params.used} / ${params.limit}，这次要新开 1 个。` +
  `占用名额的模型：${params.listed}，另有 ${params.hidden} 个你没有权限查看。` +
  "可以先把一个占用名额的模型改成不受限并关掉视图与字段权限，或使用企业版（不限数量）。";

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});

async function walk(locale) {
  const host = texts(locale, "host");
  const expected = fill(texts(locale, "errors").rowPolicyQuotaPartial, params);
  const context = await browser.newContext({ locale, viewport: { width: 1440, height: 900 } });
  const { code } = await installModelFixtures(context, ID);
  await context.addInitScript((value) => {
    try {
      localStorage.setItem("shuzi.locale.guest", value);
    } catch {

    }
  }, locale);
  const environment = {
    id: "env-visual",
    name: "production",
    auto_deploy: true,
    connections: {},
    uploads: {},
    row_policies: { [ID]: { unrestricted: true } },
    deployed_commit: null,
    deployment: null,
    active: null,
    refresh_cron: null,
    approvers: [],
    separate_author: false,
    pending: null,
    inherit: true,
    revision: 1,
  };
  const puts = [];
  for (const [path, json] of [
    ["**/api/v1/users/me/preferences", { locale }],
    ["**/api/v1/row-policies?*", []],
    ["**/code/row-policy-candidates", []],
    ["**/code/environments", [environment]],
  ])
    await context.route(path, (route) => route.fulfill({ json }));
  await context.route("**/code/environments/production/row-policies", (route) => {
    puts.push(route.request().postDataJSON());
    return route.fulfill({ status: 409, json: refused });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const shot = async (name) =>
    shots && (await page.screenshot({ path: `${shots}/row-policy-quota-${name}-${locale}.png` }));

  const check = async (scope) => {
    const alert = scope.getByRole("alert").filter({ hasText: "10 / 10" });
    await alert.waitFor();
    await alert.scrollIntoViewIfNeeded();
    assert.equal((await alert.innerText()).trim(), expected);
    assert.ok(
      await alert.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      "提示超出了容器宽度",
    );
    assert.equal(await scope.getByRole("checkbox").first().isChecked(), true);
    assert.equal(puts.at(-1).row_policies[ID].view_access, true);
  };


  await page.goto(`${base}/models/edit?id=${ID}`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: host.m_082a738ae620, exact: true }).click();
  const column = page.locator('[data-slot="model-column-permission"]');
  await column.getByRole("button", { name: host.m_37090f456516, exact: true }).click();
  await column.getByRole("checkbox").first().click();
  await column
    .getByRole("button", { name: new RegExp(`^(${host.m_ac060016de50}|${host.m_a3030bf8f16d})$`) })
    .click();
  await check(column);
  await shot("model-settings");


  await page.goto(`${base}/code`, { waitUntil: "networkidle" });
  const tab = texts(locale, "common")["codeRepo.tabs.deploy"];
  await page.getByRole("tab", { name: tab, exact: true }).click();
  await page.getByRole("button", { name: host.m_60b28c48720a, exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox").first().click();
  await dialog.locator('[data-slot="dialog-footer"]').getByRole("button").last().click();
  await check(dialog);
  await shot("deploy");


  code.setApplyReady(true);
  code.setModelApplyReady(true);
  const at = new Date().toISOString();
  const draft = {
    id: ID,
    name: "验收模型",
    space_id: "visual-space",
    native: { cubes: [], views: [] },
    bindings: {},
    layout: {},
  };
  const entry = {
    kind: "model",
    id: ID,
    name: draft.name,
    space_id: "visual-space",
    parent_kind: null,
    parent_id: null,
    inherit: true,
    permissions: ["view", "use", "preview", "edit", "delete", "publish", "export", "manage"],
    platform_required_actions: [],
    shared: false,
    source_space_id: null,
  };
  for (const [path, json] of [
    [
      "**/api/v1/semantic-models",
      [{ draft, published_revision: "rel1", revision: 1, updated_at: at }],
    ],
    ["**/api/v1/spaces/visual-space/resources", { items: [entry], counts: { model: 1 } }],
    [
      "**/code/copy/check",
      {
        check_id: "quota-check",
        base_commit: "0".repeat(40),
        blockers: [{ kind: "row_policy", message: copyBlocker, paths: [`${ID}_copy`] }],
        copies: [{ kind: "model", code: ID, to: `${ID}_copy`, directory: `${ID}_copy` }],
        shared_datasets: [],
        copied_tables: [],
      },
    ],
  ])
    await context.route(path, (route) => route.fulfill({ json }));
  await page.goto(`${base}/data-factory?kind=model`, { waitUntil: "networkidle" });

  await page
    .getByRole("table")
    .locator(`button[data-resource-menu-kind="model"][data-resource-menu-id="${ID}"]`)
    .click();
  await page.getByTestId("factory-copy").click();
  const copy = page.getByTestId("copy-dialog");
  await copy.getByTestId("copy-check-button").click();
  const blocker = copy.getByTestId("copy-blocker");
  await blocker.waitFor();
  assert.equal((await blocker.innerText()).trim(), copyBlocker);
  assert.ok(
    await blocker.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    "提示超出了容器宽度",
  );
  assert.equal(await copy.getByTestId("copy-submit").isDisabled(), true);
  await shot("copy");

  assert.equal(puts.length, 2);
  assert.deepEqual(errors, []);
  await context.close();
}

try {
  for (const locale of ["zh-CN", "en"]) await walk(locale);
  console.log("row-policy-quota-smoke: PASS（模型设置、模型的数据权限、复制对话框，中英文）");
} finally {
  await browser.close();
}
