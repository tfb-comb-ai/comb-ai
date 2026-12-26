import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH,
});

const context = await browser.newContext({ locale: "zh-CN" });
await context.addInitScript(() => localStorage.setItem("shuzi.access_token", "smoke"));

let saves = 0;
await context.route("**/api/v1/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1", "");
  if (path === "/auth/me") {
    await route.fulfill({ json: { actor_id: "admin", actor_type: "user", role: "admin" } });
  } else if (path === "/admin/outbound-policy" && request.method() === "GET") {
    await route.fulfill({
      json: { site_rules: ["api.example.com"], ip_rules: [], updated_by: "admin" },
    });
  } else if (path === "/admin/outbound-policy" && request.method() === "PUT") {
    saves += 1;
    if (saves === 1) {
      await route.fulfill({
        status: 422,
        json: { error: { code: "INVALID_REQUEST", message: "规则格式不正确" } },
      });
    } else {
      await route.fulfill({
        json: {
          site_rules: ["*", "api.example.com"],
          ip_rules: ["10.96.0.0/24"],
          updated_by: "admin",
        },
      });
    }
  } else {
    await route.fulfill({ json: [] });
  }
});

try {
  const page = await context.newPage();
  await page.goto(`${base}/settings/outbound`);
  const sites = page.getByLabel("允许访问的站点");
  const ips = page.getByLabel("允许访问的 IP 或网段");
  await sites.fill(" * \n API.Example.COM. ");
  await ips.fill("10.96.0.1/24");
  await page.getByRole("button", { name: "保存规则" }).click();
  await page.getByText("保存失败").waitFor();
  assert.equal(await sites.inputValue(), " * \n API.Example.COM. ");
  assert.equal(await ips.inputValue(), "10.96.0.1/24");

  await page.getByRole("button", { name: "保存规则" }).click();
  await page.getByText("出站规则已保存").waitFor();
  assert.equal(await sites.inputValue(), "*\napi.example.com");
  assert.equal(await ips.inputValue(), "10.96.0.0/24");
  console.log("outbound policy smoke: ok");
} finally {
  await browser.close();
}
