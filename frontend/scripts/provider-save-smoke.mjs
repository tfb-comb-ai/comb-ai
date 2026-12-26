




import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR;
const feishu = {
  kind: "feishu",
  icon: "feishu",
  label: "飞书",
  protocol: "oauth2",
  issuer_template: "https://feishu.example.com",
  scopes: "",
  endpoints: {
    authorization_endpoint: "https://accounts.example.com/authorize",
    token_endpoint: "https://feishu.example.com/oauth/token",
    userinfo_endpoint: "https://feishu.example.com/user_info",
    userinfo_root: "data",
    token_body: "json",
  },
  claim_map: { subject: "union_id", email: "enterprise_email", name: "name" },
  match: { claim: "enterprise_email", target: "email" },
  match_linked: true,
  tenant_claim: "tenant_key",
  trusted_email_claim: "enterprise_email",
};

const defaults = {
  scopes: "openid email profile",
  claim_map: {},
  enabled: true,
  tenant_id: "default",
  auto_provision: false,
  protocol: "oidc",
  endpoints: {},
  match: {},
  match_linked: false,
  key_map: {},
};
const key = {
  id: "workno",
  tenant_id: "default",
  name: "工号",
  is_default: true,
  rules: 0,
  pending: 0,
};

const providers = [];
const writes = [];
const errors = [];
const browser = await chromium.launch({ args: ["--no-sandbox"] });
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  await installVisualFixtures(context);
  await context.addInitScript(() => {
    localStorage.setItem("shuzi.locale.guest", "zh-CN");
    localStorage.setItem("shuzi.color-mode", "light");
  });
  await context.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    if (request.method() === "PUT" && path.startsWith("/admin/oidc-providers/")) {
      const { client_secret: _secret, ...body } = request.postDataJSON();
      const at = providers.findIndex((p) => p.id === body.id);
      const saved = { ...defaults, key_map: providers[at]?.key_map ?? {}, ...body, kind: "feishu" };
      if (at < 0) providers.push(saved);
      else providers[at] = saved;
      writes.push(saved);
      return route.fulfill({ json: saved });
    }
    const data = {
      "/license": { edition: "enterprise", state: "valid", features: ["multi_tenant"] },
      "/users/me/preferences": { locale: "zh-CN" },
      "/admin/oidc-providers": providers,
      "/admin/oidc-presets": [feishu],
      "/admin/identity-keys": [key],
      "/admin/session-policy": { session_idle_days: 30, session_max_days: 90 },
      "/admin/sso-pending": [],
    }[path];
    return data === undefined ? route.fallback() : route.fulfill({ json: data });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });

  const saved = async (n) => {
    for (let i = 0; i < 100 && writes.length < n; i++) await page.waitForTimeout(100);
    assert.equal(writes.length, n);
    return writes[n - 1];
  };
  const form = page.locator("#provider-form");
  const submit = page.locator('button[form="provider-form"]');
  const confirm = page.getByRole("alertdialog");


  await page.goto(`${base}/admin/providers`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await page.getByRole("button", { name: "添加登录方式" }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "飞书" }).click();
  await form.locator("#p-tenant-key").fill("tk_demo");
  await form.locator("#p-client").fill("cli_demo");
  await form.locator("#p-secret").fill("not-a-real-secret");
  await form.locator("#p-enabled").click();
  await form.locator("#p-auto").click();
  await submit.click();
  const created = await saved(1);
  assert.equal(created.protocol, "oauth2");
  assert.deepEqual(created.endpoints, { ...feishu.endpoints, tenant_key: "tk_demo" });
  assert.deepEqual(
    [created.enabled, created.auto_provision, created.match_linked],
    [false, true, true],
  );
  await form.waitFor({ state: "detached" });


  const rules = page.getByTestId("identity-keys");
  const row = rules.getByRole("row").filter({ hasText: "workno" });
  await row.getByRole("combobox").click();
  await page.getByRole("option", { name: "@ 前面" }).click();
  await row.getByRole("textbox", { name: "claim 名" }).fill("enterprise_email");
  await rules.getByRole("button", { name: "保存", exact: true }).click();
  assert.deepEqual(await saved(2), {
    ...created,
    key_map: { workno: { claim: "enterprise_email", take: "before_at" } },
  });
  await rules.getByRole("button", { name: "保存", exact: true }).waitFor({ state: "detached" });


  await page
    .getByRole("row")
    .filter({ hasText: "cli_demo" })
    .getByRole("button", { name: "编辑" })
    .click();
  for (const name of ["authorization_endpoint", "token_endpoint", "userinfo_endpoint"])
    assert.equal(await form.locator(`#p-ep-${name}`).inputValue(), feishu.endpoints[name]);
  assert.equal(await form.locator("#p-tenant-key").inputValue(), "tk_demo");
  for (const [id, on] of [
    ["p-enabled", "false"],
    ["p-auto", "true"],
    ["p-linked", "true"],
  ])
    assert.equal(await form.locator(`#${id}`).getAttribute("aria-checked"), on, id);
  await form.locator("#p-auto").scrollIntoViewIfNeeded();
  await shot("1-rules-saved-provider-unchanged");


  await form.getByRole("button", { name: "高级" }).click();
  await form.locator("#p-tenant").fill("acme");
  await submit.click();
  await confirm.getByText("把这个登录方式从租户「default」换到「acme」？").waitFor();
  for (const text of ["将不能再从这里登录", "不存在时会新建", "第一个登录的人会成为管理员"])
    assert.ok((await confirm.innerText()).includes(text), text);
  await shot("2-tenant-confirm");
  await confirm.getByRole("button", { name: "取消" }).click();
  await confirm.waitFor({ state: "detached" });
  assert.equal(await form.locator("#p-tenant").inputValue(), "acme");
  assert.equal(writes.length, 2);
  await shot("3-tenant-cancelled");


  await submit.click();
  await confirm.getByRole("button", { name: "更换租户" }).click();
  assert.equal((await saved(3)).tenant_id, "acme");
  assert.deepEqual({ ...writes[2], tenant_id: "default" }, writes[1]);
  await form.waitFor({ state: "detached" });
  await shot("4-tenant-changed");

  assert.deepEqual(errors, []);
  console.log("provider-save-smoke: PASS（改来源规则不动别的；换租户取消 / 确认）");
} finally {
  await browser.close();
}
