
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures, savedSpec } from "./visual-fixtures.mjs";
async function selectLocale(page, locale) {
  await page.getByTestId("language-switcher").click();
  await page.locator(`[role="menuitemradio"][data-locale="${locale}"]`).click();
  await page.getByRole("menu").waitFor({ state: "hidden" });
  await page.waitForFunction((language) => document.documentElement.lang === language, locale);
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="language-switcher"]').disabled,
  );
  const title = locale === "zh-CN" ? "梳子 AI" : "Comb AI";
  await page.waitForFunction((expected) => document.title === expected, title);

  await page.evaluate(() => {
    document.title = "梳子 AI";
  });
  await page.waitForFunction((expected) => document.title === expected, title);
}
const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  locale: "zh-CN",
});
const requests = await installVisualFixtures(context);
await context.route("**/api/v1/auth/me", async (route) => {
  if (route.request().headers().authorization === "Bearer account-b") {
    await route.fulfill({
      json: {
        actor_id: "bob",
        tenant_id: "tenant-b",
        display_name: "B",
        actor_type: "user",
        role: "admin",
      },
    });
  } else await route.fallback();
});
let serverLocale = "zh-CN";
let releasePreferences;
let loadedPreferences;
const loaded = new Promise((resolve) => {
  loadedPreferences = resolve;
});
const release = new Promise((resolve) => {
  releasePreferences = resolve;
});
const saves = [];
await context.route("**/api/v1/users/me/preferences", async (route) => {
  if (route.request().method() === "GET") {
    const snapshot = serverLocale;
    loadedPreferences();
    await release;
    await route.fulfill({ json: { locale: snapshot } });
  } else {
    serverLocale = route.request().postDataJSON().locale;
    saves.push(serverLocale);
    await route.fulfill({ json: { locale: serverLocale } });
  }
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
try {
  await page.goto(base + "/sql", { waitUntil: "domcontentloaded" });
  const toggle = page.getByTestId("language-switcher");
  await toggle.waitFor();
  await Promise.race([
    loaded,
    new Promise((_, reject) =>
      setTimeout(
        () =>
          reject(
            new Error("Preferences were not requested: " + JSON.stringify({ requests, errors })),
          ),
        15000,
      ),
    ),
  ]);
  const sql = "SELECT 123456789012345678.129 AS amount -- 用户草稿";
  await page.locator(".cm-content").fill(sql);
  const before = await page.locator(".cm-content").evaluate((element) => {
    element.dataset.localeSmoke = "same-editor";
    return element.textContent;
  });
  const position = await toggle.boundingBox();
  const theme = await page.getByRole("button", { name: "外观", exact: true }).boundingBox();
  assert.ok(position && theme && position.y < theme.y, "language switch is above appearance");
  await toggle.click();
  assert.equal(await page.getByRole("menuitemradio").count(), 8);
  await page.locator('[role="menuitemradio"][data-locale="en"]').click();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  releasePreferences();
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="language-switcher"]').disabled,
  );
  assert.deepEqual(saves, ["en"], "a click during preference GET also saves on server");
  assert.equal(await page.locator(".cm-content").textContent(), before);
  assert.equal(
    await page.locator(".cm-content").getAttribute("data-locale-smoke"),
    "same-editor",
    "editor does not remount",
  );
  await page.getByRole("button", { name: "Run", exact: true }).waitFor();
  await page.screenshot({ path: "/tmp/shuzi-i18n-en.png" });
  const second = await context.newPage();
  await second.goto(base + "/sql", { waitUntil: "networkidle" });
  await second.waitForFunction(() => document.documentElement.lang === "en");
  await selectLocale(page, "zh-CN");
  await second.waitForFunction(() => document.documentElement.lang === "zh-CN");
  assert.equal(await page.locator(".cm-content").textContent(), before);
  await second.evaluate(() => localStorage.setItem("shuzi.access_token", "account-b"));
  await page.waitForFunction(
    () => localStorage.getItem('shuzi.locale.user:["tenant-b","bob"]') === "zh-CN",
  );
  await selectLocale(page, "en");
  assert.equal(
    await page.evaluate(() => localStorage.getItem('shuzi.locale.user:[null,"visual-review"]')),
    "zh-CN",
    "token change does not overwrite the previous user's preference",
  );
  assert.equal(
    await page.evaluate(() => localStorage.getItem('shuzi.locale.user:["tenant-b","bob"]')),
    "en",
  );
  await selectLocale(page, "zh-CN");


  await second.reload({ waitUntil: "networkidle" });
  await second.waitForFunction(() => document.documentElement.lang === "zh-CN");
  for (const language of ["ja", "ko", "fr", "de", "es", "pt-BR"]) {
    await selectLocale(page, language);
    assert.equal(
      await toggle.locator("svg").getAttribute("data-flag"),
      { ja: "JP", ko: "KR", fr: "FR", de: "DE", es: "ES", "pt-BR": "BR" }[language],
    );
    assert.equal(await page.locator(".cm-content").textContent(), before);
    assert.equal(
      await page.locator(".cm-content").getAttribute("data-locale-smoke"),
      "same-editor",
    );
    await second.waitForFunction(
      (language) => document.documentElement.lang === language,
      language,
    );
  }
  await selectLocale(page, "zh-CN");
  await second.close();
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction(() => document.documentElement.lang === "zh-CN");
  await page.goto(base + "/workflows/edit?id=visual", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "添加节点", exact: true }).click();
  await page.getByRole("menuitem", { name: /^HTTP 请求/ }).click();
  const nodeCount = await page.locator(".react-flow__node").count();
  await selectLocale(page, "en");
  assert.equal(await page.locator(".react-flow__node").count(), nodeCount);

  const saved = page.waitForResponse(
    (r) => r.url().endsWith("/resources/workflow/visual") && r.request().method() === "PUT",
  );
  await page.getByRole("button", { name: "Save to change", exact: true }).click();
  await saved;
  assert.ok(
    savedSpec(requests.code)?.nodes.some((node) => node.kind === "http"),
    "new unsaved workflow node survives switching language",
  );
  if (
    (await page.locator('[data-slot="sidebar"]').first().getAttribute("data-state")) !== "collapsed"
  ) {
    await page.getByRole("button", { name: "Toggle Sidebar", exact: true }).first().click();
  }
  await page.waitForFunction(
    () =>
      document.querySelector('[data-slot="sidebar"]')?.getAttribute("data-state") === "collapsed",
  );
  await page.getByTestId("language-switcher").locator("svg").waitFor({ state: "visible" });
  assert.equal((await page.getByTestId("language-switcher").innerText()).trim(), "");
  await selectLocale(page, "zh-CN");
  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: "zh-CN",
  });
  await installVisualFixtures(mobile);
  const phone = await mobile.newPage();
  phone.on("pageerror", (error) => errors.push(error.message));
  await phone.goto(base + "/login", { waitUntil: "networkidle" });
  await selectLocale(phone, "en");
  await phone.goto(base + "/sql", { waitUntil: "networkidle" });
  await phone.waitForFunction(() => document.documentElement.lang === "en");
  await phone.getByRole("button", { name: "Toggle Sidebar", exact: true }).first().click();
  await phone.getByTestId("language-switcher").waitFor({ state: "visible" });
  await selectLocale(phone, "zh-CN");
  await selectLocale(phone, "en");
  await phone.reload({ waitUntil: "networkidle" });
  await phone.waitForFunction(() => document.documentElement.lang === "en");
  await mobile.close();
  assert.deepEqual(errors, []);
  console.log(
    "i18n: sidebar placement, delayed-account preference save, SQL editor identity/draft, workflow unsaved node, collapsed sidebar flag, account isolation, cross-tab sync, reload and mobile login passed",
  );
} finally {
  releasePreferences();
  await browser.close();
}
