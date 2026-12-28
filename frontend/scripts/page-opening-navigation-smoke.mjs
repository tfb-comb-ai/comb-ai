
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
const owner = credentials.accounts.find((account) => account.code === "demo_sales_owner");
const reader = credentials.accounts.find((account) => account.code === "demo_sales_reader");
assert.ok(owner && reader);
const output = process.env.PAGE_OPENING_SHOT_DIR ?? "/tmp/shuzi-page-opening";
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
let restore;

async function login(account) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    locale: "zh-CN",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  await page.goto(`${base}/login`);
  await page.locator('input[autocomplete="username"]').fill(account.code);
  await page.locator('input[autocomplete="current-password"]').fill(account.password);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === "/");
  const token = await page.evaluate(() => localStorage.getItem("shuzi.access_token"));
  const headers = { Authorization: `Bearer ${token}` };
  const get = async (path) => {
    const response = await context.request.get(`${base}/api/v1${path}`, { headers });
    assert.equal(response.status(), 200, `GET ${path}`);
    return response.json();
  };
  return { context, page, headers, get };
}

try {
  const { context, page, headers, get } = await login(owner);
  const preferences = await get("/users/me/preferences");
  restore = async () => {
    const response = await context.request.put(`${base}/api/v1/users/me/preferences`, {
      headers,
      data: { page_open_mode: preferences.page_open_mode },
    });
    assert.equal(response.status(), 200, "restore original page opening preference");
  };
  const space = (await get("/spaces")).find((entry) => entry.kind === "team");
  assert.ok(space);
  const files = await get(`/spaces/${space.id}/files?recursive=true&limit=200`);
  const report = files.items.find(
    (entry) => entry.kind === "dashboard" && entry.name === "售后退款分析",
  );
  assert.ok(report);
  const folder = files.items.find((entry) => entry.id === report.parent_id);
  const errors = [];
  const writes = [];
  context.on("page", (tab) => tab.on("pageerror", (error) => errors.push(error.message)));
  page.on("pageerror", (error) => errors.push(error.message));
  context.on("request", (request) => {
    if (
      /\/api\/v1\/spaces\//.test(request.url()) &&
      ["POST", "PUT", "PATCH", "DELETE"].includes(request.method())
    )
      writes.push(`${request.method()} ${request.url()}`);
  });
  await page.goto(`${base}/settings/profile`);
  const browserRadio = page.getByTestId("page-opening-browser_tabs");
  await browserRadio.waitFor();
  await browserRadio.click();
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="page-opening-browser_tabs"]')
        ?.getAttribute("aria-checked") === "true",
  );
  assert.equal((await get("/users/me/preferences")).page_open_mode, "browser_tabs");

  await page.evaluate(
    (id) => [localStorage, sessionStorage].forEach((s) => s.setItem("shuzi.space", id)),
    space.id,
  );
  const catalog = `/reports${report.parent_id ? `?folder=${report.parent_id}` : ""}`;
  await page.goto(`${base}${catalog}`);
  await page.getByTestId("page-breadcrumbs").waitFor();
  assert.equal(
    await page.getByRole("tablist").count(),
    0,
    "browser mode replaces the workspace tabs",
  );
  const previous = page.url();
  const opened = context.waitForEvent("page");
  await page.getByText(report.name, { exact: true }).first().click();
  const reportPage = await opened;
  reportPage.setDefaultTimeout(60000);
  await reportPage.waitForURL(
    (url) => url.pathname === "/reports" && url.searchParams.get("file") === report.id,
  );
  const breadcrumb = reportPage.getByTestId("page-breadcrumbs");
  await breadcrumb.getByText(report.name, { exact: true }).waitFor();
  if (folder) await breadcrumb.getByText(folder.name, { exact: true }).waitFor();
  assert.equal(page.url(), previous, "opening another report preserves the original catalog");
  assert.equal(await reportPage.getByRole("tablist").count(), 0);
  await reportPage.locator('[data-testid="big-number-value"]').first().waitFor();
  await reportPage.screenshot({ path: join(output, "report-browser-tabs.png") });

  const pageCount = context.pages().length;
  await breadcrumb.getByRole("link", { name: "报表&图表开发", exact: true }).click();
  await reportPage.waitForURL(
    (url) => url.pathname === "/reports" && !url.searchParams.has("file"),
  );
  assert.equal(context.pages().length, pageCount);

  const fresh = await login(owner);
  await fresh.page.goto(`${base}/settings/profile`);
  await fresh.page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="page-opening-browser_tabs"]')
        ?.getAttribute("aria-checked") === "true",
  );
  const another = await login(reader);
  assert.equal(
    (await another.get("/users/me/preferences")).page_open_mode,
    "app_tabs",
    "another account keeps its default",
  );
  await another.page.getByRole("tablist").waitFor();
  assert.equal(await another.page.getByTestId("page-breadcrumbs").count(), 0);
  await page.goto(`${base}/settings/profile`);
  await page.getByTestId("page-opening-app_tabs").click();
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="page-opening-app_tabs"]')
        ?.getAttribute("aria-checked") === "true",
  );
  await page.goto(`${base}${catalog}`);
  await page.getByRole("tablist").waitFor();
  const unchangedCount = context.pages().length;
  await page.getByText(report.name, { exact: true }).first().click();
  await page.waitForURL((url) => url.searchParams.get("file") === report.id);
  assert.equal(context.pages().length, unchangedCount, "default mode opens the workspace tab");
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  console.log(
    "PASS: 真实账户保存与重新登录恢复、用户隔离、报表新浏览器标签、原窗口保留、空间与完整文件夹面包屑、原模式恢复。",
  );
} finally {
  try {
    if (restore) await restore();
  } finally {
    await browser.close();
  }
}
