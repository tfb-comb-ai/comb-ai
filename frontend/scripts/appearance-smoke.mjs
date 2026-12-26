import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";
const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await (process.env.SHOT_BROWSER === "webkit" ? webkit : chromium).launch();
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  locale: "zh-CN",
  hasTouch: true,
  isMobile: true,
});

const code = createCodeFixture({
  models: {
    visual_model: { id: "visual_model", name: "可视模型", native: { cubes: [], views: [] } },
  },
});
const requests = await installVisualFixtures(context, { code });
const errors = [];
const page = await context.newPage();
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (message) => {
  if (
    message.type() === "error" &&
    /hydrat|Minified React error #(418|423|425)/i.test(message.text())
  )
    errors.push(message.text());
});
page.on("dialog", (d) => d.accept());
try {
  await page.goto(base + "/login", { waitUntil: "networkidle" });
  assert.equal(await page.locator("html").getAttribute("data-theme"), "minimal");

  await page.evaluate(() => {
    localStorage.setItem("shuzi.design-theme", "hex");
  });
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await page.locator("html").getAttribute("data-theme"), "minimal");
  assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.design-theme")), "minimal");
  await page.getByRole("button", { name: "外观", exact: true }).click();
  assert.equal(
    await page.getByRole("radio", { name: "简约", exact: true }).getAttribute("aria-checked"),
    "true",
  );
  assert.equal(await page.getByRole("radio", { name: "Hex", exact: true }).count(), 0);
  await page.getByRole("radio", { name: "经典", exact: true }).click();
  await page.getByRole("button", { name: "深色", exact: true }).click();
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await page.locator("html").getAttribute("data-theme"), "classic");
  assert.ok((await page.locator("html").getAttribute("class")).includes("dark"));
  const second = await context.newPage();
  await second.goto(base + "/login", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "外观", exact: true }).click();
  await page.getByRole("radio", { name: "苹果", exact: true }).click();
  await page.getByRole("button", { name: "跟随系统", exact: true }).click();
  await second.waitForFunction(() => document.documentElement.dataset.theme === "apple");
  await second.waitForFunction(() => !document.documentElement.classList.contains("dark"));
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
  await page.emulateMedia({ colorScheme: "light" });
  await page.waitForFunction(() => !document.documentElement.classList.contains("dark"));

  await page.evaluate(() => localStorage.setItem("shuzi.design-theme", "hex"));
  await second.waitForFunction(() => document.documentElement.dataset.theme === "minimal");
  await page.waitForFunction(() => document.documentElement.dataset.theme === "minimal");
  assert.equal(await second.evaluate(() => localStorage.getItem("shuzi.design-theme")), "minimal");
  assert.equal(
    await page.getByRole("radio", { name: "简约", exact: true }).getAttribute("aria-checked"),
    "true",
  );
  await page.getByRole("radio", { name: "经典", exact: true }).click();
  await page.getByRole("radio", { name: "简约", exact: true }).click();
  await second.waitForFunction(() => document.documentElement.dataset.theme === "minimal");
  await second.close();

  await page.goto(base + "/", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: /取数/ }).first().click();
  await page.waitForURL("**/explore**");
  await page.goto(base + "/sql", { waitUntil: "networkidle" });
  await page.locator(".cm-content").fill("SELECT 1234567890.12 AS amount");
  await page.getByRole("button", { name: "目录", exact: true }).click();
  await page.getByRole("button", { name: "SQL", exact: true }).click();
  assert.match(await page.locator(".cm-content").innerText(), /1234567890.12/);
  await page.getByRole("button", { name: "执行", exact: true }).click();
  await page.waitForTimeout(150);
  assert.ok(requests.some((r) => r.path === "/sql" && r.method === "POST"));



  const before = requests.filter((r) => r.path === "/sql" && r.method === "POST").length;
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+Enter");
  await page.waitForTimeout(400);
  assert.equal(
    requests.filter((r) => r.path === "/sql" && r.method === "POST").length,
    before + 1,
    "Ctrl+Enter 要真的执行，而不是插一个空行",
  );
  assert.match(await page.locator(".cm-content").innerText(), /^SELECT 1234567890\.12 AS amount$/);
  await page.getByRole("button", { name: "结果", exact: true }).click();



  await page.goto(base + "/models/edit?id=visual_model", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "模型设置" }).click();
  await page.locator("#model-name").fill("可视模型（改）");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "资源", exact: true }).click();
  await page.getByRole("button", { name: "添加数据集" }).waitFor();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page
    .getByText(/已保存到草稿/)
    .first()
    .waitFor();
  const saved = code.writes.find((w) => w.method === "PUT" && w.kind === "model");
  assert.equal(saved.body.definition.name, "可视模型（改）");
  for (const path of ["/workflows/edit?id=visual"]) {
    await page.goto(base + path, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "添加节点", exact: true }).click();
    await page.getByRole("menuitem", { name: /^HTTP 请求/ }).click();
    await page.getByRole("button", { name: "配置", exact: true }).click();
    await page
      .getByPlaceholder("http://upstream/api/run/{{提交任务}}/result", { exact: true })
      .fill("https://example.invalid/preview");

    const configuredSave = page.waitForResponse(
      (r) =>
        r.url().includes("/resources/workflow/visual") &&
        r.request().method() === "PUT" &&
        r.request().postData()?.includes("example.invalid"),
    );
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await configuredSave;
    await page.getByRole("button", { name: "资源", exact: true }).click();
    await page
      .getByRole("button", {
        name: "删除节点",
        exact: true,
      })
      .click();
    await page.getByRole("button", { name: "画布", exact: true }).click();
    await page.getByRole("button", { name: "连接", exact: true }).click();
    await page.locator("#connect-source").selectOption("start");
    await page.locator("#connect-target").selectOption("end");
    await page.getByRole("button", { name: "建立连接", exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll(".react-flow__edge").length > 0);
    await page.getByRole("button", { name: "配置", exact: true }).click();
    await page.getByRole("button", { name: "画布", exact: true }).click();
    assert.equal(await page.locator(".react-flow__edge").count(), 1);
    const saveResponse = page.waitForResponse(
      (response) =>
        response.url().includes("/resources/workflow/visual") &&
        response.request().method() === "PUT",
    );
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await saveResponse;
    await page.getByRole("button", { name: "试运行", exact: true }).click();
    await page.getByRole("button", { name: "运行", exact: true }).click();
    await page.getByRole("button", { name: "画布", exact: true }).click();
    await page.getByRole("button", { name: "连接", exact: true }).click();
    await page.getByRole("button", { name: "删除连接 start 到 end", exact: true }).click();
    assert.equal(await page.locator(".react-flow__edge").count(), 0);
    await page.keyboard.press("Escape");
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS: 默认简约、旧 hex 首屏迁移与跨标签同步、外观切换、刷新、跟随系统、工作台取数入口、移动 SQL 状态与执行、模型设置/保存、工作流建联/保存到变更/运行/删除连接",
  );
} finally {
  await browser.close();
}
