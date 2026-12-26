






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
let providers = [];
let settings = { default_model_id: null, daily_token_quota: null };
let nextId = 1;
let testResult = { ok: true, latency_ms: 123, message: "连接正常" };
const USERS = [
  {
    id: "u-alice",
    code: "alice",
    display_name: "爱丽丝",
    role: "viewer",
    enabled: true,
    tenant_id: "default",
  },
  {
    id: "u-bob",
    code: "bob",
    display_name: "鲍勃",
    role: "viewer",
    enabled: true,
    tenant_id: "default",
  },
];

const modelOut = (providerId, body, id = nextId++) => ({
  id,
  provider_id: providerId,
  ...body,
  label: body.label || body.model,
  updated_at: new Date().toISOString(),
});

const handle = async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/admin", "");
  const method = request.method();
  const body = method === "GET" || method === "DELETE" ? null : request.postDataJSON();
  if (path === "/ai-providers" && method === "GET") return route.fulfill({ json: providers });
  if (path === "/ai-providers" && method === "POST") {
    calls.push(["POST provider", body]);
    const row = { id: nextId++, has_key: Boolean(body.api_key), models: [], ...body };
    delete row.api_key;
    providers = [...providers, row];
    return route.fulfill({ status: 201, json: row });
  }
  let match = path.match(/^\/ai-providers\/(\d+)\/models$/);
  if (match && method === "POST") {
    calls.push(["POST model", Number(match[1]), body]);
    const row = modelOut(Number(match[1]), body);
    providers = providers.map((p) =>
      p.id === Number(match[1]) ? { ...p, models: [...p.models, row] } : p,
    );
    return route.fulfill({ status: 201, json: row });
  }
  match = path.match(/^\/ai-providers\/(\d+)$/);
  if (match && method === "DELETE") {
    calls.push(["DELETE provider", Number(match[1])]);
    providers = providers.filter((p) => p.id !== Number(match[1]));
    return route.fulfill({ status: 204, body: "" });
  }
  match = path.match(/^\/ai-models\/(\d+)\/test$/);
  if (match && method === "POST") {
    calls.push(["POST test", Number(match[1])]);
    return route.fulfill({ json: testResult });
  }
  match = path.match(/^\/ai-models\/(\d+)$/);
  if (match && method === "PUT") {
    calls.push(["PUT model", Number(match[1]), body]);
    providers = providers.map((p) => ({
      ...p,
      models: p.models.map((m) => (m.id === Number(match[1]) ? modelOut(p.id, body, m.id) : m)),
    }));
    return route.fulfill({
      json: providers.flatMap((p) => p.models).find((m) => m.id === Number(match[1])),
    });
  }
  if (match && method === "DELETE") {
    calls.push(["DELETE model", Number(match[1])]);
    providers = providers.map((p) => ({
      ...p,
      models: p.models.filter((m) => m.id !== Number(match[1])),
    }));
    return route.fulfill({ status: 204, body: "" });
  }
  if (path === "/ai-settings" && method === "GET") return route.fulfill({ json: settings });
  if (path === "/ai-settings" && method === "PUT") {
    calls.push(["PUT settings", body]);
    settings = { ...settings, ...body };
    return route.fulfill({ json: settings });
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
await context.route("**/api/v1/users**", (route) => route.fulfill({ json: USERS }));
const page = await context.newPage();
page.on("pageerror", (e) => problems.push(String(e)));
page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
await page.goto(`${base}/settings/ai-provider`, {
  waitUntil: "domcontentloaded",
  timeout: 180_000,
});


await page.locator('[data-slot="no-providers"]').waitFor({ timeout: 120_000 });
await page.getByRole("button", { name: /添加服务商|Add provider/ }).click();
await page.getByLabel(/服务商名称|Provider name/).fill("公司网关");
await page.getByLabel(/接口地址|API URL/).fill("https://llm.example.com/v1");
await page.getByLabel(/^(密钥|Secret)/).fill("sk-secret");
await page.getByRole("button", { name: /^(保存|Save)$/ }).click();
assert.deepEqual(
  (await until(() => calls.find((c) => c[0] === "POST provider"), "新建服务商"))[1],
  {
    name: "公司网关",
    base_url: "https://llm.example.com/v1",
    api_key: "sk-secret",
    enabled: true,
    sort_order: 0,
  },
);
const card = page.locator('[data-slot="provider-card"][data-provider="公司网关"]');
await card.waitFor();


await card.getByRole("button", { name: /添加大模型|Add AI model/ }).click();
await page
  .getByLabel(/大模型名（发给服务商）|AI model name \(sent to the provider\)/)
  .fill("gpt-x");
await page.getByLabel(/^(显示名|Display name)$/).fill("GPT X");
await page.getByLabel(/上下文窗口（词元）|Context window \(tokens\)/).fill("100");
await page.getByRole("button", { name: /^(保存|Save)$/ }).click();
await page.locator('[data-slot="model-error"]').waitFor();
assert.equal(
  calls.some((c) => c[0] === "POST model"),
  false,
  "校验不过不发请求",
);
await page.getByLabel(/上下文窗口（词元）|Context window \(tokens\)/).fill("64000");
await page.getByLabel(/最大输出（词元）|Max output \(tokens\)/).fill("4096");
await page.getByLabel(/^(温度|Temperature)$/).fill("0.3");
await page.getByRole("radio", { name: /指定用户|Selected users/ }).click();
await page.getByRole("button", { name: /^(保存|Save)$/ }).click();
await page.locator('[data-slot="model-error"]').waitFor();
assert.equal(
  calls.some((c) => c[0] === "POST model"),
  false,
  "没选用户不发请求",
);

await page.locator('[data-slot="user-picker"] button').first().click();
await page.locator("[data-user-picker-input]").fill("爱丽");
await page.locator('[data-user-option="u-alice"]').click();
await page.keyboard.press("Escape");
await page.getByRole("button", { name: /^(保存|Save)$/ }).click();
const created = (await until(() => calls.find((c) => c[0] === "POST model"), "添加模型"))[2];
assert.deepEqual(created, {
  model: "gpt-x",
  label: "GPT X",
  enabled: true,
  context_window: 64000,
  max_output_tokens: 4096,
  temperature: 0.3,
  visibility: { roles: [], user_ids: ["u-alice"] },
  sort_order: 0,
});
const row = card.locator('[data-slot="model-row"][data-model="gpt-x"]');
await row.waitFor();
await row.getByText(/指定 1 位用户|1 selected users/).waitFor();


await row.getByRole("button", { name: /设为默认|Set as default/ }).click();
assert.deepEqual((await until(() => calls.find((c) => c[0] === "PUT settings"), "设为默认"))[1], {
  default_model_id: 2,
});
await row.getByText(/^(默认|Default)$/).waitFor();


await row.getByRole("button", { name: /^(测试|Test)$/ }).click();
await page.getByText(/连接正常（123 毫秒）|Connection OK \(123 ms\)/).waitFor();
testResult = { ok: false, latency_ms: 5, message: "HTTP 401：密钥无效或没有权限" };
await row.getByRole("button", { name: /^(测试|Test)$/ }).click();
await page.getByText(/测试失败：HTTP 401|Test failed: HTTP 401/).waitFor();


await row.getByRole("button", { name: /^(编辑|Edit)$/ }).click();
await page.getByRole("radio", { name: /所有登录用户|All signed-in users/ }).click();
await page.getByLabel(/^(温度|Temperature)$/).fill("");
await page.getByRole("button", { name: /^(保存|Save)$/ }).click();
const edited = (await until(() => calls.find((c) => c[0] === "PUT model"), "编辑模型"))[2];
assert.equal(edited.temperature, null);
assert.deepEqual(edited.visibility, { roles: [], user_ids: [] });


const quota = page.getByLabel(/每人每日额度|Daily quota/);
await quota.fill("0");
const saveGlobal = page
  .locator('[data-slot="global-settings"]')
  .getByRole("button", { name: /^(保存|Save)$/ });
assert.equal(await saveGlobal.isDisabled(), true, "额度 0 不合法");
await quota.fill("500000");
await saveGlobal.click();
await until(
  () => calls.filter((c) => c[0] === "PUT settings").some((c) => c[1].daily_token_quota === 500000),
  "保存额度",
);
assert.equal(
  calls.filter((c) => c[0] === "PUT settings").at(-1)[1].default_model_id,
  2,
  "保存额度时默认模型原样带上",
);


await row.getByRole("button", { name: /^(删除|Delete)$/ }).click();
await page
  .getByRole("button", { name: /^(删除|Delete)$/ })
  .last()
  .click();
await until(() => calls.find((c) => c[0] === "DELETE model"), "删除模型");
await row.waitFor({ state: "detached" });
await card.getByRole("button", { name: /^(删除|Delete)$/ }).click();
await page
  .getByRole("button", { name: /^(删除|Delete)$/ })
  .last()
  .click();
await until(() => calls.find((c) => c[0] === "DELETE provider"), "删除服务商");
await page.locator('[data-slot="no-providers"]').waitFor();

await browser.close();
const blocking = problems.filter((p) => !/Failed to load resource|favicon|403/i.test(p));
assert.deepEqual(blocking, [], `页面有报错:\n${blocking.join("\n")}`);
console.log("✅ assistant-providers-smoke 通过");
