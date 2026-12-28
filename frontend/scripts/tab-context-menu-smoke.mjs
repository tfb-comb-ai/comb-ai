



import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const credentials = JSON.parse(
  await readFile(
    process.env.DEMO_CREDENTIALS_FILE ??
      join(homedir(), ".local/state/shuzi-demo/credentials.json"),
    "utf8",
  ),
);
const account = credentials.accounts.find((entry) => entry.code === "demo_sales_owner");
assert.ok(account, "需要商品销售演示空间的管理员账号");
const output = process.env.MENU_SHOT_DIR ?? "/tmp/shuzi-tab-context-menu";
await mkdir(output, { recursive: true });



function inspectMenu(menu) {
  const previous = document.body.style.pointerEvents;
  document.body.style.pointerEvents = "auto";
  try {
    return Array.from(menu.querySelectorAll('[role="menuitem"]'), (item) => {
      const bounds = item.getBoundingClientRect();
      const points = [0.1, 0.5, 0.9].map((fraction) => {
        const hit = document.elementFromPoint(
          bounds.left + bounds.width * fraction,
          bounds.top + bounds.height / 2,
        );
        return { visible: menu.contains(hit), coveringElement: hit?.className ?? null };
      });
      return { label: item.textContent.trim(), points };
    });
  } finally {
    document.body.style.pointerEvents = previous;
  }
}

const browser = await chromium.launch();
const results = [];
try {
  for (const scenario of [
    { mode: "light", width: 1440 },
    { mode: "dark", width: 1440 },
    { mode: "light", width: 768 },
  ]) {
    const context = await browser.newContext({
      viewport: { width: scenario.width, height: 960 },
      locale: "zh-CN",
    });
    await context.addInitScript((mode) => {
      localStorage.setItem("shuzi.design-theme", "minimal");
      localStorage.setItem("shuzi.color-mode", mode);
      localStorage.setItem("shuzi.locale.guest", "zh-CN");
    }, scenario.mode);
    const page = await context.newPage();
    page.setDefaultTimeout(45000);
    const errors = [];
    const writes = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      if (
        /\/api\/v1\/spaces\//.test(request.url()) &&
        ["POST", "PUT", "PATCH", "DELETE"].includes(request.method())
      )
        writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
    });
    await page.goto(`${base}/login`);
    await page.locator('input[autocomplete="username"]').fill(account.code);
    await page.locator('input[autocomplete="current-password"]').fill(account.password);
    await page.locator('form button[type="submit"]').click();
    await page.waitForURL((url) => url.pathname === "/");
    const token = await page.evaluate(() => localStorage.getItem("shuzi.access_token"));
    assert.ok(token, "登录成功后应获得访问令牌");
    const get = async (path) => {
      const response = await context.request.get(`${base}/api/v1${path}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(response.status(), 200, `GET ${path}`);
      return response.json();
    };
    const space = (await get("/spaces")).find(
      (entry) => entry.kind === "team" && !entry.archived && entry.name === "演示 · 商品销售",
    );
    assert.ok(space, "需要商品销售演示空间");
    const files = await get(`/spaces/${space.id}/files?recursive=true&limit=200`);
    const report = files.items.find(
      (entry) => entry.kind === "dashboard" && entry.name === "售后退款分析",
    );
    assert.ok(report?.published_version, "需要已发布的售后退款分析报表");
    await page.evaluate(
      (id) => [localStorage, sessionStorage].forEach((s) => s.setItem("shuzi.space", id)),
      space.id,
    );
    await page.goto(`${base}/reports?file=${report.id}&published=1`);
    const tab = page
      .locator("header")
      .getByRole("link", { name: new RegExp(report.name) })
      .first();
    const filterButton = page.locator("[data-dashboard-filter-control]").first();
    await tab.waitFor();
    await filterButton.waitFor();
    await page.locator('[data-testid="big-number-value"]').first().waitFor();

    const menu = page.locator('[data-slot="context-menu-content"]');
    await tab.click({ button: "right" });
    await menu.waitFor();
    const items = await menu.evaluate(inspectMenu);
    await page.screenshot({ path: join(output, `${scenario.mode}-${scenario.width}.png`) });
    assert.equal(items.length, 7, "所有页签操作应显示");
    assert.deepEqual(
      items.filter((item) => item.points.some((point) => !point.visible)),
      [],
      "菜单不能被报表标题、筛选栏或图块遮挡",
    );
    const bounds = await menu.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= scenario.width, "菜单应留在视口内");
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 960, "菜单应留在视口内");
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });


    await filterButton.click();
    const filterPopup = page.locator(".mantine-Popover-dropdown:visible").last();
    await filterPopup.waitFor();
    assert.ok(
      await filterPopup.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return element.contains(
          document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2),
        );
      }),
      "报表筛选弹层仍应正常显示",
    );
    await page.keyboard.press("Escape");
    await filterPopup.waitFor({ state: "hidden" });

    await tab.click({ button: "right" });
    await menu.getByRole("menuitem").first().click();
    await menu.waitFor({ state: "hidden" });
    await page.locator('[data-testid="big-number-value"]').first().waitFor();
    assert.equal(new URL(page.url()).searchParams.get("file"), report.id, "刷新后应保留当前报表");
    await tab.click({ button: "right" });
    await menu.waitFor();
    assert.ok(
      (await menu.evaluate(inspectMenu)).every((item) =>
        item.points.every((point) => point.visible),
      ),
      "刷新后右键菜单仍应完整显示",
    );
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, [], "不能出现浏览器运行错误");
    assert.deepEqual(writes, [], "验收不能写入业务数据");
    results.push({ ...scenario, menu: "PASS", filters: "PASS", refresh: "PASS" });
    await context.close();
  }
  console.log(JSON.stringify({ status: "PASS", results }, null, 2));
} finally {
  await browser.close();
}
