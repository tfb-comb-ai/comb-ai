
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const locales = ["zh-CN", "en", "ja", "ko", "de", "fr", "es", "pt-BR"];
const browser = await chromium.launch();
const results = [];

async function setup(locale) {
  const context = await browser.newContext({
    viewport: locale === "zh-CN" ? { width: 1440, height: 1000 } : { width: 390, height: 844 },
    locale,
    reducedMotion: "reduce",
  });
  await installVisualFixtures(context);
  await context.addInitScript((locale) => {
    localStorage.setItem("shuzi.locale.guest", locale);
    localStorage.setItem("shuzi.design-theme", "minimal");
    localStorage.setItem("shuzi.color-mode", "light");
  }, locale);
  await context.route("**/api/v1/auth/providers", (route) => route.fulfill({ json: [] }));
  return context;
}

try {
  for (const locale of locales) {
    const labels = JSON.parse(
      await readFile(new URL(`../i18n/locales/${locale}/host.json`, import.meta.url), "utf8"),
    );
    const context = await setup(locale);
    const page = await context.newPage();
    let calls = 0,
      release;
    let started;
    const pending = new Promise((resolve) => {
      started = resolve;
    });
    await context.route("**/api/v1/auth/password", async (route) => {
      calls += 1;
      assert.match(route.request().headers()["content-type"], /multipart\/form-data/);
      const body = route.request().postData();
      assert.ok(body.includes('name="username"'));
      assert.ok(body.includes('name="password"'));
      if (calls === 1) {
        started();
        await new Promise((resolve) => {
          release = resolve;
        });
        return route.fulfill({
          status: 401,
          json: { error: { code: "UNAUTHENTICATED", message: "账号或口令不对" } },
        });
      }
      return route.fulfill({
        json: {
          access_token: "fixture-login-" + locale,
          refresh_token: "fixture-refresh-" + locale,
        },
      });
    });
    await page.goto(base + "/login");
    assert.equal(
      await page.locator('input[autocomplete="username"]').count(),
      1,
      "login page must expose a password-login account field",
    );
    const username = page.getByLabel(labels.loginUsername, { exact: true });
    const password = page.getByLabel(labels.loginPassword, { exact: true });
    await username.fill("fixture-user");
    await password.fill("fixture-wrong-password");
    assert.equal(await password.getAttribute("type"), "password");
    assert.equal(await password.getAttribute("autocomplete"), "current-password");
    await page.getByRole("button", { name: labels.loginSubmit, exact: true }).click();
    await pending;
    assert.equal(
      await page.getByRole("button", { name: labels.loginSubmitting, exact: true }).isDisabled(),
      true,
    );
    await page.locator("form").evaluate((form) => {
      form.requestSubmit();
      form.requestSubmit();
    });
    assert.equal(calls, 1, "busy submits must not issue duplicate password requests");
    release();
    await page
      .locator("#password-login-error")
      .getByText(labels.loginInvalidCredentials, { exact: true })
      .waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.access_token")), null);
    assert.equal(
      await page.evaluate(() =>
        Object.values(localStorage).some((value) => value.includes("fixture-wrong-password")),
      ),
      false,
    );
    await password.fill("fixture-correct-password");
    await page.getByRole("button", { name: labels.loginSubmit, exact: true }).click();
    await page.waitForURL(base + "/");
    assert.equal(
      await page.evaluate(() => localStorage.getItem("shuzi.access_token")),
      "fixture-login-" + locale,
    );
    assert.equal(
      await page.evaluate(() => localStorage.getItem("shuzi.refresh_token")),
      "fixture-refresh-" + locale,
    );
    assert.equal(calls, 2);
    results.push({ locale, passwordLogin: true, translatedError: true, duplicateGuard: true });
    await context.close();
  }


  const switched = await setup("zh-CN");
  await switched.addInitScript(() => {
    localStorage.setItem("shuzi.access_token", "fixture-account-a-access");
    localStorage.setItem("shuzi.refresh_token", "fixture-account-a-refresh");
  });
  let refreshCalls = 0,
    switchedPasswordCalls = 0;
  await switched.route("**/api/v1/auth/refresh", (route) => {
    refreshCalls += 1;
    return route.fulfill({ status: 401, json: { error: { code: "UNAUTHENTICATED" } } });
  });
  await switched.route("**/api/v1/auth/me", (route) => {
    const changed = route.request().headers().authorization === "Bearer fixture-account-b-access";
    return route.fulfill({
      json: {
        tenant_id: "default",
        actor_type: "user",
        actor_id: changed ? "fixture-account-b" : "fixture-account-a",
        display_name: changed ? "Fresh account B" : "Cached account A",
        role: changed ? "viewer" : "admin",
      },
    });
  });
  await switched.route("**/api/v1/auth/password", (route) => {
    switchedPasswordCalls += 1;
    return route.fulfill(
      switchedPasswordCalls === 1
        ? { status: 401, json: { error: { code: "UNAUTHENTICATED" } } }
        : {
            json: {
              access_token: "fixture-account-b-access",
              refresh_token: "fixture-account-b-refresh",
              expires_in: 3600,
            },
          },
    );
  });
  const switchedPage = await switched.newPage();
  await switchedPage.goto(base + "/");
  await switchedPage.getByText("Cached account A", { exact: true }).first().waitFor();


  assert.equal(
    await switchedPage.evaluate(() => {
      const main = document.querySelector("main");
      const key = Object.keys(main).find((key) => key.startsWith("__reactFiber$"));
      for (let fiber = main[key]; fiber; fiber = fiber.return) {
        const router = fiber.memoizedProps?.router ?? fiber.memoizedProps?.value;
        if (typeof router?.replace === "function" && typeof router?.push === "function") {
          router.replace("/login");
          return true;
        }
      }
      return false;
    }),
    true,
    "same-tab login transition must preserve the existing QueryClient",
  );
  await switchedPage.waitForURL(base + "/login");
  await switchedPage.locator("#login-username").fill("fixture-account-b");
  await switchedPage.locator("#login-password").fill("fixture-wrong-password");
  await switchedPage.locator('form button[type="submit"]').click();
  await switchedPage.locator("#password-login-error").waitFor();
  assert.equal(refreshCalls, 0, "password failure must not refresh the previous identity");
  await switchedPage.locator("#login-password").fill("fixture-correct-password");
  const refreshedIdentity = switchedPage.waitForResponse(
    (response) =>
      response.url().endsWith("/api/v1/auth/me") &&
      response.request().headers().authorization === "Bearer fixture-account-b-access",
    { timeout: 5000 },
  );
  await switchedPage.locator('form button[type="submit"]').click();
  await refreshedIdentity;
  await switchedPage.waitForURL(base + "/");
  await switchedPage
    .getByText("Fresh account B", { exact: true })
    .first()
    .waitFor({ state: "attached" });
  assert.equal(await switchedPage.getByText("Cached account A", { exact: true }).count(), 0);
  await switched.close();

  const context = await setup("zh-CN");
  await context.route("**/api/v1/auth/providers", (route) =>
    route.fulfill({ json: [{ id: "fixture-oidc", display_name: "SSO fixture", icon: "generic" }] }),
  );
  await context.route("**/api/v1/auth/login/fixture-oidc", (route) =>
    route.fulfill({ contentType: "text/html", body: "<p>SSO redirect fixture</p>" }),
  );
  const page = await context.newPage();
  await page.goto(base + "/login");
  await page.getByRole("button", { name: /SSO fixture/ }).click();
  await page.waitForURL("**/api/v1/auth/login/fixture-oidc");
  await context.close();
  console.log(
    JSON.stringify({ passed: true, locales: results, accountSwitch: true, ssoRedirect: true }),
  );
} finally {
  await browser.close();
}
