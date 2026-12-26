










import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const until = async (check, what) => {
  const end = Date.now() + 10_000;
  for (;;) {
    const found = check();
    if (found) return found;
    if (Date.now() > end) throw new Error(`等不到：${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};


const calls = [];
const providers = [
  {
    id: 1,
    name: "公司网关",
    kind: "openai",
    base_url: "https://llm.example.com/v1",
    has_key: true,
    enabled: true,
    sort_order: 0,
    models: [{ id: 1, provider_id: 1, model: "gpt-x", label: "GPT X", enabled: true }],
  },
];
let tenants = [
  {
    tenant_id: "acme",
    enabled: true,
    model_ids: [1],
    daily_token_quota: 5000000,
    used_today: 1234,
    has_users: true,
    query_replica_ready: true,
  },
  {
    tenant_id: "ghost",
    enabled: false,
    model_ids: [],
    daily_token_quota: null,
    used_today: 0,
    has_users: false,
    query_replica_ready: false,
  },
];

const handle = async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/admin", "");
  const method = request.method();
  if (path === "/ai-providers" && method === "GET") return route.fulfill({ json: providers });
  if (path === "/ai-settings" && method === "GET")
    return route.fulfill({ json: { default_model_id: null, daily_token_quota: null } });
  if (path === "/ai-tenants" && method === "GET") return route.fulfill({ json: tenants });
  const match = path.match(/^\/ai-tenants\/([^/]+)$/);
  if (match && method === "PUT") {
    const body = request.postDataJSON();
    calls.push(["PUT tenant", decodeURIComponent(match[1]), body]);
    const row = {
      tenant_id: decodeURIComponent(match[1]),
      used_today: 0,
      has_users: true,
      query_replica_ready: true,
      ...body,
    };
    tenants = [...tenants.filter((t) => t.tenant_id !== row.tenant_id), row];
    return route.fulfill({ json: row });
  }
  if (match && method === "DELETE") {
    calls.push(["DELETE tenant", decodeURIComponent(match[1])]);
    tenants = tenants.filter((t) => t.tenant_id !== decodeURIComponent(match[1]));
    return route.fulfill({ status: 204, body: "" });
  }
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
};

const browser = await chromium.launch({
  executablePath: process.env.SHOT_CHROME,
  args: ["--no-sandbox"],
});
const problems = [];
const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
await installVisualFixtures(context);
await context.route("**/api/v1/admin/ai-**", handle);
const page = await context.newPage();
page.on("pageerror", (e) => problems.push(String(e)));
page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
await page.goto(`${base}/settings/ai-provider`, {
  waitUntil: "domcontentloaded",
  timeout: 180_000,
});
await page.getByRole("tab", { name: /^(租户|Tenants?)$/ }).click({ timeout: 120_000 });


const acme = page.locator('[data-tenant="acme"]');
const ghost = page.locator('[data-tenant="ghost"]');
await acme.waitFor();
await acme.getByText("GPT X").waitFor();
await acme.getByText("1,234").waitFor();
assert.equal(await acme.locator('[data-slot^="warn-"]').count(), 0, "acme 没有警告");
await ghost.locator('[data-slot="warn-no-users"]').waitFor();
await ghost.locator('[data-slot="warn-no-replica"]').waitFor();


await page.getByRole("button", { name: /开通租户|Enable tenant/ }).click();
const dialog = page.getByRole("dialog");
await dialog.getByLabel(/租户编号|Tenant ID/).fill("newco");
const save = dialog.getByRole("button", { name: /^(保存|Save)$/ });
assert.equal(await save.isDisabled(), true, "没选大模型、没填上限");
await dialog.getByText("公司网关 / GPT X").click();
assert.equal(await save.isDisabled(), true, "上限没有缺省值：没填数字也没勾“不限”");
await dialog.getByLabel(/整个租户每日 token 上限|Daily token cap for the whole tenant/).fill("0");
assert.equal(await save.isDisabled(), true, "0 不是合法上限");
await dialog.getByText(/^(不限|Unlimited)$/).click();
assert.equal(await save.isDisabled(), false);
await dialog.getByText("公司网关 / GPT X").click();
assert.equal(await save.isDisabled(), true, "开通时至少要有一个大模型");
await dialog.getByText("公司网关 / GPT X").click();
assert.equal(await save.isDisabled(), false);
await save.click();
const created = await until(() => calls.find((c) => c[0] === "PUT tenant"), "开通新租户");
assert.equal(created[1], "newco");
assert.deepEqual(created[2], { enabled: true, model_ids: [1], daily_token_quota: null });
await page.locator('[data-tenant="newco"]').waitFor();


await acme.getByRole("button", { name: /^(编辑|Edit)$/ }).click();
assert.equal(await dialog.getByLabel(/租户编号|Tenant ID/).isEditable(), false);
await dialog.getByLabel(/整个租户每日 token 上限|Daily token cap for the whole tenant/).fill("100");
await dialog.getByRole("button", { name: /^(保存|Save)$/ }).click();
const edited = await until(
  () => calls.filter((c) => c[0] === "PUT tenant").find((c) => c[1] === "acme"),
  "编辑 acme",
);
assert.deepEqual(edited[2], { enabled: true, model_ids: [1], daily_token_quota: 100 });


await ghost.getByRole("button", { name: /^(删除|Delete)$/ }).click();
await page
  .getByRole("button", { name: /^(删除|Delete)$/ })
  .last()
  .click();
await until(() => calls.find((c) => c[0] === "DELETE tenant"), "删除 ghost");
await ghost.waitFor({ state: "detached" });


const tenantContext = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
await installVisualFixtures(tenantContext);
await tenantContext.route("**/api/v1/auth/me", (route) =>
  route.fulfill({
    json: {
      actor_id: "tenant-admin",
      display_name: "租户管理员",
      actor_type: "user",
      role: "admin",
      tenant_id: "t1",
    },
  }),
);

await tenantContext.route("**/api/v1/assistant/config/prompts/tenant", (route) =>
  route.fulfill({
    json: { version: 0, body: "", note: "", created_by: "", created_at: null, limit: 8000 },
  }),
);
await tenantContext.route("**/api/v1/admin/ai-usage**", (route) =>
  route.fulfill({
    json: {
      group_by: "user",
      from: "2026-10-01",
      to: "2026-10-21",
      daily_token_quota: null,
      tenant_daily_token_quota: 5000000,
      tenant_used_today: 1234,
      rows: [],
    },
  }),
);
const tenantPage = await tenantContext.newPage();
tenantPage.on("pageerror", (e) => problems.push(String(e)));
await tenantPage.goto(`${base}/settings?scope=platform&section=users`, {
  waitUntil: "domcontentloaded",
  timeout: 180_000,
});
await tenantPage.waitForURL(/section=ai/, { timeout: 120_000 });
await tenantPage.getByRole("tab").first().waitFor();
const tabs = await tenantPage.getByRole("tab").allInnerTexts();
assert.ok(tabs.length >= 5, `租户管理员该看到提示词 / 技能 / 能力 / 审阅 / 评测 / 用量：${tabs}`);
for (const hidden of [
  /Providers and AI models|服务商与大模型/,
  /^(Tenants?|租户)$/,
  /^(Database|数据库)$/,
])
  assert.equal(
    tabs.filter((tab) => hidden.test(tab)).length,
    0,
    `租户管理员不该看到运营方的标签页：${tabs}`,
  );
const sidebar = await tenantPage.locator("body").innerText();
assert.doesNotMatch(
  sidebar,
  /Drivers|驱动|Semantic server|语义服务器/,
  "平台域里调不通的项不在菜单里",
);
await tenantPage.getByRole("tab", { name: /^(用量|Usage)$/ }).click();
const line = tenantPage.locator('[data-slot="tenant-quota-line"]');
await line.waitFor();
assert.match(await line.innerText(), /1,234/);
assert.match(await line.innerText(), /5,000,000/);

await browser.close();
const blocking = problems.filter((p) => !/Failed to load resource|favicon|403/i.test(p));
assert.deepEqual(blocking, [], `页面有报错:\n${blocking.join("\n")}`);
console.log("✅ assistant-tenants-smoke 通过");
