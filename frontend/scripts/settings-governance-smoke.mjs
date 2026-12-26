
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
const auth = JSON.parse(
  await readFile(
    process.env.SETTINGS_SMOKE_AUTH_FILE ?? "/tmp/shuzi-settings-browser-auth.json",
    "utf8",
  ),
);
const apiBase = process.env.SETTINGS_SMOKE_API ?? "http://127.0.0.1:8015";
const uiBase = process.env.SETTINGS_SMOKE_UI ?? "http://127.0.0.1:5273";
const zh = JSON.parse(
  await readFile(new URL("../i18n/locales/zh-CN/common.json", import.meta.url), "utf8"),
);
const label = (key) => zh["settings." + key];
const browser = await chromium.launch();
const errors = [];
const roleName = "定义维护者-" + Date.now();
const groupName = "分析团队-" + Date.now();
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    locale: "zh-CN",
  });
  await context.addInitScript(
    (token) => localStorage.setItem("shuzi.access_token", token),
    auth.owner,
  );
  await context.route("**/api/**", async (route) => {
    const original = new URL(route.request().url());
    try {
      const response = await route.fetch({ url: apiBase + original.pathname + original.search });
      await route.fulfill({ response });
    } catch {
      await route.abort().catch(() => {});
    }
  });
  const readerLogin = await context.request.get(apiBase + "/api/v1/spaces", {
    headers: { Authorization: "Bearer " + auth.reader },
  });
  assert.equal(readerLogin.status(), 200);
  const resetLanguage = await context.request.put(apiBase + "/api/v1/users/me/preferences", {
    headers: { Authorization: "Bearer " + auth.owner },
    data: { locale: "zh-CN" },
  });
  assert.equal(resetLanguage.status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => dialog.accept());
  const content = page.locator('[data-slot="settings-content"]');
  const go = async (section) => {
    await page.goto(
      `${uiBase}/settings?scope=spaces&section=${section}&targetSpace=${auth.team_id}`,
      { waitUntil: "domcontentloaded", timeout: 60000 },
    );
    await content
      .getByText(label("section." + section), { exact: true })
      .first()
      .waitFor();
  };
  console.log("roles");
  await go("roles");
  const workingSpace = await page.evaluate(() => localStorage.getItem("shuzi.space"));

  const dialog = page.getByRole("dialog");
  await content.getByRole("button", { name: label("createRole"), exact: true }).click();
  await dialog.locator("#role-name").fill(roleName);
  await dialog
    .locator("summary")
    .filter({ hasText: label("module.workflows") })
    .click();
  const capability = (action) =>
    label("permissionLabel")
      .replace("{{resource}}", label("kind.workflow"))
      .replace("{{action}}", label("action." + action));
  await dialog.getByRole("checkbox", { name: capability("view") }).check();
  await dialog.getByRole("checkbox", { name: capability("edit") }).check();
  await dialog.getByRole("button", { name: zh.save, exact: true }).click();
  await content.getByText(roleName, { exact: true }).waitFor();
  console.log("groups");
  await go("groups");
  await content.getByRole("button", { name: label("createGroup"), exact: true }).click();
  await dialog.locator("#group-name").fill(groupName);
  await dialog.getByRole("checkbox", { name: roleName, exact: true }).check();
  await dialog.getByRole("checkbox", { name: "验收成员", exact: true }).check();
  await dialog.getByRole("button", { name: zh.save, exact: true }).click();
  await content.getByText(groupName, { exact: true }).waitFor();
  await go("members");
  await content.getByText(groupName, { exact: true }).waitFor();
  console.log("resources");
  await go("resources");
  await content.getByRole("button", { name: label("viewAccess"), exact: true }).click();


  const panel = page.getByRole("dialog");
  await panel.getByRole("tab", { name: "高级规则", exact: true }).click();
  await panel.getByRole("checkbox", { name: /继承父级权限/ }).uncheck();
  await panel.getByRole("combobox").nth(0).click();
  await page.getByRole("option", { name: "用户组", exact: true }).click();
  await panel.getByRole("combobox").nth(1).click();
  await page.getByRole("option", { name: groupName, exact: true }).click();
  await panel.getByRole("checkbox", { name: "查看", exact: true }).check();
  await panel.getByRole("checkbox", { name: "维护内容", exact: true }).check();
  await panel.getByRole("button", { name: "加入授权草稿", exact: true }).click();
  const granted = page.waitForResponse(
    (response) =>
      response.url().includes("/resources/workflow/") && response.request().method() === "PUT",
  );
  await panel.getByRole("button", { name: "保存访问授权", exact: true }).click();
  assert.equal((await granted).status(), 200);
  const call = (method, path, body) =>
    context.request.fetch(apiBase + "/api/v1" + path, {
      method,
      headers: { Authorization: "Bearer " + auth.reader },
      ...(body ? { data: body } : {}),
    });
  assert.equal((await call("GET", `/flows/${auth.flow_id}/draft`)).status(), 200);
  assert.equal(
    (await call("PUT", `/flows/${auth.flow_id}/draft`, { nodes: [], edges: [] })).status(),
    200,
  );
  assert.equal((await call("POST", `/flows/${auth.flow_id}/run`, {})).status(), 403);
  await page.reload();
  await content.getByRole("button", { name: label("viewAccess"), exact: true }).click();
  const panel2 = page.getByRole("dialog");
  await panel2.getByRole("tab", { name: "高级规则", exact: true }).click();
  await panel2.getByRole("button", { name: label("revoke"), exact: true }).click();
  const saved = page.waitForResponse(
    (response) =>
      response.url().includes("/resources/workflow/") && response.request().method() === "PUT",
  );
  await panel2.getByRole("button", { name: "保存访问授权", exact: true }).click();
  assert.equal((await saved).status(), 200);
  assert.ok([403, 404].includes((await call("GET", `/flows/${auth.flow_id}/draft`)).status()));
  assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.space")), workingSpace);
  await page.screenshot({ path: "/tmp/settings-governance-desktop.png", fullPage: true });
  for (const locale of ["zh-CN", "en", "ja", "ko", "fr", "de", "es", "pt-BR"]) {
    const dictionary = JSON.parse(
      await readFile(new URL(`../i18n/locales/${locale}/common.json`, import.meta.url), "utf8"),
    );
    const preference = await context.request.put(apiBase + "/api/v1/users/me/preferences", {
      headers: { Authorization: "Bearer " + auth.owner },
      data: { locale },
    });
    assert.equal(preference.status(), 200);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${uiBase}/settings?scope=spaces&section=roles&targetSpace=${auth.team_id}`);
    await content
      .getByRole("button", { name: dictionary["settings.createRole"], exact: true })
      .waitFor();
    await content.getByText(roleName, { exact: true }).waitFor();
    await content
      .getByRole("button", { name: dictionary["settings.createRole"], exact: true })
      .click();

    const roleDialog = page.getByRole("dialog");
    await roleDialog
      .locator("summary")
      .filter({ hasText: dictionary["settings.module.workflows"] })
      .click();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      locale + " mobile overflow",
    );
    assert.equal(
      (await content.getByText(/common:settings\./).count()) +
        (await roleDialog.getByText(/common:settings\./).count()),
      0,
      locale + " missing settings translation",
    );
    if (locale === "zh-CN")
      await page.screenshot({ path: "/tmp/settings-governance-mobile.png", fullPage: true });
  }
  assert.deepEqual(errors, []);
  await context.unrouteAll({ behavior: "wait" });
  await context.close();
  console.log(
    "Settings governance smoke passed: real role/group/ACL writes, refresh and revocation, workspace preserved, eight locales at 390px.",
  );
} finally {
  await browser.close();
}
