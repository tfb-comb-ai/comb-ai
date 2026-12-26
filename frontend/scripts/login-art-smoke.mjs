
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch();
const errors = [];

async function open({ width = 1440, height = 900, reducedMotion = "no-preference", scheme } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    locale: "zh-CN",
    reducedMotion,
  });
  await installVisualFixtures(context);
  await context.addInitScript((scheme) => {
    localStorage.setItem("shuzi.design-theme", "minimal");
    localStorage.setItem("shuzi.color-mode", "light");
    if (scheme) localStorage.setItem("shuzi.appearance-scheme", scheme);
  }, scheme ?? null);
  await context.route("**/api/v1/auth/providers", (route) => route.fulfill({ json: [] }));
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/login", { waitUntil: "networkidle" });
  await page.locator("canvas[data-painted='1']").waitFor();
  return { context, page };
}

const inked = (page) =>
  page.locator("canvas").evaluate((canvas) => {
    const ctx = canvas.getContext("2d");
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 8) count += 1;
    return count;
  });
const signature = (page) =>
  page
    .locator("canvas")
    .evaluate((canvas) => canvas.toDataURL().length + ":" + canvas.toDataURL().slice(-64));

try {

  {
    const { context, page } = await open();
    let calls = 0;
    await context.route("**/api/v1/auth/password", (route) => {
      calls += 1;
      return calls === 1
        ? route.fulfill({
            status: 401,
            json: { error: { code: "UNAUTHENTICATED", message: "账号或口令不对" } },
          })
        : route.fulfill({ json: { access_token: "fixture-art", refresh_token: "fixture-art-r" } });
    });
    assert.ok((await inked(page)) > 2000, "画布应该画出了线，而不是空白");
    const stage = () => page.locator("main").getAttribute("data-stage");
    assert.equal(await stage(), "0");
    await page.getByLabel("账号或邮箱", { exact: true }).fill("analyst@example.com");
    assert.equal(await stage(), "1");
    await page.getByLabel("密码", { exact: true }).fill("wrong-password");
    assert.equal(await stage(), "2");
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await page.locator("#password-login-error").waitFor();
    assert.equal(await stage(), "2", "出错后回到第 2 步，不能一直停在提交态");
    await page.getByLabel("密码", { exact: true }).fill("right-password");
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("main")?.dataset.stage === "3");
    await page.waitForURL(base + "/");
    assert.equal(calls, 2);
    await context.close();
  }


  {
    const { context, page } = await open();
    const password = page.getByLabel("密码", { exact: true });
    await password.fill("secret-1");
    assert.equal(await password.getAttribute("type"), "password");
    await page.getByRole("button", { name: "显示密码", exact: true }).click();
    assert.equal(await password.getAttribute("type"), "text");
    await page.getByRole("button", { name: "隐藏密码", exact: true }).click();
    assert.equal(await password.getAttribute("type"), "password");
    await context.close();
  }


  {
    const moving = await open();
    const a = await signature(moving.page);
    await moving.page.waitForTimeout(700);
    assert.notEqual(await signature(moving.page), a, "默认应有缓慢的动态");
    await moving.context.close();
    const still = await open({ reducedMotion: "reduce" });
    const b = await signature(still.page);
    await still.page.waitForTimeout(700);
    assert.equal(await signature(still.page), b, "减少动效时画面必须静止");
    assert.ok((await inked(still.page)) > 2000);
    await still.page.getByLabel("账号或邮箱", { exact: true }).fill("a");
    await still.page.getByLabel("密码", { exact: true }).fill("b");
    await still.page.waitForTimeout(100);
    assert.notEqual(await signature(still.page), b, "静止模式下状态变了也要重画");
    await still.context.close();
  }


  {
    const read = (page) =>
      page.locator(".login-art").evaluate((el) => {
        const style = getComputedStyle(el);
        return [style.getPropertyValue("--login-accent"), style.backgroundColor];
      });
    const plain = await open();
    const before = await read(plain.page);
    await plain.context.close();
    const lime = await open({ scheme: "vivid-lime" });
    const after = await read(lime.page);
    assert.notDeepEqual(after, before, "选方案之后登录页的颜色要变");
    await lime.context.close();
  }


  for (const width of [1440, 834, 390, 320]) {
    const { context, page } = await open({ width, height: width < 600 ? 700 : 900 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2),
      `login ${width}: 整页溢出`,
    );
    const box = await page.locator("canvas").boundingBox();
    assert.ok(
      box && box.width >= width * (width >= 1024 ? 0.5 : 0.98),
      `login ${width}: 画布宽度 ${box?.width}`,
    );
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS login art: stages, error/success, password toggle, motion, scheme colors, 4 widths",
  );
} finally {
  await browser.close();
}
