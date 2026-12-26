










import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = process.env.API_BASE || "http://127.0.0.1:8000";
const json = async (path) => {
  const res = await fetch(`${api}/api/v1${path}`);
  assert.ok(res.ok, `${path} → HTTP ${res.status}`);
  return res.json();
};

const spaces = await json("/spaces");
let demo, chart, dashboard;
for (const s of spaces) {
  const items = (await json(`/spaces/${s.id}/files?recursive=true&limit=200`)).items ?? [];
  chart = items.find((i) => i.kind === "chart" && i.name === "月度成交金额");
  dashboard = items.find((i) => i.kind === "dashboard" && i.name === "交易总览");
  if (chart && dashboard) {
    demo = s;
    break;
  }
}
assert.ok(demo, "没找到演示数据：空间里要有「月度成交金额」图表和「交易总览」看板");
const personal = spaces.find((s) => s.kind === "personal");
assert.ok(personal && personal.id !== demo.id, "要有一个不同于演示空间的个人空间");

const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME, args: ["--no-sandbox"] } : {},
);
const open = async (currentSpace) => {
  const context = await browser.newContext({
    viewport: { width: 1500, height: 950 },
    locale: "zh-CN",
    permissions: ["clipboard-read", "clipboard-write"],
  });

  await context.addInitScript((id) => {
    if (!sessionStorage.getItem("__seeded")) {
      localStorage.setItem("shuzi.space", id);
      sessionStorage.setItem("__seeded", "1");
    }
  }, currentSpace);
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  return { context, page };
};



const T = 60000;
const link = (file, space) => `${base}/reports?file=${file}${space ? `&space=${space}` : ""}`;
const notFoundText = /不存在或已移入回收站/;
const results = [];
const check = async (name, fn) => {
  try {
    await fn();
    results.push(`✓ ${name}`);
  } catch (error) {
    results.push(`✗ ${name}\n    ${String(error.message).split("\n")[0]}`);
    process.exitCode = 1;
  }
};

try {

  await check("A 当前在个人空间，打开演示空间的链接 → 提示页，点按钮切换并落在文件上", async () => {
    const { context, page } = await open(personal.id);
    await page.goto(link(chart.id, demo.id));
    const title = page.getByText(`这条链接在「${demo.name}」空间里`);
    await title.waitFor({ timeout: T });
    assert.equal(await page.getByText(notFoundText).count(), 0, "提示页不该同时出现「不存在」");
    assert.equal(await page.locator(".lightdash-root").count(), 0, "没切空间前不渲染报表");
    await page.getByRole("button", { name: "切换到该空间" }).click();
    await page.waitForURL(`${base}/reports?file=${chart.id}`, { timeout: T });
    await page.locator(".lightdash-root").first().waitFor({ timeout: T });
    assert.equal(await page.getByText(notFoundText).count(), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.space")), demo.id);
    assert.ok(!page.url().includes("space="), "落地地址里不留 space 参数");
    await context.close();
  });


  await check("B 当前就在演示空间 → 直接打开，不弹提示", async () => {
    const { context, page } = await open(demo.id);
    await page.goto(link(chart.id, demo.id));
    await page.locator(".lightdash-root").first().waitFor({ timeout: T });
    await page.waitForFunction(() => !location.search.includes("space="), null, { timeout: 5000 });
    assert.equal(await page.getByText(/这条链接在/).count(), 0);
    assert.equal(await page.getByText(notFoundText).count(), 0);
    await context.close();
  });


  await check("C 链接的空间我进不去 → 没有权限提示；「关闭」把这个页签关掉", async () => {
    const { context, page } = await open(demo.id);
    await page.goto(link(chart.id, "00000000-0000-4000-8000-000000000000"));
    await page.getByText("没有权限打开这条链接").waitFor({ timeout: T });
    assert.equal(await page.getByRole("button", { name: /切换到该空间/ }).count(), 0);
    assert.equal(await page.locator(".lightdash-root").count(), 0);
    await page.getByRole("button", { name: "关闭" }).click();
    await page.getByText("没有权限打开这条链接").waitFor({ state: "detached", timeout: T });
    assert.equal(new URL(page.url()).pathname, "/", "关掉后回到工作台");
    await context.close();
  });


  await check("D 提示页上去别的页签 → 不再拦着别的页面", async () => {
    const { context, page } = await open(personal.id);
    await page.goto(link(chart.id, demo.id));
    await page.getByText(`这条链接在「${demo.name}」空间里`).waitFor({ timeout: T });
    await page.evaluate(() => window.next.router.push("/"));
    await page.getByText(/这条链接在/).waitFor({ state: "detached", timeout: T });
    await context.close();
  });


  const copyOf = async (page) => {
    await page.getByRole("button", { name: "Copy share link" }).first().click();
    await page.getByRole("button", { name: "Link copied" }).first().waitFor({ timeout: 5000 });
    return page.evaluate(() => navigator.clipboard.readText());
  };
  await check("E1 已保存图表：复制的是 /reports?file=…&space=…", async () => {
    const { context, page } = await open(demo.id);
    await page.goto(link(chart.id));
    await page.locator(".lightdash-root").first().waitFor({ timeout: T });
    assert.equal(await copyOf(page), link(chart.id, demo.id));
    await context.close();
  });
  await check("E2 看板：复制的是 /reports?file=…&space=…", async () => {
    const { context, page } = await open(demo.id);
    await page.goto(link(dashboard.id));
    await page.locator(".lightdash-root").first().waitFor({ timeout: T });
    assert.equal(await copyOf(page), link(dashboard.id, demo.id));
    await context.close();
  });
  await check("E3 取数页：没有「复制分享链接」按钮（没保存的状态没有可分享的地址）", async () => {
    const { context, page } = await open(demo.id);
    await page.goto(`${base}/explore?model=demo_bi_catalog&view=overview`);
    await page.locator(".lightdash-root").first().waitFor({ timeout: T });
    await page.waitForTimeout(3000);
    assert.equal(await page.getByRole("button", { name: "Copy share link" }).count(), 0);
    await context.close();
  });
} finally {
  await browser.close();
}
console.log(results.join("\n"));
