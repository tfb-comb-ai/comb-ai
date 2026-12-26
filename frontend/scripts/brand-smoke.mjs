


import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHcSVXQAAAABJRU5ErkJggg==",
  "base64",
);

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  locale: "zh-CN",
});
const state = { logo: "comb", custom_version: null, updated_at: "2026-10-06T00:00:00Z" };
let image = null;
const calls = [];
await context.route("**/api/v1/system-branding**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname;
  calls.push(`${request.method()} ${path}`);
  const json = (body, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  if (path.endsWith("/logo")) {
    return image
      ? route.fulfill({ status: 200, contentType: "image/png", body: image })
      : route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
  }
  if (path.endsWith("/custom-logo")) {
    if (request.method() === "DELETE") {
      image = null;
      state.custom_version = null;
      if (state.logo === "custom") state.logo = "comb";
    } else {
      image = PNG;
      state.custom_version = "smoke000001";
    }
    return json(state);
  }
  if (request.method() === "PUT") {
    const next = request.postDataJSON().logo;
    if (next === "custom" && !image)
      return json({ error: { code: "INVALID_CONFIG", message: "x" } }, 400);
    state.logo = next;
  }
  return json(state);
});

const errors = [];
const page = await context.newPage();
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => {
  if (m.type() === "error" && /hydrat|Minified React error #(418|423|425)/i.test(m.text()))
    errors.push(m.text());
});
const brand = (selector) =>
  page.locator(`${selector} [data-brand-logo]`).first().getAttribute("data-brand-logo");
const iconHref = () =>
  page.evaluate(() => document.querySelector('link[rel~="icon"]')?.getAttribute("href"));

try {

  await page.goto(base + "/login", { waitUntil: "domcontentloaded" });
  await page.locator('[data-brand-logo="comb"]').first().waitFor();
  assert.equal(await page.locator('[data-brand-logo]:not([data-brand-logo="comb"])').count(), 0);
  await page.waitForFunction(() =>
    document.querySelector('link[rel~="icon"]')?.href.startsWith("data:image/svg+xml"),
  );


  await page.goto(base + "/settings/branding", { waitUntil: "domcontentloaded" });
  const save = page.getByRole("button", { name: "保存", exact: true });
  await save.waitFor();
  assert.equal(await save.isDisabled(), true, "没有改动时保存按钮是灰的");
  assert.equal(
    await page.locator("#brand-custom").isDisabled(),
    true,
    "没有上传图片时不能选自定义",
  );
  await page.locator("#brand-seal").click();
  assert.equal(await save.isDisabled(), false);
  await save.click();
  await page.getByText("标识已保存").waitFor();
  assert.equal(state.logo, "seal");


  await page.goto(base + "/", { waitUntil: "domcontentloaded" });
  await page.locator('[data-brand-home] [data-brand-logo="seal"]').waitFor();
  assert.ok(decodeURIComponent(await iconHref()).includes("#c73b1f"), "标签页图标是朱红底");


  await page.goto(base + "/settings/branding", { waitUntil: "domcontentloaded" });
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG });
  await page.getByText("图片已上传，保存后生效").waitFor();
  assert.equal(await page.locator("#brand-custom").getAttribute("aria-checked"), "true");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByText("标识已保存").waitFor();
  assert.equal(state.logo, "custom");
  await page.goto(base + "/login", { waitUntil: "domcontentloaded" });
  const img = page.locator('img[src*="/api/v1/system-branding/logo?v=smoke000001"]').first();
  await img.waitFor();
  assert.ok(await img.evaluate((e) => e.complete && e.naturalWidth > 0), "自定义图片被加载");
  assert.equal(await iconHref(), "/api/v1/system-branding/logo?v=smoke000001");


  await page.goto(base + "/settings/branding", { waitUntil: "domcontentloaded" });
  const before = calls.filter((c) => c.startsWith("PUT") && c.endsWith("/custom-logo")).length;
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "x.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
  await page.getByText("只支持 PNG、JPEG、WebP 和 SVG 图片").waitFor();
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "big.png", mimeType: "image/png", buffer: Buffer.alloc(300 * 1024) });
  await page.getByText("图片太大了，最大 256 KB").waitFor();
  assert.equal(
    calls.filter((c) => c.startsWith("PUT") && c.endsWith("/custom-logo")).length,
    before,
  );


  await page.getByRole("button", { name: "移除", exact: true }).click();
  await page.getByText("图片已移除").waitFor();
  assert.equal(state.logo, "comb");
  await page.waitForFunction(
    () => document.querySelector("#brand-comb")?.getAttribute("aria-checked") === "true",
  );

  assert.deepEqual(errors, []);
  console.log("brand smoke: ok");
} finally {
  await browser.close();
}
